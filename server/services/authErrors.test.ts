import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateSupabaseConfig, inspectSupabaseKeyRole } from '../config/env';
import { getProductionConfigError, getStorageMode } from './db';
import { classifySupabaseAuthError, extractSupabaseAuthErrorDetail } from './authErrors';

function makeJwt(role: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ role, iss: 'supabase' })).toString('base64url');
  return `${header}.${payload}.sig`;
}

test('Supabase email confirmation errors are not reported as wrong passwords', () => {
  assert.equal(
    classifySupabaseAuthError({ code: 'email_not_confirmed', message: 'Email not confirmed', status: 400 }),
    'EMAIL_NOT_CONFIRMED'
  );
  assert.equal(
    classifySupabaseAuthError({ code: 'provider_email_needs_verification', message: 'Verification needed', status: 400 }),
    'EMAIL_NOT_CONFIRMED'
  );
});

test('Supabase invalid credentials remain a 401-class error', () => {
  assert.equal(
    classifySupabaseAuthError({ code: 'invalid_credentials', message: 'Invalid login credentials', status: 400 }),
    'INVALID_CREDENTIALS'
  );
});

test('Supabase duplicate email, weak password, and validation errors classify accurately', () => {
  assert.equal(
    classifySupabaseAuthError({ code: 'user_already_exists', message: 'User already registered', status: 422 }),
    'EMAIL_EXISTS'
  );
  assert.equal(
    classifySupabaseAuthError({ code: 'weak_password', name: 'AuthWeakPasswordError', message: 'Too short', status: 422 }),
    'WEAK_PASSWORD'
  );
  assert.equal(
    classifySupabaseAuthError({ code: 'email_address_invalid', message: 'Invalid email', status: 400 }),
    'VALIDATION_ERROR'
  );
});

test('Supabase throttling, invalid API key, and outages are distinguishable from wrong credentials', () => {
  assert.equal(
    classifySupabaseAuthError({ code: 'over_email_send_rate_limit', message: 'email rate limit exceeded', status: 429 }),
    'AUTH_RATE_LIMITED'
  );
  assert.equal(
    classifySupabaseAuthError({ code: 'invalid_api_key', message: 'Invalid API key', status: 401 }),
    'SUPABASE_AUTH_NOT_CONFIGURED'
  );
  assert.equal(
    classifySupabaseAuthError({ name: 'AuthRetryableFetchError', message: 'fetch failed', status: 0 }),
    'AUTH_PROVIDER_UNAVAILABLE'
  );
  const detail = extractSupabaseAuthErrorDetail({ error_code: 'invalid_credentials', status: 400, message: 'Bad login' });
  assert.equal(detail.appCode, 'INVALID_CREDENTIALS');
  assert.equal(detail.supabaseCode, 'invalid_credentials');
  assert.equal(detail.httpStatus, 400);
});

test('Supabase key role inspection and config evaluation enforce strict anon vs service_role separation', () => {
  const anonJwt = makeJwt('anon');
  const serviceJwt = makeJwt('service_role');

  assert.equal(inspectSupabaseKeyRole(anonJwt), 'anon');
  assert.equal(inspectSupabaseKeyRole(serviceJwt), 'service_role');
  assert.equal(inspectSupabaseKeyRole('sb_publishable_123'), 'anon');
  assert.equal(inspectSupabaseKeyRole('sb_secret_123'), 'service_role');

  const ok = evaluateSupabaseConfig({
    supabaseUrl: 'https://demo.supabase.co',
    supabaseAnonKey: anonJwt,
    supabaseServiceRoleKey: serviceJwt,
    isProd: true,
  });
  assert.equal(ok.ready, true);
  assert.equal(ok.issues.length, 0);

  const missingAnon = evaluateSupabaseConfig({
    supabaseUrl: 'https://demo.supabase.co',
    supabaseAnonKey: '',
    supabaseServiceRoleKey: serviceJwt,
    isProd: true,
  });
  assert.equal(missingAnon.ready, false);

  const swappedKeys = evaluateSupabaseConfig({
    supabaseUrl: 'https://demo.supabase.co',
    supabaseAnonKey: serviceJwt,
    supabaseServiceRoleKey: anonJwt,
    isProd: true,
  });
  assert.equal(swappedKeys.ready, false);
  assert.ok(swappedKeys.issues.length >= 2);

  assert.equal(getStorageMode(false), 'sqlite_preview');
  assert.equal(getStorageMode(true), 'unconfigured');
  assert.ok(getProductionConfigError(true)?.includes('Supabase'));
  assert.equal(getProductionConfigError(false), null);
});

