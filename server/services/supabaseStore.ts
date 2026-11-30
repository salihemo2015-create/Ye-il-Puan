import type { SupabaseClient } from '@supabase/supabase-js';
import { env } from '../config/env';
import { createSupabaseAuthClient, getSupabaseAdmin } from './supabaseAdmin';
import { extractSupabaseAuthErrorDetail, SupabaseAuthFlowError } from './authErrors';
import { hashPasswordScrypt, verifyPasswordScrypt } from './passwordUtils';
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
import type {
  AuditLogRecord,
  BadgeRecord,
  ClassRecord,
  DeviceConfigRecord,
  ImpactFactorRecord,
  MissionRecord,
  ProfileRecord,
  RecyclingEventRecord,
  RewardRecord,
  RewardRedemptionRecord,
  RfidCardRecord,
} from './types';

export interface SupabaseStoreDeps {
  getAdminClient?: () => SupabaseClient | null;
  createAuthClient?: () => SupabaseClient | null;
  profileCheckDelayMs?: number;
}

export class SupabaseStore {
  private readonly getAdminClientFn: () => SupabaseClient | null;
  private readonly createAuthClientFn: () => SupabaseClient | null;
  private readonly profileCheckDelayMs: number;

  constructor(deps: SupabaseStoreDeps = {}) {
    this.getAdminClientFn = deps.getAdminClient || getSupabaseAdmin;
    this.createAuthClientFn = deps.createAuthClient || createSupabaseAuthClient;
    this.profileCheckDelayMs = deps.profileCheckDelayMs ?? 120;
  }

  private get sb() {
    const client = this.getAdminClientFn();
    if (!client) throw new Error('SUPABASE_AUTH_NOT_CONFIGURED');
    return client;
  }

  private createAuthClient() {
    return this.createAuthClientFn();
  }

  hasClaimedAdmin(): boolean {
    return false;
  }

  claimFirstAdmin(): void {
    throw new Error('ENV_ADMIN_REQUIRED');
  }

  verifyClaimedAdmin(): boolean {
    return false;
  }

  async listClasses(activeOnly = false): Promise<ClassRecord[]> {
    let q = this.sb.from('classes').select('*').order('name', { ascending: true });
    if (activeOnly) q = q.eq('is_active', true);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return (data || []) as ClassRecord[];
  }

  async createClass(input: { name: string; grade_level: string; student_capacity: number; target_items: number }, actor: string): Promise<ClassRecord> {
    const { data, error } = await this.sb
      .from('classes')
      .insert({ ...input, is_active: true })
      .select()
      .single();
    if (error) throw new Error(error.message);
    await this.addAuditLog(actor, 'class_created', 'class', data.id, { name: input.name });
    return data as ClassRecord;
  }

  async updateClass(id: string, patch: Partial<{ name: string; grade_level: string; student_capacity: number; target_items: number; is_active: boolean }>, actor: string): Promise<ClassRecord> {
    const { data, error } = await this.sb
      .from('classes')
      .update(patch)
      .eq('id', id)
      .select()
      .single();
    if (error) throw new Error(error.message);
    await this.addAuditLog(actor, 'class_updated', 'class', id, patch);
    return data as ClassRecord;
  }

  private async verifyProfileCreated(userId: string): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const { data, error } = await this.sb
        .from('profiles')
        .select('id')
        .eq('id', userId)
        .maybeSingle();
      if (error) throw new Error('STORAGE_QUERY_FAILED');
      if (data?.id) return true;
      if (attempt === 0 && this.profileCheckDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.profileCheckDelayMs));
      }
    }
    return false;
  }

  async registerStudent(input: { fullName: string; email: string; password: string; classId: string; uidRaw: string }) {
    const emailNorm = input.email.trim().toLowerCase();
    const uidNorm = normalizeUid(input.uidRaw);
    if (uidNorm.length < 4) throw new Error('INVALID_UID');

    // 1. Verify active class
    const { data: cls, error: classError } = await this.sb
      .from('classes')
      .select('id, name')
      .eq('id', input.classId)
      .eq('is_active', true)
      .maybeSingle();
    if (classError) throw new Error('STORAGE_QUERY_FAILED');
    if (!cls) throw new Error('CLASS_NOT_FOUND');

    // 2. Verify RFID UID uniqueness before creating account
    const { data: existingUid, error: uidLookupError } = await this.sb
      .from('rfid_cards')
      .select('id')
      .eq('uid_norm', uidNorm)
      .maybeSingle();
    if (uidLookupError) throw new Error('STORAGE_QUERY_FAILED');
    if (existingUid) throw new Error('UID_EXISTS');

    // 3. Guard against duplicate email in profiles
    const { data: existingProfile, error: profileLookupErr } = await this.sb
      .from('profiles')
      .select('id')
      .ilike('email', emailNorm)
      .maybeSingle();
    if (profileLookupErr) throw new Error('STORAGE_QUERY_FAILED');
    if (existingProfile?.id) {
      throw new SupabaseAuthFlowError('EMAIL_EXISTS', {
        supabaseCode: 'user_already_exists',
        httpStatus: 409,
      });
    }

    // 4. Hash password on the server (scrypt) and create auto-confirmed Auth user
    //    so signup/login never blocks on confirmation emails.
    const passwordHash = hashPasswordScrypt(input.password);
    const { data: createdAuth, error: createAuthErr } = await this.sb.auth.admin.createUser({
      email: emailNorm,
      password: input.password,
      email_confirm: true,
      user_metadata: {
        full_name: input.fullName.trim(),
        class_id: input.classId,
      },
      app_metadata: {
        password_hash: passwordHash,
      },
    });
    if (createAuthErr) {
      const detail = extractSupabaseAuthErrorDetail(createAuthErr);
      if (detail.appCode === 'EMAIL_EXISTS' || /already|duplicate|exists/i.test(createAuthErr.message || '')) {
        throw new SupabaseAuthFlowError('EMAIL_EXISTS', {
          supabaseCode: detail.supabaseCode || 'user_already_exists',
          httpStatus: 409,
        });
      }
      throw new SupabaseAuthFlowError(detail.appCode, {
        supabaseCode: detail.supabaseCode,
        httpStatus: detail.httpStatus,
      });
    }

    const userId = createdAuth.user?.id;
    if (!userId) throw new Error('AUTH_PROVIDER_ERROR');

    // 5. Ensure public.profiles row exists (trigger fallback) and store scrypt hash
    const profileReady = await this.verifyProfileCreated(userId);
    if (!profileReady) {
      const { error: upsertErr } = await this.sb.from('profiles').upsert({
        id: userId,
        full_name: input.fullName.trim(),
        email: emailNorm,
        class_id: input.classId,
        role: 'student',
        is_active: true,
      });
      if (upsertErr) {
        await this.sb.auth.admin.deleteUser(userId).catch(() => {});
        throw new SupabaseAuthFlowError('PROFILE_TRIGGER_FAILED', {
          supabaseCode: 'profile_upsert_failed',
          httpStatus: 500,
        });
      }
    }

    // Store password_hash in profiles if the column exists (safe fallback if migration not yet applied,
    // since app_metadata.password_hash is already persisted server-side).
    await this.sb
      .from('profiles')
      .update({ password_hash: passwordHash, email: emailNorm })
      .eq('id', userId)
      .then(() => null, () => null);

    // 6. Insert pending RFID card; rollback Auth user & profile on failure
    const uidMasked = maskUid(uidNorm);
    const { error: cardErr } = await this.sb.from('rfid_cards').insert({
      user_id: userId,
      uid_norm: uidNorm,
      uid_masked: uidMasked,
      status: 'pending',
    });

    if (cardErr) {
      const { error: cleanupError } = await this.sb.auth.admin.deleteUser(userId);
      if (cleanupError) {
        console.error('[SupabaseStore] Could not clean up incomplete student registration:', cleanupError.message);
      }
      if (cardErr.code === '23505') throw new Error('UID_EXISTS');
      throw new Error('RFID_SAVE_FAILED');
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
      email_confirmation_required: false,
      access_token: null as string | null,
    };
  }

  async loginStudent(email: string, password: string) {
    const emailNorm = email.trim().toLowerCase();

    // 1. Adım: E-posta (Gmail / okul adresi) kayıtlı profillerle eşleşiyor mu?
    const { data: profileRow, error: profileErr } = await this.sb
      .from('profiles')
      .select('*, classes(name)')
      .ilike('email', emailNorm)
      .maybeSingle();

    if (profileErr) throw new Error('PROFILE_LOOKUP_FAILED');
    if (!profileRow) {
      throw new SupabaseAuthFlowError('INVALID_CREDENTIALS', {
        supabaseCode: 'email_not_found',
        httpStatus: 401,
      });
    }

    const clsRel = (profileRow as Record<string, unknown>).classes as { name?: string } | null;
    const profile: ProfileRecord = {
      id: profileRow.id,
      full_name: profileRow.full_name,
      email: profileRow.email,
      class_id: profileRow.class_id,
      class_name: clsRel?.name || null,
      role: profileRow.role,
      is_active: profileRow.is_active,
      created_at: profileRow.created_at,
    };

    // 2. Adım: Girilen şifre eşleşen hesabın kayıtlı şifresiyle uyuşuyor mu?
    let storedHash =
      typeof (profileRow as Record<string, unknown>).password_hash === 'string'
        ? String((profileRow as Record<string, unknown>).password_hash)
        : '';

    if (!storedHash) {
      const authUserRes = await this.sb.auth.admin.getUserById(profileRow.id).catch(() => null);
      const appMetaHash = authUserRes?.data?.user?.app_metadata?.password_hash;
      if (typeof appMetaHash === 'string') {
        storedHash = appMetaHash;
      }
    }

    if (storedHash && storedHash.includes(':')) {
      const matches = verifyPasswordScrypt(password, storedHash);
      if (!matches) {
        throw new SupabaseAuthFlowError('INVALID_CREDENTIALS', {
          supabaseCode: 'invalid_credentials',
          httpStatus: 401,
        });
      }
      if (!profile.is_active) throw new Error('ACCOUNT_DISABLED');
      if (profile.role !== 'student') throw new Error('ROLE_FORBIDDEN');
      return {
        profile,
        access_token: null as string | null,
        refresh_token: null as string | null,
      };
    }

    // Legacy fallback for accounts created prior to direct scrypt profile auth
    const authClient = this.createAuthClient();
    if (!authClient) throw new Error('SUPABASE_AUTH_NOT_CONFIGURED');

    const { data, error } = await authClient.auth.signInWithPassword({
      email: emailNorm,
      password,
    });

    if (error) {
      const detail = extractSupabaseAuthErrorDetail(error);
      throw new SupabaseAuthFlowError(detail.appCode, {
        supabaseCode: detail.supabaseCode,
        httpStatus: detail.httpStatus,
      });
    }
    if (!data.user) throw new Error('INVALID_CREDENTIALS');
    if (!data.session) throw new Error('EMAIL_NOT_CONFIRMED');
    if (!profile.is_active) throw new Error('ACCOUNT_DISABLED');
    if (profile.role !== 'student') throw new Error('ROLE_FORBIDDEN');

    return {
      profile,
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    };
  }

  async verifyAccessToken(token: string): Promise<ProfileRecord | null> {
    const { data, error } = await this.sb.auth.getUser(token);
    if (error || !data.user) return null;
    const profile = await this.getProfileById(data.user.id);
    if (!profile || !profile.is_active || profile.role !== 'student') return null;
    return profile;
  }

  async getProfileById(userId: string): Promise<ProfileRecord | null> {
    const { data, error } = await this.sb
      .from('profiles')
      .select('*, classes(name)')
      .eq('id', userId)
      .maybeSingle();
    if (error) throw new Error('PROFILE_LOOKUP_FAILED');
    if (!data) return null;
    const clsRel = (data as Record<string, unknown>).classes as { name?: string } | null;
    return {
      id: data.id,
      full_name: data.full_name,
      email: data.email,
      class_id: data.class_id,
      class_name: clsRel?.name || null,
      role: data.role,
      is_active: data.is_active,
      created_at: data.created_at,
    };
  }

  async getStudentRfidCards(userId: string): Promise<RfidCardRecord[]> {
    const { data, error } = await this.sb
      .from('rfid_cards')
      .select('id, user_id, uid_masked, status, rejection_reason, reviewed_by, reviewed_at, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data || []) as RfidCardRecord[];
  }

  async resubmitStudentRfid(userId: string, uidRaw: string): Promise<RfidCardRecord> {
    const uidNorm = normalizeUid(uidRaw);
    if (uidNorm.length < 4) throw new Error('INVALID_UID');
    const { data: active } = await this.sb
      .from('rfid_cards')
      .select('id')
      .eq('user_id', userId)
      .in('status', ['pending', 'approved'])
      .maybeSingle();
    if (active) throw new Error('ACTIVE_CARD_EXISTS');

    const uidMasked = maskUid(uidNorm);
    const { data, error } = await this.sb
      .from('rfid_cards')
      .insert({ user_id: userId, uid_norm: uidNorm, uid_masked: uidMasked, status: 'pending' })
      .select('id, user_id, uid_masked, status, rejection_reason, reviewed_by, reviewed_at, created_at')
      .single();
    if (error) {
      if (error.code === '23505') throw new Error('UID_EXISTS');
      throw new Error(error.message);
    }
    return data as RfidCardRecord;
  }

  async getLedgerBalance(userId: string): Promise<number> {
    const { data, error } = await this.sb
      .from('point_transactions')
      .select('delta')
      .eq('user_id', userId);
    if (error) throw new Error(error.message);
    return (data || []).reduce((s, r) => s + Number(r.delta), 0);
  }

  async getDeviceConfig(): Promise<DeviceConfigRecord> {
    const { data, error } = await this.sb
      .from('device_registry')
      .select('*')
      .eq('id', 'default-bin-01')
      .single();
    if (error) throw new Error(error.message);
    return data as DeviceConfigRecord;
  }

  async updateDeviceConfig(patch: Partial<DeviceConfigRecord>, actor: string): Promise<DeviceConfigRecord> {
    const { data, error } = await this.sb
      .from('device_registry')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', 'default-bin-01')
      .select()
      .single();
    if (error) throw new Error(error.message);
    await this.addAuditLog(actor, 'device_config_updated', 'device_registry', 'default-bin-01', patch);
    return data as DeviceConfigRecord;
  }

  async listImpactFactors(approvedActiveOnly = false): Promise<ImpactFactorRecord[]> {
    let q = this.sb.from('impact_factors').select('*').order('material').order('created_at', { ascending: false });
    if (approvedActiveOnly) q = q.eq('is_approved', true).eq('is_active', true);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return (data || []) as ImpactFactorRecord[];
  }

  async createImpactFactor(
    input: Omit<ImpactFactorRecord, 'id' | 'created_at' | 'approved_at' | 'created_by'>,
    actor: string
  ): Promise<ImpactFactorRecord> {
    const { data, error } = await this.sb
      .from('impact_factors')
      .insert({
        ...input,
        created_by: actor,
        approved_at: input.is_approved ? new Date().toISOString() : null,
      })
      .select()
      .single();
    if (error) throw new Error(error.message);
    await this.addAuditLog(actor, 'impact_factor_created', 'impact_factor', data.id, { material: input.material });
    return data as ImpactFactorRecord;
  }

  async updateImpactFactor(id: string, patch: Partial<ImpactFactorRecord>, actor: string): Promise<ImpactFactorRecord> {
    const payload = {
      ...patch,
      ...(patch.is_approved !== undefined ? { approved_at: patch.is_approved ? new Date().toISOString() : null } : {}),
    };
    const { data, error } = await this.sb
      .from('impact_factors')
      .update(payload)
      .eq('id', id)
      .select()
      .single();
    if (error) throw new Error(error.message);
    await this.addAuditLog(actor, 'impact_factor_updated', 'impact_factor', id, patch);
    return data as ImpactFactorRecord;
  }

  async resolveApprovedRfid(uidRaw: string) {
    const uidNorm = normalizeUid(uidRaw);
    if (!uidNorm) return { matched: false as const, reason: 'Geçersiz RFID UID formatı.' };
    const { data } = await this.sb
      .from('rfid_cards')
      .select('id, status, uid_masked, user_id, profiles(id, full_name, is_active, classes(name))')
      .eq('uid_norm', uidNorm)
      .maybeSingle();

    if (!data) {
      return { matched: false as const, reason: 'Kart sistemde kayıtlı değil.', uidMasked: maskUid(uidNorm) };
    }
    if (data.status !== 'approved') {
      return {
        matched: false as const,
        reason: `Kart durumu uygun değil (${data.status === 'pending' ? 'onay bekliyor' : data.status}).`,
        uidMasked: data.uid_masked,
      };
    }
    const prof = (data as unknown as { profiles: { id: string; full_name: string; is_active: boolean; classes?: { name: string } | null } }).profiles;
    if (!prof?.is_active) {
      return { matched: false as const, reason: 'Öğrenci hesabı pasif durumda.', uidMasked: data.uid_masked };
    }
    return {
      matched: true as const,
      userId: prof.id,
      fullName: prof.full_name,
      className: prof.classes?.name || 'Sınıfsız',
      uidMasked: data.uid_masked,
    };
  }

  async completeRecyclingScan(input: {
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
    const { data: existing } = await this.sb
      .from('recycling_events')
      .select('*')
      .eq('scan_id', input.scanId)
      .maybeSingle();
    if (existing) {
      return {
        alreadyProcessed: true,
        event: existing,
        newBalance: await this.getLedgerBalance(existing.user_id),
        newlyAwardedBadges: [] as BadgeRecord[],
        completedMissions: [] as Array<{ id: string; title: string; bonus_points: number }>,
      };
    }

    const profile = await this.getProfileById(input.userId);
    if (!profile || !profile.is_active) throw new Error('STUDENT_NOT_ACTIVE');

    const cfg = await this.getDeviceConfig();
    const itemCount = Math.max(1, Math.floor(input.itemCount || 1));
    const weightMethod: WeightMethod = input.weightMethod || 'estimated_per_item';
    const weightG =
      weightMethod === 'load_cell_measured' && input.measuredWeightG && input.measuredWeightG > 0
        ? input.measuredWeightG
        : calculateEstimatedWeightG(input.material, itemCount, cfg);
    const pointsAwarded = calculatePointsAwarded(input.material, itemCount, cfg);
    const servoGpio = selectServoGpio(input.material);

    const factors = await this.listImpactFactors(true);
    const activeFactor = factors.find((f) => f.material === input.material) || null;
    const co2AvoidedG = calculateCo2eAvoidedG(weightG, activeFactor);
    const now = new Date().toISOString();

    const { data: event, error: evErr } = await this.sb
      .from('recycling_events')
      .insert({
        scan_id: input.scanId,
        user_id: input.userId,
        class_id: profile.class_id,
        material: input.material,
        item_count: itemCount,
        weight_g: weightG,
        weight_method: weightMethod,
        points_awarded: pointsAwarded,
        estimated_co2e_avoided_g: co2AvoidedG,
        co2_factor_id: activeFactor?.id ?? null,
        confidence: input.confidence,
        servo_gpio: servoGpio,
        device_id: input.deviceId || 'default-bin-01',
        verification_note: input.verificationNote || 'PWM komutu gönderildi; fiziksel hareket gözle kontrol edilmeli',
      })
      .select()
      .single();

    if (evErr) {
      if (evErr.code === '23505') {
        const { data: dup } = await this.sb.from('recycling_events').select('*').eq('scan_id', input.scanId).single();
        return {
          alreadyProcessed: true,
          event: dup,
          newBalance: await this.getLedgerBalance(input.userId),
          newlyAwardedBadges: [] as BadgeRecord[],
          completedMissions: [] as Array<{ id: string; title: string; bonus_points: number }>,
        };
      }
      throw new Error(evErr.message);
    }

    const matLabel = input.material === 'pet' ? 'PET' : input.material === 'glass' ? 'Cam' : 'Metal';
    await this.sb.from('point_transactions').insert({
      user_id: input.userId,
      delta: pointsAwarded,
      tx_type: 'recycling',
      reference_id: event.id,
      description: `${matLabel} atık doğrulandı (${itemCount} adet, ${weightG} g)`,
      created_by: 'machine',
    });

    // Missions
    const completedMissions: Array<{ id: string; title: string; bonus_points: number }> = [];
    const missions = (await this.listMissions()).filter((m) => m.is_active && m.starts_at <= now && m.ends_at >= now);
    for (const m of missions) {
      if (m.class_id && m.class_id !== profile.class_id) continue;
      if (m.target_material !== 'any' && m.target_material !== input.material) continue;
      if (m.scope !== 'individual') continue;

      const { data: prog } = await this.sb
        .from('mission_progress')
        .select('*')
        .eq('mission_id', m.id)
        .eq('user_id', input.userId)
        .maybeSingle();

      const nextCount = (prog ? prog.current_count : 0) + itemCount;
      const reached = nextCount >= m.target_count;
      const alreadyClaimed = Boolean(prog?.reward_claimed_at);

      await this.sb.from('mission_progress').upsert(
        {
          mission_id: m.id,
          user_id: input.userId,
          current_count: nextCount,
          completed_at: prog?.completed_at || (reached ? now : null),
          reward_claimed_at: prog?.reward_claimed_at || (reached ? now : null),
          updated_at: now,
        },
        { onConflict: 'mission_id,user_id' }
      );

      if (reached && !alreadyClaimed && m.bonus_points > 0) {
        await this.sb.from('point_transactions').insert({
          user_id: input.userId,
          delta: m.bonus_points,
          tx_type: 'mission_bonus',
          reference_id: m.id,
          description: `Görev tamamlandı: ${m.title}`,
          created_by: 'system',
        });
        completedMissions.push({ id: m.id, title: m.title, bonus_points: m.bonus_points });
      }
    }

    // Badges
    const newlyAwardedBadges: BadgeRecord[] = [];
    const { data: userEvents } = await this.sb
      .from('recycling_events')
      .select('material, item_count, created_at')
      .eq('user_id', input.userId);
    const daySet = new Set<string>();
    let totalItems = 0, petItems = 0, glassItems = 0, metalItems = 0;
    for (const ev of userEvents || []) {
      totalItems += ev.item_count;
      if (ev.material === 'pet') petItems += ev.item_count;
      if (ev.material === 'glass') glassItems += ev.item_count;
      if (ev.material === 'metal') metalItems += ev.item_count;
      daySet.add(getIstanbulDateKey(ev.created_at));
    }

    let classGoalReached = false;
    if (profile.class_id) {
      const { data: cls } = await this.sb.from('classes').select('target_items').eq('id', profile.class_id).maybeSingle();
      const { data: clsEvs } = await this.sb.from('recycling_events').select('item_count').eq('class_id', profile.class_id);
      const sum = (clsEvs || []).reduce((s, r) => s + r.item_count, 0);
      if (cls && sum >= cls.target_items) classGoalReached = true;
    }

    const { data: earned } = await this.sb.from('user_badges').select('badge_id').eq('user_id', input.userId);
    const earnedSet = new Set((earned || []).map((e) => e.badge_id));
    const badges = (await this.listBadges()).filter((b) => b.is_active);
    for (const b of badges) {
      if (earnedSet.has(b.id)) continue;
      if (
        evaluateBadgeEligibility(b.rule_type, b.threshold, {
          totalItems,
          petItems,
          glassItems,
          metalItems,
          distinctDays: daySet.size,
          classGoalReached,
        })
      ) {
        const { error: ubErr } = await this.sb.from('user_badges').insert({ user_id: input.userId, badge_id: b.id });
        if (!ubErr) newlyAwardedBadges.push(b);
      }
    }

    return {
      alreadyProcessed: false,
      event,
      pointsAwarded,
      newBalance: await this.getLedgerBalance(input.userId),
      newlyAwardedBadges,
      completedMissions,
    };
  }

  async getStudentDashboard(userId: string) {
    const profile = await this.getProfileById(userId);
    if (!profile) throw new Error('NOT_FOUND');
    const balance = await this.getLedgerBalance(userId);
    const cards = await this.getStudentRfidCards(userId);
    const { data: events } = await this.sb
      .from('recycling_events')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    const evList = events || [];
    let totalItems = 0, totalWeightG = 0, totalCo2G = 0;
    let hasCo2Data = false, hasMeasuredWeight = false;
    const matCounts = { pet: 0, glass: 0, metal: 0 };

    for (const ev of evList) {
      totalItems += ev.item_count;
      totalWeightG += Number(ev.weight_g);
      if (ev.weight_method === 'load_cell_measured') hasMeasuredWeight = true;
      if (ev.estimated_co2e_avoided_g != null) {
        totalCo2G += Number(ev.estimated_co2e_avoided_g);
        hasCo2Data = true;
      }
      if (ev.material === 'pet') matCounts.pet += ev.item_count;
      if (ev.material === 'glass') matCounts.glass += ev.item_count;
      if (ev.material === 'metal') matCounts.metal += ev.item_count;
    }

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
    for (const ev of evList) {
      const slot = dayMap.get(getIstanbulDateKey(ev.created_at));
      if (slot) {
        slot.total += ev.item_count;
        if (ev.material === 'pet') slot.pet += ev.item_count;
        if (ev.material === 'glass') slot.glass += ev.item_count;
        if (ev.material === 'metal') slot.metal += ev.item_count;
      }
    }

    const badges = await this.getStudentBadges(userId);
    const earnedBadges = badges.filter((b) => b.earned);
    const missions = await this.getStudentMissions(userId);
    const rewards = (await this.listRewards()).filter((r) => r.is_active).slice(0, 3);
    const rankings = await this.getClassRankings('monthly');
    const myClassRank = profile.class_id ? rankings.classes.find((c) => c.id === profile.class_id) || null : null;

    return {
      profile: {
        id: profile.id,
        full_name: profile.full_name,
        email: profile.email,
        class_id: profile.class_id,
        class_name: profile.class_name,
      },
      rfid: cards[0] || null,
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
      recent_events: evList.slice(0, 10),
      my_class_rank: myClassRank,
      latest_badge: earnedBadges[0] || null,
      active_missions: missions.slice(0, 3),
      featured_rewards: rewards,
    };
  }

  async getStudentHistory(userId: string) {
    const profile = await this.getProfileById(userId);
    if (!profile) throw new Error('NOT_FOUND');
    const cards = await this.getStudentRfidCards(userId);
    const { data: events } = await this.sb
      .from('recycling_events')
      .select('*, impact_factors(source_title, kg_co2e_per_kg)')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    const { data: transactions } = await this.sb
      .from('point_transactions')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    let earnedPoints = 0, spentPoints = 0;
    for (const tx of transactions || []) {
      if (tx.delta > 0) earnedPoints += tx.delta;
      else spentPoints += Math.abs(tx.delta);
    }

    const materialStats = {
      pet: { count: 0, weight_g: 0, co2e_g: 0, hasCo2: false },
      glass: { count: 0, weight_g: 0, co2e_g: 0, hasCo2: false },
      metal: { count: 0, weight_g: 0, co2e_g: 0, hasCo2: false },
    };

    for (const ev of events || []) {
      const mat = ev.material as MaterialType;
      materialStats[mat].count += ev.item_count;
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
      events: (events || []).map((e) => {
        const fac = (e as Record<string, unknown>).impact_factors as { source_title?: string; kg_co2e_per_kg?: number } | null;
        return { ...e, factor_source: fac?.source_title ?? null, factor_value: fac?.kg_co2e_per_kg ?? null };
      }),
      transactions: transactions || [],
    };
  }

  async getStudentBadges(userId: string) {
    const badges = (await this.listBadges()).filter((b) => b.is_active);
    const { data: earned } = await this.sb.from('user_badges').select('badge_id, awarded_at').eq('user_id', userId);
    const earnedMap = new Map((earned || []).map((e) => [e.badge_id, e.awarded_at]));
    return badges.map((b) => ({
      ...b,
      earned: earnedMap.has(b.id),
      awarded_at: earnedMap.get(b.id) || null,
    }));
  }

  async getStudentMissions(userId: string) {
    const profile = await this.getProfileById(userId);
    const now = new Date().toISOString();
    const missions = (await this.listMissions()).filter(
      (m) => m.is_active && m.ends_at >= now && (!m.class_id || m.class_id === profile?.class_id)
    );
    const { data: progRows } = await this.sb.from('mission_progress').select('*').eq('user_id', userId);
    const progMap = new Map((progRows || []).map((p) => [p.mission_id, p]));

    const result = [];
    for (const m of missions) {
      if (m.scope === 'class') {
        const classId = m.class_id || profile?.class_id;
        let current = 0;
        if (classId) {
          let q = this.sb
            .from('recycling_events')
            .select('item_count')
            .eq('class_id', classId)
            .gte('created_at', m.starts_at)
            .lte('created_at', m.ends_at);
          if (m.target_material !== 'any') q = q.eq('material', m.target_material);
          const { data: rows } = await q;
          current = (rows || []).reduce((s, r) => s + r.item_count, 0);
        }
        result.push({ ...m, current_count: current, completed_at: current >= m.target_count ? now : null });
      } else {
        const p = progMap.get(m.id);
        result.push({ ...m, current_count: p ? p.current_count : 0, completed_at: p?.completed_at || null });
      }
    }
    return result;
  }

  async getStudentRewards(userId: string) {
    const balance = await this.getLedgerBalance(userId);
    const rewards = (await this.listRewards()).filter((r) => r.is_active);
    const { data: redemptions } = await this.sb
      .from('reward_redemptions')
      .select('*, rewards(title)')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    return {
      balance,
      rewards,
      redemptions: (redemptions || []).map((r) => ({
        ...r,
        reward_title: ((r as Record<string, unknown>).rewards as { title?: string } | null)?.title || '',
      })),
    };
  }

  async redeemReward(userId: string, rewardId: string) {
    const { data, error } = await this.sb.rpc('redeem_reward_atomic', {
      p_user_id: userId,
      p_reward_id: rewardId,
    });
    if (error) {
      if (error.message.includes('INSUFFICIENT_POINTS')) throw new Error('INSUFFICIENT_POINTS');
      if (error.message.includes('OUT_OF_STOCK')) throw new Error('OUT_OF_STOCK');
      if (error.message.includes('REWARD_NOT_FOUND')) throw new Error('REWARD_NOT_FOUND');
      throw new Error(error.message);
    }
    return data;
  }

  async getClassRankings(period: 'weekly' | 'monthly' | 'yearly', modeOverride?: RankingMode) {
    const cfg = await this.getDeviceConfig();
    const mode = modeOverride || cfg.ranking_mode;
    const days = period === 'weekly' ? 7 : period === 'monthly' ? 30 : 365;
    const since = new Date(Date.now() - days * 86400_000).toISOString();

    const classes = await this.listClasses(true);
    const { data: events } = await this.sb
      .from('recycling_events')
      .select('user_id, class_id, item_count, weight_g, points_awarded, estimated_co2e_avoided_g, created_at')
      .gte('created_at', since);

    const evList = events || [];
    const classAgg = classes.map((c) => {
      const clsEvents = evList.filter((e) => e.class_id === c.id);
      const participants = new Set(clsEvents.map((e) => e.user_id));
      return {
        id: c.id,
        name: c.name,
        grade_level: c.grade_level,
        student_capacity: c.student_capacity,
        target_items: c.target_items,
        total_items: clsEvents.reduce((s, e) => s + e.item_count, 0),
        total_points: clsEvents.reduce((s, e) => s + e.points_awarded, 0),
        total_weight_g: clsEvents.reduce((s, e) => s + Number(e.weight_g), 0),
        total_co2e_g: clsEvents.reduce((s, e) => s + (e.estimated_co2e_avoided_g != null ? Number(e.estimated_co2e_avoided_g) : 0), 0),
        participating_students: participants.size,
      };
    });

    const rankedClasses = computeClassRankings(classAgg, mode);

    const { data: profiles } = await this.sb
      .from('profiles')
      .select('id, full_name, classes(name)')
      .eq('role', 'student')
      .eq('is_active', true);

    const indMap = new Map<string, { display_name: string; class_name: string; points: number; items: number }>();
    for (const p of profiles || []) {
      const cRel = (p as Record<string, unknown>).classes as { name?: string } | null;
      indMap.set(p.id, { display_name: p.full_name, class_name: cRel?.name || 'Sınıfsız', points: 0, items: 0 });
    }
    for (const e of evList) {
      const entry = indMap.get(e.user_id);
      if (entry) {
        entry.points += e.points_awarded;
        entry.items += e.item_count;
      }
    }
    const individuals = [...indMap.values()]
      .sort((a, b) => b.points - a.points || b.items - a.items)
      .slice(0, 25)
      .map((row, idx) => ({ rank: idx + 1, ...row }));

    const trendDays: Array<Record<string, string | number>> = [];
    const topClasses = rankedClasses.slice(0, 4);
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400_000);
      const key = getIstanbulDateKey(d.toISOString());
      const label = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit' }).format(d);
      const row: Record<string, string | number> = { date: label };
      for (const tc of topClasses) {
        row[tc.name] = evList
          .filter((e) => e.class_id === tc.id && getIstanbulDateKey(e.created_at) === key)
          .reduce((s, e) => s + e.item_count, 0);
      }
      trendDays.push(row);
    }

    return {
      mode,
      period,
      classes: rankedClasses,
      individuals,
      trend_7d: trendDays,
      trend_class_names: topClasses.map((c) => c.name),
    };
  }

  async getImpactSummary(userId: string, period: 'week' | 'month' | 'term') {
    const profile = await this.getProfileById(userId);
    const days = period === 'week' ? 7 : period === 'month' ? 30 : 120;
    const since = new Date(Date.now() - days * 86400_000).toISOString();
    const factors = await this.listImpactFactors(true);
    const cfg = await this.getDeviceConfig();
    const classes = await this.listClasses(true);
    const { data: events } = await this.sb
      .from('recycling_events')
      .select('user_id, class_id, material, item_count, weight_g, estimated_co2e_avoided_g')
      .gte('created_at', since);

    const allEvents = events || [];
    const aggregate = (rows: typeof allEvents) => {
      const res = {
        pet: { count: 0, weight_g: 0, co2e_g: 0, hasCo2: false },
        glass: { count: 0, weight_g: 0, co2e_g: 0, hasCo2: false },
        metal: { count: 0, weight_g: 0, co2e_g: 0, hasCo2: false },
      };
      for (const r of rows) {
        const m = r.material as MaterialType;
        res[m].count += r.item_count;
        res[m].weight_g += Number(r.weight_g);
        if (r.estimated_co2e_avoided_g != null) {
          res[m].co2e_g += Number(r.estimated_co2e_avoided_g);
          res[m].hasCo2 = true;
        }
      }
      return res;
    };

    const myClass = classes.find((c) => c.id === profile?.class_id) || classes[0] || null;
    return {
      period,
      factors,
      weights_config: {
        pet_weight_g: cfg.pet_weight_g,
        glass_weight_g: cfg.glass_weight_g,
        metal_weight_g: cfg.metal_weight_g,
      },
      personal_totals: aggregate(allEvents.filter((e) => e.user_id === userId)),
      school_totals: aggregate(allEvents),
      classes: classes.map((c) => ({
        id: c.id,
        name: c.name,
        student_capacity: c.student_capacity,
        totals: aggregate(allEvents.filter((e) => e.class_id === c.id)),
      })),
      my_class: myClass ? { id: myClass.id, name: myClass.name, student_capacity: myClass.student_capacity, totals: aggregate(allEvents.filter((e) => e.class_id === myClass.id)) } : null,
    };
  }

  async getAdminOverview() {
    const since24h = new Date(Date.now() - 24 * 3600_000).toISOString();
    const { data: events24h } = await this.sb.from('recycling_events').select('*').gte('created_at', since24h);
    const recent = await this.listEvents();
    const { count: pendingRfid } = await this.sb.from('rfid_cards').select('*', { count: 'exact', head: true }).eq('status', 'pending');
    const { count: pendingRedemptions } = await this.sb.from('reward_redemptions').select('*', { count: 'exact', head: true }).eq('status', 'pending');
    const { count: totalStudents } = await this.sb.from('profiles').select('*', { count: 'exact', head: true }).eq('role', 'student').eq('is_active', true);
    const { data: matEvs } = await this.sb.from('recycling_events').select('material, item_count');

    const matCounts = { pet: 0, glass: 0, metal: 0 };
    for (const r of matEvs || []) matCounts[r.material as MaterialType] += r.item_count;

    const e24 = events24h || [];
    return {
      kpis_24h: {
        items: e24.reduce((s, e) => s + e.item_count, 0),
        weight_kg: Math.round((e24.reduce((s, e) => s + Number(e.weight_g), 0) / 1000) * 1000) / 1000,
        points: e24.reduce((s, e) => s + e.points_awarded, 0),
        active_students: new Set(e24.map((e) => e.user_id)).size,
      },
      totals: {
        total_students: totalStudents || 0,
        pending_rfid: pendingRfid || 0,
        pending_redemptions: pendingRedemptions || 0,
        material_distribution: matCounts,
      },
      recent_events: recent.slice(0, 20),
    };
  }

  async listAdminStudents() {
    const { data: profiles } = await this.sb
      .from('profiles')
      .select('id, full_name, email, class_id, is_active, created_at, classes(name)')
      .eq('role', 'student')
      .order('created_at', { ascending: false });
    const { data: txs } = await this.sb.from('point_transactions').select('user_id, delta');
    const { data: evs } = await this.sb.from('recycling_events').select('user_id, item_count');
    const { data: cards } = await this.sb
      .from('rfid_cards')
      .select('id, user_id, uid_masked, status, rejection_reason, created_at')
      .order('created_at', { ascending: false });

    const balMap = new Map<string, number>();
    for (const t of txs || []) balMap.set(t.user_id, (balMap.get(t.user_id) || 0) + t.delta);
    const itemMap = new Map<string, number>();
    for (const e of evs || []) itemMap.set(e.user_id, (itemMap.get(e.user_id) || 0) + e.item_count);
    const cardMap = new Map<string, Record<string, unknown>>();
    for (const c of cards || []) if (!cardMap.has(c.user_id)) cardMap.set(c.user_id, c);

    return (profiles || []).map((p) => {
      const cRel = (p as Record<string, unknown>).classes as { name?: string } | null;
      const card = cardMap.get(p.id);
      return {
        id: p.id,
        full_name: p.full_name,
        email: p.email,
        class_id: p.class_id,
        class_name: cRel?.name || null,
        is_active: p.is_active,
        balance: balMap.get(p.id) || 0,
        total_items: itemMap.get(p.id) || 0,
        created_at: p.created_at,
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

  async listPendingRfid() {
    const { data } = await this.sb
      .from('rfid_cards')
      .select('id, user_id, uid_masked, status, created_at, profiles(full_name, email, classes(name))')
      .eq('status', 'pending')
      .order('created_at', { ascending: true });
    return (data || []).map((r) => {
      const prof = (r as Record<string, unknown>).profiles as { full_name?: string; email?: string; classes?: { name?: string } | null } | null;
      return {
        id: r.id,
        user_id: r.user_id,
        uid_masked: r.uid_masked,
        status: r.status,
        created_at: r.created_at,
        full_name: prof?.full_name || '',
        email: prof?.email || '',
        class_name: prof?.classes?.name || 'Sınıfsız',
      };
    });
  }

  async reviewRfidCard(cardId: string, action: 'approved' | 'rejected' | 'revoked', reason: string | null, actor: string) {
    const { data, error } = await this.sb
      .from('rfid_cards')
      .update({ status: action, rejection_reason: reason, reviewed_by: actor, reviewed_at: new Date().toISOString() })
      .eq('id', cardId)
      .select()
      .single();
    if (error) throw new Error(error.message);
    await this.addAuditLog(actor, `rfid_${action}`, 'rfid_card', cardId, { user_id: data.user_id, reason });
    return { id: cardId, status: action };
  }

  async updateStudentAdmin(
    userId: string,
    patch: { class_id?: string | null; is_active?: boolean; point_adjustment?: number; adjustment_reason?: string },
    actor: string
  ) {
    if (patch.class_id !== undefined || patch.is_active !== undefined) {
      await this.sb
        .from('profiles')
        .update({
          ...(patch.class_id !== undefined ? { class_id: patch.class_id } : {}),
          ...(patch.is_active !== undefined ? { is_active: patch.is_active } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('id', userId);
      await this.addAuditLog(actor, 'student_updated', 'profile', userId, patch);
    }

    if (patch.point_adjustment !== undefined && patch.point_adjustment !== 0) {
      if (!patch.adjustment_reason || patch.adjustment_reason.trim().length < 3) {
        throw new Error('ADJUSTMENT_REASON_REQUIRED');
      }
      await this.sb.from('point_transactions').insert({
        user_id: userId,
        delta: Math.round(patch.point_adjustment),
        tx_type: 'admin_adjustment',
        description: `Yönetici düzeltmesi: ${patch.adjustment_reason.trim()}`,
        created_by: actor,
      });
      await this.addAuditLog(actor, 'points_adjusted', 'profile', userId, {
        delta: Math.round(patch.point_adjustment),
        reason: patch.adjustment_reason.trim(),
      });
    }

    return this.getProfileById(userId);
  }

  async listMissions(): Promise<MissionRecord[]> {
    const { data, error } = await this.sb.from('missions').select('*').order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data || []) as MissionRecord[];
  }

  async createMission(input: Omit<MissionRecord, 'id' | 'created_at'>, actor: string): Promise<MissionRecord> {
    const { data, error } = await this.sb.from('missions').insert(input).select().single();
    if (error) throw new Error(error.message);
    await this.addAuditLog(actor, 'mission_created', 'mission', data.id, { title: input.title });
    return data as MissionRecord;
  }

  async updateMission(id: string, patch: Partial<MissionRecord>, actor: string): Promise<MissionRecord> {
    const { data, error } = await this.sb.from('missions').update(patch).eq('id', id).select().single();
    if (error) throw new Error(error.message);
    await this.addAuditLog(actor, 'mission_updated', 'mission', id, patch);
    return data as MissionRecord;
  }

  async listBadges(): Promise<BadgeRecord[]> {
    const { data, error } = await this.sb.from('badges').select('*').order('threshold');
    if (error) throw new Error(error.message);
    return (data || []) as BadgeRecord[];
  }

  async createBadge(input: Omit<BadgeRecord, 'id' | 'created_at'>, actor: string): Promise<BadgeRecord> {
    const { data, error } = await this.sb.from('badges').insert(input).select().single();
    if (error) throw new Error(error.message);
    await this.addAuditLog(actor, 'badge_created', 'badge', data.id, { title: input.title });
    return data as BadgeRecord;
  }

  async updateBadge(id: string, patch: Partial<BadgeRecord>, actor: string): Promise<BadgeRecord> {
    const { data, error } = await this.sb.from('badges').update(patch).eq('id', id).select().single();
    if (error) throw new Error(error.message);
    await this.addAuditLog(actor, 'badge_updated', 'badge', id, patch);
    return data as BadgeRecord;
  }

  async listRewards(): Promise<RewardRecord[]> {
    const { data, error } = await this.sb.from('rewards').select('*').order('points_cost');
    if (error) throw new Error(error.message);
    return (data || []) as RewardRecord[];
  }

  async createReward(input: Omit<RewardRecord, 'id' | 'created_at'>, actor: string): Promise<RewardRecord> {
    const { data, error } = await this.sb.from('rewards').insert(input).select().single();
    if (error) throw new Error(error.message);
    await this.addAuditLog(actor, 'reward_created', 'reward', data.id, { title: input.title });
    return data as RewardRecord;
  }

  async updateReward(id: string, patch: Partial<RewardRecord>, actor: string): Promise<RewardRecord> {
    const { data, error } = await this.sb.from('rewards').update(patch).eq('id', id).select().single();
    if (error) throw new Error(error.message);
    await this.addAuditLog(actor, 'reward_updated', 'reward', id, patch);
    return data as RewardRecord;
  }

  async listRedemptions(): Promise<RewardRedemptionRecord[]> {
    const { data, error } = await this.sb
      .from('reward_redemptions')
      .select('*, rewards(title), profiles(full_name, classes(name))')
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data || []).map((r) => {
      const rw = (r as Record<string, unknown>).rewards as { title?: string } | null;
      const pr = (r as Record<string, unknown>).profiles as { full_name?: string; classes?: { name?: string } | null } | null;
      return {
        ...r,
        reward_title: rw?.title || '',
        student_name: pr?.full_name || '',
        class_name: pr?.classes?.name || 'Sınıfsız',
      } as RewardRedemptionRecord;
    });
  }

  async updateRedemptionStatus(id: string, status: 'approved' | 'rejected' | 'delivered', note: string | null, actor: string) {
    const { data: existing, error: fetchErr } = await this.sb.from('reward_redemptions').select('*').eq('id', id).single();
    if (fetchErr || !existing) throw new Error('REDEMPTION_NOT_FOUND');
    if (existing.status === 'rejected') throw new Error('ALREADY_REJECTED');

    await this.sb
      .from('reward_redemptions')
      .update({ status, admin_note: note, updated_at: new Date().toISOString() })
      .eq('id', id);

    if (status === 'rejected') {
      await this.sb.from('point_transactions').insert({
        user_id: existing.user_id,
        delta: existing.points_spent,
        tx_type: 'reward_refund',
        reference_id: id,
        description: `Reddedilen ödül iadesi${note ? ': ' + note : ''}`,
        created_by: actor,
      });
      const { data: rw } = await this.sb.from('rewards').select('stock').eq('id', existing.reward_id).single();
      if (rw && rw.stock !== null) {
        await this.sb.from('rewards').update({ stock: rw.stock + 1 }).eq('id', existing.reward_id);
      }
    }

    await this.addAuditLog(actor, `redemption_${status}`, 'reward_redemption', id, { note });
    return { id, status };
  }

  async listEvents(filters?: { from?: string; to?: string; material?: string; classId?: string }): Promise<RecyclingEventRecord[]> {
    let q = this.sb
      .from('recycling_events')
      .select('*, profiles(full_name), classes(name)')
      .order('created_at', { ascending: false })
      .limit(500);
    if (filters?.from) q = q.gte('created_at', filters.from);
    if (filters?.to) q = q.lte('created_at', filters.to);
    if (filters?.material && ['pet', 'glass', 'metal'].includes(filters.material)) q = q.eq('material', filters.material);
    if (filters?.classId) q = q.eq('class_id', filters.classId);

    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return (data || []).map((r) => {
      const pr = (r as Record<string, unknown>).profiles as { full_name?: string } | null;
      const cl = (r as Record<string, unknown>).classes as { name?: string } | null;
      return {
        ...r,
        student_name: pr?.full_name || 'Bilinmiyor',
        class_name: cl?.name || 'Sınıfsız',
      } as RecyclingEventRecord;
    });
  }

  async addAuditLog(actor: string, action: string, entityType: string, entityId: string | null, details: Record<string, unknown>) {
    await this.sb.from('audit_logs').insert({
      actor,
      action,
      entity_type: entityType,
      entity_id: entityId,
      details,
    });
  }

  async listAuditLogs(): Promise<AuditLogRecord[]> {
    const { data, error } = await this.sb.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(200);
    if (error) throw new Error(error.message);
    return (data || []) as AuditLogRecord[];
  }

  async resetDatabase(
    actor: string,
    options?: { deleteCatalogAndClasses?: boolean }
  ): Promise<{
    deletedAuthUsers: number;
    deletedProfiles: number;
    deletedCards: number;
    deletedEvents: number;
    deletedCatalogAndClasses: boolean;
  }> {
    const deleteCatalogAndClasses = Boolean(options?.deleteCatalogAndClasses);
    const NIL_UUID = '00000000-0000-0000-0000-000000000000';

    const countTable = async (table: string) => {
      const { count } = await this.sb.from(table).select('*', { count: 'exact', head: true });
      return count || 0;
    };

    const deletedProfiles = await countTable('profiles');
    const deletedCards = await countTable('rfid_cards');
    const deletedEvents = await countTable('recycling_events');

    const deleteAllFrom = async (table: string) => {
      const { error } = await this.sb.from(table).delete().neq('id', NIL_UUID);
      if (error) throw new Error(`${table}: ${error.message}`);
    };

    await deleteAllFrom('reward_redemptions');
    await deleteAllFrom('point_transactions');
    await deleteAllFrom('user_badges');
    await deleteAllFrom('mission_progress');
    await deleteAllFrom('recycling_events');
    await deleteAllFrom('rfid_cards');
    await deleteAllFrom('profiles');
    await deleteAllFrom('audit_logs');

    if (deleteCatalogAndClasses) {
      await deleteAllFrom('rewards');
      await deleteAllFrom('missions');
      await deleteAllFrom('badges');
      await deleteAllFrom('impact_factors');
      await deleteAllFrom('classes');
    }

    let deletedAuthUsers = 0;
    let page = 1;
    while (true) {
      const { data, error } = await this.sb.auth.admin.listUsers({ page, perPage: 200 });
      if (error) throw new Error(`auth.users: ${error.message}`);
      const users = data?.users || [];
      if (users.length === 0) break;
      for (const u of users) {
        const { error: delErr } = await this.sb.auth.admin.deleteUser(u.id);
        if (delErr) throw new Error(`auth.deleteUser(${u.id}): ${delErr.message}`);
        deletedAuthUsers += 1;
      }
      if (users.length < 200) break;
      page += 1;
    }

    await this.addAuditLog(actor, 'database_reset', 'database', null, {
      deletedAuthUsers,
      deletedProfiles,
      deletedCards,
      deletedEvents,
      deleteCatalogAndClasses,
    });

    return {
      deletedAuthUsers,
      deletedProfiles,
      deletedCards,
      deletedEvents,
      deletedCatalogAndClasses: deleteCatalogAndClasses,
    };
  }
}
