export type MaterialType = 'pet' | 'glass' | 'metal';
export type GeminiLabel = MaterialType | 'other' | 'uncertain';
export type WeightMethod = 'estimated_per_item' | 'load_cell_measured';
export type RankingMode = 'total_points' | 'avg_per_student';

export interface MaterialConfig {
  pet_weight_g: number;
  glass_weight_g: number;
  metal_weight_g: number;
  pet_points: number;
  glass_points: number;
  metal_points: number;
  confidence_threshold: number;
}

export interface ImpactFactorLike {
  id: string;
  material: MaterialType;
  kg_co2e_per_kg: number;
  source_title: string;
  source_url: string;
  is_approved: boolean;
  is_active: boolean;
}

export interface ClassificationOutput {
  material: GeminiLabel;
  confidence: number;
  reason?: string;
}

export interface AuthorizationDecision {
  authorized: boolean;
  servoGpio?: 13 | 32 | 33;
  rejectionReason?: string;
}

export function normalizeUid(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

export function maskUid(uid: string): string {
  const clean = normalizeUid(uid);
  if (!clean) return '••••';
  if (clean.length <= 4) return '••••';
  return '••••' + clean.slice(-4);
}

export function selectServoGpio(material: MaterialType): 13 | 32 | 33 {
  switch (material) {
    case 'pet':
      return 13;
    case 'glass':
      return 32;
    case 'metal':
      return 33;
  }
}

export function shouldAuthorizeClassification(
  result: ClassificationOutput,
  confidenceThreshold: number
): AuthorizationDecision {
  const allowed: MaterialType[] = ['pet', 'glass', 'metal'];
  if (!allowed.includes(result.material as MaterialType)) {
    return {
      authorized: false,
      rejectionReason:
        result.material === 'other'
          ? 'Uygun geri dönüşüm atığı değil (cam, PET veya metal tespit edilemedi).'
          : 'Görüntü belirsiz veya birden fazla nesne içeriyor; güvenlik nedeniyle reddedildi.',
    };
  }

  if (!Number.isFinite(result.confidence) || result.confidence < confidenceThreshold) {
    return {
      authorized: false,
      rejectionReason: `Güven skoru (%${Math.round(result.confidence)}) eşik değerin (%${confidenceThreshold}) altında.`,
    };
  }

  const mat = result.material as MaterialType;
  return {
    authorized: true,
    servoGpio: selectServoGpio(mat),
  };
}

export function calculateEstimatedWeightG(
  material: MaterialType,
  itemCount: number,
  config: Pick<MaterialConfig, 'pet_weight_g' | 'glass_weight_g' | 'metal_weight_g'>
): number {
  const count = Math.max(1, Math.floor(itemCount));
  const perItem =
    material === 'pet'
      ? config.pet_weight_g
      : material === 'glass'
        ? config.glass_weight_g
        : config.metal_weight_g;
  return Math.round(perItem * count * 100) / 100;
}

export function calculatePointsAwarded(
  material: MaterialType,
  itemCount: number,
  config: Pick<MaterialConfig, 'pet_points' | 'glass_points' | 'metal_points'>
): number {
  const count = Math.max(1, Math.floor(itemCount));
  const perItem =
    material === 'pet'
      ? config.pet_points
      : material === 'glass'
        ? config.glass_points
        : config.metal_points;
  return Math.max(0, Math.round(perItem * count));
}

export function calculateCo2eAvoidedG(
  weightG: number,
  factor: ImpactFactorLike | null | undefined
): number | null {
  if (!factor) return null;
  if (!factor.is_approved || !factor.is_active) return null;
  if (!factor.source_title?.trim() || !factor.source_url?.trim()) return null;
  if (!Number.isFinite(factor.kg_co2e_per_kg) || factor.kg_co2e_per_kg < 0) return null;
  // weight_g / 1000 * factor_kg_co2e_per_kg * 1000 = weight_g * factor_kg_co2e_per_kg
  return Math.round(weightG * factor.kg_co2e_per_kg * 100) / 100;
}

export function computeLedgerBalance(transactions: Array<{ delta: number }>): number {
  return transactions.reduce((sum, tx) => sum + (Number(tx.delta) || 0), 0);
}

export function getIstanbulDateKey(isoDate: string): string {
  const d = new Date(isoDate);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export interface StudentRecyclingStats {
  totalItems: number;
  petItems: number;
  glassItems: number;
  metalItems: number;
  distinctDays: number;
  classGoalReached: boolean;
}

export function evaluateBadgeEligibility(
  ruleType: 'total_items' | 'pet_items' | 'glass_items' | 'metal_items' | 'distinct_days' | 'class_goal',
  threshold: number,
  stats: StudentRecyclingStats
): boolean {
  switch (ruleType) {
    case 'total_items':
      return stats.totalItems >= threshold;
    case 'pet_items':
      return stats.petItems >= threshold;
    case 'glass_items':
      return stats.glassItems >= threshold;
    case 'metal_items':
      return stats.metalItems >= threshold;
    case 'distinct_days':
      return stats.distinctDays >= threshold;
    case 'class_goal':
      return stats.classGoalReached && stats.totalItems >= threshold;
    default:
      return false;
  }
}

export interface ClassRankInput {
  id: string;
  name: string;
  grade_level: string;
  student_capacity: number;
  target_items: number;
  total_items: number;
  total_points: number;
  total_weight_g: number;
  total_co2e_g: number;
  participating_students: number;
}

export interface ClassRankRow extends ClassRankInput {
  score_value: number;
  avg_points_per_student: number;
  participation_rate_pct: number;
  rank: number;
  points_to_next_rank: number;
}

export function computeClassRankings(
  rows: ClassRankInput[],
  mode: RankingMode
): ClassRankRow[] {
  const enriched = rows.map((row) => {
    const denom = Math.max(1, row.student_capacity);
    const avg = Math.round((row.total_points / denom) * 100) / 100;
    const participation = Math.min(100, Math.round((row.participating_students / denom) * 100));
    const score = mode === 'avg_per_student' ? avg : row.total_points;
    return {
      ...row,
      score_value: score,
      avg_points_per_student: avg,
      participation_rate_pct: participation,
      rank: 0,
      points_to_next_rank: 0,
    };
  });

  enriched.sort((a, b) => {
    if (b.score_value !== a.score_value) return b.score_value - a.score_value;
    return b.total_items - a.total_items;
  });

  for (let i = 0; i < enriched.length; i++) {
    enriched[i].rank = i + 1;
    if (i === 0) {
      enriched[i].points_to_next_rank = 0;
    } else {
      const above = enriched[i - 1];
      if (mode === 'avg_per_student') {
        const diffAvg = Math.max(0, above.score_value - enriched[i].score_value);
        const needed = Math.ceil(diffAvg * Math.max(1, enriched[i].student_capacity)) + 1;
        enriched[i].points_to_next_rank = needed;
      } else {
        enriched[i].points_to_next_rank = Math.max(1, above.total_points - enriched[i].total_points + 1);
      }
    }
  }

  return enriched;
}
