import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCo2eAvoidedG,
  calculateEstimatedWeightG,
  calculatePointsAwarded,
  computeClassRankings,
  computeLedgerBalance,
  evaluateBadgeEligibility,
  maskUid,
  normalizeUid,
  selectServoGpio,
  shouldAuthorizeClassification,
} from './recyclingLogic';

test('RFID UID normalization and masking hides prefix safely', () => {
  assert.equal(normalizeUid('a1:b2:c3:d4'), 'A1B2C3D4');
  assert.equal(maskUid('a1:b2:c3:d4'), '••••C3D4');
  assert.equal(maskUid('AB'), '••••');
});

test('3-servo GPIO routing maps strictly to PET(13), Glass(32), Metal(33)', () => {
  assert.equal(selectServoGpio('pet'), 13);
  assert.equal(selectServoGpio('glass'), 32);
  assert.equal(selectServoGpio('metal'), 33);
});

test('Classification authorization enforces 75% threshold and rejects other/uncertain', () => {
  const petOk = shouldAuthorizeClassification({ material: 'pet', confidence: 75 }, 75);
  assert.equal(petOk.authorized, true);
  assert.equal(petOk.servoGpio, 13);

  const glassOk = shouldAuthorizeClassification({ material: 'glass', confidence: 88 }, 75);
  assert.equal(glassOk.authorized, true);
  assert.equal(glassOk.servoGpio, 32);

  const metalOk = shouldAuthorizeClassification({ material: 'metal', confidence: 92 }, 75);
  assert.equal(metalOk.authorized, true);
  assert.equal(metalOk.servoGpio, 33);

  const lowConf = shouldAuthorizeClassification({ material: 'pet', confidence: 74 }, 75);
  assert.equal(lowConf.authorized, false);
  assert.equal(lowConf.servoGpio, undefined);

  const other = shouldAuthorizeClassification({ material: 'other', confidence: 99 }, 75);
  assert.equal(other.authorized, false);

  const uncertain = shouldAuthorizeClassification({ material: 'uncertain', confidence: 95 }, 75);
  assert.equal(uncertain.authorized, false);
});

test('Weight, points, and CO2e calculation never fabricate numbers without approved cited factor', () => {
  const cfg = {
    pet_weight_g: 20,
    glass_weight_g: 250,
    metal_weight_g: 15,
    pet_points: 2,
    glass_points: 3,
    metal_points: 4,
    confidence_threshold: 75,
  };

  assert.equal(calculateEstimatedWeightG('glass', 2, cfg), 500);
  assert.equal(calculatePointsAwarded('metal', 3, cfg), 12);

  // Unapproved or missing source returns null instead of fake 0/estimate
  assert.equal(calculateCo2eAvoidedG(250, null), null);
  assert.equal(
    calculateCo2eAvoidedG(250, {
      id: 'f1',
      material: 'glass',
      kg_co2e_per_kg: 0.31,
      source_title: '',
      source_url: 'https://example.org',
      is_approved: true,
      is_active: true,
    }),
    null
  );

  // Valid cited factor: 250g glass * 0.31 kg CO2e/kg = 77.5g CO2e avoided
  assert.equal(
    calculateCo2eAvoidedG(250, {
      id: 'f2',
      material: 'glass',
      kg_co2e_per_kg: 0.31,
      source_title: 'FEVE LCA',
      source_url: 'https://feve.org',
      is_approved: true,
      is_active: true,
    }),
    77.5
  );
});

test('Ledger balance sums positive and negative transactions', () => {
  assert.equal(
    computeLedgerBalance([{ delta: 10 }, { delta: 20 }, { delta: -15 }, { delta: 5 }]),
    20
  );
});

test('Badge eligibility and class ranking per-student average work accurately', () => {
  assert.equal(
    evaluateBadgeEligibility('pet_items', 30, {
      totalItems: 35,
      petItems: 30,
      glassItems: 5,
      metalItems: 0,
      distinctDays: 3,
      classGoalReached: false,
    }),
    true
  );

  const ranked = computeClassRankings(
    [
      {
        id: 'c1',
        name: '9-A',
        grade_level: '9. Sınıf',
        student_capacity: 20,
        target_items: 200,
        total_items: 40,
        total_points: 100,
        total_weight_g: 1000,
        total_co2e_g: 500,
        participating_students: 10,
      },
      {
        id: 'c2',
        name: '10-A',
        grade_level: '10. Sınıf',
        student_capacity: 30,
        target_items: 200,
        total_items: 45,
        total_points: 120,
        total_weight_g: 1200,
        total_co2e_g: 600,
        participating_students: 15,
      },
    ],
    'avg_per_student'
  );

  // 9-A has 100/20 = 5.0 avg, 10-A has 120/30 = 4.0 avg
  assert.equal(ranked[0].name, '9-A');
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[1].name, '10-A');
  assert.equal(ranked[1].rank, 2);
  assert.ok(ranked[1].points_to_next_rank > 0);
});
