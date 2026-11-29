import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env, isSupabaseConfigured } from '../config/env';

let adminClient: SupabaseClient | null = null;
let anonClient: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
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

export function getSupabaseAnon(): SupabaseClient | null {
  if (!env.supabaseUrl || !env.supabaseAnonKey) return null;
  if (!anonClient) {
    anonClient = createClient(env.supabaseUrl, env.supabaseAnonKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }
  return anonClient;
}


/**
 * Creates a short-lived Auth client for one server-side request.
 *
 * Prefer the public anon/publishable key. If it is not configured, the
 * server-only service-role key can be used as the Auth API key. This client
 * is never exposed to the browser and is not shared between student sessions.
 */
export function createSupabaseAuthClient(): SupabaseClient | null {
  if (!env.supabaseUrl) return null;
  const authApiKey = env.supabaseAnonKey || env.supabaseServiceRoleKey;
  if (!authApiKey) return null;

  return createClient(env.supabaseUrl, authApiKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}
