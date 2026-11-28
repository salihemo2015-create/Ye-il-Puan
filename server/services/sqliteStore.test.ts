import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteStore } from './sqliteStore';

test('Student registration, RFID uniqueness, pending approval gate, idempotent scan, mission bonus, badge, and atomic reward ledger', () => {
  const store = new SqliteStore(':memory:');
  const classes = store.listClasses(true);
  assert.ok(classes.length >= 3);

  const student = store.registerStudent({
    fullName: 'Ayşe Yılmaz',
    email: 'ayse@okul.edu.tr',
    password: 'StrongPassword123',
    classId: classes[0].id,
    uidRaw: 'AA:BB:CC:DD',
  });
  assert.equal(student.role, 'student');
  assert.equal(student.uid_masked, '••••CCDD');
  assert.equal(student.rfid_status, 'pending');

  // Duplicate UID rejected
  assert.throws(
    () =>
      store.registerStudent({
        fullName: 'Mehmet Demir',
        email: 'mehmet@okul.edu.tr',
        password: 'StrongPassword123',
        classId: classes[0].id,
        uidRaw: 'aabbccdd',
      }),
    /UID_EXISTS/
  );

  // Pending card must NOT match on machine scan
  const unresolved = store.resolveApprovedRfid('AA:BB:CC:DD');
  assert.equal(unresolved.matched, false);

  // Admin approves RFID card
  const pending = store.listPendingRfid() as Array<{ id: string }>;
  assert.equal(pending.length, 1);
  store.reviewRfidCard(pending[0].id, 'approved', null, 'admin@okul.edu.tr');

  const resolved = store.resolveApprovedRfid('AABBCCDD');
  assert.equal(resolved.matched, true);
  assert.equal(resolved.userId, student.id);

  // Complete scan idempotently (PET -> GPIO13, 2 points + First Step badge)
  const firstRun = store.completeRecyclingScan({
    scanId: 'scan-001',
    userId: student.id,
    material: 'pet',
    confidence: 92,
  });
  assert.equal(firstRun.alreadyProcessed, false);
  assert.equal(firstRun.pointsAwarded, 2);
  assert.equal(firstRun.newBalance, 2);
  assert.ok(firstRun.newlyAwardedBadges.some((b) => b.slug === 'ilk-adim'));

  // Same scanId again must NOT award duplicate points or badges
  const dupRun = store.completeRecyclingScan({
    scanId: 'scan-001',
    userId: student.id,
    material: 'pet',
    confidence: 92,
  });
  assert.equal(dupRun.alreadyProcessed, true);
  assert.equal(dupRun.newBalance, 2);
  assert.equal(dupRun.newlyAwardedBadges.length, 0);

  // Insufficient balance reward redemption fails
  const rewards = store.listRewards();
  const expensiveReward = rewards.find((r) => r.points_cost >= 40)!;
  assert.throws(() => store.redeemReward(student.id, expensiveReward.id), /INSUFFICIENT_POINTS/);

  // Complete 4 more PET scans to hit the 5 PET weekly mission (+20 bonus points once)
  for (let i = 2; i <= 5; i++) {
    const res = store.completeRecyclingScan({
      scanId: `scan-00${i}`,
      userId: student.id,
      material: 'pet',
      confidence: 90,
    });
    assert.equal(res.alreadyProcessed, false);
  }
  // 5 PET * 2 pts = 10 pts + 20 mission bonus = 30 pts
  assert.equal(store.getLedgerBalance(student.id), 30);

  // One more PET scan does NOT re-award the mission bonus
  store.completeRecyclingScan({
    scanId: 'scan-006',
    userId: student.id,
    material: 'pet',
    confidence: 90,
  });
  assert.equal(store.getLedgerBalance(student.id), 32);

  // Admin reasoned point adjustment adds 15 points -> 47 points, now student can redeem 40-pt reward
  assert.throws(
    () => store.updateStudentAdmin(student.id, { point_adjustment: 15, adjustment_reason: '' }, 'admin@okul.edu.tr'),
    /ADJUSTMENT_REASON_REQUIRED/
  );
  store.updateStudentAdmin(
    student.id,
    { point_adjustment: 15, adjustment_reason: 'Okul çevre kulübü katkısı' },
    'admin@okul.edu.tr'
  );
  assert.equal(store.getLedgerBalance(student.id), 47);

  const redeemed = store.redeemReward(student.id, expensiveReward.id);
  assert.equal(redeemed.new_balance, 47 - expensiveReward.points_cost);
  assert.equal(store.getLedgerBalance(student.id), 47 - expensiveReward.points_cost);
});
