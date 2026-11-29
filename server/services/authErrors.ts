export type SupabaseAuthFailureCode =
  | 'EMAIL_NOT_CONFIRMED'
  | 'INVALID_CREDENTIALS'
  | 'AUTH_RATE_LIMITED'
  | 'AUTH_PROVIDER_UNAVAILABLE'
  | 'AUTH_PROVIDER_ERROR';

/**
 * Converts Supabase Auth errors into stable application error codes.
 * Provider messages are intentionally not returned directly to students.
 */
export function classifySupabaseAuthError(error: unknown): SupabaseAuthFailureCode {
  const candidate = (error && typeof error === 'object' ? error : {}) as {
    code?: unknown;
    message?: unknown;
    status?: unknown;
  };
  const code = String(candidate.code ?? '').toLowerCase();
  const message = String(candidate.message ?? error ?? '').toLowerCase();
  const status = Number(candidate.status ?? 0);

  if (
    code === 'email_not_confirmed' ||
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
    status === 429 ||
    /rate limit|too many requests|request rate limit/.test(message)
  ) {
    return 'AUTH_RATE_LIMITED';
  }

  if (
    status >= 500 ||
    /fetch failed|failed to fetch|network error|network request failed|timed? ?out|temporarily unavailable/.test(message)
  ) {
    return 'AUTH_PROVIDER_UNAVAILABLE';
  }

  return 'AUTH_PROVIDER_ERROR';
}
