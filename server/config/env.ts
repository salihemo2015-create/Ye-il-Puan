import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

const ephemeralSessionSecret = crypto.randomBytes(32).toString('hex');

export const env = {
  port: Number(process.env.PORT) || 3000,
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  cookieSecure: process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production',
  appOrigin: (process.env.APP_ORIGIN || process.env.APP_URL || '').trim(),
  supabaseUrl: (process.env.SUPABASE_URL || '').trim(),
  supabaseAnonKey: (process.env.SUPABASE_ANON_KEY || '').trim(),
  supabaseServiceRoleKey: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  adminEmail: (process.env.ADMIN_EMAIL || '').trim().toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || '',
  adminSessionSecret: (process.env.ADMIN_SESSION_SECRET || '').trim() || ephemeralSessionSecret,
  adminSessionSecretFromEnv: Boolean((process.env.ADMIN_SESSION_SECRET || '').trim()),
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  geminiModel: (process.env.GEMINI_MODEL || 'gemini-4-hydrogen').trim(),
  deviceAudioKey: (process.env.DEVICE_AUDIO_KEY || '').trim(),
  supabaseVoiceBucket: (process.env.SUPABASE_VOICE_BUCKET || 'voice-clips').trim(),
};

export type SupabaseKeyRole = 'missing' | 'anon' | 'service_role' | 'unknown';

export function inspectSupabaseKeyRole(key: string): SupabaseKeyRole {
  const trimmed = key.trim();
  if (!trimmed) return 'missing';
  if (trimmed.startsWith('sb_publishable_')) return 'anon';
  if (trimmed.startsWith('sb_secret_')) return 'service_role';

  const parts = trimmed.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
        role?: unknown;
      };
      if (payload.role === 'anon') return 'anon';
      if (payload.role === 'service_role') return 'service_role';
    } catch {
      return 'unknown';
    }
  }
  return 'unknown';
}

export function isValidSupabaseUrl(urlRaw: string, requireHttps = false): boolean {
  const trimmed = urlRaw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (requireHttps) return parsed.protocol === 'https:';
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export interface SupabaseConfigEvaluation {
  urlConfigured: boolean;
  urlValid: boolean;
  anonKeyConfigured: boolean;
  anonKeyRole: SupabaseKeyRole;
  serviceRoleKeyConfigured: boolean;
  serviceRoleKeyRole: SupabaseKeyRole;
  keysDistinct: boolean;
  ready: boolean;
  issues: string[];
}

export function evaluateSupabaseConfig(input: {
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey: string;
  isProd?: boolean;
}): SupabaseConfigEvaluation {
  const url = input.supabaseUrl.trim();
  const anon = input.supabaseAnonKey.trim();
  const serviceRole = input.supabaseServiceRoleKey.trim();
  const issues: string[] = [];

  const urlConfigured = Boolean(url);
  const urlValid = isValidSupabaseUrl(url, Boolean(input.isProd));
  if (!urlConfigured) {
    issues.push('SUPABASE_URL tanımlı değil.');
  } else if (!urlValid) {
    issues.push('SUPABASE_URL geçerli bir Supabase URL adresi değil.');
  }

  const anonKeyConfigured = Boolean(anon);
  const anonKeyRole = inspectSupabaseKeyRole(anon);
  if (!anonKeyConfigured) {
    issues.push('SUPABASE_ANON_KEY tanımlı değil.');
  } else if (anonKeyRole === 'service_role') {
    issues.push('SUPABASE_ANON_KEY alanına yanlışlıkla service_role anahtarı girilmiş.');
  }

  const serviceRoleKeyConfigured = Boolean(serviceRole);
  const serviceRoleKeyRole = inspectSupabaseKeyRole(serviceRole);
  if (!serviceRoleKeyConfigured) {
    issues.push('SUPABASE_SERVICE_ROLE_KEY tanımlı değil.');
  } else if (serviceRoleKeyRole === 'anon') {
    issues.push('SUPABASE_SERVICE_ROLE_KEY alanına yanlışlıkla anon/publishable anahtar girilmiş.');
  }

  const keysDistinct = !anon || !serviceRole || anon !== serviceRole;
  if (anon && serviceRole && !keysDistinct) {
    issues.push('SUPABASE_ANON_KEY ile SUPABASE_SERVICE_ROLE_KEY aynı olamaz.');
  }

  const ready =
    urlConfigured &&
    urlValid &&
    anonKeyConfigured &&
    anonKeyRole !== 'service_role' &&
    serviceRoleKeyConfigured &&
    serviceRoleKeyRole !== 'anon' &&
    keysDistinct;

  return {
    urlConfigured,
    urlValid,
    anonKeyConfigured,
    anonKeyRole,
    serviceRoleKeyConfigured,
    serviceRoleKeyRole,
    keysDistinct,
    ready,
    issues,
  };
}

export function getSupabaseConfigStatus(): SupabaseConfigEvaluation {
  return evaluateSupabaseConfig({
    supabaseUrl: env.supabaseUrl,
    supabaseAnonKey: env.supabaseAnonKey,
    supabaseServiceRoleKey: env.supabaseServiceRoleKey,
    isProd: env.isProd,
  });
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfigStatus().ready;
}

export function isAdminEnvConfigured(): boolean {
  return Boolean(env.adminEmail && env.adminPassword);
}

