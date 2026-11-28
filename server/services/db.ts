import { isSupabaseConfigured } from '../config/env';
import { SqliteStore } from './sqliteStore';
import { SupabaseStore } from './supabaseStore';

export type DataStore = SqliteStore | SupabaseStore;

let singletonStore: DataStore | null = null;

export function getStore(): DataStore {
  if (!singletonStore) {
    singletonStore = isSupabaseConfigured() ? new SupabaseStore() : new SqliteStore();
  }
  return singletonStore;
}

export function getStorageMode(): 'supabase' | 'sqlite_preview' {
  return isSupabaseConfigured() ? 'supabase' : 'sqlite_preview';
}

export function setStoreForTest(store: DataStore | null): void {
  singletonStore = store;
}

