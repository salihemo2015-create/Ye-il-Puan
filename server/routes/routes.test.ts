import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import { adminRouter } from './admin';
import { authRouter } from './auth';
import { studentRouter } from './student';
import { setStoreForTest } from '../services/db';
import { SqliteStore } from '../services/sqliteStore';

function createTestServer() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yesilpuan-routes-'));
  const dbPath = path.join(tempDir, 'test.db');
  const store = new SqliteStore(dbPath);
  setStoreForTest(store);

  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());
  app.use('/api', authRouter);
  app.use('/api/student', studentRouter);
  app.use('/api/admin', adminRouter);

  const server = http.createServer(app);
  return { server, tempDir };
}

test('Auth, RBAC, CSRF and full RFID-to-scan workflow enforce security boundaries', async (t) => {
  const { server, tempDir } = createTestServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  t.after(async () => {
    setStoreForTest(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  // 1. Unauthenticated requests to protected routes must return 401
  const unauthStudent = await fetch(`${baseUrl}/api/student/dashboard`);
  assert.equal(unauthStudent.status, 401);

  const unauthAdmin = await fetch(`${baseUrl}/api/admin/overview`);
  assert.equal(unauthAdmin.status, 401);

  // 2. Public classes endpoint works and returns starter classes
  const classesRes = await fetch(`${baseUrl}/api/public/classes`);
  assert.equal(classesRes.status, 200);
  const classesJson = (await classesRes.json()) as { classes: Array<{ id: string; name: string }> };
  assert.ok(classesJson.classes.length >= 1);
  const firstClassId = classesJson.classes[0].id;

  // 3. Register a student with pending RFID card
  const regRes = await fetch(`${baseUrl}/api/auth/student-register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Elif Demir',
      email: 'elif.test@okul.edu.tr',
      password: 'Password123!',
      classId: firstClassId,
      uidRaw: 'DE11AA22',
    }),
  });
  assert.equal(regRes.status, 201);
  const regJson = (await regRes.json()) as {
    access_token: string;
    student: { uid_masked: string; rfid_status: string };
  };
  assert.equal(regJson.student.uid_masked, '••••AA22');
  assert.equal(regJson.student.rfid_status, 'pending');
  assert.ok(regJson.access_token);

  // 4. Student token cannot access admin endpoints
  const studentHitsAdmin = await fetch(`${baseUrl}/api/admin/overview`, {
    headers: { Authorization: `Bearer ${regJson.access_token}` },
  });
  assert.equal(studentHitsAdmin.status, 401);

  // 5. Student dashboard shows masked UID and pending status
  const dashRes = await fetch(`${baseUrl}/api/student/dashboard`, {
    headers: { Authorization: `Bearer ${regJson.access_token}` },
  });
  assert.equal(dashRes.status, 200);
  const dashJson = (await dashRes.json()) as {
    rfid: { uid_masked: string; status: string };
    summary: { balance: number };
  };
  assert.equal(dashJson.rfid.uid_masked, '••••AA22');
  assert.equal(dashJson.rfid.status, 'pending');
  assert.equal(dashJson.summary.balance, 0);

  // 6. Admin bootstrap + cookie session
  const bootRes = await fetch(`${baseUrl}/api/auth/admin-bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'yonetici@okul.edu.tr',
      password: 'AdminPass123!',
    }),
  });
  assert.equal(bootRes.status, 201);
  const setCookie = bootRes.headers.get('set-cookie');
  assert.ok(setCookie && setCookie.includes('yp_admin_session='));
  const adminCookie = setCookie.split(';')[0];

  // 7. CSRF check blocks mutating admin request without X-Requested-With or Origin
  const csrfFail = await fetch(`${baseUrl}/api/admin/classes`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: adminCookie,
    },
    body: JSON.stringify({ name: '12-Z', grade_level: '12. Sınıf', student_capacity: 25, target_items: 100 }),
  });
  assert.equal(csrfFail.status, 403);

  // 8. Admin approves pending RFID card with proper CSRF header
  const pendingRes = await fetch(`${baseUrl}/api/admin/rfid/pending`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(pendingRes.status, 200);
  const pendingJson = (await pendingRes.json()) as { pending: Array<{ id: string }> };
  assert.equal(pendingJson.pending.length, 1);

  const approveRes = await fetch(`${baseUrl}/api/admin/rfid/${pendingJson.pending[0].id}/approve`, {
    method: 'POST',
    headers: {
      Cookie: adminCookie,
      'X-Requested-With': 'yesilpuan-app',
    },
  });
  assert.equal(approveRes.status, 200);

  // 9. Below-threshold confidence cannot write points
  const resolveRes = await fetch(`${baseUrl}/api/admin/scans/resolve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: adminCookie,
      'X-Requested-With': 'yesilpuan-app',
    },
    body: JSON.stringify({ scanId: 'scan-route-1', uid: 'DE11AA22' }),
  });
  assert.equal(resolveRes.status, 200);
  const resolveJson = (await resolveRes.json()) as { userId: string; uidMasked: string };
  assert.equal(resolveJson.uidMasked, '••••AA22');

  const rejectLowConf = await fetch(`${baseUrl}/api/admin/scans/complete`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: adminCookie,
      'X-Requested-With': 'yesilpuan-app',
    },
    body: JSON.stringify({
      scanId: 'scan-route-1',
      userId: resolveJson.userId,
      material: 'pet',
      confidence: 60,
    }),
  });
  assert.equal(rejectLowConf.status, 400);

  // 9b. Unattached servo, mismatched GPIO, or IR obstruction must NEVER award points
  const rejectNoServo = await fetch(`${baseUrl}/api/admin/scans/complete`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: adminCookie,
      'X-Requested-With': 'yesilpuan-app',
    },
    body: JSON.stringify({
      scanId: 'scan-route-1',
      userId: resolveJson.userId,
      material: 'glass',
      confidence: 91,
      servoAuthorized: false,
      servoGpio: 17,
      irBlocked: false,
    }),
  });
  assert.equal(rejectNoServo.status, 400);

  const rejectWrongGpio = await fetch(`${baseUrl}/api/admin/scans/complete`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: adminCookie,
      'X-Requested-With': 'yesilpuan-app',
    },
    body: JSON.stringify({
      scanId: 'scan-route-1',
      userId: resolveJson.userId,
      material: 'glass',
      confidence: 91,
      servoAuthorized: true,
      servoGpio: 32,
      irBlocked: false,
    }),
  });
  assert.equal(rejectWrongGpio.status, 400);

  const rejectIrBlocked = await fetch(`${baseUrl}/api/admin/scans/complete`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: adminCookie,
      'X-Requested-With': 'yesilpuan-app',
    },
    body: JSON.stringify({
      scanId: 'scan-route-1',
      userId: resolveJson.userId,
      material: 'glass',
      confidence: 91,
      servoAuthorized: true,
      servoGpio: 17,
      irBlocked: true,
    }),
  });
  assert.equal(rejectIrBlocked.status, 423);

  // Student balance must remain 0 after all rejected attempts
  const dashAfterReject = await fetch(`${baseUrl}/api/student/dashboard`, {
    headers: { Authorization: `Bearer ${regJson.access_token}` },
  });
  const dashAfterRejectJson = (await dashAfterReject.json()) as { summary: { balance: number } };
  assert.equal(dashAfterRejectJson.summary.balance, 0);

  // Valid completion with GPIO 17 (glass) awards points cleanly and blocks duplicate scanId
  const completeGlassOk = await fetch(`${baseUrl}/api/admin/scans/complete`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: adminCookie,
      'X-Requested-With': 'yesilpuan-app',
    },
    body: JSON.stringify({
      scanId: 'scan-route-1',
      userId: resolveJson.userId,
      material: 'glass',
      confidence: 91,
      servoAuthorized: true,
      servoGpio: 17,
      irBlocked: false,
    }),
  });
  assert.equal(completeGlassOk.status, 201);
  const completeGlassJson = (await completeGlassOk.json()) as {
    pointsAwarded: number;
    newBalance: number;
    alreadyProcessed: boolean;
  };
  assert.ok(completeGlassJson.pointsAwarded > 0);
  assert.equal(completeGlassJson.alreadyProcessed, false);

  const dupScan = await fetch(`${baseUrl}/api/admin/scans/complete`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: adminCookie,
      'X-Requested-With': 'yesilpuan-app',
    },
    body: JSON.stringify({
      scanId: 'scan-route-1',
      userId: resolveJson.userId,
      material: 'glass',
      confidence: 91,
      servoAuthorized: true,
      servoGpio: 17,
      irBlocked: false,
    }),
  });
  assert.equal(dupScan.status, 200);
  const dupScanJson = (await dupScan.json()) as { alreadyProcessed: boolean; newBalance: number };
  assert.equal(dupScanJson.alreadyProcessed, true);
  assert.equal(dupScanJson.newBalance, completeGlassJson.newBalance);

  // 10. Public config does NOT expose supabaseUrl or supabaseAnonKey
  const pubCfgRes = await fetch(`${baseUrl}/api/public/config`);
  assert.equal(pubCfgRes.status, 200);
  const pubCfgJson = (await pubCfgRes.json()) as Record<string, unknown>;
  assert.equal('supabaseUrl' in pubCfgJson, false);
  assert.equal('supabaseAnonKey' in pubCfgJson, false);

  // 11. Auth diagnostics endpoint requires admin session and strips secrets
  const unauthDiag = await fetch(`${baseUrl}/api/admin/diagnostics/auth`);
  assert.equal(unauthDiag.status, 401);

  const diagRes = await fetch(`${baseUrl}/api/admin/diagnostics/auth`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(diagRes.status, 200);
  const diagText = await diagRes.text();
  const diagJson = JSON.parse(diagText) as {
    storageMode: string;
    checks: Array<{ key: string; status: string }>;
    recentLogs: Array<{ requestId: string; operation: string; success: boolean }>;
  };
  assert.ok(diagJson.checks.length >= 3);
  assert.ok(diagJson.recentLogs.some((l) => l.operation === 'register' && l.success === true));
  assert.equal(diagText.includes('Password123!'), false);
  assert.equal(diagText.includes('DE11AA22'), false);

  // 12. 2-step email + password login works immediately and rejects wrong email/password
  const badLoginRes = await fetch(`${baseUrl}/api/auth/student-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'ELIF.TEST@OKUL.EDU.TR', password: 'WrongPassword!' }),
  });
  assert.equal(badLoginRes.status, 401);

  const okLoginRes = await fetch(`${baseUrl}/api/auth/student-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'ELIF.TEST@OKUL.EDU.TR', password: 'Password123!' }),
  });
  assert.equal(okLoginRes.status, 200);
  const okLoginJson = (await okLoginRes.json()) as { access_token: string; profile: { email: string } };
  assert.equal(okLoginJson.profile.email, 'elif.test@okul.edu.tr');
  assert.ok(okLoginJson.access_token);

  // 13. Admin database reset endpoint enforces auth, CSRF, and SIFIRLA confirmation, then wipes student data
  const unauthReset = await fetch(`${baseUrl}/api/admin/database/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'yesilpuan-app' },
    body: JSON.stringify({ confirmText: 'SIFIRLA' }),
  });
  assert.equal(unauthReset.status, 401);

  const badConfirmReset = await fetch(`${baseUrl}/api/admin/database/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie, 'X-Requested-With': 'yesilpuan-app' },
    body: JSON.stringify({ confirmText: 'yanlis' }),
  });
  assert.equal(badConfirmReset.status, 400);

  const resetRes = await fetch(`${baseUrl}/api/admin/database/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie, 'X-Requested-With': 'yesilpuan-app' },
    body: JSON.stringify({ confirmText: 'SIFIRLA', deleteCatalogAndClasses: false }),
  });
  assert.equal(resetRes.status, 200);
  const resetJson = (await resetRes.json()) as {
    ok: boolean;
    summary: { deletedProfiles: number; deletedCards: number };
  };
  assert.equal(resetJson.ok, true);
  assert.equal(resetJson.summary.deletedProfiles, 1);
  assert.equal(resetJson.summary.deletedCards, 1);

  // After reset, old student token is invalid and same email/RFID can re-register cleanly
  const afterResetDash = await fetch(`${baseUrl}/api/student/dashboard`, {
    headers: { Authorization: `Bearer ${okLoginJson.access_token}` },
  });
  assert.equal(afterResetDash.status, 401);

  const reRegRes = await fetch(`${baseUrl}/api/auth/student-register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Elif Demir',
      email: 'elif.test@okul.edu.tr',
      password: 'NewPassword123!',
      classId: firstClassId,
      uidRaw: 'DE11AA22',
    }),
  });
  assert.equal(reRegRes.status, 201);
});

