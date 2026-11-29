import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env, getSupabaseConfigStatus } from '../config/env';

let adminClient: SupabaseClient | null = null;

/**
 * Server-side privileged client using SUPABASE_SERVICE_ROLE_KEY strictly
 * for database queries, RPC calls, and admin verification/cleanup.
 */
export function getSupabaseAdmin(): SupabaseClient | null {
  const status = getSupabaseConfigStatus();
  if (!status.urlConfigured || !status.urlValid || !status.serviceRoleKeyConfigured) return null;
  if (status.serviceRoleKeyRole === 'anon') return null;

  if (!adminClient) {
    adminClient = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }
  return adminClient;
}

/**
 * Creates a short-lived Auth client for a single user request using ONLY
 * SUPABASE_ANON_KEY (or sb_publishable_). Never falls back to service-role key,
 * never shared across concurrent students, and never persists sessions in memory.
 */
export function createSupabaseAuthClient(): SupabaseClient | null {
  const status = getSupabaseConfigStatus();
  if (!status.urlConfigured || !status.urlValid || !status.anonKeyConfigured) return null;
  if (status.anonKeyRole === 'service_role') return null;
  if (env.supabaseServiceRoleKey && !status.keysDistinct) return null;

  return createClient(env.supabaseUrl, env.supabaseAnonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}

export function resetSupabaseAdminForTest(): void {
  adminClient = null;
}

