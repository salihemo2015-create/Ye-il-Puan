import assert from 'node:assert/strict';
import test from 'node:test';
import { classifySupabaseAuthError } from './authErrors';

test('Supabase email confirmation errors are not reported as wrong passwords', () => {
  assert.equal(
    classifySupabaseAuthError({ code: 'email_not_confirmed', message: 'Email not confirmed', status: 400 }),
    'EMAIL_NOT_CONFIRMED'
  );
});

test('Supabase invalid credentials remain a 401-class error', () => {
  assert.equal(
    classifySupabaseAuthError({ code: 'invalid_credentials', message: 'Invalid login credentials', status: 400 }),
    'INVALID_CREDENTIALS'
  );
});

test('Supabase throttling and outages are distinguishable from wrong credentials', () => {
  assert.equal(
    classifySupabaseAuthError({ message: 'email rate limit exceeded', status: 429 }),
    'AUTH_RATE_LIMITED'
  );
  assert.equal(
    classifySupabaseAuthError({ message: 'fetch failed', status: 0 }),
    'AUTH_PROVIDER_UNAVAILABLE'
  );
});
