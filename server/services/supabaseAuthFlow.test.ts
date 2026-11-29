import assert from 'node:assert/strict';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SupabaseStore } from './supabaseStore';

interface MockUserRow {
  id: string;
  email: string;
  password: string;
  email_confirmed_at: string | null;
  full_name: string;
  class_id: string | null;
}

interface MockProfileRow {
  id: string;
  full_name: string;
  email: string;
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
  autoConfirm?: boolean;
  simulateBrokenTrigger?: boolean;
  simulateObfuscatedExisting?: boolean;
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
  const deletedUserIds: string[] = [];
  const authClientInstances: object[] = [];
  let seq = 1;

  function makeTableQuery(table: string) {
    const filters: Array<{ op: 'eq' | 'ilike'; col: string; val: unknown }> = [];
    let insertPayload: Record<string, unknown> | null = null;

    const executeSelect = async () => {
      if (table === 'classes') {
        const list = [...classes.values()].filter((row) =>
          filters.every((f) => String((row as Record<string, unknown>)[f.col]) === String(f.val))
        );
        return { data: list, error: null };
      }
      if (table === 'rfid_cards') {
        const list = rfidCards.filter((row) =>
          filters.every((f) => String((row as unknown as Record<string, unknown>)[f.col]) === String(f.val))
        );
        return { data: list, error: null };
      }
      if (table === 'profiles') {
        const list = [...profiles.values()]
          .filter((row) =>
            filters.every((f) => {
              const actual = String((row as unknown as Record<string, unknown>)[f.col] ?? '');
              const target = String(f.val ?? '');
              return f.op === 'ilike' ? actual.toLowerCase() === target.toLowerCase() : actual === target;
            })
          )
          .map((row) => ({
            ...row,
            classes: row.class_id && classes.has(row.class_id) ? { name: classes.get(row.class_id)!.name } : null,
          }));
        return { data: list, error: null };
      }
      return { data: [], error: null };
    };

    const chain = {
      select(_cols?: string) {
        return chain;
      },
      eq(col: string, val: unknown) {
        filters.push({ op: 'eq', col, val });
        return chain;
      },
      ilike(col: string, val: unknown) {
        filters.push({ op: 'ilike', col, val });
        return chain;
      },
      insert(payload: Record<string, unknown>) {
        insertPayload = payload;
        return {
          then(resolve: (val: unknown) => unknown) {
            if (table === 'rfid_cards') {
              if (options?.simulateCardInsertError) {
                return Promise.resolve({ data: null, error: options.simulateCardInsertError }).then(resolve);
              }
              const duplicate = rfidCards.find((c) => c.uid_norm === insertPayload!.uid_norm);
              if (duplicate) {
                return Promise.resolve({ data: null, error: { code: '23505', message: 'duplicate uid_norm' } }).then(
                  resolve
                );
              }
              const row: MockRfidRow = {
                id: `card-${seq++}`,
                user_id: String(insertPayload!.user_id),
                uid_norm: String(insertPayload!.uid_norm),
                uid_masked: String(insertPayload!.uid_masked),
                status: String(insertPayload!.status || 'pending'),
              };
              rfidCards.push(row);
              return Promise.resolve({ data: row, error: null }).then(resolve);
            }
            return Promise.resolve({ data: null, error: null }).then(resolve);
          },
        };
      },
      async maybeSingle() {
        const res = await executeSelect();
        return { data: res.data[0] ?? null, error: res.error };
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
        async getUserById(id: string) {
          const u = users.get(id) ?? null;
          return { data: { user: u }, error: null };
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
        async signUp(args: {
          email: string;
          password: string;
          options?: { data?: { full_name?: string; class_id?: string } };
        }) {
          const email = args.email.trim().toLowerCase();
          const existing = [...users.values()].find((u) => u.email === email);
          if (existing) {
            if (options?.simulateObfuscatedExisting) {
              return { data: { user: { id: existing.id, identities: [] }, session: null }, error: null };
            }
            return {
              data: { user: null, session: null },
              error: { code: 'user_already_exists', message: 'User already registered', status: 422 },
            };
          }

          const id = `user-${seq++}`;
          const confirmedAt = options?.autoConfirm ? new Date().toISOString() : null;
          const user: MockUserRow = {
            id,
            email,
            password: args.password,
            email_confirmed_at: confirmedAt,
            full_name: args.options?.data?.full_name || '',
            class_id: args.options?.data?.class_id || null,
          };
          users.set(id, user);

          if (!options?.simulateBrokenTrigger) {
            profiles.set(id, {
              id,
              full_name: user.full_name,
              email,
              class_id: user.class_id,
              role: 'student',
              is_active: true,
              created_at: new Date().toISOString(),
            });
          }

          return {
            data: {
              user: { id, email, identities: [{ id: 'id-1' }], email_confirmed_at: confirmedAt },
              session: confirmedAt
                ? { access_token: `token-for-${id}`, refresh_token: `refresh-for-${id}` }
                : null,
            },
            error: null,
          };
        },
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

  return { store, users, profiles, rfidCards, deletedUserIds, authClientInstances };
}

test('Registration scenarios 1-5: confirmed signup, email-confirmation-required signup, bad class, bad UID, duplicate UID', async () => {
  // 1. Auto-confirmed registration
  const h1 = createMockSupabaseHarness({ autoConfirm: true });
  const r1 = await h1.store.registerStudent({
    fullName: 'Zeynep Kaya',
    email: '  Zeynep.Kaya@Okul.Edu.Tr ',
    password: 'StrongPassword123',
    classId: 'cls-9a',
    uidRaw: 'AA:BB:CC:11',
  });
  assert.equal(r1.email, 'zeynep.kaya@okul.edu.tr');
  assert.equal(r1.email_confirmation_required, false);
  assert.ok(r1.access_token);
  assert.equal(r1.rfid_status, 'pending');

  // 2. Email-confirmation-required registration
  const h2 = createMockSupabaseHarness({ autoConfirm: false });
  const r2 = await h2.store.registerStudent({
    fullName: 'Ali Yılmaz',
    email: 'Ali@Okul.Edu.Tr',
    password: 'StrongPassword123',
    classId: 'cls-9a',
    uidRaw: 'AA:BB:CC:22',
  });
  assert.equal(r2.email, 'ali@okul.edu.tr');
  assert.equal(r2.email_confirmation_required, true);
  assert.equal(r2.access_token, null);

  // 3. Inactive or missing class fails before Auth signup
  await assert.rejects(
    () =>
      h2.store.registerStudent({
        fullName: 'Test Öğrenci',
        email: 'badclass@okul.edu.tr',
        password: 'StrongPassword123',
        classId: 'cls-inactive',
        uidRaw: '11223344',
      }),
    /CLASS_NOT_FOUND/
  );
  assert.equal(h2.users.size, 1);

  // 4. Short/invalid RFID UID rejected
  await assert.rejects(
    () =>
      h2.store.registerStudent({
        fullName: 'Test Öğrenci',
        email: 'baduid@okul.edu.tr',
        password: 'StrongPassword123',
        classId: 'cls-9a',
        uidRaw: 'A1:',
      }),
    /INVALID_UID/
  );

  // 5. Duplicate RFID UID rejected before Auth signup
  await assert.rejects(
    () =>
      h2.store.registerStudent({
        fullName: 'Başka Öğrenci',
        email: 'other@okul.edu.tr',
        password: 'StrongPassword123',
        classId: 'cls-9a',
        uidRaw: 'aabbcc22',
      }),
    /UID_EXISTS/
  );
  assert.equal(h2.users.size, 1);
});

test('Registration scenarios 6-10: duplicate confirmed, duplicate unconfirmed, obfuscated duplicate, broken trigger cleanup, card insert rollback', async () => {
  // 6 & 7. Confirmed & Unconfirmed existing email rejection
  const hUnconf = createMockSupabaseHarness({ autoConfirm: false });
  await hUnconf.store.registerStudent({
    fullName: 'Mert Arslan',
    email: 'mert@okul.edu.tr',
    password: 'OldPassword123',
    classId: 'cls-9a',
    uidRaw: 'DE112233',
  });
  await assert.rejects(
    () =>
      hUnconf.store.registerStudent({
        fullName: 'Mert Arslan',
        email: 'MERT@OKUL.EDU.TR',
        password: 'NewPassword999',
        classId: 'cls-9a',
        uidRaw: 'DE445566',
      }),
    /EMAIL_EXISTS_UNCONFIRMED/
  );

  const hConf = createMockSupabaseHarness({ autoConfirm: true });
  await hConf.store.registerStudent({
    fullName: 'Mert Arslan',
    email: 'mert@okul.edu.tr',
    password: 'OldPassword123',
    classId: 'cls-9a',
    uidRaw: 'DE112233',
  });
  // A confirmed existing student can use the registration form to sign in.
  // The existing RFID UID and an inactive class value do not create a second card
  // or block authentication; the stored account data remains authoritative.
  const duplicateLogin = await hConf.store.registerStudent({
    fullName: 'Mert Arslan',
    email: 'MERT@OKUL.EDU.TR',
    password: 'OldPassword123',
    classId: 'cls-inactive',
    uidRaw: 'DE112233',
  });
  assert.equal(duplicateLogin.email, 'mert@okul.edu.tr');
  assert.equal(duplicateLogin.email_confirmation_required, false);
  assert.ok(duplicateLogin.access_token);
  assert.equal(hConf.rfidCards.length, 1);

  await assert.rejects(
    () =>
      hConf.store.registerStudent({
        fullName: 'Mert Arslan',
        email: 'mert@okul.edu.tr',
        password: 'WrongPassword123',
        classId: 'cls-9a',
        uidRaw: 'DE445566',
      }),
    /INVALID_CREDENTIALS/
  );

  // 8. Obfuscated existing user (identities: []) when no profile row exists
  const hObf = createMockSupabaseHarness({ autoConfirm: true, simulateObfuscatedExisting: true });
  hObf.users.set('orphan-1', {
    id: 'orphan-1',
    email: 'obf@okul.edu.tr',
    password: 'Secret123',
    email_confirmed_at: new Date().toISOString(),
    full_name: 'Obf',
    class_id: 'cls-9a',
  });
  await assert.rejects(
    () =>
      hObf.store.registerStudent({
        fullName: 'Obf',
        email: 'obf@okul.edu.tr',
        password: 'Secret123',
        classId: 'cls-9a',
        uidRaw: '99887766',
      }),
    /EMAIL_EXISTS/
  );

  // 9. Broken handle_new_user() trigger does NOT silently succeed and cleans up Auth user
  const hTrig = createMockSupabaseHarness({ autoConfirm: true, simulateBrokenTrigger: true });
  await assert.rejects(
    () =>
      hTrig.store.registerStudent({
        fullName: 'Trigger Fail',
        email: 'trig@okul.edu.tr',
        password: 'Password123',
        classId: 'cls-9a',
        uidRaw: '77665544',
      }),
    /PROFILE_TRIGGER_FAILED/
  );
  assert.equal(hTrig.deletedUserIds.length, 1);
  assert.equal(hTrig.users.size, 0);

  // 10. RFID insert failure rolls back Auth user cleanly
  const hCardErr = createMockSupabaseHarness({
    autoConfirm: true,
    simulateCardInsertError: { message: 'db write failure' },
  });
  await assert.rejects(
    () =>
      hCardErr.store.registerStudent({
        fullName: 'Card Fail',
        email: 'cardfail@okul.edu.tr',
        password: 'Password123',
        classId: 'cls-9a',
        uidRaw: '66554433',
      }),
    /RFID_SAVE_FAILED/
  );
  assert.equal(hCardErr.deletedUserIds.length, 1);
  assert.equal(hCardErr.users.size, 0);
});

test('Login scenarios 1-10: valid login with pending RFID, case-insensitive email, wrong password, unconfirmed, missing profile, disabled, admin forbidden, rate limit, concurrent isolation', async () => {
  // 1 & 2. Register and login with pending RFID and uppercase email
  const h = createMockSupabaseHarness({ autoConfirm: true });
  const reg = await h.store.registerStudent({
    fullName: 'Elif Şahin',
    email: 'Elif.Sahin@Okul.Edu.Tr',
    password: 'CorrectPassword123!',
    classId: 'cls-9a',
    uidRaw: 'AA11BB22',
  });
  assert.equal(reg.rfid_status, 'pending');

  const loginOk = await h.store.loginStudent('  ELIF.SAHIN@OKUL.EDU.TR ', 'CorrectPassword123!');
  assert.equal(loginOk.profile.email, 'elif.sahin@okul.edu.tr');
  assert.ok(loginOk.access_token.startsWith('token-for-'));

  // 3. Wrong password -> INVALID_CREDENTIALS
  await assert.rejects(
    () => h.store.loginStudent('elif.sahin@okul.edu.tr', 'WrongPassword!'),
    /INVALID_CREDENTIALS/
  );

  // 4. Unconfirmed email -> EMAIL_NOT_CONFIRMED (not INVALID_CREDENTIALS)
  const hUnconf = createMockSupabaseHarness({ autoConfirm: false });
  await hUnconf.store.registerStudent({
    fullName: 'Can Demir',
    email: 'can@okul.edu.tr',
    password: 'Password123!',
    classId: 'cls-9a',
    uidRaw: 'CC33DD44',
  });
  await assert.rejects(
    () => hUnconf.store.loginStudent('can@okul.edu.tr', 'Password123!'),
    /EMAIL_NOT_CONFIRMED/
  );

  // 5. Missing profile row -> PROFILE_NOT_FOUND
  const userObj = [...h.users.values()][0];
  h.profiles.delete(userObj.id);
  await assert.rejects(
    () => h.store.loginStudent('elif.sahin@okul.edu.tr', 'CorrectPassword123!'),
    /PROFILE_NOT_FOUND/
  );

  // 6. Disabled student account -> ACCOUNT_DISABLED
  h.profiles.set(userObj.id, {
    id: userObj.id,
    full_name: 'Elif Şahin',
    email: 'elif.sahin@okul.edu.tr',
    class_id: 'cls-9a',
    role: 'student',
    is_active: false,
    created_at: new Date().toISOString(),
  });
  await assert.rejects(
    () => h.store.loginStudent('elif.sahin@okul.edu.tr', 'CorrectPassword123!'),
    /ACCOUNT_DISABLED/
  );

  // 7. Admin role cannot login on student endpoint -> ROLE_FORBIDDEN
  h.profiles.set(userObj.id, {
    id: userObj.id,
    full_name: 'Yönetici',
    email: 'elif.sahin@okul.edu.tr',
    class_id: null,
    role: 'admin',
    is_active: true,
    created_at: new Date().toISOString(),
  });
  await assert.rejects(
    () => h.store.loginStudent('elif.sahin@okul.edu.tr', 'CorrectPassword123!'),
    /ROLE_FORBIDDEN/
  );

  // 8. Rate limit -> AUTH_RATE_LIMITED
  const hRate = createMockSupabaseHarness({ autoConfirm: true, simulateRateLimitOnLogin: true });
  await assert.rejects(
    () => hRate.store.loginStudent('anyone@okul.edu.tr', 'Password123!'),
    /AUTH_RATE_LIMITED/
  );

  // 9 & 10. Two concurrent students never share an Auth client or session
  const hConc = createMockSupabaseHarness({ autoConfirm: true });
  await hConc.store.registerStudent({
    fullName: 'Öğrenci Bir',
    email: 'bir@okul.edu.tr',
    password: 'PasswordOne123',
    classId: 'cls-9a',
    uidRaw: '1111AAAA',
  });
  await hConc.store.registerStudent({
    fullName: 'Öğrenci İki',
    email: 'iki@okul.edu.tr',
    password: 'PasswordTwo123',
    classId: 'cls-9a',
    uidRaw: '2222BBBB',
  });
  const clientsBeforeLogin = hConc.authClientInstances.length;
  const [resOne, resTwo] = await Promise.all([
    hConc.store.loginStudent('bir@okul.edu.tr', 'PasswordOne123'),
    hConc.store.loginStudent('iki@okul.edu.tr', 'PasswordTwo123'),
  ]);
  assert.equal(hConc.authClientInstances.length, clientsBeforeLogin + 2);
  assert.notEqual(hConc.authClientInstances[clientsBeforeLogin], hConc.authClientInstances[clientsBeforeLogin + 1]);
  assert.equal(resOne.profile.email, 'bir@okul.edu.tr');
  assert.equal(resTwo.profile.email, 'iki@okul.edu.tr');
  assert.notEqual(resOne.access_token, resTwo.access_token);
});
