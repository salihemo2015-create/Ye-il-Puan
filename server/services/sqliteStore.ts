import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  calculateCo2eAvoidedG,
  calculateEstimatedWeightG,
  calculatePointsAwarded,
  computeClassRankings,
  evaluateBadgeEligibility,
  getIstanbulDateKey,
  maskUid,
  normalizeUid,
  selectServoGpio,
  type MaterialType,
  type RankingMode,
  type WeightMethod,
} from './recyclingLogic';
import { hashPasswordScrypt, verifyPasswordScrypt } from './passwordUtils';
import type {
  AuditLogRecord,
  BadgeRecord,
  ClassRecord,
  DeviceConfigRecord,
  ImpactFactorRecord,
  MissionRecord,
  PointTransactionRecord,
  ProfileRecord,
  RecyclingEventRecord,
  RewardRecord,
  RewardRedemptionRecord,
  RfidCardRecord,
} from './types';

const DB_DIR = path.resolve(process.cwd(), '.data');
const DB_PATH = path.join(DB_DIR, 'yesilpuan.db');

export class SqliteStore {
  private db: DatabaseSync;

  constructor(dbPath = DB_PATH) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.initSchema();
    this.seedIfEmpty();
  }

  private initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS admin_credentials (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS classes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        grade_level TEXT NOT NULL,
        student_capacity INTEGER NOT NULL DEFAULT 30,
        target_items INTEGER NOT NULL DEFAULT 200,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY,
        full_name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        class_id TEXT REFERENCES classes(id) ON DELETE SET NULL,
        role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'admin')),
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rfid_cards (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        uid_norm TEXT NOT NULL UNIQUE,
        uid_masked TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'revoked')),
        rejection_reason TEXT,
        reviewed_by TEXT,
        reviewed_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS impact_factors (
        id TEXT PRIMARY KEY,
        material TEXT NOT NULL CHECK (material IN ('pet', 'glass', 'metal')),
        kg_co2e_per_kg REAL NOT NULL,
        virgin_kg_co2e_per_kg REAL,
        recycled_process_kg_co2e_per_kg REAL,
        source_title TEXT NOT NULL,
        source_url TEXT NOT NULL,
        year INTEGER NOT NULL,
        region TEXT NOT NULL,
        methodology TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        is_approved INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL DEFAULT 'admin',
        approved_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS device_registry (
        id TEXT PRIMARY KEY,
        bin_name TEXT NOT NULL,
        wemos_ip TEXT NOT NULL DEFAULT '',
        camera_ip TEXT NOT NULL DEFAULT '',
        camera_mode TEXT NOT NULL DEFAULT 'jpeg_endpoint',
        camera_status_path TEXT NOT NULL DEFAULT '/status',
        camera_capture_path TEXT NOT NULL DEFAULT '/capture',
        camera_stream_path TEXT NOT NULL DEFAULT ':81/stream',
        poll_interval_ms INTEGER NOT NULL DEFAULT 1250,
        camera_delay_ms INTEGER NOT NULL DEFAULT 3000,
        confidence_threshold INTEGER NOT NULL DEFAULT 75,
        pet_weight_g REAL NOT NULL DEFAULT 20,
        glass_weight_g REAL NOT NULL DEFAULT 250,
        metal_weight_g REAL NOT NULL DEFAULT 15,
        pet_points INTEGER NOT NULL DEFAULT 2,
        glass_points INTEGER NOT NULL DEFAULT 3,
        metal_points INTEGER NOT NULL DEFAULT 4,
        servo_closed_angle INTEGER NOT NULL DEFAULT 0,
        servo_open_angle INTEGER NOT NULL DEFAULT 90,
        servo_open_ms INTEGER NOT NULL DEFAULT 5000,
        ranking_mode TEXT NOT NULL DEFAULT 'avg_per_student',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS recycling_events (
        id TEXT PRIMARY KEY,
        scan_id TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        class_id TEXT REFERENCES classes(id) ON DELETE SET NULL,
        material TEXT NOT NULL CHECK (material IN ('pet', 'glass', 'metal')),
        item_count INTEGER NOT NULL DEFAULT 1,
        weight_g REAL NOT NULL,
        weight_method TEXT NOT NULL DEFAULT 'estimated_per_item',
        points_awarded INTEGER NOT NULL,
        estimated_co2e_avoided_g REAL,
        co2_factor_id TEXT REFERENCES impact_factors(id) ON DELETE SET NULL,
        confidence REAL NOT NULL,
        servo_gpio INTEGER NOT NULL,
        device_id TEXT NOT NULL DEFAULT 'default-bin-01',
        verification_note TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS point_transactions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        delta INTEGER NOT NULL,
        tx_type TEXT NOT NULL,
        reference_id TEXT,
        description TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS badges (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        icon_key TEXT NOT NULL,
        rule_type TEXT NOT NULL,
        threshold INTEGER NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_badges (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        badge_id TEXT NOT NULL REFERENCES badges(id) ON DELETE CASCADE,
        awarded_at TEXT NOT NULL,
        UNIQUE(user_id, badge_id)
      );

      CREATE TABLE IF NOT EXISTS missions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        mission_type TEXT NOT NULL,
        scope TEXT NOT NULL,
        target_material TEXT NOT NULL,
        target_count INTEGER NOT NULL,
        bonus_points INTEGER NOT NULL,
        class_id TEXT REFERENCES classes(id) ON DELETE SET NULL,
        starts_at TEXT NOT NULL,
        ends_at TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mission_progress (
        id TEXT PRIMARY KEY,
        mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        current_count INTEGER NOT NULL DEFAULT 0,
        completed_at TEXT,
        reward_claimed_at TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(mission_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS rewards (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        icon_key TEXT NOT NULL,
        points_cost INTEGER NOT NULL,
        stock INTEGER,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS reward_redemptions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        reward_id TEXT NOT NULL REFERENCES rewards(id) ON DELETE RESTRICT,
        points_spent INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        admin_note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT,
        details TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
    `);
  }

  private seedIfEmpty() {
    const now = new Date().toISOString();
    const classCount = (this.db.prepare('SELECT COUNT(*) as c FROM classes').get() as { c: number }).c;
    if (classCount === 0) {
      const insertClass = this.db.prepare(
        'INSERT INTO classes (id, name, grade_level, student_capacity, target_items, is_active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)'
      );
      for (const [name, grade, cap, target] of [
        ['9-A', '9. Sınıf', 28, 200],
        ['9-B', '9. Sınıf', 26, 200],
        ['10-A', '10. Sınıf', 30, 220],
        ['10-B', '10. Sınıf', 29, 220],
        ['11-A', '11. Sınıf', 25, 180],
      ] as const) {
        insertClass.run(crypto.randomUUID(), name, grade, cap, target, now);
      }
    }

    const devCount = (this.db.prepare('SELECT COUNT(*) as c FROM device_registry').get() as { c: number }).c;
    if (devCount === 0) {
      this.db
        .prepare(
          `INSERT INTO device_registry (
            id, bin_name, wemos_ip, camera_ip, camera_mode, camera_status_path, camera_capture_path, camera_stream_path,
            poll_interval_ms, camera_delay_ms, confidence_threshold, pet_weight_g, glass_weight_g, metal_weight_g,
            pet_points, glass_points, metal_points, servo_closed_angle, servo_open_angle, servo_open_ms, ranking_mode, updated_at
          ) VALUES ('default-bin-01', 'Okul Ana Geri Dönüşüm Kutusu', '', '', 'jpeg_endpoint', '/status', '/capture', ':81/stream', 1250, 3000, 75, 20, 250, 15, 2, 3, 4, 0, 90, 5000, 'avg_per_student', ?)`
        )
        .run(now);
    }

    const badgeCount = (this.db.prepare('SELECT COUNT(*) as c FROM badges').get() as { c: number }).c;
    if (badgeCount === 0) {
      const insertBadge = this.db.prepare(
        'INSERT INTO badges (id, slug, title, description, icon_key, rule_type, threshold, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)'
      );
      for (const [slug, title, desc, icon, rule, thresh] of [
        ['ilk-adim', 'İlk Adım', 'İlk onaylı atığını geri dönüşüm kutusuna kazandırdın.', 'sprout', 'total_items', 1],
        ['yesil-10', 'Yeşil 10', 'Toplam 10 onaylı atık teslim ettin.', 'leaf', 'total_items', 10],
        ['yesil-50', 'Yeşil 50', 'Toplam 50 onaylı atık ile sürdürülebilirlik öncüsü oldun.', 'award', 'total_items', 50],
        ['cam-ustasi', 'Cam Ustası', '20 adet cam atığı doğru hazneye yönlendirdin.', 'sparkles', 'glass_items', 20],
        ['pet-avcisi', 'PET Avcısı', '30 adet PET içecek şişesini geri dönüşüme kazandırdın.', 'droplets', 'pet_items', 30],
        ['metal-ustasi', 'Metal Ustası', '15 adet metal kutuyu geri dönüşüme kazandırdın.', 'shield', 'metal_items', 15],
        ['istikrarli', 'İstikrarlı', '7 farklı takvim gününde en az bir onaylı geri dönüşüm yaptın.', 'calendar', 'distinct_days', 7],
        ['sinif-elcisi', 'Sınıf Elçisi', 'Sınıfın dönem geri dönüşüm hedefine ulaştığında aktif katılımcı oldun.', 'trophy', 'class_goal', 1],
      ] as const) {
        insertBadge.run(crypto.randomUUID(), slug, title, desc, icon, rule, thresh, now);
      }
    }

    const missionCount = (this.db.prepare('SELECT COUNT(*) as c FROM missions').get() as { c: number }).c;
    if (missionCount === 0) {
      const weekEnd = new Date(Date.now() + 7 * 86400_000).toISOString();
      const monthEnd = new Date(Date.now() + 30 * 86400_000).toISOString();
      const termEnd = new Date(Date.now() + 60 * 86400_000).toISOString();
      const insertMission = this.db.prepare(
        'INSERT INTO missions (id, title, description, mission_type, scope, target_material, target_count, bonus_points, class_id, starts_at, ends_at, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 1, ?)'
      );
      for (const [title, desc, mType, scope, mat, target, bonus, end] of [
        ['Haftalık PET Hedefi', 'Bu hafta 5 adet PET içecek şişesi teslim et.', 'weekly', 'individual', 'pet', 5, 20, weekEnd],
        ['Aylık Cam Koruyucusu', 'Bu ay 10 adet cam şişe veya kavanoz teslim et.', 'monthly', 'individual', 'glass', 10, 60, monthEnd],
        ['Haftalık Düzenli Katılım', 'Bu hafta toplam 8 onaylı atık teslim et.', 'weekly', 'individual', 'any', 8, 30, weekEnd],
        ['Okul Dönemi Sınıf Hedefi', 'Sınıf olarak 200 onaylı atık toplayarak topluluk bonusunu açın.', 'special', 'class', 'any', 200, 50, termEnd],
      ] as const) {
        insertMission.run(crypto.randomUUID(), title, desc, mType, scope, mat, target, bonus, now, end, now);
      }
    }

    const rewardCount = (this.db.prepare('SELECT COUNT(*) as c FROM rewards').get() as { c: number }).c;
    if (rewardCount === 0) {
      const insertReward = this.db.prepare(
        'INSERT INTO rewards (id, title, description, icon_key, points_cost, stock, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)'
      );
      for (const [title, desc, icon, cost, stock] of [
        ['Kantin İçecek Kuponu', 'Okul kantininde 1 adet doğal meyve suyu veya ayran için geçerlidir.', 'cup', 40, 25],
        ['Geri Dönüştürülmüş Defter', '100 yapraklı sert kapaklı çevre dostu okul defteri.', 'book', 75, 15],
        ['Paslanmaz Çelik Matara', 'Okul logosu baskılı 500 ml yeniden kullanılabilir matara.', 'bottle', 150, 10],
        ['Fidan Dikim Sertifikası', 'Öğrenci adına okul bahçesi veya TEMA iş birliği ile fidan dikimi.', 'tree', 120, null],
      ] as const) {
        insertReward.run(crypto.randomUUID(), title, desc, icon, cost, stock, now);
      }
    }

    const factorCount = (this.db.prepare('SELECT COUNT(*) as c FROM impact_factors').get() as { c: number }).c;
    if (factorCount === 0) {
      const insertFactor = this.db.prepare(
        `INSERT INTO impact_factors (
          id, material, kg_co2e_per_kg, virgin_kg_co2e_per_kg, recycled_process_kg_co2e_per_kg,
          source_title, source_url, year, region, methodology, notes, is_approved, is_active, created_by, approved_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 'system-seed', ?, ?)`
      );
      for (const [mat, netF, virgF, recF, src, url, year, region, meth, notes] of [
        [
          'pet', 1.5, 2.73, 1.23,
          'US EPA WARM v16 / PlasticsEurope Eco-profiles (PET)',
          'https://www.epa.gov/warm', 2023, 'Avrupa / Küresel Referans',
          'Beşikten kapıya birincil PET üretimi ile mekanik geri dönüşüm ikame farkı; toplama ve ayırma süreç emisyonları dahildir.',
          'Yalnızca net PET şişe kütlesi içindir; kapak/etiket kayıpları tesise göre değişebilir.',
        ],
        [
          'glass', 0.31, 0.86, 0.55,
          'FEVE European Container Glass Federation — LCA Report',
          'https://feve.org/about-glass/life-cycle-assessment/', 2022, 'Avrupa Birliği',
          'Kırık cam (cullet) ikamesinin fırın ergitme enerjisi ve karbonat ayrışma emisyonlarındaki net azaltımı.',
          'Renk ayrımı verimliliği ve taşıma mesafesine duyarlıdır.',
        ],
        [
          'metal', 8.1, 9.16, 1.06,
          'European Aluminium — Environmental Profile Report',
          'https://european-aluminium.eu/', 2023, 'Avrupa',
          'Birincil elektroliz alüminyum üretimi ile ikincil ergitme (remelting) arasındaki net sera gazı farkı.',
          'Alüminyum içecek kutuları için geçerlidir; çelik kutularda faktör daha düşüktür (~1.8 kg CO2e/kg).',
        ],
      ] as const) {
        insertFactor.run(crypto.randomUUID(), mat, netF, virgF, recF, src, url, year, region, meth, notes, now, now);
      }
    }
  }

  hasClaimedAdmin(): boolean {
    const row = this.db.prepare('SELECT id FROM admin_credentials WHERE id = 1').get();
    return Boolean(row);
  }

  claimFirstAdmin(email: string, password: string): void {
    if (this.hasClaimedAdmin()) {
      throw new Error('ADMIN_ALREADY_CLAIMED');
    }
    const hash = hashPasswordScrypt(password);
    this.db
      .prepare('INSERT INTO admin_credentials (id, email, password_hash, created_at) VALUES (1, ?, ?, ?)')
      .run(email.trim().toLowerCase(), hash, new Date().toISOString());
    this.addAuditLog(email, 'admin_claimed', 'admin', '1', {});
  }

  verifyClaimedAdmin(email: string, password: string): boolean {
    const row = this.db
      .prepare('SELECT email, password_hash FROM admin_credentials WHERE id = 1')
      .get() as { email: string; password_hash: string } | undefined;
    if (!row) return false;
    if (row.email !== email.trim().toLowerCase()) return false;
    return verifyPasswordScrypt(password, row.password_hash);
  }

  listClasses(activeOnly = false): ClassRecord[] {
    const sql = activeOnly
      ? 'SELECT * FROM classes WHERE is_active = 1 ORDER BY name ASC'
      : 'SELECT * FROM classes ORDER BY name ASC';
    const rows = this.db.prepare(sql).all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      grade_level: String(r.grade_level),
      student_capacity: Number(r.student_capacity),
      target_items: Number(r.target_items),
      is_active: Boolean(r.is_active),
      created_at: String(r.created_at),
    }));
  }

  createClass(input: { name: string; grade_level: string; student_capacity: number; target_items: number }, actor: string): ClassRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare('INSERT INTO classes (id, name, grade_level, student_capacity, target_items, is_active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)')
      .run(id, input.name.trim(), input.grade_level.trim(), input.student_capacity, input.target_items, now);
    this.addAuditLog(actor, 'class_created', 'class', id, { name: input.name });
    return { id, ...input, is_active: true, created_at: now };
  }

  updateClass(id: string, patch: Partial<{ name: string; grade_level: string; student_capacity: number; target_items: number; is_active: boolean }>, actor: string): ClassRecord {
    const existing = this.db.prepare('SELECT * FROM classes WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) throw new Error('CLASS_NOT_FOUND');
    const updated = {
      name: patch.name?.trim() ?? String(existing.name),
      grade_level: patch.grade_level?.trim() ?? String(existing.grade_level),
      student_capacity: patch.student_capacity ?? Number(existing.student_capacity),
      target_items: patch.target_items ?? Number(existing.target_items),
      is_active: patch.is_active !== undefined ? (patch.is_active ? 1 : 0) : Number(existing.is_active),
    };
    this.db
      .prepare('UPDATE classes SET name = ?, grade_level = ?, student_capacity = ?, target_items = ?, is_active = ? WHERE id = ?')
      .run(updated.name, updated.grade_level, updated.student_capacity, updated.target_items, updated.is_active, id);
    this.addAuditLog(actor, 'class_updated', 'class', id, patch);
    return {
      id,
      name: updated.name,
      grade_level: updated.grade_level,
      student_capacity: updated.student_capacity,
      target_items: updated.target_items,
      is_active: Boolean(updated.is_active),
      created_at: String(existing.created_at),
    };
  }

  registerStudent(input: { fullName: string; email: string; password: string; classId: string; uidRaw: string }) {
    const emailNorm = input.email.trim().toLowerCase();
    const uidNorm = normalizeUid(input.uidRaw);
    if (uidNorm.length < 4) throw new Error('INVALID_UID');

    const cls = this.db.prepare('SELECT id, name FROM classes WHERE id = ? AND is_active = 1').get(input.classId) as { id: string; name: string } | undefined;
    if (!cls) throw new Error('CLASS_NOT_FOUND');

    const existingEmail = this.db.prepare('SELECT id FROM profiles WHERE LOWER(email) = ?').get(emailNorm);
    if (existingEmail) throw new Error('EMAIL_EXISTS');

    const existingUid = this.db.prepare('SELECT id FROM rfid_cards WHERE uid_norm = ?').get(uidNorm);
    if (existingUid) throw new Error('UID_EXISTS');

    const userId = crypto.randomUUID();
    const cardId = crypto.randomUUID();
    const now = new Date().toISOString();
    const pwHash = hashPasswordScrypt(input.password);
    const uidMasked = maskUid(uidNorm);

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare('INSERT INTO profiles (id, full_name, email, password_hash, class_id, role, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)')
        .run(userId, input.fullName.trim(), emailNorm, pwHash, input.classId, 'student', now);
      this.db
        .prepare('INSERT INTO rfid_cards (id, user_id, uid_norm, uid_masked, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(cardId, userId, uidNorm, uidMasked, 'pending', now);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return {
      id: userId,
      full_name: input.fullName.trim(),
      email: emailNorm,
      class_id: input.classId,
      class_name: cls.name,
      role: 'student' as const,
      uid_masked: uidMasked,
      rfid_status: 'pending' as const,
    };
  }

  loginStudent(email: string, password: string): ProfileRecord {
    const emailNorm = email.trim().toLowerCase();
    // 1. Adım: E-posta değeri kayıtlı hesaplarda eşleşiyor mu?
    const row = this.db
      .prepare(
        `SELECT p.*, c.name as class_name FROM profiles p
         LEFT JOIN classes c ON c.id = p.class_id
         WHERE LOWER(p.email) = ?`
      )
      .get(emailNorm) as Record<string, unknown> | undefined;
    if (!row) throw new Error('INVALID_CREDENTIALS');

    // 2. Adım: Girilen şifre eşleşen hesabın şifresiyle uyuşuyor mu?
    if (!verifyPasswordScrypt(password, String(row.password_hash))) throw new Error('INVALID_CREDENTIALS');
    if (!Boolean(row.is_active)) throw new Error('ACCOUNT_DISABLED');
    if (row.role !== 'student') throw new Error('ROLE_FORBIDDEN');
    return {
      id: String(row.id),
      full_name: String(row.full_name),
      email: String(row.email),
      class_id: row.class_id ? String(row.class_id) : null,
      class_name: row.class_name ? String(row.class_name) : null,
      role: 'student',
      is_active: true,
      created_at: String(row.created_at),
    };
  }

  getProfileById(userId: string): ProfileRecord | null {
    const row = this.db
      .prepare(
        `SELECT p.*, c.name as class_name FROM profiles p
         LEFT JOIN classes c ON c.id = p.class_id
         WHERE p.id = ?`
      )
      .get(userId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      full_name: String(row.full_name),
      email: String(row.email),
      class_id: row.class_id ? String(row.class_id) : null,
      class_name: row.class_name ? String(row.class_name) : null,
      role: row.role === 'admin' ? 'admin' : 'student',
      is_active: Boolean(row.is_active),
      created_at: String(row.created_at),
    };
  }

  getStudentRfidCards(userId: string): RfidCardRecord[] {
    const rows = this.db
      .prepare('SELECT id, user_id, uid_masked, status, rejection_reason, reviewed_by, reviewed_at, created_at FROM rfid_cards WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      user_id: String(r.user_id),
      uid_masked: String(r.uid_masked),
      status: r.status as RfidCardRecord['status'],
      rejection_reason: r.rejection_reason ? String(r.rejection_reason) : null,
      reviewed_by: r.reviewed_by ? String(r.reviewed_by) : null,
      reviewed_at: r.reviewed_at ? String(r.reviewed_at) : null,
      created_at: String(r.created_at),
    }));
  }

  resubmitStudentRfid(userId: string, uidRaw: string): RfidCardRecord {
    const uidNorm = normalizeUid(uidRaw);
    if (uidNorm.length < 4) throw new Error('INVALID_UID');
    const existing = this.db.prepare('SELECT id, user_id FROM rfid_cards WHERE uid_norm = ?').get(uidNorm) as { id: string; user_id: string } | undefined;
    if (existing) throw new Error('UID_EXISTS');
    const hasPendingOrApproved = this.db
      .prepare("SELECT id FROM rfid_cards WHERE user_id = ? AND status IN ('pending', 'approved')")
      .get(userId);
    if (hasPendingOrApproved) throw new Error('ACTIVE_CARD_EXISTS');

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const masked = maskUid(uidNorm);
    this.db
      .prepare('INSERT INTO rfid_cards (id, user_id, uid_norm, uid_masked, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, userId, uidNorm, masked, 'pending', now);
    return {
      id,
      user_id: userId,
      uid_masked: masked,
      status: 'pending',
      rejection_reason: null,
      reviewed_by: null,
      reviewed_at: null,
      created_at: now,
    };
  }

  getLedgerBalance(userId: string): number {
    const row = this.db
      .prepare('SELECT COALESCE(SUM(delta), 0) as bal FROM point_transactions WHERE user_id = ?')
      .get(userId) as { bal: number };
    return Number(row.bal) || 0;
  }

  getDeviceConfig(): DeviceConfigRecord {
    const r = this.db.prepare("SELECT * FROM device_registry WHERE id = 'default-bin-01'").get() as Record<string, unknown>;
    return {
      id: String(r.id),
      bin_name: String(r.bin_name),
      wemos_ip: String(r.wemos_ip),
      camera_ip: String(r.camera_ip),
      camera_mode: r.camera_mode as DeviceConfigRecord['camera_mode'],
      camera_status_path: String(r.camera_status_path),
      camera_capture_path: String(r.camera_capture_path),
      camera_stream_path: String(r.camera_stream_path),
      poll_interval_ms: Number(r.poll_interval_ms),
      camera_delay_ms: Number(r.camera_delay_ms),
      confidence_threshold: Number(r.confidence_threshold),
      pet_weight_g: Number(r.pet_weight_g),
      glass_weight_g: Number(r.glass_weight_g),
      metal_weight_g: Number(r.metal_weight_g),
      pet_points: Number(r.pet_points),
      glass_points: Number(r.glass_points),
      metal_points: Number(r.metal_points),
      servo_closed_angle: Number(r.servo_closed_angle),
      servo_open_angle: Number(r.servo_open_angle),
      servo_open_ms: Number(r.servo_open_ms),
      ranking_mode: r.ranking_mode as RankingMode,
      updated_at: String(r.updated_at),
    };
  }

  updateDeviceConfig(patch: Partial<DeviceConfigRecord>, actor: string): DeviceConfigRecord {
    const cur = this.getDeviceConfig();
    const next: DeviceConfigRecord = {
      ...cur,
      ...patch,
      id: 'default-bin-01',
      updated_at: new Date().toISOString(),
    };
    this.db
      .prepare(
        `UPDATE device_registry SET
          bin_name = ?, wemos_ip = ?, camera_ip = ?, camera_mode = ?,
          camera_status_path = ?, camera_capture_path = ?, camera_stream_path = ?,
          poll_interval_ms = ?, camera_delay_ms = ?, confidence_threshold = ?,
          pet_weight_g = ?, glass_weight_g = ?, metal_weight_g = ?,
          pet_points = ?, glass_points = ?, metal_points = ?,
          servo_closed_angle = ?, servo_open_angle = ?, servo_open_ms = ?,
          ranking_mode = ?, updated_at = ?
         WHERE id = 'default-bin-01'`
      )
      .run(
        next.bin_name, next.wemos_ip, next.camera_ip, next.camera_mode,
        next.camera_status_path, next.camera_capture_path, next.camera_stream_path,
        next.poll_interval_ms, next.camera_delay_ms, next.confidence_threshold,
        next.pet_weight_g, next.glass_weight_g, next.metal_weight_g,
        next.pet_points, next.glass_points, next.metal_points,
        next.servo_closed_angle, next.servo_open_angle, next.servo_open_ms,
        next.ranking_mode, next.updated_at
      );
    this.addAuditLog(actor, 'device_config_updated', 'device_registry', 'default-bin-01', {
      confidence_threshold: next.confidence_threshold,
      ranking_mode: next.ranking_mode,
    });
    return next;
  }

  listImpactFactors(approvedActiveOnly = false): ImpactFactorRecord[] {
    const sql = approvedActiveOnly
      ? 'SELECT * FROM impact_factors WHERE is_approved = 1 AND is_active = 1 ORDER BY material ASC, created_at DESC'
      : 'SELECT * FROM impact_factors ORDER BY material ASC, created_at DESC';
    const rows = this.db.prepare(sql).all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      material: r.material as MaterialType,
      kg_co2e_per_kg: Number(r.kg_co2e_per_kg),
      virgin_kg_co2e_per_kg: r.virgin_kg_co2e_per_kg != null ? Number(r.virgin_kg_co2e_per_kg) : null,
      recycled_process_kg_co2e_per_kg: r.recycled_process_kg_co2e_per_kg != null ? Number(r.recycled_process_kg_co2e_per_kg) : null,
      source_title: String(r.source_title),
      source_url: String(r.source_url),
      year: Number(r.year),
      region: String(r.region),
      methodology: String(r.methodology),
      notes: String(r.notes),
      is_approved: Boolean(r.is_approved),
      is_active: Boolean(r.is_active),
      created_by: String(r.created_by),
      approved_at: r.approved_at ? String(r.approved_at) : null,
      created_at: String(r.created_at),
    }));
  }

  createImpactFactor(
    input: Omit<ImpactFactorRecord, 'id' | 'created_at' | 'approved_at' | 'created_by'>,
    actor: string
  ): ImpactFactorRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const approvedAt = input.is_approved ? now : null;
    this.db
      .prepare(
        `INSERT INTO impact_factors (
          id, material, kg_co2e_per_kg, virgin_kg_co2e_per_kg, recycled_process_kg_co2e_per_kg,
          source_title, source_url, year, region, methodology, notes, is_approved, is_active, created_by, approved_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id, input.material, input.kg_co2e_per_kg, input.virgin_kg_co2e_per_kg ?? null,
        input.recycled_process_kg_co2e_per_kg ?? null, input.source_title.trim(), input.source_url.trim(),
        input.year, input.region.trim(), input.methodology.trim(), input.notes.trim(),
        input.is_approved ? 1 : 0, input.is_active ? 1 : 0, actor, approvedAt, now
      );
    this.addAuditLog(actor, 'impact_factor_created', 'impact_factor', id, { material: input.material, factor: input.kg_co2e_per_kg });
    return { ...input, id, created_by: actor, approved_at: approvedAt, created_at: now };
  }

  updateImpactFactor(id: string, patch: Partial<ImpactFactorRecord>, actor: string): ImpactFactorRecord {
    const existing = this.listImpactFactors(false).find((f) => f.id === id);
    if (!existing) throw new Error('FACTOR_NOT_FOUND');
    const isApproved = patch.is_approved ?? existing.is_approved;
    const approvedAt = isApproved ? existing.approved_at || new Date().toISOString() : null;
    const next: ImpactFactorRecord = { ...existing, ...patch, is_approved: isApproved, approved_at: approvedAt };
    this.db
      .prepare(
        `UPDATE impact_factors SET
          material = ?, kg_co2e_per_kg = ?, virgin_kg_co2e_per_kg = ?, recycled_process_kg_co2e_per_kg = ?,
          source_title = ?, source_url = ?, year = ?, region = ?, methodology = ?, notes = ?,
          is_approved = ?, is_active = ?, approved_at = ?
         WHERE id = ?`
      )
      .run(
        next.material, next.kg_co2e_per_kg, next.virgin_kg_co2e_per_kg, next.recycled_process_kg_co2e_per_kg,
        next.source_title, next.source_url, next.year, next.region, next.methodology, next.notes,
        next.is_approved ? 1 : 0, next.is_active ? 1 : 0, next.approved_at, id
      );
    this.addAuditLog(actor, 'impact_factor_updated', 'impact_factor', id, { is_approved: next.is_approved, is_active: next.is_active });
    return next;
  }

  resolveApprovedRfid(uidRaw: string) {
    const uidNorm = normalizeUid(uidRaw);
    if (!uidNorm) return { matched: false as const, reason: 'Geçersiz RFID UID formatı.' };
    const row = this.db
      .prepare(
        `SELECT r.id as card_id, r.status, r.uid_masked, p.id as user_id, p.full_name, p.is_active, c.name as class_name
         FROM rfid_cards r
         JOIN profiles p ON p.id = r.user_id
         LEFT JOIN classes c ON c.id = p.class_id
         WHERE r.uid_norm = ?`
      )
      .get(uidNorm) as Record<string, unknown> | undefined;

    if (!row) {
      return { matched: false as const, reason: 'Kart sistemde kayıtlı değil.', uidMasked: maskUid(uidNorm) };
    }
    if (row.status !== 'approved') {
      return {
        matched: false as const,
        reason: `Kart durumu uygun değil (${row.status === 'pending' ? 'onay bekliyor' : String(row.status)}).`,
        uidMasked: String(row.uid_masked),
      };
    }
    if (!Boolean(row.is_active)) {
      return { matched: false as const, reason: 'Öğrenci hesabı pasif durumda.', uidMasked: String(row.uid_masked) };
    }
    return {
      matched: true as const,
      userId: String(row.user_id),
      fullName: String(row.full_name),
      className: row.class_name ? String(row.class_name) : 'Sınıfsız',
      uidMasked: String(row.uid_masked),
    };
  }

  completeRecyclingScan(input: {
    scanId: string;
    userId: string;
    material: MaterialType;
    confidence: number;
    itemCount?: number;
    weightMethod?: WeightMethod;
    measuredWeightG?: number;
    deviceId?: string;
    verificationNote?: string;
  }) {
    const existing = this.db
      .prepare('SELECT * FROM recycling_events WHERE scan_id = ?')
      .get(input.scanId) as Record<string, unknown> | undefined;
    if (existing) {
      return {
        alreadyProcessed: true,
        event: existing,
        newBalance: this.getLedgerBalance(String(existing.user_id)),
        newlyAwardedBadges: [] as BadgeRecord[],
        completedMissions: [] as Array<{ id: string; title: string; bonus_points: number }>,
      };
    }

    const profile = this.getProfileById(input.userId);
    if (!profile || !profile.is_active) throw new Error('STUDENT_NOT_ACTIVE');

    const cfg = this.getDeviceConfig();
    const itemCount = Math.max(1, Math.floor(input.itemCount || 1));
    const weightMethod: WeightMethod = input.weightMethod || 'estimated_per_item';
    const weightG =
      weightMethod === 'load_cell_measured' && input.measuredWeightG && input.measuredWeightG > 0
        ? input.measuredWeightG
        : calculateEstimatedWeightG(input.material, itemCount, cfg);
    const pointsAwarded = calculatePointsAwarded(input.material, itemCount, cfg);
    const servoGpio = selectServoGpio(input.material);

    const activeFactor = this.listImpactFactors(true).find((f) => f.material === input.material) || null;
    const co2AvoidedG = calculateCo2eAvoidedG(weightG, activeFactor);

    const now = new Date().toISOString();
    const eventId = crypto.randomUUID();
    const verificationNote =
      input.verificationNote || 'PWM komutu gönderildi; fiziksel hareket gözle kontrol edilmeli';

    const newlyAwardedBadges: BadgeRecord[] = [];
    const completedMissions: Array<{ id: string; title: string; bonus_points: number }> = [];

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `INSERT INTO recycling_events (
            id, scan_id, user_id, class_id, material, item_count, weight_g, weight_method,
            points_awarded, estimated_co2e_avoided_g, co2_factor_id, confidence, servo_gpio, device_id, verification_note, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          eventId, input.scanId, input.userId, profile.class_id, input.material, itemCount, weightG, weightMethod,
          pointsAwarded, co2AvoidedG, activeFactor?.id ?? null, input.confidence, servoGpio, input.deviceId || 'default-bin-01', verificationNote, now
        );

      const matLabel = input.material === 'pet' ? 'PET' : input.material === 'glass' ? 'Cam' : 'Metal';
      this.db
        .prepare(
          'INSERT INTO point_transactions (id, user_id, delta, tx_type, reference_id, description, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .run(
          crypto.randomUUID(),
          input.userId,
          pointsAwarded,
          'recycling',
          eventId,
          `${matLabel} atık doğrulandı (${itemCount} adet, ${weightG} g)`,
          'machine',
          now
        );

      // Update active missions & claim bonus once
      const activeMissions = this.listMissions().filter(
        (m) => m.is_active && m.starts_at <= now && m.ends_at >= now
      );
      for (const m of activeMissions) {
        if (m.class_id && m.class_id !== profile.class_id) continue;
        if (m.target_material !== 'any' && m.target_material !== input.material) continue;

        if (m.scope === 'individual') {
          const prog = this.db
            .prepare('SELECT * FROM mission_progress WHERE mission_id = ? AND user_id = ?')
            .get(m.id, input.userId) as Record<string, unknown> | undefined;
          const nextCount = (prog ? Number(prog.current_count) : 0) + itemCount;
          const alreadyClaimed = Boolean(prog?.reward_claimed_at);
          const reached = nextCount >= m.target_count;

          if (!prog) {
            this.db
              .prepare(
                'INSERT INTO mission_progress (id, mission_id, user_id, current_count, completed_at, reward_claimed_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
              )
              .run(crypto.randomUUID(), m.id, input.userId, nextCount, reached ? now : null, reached ? now : null, now);
          } else {
            this.db
              .prepare(
                'UPDATE mission_progress SET current_count = ?, completed_at = COALESCE(completed_at, ?), reward_claimed_at = COALESCE(reward_claimed_at, ?), updated_at = ? WHERE id = ?'
              )
              .run(nextCount, reached ? now : null, reached ? now : null, now, String(prog.id));
          }

          if (reached && !alreadyClaimed && m.bonus_points > 0) {
            this.db
              .prepare(
                'INSERT INTO point_transactions (id, user_id, delta, tx_type, reference_id, description, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
              )
              .run(
                crypto.randomUUID(),
                input.userId,
                m.bonus_points,
                'mission_bonus',
                m.id,
                `Görev tamamlandı: ${m.title}`,
                'system',
                now
              );
            completedMissions.push({ id: m.id, title: m.title, bonus_points: m.bonus_points });
          }
        }
      }

      // Check badge eligibility once per user
      const eventsForUser = this.db
        .prepare('SELECT material, item_count, created_at FROM recycling_events WHERE user_id = ?')
        .all(input.userId) as Array<{ material: MaterialType; item_count: number; created_at: string }>;

      const daySet = new Set<string>();
      let totalItems = 0;
      let petItems = 0;
      let glassItems = 0;
      let metalItems = 0;
      for (const ev of eventsForUser) {
        totalItems += Number(ev.item_count);
        if (ev.material === 'pet') petItems += Number(ev.item_count);
        if (ev.material === 'glass') glassItems += Number(ev.item_count);
        if (ev.material === 'metal') metalItems += Number(ev.item_count);
        daySet.add(getIstanbulDateKey(ev.created_at));
      }

      let classGoalReached = false;
      if (profile.class_id) {
        const clsRow = this.db.prepare('SELECT target_items FROM classes WHERE id = ?').get(profile.class_id) as { target_items: number } | undefined;
        const clsSum = this.db
          .prepare('SELECT COALESCE(SUM(item_count), 0) as c FROM recycling_events WHERE class_id = ?')
          .get(profile.class_id) as { c: number };
        if (clsRow && Number(clsSum.c) >= Number(clsRow.target_items)) {
          classGoalReached = true;
        }
      }

      const earnedRows = this.db.prepare('SELECT badge_id FROM user_badges WHERE user_id = ?').all(input.userId) as Array<{ badge_id: string }>;
      const earnedSet = new Set(earnedRows.map((r) => r.badge_id));
      const allBadges = this.listBadges().filter((b) => b.is_active);
      for (const b of allBadges) {
        if (earnedSet.has(b.id)) continue;
        const eligible = evaluateBadgeEligibility(b.rule_type, b.threshold, {
          totalItems,
          petItems,
          glassItems,
          metalItems,
          distinctDays: daySet.size,
          classGoalReached,
        });
        if (eligible) {
          this.db
            .prepare('INSERT INTO user_badges (id, user_id, badge_id, awarded_at) VALUES (?, ?, ?, ?)')
            .run(crypto.randomUUID(), input.userId, b.id, now);
          newlyAwardedBadges.push(b);
        }
      }

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    const newBalance = this.getLedgerBalance(input.userId);
    const createdEvent = this.db.prepare('SELECT * FROM recycling_events WHERE id = ?').get(eventId) as Record<string, unknown>;
    return {
      alreadyProcessed: false,
      event: createdEvent,
      pointsAwarded,
      newBalance,
      newlyAwardedBadges,
      completedMissions,
    };
  }

  getStudentDashboard(userId: string) {
    const profile = this.getProfileById(userId);
    if (!profile) throw new Error('NOT_FOUND');
    const balance = this.getLedgerBalance(userId);
    const cards = this.getStudentRfidCards(userId);
    const latestCard = cards[0] || null;

    const events = this.db
      .prepare('SELECT * FROM recycling_events WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId) as Array<Record<string, unknown>>;

    let totalItems = 0;
    let totalWeightG = 0;
    let totalCo2G = 0;
    let hasCo2Data = false;
    let hasMeasuredWeight = false;
    const matCounts = { pet: 0, glass: 0, metal: 0 };

    for (const ev of events) {
      const cnt = Number(ev.item_count);
      totalItems += cnt;
      totalWeightG += Number(ev.weight_g);
      if (ev.weight_method === 'load_cell_measured') hasMeasuredWeight = true;
      if (ev.estimated_co2e_avoided_g != null) {
        totalCo2G += Number(ev.estimated_co2e_avoided_g);
        hasCo2Data = true;
      }
      if (ev.material === 'pet') matCounts.pet += cnt;
      if (ev.material === 'glass') matCounts.glass += cnt;
      if (ev.material === 'metal') matCounts.metal += cnt;
    }

    // Last 7 days in Europe/Istanbul
    const weeklySeries: Array<{ date: string; label: string; pet: number; glass: number; metal: number; total: number }> = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400_000);
      const key = getIstanbulDateKey(d.toISOString());
      const label = new Intl.DateTimeFormat('tr-TR', {
        timeZone: 'Europe/Istanbul',
        weekday: 'short',
        day: '2-digit',
      }).format(d);
      weeklySeries.push({ date: key, label, pet: 0, glass: 0, metal: 0, total: 0 });
    }
    const dayMap = new Map(weeklySeries.map((s) => [s.date, s]));
    for (const ev of events) {
      const key = getIstanbulDateKey(String(ev.created_at));
      const slot = dayMap.get(key);
      if (slot) {
        const cnt = Number(ev.item_count);
        slot.total += cnt;
        if (ev.material === 'pet') slot.pet += cnt;
        if (ev.material === 'glass') slot.glass += cnt;
        if (ev.material === 'metal') slot.metal += cnt;
      }
    }

    const badges = this.getStudentBadges(userId);
    const earnedBadges = badges.filter((b) => b.earned);
    const missions = this.getStudentMissions(userId);
    const rewards = this.listRewards().filter((r) => r.is_active).slice(0, 3);
    const rankings = this.getClassRankings('monthly');
    const myClassRank = profile.class_id
      ? rankings.classes.find((c) => c.id === profile.class_id) || null
      : null;

    return {
      profile: {
        id: profile.id,
        full_name: profile.full_name,
        email: profile.email,
        class_id: profile.class_id,
        class_name: profile.class_name,
      },
      rfid: latestCard,
      summary: {
        balance,
        total_items: totalItems,
        total_weight_g: Math.round(totalWeightG * 100) / 100,
        weight_method: hasMeasuredWeight ? 'load_cell_measured' : 'estimated_per_item',
        estimated_co2e_avoided_g: hasCo2Data ? Math.round(totalCo2G * 100) / 100 : null,
        earned_badges_count: earnedBadges.length,
        total_badges_count: badges.length,
        active_missions_count: missions.filter((m) => m.is_active).length,
        completed_missions_count: missions.filter((m) => Boolean(m.completed_at)).length,
      },
      material_breakdown: matCounts,
      weekly_series: weeklySeries,
      recent_events: events.slice(0, 10),
      my_class_rank: myClassRank,
      latest_badge: earnedBadges[0] || null,
      active_missions: missions.slice(0, 3),
      featured_rewards: rewards,
    };
  }

  getStudentHistory(userId: string) {
    const profile = this.getProfileById(userId);
    if (!profile) throw new Error('NOT_FOUND');
    const cards = this.getStudentRfidCards(userId);
    const events = this.db
      .prepare(
        `SELECT e.*, f.source_title as factor_source, f.kg_co2e_per_kg as factor_value
         FROM recycling_events e
         LEFT JOIN impact_factors f ON f.id = e.co2_factor_id
         WHERE e.user_id = ?
         ORDER BY e.created_at DESC`
      )
      .all(userId) as Array<Record<string, unknown>>;

    const transactions = this.db
      .prepare('SELECT * FROM point_transactions WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId) as Array<Record<string, unknown>>;

    let earnedPoints = 0;
    let spentPoints = 0;
    for (const tx of transactions) {
      const d = Number(tx.delta);
      if (d > 0) earnedPoints += d;
      else spentPoints += Math.abs(d);
    }

    const materialStats = {
      pet: { count: 0, weight_g: 0, co2e_g: 0, hasCo2: false },
      glass: { count: 0, weight_g: 0, co2e_g: 0, hasCo2: false },
      metal: { count: 0, weight_g: 0, co2e_g: 0, hasCo2: false },
    };

    for (const ev of events) {
      const mat = ev.material as MaterialType;
      materialStats[mat].count += Number(ev.item_count);
      materialStats[mat].weight_g += Number(ev.weight_g);
      if (ev.estimated_co2e_avoided_g != null) {
        materialStats[mat].co2e_g += Number(ev.estimated_co2e_avoided_g);
        materialStats[mat].hasCo2 = true;
      }
    }

    return {
      profile,
      rfid_cards: cards,
      balance: earnedPoints - spentPoints,
      earned_points: earnedPoints,
      spent_points: spentPoints,
      material_stats: materialStats,
      events,
      transactions,
    };
  }

  getStudentBadges(userId: string) {
    const badges = this.listBadges().filter((b) => b.is_active);
    const earned = this.db
      .prepare('SELECT badge_id, awarded_at FROM user_badges WHERE user_id = ?')
      .all(userId) as Array<{ badge_id: string; awarded_at: string }>;
    const earnedMap = new Map(earned.map((e) => [e.badge_id, e.awarded_at]));
    return badges.map((b) => ({
      ...b,
      earned: earnedMap.has(b.id),
      awarded_at: earnedMap.get(b.id) || null,
    }));
  }

  getStudentMissions(userId: string) {
    const profile = this.getProfileById(userId);
    const now = new Date().toISOString();
    const missions = this.listMissions().filter(
      (m) => m.is_active && m.ends_at >= now && (!m.class_id || m.class_id === profile?.class_id)
    );
    const progRows = this.db
      .prepare('SELECT * FROM mission_progress WHERE user_id = ?')
      .all(userId) as Array<Record<string, unknown>>;
    const progMap = new Map(progRows.map((p) => [String(p.mission_id), p]));

    return missions.map((m) => {
      if (m.scope === 'class') {
        const classId = m.class_id || profile?.class_id;
        let current = 0;
        if (classId) {
          const matFilter = m.target_material === 'any' ? '' : 'AND material = ?';
          const params: string[] = m.target_material === 'any'
            ? [classId, m.starts_at, m.ends_at]
            : [classId, m.starts_at, m.ends_at, m.target_material];
          const row = this.db
            .prepare(`SELECT COALESCE(SUM(item_count), 0) as c FROM recycling_events WHERE class_id = ? AND created_at >= ? AND created_at <= ? ${matFilter}`)
            .get(...params) as { c: number };
          current = Number(row.c) || 0;
        }
        return {
          ...m,
          current_count: current,
          completed_at: current >= m.target_count ? now : null,
        };
      }
      const p = progMap.get(m.id);
      return {
        ...m,
        current_count: p ? Number(p.current_count) : 0,
        completed_at: p?.completed_at ? String(p.completed_at) : null,
      };
    });
  }

  getStudentRewards(userId: string) {
    const balance = this.getLedgerBalance(userId);
    const rewards = this.listRewards().filter((r) => r.is_active);
    const redemptions = this.db
      .prepare(
        `SELECT rr.*, rw.title as reward_title
         FROM reward_redemptions rr
         JOIN rewards rw ON rw.id = rr.reward_id
         WHERE rr.user_id = ?
         ORDER BY rr.created_at DESC`
      )
      .all(userId) as Array<Record<string, unknown>>;
    return { balance, rewards, redemptions };
  }

  redeemReward(userId: string, rewardId: string) {
    const now = new Date().toISOString();
    this.db.exec('BEGIN');
    try {
      const profile = this.db.prepare('SELECT is_active FROM profiles WHERE id = ?').get(userId) as { is_active: number } | undefined;
      if (!profile || !profile.is_active) throw new Error('ACCOUNT_DISABLED');

      const reward = this.db.prepare('SELECT * FROM rewards WHERE id = ? AND is_active = 1').get(rewardId) as Record<string, unknown> | undefined;
      if (!reward) throw new Error('REWARD_NOT_FOUND');

      if (reward.stock !== null && Number(reward.stock) <= 0) {
        throw new Error('OUT_OF_STOCK');
      }

      const cost = Number(reward.points_cost);
      const balance = this.getLedgerBalance(userId);
      if (balance < cost) {
        throw new Error('INSUFFICIENT_POINTS');
      }

      if (reward.stock !== null) {
        this.db.prepare('UPDATE rewards SET stock = stock - 1 WHERE id = ?').run(rewardId);
      }

      const redemptionId = crypto.randomUUID();
      this.db
        .prepare('INSERT INTO reward_redemptions (id, user_id, reward_id, points_spent, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(redemptionId, userId, rewardId, cost, 'pending', now, now);

      this.db
        .prepare('INSERT INTO point_transactions (id, user_id, delta, tx_type, reference_id, description, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(crypto.randomUUID(), userId, -cost, 'reward_redeem', redemptionId, `Ödül talebi: ${String(reward.title)}`, 'student', now);

      this.db.exec('COMMIT');
      return {
        redemption_id: redemptionId,
        points_spent: cost,
        new_balance: balance - cost,
      };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  getClassRankings(period: 'weekly' | 'monthly' | 'yearly', modeOverride?: RankingMode) {
    const cfg = this.getDeviceConfig();
    const mode = modeOverride || cfg.ranking_mode;
    const days = period === 'weekly' ? 7 : period === 'monthly' ? 30 : 365;
    const since = new Date(Date.now() - days * 86400_000).toISOString();

    const classes = this.listClasses(true);
    const events = this.db
      .prepare('SELECT user_id, class_id, item_count, weight_g, points_awarded, estimated_co2e_avoided_g, created_at FROM recycling_events WHERE created_at >= ?')
      .all(since) as Array<Record<string, unknown>>;

    const classAgg = classes.map((c) => {
      const clsEvents = events.filter((e) => e.class_id === c.id);
      const participants = new Set(clsEvents.map((e) => String(e.user_id)));
      return {
        id: c.id,
        name: c.name,
        grade_level: c.grade_level,
        student_capacity: c.student_capacity,
        target_items: c.target_items,
        total_items: clsEvents.reduce((s, e) => s + Number(e.item_count), 0),
        total_points: clsEvents.reduce((s, e) => s + Number(e.points_awarded), 0),
        total_weight_g: clsEvents.reduce((s, e) => s + Number(e.weight_g), 0),
        total_co2e_g: clsEvents.reduce((s, e) => s + (e.estimated_co2e_avoided_g != null ? Number(e.estimated_co2e_avoided_g) : 0), 0),
        participating_students: participants.size,
      };
    });

    const rankedClasses = computeClassRankings(classAgg, mode);

    // Individual leaderboard (anonymized public fields only: display name & class name, NO email/UID)
    const studentRows = this.db
      .prepare(
        `SELECT p.id, p.full_name, c.name as class_name,
                COALESCE(SUM(e.points_awarded), 0) as period_points,
                COALESCE(SUM(e.item_count), 0) as period_items
         FROM profiles p
         LEFT JOIN classes c ON c.id = p.class_id
         LEFT JOIN recycling_events e ON e.user_id = p.id AND e.created_at >= ?
         WHERE p.role = 'student' AND p.is_active = 1
         GROUP BY p.id
         ORDER BY period_points DESC, period_items DESC
         LIMIT 25`
      )
      .all(since) as Array<Record<string, unknown>>;

    // 7-day trend for top 4 classes
    const trendDays: Array<Record<string, string | number>> = [];
    const topClasses = rankedClasses.slice(0, 4);
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400_000);
      const key = getIstanbulDateKey(d.toISOString());
      const label = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit' }).format(d);
      const row: Record<string, string | number> = { date: label };
      for (const tc of topClasses) {
        row[tc.name] = events
          .filter((e) => e.class_id === tc.id && getIstanbulDateKey(String(e.created_at)) === key)
          .reduce((s, e) => s + Number(e.item_count), 0);
      }
      trendDays.push(row);
    }

    return {
      mode,
      period,
      classes: rankedClasses,
      individuals: studentRows.map((s, idx) => ({
        rank: idx + 1,
        display_name: String(s.full_name),
        class_name: s.class_name ? String(s.class_name) : 'Sınıfsız',
        points: Number(s.period_points),
        items: Number(s.period_items),
      })),
      trend_7d: trendDays,
      trend_class_names: topClasses.map((c) => c.name),
    };
  }

  getImpactSummary(userId: string, period: 'week' | 'month' | 'term') {
    const profile = this.getProfileById(userId);
    const days = period === 'week' ? 7 : period === 'month' ? 30 : 120;
    const since = new Date(Date.now() - days * 86400_000).toISOString();

    const factors = this.listImpactFactors(true);
    const cfg = this.getDeviceConfig();
    const classes = this.listClasses(true);

    const allEvents = this.db
      .prepare('SELECT user_id, class_id, material, item_count, weight_g, estimated_co2e_avoided_g FROM recycling_events WHERE created_at >= ?')
      .all(since) as Array<Record<string, unknown>>;

    const aggregate = (rows: Array<Record<string, unknown>>) => {
      const res = {
        pet: { count: 0, weight_g: 0, co2e_g: 0, hasCo2: false },
        glass: { count: 0, weight_g: 0, co2e_g: 0, hasCo2: false },
        metal: { count: 0, weight_g: 0, co2e_g: 0, hasCo2: false },
      };
      for (const r of rows) {
        const m = r.material as MaterialType;
        res[m].count += Number(r.item_count);
        res[m].weight_g += Number(r.weight_g);
        if (r.estimated_co2e_avoided_g != null) {
          res[m].co2e_g += Number(r.estimated_co2e_avoided_g);
          res[m].hasCo2 = true;
        }
      }
      return res;
    };

    const personalTotals = aggregate(allEvents.filter((e) => e.user_id === userId));
    const schoolTotals = aggregate(allEvents);
    const myClass = classes.find((c) => c.id === profile?.class_id) || classes[0] || null;
    const classTotals = myClass ? aggregate(allEvents.filter((e) => e.class_id === myClass.id)) : null;

    return {
      period,
      factors,
      weights_config: {
        pet_weight_g: cfg.pet_weight_g,
        glass_weight_g: cfg.glass_weight_g,
        metal_weight_g: cfg.metal_weight_g,
      },
      personal_totals: personalTotals,
      school_totals: schoolTotals,
      classes: classes.map((c) => ({
        id: c.id,
        name: c.name,
        student_capacity: c.student_capacity,
        totals: aggregate(allEvents.filter((e) => e.class_id === c.id)),
      })),
      my_class: myClass ? { id: myClass.id, name: myClass.name, student_capacity: myClass.student_capacity, totals: classTotals } : null,
    };
  }

  // --- ADMIN METHODS ---

  getAdminOverview() {
    const since24h = new Date(Date.now() - 24 * 3600_000).toISOString();
    const events24h = this.db
      .prepare('SELECT * FROM recycling_events WHERE created_at >= ?')
      .all(since24h) as Array<Record<string, unknown>>;

    const allEvents = this.db
      .prepare(
        `SELECT e.*, p.full_name as student_name, c.name as class_name
         FROM recycling_events e
         LEFT JOIN profiles p ON p.id = e.user_id
         LEFT JOIN classes c ON c.id = e.class_id
         ORDER BY e.created_at DESC
         LIMIT 20`
      )
      .all() as Array<Record<string, unknown>>;

    const pendingRfid = (this.db.prepare("SELECT COUNT(*) as c FROM rfid_cards WHERE status = 'pending'").get() as { c: number }).c;
    const pendingRedemptions = (this.db.prepare("SELECT COUNT(*) as c FROM reward_redemptions WHERE status = 'pending'").get() as { c: number }).c;
    const totalStudents = (this.db.prepare("SELECT COUNT(*) as c FROM profiles WHERE role = 'student' AND is_active = 1").get() as { c: number }).c;

    const matCounts = { pet: 0, glass: 0, metal: 0 };
    const allEvForMat = this.db.prepare('SELECT material, item_count FROM recycling_events').all() as Array<{ material: MaterialType; item_count: number }>;
    for (const r of allEvForMat) {
      matCounts[r.material] += Number(r.item_count);
    }

    return {
      kpis_24h: {
        items: events24h.reduce((s, e) => s + Number(e.item_count), 0),
        weight_kg: Math.round((events24h.reduce((s, e) => s + Number(e.weight_g), 0) / 1000) * 1000) / 1000,
        points: events24h.reduce((s, e) => s + Number(e.points_awarded), 0),
        active_students: new Set(events24h.map((e) => String(e.user_id))).size,
      },
      totals: {
        total_students: totalStudents,
        pending_rfid: pendingRfid,
        pending_redemptions: pendingRedemptions,
        material_distribution: matCounts,
      },
      recent_events: allEvents,
    };
  }

  listAdminStudents() {
    const rows = this.db
      .prepare(
        `SELECT p.id, p.full_name, p.email, p.class_id, p.is_active, p.created_at,
                c.name as class_name,
                COALESCE((SELECT SUM(delta) FROM point_transactions pt WHERE pt.user_id = p.id), 0) as balance,
                COALESCE((SELECT SUM(item_count) FROM recycling_events re WHERE re.user_id = p.id), 0) as total_items
         FROM profiles p
         LEFT JOIN classes c ON c.id = p.class_id
         WHERE p.role = 'student'
         ORDER BY p.created_at DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const cards = this.db
      .prepare('SELECT id, user_id, uid_masked, status, rejection_reason, created_at FROM rfid_cards ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;

    const cardByUser = new Map<string, Record<string, unknown>>();
    for (const c of cards) {
      const uid = String(c.user_id);
      if (!cardByUser.has(uid)) cardByUser.set(uid, c);
    }

    return rows.map((r) => {
      const card = cardByUser.get(String(r.id));
      return {
        id: String(r.id),
        full_name: String(r.full_name),
        email: String(r.email),
        class_id: r.class_id ? String(r.class_id) : null,
        class_name: r.class_name ? String(r.class_name) : null,
        is_active: Boolean(r.is_active),
        balance: Number(r.balance),
        total_items: Number(r.total_items),
        created_at: String(r.created_at),
        rfid_card: card
          ? {
              id: String(card.id),
              uid_masked: String(card.uid_masked),
              status: String(card.status),
              rejection_reason: card.rejection_reason ? String(card.rejection_reason) : null,
            }
          : null,
      };
    });
  }

  listPendingRfid() {
    return this.db
      .prepare(
        `SELECT r.id, r.user_id, r.uid_masked, r.status, r.created_at, p.full_name, p.email, c.name as class_name
         FROM rfid_cards r
         JOIN profiles p ON p.id = r.user_id
         LEFT JOIN classes c ON c.id = p.class_id
         WHERE r.status = 'pending'
         ORDER BY r.created_at ASC`
      )
      .all();
  }

  reviewRfidCard(cardId: string, action: 'approved' | 'rejected' | 'revoked', reason: string | null, actor: string) {
    const card = this.db.prepare('SELECT * FROM rfid_cards WHERE id = ?').get(cardId) as Record<string, unknown> | undefined;
    if (!card) throw new Error('CARD_NOT_FOUND');
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE rfid_cards SET status = ?, rejection_reason = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?')
      .run(action, reason, actor, now, cardId);
    this.addAuditLog(actor, `rfid_${action}`, 'rfid_card', cardId, { user_id: card.user_id, reason });
    return { id: cardId, status: action };
  }

  updateStudentAdmin(
    userId: string,
    patch: { class_id?: string | null; is_active?: boolean; point_adjustment?: number; adjustment_reason?: string },
    actor: string
  ) {
    const existing = this.getProfileById(userId);
    if (!existing) throw new Error('STUDENT_NOT_FOUND');
    const now = new Date().toISOString();

    this.db.exec('BEGIN');
    try {
      if (patch.class_id !== undefined || patch.is_active !== undefined) {
        const nextClass = patch.class_id !== undefined ? patch.class_id : existing.class_id;
        const nextActive = patch.is_active !== undefined ? (patch.is_active ? 1 : 0) : existing.is_active ? 1 : 0;
        this.db.prepare('UPDATE profiles SET class_id = ?, is_active = ? WHERE id = ?').run(nextClass, nextActive, userId);
        this.addAuditLog(actor, 'student_updated', 'profile', userId, { class_id: nextClass, is_active: Boolean(nextActive) });
      }

      if (patch.point_adjustment !== undefined && patch.point_adjustment !== 0) {
        if (!patch.adjustment_reason || patch.adjustment_reason.trim().length < 3) {
          throw new Error('ADJUSTMENT_REASON_REQUIRED');
        }
        this.db
          .prepare('INSERT INTO point_transactions (id, user_id, delta, tx_type, reference_id, description, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(
            crypto.randomUUID(),
            userId,
            Math.round(patch.point_adjustment),
            'admin_adjustment',
            null,
            `Yönetici düzeltmesi: ${patch.adjustment_reason.trim()}`,
            actor,
            now
          );
        this.addAuditLog(actor, 'points_adjusted', 'profile', userId, {
          delta: Math.round(patch.point_adjustment),
          reason: patch.adjustment_reason.trim(),
        });
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return this.getProfileById(userId);
  }

  listMissions(): MissionRecord[] {
    const rows = this.db.prepare('SELECT * FROM missions ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      description: String(r.description),
      mission_type: r.mission_type as MissionRecord['mission_type'],
      scope: r.scope as MissionRecord['scope'],
      target_material: r.target_material as MissionRecord['target_material'],
      target_count: Number(r.target_count),
      bonus_points: Number(r.bonus_points),
      class_id: r.class_id ? String(r.class_id) : null,
      starts_at: String(r.starts_at),
      ends_at: String(r.ends_at),
      is_active: Boolean(r.is_active),
      created_at: String(r.created_at),
    }));
  }

  createMission(input: Omit<MissionRecord, 'id' | 'created_at'>, actor: string): MissionRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        'INSERT INTO missions (id, title, description, mission_type, scope, target_material, target_count, bonus_points, class_id, starts_at, ends_at, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        id, input.title.trim(), input.description.trim(), input.mission_type, input.scope,
        input.target_material, input.target_count, input.bonus_points, input.class_id || null,
        input.starts_at, input.ends_at, input.is_active ? 1 : 0, now
      );
    this.addAuditLog(actor, 'mission_created', 'mission', id, { title: input.title });
    return { ...input, id, created_at: now };
  }

  updateMission(id: string, patch: Partial<MissionRecord>, actor: string): MissionRecord {
    const existing = this.listMissions().find((m) => m.id === id);
    if (!existing) throw new Error('MISSION_NOT_FOUND');
    const next = { ...existing, ...patch };
    this.db
      .prepare(
        'UPDATE missions SET title = ?, description = ?, mission_type = ?, scope = ?, target_material = ?, target_count = ?, bonus_points = ?, class_id = ?, starts_at = ?, ends_at = ?, is_active = ? WHERE id = ?'
      )
      .run(
        next.title, next.description, next.mission_type, next.scope, next.target_material,
        next.target_count, next.bonus_points, next.class_id, next.starts_at, next.ends_at,
        next.is_active ? 1 : 0, id
      );
    this.addAuditLog(actor, 'mission_updated', 'mission', id, patch);
    return next;
  }

  listBadges(): BadgeRecord[] {
    const rows = this.db.prepare('SELECT * FROM badges ORDER BY threshold ASC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      slug: String(r.slug),
      title: String(r.title),
      description: String(r.description),
      icon_key: String(r.icon_key),
      rule_type: r.rule_type as BadgeRecord['rule_type'],
      threshold: Number(r.threshold),
      is_active: Boolean(r.is_active),
      created_at: String(r.created_at),
    }));
  }

  createBadge(input: Omit<BadgeRecord, 'id' | 'created_at'>, actor: string): BadgeRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare('INSERT INTO badges (id, slug, title, description, icon_key, rule_type, threshold, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.slug.trim(), input.title.trim(), input.description.trim(), input.icon_key, input.rule_type, input.threshold, input.is_active ? 1 : 0, now);
    this.addAuditLog(actor, 'badge_created', 'badge', id, { title: input.title });
    return { ...input, id, created_at: now };
  }

  updateBadge(id: string, patch: Partial<BadgeRecord>, actor: string): BadgeRecord {
    const existing = this.listBadges().find((b) => b.id === id);
    if (!existing) throw new Error('BADGE_NOT_FOUND');
    const next = { ...existing, ...patch };
    this.db
      .prepare('UPDATE badges SET title = ?, description = ?, icon_key = ?, rule_type = ?, threshold = ?, is_active = ? WHERE id = ?')
      .run(next.title, next.description, next.icon_key, next.rule_type, next.threshold, next.is_active ? 1 : 0, id);
    this.addAuditLog(actor, 'badge_updated', 'badge', id, patch);
    return next;
  }

  listRewards(): RewardRecord[] {
    const rows = this.db.prepare('SELECT * FROM rewards ORDER BY points_cost ASC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      description: String(r.description),
      icon_key: String(r.icon_key),
      points_cost: Number(r.points_cost),
      stock: r.stock !== null ? Number(r.stock) : null,
      is_active: Boolean(r.is_active),
      created_at: String(r.created_at),
    }));
  }

  createReward(input: Omit<RewardRecord, 'id' | 'created_at'>, actor: string): RewardRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare('INSERT INTO rewards (id, title, description, icon_key, points_cost, stock, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.title.trim(), input.description.trim(), input.icon_key, input.points_cost, input.stock ?? null, input.is_active ? 1 : 0, now);
    this.addAuditLog(actor, 'reward_created', 'reward', id, { title: input.title });
    return { ...input, id, created_at: now };
  }

  updateReward(id: string, patch: Partial<RewardRecord>, actor: string): RewardRecord {
    const existing = this.listRewards().find((r) => r.id === id);
    if (!existing) throw new Error('REWARD_NOT_FOUND');
    const next = { ...existing, ...patch };
    this.db
      .prepare('UPDATE rewards SET title = ?, description = ?, icon_key = ?, points_cost = ?, stock = ?, is_active = ? WHERE id = ?')
      .run(next.title, next.description, next.icon_key, next.points_cost, next.stock ?? null, next.is_active ? 1 : 0, id);
    this.addAuditLog(actor, 'reward_updated', 'reward', id, patch);
    return next;
  }

  listRedemptions(): RewardRedemptionRecord[] {
    const rows = this.db
      .prepare(
        `SELECT rr.*, rw.title as reward_title, p.full_name as student_name, c.name as class_name
         FROM reward_redemptions rr
         JOIN rewards rw ON rw.id = rr.reward_id
         JOIN profiles p ON p.id = rr.user_id
         LEFT JOIN classes c ON c.id = p.class_id
         ORDER BY rr.created_at DESC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      user_id: String(r.user_id),
      reward_id: String(r.reward_id),
      reward_title: String(r.reward_title),
      student_name: String(r.student_name),
      class_name: r.class_name ? String(r.class_name) : 'Sınıfsız',
      points_spent: Number(r.points_spent),
      status: r.status as RewardRedemptionRecord['status'],
      admin_note: r.admin_note ? String(r.admin_note) : null,
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }));
  }

  updateRedemptionStatus(
    id: string,
    status: 'approved' | 'rejected' | 'delivered',
    note: string | null,
    actor: string
  ) {
    const existing = this.db.prepare('SELECT * FROM reward_redemptions WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) throw new Error('REDEMPTION_NOT_FOUND');
    const prevStatus = String(existing.status);
    if (prevStatus === 'rejected') throw new Error('ALREADY_REJECTED');

    const now = new Date().toISOString();
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare('UPDATE reward_redemptions SET status = ?, admin_note = ?, updated_at = ? WHERE id = ?')
        .run(status, note, now, id);

      if (status === 'rejected') {
        // Refund points & restore stock once
        this.db
          .prepare('INSERT INTO point_transactions (id, user_id, delta, tx_type, reference_id, description, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(
            crypto.randomUUID(),
            String(existing.user_id),
            Number(existing.points_spent),
            'reward_refund',
            id,
            `Reddedilen ödül iadesi${note ? ': ' + note : ''}`,
            actor,
            now
          );
        this.db
          .prepare('UPDATE rewards SET stock = stock + 1 WHERE id = ? AND stock IS NOT NULL')
          .run(String(existing.reward_id));
      }

      this.addAuditLog(actor, `redemption_${status}`, 'reward_redemption', id, { note });
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return { id, status };
  }

  listEvents(filters?: { from?: string; to?: string; material?: string; classId?: string }): RecyclingEventRecord[] {
    const where: string[] = [];
    const params: string[] = [];
    if (filters?.from) {
      where.push('e.created_at >= ?');
      params.push(filters.from);
    }
    if (filters?.to) {
      where.push('e.created_at <= ?');
      params.push(filters.to);
    }
    if (filters?.material && ['pet', 'glass', 'metal'].includes(filters.material)) {
      where.push('e.material = ?');
      params.push(filters.material);
    }
    if (filters?.classId) {
      where.push('e.class_id = ?');
      params.push(filters.classId);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = this.db
      .prepare(
        `SELECT e.*, p.full_name as student_name, c.name as class_name
         FROM recycling_events e
         LEFT JOIN profiles p ON p.id = e.user_id
         LEFT JOIN classes c ON c.id = e.class_id
         ${whereSql}
         ORDER BY e.created_at DESC
         LIMIT 500`
      )
      .all(...params) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      scan_id: String(r.scan_id),
      user_id: String(r.user_id),
      class_id: r.class_id ? String(r.class_id) : null,
      material: r.material as MaterialType,
      item_count: Number(r.item_count),
      weight_g: Number(r.weight_g),
      weight_method: r.weight_method as WeightMethod,
      points_awarded: Number(r.points_awarded),
      estimated_co2e_avoided_g: r.estimated_co2e_avoided_g != null ? Number(r.estimated_co2e_avoided_g) : null,
      co2_factor_id: r.co2_factor_id ? String(r.co2_factor_id) : null,
      confidence: Number(r.confidence),
      servo_gpio: Number(r.servo_gpio) as 13 | 32 | 33,
      device_id: String(r.device_id),
      verification_note: String(r.verification_note),
      created_at: String(r.created_at),
      student_name: r.student_name ? String(r.student_name) : 'Bilinmiyor',
      class_name: r.class_name ? String(r.class_name) : 'Sınıfsız',
    }));
  }

  addAuditLog(actor: string, action: string, entityType: string, entityId: string | null, details: Record<string, unknown>) {
    this.db
      .prepare('INSERT INTO audit_logs (id, actor, action, entity_type, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(crypto.randomUUID(), actor, action, entityType, entityId, JSON.stringify(details), new Date().toISOString());
  }

  listAuditLogs(): AuditLogRecord[] {
    const rows = this.db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 200').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      actor: String(r.actor),
      action: String(r.action),
      entity_type: String(r.entity_type),
      entity_id: r.entity_id ? String(r.entity_id) : null,
      details: JSON.parse(String(r.details || '{}')),
      created_at: String(r.created_at),
    }));
  }

  resetDatabase(
    actor: string,
    options?: { deleteCatalogAndClasses?: boolean }
  ): {
    deletedAuthUsers: number;
    deletedProfiles: number;
    deletedCards: number;
    deletedEvents: number;
    deletedCatalogAndClasses: boolean;
  } {
    const deleteCatalogAndClasses = Boolean(options?.deleteCatalogAndClasses);
    let deletedProfiles = 0;
    let deletedCards = 0;
    let deletedEvents = 0;

    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM reward_redemptions').run();
      this.db.prepare('DELETE FROM point_transactions').run();
      this.db.prepare('DELETE FROM user_badges').run();
      this.db.prepare('DELETE FROM mission_progress').run();
      deletedEvents = Number(this.db.prepare('DELETE FROM recycling_events').run().changes || 0);
      deletedCards = Number(this.db.prepare('DELETE FROM rfid_cards').run().changes || 0);
      deletedProfiles = Number(this.db.prepare('DELETE FROM profiles').run().changes || 0);
      this.db.prepare('DELETE FROM audit_logs').run();

      if (deleteCatalogAndClasses) {
        this.db.prepare('DELETE FROM rewards').run();
        this.db.prepare('DELETE FROM missions').run();
        this.db.prepare('DELETE FROM badges').run();
        this.db.prepare('DELETE FROM impact_factors').run();
        this.db.prepare('DELETE FROM classes').run();
      }

      this.addAuditLog(actor, 'database_reset', 'database', null, {
        deletedProfiles,
        deletedCards,
        deletedEvents,
        deleteCatalogAndClasses,
      });
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return {
      deletedAuthUsers: deletedProfiles,
      deletedProfiles,
      deletedCards,
      deletedEvents,
      deletedCatalogAndClasses: deleteCatalogAndClasses,
    };
  }
}
