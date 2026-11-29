import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { env, isAdminEnvConfigured } from '../config/env';
import {
  authRateLimit,
  clearAdminCookie,
  createAdminSessionToken,
  createStudentSessionToken,
  readAdminFromRequest,
  setAdminCookie,
} from '../middleware/auth';
import { recordAuthAttempt } from '../services/authDiagnostics';
import { extractSupabaseAuthErrorDetail, SupabaseAuthFlowError } from '../services/authErrors';
import { getProductionConfigError, getStorageMode, getStore } from '../services/db';
import { createSupabaseAuthClient } from '../services/supabaseAdmin';

export const authRouter = Router();

const StudentRegisterSchema = z.object({
  fullName: z.string().trim().min(3, 'Ad soyad en az 3 karakter olmalıdır.').max(120),
  email: z.string().trim().email('Geçerli bir e-posta adresi girin.'),
  password: z.string().min(8, 'Şifre en az 8 karakter olmalıdır.').max(128),
  classId: z.string().min(1, 'Sınıf seçimi zorunludur.'),
  uidRaw: z.string().trim().min(4, 'RFID kart UID en az 4 karakter olmalıdır.').max(64),
});

const LoginSchema = z.object({
  email: z.string().trim().email('Geçerli bir e-posta adresi girin.'),
  password: z.string().min(1, 'Şifre zorunludur.'),
});

const BootstrapSchema = z.object({
  email: z.string().trim().email('Geçerli bir yönetici e-postası girin.'),
  password: z.string().min(8, 'Yönetici şifresi en az 8 karakter olmalıdır.').max(128),
});

function timingSafeStringMatch(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function getSafeSupabaseCode(err: unknown): string | null {
  if (err instanceof SupabaseAuthFlowError) return err.supabaseCode;
  return null;
}

authRouter.get('/public/config', async (_req, res) => {
  const storageMode = getStorageMode();
  const envAdmin = isAdminEnvConfigured();
  let hasClaimed = false;
  if (storageMode !== 'unconfigured') {
    try {
      hasClaimed = getStore().hasClaimedAdmin();
    } catch {
      hasClaimed = false;
    }
  }
  res.json({
    storageMode,
    productionConfigError: Boolean(getProductionConfigError()),
    adminEnvConfigured: envAdmin,
    adminNeedsBootstrap: !envAdmin && !hasClaimed && storageMode === 'sqlite_preview',
  });
});

authRouter.get('/public/classes', async (_req, res) => {
  try {
    const classes = await getStore().listClasses(true);
    res.json({ classes });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Sınıflar yüklenemedi.';
    if (msg === 'SUPABASE_AUTH_NOT_CONFIGURED') {
      res.status(503).json({
        error: 'SUPABASE_AUTH_NOT_CONFIGURED',
        message: 'Sunucuda veritabanı yapılandırması tamamlanmamış.',
      });
      return;
    }
    res.status(500).json({ error: 'DB_ERROR', message: 'Sınıflar yüklenemedi.' });
  }
});

authRouter.post('/auth/student-register', authRateLimit, async (req, res) => {
  const storageMode = getStorageMode();
  const parsed = StudentRegisterSchema.safeParse(req.body);
  if (!parsed.success) {
    recordAuthAttempt({
      operation: 'register',
      storageMode,
      httpStatus: 400,
      supabaseErrorCode: null,
      errorCategory: 'VALIDATION_ERROR',
      success: false,
    });
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Form verileri geçersiz.' });
    return;
  }

  try {
    const store = getStore();
    const created = await store.registerStudent(parsed.data);
    let accessToken: string | null = (created as { access_token?: string | null }).access_token || null;
    if (!accessToken && getStorageMode() === 'sqlite_preview') {
      accessToken = createStudentSessionToken(created.id, created.email);
    }

    recordAuthAttempt({
      operation: 'register',
      storageMode: getStorageMode(),
      httpStatus: 201,
      supabaseErrorCode: null,
      errorCategory: null,
      success: true,
    });

    res.status(201).json({
      student: {
        id: created.id,
        full_name: created.full_name,
        email: created.email,
        class_id: created.class_id,
        class_name: created.class_name,
        uid_masked: created.uid_masked,
        rfid_status: created.rfid_status,
      },
      access_token: accessToken,
      email_confirmation_required: Boolean((created as { email_confirmation_required?: boolean }).email_confirmation_required),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'AUTH_PROVIDER_ERROR';
    const sbCode = getSafeSupabaseCode(err);

    const respond = (status: number, error: string, message: string) => {
      recordAuthAttempt({
        operation: 'register',
        storageMode,
        httpStatus: status,
        supabaseErrorCode: sbCode,
        errorCategory: error,
        success: false,
      });
      res.status(status).json({ error, message });
    };

    if (msg === 'UID_EXISTS') {
      respond(409, 'UID_EXISTS', 'Bu RFID kart UID kodu başka bir başvuruya veya öğrenciye kayıtlı.');
      return;
    }
    if (msg === 'EMAIL_EXISTS_UNCONFIRMED') {
      respond(
        409,
        'EMAIL_EXISTS_UNCONFIRMED',
        'Bu e-posta adresiyle daha önce kayıt oluşturulmuş ancak e-posta doğrulaması henüz tamamlanmamış. Giriş ekranından doğrulama bağlantısını yeniden isteyebilirsiniz.'
      );
      return;
    }
    if (msg === 'EMAIL_EXISTS') {
      respond(409, 'EMAIL_EXISTS', 'Bu e-posta adresi ile zaten bir hesap bulunuyor.');
      return;
    }
    if (msg === 'INVALID_CREDENTIALS') {
      respond(401, 'INVALID_CREDENTIALS', 'Bu e-posta ile kayıtlı bir hesap var ancak şifre doğru değil.');
      return;
    }
    if (msg === 'EMAIL_NOT_CONFIRMED') {
      respond(403, 'EMAIL_NOT_CONFIRMED', 'Bu hesabın e-posta onayı henüz tamamlanmamış. Giriş ekranından yeni doğrulama bağlantısı isteyin.');
      return;
    }
    if (msg === 'ACCOUNT_DISABLED') {
      respond(403, 'ACCOUNT_DISABLED', 'Bu öğrenci hesabı yönetici tarafından pasife alınmış.');
      return;
    }
    if (msg === 'ROLE_FORBIDDEN') {
      respond(403, 'ROLE_FORBIDDEN', 'Bu e-posta bir öğrenci hesabına ait değil.');
      return;
    }
    if (msg === 'PROFILE_NOT_FOUND') {
      respond(409, 'PROFILE_NOT_FOUND', 'Hesap bulundu ancak öğrenci profili eksik. Yöneticiye bildirin.');
      return;
    }
    if (msg === 'CLASS_NOT_FOUND') {
      respond(400, 'CLASS_NOT_FOUND', 'Seçilen sınıf aktif değil veya bulunamadı.');
      return;
    }
    if (msg === 'INVALID_UID') {
      respond(400, 'INVALID_UID', 'Geçersiz RFID UID formatı.');
      return;
    }
    if (msg === 'WEAK_PASSWORD') {
      respond(400, 'WEAK_PASSWORD', 'Şifre güvenlik kurallarını karşılamıyor (en az 8 karakter kullanın).');
      return;
    }
    if (msg === 'VALIDATION_ERROR') {
      respond(400, 'VALIDATION_ERROR', 'E-posta adresi veya kayıt alanları geçersiz.');
      return;
    }
    if (msg === 'SUPABASE_AUTH_NOT_CONFIGURED') {
      respond(503, msg, 'Kayıt servisi sunucuda yapılandırılmamış.');
      return;
    }
    if (msg === 'AUTH_RATE_LIMITED') {
      respond(429, msg, 'Çok fazla kayıt denemesi yapıldı. Biraz sonra tekrar deneyin.');
      return;
    }
    if (msg === 'AUTH_PROVIDER_UNAVAILABLE' || msg === 'STORAGE_QUERY_FAILED') {
      respond(503, msg, 'Kayıt servisine şu anda ulaşılamıyor. Biraz sonra tekrar deneyin.');
      return;
    }
    if (msg === 'AUTH_PROVIDER_ERROR') {
      respond(502, msg, 'E-posta kayıt servisi bir hata verdi. Lütfen daha sonra tekrar deneyin.');
      return;
    }
    if (msg === 'PROFILE_TRIGGER_FAILED') {
      respond(
        500,
        msg,
        'Hesap kaydı sırasında profil tablosu senkronizasyonu tamamlanamadı (veritabanı tetikleyicisi). Yöneticiye bildirin.'
      );
      return;
    }
    if (msg === 'RFID_SAVE_FAILED') {
      respond(
        500,
        msg,
        'Hesap kaydı tamamlanamadı. Lütfen aynı e-posta ile tekrar kayıt olmadan önce yöneticiye bildirin.'
      );
      return;
    }
    respond(500, 'REGISTER_FAILED', 'Kayıt işlemi tamamlanamadı. Lütfen daha sonra tekrar deneyin.');
  }
});

authRouter.post('/auth/student-login', authRateLimit, async (req, res) => {
  const storageMode = getStorageMode();
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) {
    recordAuthAttempt({
      operation: 'login',
      storageMode,
      httpStatus: 400,
      supabaseErrorCode: null,
      errorCategory: 'VALIDATION_ERROR',
      success: false,
    });
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Bilgiler eksik.' });
    return;
  }

  try {
    const result = await getStore().loginStudent(parsed.data.email, parsed.data.password);
    recordAuthAttempt({
      operation: 'login',
      storageMode: getStorageMode(),
      httpStatus: 200,
      supabaseErrorCode: null,
      errorCategory: null,
      success: true,
    });
    if ('access_token' in result) {
      res.json({
        access_token: result.access_token,
        profile: result.profile,
      });
    } else {
      const token = createStudentSessionToken(result.id, result.email);
      res.json({
        access_token: token,
        profile: result,
      });
    }
  } catch (err) {
    const code = err instanceof Error ? err.message : 'AUTH_PROVIDER_ERROR';
    const sbCode = getSafeSupabaseCode(err);

    const respond = (status: number, error: string, message: string) => {
      recordAuthAttempt({
        operation: 'login',
        storageMode,
        httpStatus: status,
        supabaseErrorCode: sbCode,
        errorCategory: error,
        success: false,
      });
      res.status(status).json({ error, message });
    };

    if (code === 'ROLE_FORBIDDEN') {
      respond(403, 'ROLE_FORBIDDEN', 'Yönetici hesapları bu ekrandan giriş yapamaz.');
      return;
    }
    if (code === 'ACCOUNT_DISABLED') {
      respond(403, 'ACCOUNT_DISABLED', 'Hesabınız yönetici tarafından pasife alınmış.');
      return;
    }
    if (code === 'EMAIL_NOT_CONFIRMED') {
      respond(
        403,
        'EMAIL_NOT_CONFIRMED',
        'E-posta adresiniz henüz doğrulanmamış. Gelen kutusu ve spam klasörünüzü kontrol edin; aşağıdaki düğmeyle yeni doğrulama bağlantısı isteyebilirsiniz.'
      );
      return;
    }
    if (code === 'INVALID_CREDENTIALS') {
      respond(401, 'INVALID_CREDENTIALS', 'E-posta veya şifre hatalı.');
      return;
    }
    if (code === 'AUTH_RATE_LIMITED') {
      respond(429, 'AUTH_RATE_LIMITED', 'Çok fazla deneme yapıldı. Birkaç dakika sonra tekrar deneyin.');
      return;
    }
    if (code === 'SUPABASE_AUTH_NOT_CONFIGURED') {
      respond(503, code, 'Kimlik doğrulama servisi sunucuda yapılandırılamamış.');
      return;
    }
    if (code === 'AUTH_PROVIDER_UNAVAILABLE' || code === 'PROFILE_LOOKUP_FAILED') {
      respond(503, code, 'Kimlik doğrulama servisine şu anda ulaşılamıyor. Biraz sonra tekrar deneyin.');
      return;
    }
    if (code === 'PROFILE_NOT_FOUND') {
      respond(
        409,
        code,
        'Hesabınız oluşturulmuş ancak öğrenci profili bulunamadı. Yeni hesap açmayı tekrar denemeyin; yöneticinize başvurun.'
      );
      return;
    }

    console.error('[Auth] Student login failed:', code);
    respond(502, 'AUTH_PROVIDER_ERROR', 'Giriş hizmeti beklenmeyen bir hata verdi. Lütfen daha sonra tekrar deneyin.');
  }
});

authRouter.post('/auth/student-resend-confirmation', authRateLimit, async (req, res) => {
  const storageMode = getStorageMode();
  const parsed = z.object({ email: z.string().trim().email('Geçerli bir e-posta girin.') }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçerli bir e-posta adresi girin.' });
    return;
  }

  if (storageMode === 'sqlite_preview') {
    res.status(400).json({
      error: 'FEATURE_REQUIRES_SUPABASE',
      message: 'E-posta doğrulama bağlantısı yalnızca Supabase Auth modunda kullanılabilir; önizleme modunda doğrulama gerekmez.',
    });
    return;
  }

  const authClient = createSupabaseAuthClient();
  if (!authClient) {
    recordAuthAttempt({
      operation: 'resend_confirmation',
      storageMode,
      httpStatus: 503,
      supabaseErrorCode: null,
      errorCategory: 'SUPABASE_AUTH_NOT_CONFIGURED',
      success: false,
    });
    res.status(503).json({ error: 'SUPABASE_AUTH_NOT_CONFIGURED', message: 'E-posta doğrulama servisi yapılandırılmamış.' });
    return;
  }

  try {
    const { error } = await authClient.auth.resend({
      type: 'signup',
      email: parsed.data.email.trim().toLowerCase(),
      options: {
        ...(env.appOrigin ? { emailRedirectTo: `${env.appOrigin}/` } : {}),
      },
    });

    if (error) {
      const detail = extractSupabaseAuthErrorDetail(error);
      if (detail.appCode === 'AUTH_RATE_LIMITED') {
        recordAuthAttempt({
          operation: 'resend_confirmation',
          storageMode,
          httpStatus: 429,
          supabaseErrorCode: detail.supabaseCode,
          errorCategory: detail.appCode,
          success: false,
        });
        res.status(429).json({ error: detail.appCode, message: 'Çok sık e-posta istendi. Birkaç dakika sonra tekrar deneyin.' });
        return;
      }
      if (detail.appCode === 'AUTH_PROVIDER_UNAVAILABLE' || detail.appCode === 'SUPABASE_AUTH_NOT_CONFIGURED') {
        recordAuthAttempt({
          operation: 'resend_confirmation',
          storageMode,
          httpStatus: 503,
          supabaseErrorCode: detail.supabaseCode,
          errorCategory: detail.appCode,
          success: false,
        });
        res.status(503).json({ error: detail.appCode, message: 'E-posta servisine şu anda ulaşılamıyor.' });
        return;
      }
      if (!/already confirmed|user not found|not found/i.test(error.message)) {
        console.error('[Auth] Confirmation resend failed:', detail.appCode);
      }
    }

    recordAuthAttempt({
      operation: 'resend_confirmation',
      storageMode,
      httpStatus: 200,
      supabaseErrorCode: null,
      errorCategory: null,
      success: true,
    });
    res.json({
      ok: true,
      message: 'Adres sistemde doğrulama bekliyorsa yeni bağlantı gönderildi. Gelen kutusu ve spam klasörünü kontrol edin.',
    });
  } catch (err) {
    console.error('[Auth] Confirmation resend failed:', err instanceof Error ? err.message : 'unknown');
    recordAuthAttempt({
      operation: 'resend_confirmation',
      storageMode,
      httpStatus: 502,
      supabaseErrorCode: null,
      errorCategory: 'AUTH_PROVIDER_ERROR',
      success: false,
    });
    res.status(502).json({ error: 'AUTH_PROVIDER_ERROR', message: 'Doğrulama e-postası şu anda gönderilemedi.' });
  }
});

authRouter.post('/auth/student-reset-password', authRateLimit, async (req, res) => {
  const storageMode = getStorageMode();
  const parsed = z.object({ email: z.string().trim().email() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçerli bir e-posta girin.' });
    return;
  }

  if (storageMode === 'sqlite_preview') {
    res.status(400).json({
      error: 'FEATURE_REQUIRES_SUPABASE',
      message: 'Şifre sıfırlama e-postası yalnızca Supabase Auth modunda kullanılabilir.',
    });
    return;
  }

  const authClient = createSupabaseAuthClient();
  if (!authClient) {
    recordAuthAttempt({
      operation: 'reset_password',
      storageMode,
      httpStatus: 503,
      supabaseErrorCode: null,
      errorCategory: 'SUPABASE_AUTH_NOT_CONFIGURED',
      success: false,
    });
    res.status(503).json({
      error: 'SUPABASE_AUTH_NOT_CONFIGURED',
      message: 'Şifre sıfırlama servisi yapılandırılmamış.',
    });
    return;
  }

  const redirectTo = env.appOrigin ? `${env.appOrigin}/` : undefined;
  const { error } = await authClient.auth.resetPasswordForEmail(parsed.data.email.trim().toLowerCase(), { redirectTo });
  if (error) {
    const detail = extractSupabaseAuthErrorDetail(error);
    const status =
      detail.appCode === 'AUTH_RATE_LIMITED'
        ? 429
        : detail.appCode === 'AUTH_PROVIDER_UNAVAILABLE' || detail.appCode === 'SUPABASE_AUTH_NOT_CONFIGURED'
          ? 503
          : 502;
    recordAuthAttempt({
      operation: 'reset_password',
      storageMode,
      httpStatus: status,
      supabaseErrorCode: detail.supabaseCode,
      errorCategory: detail.appCode,
      success: false,
    });
    res.status(status).json({ error: detail.appCode, message: 'Şifre sıfırlama bağlantısı şu anda gönderilemedi. Daha sonra tekrar deneyin.' });
    return;
  }

  recordAuthAttempt({
    operation: 'reset_password',
    storageMode,
    httpStatus: 200,
    supabaseErrorCode: null,
    errorCategory: null,
    success: true,
  });
  res.json({ ok: true, message: 'Şifre sıfırlama bağlantısı e-posta adresinize gönderildi.' });
});

authRouter.get('/auth/admin-session', (req, res) => {
  const email = readAdminFromRequest(req);
  const envAdmin = isAdminEnvConfigured();
  const storageMode = getStorageMode();
  let hasClaimed = false;
  if (storageMode !== 'unconfigured') {
    try {
      hasClaimed = getStore().hasClaimedAdmin();
    } catch {
      hasClaimed = false;
    }
  }
  res.json({
    authenticated: Boolean(email),
    email: email || null,
    needsBootstrap: !envAdmin && !hasClaimed && storageMode === 'sqlite_preview',
  });
});

authRouter.post('/auth/admin-bootstrap', authRateLimit, (req, res) => {
  if (isAdminEnvConfigured() || getStorageMode() !== 'sqlite_preview') {
    res.status(403).json({ error: 'BOOTSTRAP_DISABLED', message: 'Yönetici kimlik bilgileri ortam değişkenleri ile yönetiliyor.' });
    return;
  }
  const store = getStore();
  if (store.hasClaimedAdmin()) {
    res.status(409).json({ error: 'ALREADY_CLAIMED', message: 'İlk yönetici hesabı zaten oluşturulmuş.' });
    return;
  }

  const parsed = BootstrapSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Geçersiz bilgiler.' });
    return;
  }

  store.claimFirstAdmin(parsed.data.email, parsed.data.password);
  const token = createAdminSessionToken(parsed.data.email.toLowerCase());
  setAdminCookie(req, res, token);
  res.status(201).json({ authenticated: true, email: parsed.data.email.toLowerCase() });
});

authRouter.post('/auth/admin-login', authRateLimit, (req, res) => {
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'E-posta ve şifre gerekli.' });
    return;
  }

  const inputEmail = parsed.data.email.trim().toLowerCase();
  const inputPass = parsed.data.password;

  if (isAdminEnvConfigured()) {
    const okEmail = timingSafeStringMatch(inputEmail, env.adminEmail);
    const okPass = timingSafeStringMatch(inputPass, env.adminPassword);
    if (!okEmail || !okPass) {
      res.status(401).json({ error: 'INVALID_ADMIN_CREDENTIALS', message: 'Yönetici e-posta veya şifresi hatalı.' });
      return;
    }
    const token = createAdminSessionToken(inputEmail);
    setAdminCookie(req, res, token);
    res.json({ authenticated: true, email: inputEmail });
    return;
  }

  if (getStorageMode() === 'sqlite_preview') {
    const store = getStore();
    if (!store.hasClaimedAdmin()) {
      res.status(412).json({ error: 'ADMIN_BOOTSTRAP_REQUIRED', message: 'Önce ilk yönetici hesabını oluşturun.' });
      return;
    }
    if (!store.verifyClaimedAdmin(inputEmail, inputPass)) {
      res.status(401).json({ error: 'INVALID_ADMIN_CREDENTIALS', message: 'Yönetici e-posta veya şifresi hatalı.' });
      return;
    }
    const token = createAdminSessionToken(inputEmail);
    setAdminCookie(req, res, token);
    res.json({ authenticated: true, email: inputEmail });
    return;
  }

  res.status(503).json({
    error: 'ADMIN_ENV_MISSING',
    message: 'Sunucuda ADMIN_EMAIL ve ADMIN_PASSWORD ortam değişkenleri tanımlı değil.',
  });
});

authRouter.post('/auth/admin-logout', (req, res) => {
  clearAdminCookie(req, res);
  res.json({ ok: true });
});
