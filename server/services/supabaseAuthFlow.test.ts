import assert from 'node:assert/strict';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SupabaseStore } from './supabaseStore';

interface MockUserRow {
  id: string;
  email: string;
  password: string;
  email_confirmed_at: string | null;
  user_metadata: { full_name?: string; class_id?: string };
  app_metadata: Record<string, unknown>;
}

interface MockProfileRow {
  id: string;
  full_name: string;
  email: string;
  password_hash?: string | null;
  class_id: string | null;
  role: 'student' | 'admin';
  is_active: boolean;
  created_at: string;
}

interface MockRfidRow {
  id: string;
  user_id: string;
  uid_norm: string;
  uid_masked: string;
  status: string;
}

function createMockSupabaseHarness(options?: {
  simulateBrokenTrigger?: boolean;
  simulateCardInsertError?: { code?: string; message: string } | null;
  simulateRateLimitOnLogin?: boolean;
}) {
  const users = new Map<string, MockUserRow>();
  const profiles = new Map<string, MockProfileRow>();
  const classes = new Map<string, { id: string; name: string; is_active: boolean }>([
    ['cls-9a', { id: 'cls-9a', name: '9-A', is_active: true }],
    ['cls-inactive', { id: 'cls-inactive', name: '9-Z', is_active: false }],
  ]);
  const rfidCards: MockRfidRow[] = [];
  const auditLogs: Array<Record<string, unknown>> = [];
  const deletedUserIds: string[] = [];
  const authClientInstances: object[] = [];
  let seq = 1;

  function makeTableQuery(table: string) {
    const filters: Array<{ op: 'eq' | 'neq' | 'ilike'; col: string; val: unknown }> = [];
    let insertPayload: Record<string, unknown> | null = null;
    let updatePayload: Record<string, unknown> | null = null;
    let deleteMode = false;
    let headCountMode = false;

    const matchRow = (row: Record<string, unknown>) =>
      filters.every((f) => {
        const actual = String(row[f.col] ?? '');
        const target = String(f.val ?? '');
        if (f.op === 'ilike') return actual.toLowerCase() === target.toLowerCase();
        if (f.op === 'neq') return actual !== target;
        return actual === target;
      });

    const executeSelect = async () => {
      if (table === 'classes') {
        const list = [...classes.values()].filter((row) => matchRow(row as unknown as Record<string, unknown>));
        return { data: list, count: list.length, error: null };
      }
      if (table === 'rfid_cards') {
        const list = rfidCards.filter((row) => matchRow(row as unknown as Record<string, unknown>));
        return { data: list, count: list.length, error: null };
      }
      if (table === 'profiles') {
        const list = [...profiles.values()]
          .filter((row) => matchRow(row as unknown as Record<string, unknown>))
          .map((row) => ({
            ...row,
            classes: row.class_id && classes.has(row.class_id) ? { name: classes.get(row.class_id)!.name } : null,
          }));
        return { data: list, count: list.length, error: null };
      }
      return { data: [], count: 0, error: null };
    };

    const runMutation = async () => {
      if (deleteMode) {
        if (table === 'rfid_cards') {
          for (let i = rfidCards.length - 1; i >= 0; i--) {
            if (matchRow(rfidCards[i] as unknown as Record<string, unknown>)) rfidCards.splice(i, 1);
          }
        } else if (table === 'profiles') {
          for (const [k, v] of profiles.entries()) {
            if (matchRow(v as unknown as Record<string, unknown>)) profiles.delete(k);
          }
        } else if (table === 'classes') {
          for (const [k, v] of classes.entries()) {
            if (matchRow(v as unknown as Record<string, unknown>)) classes.delete(k);
          }
        } else if (table === 'audit_logs') {
          auditLogs.length = 0;
        }
        return { data: null, error: null };
      }

      if (updatePayload && table === 'profiles') {
        for (const [k, v] of profiles.entries()) {
          if (matchRow(v as unknown as Record<string, unknown>)) {
            profiles.set(k, { ...v, ...updatePayload } as MockProfileRow);
          }
        }
        return { data: null, error: null };
      }

      if (insertPayload) {
        if (table === 'rfid_cards') {
          if (options?.simulateCardInsertError) {
            return { data: null, error: options.simulateCardInsertError };
          }
          const duplicate = rfidCards.find((c) => c.uid_norm === insertPayload!.uid_norm);
          if (duplicate) {
            return { data: null, error: { code: '23505', message: 'duplicate uid_norm' } };
          }
          const row: MockRfidRow = {
            id: `card-${seq++}`,
            user_id: String(insertPayload!.user_id),
            uid_norm: String(insertPayload!.uid_norm),
            uid_masked: String(insertPayload!.uid_masked),
            status: String(insertPayload!.status || 'pending'),
          };
          rfidCards.push(row);
          return { data: row, error: null };
        }
        if (table === 'audit_logs') {
          auditLogs.push(insertPayload);
          return { data: insertPayload, error: null };
        }
      }

      return executeSelect();
    };

    const chain = {
      select(_cols?: string, opts?: { count?: string; head?: boolean }) {
        if (opts?.head) headCountMode = true;
        return chain;
      },
      eq(col: string, val: unknown) {
        filters.push({ op: 'eq', col, val });
        return chain;
      },
      neq(col: string, val: unknown) {
        filters.push({ op: 'neq', col, val });
        return chain;
      },
      ilike(col: string, val: unknown) {
        filters.push({ op: 'ilike', col, val });
        return chain;
      },
      insert(payload: Record<string, unknown>) {
        insertPayload = payload;
        return chain;
      },
      update(payload: Record<string, unknown>) {
        updatePayload = payload;
        return chain;
      },
      delete() {
        deleteMode = true;
        return chain;
      },
      async upsert(payload: Record<string, unknown>) {
        if (table === 'profiles') {
          const id = String(payload.id);
          const row: MockProfileRow = {
            id,
            full_name: String(payload.full_name || ''),
            email: String(payload.email || '').toLowerCase(),
            password_hash: typeof payload.password_hash === 'string' ? payload.password_hash : null,
            class_id: payload.class_id ? String(payload.class_id) : null,
            role: payload.role === 'admin' ? 'admin' : 'student',
            is_active: payload.is_active !== false,
            created_at: new Date().toISOString(),
          };
          profiles.set(id, row);
          return { data: row, error: null };
        }
        return { data: null, error: null };
      },
      async maybeSingle() {
        const res = await executeSelect();
        return { data: res.data[0] ?? null, error: res.error };
      },
      then(resolve: (val: unknown) => unknown, reject?: (err: unknown) => unknown) {
        if (headCountMode) {
          return executeSelect()
            .then((r) => ({ data: null, count: r.count, error: r.error }))
            .then(resolve, reject);
        }
        return runMutation().then(resolve, reject);
      },
    };
    return chain;
  }

  const adminClient = {
    from(table: string) {
      return makeTableQuery(table);
    },
    auth: {
      admin: {
        async createUser(args: {
          email: string;
          password: string;
          email_confirm?: boolean;
          user_metadata?: { full_name?: string; class_id?: string };
          app_metadata?: Record<string, unknown>;
        }) {
          const email = args.email.trim().toLowerCase();
          const existing = [...users.values()].find((u) => u.email === email);
          if (existing) {
            return {
              data: { user: null },
              error: { code: 'user_already_exists', message: 'User already registered', status: 422 },
            };
          }
          const id = `user-${seq++}`;
          const confirmedAt = args.email_confirm ? new Date().toISOString() : null;
          const user: MockUserRow = {
            id,
            email,
            password: args.password,
            email_confirmed_at: confirmedAt,
            user_metadata: args.user_metadata || {},
            app_metadata: args.app_metadata || {},
          };
          users.set(id, user);

          if (!options?.simulateBrokenTrigger) {
            profiles.set(id, {
              id,
              full_name: user.user_metadata.full_name || '',
              email,
              password_hash: null,
              class_id: user.user_metadata.class_id || null,
              role: 'student',
              is_active: true,
              created_at: new Date().toISOString(),
            });
          }

          return {
            data: { user },
            error: null,
          };
        },
        async getUserById(id: string) {
          const u = users.get(id) ?? null;
          return { data: { user: u }, error: null };
        },
        async listUsers() {
          return { data: { users: [...users.values()] }, error: null };
        },
        async deleteUser(id: string) {
          deletedUserIds.push(id);
          users.delete(id);
          profiles.delete(id);
          return { data: {}, error: null };
        },
      },
    },
  } as unknown as SupabaseClient;

  const createAuthClient = () => {
    const client = {
      auth: {
        async signInWithPassword(args: { email: string; password: string }) {
          if (options?.simulateRateLimitOnLogin) {
            return {
              data: { user: null, session: null },
              error: { code: 'over_request_rate_limit', message: 'Too many requests', status: 429 },
            };
          }
          const email = args.email.trim().toLowerCase();
          const user = [...users.values()].find((u) => u.email === email);
          if (!user || user.password !== args.password) {
            return {
              data: { user: null, session: null },
              error: { code: 'invalid_credentials', message: 'Invalid login credentials', status: 400 },
            };
          }
          if (!user.email_confirmed_at) {
            return {
              data: { user: null, session: null },
              error: { code: 'email_not_confirmed', message: 'Email not confirmed', status: 400 },
            };
          }
          return {
            data: {
              user: { id: user.id, email: user.email },
              session: { access_token: `token-for-${user.id}`, refresh_token: `refresh-for-${user.id}` },
            },
            error: null,
          };
        },
      },
    } as unknown as SupabaseClient;

    authClientInstances.push(client);
    return client;
  };

  const store = new SupabaseStore({
    getAdminClient: () => adminClient,
    createAuthClient,
    profileCheckDelayMs: 0,
  });

  return { store, users, profiles, rfidCards, auditLogs, deletedUserIds, authClientInstances, classes };
}

test('Direct profile auth registration handles auto-confirm, trigger fallback, validation, duplicates, and rollback', async () => {
  // 1. Register stores normalized email, scrypt password_hash, pending RFID, and does not require email confirmation
  const h1 = createMockSupabaseHarness();
  const r1 = await h1.store.registerStudent({
    fullName: 'Zeynep Kaya',
    email: '  Zeynep.Kaya@Gmail.Com ',
    password: 'StrongPassword123',
    classId: 'cls-9a',
    uidRaw: 'AA:BB:CC:11',
  });
  assert.equal(r1.email, 'zeynep.kaya@gmail.com');
  assert.equal(r1.email_confirmation_required, false);
  assert.equal(r1.rfid_status, 'pending');
  assert.ok(h1.profiles.get(r1.id)?.password_hash?.includes(':'));

  // 2. Inactive class rejected before creating user
  await assert.rejects(
    () =>
      h1.store.registerStudent({
        fullName: 'Test Öğrenci',
        email: 'badclass@gmail.com',
        password: 'StrongPassword123',
        classId: 'cls-inactive',
        uidRaw: '11223344',
      }),
    /CLASS_NOT_FOUND/
  );

  // 3. Short RFID UID rejected
  await assert.rejects(
    () =>
      h1.store.registerStudent({
        fullName: 'Test Öğrenci',
        email: 'baduid@gmail.com',
        password: 'StrongPassword123',
        classId: 'cls-9a',
        uidRaw: 'A1:',
      }),
    /INVALID_UID/
  );

  // 4. Duplicate RFID UID rejected
  await assert.rejects(
    () =>
      h1.store.registerStudent({
        fullName: 'Başka Öğrenci',
        email: 'other@gmail.com',
        password: 'StrongPassword123',
        classId: 'cls-9a',
        uidRaw: 'aabbcc11',
      }),
    /UID_EXISTS/
  );

  // 5. Duplicate email (case-insensitive) rejected
  await assert.rejects(
    () =>
      h1.store.registerStudent({
        fullName: 'Zeynep Tekrar',
        email: 'ZEYNEP.KAYA@GMAIL.COM',
        password: 'AnotherPassword999',
        classId: 'cls-9a',
        uidRaw: 'DE445566',
      }),
    /EMAIL_EXISTS/
  );

  // 6. Missing trigger falls back to direct profile upsert cleanly (registration succeeds!)
  const hTrig = createMockSupabaseHarness({ simulateBrokenTrigger: true });
  const rTrig = await hTrig.store.registerStudent({
    fullName: 'Trigger Fallback',
    email: 'fallback@gmail.com',
    password: 'Password123!',
    classId: 'cls-9a',
    uidRaw: '77665544',
  });
  assert.equal(hTrig.profiles.has(rTrig.id), true);
  assert.ok(hTrig.profiles.get(rTrig.id)?.password_hash?.includes(':'));

  // 7. RFID insert failure rolls back Auth user & profile cleanly
  const hCardErr = createMockSupabaseHarness({
    simulateCardInsertError: { message: 'db write failure' },
  });
  await assert.rejects(
    () =>
      hCardErr.store.registerStudent({
        fullName: 'Card Fail',
        email: 'cardfail@gmail.com',
        password: 'Password123',
        classId: 'cls-9a',
        uidRaw: '66554433',
      }),
    /RFID_SAVE_FAILED/
  );
  assert.equal(hCardErr.deletedUserIds.length, 1);
  assert.equal(hCardErr.users.size, 0);
  assert.equal(hCardErr.profiles.size, 0);
});

test('2-step email+password verification, legacy fallback, role/disabled checks, and full database reset', async () => {
  const h = createMockSupabaseHarness();
  await h.store.registerStudent({
    fullName: 'Elif Şahin',
    email: 'Elif.Sahin@Gmail.Com',
    password: 'CorrectPassword123!',
    classId: 'cls-9a',
    uidRaw: 'AA11BB22',
  });

  // 1. Step 1 (email match, case-insensitive) + Step 2 (scrypt password match) opens account immediately
  const loginOk = await h.store.loginStudent('  ELIF.SAHIN@GMAIL.COM ', 'CorrectPassword123!');
  assert.equal(loginOk.profile.email, 'elif.sahin@gmail.com');

  // 2. Non-existent email fails Step 1 with INVALID_CREDENTIALS
  await assert.rejects(
    () => h.store.loginStudent('nonexistent@gmail.com', 'CorrectPassword123!'),
    /INVALID_CREDENTIALS/
  );

  // 3. Matching email + wrong password fails Step 2 with INVALID_CREDENTIALS
  await assert.rejects(
    () => h.store.loginStudent('elif.sahin@gmail.com', 'WrongPassword!'),
    /INVALID_CREDENTIALS/
  );

  // 4. Disabled student account rejected after password match
  const userObj = [...h.users.values()][0];
  h.profiles.get(userObj.id)!.is_active = false;
  await assert.rejects(
    () => h.store.loginStudent('elif.sahin@gmail.com', 'CorrectPassword123!'),
    /ACCOUNT_DISABLED/
  );

  // 5. Admin role cannot login via student login
  h.profiles.get(userObj.id)!.is_active = true;
  h.profiles.get(userObj.id)!.role = 'admin';
  await assert.rejects(
    () => h.store.loginStudent('elif.sahin@gmail.com', 'CorrectPassword123!'),
    /ROLE_FORBIDDEN/
  );
  h.profiles.get(userObj.id)!.role = 'student';

  // 6. Legacy account without scrypt hash still checks Supabase Auth & surfaces unconfirmed / rate limit
  const hLegacy = createMockSupabaseHarness({ simulateRateLimitOnLogin: true });
  hLegacy.profiles.set('legacy-1', {
    id: 'legacy-1',
    full_name: 'Eski Öğrenci',
    email: 'legacy@gmail.com',
    password_hash: null,
    class_id: 'cls-9a',
    role: 'student',
    is_active: true,
    created_at: new Date().toISOString(),
  });
  await assert.rejects(
    () => hLegacy.store.loginStudent('legacy@gmail.com', 'Password123!'),
    /AUTH_RATE_LIMITED/
  );

  // 7. Admin database reset deletes profiles, RFID cards, and Auth users cleanly
  const summary = await h.store.resetDatabase('admin@okul.edu.tr', { deleteCatalogAndClasses: false });
  assert.equal(summary.deletedProfiles, 1);
  assert.equal(summary.deletedCards, 1);
  assert.equal(summary.deletedAuthUsers, 1);
  assert.equal(h.profiles.size, 0);
  assert.equal(h.rfidCards.length, 0);
  assert.equal(h.users.size, 0);
  assert.equal(h.classes.size, 2);
});
