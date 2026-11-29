import { env, getSupabaseConfigStatus, isSupabaseConfigured } from '../config/env';
import { SqliteStore } from './sqliteStore';
import { SupabaseStore } from './supabaseStore';

export type DataStore = SqliteStore | SupabaseStore;
export type StorageMode = 'supabase' | 'sqlite_preview' | 'unconfigured';

let singletonStore: DataStore | null = null;
let testOverrideActive = false;

export function getStorageMode(isProdOverride?: boolean): StorageMode {
  if (isSupabaseConfigured()) return 'supabase';
  const prod = isProdOverride ?? env.isProd;
  return prod ? 'unconfigured' : 'sqlite_preview';
}

export function getProductionConfigError(isProdOverride?: boolean): string | null {
  const prod = isProdOverride ?? env.isProd;
  if (!prod) return null;
  const status = getSupabaseConfigStatus();
  if (status.ready) return null;
  return `Üretim ortamında geçerli Supabase yapılandırması zorunludur: ${status.issues.join(' ')}`;
}

export function getStore(): DataStore {
  if (!singletonStore) {
    if (isSupabaseConfigured()) {
      singletonStore = new SupabaseStore();
    } else if (env.isProd && !testOverrideActive) {
      throw new Error('SUPABASE_AUTH_NOT_CONFIGURED');
    } else {
      singletonStore = new SqliteStore();
    }
  }
  return singletonStore;
}

export function setStoreForTest(store: DataStore | null): void {
  singletonStore = store;
  testOverrideActive = store !== null;
}

