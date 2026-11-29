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
import { getStorageMode, getStore } from '../services/db';
import { createSupabaseAuthClient } from '../services/supabaseAdmin';
import { classifySupabaseAuthError } from '../services/authErrors';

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

authRouter.get('/public/config', async (_req, res) => {
  const store = getStore();
  const storageMode = getStorageMode();
  const envAdmin = isAdminEnvConfigured();
  const hasClaimed = store.hasClaimedAdmin();
  res.json({
    storageMode,
    supabaseUrl: env.supabaseUrl || null,
    supabaseAnonKey: env.supabaseAnonKey || null,
    adminEnvConfigured: envAdmin,
    adminNeedsBootstrap: !envAdmin && !hasClaimed && storageMode === 'sqlite_preview',
  });
});

authRouter.get('/public/classes', async (_req, res) => {
  try {
    const classes = await getStore().listClasses(true);
    res.json({ classes });
  } catch (err) {
    res.status(500).json({ error: 'DB_ERROR', message: err instanceof Error ? err.message : 'Sınıflar yüklenemedi.' });
  }
});

authRouter.post('/auth/student-register', authRateLimit, async (req, res) => {
  const parsed = StudentRegisterSchema.safeParse(req.body);
  if (!parsed.success) {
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
    const msg = err instanceof Error ? err.message : 'Kayıt başarısız.';
    if (msg === 'UID_EXISTS') {
      res.status(409).json({ error: 'UID_EXISTS', message: 'Bu RFID kart UID kodu başka bir başvuruya veya öğrenciye kayıtlı.' });
      return;
    }
    if (msg === 'EMAIL_EXISTS') {
      res.status(409).json({ error: 'EMAIL_EXISTS', message: 'Bu e-posta adresi ile zaten bir hesap bulunuyor.' });
      return;
    }
    if (msg === 'CLASS_NOT_FOUND') {
      res.status(400).json({ error: 'CLASS_NOT_FOUND', message: 'Seçilen sınıf aktif değil veya bulunamadı.' });
      return;
    }
    if (msg === 'INVALID_UID') {
      res.status(400).json({ error: 'INVALID_UID', message: 'Geçersiz RFID UID formatı.' });
      return;
    }
    if (msg === 'SUPABASE_AUTH_NOT_CONFIGURED') {
      res.status(503).json({ error: msg, message: 'Kayıt servisi sunucuda yapılandırılmamış.' });
      return;
    }
    if (msg === 'AUTH_RATE_LIMITED') {
      res.status(429).json({ error: msg, message: 'Çok fazla kayıt denemesi yapıldı. Biraz sonra tekrar deneyin.' });
      return;
    }
    if (msg === 'AUTH_PROVIDER_UNAVAILABLE' || msg === 'STORAGE_QUERY_FAILED') {
      res.status(503).json({ error: msg, message: 'Kayıt servisine şu anda ulaşılamıyor. Biraz sonra tekrar deneyin.' });
      return;
    }
    if (msg === 'AUTH_PROVIDER_ERROR') {
      res.status(502).json({ error: msg, message: 'E-posta kayıt servisi bir hata verdi. Lütfen daha sonra tekrar deneyin.' });
      return;
    }
    if (msg === 'RFID_SAVE_FAILED') {
      res.status(500).json({ error: msg, message: 'Hesap kaydı tamamlanamadı. Lütfen aynı e-posta ile tekrar kayıt olmadan önce yöneticiye bildirin.' });
      return;
    }
    res.status(500).json({ error: 'REGISTER_FAILED', message: 'Kayıt işlemi tamamlanamadı. Lütfen daha sonra tekrar deneyin.' });
  }
});

authRouter.post('/auth/student-login', authRateLimit, async (req, res) => {
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Bilgiler eksik.' });
    return;
  }

  try {
    const result = await getStore().loginStudent(parsed.data.email, parsed.data.password);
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

    if (code === 'ROLE_FORBIDDEN') {
      res.status(403).json({ error: 'ROLE_FORBIDDEN', message: 'Yönetici hesapları bu ekrandan giriş yapamaz.' });
      return;
    }
    if (code === 'ACCOUNT_DISABLED') {
      res.status(403).json({ error: 'ACCOUNT_DISABLED', message: 'Hesabınız yönetici tarafından pasife alınmış.' });
      return;
    }
    if (code === 'EMAIL_NOT_CONFIRMED') {
      res.status(403).json({
        error: 'EMAIL_NOT_CONFIRMED',
        message: 'E-posta adresiniz henüz doğrulanmamış. Gelen kutusu ve spam klasörünüzü kontrol edin; aşağıdaki düğmeyle yeni doğrulama bağlantısı isteyebilirsiniz.',
      });
      return;
    }
    if (code === 'INVALID_CREDENTIALS') {
      res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'E-posta veya şifre hatalı.' });
      return;
    }
    if (code === 'AUTH_RATE_LIMITED') {
      res.status(429).json({ error: 'AUTH_RATE_LIMITED', message: 'Çok fazla deneme yapıldı. Birkaç dakika sonra tekrar deneyin.' });
      return;
    }
    if (code === 'SUPABASE_AUTH_NOT_CONFIGURED') {
      res.status(503).json({ error: code, message: 'Kimlik doğrulama servisi sunucuda yapılandırılamamış.' });
      return;
    }
    if (code === 'AUTH_PROVIDER_UNAVAILABLE' || code === 'PROFILE_LOOKUP_FAILED') {
      res.status(503).json({ error: code, message: 'Kimlik doğrulama servisine şu anda ulaşılamıyor. Biraz sonra tekrar deneyin.' });
      return;
    }
    if (code === 'PROFILE_NOT_FOUND') {
      res.status(409).json({
        error: code,
        message: 'Hesabınız oluşturulmuş ancak öğrenci profili bulunamadı. Yeni hesap açmayı tekrar denemeyin; yöneticinize başvurun.',
      });
      return;
    }

    console.error('[Auth] Student login failed:', code);
    res.status(502).json({ error: 'AUTH_PROVIDER_ERROR', message: 'Giriş hizmeti beklenmeyen bir hata verdi. Lütfen daha sonra tekrar deneyin.' });
  }
});

authRouter.post('/auth/student-resend-confirmation', authRateLimit, async (req, res) => {
  const parsed = z.object({ email: z.string().trim().email('Geçerli bir e-posta girin.') }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçerli bir e-posta adresi girin.' });
    return;
  }

  const authClient = createSupabaseAuthClient();
  if (!authClient) {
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
      const code = classifySupabaseAuthError(error);
      if (code === 'AUTH_RATE_LIMITED') {
        res.status(429).json({ error: code, message: 'Çok sık e-posta istendi. Birkaç dakika sonra tekrar deneyin.' });
        return;
      }
      if (code === 'AUTH_PROVIDER_UNAVAILABLE') {
        res.status(503).json({ error: code, message: 'E-posta servisine şu anda ulaşılamıyor.' });
        return;
      }
      // Keep this response generic to avoid revealing whether an address exists.
      if (!/already confirmed|user not found|not found/i.test(error.message)) {
        console.error('[Auth] Confirmation resend failed:', code);
      }
    }

    res.json({
      ok: true,
      message: 'Adres sistemde doğrulama bekliyorsa yeni bağlantı gönderildi. Gelen kutusu ve spam klasörünü kontrol edin.',
    });
  } catch (err) {
    console.error('[Auth] Confirmation resend failed:', err instanceof Error ? err.message : 'unknown');
    res.status(502).json({ error: 'AUTH_PROVIDER_ERROR', message: 'Doğrulama e-postası şu anda gönderilemedi.' });
  }
});

authRouter.post('/auth/student-reset-password', authRateLimit, async (req, res) => {
  const parsed = z.object({ email: z.string().trim().email() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçerli bir e-posta girin.' });
    return;
  }

  const authClient = createSupabaseAuthClient();
  if (!authClient) {
    res.status(503).json({
      error: 'SUPABASE_AUTH_NOT_CONFIGURED',
      message: 'Şifre sıfırlama servisi yapılandırılmamış.',
    });
    return;
  }

  const redirectTo = env.appOrigin ? `${env.appOrigin}/` : undefined;
  const { error } = await authClient.auth.resetPasswordForEmail(parsed.data.email.trim().toLowerCase(), { redirectTo });
  if (error) {
    const code = classifySupabaseAuthError(error);
    const status = code === 'AUTH_RATE_LIMITED' ? 429 : 502;
    res.status(status).json({ error: code, message: 'Şifre sıfırlama bağlantısı şu anda gönderilemedi. Daha sonra tekrar deneyin.' });
    return;
  }
  res.json({ ok: true, message: 'Şifre sıfırlama bağlantısı e-posta adresinize gönderildi.' });
});

authRouter.get('/auth/admin-session', (req, res) => {
  const email = readAdminFromRequest(req);
  const envAdmin = isAdminEnvConfigured();
  const hasClaimed = getStore().hasClaimedAdmin();
  res.json({
    authenticated: Boolean(email),
    email: email || null,
    needsBootstrap: !envAdmin && !hasClaimed && getStorageMode() === 'sqlite_preview',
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
