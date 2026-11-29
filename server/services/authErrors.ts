export type SupabaseAuthFailureCode =
  | 'EMAIL_NOT_CONFIRMED'
  | 'INVALID_CREDENTIALS'
  | 'EMAIL_EXISTS'
  | 'WEAK_PASSWORD'
  | 'VALIDATION_ERROR'
  | 'AUTH_RATE_LIMITED'
  | 'SUPABASE_AUTH_NOT_CONFIGURED'
  | 'AUTH_PROVIDER_UNAVAILABLE'
  | 'AUTH_PROVIDER_ERROR';

export interface SupabaseAuthErrorDetail {
  appCode: SupabaseAuthFailureCode;
  supabaseCode: string | null;
  errorName: string | null;
  httpStatus: number;
}

export class SupabaseAuthFlowError extends Error {
  appCode: string;
  supabaseCode: string | null;
  httpStatus: number;

  constructor(
    appCode: string,
    opts?: { supabaseCode?: string | null; httpStatus?: number }
  ) {
    super(appCode);
    this.name = 'SupabaseAuthFlowError';
    this.appCode = appCode;
    this.supabaseCode = opts?.supabaseCode ?? null;
    this.httpStatus = opts?.httpStatus ?? 0;
  }
}

export function extractSupabaseAuthErrorDetail(error: unknown): SupabaseAuthErrorDetail {
  const candidate = (error && typeof error === 'object' ? error : {}) as {
    code?: unknown;
    error_code?: unknown;
    name?: unknown;
    message?: unknown;
    status?: unknown;
  };
  const rawCode = String(candidate.code ?? candidate.error_code ?? '').trim();
  const errorName = String(candidate.name ?? '').trim() || null;
  const httpStatus = Number(candidate.status ?? 0) || 0;
  const appCode = classifySupabaseAuthError(error);

  return {
    appCode,
    supabaseCode: rawCode || null,
    errorName,
    httpStatus,
  };
}

/**
 * Converts Supabase Auth errors into stable application error codes.
 * Uses error.code, error.name, HTTP status, and message patterns without
 * leaking raw provider internals to students.
 */
export function classifySupabaseAuthError(error: unknown): SupabaseAuthFailureCode {
  const candidate = (error && typeof error === 'object' ? error : {}) as {
    code?: unknown;
    error_code?: unknown;
    name?: unknown;
    message?: unknown;
    status?: unknown;
  };
  const code = String(candidate.code ?? candidate.error_code ?? '').trim().toLowerCase();
  const name = String(candidate.name ?? '').trim().toLowerCase();
  const message = String(candidate.message ?? error ?? '').toLowerCase();
  const status = Number(candidate.status ?? 0) || 0;

  if (
    code === 'email_not_confirmed' ||
    code === 'provider_email_needs_verification' ||
    /email not confirmed|email is not confirmed|email not verified/.test(message)
  ) {
    return 'EMAIL_NOT_CONFIRMED';
  }

  if (
    code === 'invalid_credentials' ||
    /invalid login credentials|invalid email or password/.test(message)
  ) {
    return 'INVALID_CREDENTIALS';
  }

  if (
    code === 'user_already_exists' ||
    code === 'email_exists' ||
    /user already registered|already registered|already exists/.test(message)
  ) {
    return 'EMAIL_EXISTS';
  }

  if (
    code === 'weak_password' ||
    name === 'authweakpassworderror' ||
    /password should be at least|weak password/.test(message)
  ) {
    return 'WEAK_PASSWORD';
  }

  if (
    code === 'email_address_invalid' ||
    code === 'validation_failed' ||
    /unable to validate email address|invalid email/.test(message)
  ) {
    return 'VALIDATION_ERROR';
  }

  if (
    status === 429 ||
    code === 'over_request_rate_limit' ||
    code === 'over_email_send_rate_limit' ||
    /rate limit|too many requests|request rate limit|email rate limit/.test(message)
  ) {
    return 'AUTH_RATE_LIMITED';
  }

  if (
    code === 'invalid_api_key' ||
    /invalid api key|no api key found|apikey/.test(message)
  ) {
    return 'SUPABASE_AUTH_NOT_CONFIGURED';
  }

  if (
    name === 'authretryablefetcherror' ||
    status >= 500 ||
    code === 'request_timeout' ||
    code === 'hook_timeout' ||
    code === 'hook_timeout_after_retry' ||
    /fetch failed|failed to fetch|network error|network request failed|timed? ?out|temporarily unavailable|econnrefused|enotfound/.test(
      message
    )
  ) {
    return 'AUTH_PROVIDER_UNAVAILABLE';
  }

  return 'AUTH_PROVIDER_ERROR';
}

