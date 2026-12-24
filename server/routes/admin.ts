import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, type AuthedRequest } from '../middleware/auth';
import { clearAuthAttemptLogs, runAuthSystemDiagnostics } from '../services/authDiagnostics';
import { getStore } from '../services/db';
import { classifyWasteImage } from '../services/geminiService';
import { shouldAuthorizeClassification, selectServoGpio } from '../services/recyclingLogic';
import {
  deleteCustomClipAudio,
  deleteGeminiClipCache,
  getOrConvertClipPcm,
  getOrGenerateGeminiClip,
  getVoiceStudioState,
  isValidVoiceClipId,
  resetVoiceTextsToDefault,
  resolveClipAudioForPlayback,
  saveCustomClipAudio,
  updateVoiceConfig,
  type VoiceClipId,
  type VoiceClipSource,
} from '../services/voiceService';

export const adminRouter = Router();

adminRouter.use(requireAdmin);

adminRouter.get('/diagnostics/auth', async (_req, res) => {
  try {
    const report = await runAuthSystemDiagnostics();
    res.json(report);
  } catch (err) {
    res.status(500).json({
      error: 'DIAGNOSTICS_ERROR',
      message: err instanceof Error ? err.message : 'Kimlik doğrulama tanılaması çalıştırılamadı.',
    });
  }
});

adminRouter.post('/database/reset', async (req: AuthedRequest, res) => {
  const schema = z.object({
    confirmText: z.string().trim(),
    deleteCatalogAndClasses: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || parsed.data.confirmText !== 'SIFIRLA') {
    res.status(400).json({
      error: 'CONFIRMATION_REQUIRED',
      message: 'Veritabanını sıfırlamak için onay alanına SIFIRLA yazmalısınız.',
    });
    return;
  }

  try {
    const summary = await getStore().resetDatabase(req.adminEmail!, {
      deleteCatalogAndClasses: Boolean(parsed.data.deleteCatalogAndClasses),
    });
    clearAuthAttemptLogs();
    res.json({
      ok: true,
      summary,
      message: 'Veritabanındaki seçili kayıtlar kalıcı olarak silindi.',
    });
  } catch (err) {
    res.status(500).json({
      error: 'RESET_FAILED',
      message: err instanceof Error ? err.message : 'Veritabanı sıfırlanamadı.',
    });
  }
});

adminRouter.get('/overview', async (_req, res) => {
  try {
    const data = await getStore().getAdminOverview();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: 'OVERVIEW_ERROR', message: err instanceof Error ? err.message : 'Özet yüklenemedi.' });
  }
});

adminRouter.get('/students', async (_req, res) => {
  try {
    const students = await getStore().listAdminStudents();
    res.json({ students });
  } catch (err) {
    res.status(500).json({ error: 'STUDENTS_ERROR', message: err instanceof Error ? err.message : 'Öğrenciler yüklenemedi.' });
  }
});

adminRouter.patch('/students/:id', async (req: AuthedRequest, res) => {
  const schema = z.object({
    class_id: z.string().nullable().optional(),
    is_active: z.boolean().optional(),
    point_adjustment: z.number().int().min(-10000).max(10000).optional(),
    adjustment_reason: z.string().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçersiz öğrenci güncelleme isteği.' });
    return;
  }
  try {
    const updated = await getStore().updateStudentAdmin(req.params.id, parsed.data, req.adminEmail!);
    res.json({ student: updated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Güncelleme hatası.';
    if (msg === 'ADJUSTMENT_REASON_REQUIRED') {
      res.status(400).json({ error: msg, message: 'Manuel puan düzeltmesi için gerekçe zorunludur.' });
      return;
    }
    res.status(400).json({ error: 'UPDATE_FAILED', message: msg });
  }
});

adminRouter.get('/rfid/pending', async (_req, res) => {
  try {
    const pending = await getStore().listPendingRfid();
    res.json({ pending });
  } catch (err) {
    res.status(500).json({ error: 'RFID_ERROR', message: err instanceof Error ? err.message : 'Bekleyen kartlar yüklenemedi.' });
  }
});

adminRouter.post('/rfid/:id/approve', async (req: AuthedRequest, res) => {
  try {
    const result = await getStore().reviewRfidCard(req.params.id, 'approved', null, req.adminEmail!);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: 'APPROVE_FAILED', message: err instanceof Error ? err.message : 'Onay başarısız.' });
  }
});

adminRouter.post('/rfid/:id/reject', async (req: AuthedRequest, res) => {
  const parsed = z.object({ reason: z.string().trim().min(2).max(200) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Reddetme gerekçesi girin.' });
    return;
  }
  try {
    const result = await getStore().reviewRfidCard(req.params.id, 'rejected', parsed.data.reason, req.adminEmail!);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: 'REJECT_FAILED', message: err instanceof Error ? err.message : 'Reddetme başarısız.' });
  }
});

adminRouter.post('/rfid/:id/revoke', async (req: AuthedRequest, res) => {
  const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'Yönetici tarafından iptal edildi';
  try {
    const result = await getStore().reviewRfidCard(req.params.id, 'revoked', reason, req.adminEmail!);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: 'REVOKE_FAILED', message: err instanceof Error ? err.message : 'İptal başarısız.' });
  }
});

// Classes
adminRouter.get('/classes', async (_req, res) => {
  try {
    const classes = await getStore().listClasses(false);
    res.json({ classes });
  } catch (err) {
    res.status(500).json({ error: 'CLASSES_ERROR', message: err instanceof Error ? err.message : 'Sınıflar yüklenemedi.' });
  }
});

adminRouter.post('/classes', async (req: AuthedRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(1).max(30),
    grade_level: z.string().trim().min(1).max(40),
    student_capacity: z.number().int().min(1).max(200),
    target_items: z.number().int().min(1).max(100000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçersiz sınıf bilgileri.' });
    return;
  }
  try {
    const created = await getStore().createClass(parsed.data, req.adminEmail!);
    res.status(201).json({ class: created });
  } catch (err) {
    res.status(400).json({ error: 'CREATE_CLASS_FAILED', message: err instanceof Error ? err.message : 'Sınıf oluşturulamadı.' });
  }
});

adminRouter.patch('/classes/:id', async (req: AuthedRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(1).max(30).optional(),
    grade_level: z.string().trim().min(1).max(40).optional(),
    student_capacity: z.number().int().min(1).max(200).optional(),
    target_items: z.number().int().min(1).max(100000).optional(),
    is_active: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçersiz sınıf güncellemesi.' });
    return;
  }
  try {
    const updated = await getStore().updateClass(req.params.id, parsed.data, req.adminEmail!);
    res.json({ class: updated });
  } catch (err) {
    res.status(400).json({ error: 'UPDATE_CLASS_FAILED', message: err instanceof Error ? err.message : 'Güncellenemedi.' });
  }
});

// Missions
adminRouter.get('/missions', async (_req, res) => {
  try {
    res.json({ missions: await getStore().listMissions() });
  } catch (err) {
    res.status(500).json({ error: 'MISSIONS_ERROR', message: err instanceof Error ? err.message : 'Görevler yüklenemedi.' });
  }
});

adminRouter.post('/missions', async (req: AuthedRequest, res) => {
  const schema = z.object({
    title: z.string().trim().min(3).max(120),
    description: z.string().trim().min(3).max(300),
    mission_type: z.enum(['weekly', 'monthly', 'special']),
    scope: z.enum(['individual', 'class']),
    target_material: z.enum(['any', 'pet', 'glass', 'metal']),
    target_count: z.number().int().min(1).max(10000),
    bonus_points: z.number().int().min(0).max(5000),
    class_id: z.string().nullable().default(null),
    starts_at: z.string(),
    ends_at: z.string(),
    is_active: z.boolean().default(true),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçersiz görev bilgileri.' });
    return;
  }
  try {
    const mission = await getStore().createMission(parsed.data, req.adminEmail!);
    res.status(201).json({ mission });
  } catch (err) {
    res.status(400).json({ error: 'CREATE_MISSION_FAILED', message: err instanceof Error ? err.message : 'Görev eklenemedi.' });
  }
});

adminRouter.patch('/missions/:id', async (req: AuthedRequest, res) => {
  const schema = z.object({
    title: z.string().trim().min(3).max(120).optional(),
    description: z.string().trim().min(3).max(300).optional(),
    target_count: z.number().int().min(1).max(10000).optional(),
    bonus_points: z.number().int().min(0).max(5000).optional(),
    ends_at: z.string().optional(),
    is_active: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçersiz görev güncellemesi.' });
    return;
  }
  try {
    const mission = await getStore().updateMission(req.params.id, parsed.data, req.adminEmail!);
    res.json({ mission });
  } catch (err) {
    res.status(400).json({ error: 'UPDATE_MISSION_FAILED', message: err instanceof Error ? err.message : 'Güncellenemedi.' });
  }
});

// Badges
adminRouter.get('/badges', async (_req, res) => {
  try {
    res.json({ badges: await getStore().listBadges() });
  } catch (err) {
    res.status(500).json({ error: 'BADGES_ERROR', message: err instanceof Error ? err.message : 'Rozetler yüklenemedi.' });
  }
});

adminRouter.post('/badges', async (req: AuthedRequest, res) => {
  const schema = z.object({
    slug: z.string().trim().min(2).max(60),
    title: z.string().trim().min(2).max(80),
    description: z.string().trim().min(3).max(240),
    icon_key: z.string().trim().min(1).max(40).default('award'),
    rule_type: z.enum(['total_items', 'pet_items', 'glass_items', 'metal_items', 'distinct_days', 'class_goal']),
    threshold: z.number().int().min(1).max(10000),
    is_active: z.boolean().default(true),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçersiz rozet verisi.' });
    return;
  }
  try {
    const badge = await getStore().createBadge(parsed.data, req.adminEmail!);
    res.status(201).json({ badge });
  } catch (err) {
    res.status(400).json({ error: 'CREATE_BADGE_FAILED', message: err instanceof Error ? err.message : 'Rozet eklenemedi.' });
  }
});

adminRouter.patch('/badges/:id', async (req: AuthedRequest, res) => {
  const schema = z.object({
    title: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().min(3).max(240).optional(),
    threshold: z.number().int().min(1).max(10000).optional(),
    is_active: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçersiz rozet güncellemesi.' });
    return;
  }
  try {
    const badge = await getStore().updateBadge(req.params.id, parsed.data, req.adminEmail!);
    res.json({ badge });
  } catch (err) {
    res.status(400).json({ error: 'UPDATE_BADGE_FAILED', message: err instanceof Error ? err.message : 'Güncellenemedi.' });
  }
});

// Rewards & Redemptions
adminRouter.get('/rewards', async (_req, res) => {
  try {
    const [rewards, redemptions] = await Promise.all([getStore().listRewards(), getStore().listRedemptions()]);
    res.json({ rewards, redemptions });
  } catch (err) {
    res.status(500).json({ error: 'REWARDS_ERROR', message: err instanceof Error ? err.message : 'Ödüller yüklenemedi.' });
  }
});

adminRouter.post('/rewards', async (req: AuthedRequest, res) => {
  const schema = z.object({
    title: z.string().trim().min(2).max(100),
    description: z.string().trim().min(3).max(300),
    icon_key: z.string().trim().min(1).max(40).default('gift'),
    points_cost: z.number().int().min(1).max(100000),
    stock: z.number().int().min(0).nullable().default(null),
    is_active: z.boolean().default(true),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçersiz ödül verisi.' });
    return;
  }
  try {
    const reward = await getStore().createReward(parsed.data, req.adminEmail!);
    res.status(201).json({ reward });
  } catch (err) {
    res.status(400).json({ error: 'CREATE_REWARD_FAILED', message: err instanceof Error ? err.message : 'Ödül eklenemedi.' });
  }
});

adminRouter.patch('/rewards/:id', async (req: AuthedRequest, res) => {
  const schema = z.object({
    title: z.string().trim().min(2).max(100).optional(),
    description: z.string().trim().min(3).max(300).optional(),
    points_cost: z.number().int().min(1).max(100000).optional(),
    stock: z.number().int().min(0).nullable().optional(),
    is_active: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçersiz ödül güncellemesi.' });
    return;
  }
  try {
    const reward = await getStore().updateReward(req.params.id, parsed.data, req.adminEmail!);
    res.json({ reward });
  } catch (err) {
    res.status(400).json({ error: 'UPDATE_REWARD_FAILED', message: err instanceof Error ? err.message : 'Güncellenemedi.' });
  }
});

adminRouter.patch('/redemptions/:id', async (req: AuthedRequest, res) => {
  const schema = z.object({
    status: z.enum(['approved', 'rejected', 'delivered']),
    admin_note: z.string().max(240).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçersiz talep durumu.' });
    return;
  }
  try {
    const result = await getStore().updateRedemptionStatus(
      req.params.id,
      parsed.data.status,
      parsed.data.admin_note ?? null,
      req.adminEmail!
    );
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: 'REDEMPTION_UPDATE_FAILED', message: err instanceof Error ? err.message : 'Talep güncellenemedi.' });
  }
});

// Impact Factors
adminRouter.get('/impact-factors', async (_req, res) => {
  try {
    res.json({ factors: await getStore().listImpactFactors(false) });
  } catch (err) {
    res.status(500).json({ error: 'FACTORS_ERROR', message: err instanceof Error ? err.message : 'Faktörler yüklenemedi.' });
  }
});

adminRouter.post('/impact-factors', async (req: AuthedRequest, res) => {
  const schema = z.object({
    material: z.enum(['pet', 'glass', 'metal']),
    kg_co2e_per_kg: z.number().min(0).max(100),
    virgin_kg_co2e_per_kg: z.number().min(0).max(100).nullable().default(null),
    recycled_process_kg_co2e_per_kg: z.number().min(0).max(100).nullable().default(null),
    source_title: z.string().trim().min(3, 'Kaynak başlığı zorunludur.').max(200),
    source_url: z.string().trim().url('Geçerli bir kaynak URL adresi girin.'),
    year: z.number().int().min(2000).max(2100),
    region: z.string().trim().min(2).max(100),
    methodology: z.string().trim().min(5, 'Metodoloji açıklaması zorunludur.').max(500),
    notes: z.string().max(500).default(''),
    is_approved: z.boolean().default(false),
    is_active: z.boolean().default(false),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message || 'Geçersiz katsayı verisi.' });
    return;
  }
  if (parsed.data.is_active && !parsed.data.is_approved) {
    res.status(400).json({ error: 'APPROVAL_REQUIRED', message: 'Onaylanmayan katsayı etkinleştirilemez.' });
    return;
  }
  try {
    const factor = await getStore().createImpactFactor(parsed.data, req.adminEmail!);
    res.status(201).json({ factor });
  } catch (err) {
    res.status(400).json({ error: 'CREATE_FACTOR_FAILED', message: err instanceof Error ? err.message : 'Katsayı eklenemedi.' });
  }
});

adminRouter.patch('/impact-factors/:id', async (req: AuthedRequest, res) => {
  const schema = z.object({
    kg_co2e_per_kg: z.number().min(0).max(100).optional(),
    source_title: z.string().trim().min(3).max(200).optional(),
    source_url: z.string().trim().url().optional(),
    year: z.number().int().min(2000).max(2100).optional(),
    region: z.string().trim().min(2).max(100).optional(),
    methodology: z.string().trim().min(5).max(500).optional(),
    notes: z.string().max(500).optional(),
    is_approved: z.boolean().optional(),
    is_active: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçersiz katsayı güncellemesi.' });
    return;
  }
  try {
    const factor = await getStore().updateImpactFactor(req.params.id, parsed.data, req.adminEmail!);
    res.json({ factor });
  } catch (err) {
    res.status(400).json({ error: 'UPDATE_FACTOR_FAILED', message: err instanceof Error ? err.message : 'Güncellenemedi.' });
  }
});

// Device & System Config
adminRouter.get('/device-config', async (_req, res) => {
  try {
    res.json({ config: await getStore().getDeviceConfig() });
  } catch (err) {
    res.status(500).json({ error: 'CONFIG_ERROR', message: err instanceof Error ? err.message : 'Ayarlar yüklenemedi.' });
  }
});

adminRouter.patch('/device-config', async (req: AuthedRequest, res) => {
  const schema = z.object({
    bin_name: z.string().trim().min(2).max(100).optional(),
    wemos_ip: z.string().trim().max(120).optional(),
    camera_ip: z.string().trim().max(120).optional(),
    camera_mode: z.enum(['jpeg_endpoint', 'mjpeg_stream', 'browser_preview']).optional(),
    camera_status_path: z.string().trim().max(120).optional(),
    camera_capture_path: z.string().trim().max(120).optional(),
    camera_stream_path: z.string().trim().max(120).optional(),
    poll_interval_ms: z.number().int().min(800).max(5000).optional(),
    camera_delay_ms: z.number().int().min(500).max(10000).optional(),
    confidence_threshold: z.number().int().min(50).max(99).optional(),
    pet_weight_g: z.number().min(1).max(5000).optional(),
    glass_weight_g: z.number().min(1).max(5000).optional(),
    metal_weight_g: z.number().min(1).max(5000).optional(),
    pet_points: z.number().int().min(0).max(1000).optional(),
    glass_points: z.number().int().min(0).max(1000).optional(),
    metal_points: z.number().int().min(0).max(1000).optional(),
    servo_closed_angle: z.number().int().min(0).max(180).optional(),
    servo_open_angle: z.number().int().min(0).max(180).optional(),
    servo_open_ms: z.number().int().min(1000).max(15000).optional(),
    ranking_mode: z.enum(['total_points', 'avg_per_student']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçersiz cihaz ayarı değeri.' });
    return;
  }
  try {
    const config = await getStore().updateDeviceConfig(parsed.data, req.adminEmail!);
    res.json({ config });
  } catch (err) {
    res.status(400).json({ error: 'CONFIG_UPDATE_FAILED', message: err instanceof Error ? err.message : 'Ayarlar kaydedilemedi.' });
  }
});

// Events, Audit Logs & Export
adminRouter.get('/events', async (req, res) => {
  try {
    const events = await getStore().listEvents({
      from: typeof req.query.from === 'string' ? req.query.from : undefined,
      to: typeof req.query.to === 'string' ? req.query.to : undefined,
      material: typeof req.query.material === 'string' ? req.query.material : undefined,
      classId: typeof req.query.classId === 'string' ? req.query.classId : undefined,
    });
    res.json({ events });
  } catch (err) {
    res.status(500).json({ error: 'EVENTS_ERROR', message: err instanceof Error ? err.message : 'İşlemler yüklenemedi.' });
  }
});

adminRouter.get('/audit-logs', async (_req, res) => {
  try {
    res.json({ logs: await getStore().listAuditLogs() });
  } catch (err) {
    res.status(500).json({ error: 'AUDIT_ERROR', message: err instanceof Error ? err.message : 'Denetim kayıtları yüklenemedi.' });
  }
});

adminRouter.get('/export', async (req, res) => {
  const format = req.query.format === 'json' ? 'json' : 'csv';
  try {
    const events = await getStore().listEvents({
      from: typeof req.query.from === 'string' ? req.query.from : undefined,
      to: typeof req.query.to === 'string' ? req.query.to : undefined,
      material: typeof req.query.material === 'string' ? req.query.material : undefined,
      classId: typeof req.query.classId === 'string' ? req.query.classId : undefined,
    });

    if (format === 'json') {
      res.setHeader('Content-Disposition', 'attachment; filename="yesil-puan-rapor.json"');
      res.json({ exported_at: new Date().toISOString(), count: events.length, events });
      return;
    }

    const header = [
      'Tarih (Europe/Istanbul)',
      'Tarama ID',
      'Öğrenci',
      'Sınıf',
      'Malzeme',
      'Adet',
      'Ağırlık (g)',
      'Ağırlık Yöntemi',
      'Puan',
      'Tahmini CO2e Önlenen (g)',
      'Güven (%)',
      'Servo GPIO',
    ];
    const escapeCsv = (v: unknown) => {
      const str = String(v ?? '');
      const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const rows = events.map((ev) => {
      const trDate = new Intl.DateTimeFormat('tr-TR', {
        timeZone: 'Europe/Istanbul',
        dateStyle: 'short',
        timeStyle: 'medium',
      }).format(new Date(ev.created_at));
      return [
        trDate,
        ev.scan_id,
        ev.student_name || '',
        ev.class_name || '',
        ev.material.toUpperCase(),
        ev.item_count,
        ev.weight_g,
        ev.weight_method === 'load_cell_measured' ? 'Ölçülmüş' : 'Tahmini (parça başı)',
        ev.points_awarded,
        ev.estimated_co2e_avoided_g ?? 'Tanımsız',
        ev.confidence,
        `GPIO${ev.servo_gpio}`,
      ]
        .map(escapeCsv)
        .join(';');
    });

    const csvWithBom = '\uFEFF' + [header.map(escapeCsv).join(';'), ...rows].join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="yesil-puan-rapor.csv"');
    res.send(csvWithBom);
  } catch (err) {
    res.status(500).json({ error: 'EXPORT_ERROR', message: err instanceof Error ? err.message : 'Dışa aktarma başarısız.' });
  }
});

// Scan Pipeline Endpoints (Resolve RFID -> Classify Image -> Complete Idempotently)
adminRouter.post('/scans/resolve', async (req, res) => {
  const parsed = z
    .object({
      scanId: z.string().trim().min(3).max(80),
      uid: z.string().trim().min(4).max(64),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'scanId ve RFID UID zorunludur.' });
    return;
  }

  try {
    const resolved = await getStore().resolveApprovedRfid(parsed.data.uid);
    if (!resolved.matched) {
      res.status(404).json({
        matched: false,
        scanId: parsed.data.scanId,
        uidMasked: resolved.uidMasked || '••••',
        reason: resolved.reason,
      });
      return;
    }
    res.json({
      matched: true,
      scanId: parsed.data.scanId,
      userId: resolved.userId,
      fullName: resolved.fullName,
      className: resolved.className,
      uidMasked: resolved.uidMasked,
    });
  } catch (err) {
    res.status(500).json({ error: 'RESOLVE_ERROR', message: err instanceof Error ? err.message : 'Kart eşleştirilemedi.' });
  }
});

adminRouter.post('/scans/classify', async (req, res) => {
  const schema = z.object({
    scanId: z.string().trim().min(3).max(80),
    imageBase64: z.string().min(32).max(4_500_000),
    mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).default('image/jpeg'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçerli görüntü verisi (max ~3MB) gönderin.' });
    return;
  }

  const cleanBase64 = parsed.data.imageBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
  const result = await classifyWasteImage(cleanBase64, parsed.data.mimeType);
  if (!result.ok) {
    res.status(result.statusCode).json({
      ok: false,
      error: result.errorCode,
      message: result.message,
    });
    return;
  }

  const cfg = await getStore().getDeviceConfig();
  const decision = shouldAuthorizeClassification(
    { material: result.material, confidence: result.confidence, reason: result.reason },
    cfg.confidence_threshold
  );

  res.json({
    ok: true,
    scanId: parsed.data.scanId,
    material: result.material,
    confidence: result.confidence,
    reason: result.reason,
    model: result.model,
    threshold: cfg.confidence_threshold,
    authorized: decision.authorized,
    servoGpio: decision.servoGpio ?? null,
    rejectionReason: decision.rejectionReason ?? null,
  });
});

adminRouter.post('/scans/complete', async (req, res) => {
  const schema = z.object({
    scanId: z.string().trim().min(3).max(80),
    userId: z.string().min(1),
    material: z.enum(['pet', 'glass', 'metal']),
    confidence: z.number().min(0).max(100),
    servoAuthorized: z.boolean().optional(),
    servoGpio: z.number().int().optional(),
    irBlocked: z.boolean().optional(),
    itemCount: z.number().int().min(1).max(20).optional(),
    weightMethod: z.enum(['estimated_per_item', 'load_cell_measured']).optional(),
    measuredWeightG: z.number().positive().max(20000).optional(),
    verificationNote: z.string().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Tamamlama verileri geçersiz.' });
    return;
  }

  if (parsed.data.irBlocked === true) {
    res.status(423).json({ error: 'IR_BLOCKED', message: 'IR sensörü engel algıladığı için puan yazılamaz.' });
    return;
  }
  if (parsed.data.servoAuthorized === false) {
    res.status(400).json({ error: 'SERVO_NOT_AUTHORIZED', message: 'Servo PWM bağlantısı/komutu başarısız olduğu için puan yazılamaz.' });
    return;
  }
  const expectedGpio = selectServoGpio(parsed.data.material);
  if (parsed.data.servoGpio !== undefined && parsed.data.servoGpio !== expectedGpio) {
    res.status(400).json({ error: 'SERVO_GPIO_MISMATCH', message: `Beklenen GPIO (${expectedGpio}) ile eşleşmeyen komut reddedildi.` });
    return;
  }

  const cfg = await getStore().getDeviceConfig();
  if (parsed.data.confidence < cfg.confidence_threshold) {
    res.status(400).json({ error: 'BELOW_THRESHOLD', message: 'Güven skoru eşik değerin altında olduğu için puan yazılamaz.' });
    return;
  }

  try {
    const result = await getStore().completeRecyclingScan(parsed.data);
    res.status(result.alreadyProcessed ? 200 : 201).json(result);
  } catch (err) {
    res.status(400).json({ error: 'COMPLETE_FAILED', message: err instanceof Error ? err.message : 'İşlem kaydedilemedi.' });
  }
});

// Voice Studio (16 kHz mono 16-bit WAV uploads + Gemini TTS converted + Supabase Storage)
adminRouter.get('/voice/state', async (_req, res) => {
  try {
    res.json(await getVoiceStudioState());
  } catch (err) {
    res.status(500).json({
      error: 'VOICE_STATE_ERROR',
      message: err instanceof Error ? err.message : 'Ses stüdyosu durumu okunamadı.',
    });
  }
});

adminRouter.patch('/voice/config', async (req, res) => {
  const schema = z.object({
    mode: z.enum(['wemos_stream', 'gemini_cached', 'custom_recorded', 'wemos_local', 'muted']).optional(),
    voice: z.enum(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']).optional(),
    style: z.string().trim().min(2).max(200).optional(),
    volume: z.number().min(0).max(100).optional(),
    texts: z.record(z.string(), z.string().trim().min(2).max(240)).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçersiz ses yapılandırması.' });
    return;
  }
  const cleanTexts: Partial<Record<VoiceClipId, string>> | undefined = parsed.data.texts
    ? Object.fromEntries(
        Object.entries(parsed.data.texts).filter(([k]) => isValidVoiceClipId(k))
      )
    : undefined;

  try {
    const state = await updateVoiceConfig({
      mode: parsed.data.mode,
      voice: parsed.data.voice,
      style: parsed.data.style,
      volume: parsed.data.volume,
      texts: cleanTexts,
    });
    res.json(state);
  } catch (err) {
    res.status(502).json({
      error: 'VOICE_CONFIG_SAVE_FAILED',
      message: err instanceof Error ? err.message : 'Ses yapılandırması kaydedilemedi.',
    });
  }
});

adminRouter.post('/voice/reset-texts', async (_req, res) => {
  try {
    res.json(await resetVoiceTextsToDefault());
  } catch (err) {
    res.status(502).json({
      error: 'VOICE_RESET_FAILED',
      message: err instanceof Error ? err.message : 'Varsayılan metinler geri yüklenemedi.',
    });
  }
});

adminRouter.post('/voice/clips/:clip/generate', async (req, res) => {
  const clipId = req.params.clip;
  if (!isValidVoiceClipId(clipId)) {
    res.status(400).json({ error: 'INVALID_CLIP', message: 'Geçersiz anons kimliği.' });
    return;
  }
  const force = Boolean(req.body?.force);
  const result = await getOrGenerateGeminiClip(clipId, force);
  if (!result.ok) {
    res.status(result.statusCode).json({ error: result.errorCode, message: result.message });
    return;
  }
  try {
    res.json({
      ok: true,
      clipId,
      cached: result.cached,
      sizeBytes: result.sizeBytes,
      state: await getVoiceStudioState(),
    });
  } catch (err) {
    res.status(502).json({
      error: 'VOICE_STATE_ERROR',
      message: err instanceof Error ? err.message : 'Ses durumu güncellenemedi.',
    });
  }
});

adminRouter.post('/voice/clips/:clip/custom', async (req, res) => {
  const clipId = req.params.clip;
  if (!isValidVoiceClipId(clipId)) {
    res.status(400).json({ error: 'INVALID_CLIP', message: 'Geçersiz anons kimliği.' });
    return;
  }
  const schema = z.object({
    audioBase64: z.string().min(64).max(7_000_000),
    mimeType: z.string().min(4).max(120),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Geçerli bir 16 kHz mono 16-bit WAV dosyası gönderin.' });
    return;
  }
  const result = await saveCustomClipAudio(clipId, parsed.data.audioBase64, parsed.data.mimeType);
  if (!result.ok) {
    res.status(result.statusCode).json({ error: result.errorCode, message: result.message });
    return;
  }
  res.json({
    ok: true,
    clipId,
    durationMs: result.durationMs,
    sizeBytes: result.sizeBytes,
    state: result.state,
  });
});

adminRouter.delete('/voice/clips/:clip/custom', async (req, res) => {
  const clipId = req.params.clip;
  if (!isValidVoiceClipId(clipId)) {
    res.status(400).json({ error: 'INVALID_CLIP', message: 'Geçersiz anons kimliği.' });
    return;
  }
  try {
    res.json({ ok: true, state: await deleteCustomClipAudio(clipId) });
  } catch (err) {
    res.status(502).json({
      error: 'VOICE_DELETE_FAILED',
      message: err instanceof Error ? err.message : 'Özel ses kaydı silinemedi.',
    });
  }
});

adminRouter.delete('/voice/clips/:clip/gemini', async (req, res) => {
  const clipId = req.params.clip;
  if (!isValidVoiceClipId(clipId)) {
    res.status(400).json({ error: 'INVALID_CLIP', message: 'Geçersiz anons kimliği.' });
    return;
  }
  try {
    res.json({ ok: true, state: await deleteGeminiClipCache(clipId) });
  } catch (err) {
    res.status(502).json({
      error: 'VOICE_DELETE_FAILED',
      message: err instanceof Error ? err.message : 'Gemini önbelleği silinemedi.',
    });
  }
});

adminRouter.get('/voice/clips/:clip/audio', async (req, res) => {
  const clipId = req.params.clip;
  if (!isValidVoiceClipId(clipId)) {
    res.status(400).json({ error: 'INVALID_CLIP', message: 'Geçersiz anons kimliği.' });
    return;
  }
  const rawSource = String(req.query.source || 'auto').toLowerCase();
  const source: VoiceClipSource =
    rawSource === 'gemini' || rawSource === 'custom' || rawSource === 'bundled' ? rawSource : 'auto';

  const result = await resolveClipAudioForPlayback(clipId, source);
  if (!result.ok) {
    res.status(result.statusCode).json({ error: result.errorCode, message: result.message });
    return;
  }
  res.setHeader('Content-Type', result.mimeType);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Voice-Source', result.source);
  res.setHeader('X-Voice-Cached', String(result.cached));
  res.send(result.buffer);
});

adminRouter.get('/voice/clips/:clip/pcm', async (req, res) => {
  const clipId = req.params.clip;
  if (!isValidVoiceClipId(clipId)) {
    res.status(400).json({ error: 'INVALID_CLIP', message: 'Geçersiz anons kimliği.' });
    return;
  }
  const rawSource = String(req.query.source || 'auto').toLowerCase();
  const source: VoiceClipSource =
    rawSource === 'gemini' || rawSource === 'custom' || rawSource === 'bundled' ? rawSource : 'auto';

  const result = await getOrConvertClipPcm(clipId, source);
  if (!result.ok) {
    res.status(result.statusCode).json({ error: result.errorCode, message: result.message });
    return;
  }

  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Sample-Rate', String(result.sampleRate));
  res.setHeader('X-Channels', String(result.channels));
  res.setHeader('X-Sample-Format', 's16le');
  res.setHeader('X-Duration-Ms', String(result.durationMs));
  res.setHeader('X-Voice-Source', result.source);
  res.setHeader('X-Voice-Cached', String(result.cached));
  res.send(result.buffer);
});


