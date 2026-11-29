export type MaterialType = 'pet' | 'glass' | 'metal';
export type GeminiLabel = MaterialType | 'other' | 'uncertain';
export type WeightMethod = 'estimated_per_item' | 'load_cell_measured';
export type RankingMode = 'total_points' | 'avg_per_student';

export interface PublicConfig {
  storageMode: 'supabase' | 'sqlite_preview' | 'unconfigured';
  productionConfigError?: boolean;
  adminEnvConfigured: boolean;
  adminNeedsBootstrap: boolean;
}

export interface ClassItem {
  id: string;
  name: string;
  grade_level: string;
  student_capacity: number;
  target_items: number;
  is_active: boolean;
  created_at: string;
}

export interface RfidCardInfo {
  id: string;
  user_id: string;
  uid_masked: string;
  status: 'pending' | 'approved' | 'rejected' | 'revoked';
  rejection_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface ImpactFactor {
  id: string;
  material: MaterialType;
  kg_co2e_per_kg: number;
  virgin_kg_co2e_per_kg: number | null;
  recycled_process_kg_co2e_per_kg: number | null;
  source_title: string;
  source_url: string;
  year: number;
  region: string;
  methodology: string;
  notes: string;
  is_approved: boolean;
  is_active: boolean;
  created_by: string;
  approved_at: string | null;
  created_at: string;
}

export interface DeviceConfig {
  id: string;
  bin_name: string;
  wemos_ip: string;
  camera_ip: string;
  camera_mode: 'jpeg_endpoint' | 'mjpeg_stream' | 'browser_preview';
  camera_status_path: string;
  camera_capture_path: string;
  camera_stream_path: string;
  poll_interval_ms: number;
  camera_delay_ms: number;
  confidence_threshold: number;
  pet_weight_g: number;
  glass_weight_g: number;
  metal_weight_g: number;
  pet_points: number;
  glass_points: number;
  metal_points: number;
  servo_closed_angle: number;
  servo_open_angle: number;
  servo_open_ms: number;
  ranking_mode: RankingMode;
  updated_at: string;
}

export interface RecyclingEvent {
  id: string;
  scan_id: string;
  user_id: string;
  class_id: string | null;
  material: MaterialType;
  item_count: number;
  weight_g: number;
  weight_method: WeightMethod;
  points_awarded: number;
  estimated_co2e_avoided_g: number | null;
  co2_factor_id: string | null;
  confidence: number;
  servo_gpio: 13 | 32 | 33;
  device_id: string;
  verification_note: string;
  created_at: string;
  student_name?: string;
  class_name?: string;
  factor_source?: string | null;
  factor_value?: number | null;
}

export interface PointTransaction {
  id: string;
  user_id: string;
  delta: number;
  tx_type: 'recycling' | 'mission_bonus' | 'reward_redeem' | 'admin_adjustment' | 'reward_refund';
  reference_id: string | null;
  description: string;
  created_by: string;
  created_at: string;
}

export interface BadgeItem {
  id: string;
  slug: string;
  title: string;
  description: string;
  icon_key: string;
  rule_type: 'total_items' | 'pet_items' | 'glass_items' | 'metal_items' | 'distinct_days' | 'class_goal';
  threshold: number;
  is_active: boolean;
  earned?: boolean;
  awarded_at?: string | null;
}

export interface MissionItem {
  id: string;
  title: string;
  description: string;
  mission_type: 'weekly' | 'monthly' | 'special';
  scope: 'individual' | 'class';
  target_material: 'any' | MaterialType;
  target_count: number;
  bonus_points: number;
  class_id: string | null;
  starts_at: string;
  ends_at: string;
  is_active: boolean;
  current_count?: number;
  completed_at?: string | null;
}

export interface RewardItem {
  id: string;
  title: string;
  description: string;
  icon_key: string;
  points_cost: number;
  stock: number | null;
  is_active: boolean;
}

export interface RewardRedemption {
  id: string;
  user_id: string;
  reward_id: string;
  reward_title?: string;
  student_name?: string;
  class_name?: string;
  points_spent: number;
  status: 'pending' | 'approved' | 'rejected' | 'delivered';
  admin_note: string | null;
  created_at: string;
  updated_at: string;
}

export interface ClassRankRow {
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
  score_value: number;
  avg_points_per_student: number;
  participation_rate_pct: number;
  rank: number;
  points_to_next_rank: number;
}

export interface AdminStudentRow {
  id: string;
  full_name: string;
  email: string;
  class_id: string | null;
  class_name: string | null;
  is_active: boolean;
  balance: number;
  total_items: number;
  created_at: string;
  rfid_card: {
    id: string;
    uid_masked: string;
    status: 'pending' | 'approved' | 'rejected' | 'revoked';
    rejection_reason: string | null;
  } | null;
}

export interface AuditLogItem {
  id: string;
  actor: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export interface DiagnosticCheckItem {
  key: string;
  label: string;
  status: 'green' | 'yellow' | 'red';
  summary: string;
  detail: string;
}

export interface AuthAttemptLogItem {
  requestId: string;
  timestamp: string;
  operation: 'register' | 'login' | 'resend_confirmation' | 'reset_password';
  storageMode: 'supabase' | 'sqlite_preview' | 'unconfigured';
  httpStatus: number;
  supabaseErrorCode: string | null;
  errorCategory: string | null;
  success: boolean;
}

export interface AuthDiagnosticsReport {
  checkedAt: string;
  overallStatus: 'green' | 'yellow' | 'red';
  storageMode: 'supabase' | 'sqlite_preview' | 'unconfigured';
  isProd: boolean;
  appOriginConfigured: boolean;
  adminSessionSecretConfigured: boolean;
  checks: DiagnosticCheckItem[];
  recentLogs: AuthAttemptLogItem[];
}

