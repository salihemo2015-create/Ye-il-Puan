import crypto from 'node:crypto';
import { env, getSupabaseConfigStatus } from '../config/env';
import { getStorageMode, getStore, type StorageMode } from './db';
import { createSupabaseAuthClient, getSupabaseAdmin } from './supabaseAdmin';

export type AuthOperation = 'register' | 'login' | 'resend_confirmation' | 'reset_password';

export interface AuthAttemptLogEntry {
  requestId: string;
  timestamp: string;
  operation: AuthOperation;
  storageMode: StorageMode;
  httpStatus: number;
  supabaseErrorCode: string | null;
  errorCategory: string | null;
  success: boolean;
}

const MAX_AUTH_LOGS = 100;
const recentAuthLogs: AuthAttemptLogEntry[] = [];

export function recordAuthAttempt(entry: Omit<AuthAttemptLogEntry, 'requestId' | 'timestamp'>): AuthAttemptLogEntry {
  const full: AuthAttemptLogEntry = {
    requestId: crypto.randomUUID().slice(0, 8),
    timestamp: new Date().toISOString(),
    operation: entry.operation,
    storageMode: entry.storageMode,
    httpStatus: entry.httpStatus,
    supabaseErrorCode: entry.supabaseErrorCode,
    errorCategory: entry.errorCategory,
    success: entry.success,
  };
  recentAuthLogs.unshift(full);
  if (recentAuthLogs.length > MAX_AUTH_LOGS) {
    recentAuthLogs.length = MAX_AUTH_LOGS;
  }
  return full;
}

export function getRecentAuthDiagnosticLogs(): AuthAttemptLogEntry[] {
  return [...recentAuthLogs];
}

export function clearAuthAttemptLogs(): void {
  recentAuthLogs.length = 0;
}

export function clearAuthDiagnosticLogsForTest(): void {
  clearAuthAttemptLogs();
}

export type CheckStatus = 'green' | 'yellow' | 'red';

export interface DiagnosticCheckItem {
  key: string;
  label: string;
  status: CheckStatus;
  summary: string;
  detail: string;
}

export interface AuthDiagnosticsReport {
  checkedAt: string;
  overallStatus: CheckStatus;
  storageMode: StorageMode;
  isProd: boolean;
  appOriginConfigured: boolean;
  adminSessionSecretConfigured: boolean;
  checks: DiagnosticCheckItem[];
  recentLogs: AuthAttemptLogEntry[];
}

export async function runAuthSystemDiagnostics(): Promise<AuthDiagnosticsReport> {
  const sbConfig = getSupabaseConfigStatus();
  const storageMode = getStorageMode();
  const checks: DiagnosticCheckItem[] = [];

  // 1. SUPABASE_URL
  checks.push({
    key: 'supabase_url',
    label: 'SUPABASE_URL Yapılandırması',
    status: sbConfig.urlConfigured && sbConfig.urlValid ? 'green' : env.isProd ? 'red' : 'yellow',
    summary: sbConfig.urlConfigured && sbConfig.urlValid ? 'Geçerli' : sbConfig.urlConfigured ? 'Hatalı Biçim' : 'Tanımlı Değil',
    detail:
      sbConfig.urlConfigured && sbConfig.urlValid
        ? 'Sunucuda geçerli bir Supabase URL adresi tanımlı.'
        : sbConfig.urlConfigured
          ? 'SUPABASE_URL geçerli bir HTTP/HTTPS adresi olarak çözümlenemedi.'
          : 'SUPABASE_URL ortam değişkeni boş.',
  });

  // 2. Key separation (ANON vs SERVICE_ROLE)
  const keysOk =
    sbConfig.anonKeyConfigured &&
    sbConfig.serviceRoleKeyConfigured &&
    sbConfig.anonKeyRole !== 'service_role' &&
    sbConfig.serviceRoleKeyRole !== 'anon' &&
    sbConfig.keysDistinct;
  checks.push({
    key: 'supabase_keys',
    label: 'Anahtar Ayrımı (Anon / Service Role)',
    status: keysOk ? 'green' : env.isProd ? 'red' : 'yellow',
    summary: keysOk ? 'Ayrıştırılmış' : 'Eksik veya Hatalı',
    detail: keysOk
      ? 'Öğrenci Auth işlemleri için anon/publishable, veritabanı işlemleri için service_role anahtarı ayrı tanımlı.'
      : sbConfig.issues.filter((i) => !i.startsWith('SUPABASE_URL')).join(' ') ||
        'SUPABASE_ANON_KEY ve SUPABASE_SERVICE_ROLE_KEY tanımlanmalıdır.',
  });

  // 3. Storage mode
  checks.push({
    key: 'storage_mode',
    label: 'Aktif Depolama Modu',
    status: storageMode === 'supabase' ? 'green' : env.isProd || storageMode === 'unconfigured' ? 'red' : 'yellow',
    summary:
      storageMode === 'supabase'
        ? 'supabase'
        : storageMode === 'sqlite_preview'
          ? 'sqlite_preview (Geliştirme)'
          : 'Yapılandırılmamış (Kritik)',
    detail:
      storageMode === 'supabase'
        ? 'Gerçek Supabase PostgreSQL + Supabase Auth kullanılıyor.'
        : storageMode === 'sqlite_preview'
          ? 'Geliştirme/önizleme modunda yerel SQLite kullanılıyor; üretimde Render kalıcı veri için Supabase zorunludur.'
          : 'Üretim ortamında Supabase yapılandırması eksik olduğu için kayıt ve giriş engellendi.',
  });

  if (storageMode !== 'supabase') {
    const devMode = storageMode === 'sqlite_preview';
    let classesOk = false;
    if (devMode) {
      try {
        const cls = await getStore().listClasses(true);
        classesOk = cls.length > 0;
      } catch {
        classesOk = false;
      }
    }
    checks.push({
      key: 'sqlite_tables',
      label: 'Önizleme Veritabanı (Sınıflar / Tablolar)',
      status: devMode && classesOk ? 'yellow' : 'red',
      summary: devMode && classesOk ? 'SQLite Önizleme Hazır' : 'Erişilemiyor',
      detail: devMode
        ? 'Yerel SQLite sınıfları ve tabloları çalışıyor; Supabase bağlantısı etkin değil.'
        : 'Supabase bağlantısı kurulmadan veritabanı tabloları doğrulanamaz.',
    });

    return {
      checkedAt: new Date().toISOString(),
      overallStatus: checks.some((c) => c.status === 'red') ? 'red' : 'yellow',
      storageMode,
      isProd: env.isProd,
      appOriginConfigured: Boolean(env.appOrigin),
      adminSessionSecretConfigured: env.adminSessionSecretFromEnv,
      checks,
      recentLogs: getRecentAuthDiagnosticLogs(),
    };
  }

  // Live Supabase Checks
  const adminClient = getSupabaseAdmin();
  const authClient = createSupabaseAuthClient();

  // 4. Supabase Auth Connection (/auth/v1/health with anon key)
  if (!authClient) {
    checks.push({
      key: 'supabase_auth',
      label: 'Supabase Auth Bağlantısı',
      status: 'red',
      summary: 'İstemci Oluşturulamadı',
      detail: 'SUPABASE_ANON_KEY eksik veya geçersiz olduğu için Auth istemcisi başlatılamadı.',
    });
  } else {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(`${env.supabaseUrl.replace(/\/+$/, '')}/auth/v1/health`, {
        headers: { apikey: env.supabaseAnonKey },
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));
      checks.push({
        key: 'supabase_auth',
        label: 'Supabase Auth Bağlantısı',
        status: res.ok ? 'green' : 'red',
        summary: res.ok ? 'Bağlı' : `HTTP ${res.status}`,
        detail: res.ok
          ? 'Supabase Auth servisi (GoTrue) anon anahtar ile yanıt veriyor.'
          : `Supabase Auth sağlık kontrolü HTTP ${res.status} döndürdü. SUPABASE_ANON_KEY ve URL değerini kontrol edin.`,
      });
    } catch {
      checks.push({
        key: 'supabase_auth',
        label: 'Supabase Auth Bağlantısı',
        status: 'red',
        summary: 'Bağlanılamadı',
        detail: 'Supabase Auth servisine ağ üzerinden erişilemedi veya zaman aşımı oluştu.',
      });
    }
  }

  // 5. Supabase Admin Connection
  let authUsersSample: Array<{ id: string; email?: string; email_confirmed_at?: string | null }> = [];
  let adminOk = false;
  if (!adminClient) {
    checks.push({
      key: 'supabase_admin',
      label: 'Supabase Admin Bağlantısı',
      status: 'red',
      summary: 'Başlatılamadı',
      detail: 'SUPABASE_SERVICE_ROLE_KEY eksik veya hatalı.',
    });
  } else {
    try {
      const { data, error } = await adminClient.auth.admin.listUsers({ page: 1, perPage: 25 });
      if (error) {
        checks.push({
          key: 'supabase_admin',
          label: 'Supabase Admin Bağlantısı',
          status: 'red',
          summary: 'Yetki / API Hatası',
          detail: `Admin API hatası (${error.code || error.status || 'bilinmiyor'}). SERVICE_ROLE anahtarını doğrulayın.`,
        });
      } else {
        adminOk = true;
        authUsersSample = (data?.users || []).map((u) => ({
          id: u.id,
          email: u.email,
          email_confirmed_at: u.email_confirmed_at ?? null,
        }));
        checks.push({
          key: 'supabase_admin',
          label: 'Supabase Admin Bağlantısı',
          status: 'green',
          summary: 'Bağlı',
          detail: 'Service role anahtarı ile Supabase Admin Auth API çalışıyor.',
        });
      }
    } catch {
      checks.push({
        key: 'supabase_admin',
        label: 'Supabase Admin Bağlantısı',
        status: 'red',
        summary: 'Erişim Hatası',
        detail: 'Supabase Admin API isteği başarısız oldu.',
      });
    }
  }

  // 6. Database tables: classes, profiles, rfid_cards
  let profilesOk = false;
  if (adminClient) {
    const [clsRes, profRes, rfidRes] = await Promise.all([
      adminClient.from('classes').select('id', { count: 'exact', head: true }).eq('is_active', true),
      adminClient.from('profiles').select('id', { count: 'exact', head: true }),
      adminClient.from('rfid_cards').select('id', { count: 'exact', head: true }),
    ]);

    const clsCount = clsRes.count ?? 0;
    checks.push({
      key: 'classes_table',
      label: 'classes Tablosu',
      status: clsRes.error ? 'red' : clsCount > 0 ? 'green' : 'yellow',
      summary: clsRes.error ? 'Erişim Hatası' : clsCount > 0 ? `${clsCount} aktif sınıf` : 'Aktif sınıf yok',
      detail: clsRes.error
        ? `classes tablosu okunamadı (${clsRes.error.code || clsRes.error.message}). schema.sql uygulandığından emin olun.`
        : clsCount > 0
          ? 'Kayıt formunda gösterilecek aktif sınıflar mevcut.'
          : 'classes tablosu erişilebilir ancak aktif sınıf yok (seed.sql çalıştırılmalı).',
    });

    profilesOk = !profRes.error;
    checks.push({
      key: 'profiles_table',
      label: 'profiles Tablosu',
      status: profRes.error ? 'red' : 'green',
      summary: profRes.error ? 'Erişim Hatası' : `${profRes.count ?? 0} profil`,
      detail: profRes.error
        ? `profiles tablosu okunamadı (${profRes.error.code || profRes.error.message}).`
        : 'Öğrenci ve yönetici profilleri tablosu erişilebilir.',
    });

    checks.push({
      key: 'rfid_table',
      label: 'rfid_cards Tablosu',
      status: rfidRes.error ? 'red' : 'green',
      summary: rfidRes.error ? 'Erişim Hatası' : `${rfidRes.count ?? 0} kart kaydı`,
      detail: rfidRes.error
        ? `rfid_cards tablosu okunamadı (${rfidRes.error.code || rfidRes.error.message}).`
        : 'RFID kart kayıtları tablosu erişilebilir.',
    });

    // 7. Auth Trigger & auth.users <-> profiles Sync Check
    if (adminOk && profilesOk) {
      if (authUsersSample.length === 0) {
        checks.push({
          key: 'auth_trigger',
          label: 'Auth Trigger & Profil Senkronizasyonu',
          status: 'yellow',
          summary: 'Henüz Auth kullanıcısı yok',
          detail:
            'auth.users tablosunda henüz kayıt bulunmadığı için handle_new_user trigger sonucu örneklenemedi; ilk kayıtta otomatik doğrulanır.',
        });
      } else {
        const ids = authUsersSample.map((u) => u.id);
        const { data: matchedProfiles, error: matchErr } = await adminClient
          .from('profiles')
          .select('id')
          .in('id', ids);
        if (matchErr) {
          checks.push({
            key: 'auth_trigger',
            label: 'Auth Trigger & Profil Senkronizasyonu',
            status: 'red',
            summary: 'Karşılaştırılamadı',
            detail: 'Profil eşleşmesi kontrol edilirken sorgu hatası oluştu.',
          });
        } else {
          const matchedSet = new Set((matchedProfiles || []).map((p) => p.id));
          const missingCount = ids.filter((id) => !matchedSet.has(id)).length;
          checks.push({
            key: 'auth_trigger',
            label: 'Auth Trigger & Profil Senkronizasyonu',
            status: missingCount === 0 ? 'green' : 'red',
            summary: missingCount === 0 ? 'Senkronize' : `${missingCount} eksik profil`,
            detail:
              missingCount === 0
                ? `Kontrol edilen ${ids.length} Auth kullanıcısının tamamında karşılık gelen profiles satırı mevcut.`
                : `${ids.length} Auth kullanıcısının ${missingCount} tanesinde profiles satırı eksik! handle_new_user() trigger kurulumunu kontrol edin.`,
          });
        }
      }
    }
  }

  const hasRed = checks.some((c) => c.status === 'red');
  const hasYellow = checks.some((c) => c.status === 'yellow');
  return {
    checkedAt: new Date().toISOString(),
    overallStatus: hasRed ? 'red' : hasYellow ? 'yellow' : 'green',
    storageMode,
    isProd: env.isProd,
    appOriginConfigured: Boolean(env.appOrigin),
    adminSessionSecretConfigured: env.adminSessionSecretFromEnv,
    checks,
    recentLogs: getRecentAuthDiagnosticLogs(),
  };
}
