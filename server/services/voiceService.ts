import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env';
import {
  TARGET_BIT_DEPTH,
  TARGET_CHANNELS,
  TARGET_SAMPLE_RATE,
  convertWavTo16kMonoWavAndPcm,
} from './audioFormat';
import { getSupabaseAdmin } from './supabaseAdmin';

export type VoiceMode = 'wemos_stream' | 'gemini_cached' | 'custom_recorded' | 'wemos_local' | 'muted';

export type VoiceClipSource = 'auto' | 'bundled' | 'gemini' | 'custom';

export type GeminiVoiceName = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

export type VoiceClipId =
  | 'ready'
  | 'card'
  | 'pet'
  | 'glass'
  | 'metal'
  | 'reject'
  | 'full'
  | 'wifi'
  | 'card_invalid'
  | 'camera_error';

export interface VoiceClipDefinition {
  id: VoiceClipId;
  enumName: string;
  arrayName: string;
  order: number;
  label: string;
  triggerHint: string;
  defaultText: string;
  bundledFileName: string;
}

export const VOICE_CLIP_DEFINITIONS: VoiceClipDefinition[] = [
  {
    id: 'ready',
    enumName: 'PROMPT_READY',
    arrayName: 'AUDIO_READY',
    order: 0,
    label: 'Sistem Hazır',
    triggerHint: 'Wi-Fi bağlandığında ve sistem başlarken çalar',
    defaultText: 'Yeşil Puan hazır. Lütfen kartınızı okutunuz.',
    bundledFileName: 'ready_7ac5fb38.mp3',
  },
  {
    id: 'card',
    enumName: 'PROMPT_CARD',
    arrayName: 'AUDIO_CARD',
    order: 1,
    label: 'Kart Okundu',
    triggerHint: 'RFID kart başarıyla okunduğunda çalar',
    defaultText: 'Kartınız okundu. Atığınız inceleniyor, lütfen bekleyiniz.',
    bundledFileName: 'card_17c9fe19.mp3',
  },
  {
    id: 'pet',
    enumName: 'PROMPT_PET',
    arrayName: 'AUDIO_PET',
    order: 2,
    label: 'PET Onaylandı',
    triggerHint: 'Plastik PET şişe doğrulandığında (GPIO13)',
    defaultText: 'Plastik şişe onaylandı. Lütfen atığınızı PET haznesine bırakınız.',
    bundledFileName: 'pet_73c3262f.mp3',
  },
  {
    id: 'glass',
    enumName: 'PROMPT_GLASS',
    arrayName: 'AUDIO_GLASS',
    order: 3,
    label: 'Cam Onaylandı',
    triggerHint: 'Cam şişe/kavanoz doğrulandığında (GPIO17)',
    defaultText: 'Cam atık onaylandı. Lütfen atığınızı cam haznesine bırakınız.',
    bundledFileName: 'glass_a5d29b70.mp3',
  },
  {
    id: 'metal',
    enumName: 'PROMPT_METAL',
    arrayName: 'AUDIO_METAL',
    order: 4,
    label: 'Metal Onaylandı',
    triggerHint: 'Metal kutu doğrulandığında (GPIO4)',
    defaultText: 'Metal kutu onaylandı. Lütfen atığınızı metal haznesine bırakınız.',
    bundledFileName: 'metal_d29a914e.mp3',
  },
  {
    id: 'reject',
    enumName: 'PROMPT_REJECT',
    arrayName: 'AUDIO_REJECT',
    order: 5,
    label: 'Atık Reddedildi',
    triggerHint: 'Uygun olmayan veya düşük güvenli atıkta çalar',
    defaultText: 'Üzgünüm, bu atık geri dönüşüm için uygun bulunmadı.',
    bundledFileName: 'reject_930b940e.mp3',
  },
  {
    id: 'full',
    enumName: 'PROMPT_FULL',
    arrayName: 'AUDIO_FULL',
    order: 6,
    label: 'Kutu Dolu / Engel',
    triggerHint: 'IR sensör engel algıladığında çalar',
    defaultText: 'Dikkat, kutu dolu görünüyor. Lütfen hazneyi boşaltınız.',
    bundledFileName: 'full_777b73cc.mp3',
  },
  {
    id: 'wifi',
    enumName: 'PROMPT_WIFI',
    arrayName: 'AUDIO_WIFI',
    order: 7,
    label: 'Wi-Fi Bağlantısı Yok',
    triggerHint: 'Wemos Wi-Fi bağlantısı koptuğunda çalar',
    defaultText: 'Kablosuz ağ bağlantısı kurulamadı. Tekrar deneniyor.',
    bundledFileName: 'wifi_7f7636c5.mp3',
  },
  {
    id: 'card_invalid',
    enumName: 'PROMPT_CARD_INVALID',
    arrayName: 'AUDIO_CARD_INVALID',
    order: 8,
    label: 'Geçersiz Kart',
    triggerHint: 'Onaylı olmayan RFID kart okutulduğunda çalar',
    defaultText: 'Kartınız sistemde kayıtlı değil. Lütfen onaylı bir kart kullanınız.',
    bundledFileName: 'card_invalid_6e017544.mp3',
  },
  {
    id: 'camera_error',
    enumName: 'PROMPT_CAMERA_ERROR',
    arrayName: 'AUDIO_CAMERA_ERROR',
    order: 9,
    label: 'Kamera / Analiz Hatası',
    triggerHint: 'Kamera görüntüsü alınamadığında veya AI hata verdiğinde',
    defaultText: 'Görüntü alınamadı veya analiz tamamlanamadı. Lütfen tekrar deneyiniz.',
    bundledFileName: 'camera_error_31f20ee4.mp3',
  },
];

export const PCM_SAMPLE_RATE = TARGET_SAMPLE_RATE;
export const PCM_CHANNELS = TARGET_CHANNELS;
export const PCM_BIT_DEPTH = TARGET_BIT_DEPTH;

export const VALID_CLIP_IDS = new Set<string>(VOICE_CLIP_DEFINITIONS.map((c) => c.id));
export const GEMINI_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
export const GEMINI_VOICES: GeminiVoiceName[] = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'];

const ALLOWED_CUSTOM_MIMES = new Map<string, string>([
  ['audio/wav', 'wav'],
  ['audio/x-wav', 'wav'],
  ['audio/wave', 'wav'],
]);

const MAX_WAV_BYTES = 5_000_000;

interface StoredClipEntry {
  text: string;
  geminiCacheKey: string | null;
  geminiFileName: string | null;
  geminiSizeBytes: number;
  geminiDurationMs: number;
  geminiUpdatedAt: string | null;
  customFileName: string | null;
  customMimeType: string | null;
  customSizeBytes: number;
  customDurationMs: number;
  customUpdatedAt: string | null;
}

interface StoredVoiceConfig {
  mode: VoiceMode;
  voice: GeminiVoiceName;
  style: string;
  volume: number;
  updatedAt: string;
  clips: Record<VoiceClipId, StoredClipEntry>;
}

interface SupabaseVoiceClipRow {
  clip_id: string;
  source: 'custom' | 'gemini';
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  sample_rate: number;
  channels: number;
  bit_depth: number;
  duration_ms: number;
  gemini_cache_key: string | null;
  prompt_text: string | null;
  updated_at: string;
}

interface SupabaseVoiceSettingsRow {
  mode: string;
  voice: string;
  style: string;
  volume: number;
  texts_json: Record<string, string> | null;
  updated_at: string;
}

export interface VoiceClipView {
  id: VoiceClipId;
  enumName: string;
  arrayName: string;
  order: number;
  label: string;
  triggerHint: string;
  text: string;
  defaultText: string;
  bundledAvailable: boolean;
  bundledFileName: string;
  bundledSizeBytes: number;
  geminiCached: boolean;
  geminiCacheStale: boolean;
  geminiSizeBytes: number;
  geminiUpdatedAt: string | null;
  customRecorded: boolean;
  customMimeType: string | null;
  customSizeBytes: number;
  customUpdatedAt: string | null;
  deviceReady: boolean;
  deviceSource: 'custom' | 'gemini' | null;
}

export interface VoiceStudioState {
  mode: VoiceMode;
  voice: GeminiVoiceName;
  style: string;
  volume: number;
  storageBackend: 'supabase' | 'local';
  storageWarning: string | null;
  geminiConfigured: boolean;
  ttsModel: string;
  pcmFormat: { sampleRate: number; channels: number; bitDepth: number };
  updatedAt: string;
  summary: {
    totalClips: number;
    bundledReadyCount: number;
    geminiReadyCount: number;
    geminiStaleCount: number;
    customReadyCount: number;
    deviceReadyCount: number;
  };
  clips: VoiceClipView[];
}

function getPaths() {
  const dataRoot = path.resolve(
    process.env.VOICE_DATA_DIR?.trim() || path.join(process.cwd(), 'data', 'voice-studio')
  );
  return {
    dataRoot,
    geminiDir: path.join(dataRoot, 'gemini'),
    customDir: path.join(dataRoot, 'custom'),
    bundledDir: path.resolve(process.cwd(), 'public', 'assets', 'aistudio'),
    configFile: path.join(dataRoot, 'config.json'),
  };
}

function ensureDirs() {
  const p = getPaths();
  fs.mkdirSync(p.geminiDir, { recursive: true });
  fs.mkdirSync(p.customDir, { recursive: true });
}

function storagePathFor(clipId: VoiceClipId, source: 'custom' | 'gemini'): string {
  return `clips/${clipId}_${source}.wav`;
}

function getVoiceBucket(): string {
  return env.supabaseVoiceBucket || 'voice-clips';
}

const MISSING_SUPABASE_SCHEMA_WARNING =
  'Supabase ses tabloları veya "voice-clips" kovası henüz oluşturulmamış. Kalıcı depolama için Supabase SQL Editor\'da supabase/migrations/20261224_voice_clips_storage.sql dosyasını çalıştırın. Şu an geçici olarak yerel disk kullanılıyor.';

interface SupabaseLikeError {
  code?: unknown;
  statusCode?: unknown;
  message?: unknown;
  details?: unknown;
}

export function isMissingSupabaseVoiceSchemaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as SupabaseLikeError;
  const code = typeof e.code === 'string' ? e.code : '';
  const msg = `${typeof e.message === 'string' ? e.message : ''} ${typeof e.details === 'string' ? e.details : ''}`;
  if (code === 'PGRST205' || code === '42P01' || code === 'PGRST204') return true;
  return /could not find the table|relation .* does not exist|schema cache|bucket not found/i.test(msg);
}

function isSupabaseStorageActive(): boolean {
  return Boolean(getSupabaseAdmin());
}

// Dedicated v1beta client for Gemini 3.8 TTS (SDK 3.x defaults to v1).
const audioAi = env.geminiApiKey
  ? new GoogleGenAI({
      apiKey: env.geminiApiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

const inFlightGenerations = new Map<VoiceClipId, Promise<{ buffer: Buffer; mimeType: string; cached: boolean }>>();

export function getClipDefinition(clipId: VoiceClipId): VoiceClipDefinition {
  const found = VOICE_CLIP_DEFINITIONS.find((c) => c.id === clipId);
  if (!found) {
    throw new Error(`Bilinmeyen anons kimliği: ${clipId}`);
  }
  return found;
}

export function getBundledClipPath(clipId: VoiceClipId): string | null {
  const def = getClipDefinition(clipId);
  const safeName = path.basename(def.bundledFileName);
  const bundledDir = getPaths().bundledDir;
  const full = path.resolve(bundledDir, safeName);
  if (!full.startsWith(bundledDir + path.sep)) return null;
  return fs.existsSync(full) ? full : null;
}

export function computeGeminiCacheKey(text: string, voice: GeminiVoiceName, style: string): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ model: GEMINI_TTS_MODEL, text: text.trim(), voice, style: style.trim(), fmt: 'pcm16_16k_mono' }))
    .digest('hex')
    .slice(0, 24);
}

export function isValidVoiceClipId(id: string): id is VoiceClipId {
  return VALID_CLIP_IDS.has(id);
}

export function normalizeCustomAudioMime(rawMime: string): { mimeType: string; ext: string } | null {
  const base = rawMime.split(';')[0].trim().toLowerCase();
  const ext = ALLOWED_CUSTOM_MIMES.get(base);
  if (!ext) return null;
  return { mimeType: 'audio/wav', ext: 'wav' };
}

function buildDefaultConfig(): StoredVoiceConfig {
  const clips = {} as Record<VoiceClipId, StoredClipEntry>;
  for (const def of VOICE_CLIP_DEFINITIONS) {
    clips[def.id] = {
      text: def.defaultText,
      geminiCacheKey: null,
      geminiFileName: null,
      geminiSizeBytes: 0,
      geminiDurationMs: 0,
      geminiUpdatedAt: null,
      customFileName: null,
      customMimeType: null,
      customSizeBytes: 0,
      customDurationMs: 0,
      customUpdatedAt: null,
    };
  }
  return {
    mode: 'wemos_stream',
    voice: 'Kore',
    style: 'Net, sıcak, anlaşılır ve güler yüzlü okul asistanı tonu; doğal Türkçe telaffuz',
    volume: 42,
    updatedAt: new Date().toISOString(),
    clips,
  };
}

function normalizeMode(raw: unknown, fallback: VoiceMode): VoiceMode {
  return raw === 'wemos_stream' ||
    raw === 'gemini_cached' ||
    raw === 'custom_recorded' ||
    raw === 'wemos_local' ||
    raw === 'muted'
    ? raw
    : fallback;
}

function readLocalConfig(): StoredVoiceConfig {
  ensureDirs();
  const { configFile } = getPaths();
  const fallback = buildDefaultConfig();
  if (!fs.existsSync(configFile)) {
    fs.writeFileSync(configFile, JSON.stringify(fallback, null, 2), 'utf8');
    return fallback;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(configFile, 'utf8')) as Partial<StoredVoiceConfig>;
    const merged: StoredVoiceConfig = {
      mode: normalizeMode(raw.mode, fallback.mode),
      voice: raw.voice && GEMINI_VOICES.includes(raw.voice) ? raw.voice : fallback.voice,
      style: typeof raw.style === 'string' && raw.style.trim() ? raw.style.trim().slice(0, 200) : fallback.style,
      volume:
        typeof raw.volume === 'number' && Number.isFinite(raw.volume)
          ? Math.max(0, Math.min(100, Math.round(raw.volume)))
          : fallback.volume,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : fallback.updatedAt,
      clips: { ...fallback.clips },
    };

    for (const def of VOICE_CLIP_DEFINITIONS) {
      const saved = raw.clips?.[def.id];
      if (!saved) continue;
      merged.clips[def.id] = {
        text: typeof saved.text === 'string' && saved.text.trim() ? saved.text.trim().slice(0, 240) : def.defaultText,
        geminiCacheKey: typeof saved.geminiCacheKey === 'string' ? saved.geminiCacheKey : null,
        geminiFileName: typeof saved.geminiFileName === 'string' ? path.basename(saved.geminiFileName) : null,
        geminiSizeBytes: typeof saved.geminiSizeBytes === 'number' ? saved.geminiSizeBytes : 0,
        geminiDurationMs: typeof saved.geminiDurationMs === 'number' ? saved.geminiDurationMs : 0,
        geminiUpdatedAt: typeof saved.geminiUpdatedAt === 'string' ? saved.geminiUpdatedAt : null,
        customFileName: typeof saved.customFileName === 'string' ? path.basename(saved.customFileName) : null,
        customMimeType: typeof saved.customMimeType === 'string' ? saved.customMimeType : null,
        customSizeBytes: typeof saved.customSizeBytes === 'number' ? saved.customSizeBytes : 0,
        customDurationMs: typeof saved.customDurationMs === 'number' ? saved.customDurationMs : 0,
        customUpdatedAt: typeof saved.customUpdatedAt === 'string' ? saved.customUpdatedAt : null,
      };
    }
    return merged;
  } catch {
    return fallback;
  }
}

function writeLocalConfig(cfg: StoredVoiceConfig) {
  ensureDirs();
  cfg.updatedAt = new Date().toISOString();
  fs.writeFileSync(getPaths().configFile, JSON.stringify(cfg, null, 2), 'utf8');
}

function safeFileInDir(dir: string, fileName: string | null): string | null {
  if (!fileName) return null;
  const safeName = path.basename(fileName);
  const full = path.resolve(dir, safeName);
  if (!full.startsWith(path.resolve(dir) + path.sep)) return null;
  return fs.existsSync(full) ? full : null;
}

async function fetchSupabaseVoiceSnapshot(): Promise<
  | { status: 'ok'; settings: SupabaseVoiceSettingsRow | null; assets: Map<string, SupabaseVoiceClipRow> }
  | { status: 'unconfigured' }
  | { status: 'schema_missing'; warning: string }
> {
  const sb = getSupabaseAdmin();
  if (!sb) return { status: 'unconfigured' };

  const [settingsRes, assetsRes] = await Promise.all([
    sb.from('voice_studio_settings').select('*').eq('id', 1).maybeSingle(),
    sb.from('voice_clip_assets').select('*'),
  ]);

  if (settingsRes.error) {
    if (isMissingSupabaseVoiceSchemaError(settingsRes.error)) {
      return { status: 'schema_missing', warning: MISSING_SUPABASE_SCHEMA_WARNING };
    }
    throw new Error(`Supabase ses ayarları okunamadı: ${settingsRes.error.message}`);
  }
  if (assetsRes.error) {
    if (isMissingSupabaseVoiceSchemaError(assetsRes.error)) {
      return { status: 'schema_missing', warning: MISSING_SUPABASE_SCHEMA_WARNING };
    }
    throw new Error(`Supabase ses kayıtları okunamadı: ${assetsRes.error.message}`);
  }

  const assets = new Map<string, SupabaseVoiceClipRow>();
  for (const row of (assetsRes.data || []) as SupabaseVoiceClipRow[]) {
    assets.set(`${row.clip_id}:${row.source}`, row);
  }
  return {
    status: 'ok',
    settings: (settingsRes.data as SupabaseVoiceSettingsRow | null) ?? null,
    assets,
  };
}

async function uploadClipToSupabase(
  clipId: VoiceClipId,
  source: 'custom' | 'gemini',
  wavBuffer: Buffer,
  durationMs: number,
  extra: { geminiCacheKey?: string | null; promptText?: string | null } = {}
): Promise<boolean> {
  const sb = getSupabaseAdmin();
  if (!sb) return false;
  const storagePath = storagePathFor(clipId, source);
  const bucket = getVoiceBucket();

  const uploadRes = await sb.storage.from(bucket).upload(storagePath, wavBuffer, {
    contentType: 'audio/wav',
    upsert: true,
    cacheControl: 'no-store',
  });
  if (uploadRes.error) {
    if (isMissingSupabaseVoiceSchemaError(uploadRes.error)) return false;
    throw new Error(`Supabase Storage yükleme hatası (${bucket}/${storagePath}): ${uploadRes.error.message}`);
  }

  const upsertRes = await sb.from('voice_clip_assets').upsert(
    {
      clip_id: clipId,
      source,
      storage_path: storagePath,
      mime_type: 'audio/wav',
      size_bytes: wavBuffer.length,
      sample_rate: PCM_SAMPLE_RATE,
      channels: PCM_CHANNELS,
      bit_depth: PCM_BIT_DEPTH,
      duration_ms: durationMs,
      gemini_cache_key: extra.geminiCacheKey ?? null,
      prompt_text: extra.promptText ?? null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'clip_id,source' }
  );
  if (upsertRes.error) {
    if (isMissingSupabaseVoiceSchemaError(upsertRes.error)) return false;
    throw new Error(`Supabase ses meta kaydı hatası: ${upsertRes.error.message}`);
  }
  return true;
}

async function downloadClipFromSupabase(
  clipId: VoiceClipId,
  source: 'custom' | 'gemini'
): Promise<{ status: 'ok'; buffer: Buffer } | { status: 'missing' } | { status: 'schema_missing' }> {
  const sb = getSupabaseAdmin();
  if (!sb) return { status: 'schema_missing' };

  const metaRes = await sb
    .from('voice_clip_assets')
    .select('storage_path')
    .eq('clip_id', clipId)
    .eq('source', source)
    .maybeSingle();

  if (metaRes.error) {
    if (isMissingSupabaseVoiceSchemaError(metaRes.error)) return { status: 'schema_missing' };
    throw new Error(`Supabase ses meta sorgusu hatası: ${metaRes.error.message}`);
  }
  if (!metaRes.data?.storage_path) return { status: 'missing' };

  const dlRes = await sb.storage.from(getVoiceBucket()).download(metaRes.data.storage_path);
  if (dlRes.error) {
    if (isMissingSupabaseVoiceSchemaError(dlRes.error)) return { status: 'schema_missing' };
    const msg = dlRes.error.message || '';
    if (msg.toLowerCase().includes('not found') || msg.includes('404')) return { status: 'missing' };
    throw new Error(`Supabase Storage indirme hatası: ${msg}`);
  }
  if (!dlRes.data) return { status: 'missing' };
  const arr = await dlRes.data.arrayBuffer();
  return { status: 'ok', buffer: Buffer.from(arr) };
}

async function deleteClipFromSupabase(clipId: VoiceClipId, source: 'custom' | 'gemini'): Promise<void> {
  const sb = getSupabaseAdmin();
  if (!sb) return;
  const storagePath = storagePathFor(clipId, source);
  const bucket = getVoiceBucket();

  const rmRes = await sb.storage.from(bucket).remove([storagePath]);
  if (rmRes.error) {
    if (isMissingSupabaseVoiceSchemaError(rmRes.error)) return;
    if (!rmRes.error.message.toLowerCase().includes('not found')) {
      throw new Error(`Supabase Storage silme hatası: ${rmRes.error.message}`);
    }
  }
  const delRes = await sb
    .from('voice_clip_assets')
    .delete()
    .eq('clip_id', clipId)
    .eq('source', source);
  if (delRes.error) {
    if (isMissingSupabaseVoiceSchemaError(delRes.error)) return;
    throw new Error(`Supabase ses meta silme hatası: ${delRes.error.message}`);
  }
}

async function persistSettingsToSupabase(cfg: StoredVoiceConfig): Promise<void> {
  const sb = getSupabaseAdmin();
  if (!sb) return;
  const textsJson: Record<string, string> = {};
  for (const def of VOICE_CLIP_DEFINITIONS) {
    textsJson[def.id] = cfg.clips[def.id].text;
  }
  const { error } = await sb.from('voice_studio_settings').upsert(
    {
      id: 1,
      mode: cfg.mode,
      voice: cfg.voice,
      style: cfg.style,
      volume: cfg.volume,
      texts_json: textsJson,
      updated_at: cfg.updatedAt,
    },
    { onConflict: 'id' }
  );
  if (error) {
    if (isMissingSupabaseVoiceSchemaError(error)) return;
    throw new Error(`Supabase ses ayarları kaydedilemedi: ${error.message}`);
  }
}

async function loadEffectiveConfig(): Promise<{
  cfg: StoredVoiceConfig;
  storageBackend: 'supabase' | 'local';
  storageWarning: string | null;
  supabaseAssets: Map<string, SupabaseVoiceClipRow> | null;
}> {
  const cfg = readLocalConfig();
  const snap = await fetchSupabaseVoiceSnapshot();
  if (snap.status !== 'ok') {
    return {
      cfg,
      storageBackend: 'local',
      storageWarning: snap.status === 'schema_missing' ? snap.warning : null,
      supabaseAssets: null,
    };
  }

  if (snap.settings) {
    cfg.mode = normalizeMode(snap.settings.mode, cfg.mode);
    if (GEMINI_VOICES.includes(snap.settings.voice as GeminiVoiceName)) {
      cfg.voice = snap.settings.voice as GeminiVoiceName;
    }
    if (typeof snap.settings.style === 'string' && snap.settings.style.trim()) {
      cfg.style = snap.settings.style.trim().slice(0, 200);
    }
    if (typeof snap.settings.volume === 'number' && Number.isFinite(snap.settings.volume)) {
      cfg.volume = Math.max(0, Math.min(100, Math.round(snap.settings.volume)));
    }
    if (snap.settings.texts_json && typeof snap.settings.texts_json === 'object') {
      for (const def of VOICE_CLIP_DEFINITIONS) {
        const t = snap.settings.texts_json[def.id];
        if (typeof t === 'string' && t.trim()) {
          cfg.clips[def.id].text = t.trim().slice(0, 240);
        }
      }
    }
    cfg.updatedAt = snap.settings.updated_at || cfg.updatedAt;
  }

  return { cfg, storageBackend: 'supabase', storageWarning: null, supabaseAssets: snap.assets };
}

export async function getVoiceStudioState(): Promise<VoiceStudioState> {
  const { cfg, storageBackend, storageWarning, supabaseAssets } = await loadEffectiveConfig();
  const { geminiDir, customDir } = getPaths();

  let bundledReadyCount = 0;
  let geminiReadyCount = 0;
  let geminiStaleCount = 0;
  let customReadyCount = 0;
  let deviceReadyCount = 0;

  const clips: VoiceClipView[] = VOICE_CLIP_DEFINITIONS.map((def) => {
    const entry = cfg.clips[def.id];
    const expectedKey = computeGeminiCacheKey(entry.text, cfg.voice, cfg.style);
    const bundledPath = getBundledClipPath(def.id);
    const bundledAvailable = Boolean(bundledPath);

    let geminiCached = false;
    let geminiCacheStale = false;
    let geminiSizeBytes = 0;
    let geminiUpdatedAt: string | null = null;

    let customRecorded = false;
    let customMimeType: string | null = null;
    let customSizeBytes = 0;
    let customUpdatedAt: string | null = null;

    if (storageBackend === 'supabase' && supabaseAssets) {
      const gRow = supabaseAssets.get(`${def.id}:gemini`);
      if (gRow) {
        geminiCached = true;
        geminiCacheStale = gRow.gemini_cache_key !== expectedKey;
        geminiSizeBytes = gRow.size_bytes;
        geminiUpdatedAt = gRow.updated_at;
      }
      const cRow = supabaseAssets.get(`${def.id}:custom`);
      if (cRow) {
        customRecorded = true;
        customMimeType = cRow.mime_type || 'audio/wav';
        customSizeBytes = cRow.size_bytes;
        customUpdatedAt = cRow.updated_at;
      }
    } else {
      const geminiPath = safeFileInDir(geminiDir, entry.geminiFileName);
      geminiCached = Boolean(geminiPath);
      geminiCacheStale = geminiCached && entry.geminiCacheKey !== expectedKey;
      geminiSizeBytes = geminiPath ? fs.statSync(geminiPath).size : 0;
      geminiUpdatedAt = entry.geminiUpdatedAt;

      const customPath = safeFileInDir(customDir, entry.customFileName);
      customRecorded = Boolean(customPath);
      customMimeType = entry.customMimeType;
      customSizeBytes = customPath ? fs.statSync(customPath).size : 0;
      customUpdatedAt = entry.customUpdatedAt;
    }

    const deviceSource: 'custom' | 'gemini' | null = customRecorded
      ? 'custom'
      : geminiCached
        ? 'gemini'
        : null;
    const deviceReady = deviceSource !== null;

    if (bundledAvailable) bundledReadyCount++;
    if (geminiCached && !geminiCacheStale) geminiReadyCount++;
    if (geminiCacheStale) geminiStaleCount++;
    if (customRecorded) customReadyCount++;
    if (deviceReady) deviceReadyCount++;

    return {
      id: def.id,
      enumName: def.enumName,
      arrayName: def.arrayName,
      order: def.order,
      label: def.label,
      triggerHint: def.triggerHint,
      text: entry.text,
      defaultText: def.defaultText,
      bundledAvailable,
      bundledFileName: def.bundledFileName,
      bundledSizeBytes: bundledPath ? fs.statSync(bundledPath).size : 0,
      geminiCached,
      geminiCacheStale,
      geminiSizeBytes,
      geminiUpdatedAt,
      customRecorded,
      customMimeType,
      customSizeBytes,
      customUpdatedAt,
      deviceReady,
      deviceSource,
    };
  });

  return {
    mode: cfg.mode,
    voice: cfg.voice,
    style: cfg.style,
    volume: cfg.volume,
    storageBackend,
    storageWarning,
    geminiConfigured: Boolean(env.geminiApiKey),
    ttsModel: GEMINI_TTS_MODEL,
    pcmFormat: {
      sampleRate: PCM_SAMPLE_RATE,
      channels: PCM_CHANNELS,
      bitDepth: PCM_BIT_DEPTH,
    },
    updatedAt: cfg.updatedAt,
    summary: {
      totalClips: VOICE_CLIP_DEFINITIONS.length,
      bundledReadyCount,
      geminiReadyCount,
      geminiStaleCount,
      customReadyCount,
      deviceReadyCount,
    },
    clips,
  };
}

export async function updateVoiceConfig(patch: {
  mode?: VoiceMode;
  voice?: GeminiVoiceName;
  style?: string;
  volume?: number;
  texts?: Partial<Record<VoiceClipId, string>>;
}): Promise<VoiceStudioState> {
  const { cfg } = await loadEffectiveConfig();
  if (patch.mode) cfg.mode = patch.mode;
  if (patch.voice && GEMINI_VOICES.includes(patch.voice)) cfg.voice = patch.voice;
  if (typeof patch.style === 'string' && patch.style.trim()) {
    cfg.style = patch.style.trim().slice(0, 200);
  }
  if (typeof patch.volume === 'number' && Number.isFinite(patch.volume)) {
    cfg.volume = Math.max(0, Math.min(100, Math.round(patch.volume)));
  }
  if (patch.texts) {
    for (const [k, v] of Object.entries(patch.texts)) {
      if (isValidVoiceClipId(k) && typeof v === 'string' && v.trim()) {
        cfg.clips[k].text = v.trim().slice(0, 240);
      }
    }
  }
  writeLocalConfig(cfg);
  await persistSettingsToSupabase(cfg);
  return getVoiceStudioState();
}

export async function resetVoiceTextsToDefault(): Promise<VoiceStudioState> {
  const { cfg } = await loadEffectiveConfig();
  for (const def of VOICE_CLIP_DEFINITIONS) {
    cfg.clips[def.id].text = def.defaultText;
  }
  writeLocalConfig(cfg);
  await persistSettingsToSupabase(cfg);
  return getVoiceStudioState();
}

function parseTtsError(err: unknown): { status: number; code: string; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      code: 'GEMINI_RATE_LIMIT',
      message: 'Gemini TTS kota/hız sınırı aşıldı (429). Biraz bekleyip tekrar deneyin.',
    };
  }
  if (raw.includes('403') || raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID')) {
    return {
      status: 502,
      code: 'GEMINI_AUTH_ERROR',
      message: 'Sunucu Gemini API anahtarı geçersiz veya yetkisiz. Ortam değişkenlerini kontrol edin.',
    };
  }
  return {
    status: 502,
    code: 'GEMINI_TTS_ERROR',
    message: `Gemini TTS ses üretme hatası: ${raw.slice(0, 180)}`,
  };
}

async function readStoredClipWav(
  clipId: VoiceClipId,
  source: 'custom' | 'gemini'
): Promise<Buffer | null> {
  if (isSupabaseStorageActive()) {
    const res = await downloadClipFromSupabase(clipId, source);
    if (res.status === 'ok') return res.buffer;
    if (res.status === 'missing') return null;
    // Only fall back to local disk when Supabase schema/bucket has not been migrated yet.
  }
  const cfg = readLocalConfig();
  const entry = cfg.clips[clipId];
  const { geminiDir, customDir } = getPaths();
  const filePath =
    source === 'custom'
      ? safeFileInDir(customDir, entry.customFileName)
      : safeFileInDir(geminiDir, entry.geminiFileName);
  if (!filePath) return null;
  return fs.readFileSync(filePath);
}

export async function getOrGenerateGeminiClip(
  clipId: VoiceClipId,
  forceRegenerate = false
): Promise<
  | { ok: true; buffer: Buffer; mimeType: string; cached: boolean; sizeBytes: number }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const { cfg, storageBackend, supabaseAssets } = await loadEffectiveConfig();
  const entry = cfg.clips[clipId];
  const expectedKey = computeGeminiCacheKey(entry.text, cfg.voice, cfg.style);

  // Return cached 16 kHz mono 16-bit WAV when key matches (zero Gemini API call).
  if (!forceRegenerate) {
    if (storageBackend === 'supabase' && supabaseAssets) {
      const row = supabaseAssets.get(`${clipId}:gemini`);
      if (row && row.gemini_cache_key === expectedKey) {
        try {
          const existing = await downloadClipFromSupabase(clipId, 'gemini');
          if (existing.status === 'ok') {
            const converted = convertWavTo16kMonoWavAndPcm(existing.buffer);
            return {
              ok: true,
              buffer: converted.wav,
              mimeType: 'audio/wav',
              cached: true,
              sizeBytes: converted.wav.length,
            };
          }
        } catch (err) {
          return {
            ok: false,
            statusCode: 502,
            errorCode: 'SUPABASE_DOWNLOAD_FAILED',
            message: err instanceof Error ? err.message : 'Supabase ses dosyası okunamadı.',
          };
        }
      }
    } else {
      const existingPath = safeFileInDir(getPaths().geminiDir, entry.geminiFileName);
      if (existingPath && entry.geminiCacheKey === expectedKey) {
        const rawWav = fs.readFileSync(existingPath);
        const converted = convertWavTo16kMonoWavAndPcm(rawWav);
        return {
          ok: true,
          buffer: converted.wav,
          mimeType: 'audio/wav',
          cached: true,
          sizeBytes: converted.wav.length,
        };
      }
    }
  }

  if (!audioAi) {
    return {
      ok: false,
      statusCode: 503,
      errorCode: 'GEMINI_KEY_MISSING',
      message: 'Sunucuda GEMINI_API_KEY tanımlı değil; Gemini ses üretimi yapılamadı.',
    };
  }

  const running = inFlightGenerations.get(clipId);
  if (running && !forceRegenerate) {
    const result = await running;
    return { ok: true, ...result, sizeBytes: result.buffer.length };
  }

  const work = (async () => {
    const interaction = await audioAi.interactions.create({
      model: GEMINI_TTS_MODEL,
      input: [
        {
          type: 'text',
          text: entry.text,
          annotations: [
            {
              type: 'speech_metadata',
              style: cfg.style,
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            language: 'tr-TR',
            voice: cfg.voice,
          },
        ],
      },
      store: false,
    });

    const audio = interaction.output_audio;
    if (!audio?.data) {
      throw new Error('Gemini TTS boş ses verisi döndürdü.');
    }

    // Gemini 3.8 TTS returns RIFF/WAVE (24 kHz mono 16-bit).
    // Truly resample with anti-aliasing filter to canonical 16 kHz mono 16-bit WAV (no ffmpeg needed).
    const rawWavBuffer = Buffer.from(audio.data, 'base64');
    const converted = convertWavTo16kMonoWavAndPcm(rawWavBuffer);
    if (converted.pcm.length < 2) {
      throw new Error('Dönüştürülen Gemini ses verisi boş.');
    }

    await uploadClipToSupabase(clipId, 'gemini', converted.wav, converted.durationMs, {
      geminiCacheKey: expectedKey,
      promptText: entry.text,
    });

    ensureDirs();
    const fileName = `${clipId}.wav`;
    fs.writeFileSync(path.join(getPaths().geminiDir, fileName), converted.wav);

    const freshCfg = readLocalConfig();
    freshCfg.clips[clipId].geminiCacheKey = expectedKey;
    freshCfg.clips[clipId].geminiFileName = fileName;
    freshCfg.clips[clipId].geminiSizeBytes = converted.wav.length;
    freshCfg.clips[clipId].geminiDurationMs = converted.durationMs;
    freshCfg.clips[clipId].geminiUpdatedAt = new Date().toISOString();
    writeLocalConfig(freshCfg);

    return { buffer: converted.wav, mimeType: 'audio/wav', cached: false };
  })();

  inFlightGenerations.set(clipId, work);
  try {
    const result = await work;
    return { ok: true, ...result, sizeBytes: result.buffer.length };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('Supabase')) {
      return { ok: false, statusCode: 502, errorCode: 'SUPABASE_STORAGE_ERROR', message: msg };
    }
    const parsed = parseTtsError(err);
    return { ok: false, statusCode: parsed.status, errorCode: parsed.code, message: parsed.message };
  } finally {
    inFlightGenerations.delete(clipId);
  }
}

export async function saveCustomClipAudio(
  clipId: VoiceClipId,
  base64Data: string,
  rawMimeType: string
): Promise<
  | { ok: true; state: VoiceStudioState; durationMs: number; sizeBytes: number }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const mimeInfo = normalizeCustomAudioMime(rawMimeType);
  if (!mimeInfo) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: 'INVALID_AUDIO_MIME',
      message: 'Sunucu yalnızca 16 kHz mono 16-bit WAV kabul eder. Dosya tarayıcıda WAV formatına dönüştürülmelidir.',
    };
  }

  const cleanBase64 = base64Data.replace(/^data:audio\/[a-zA-Z0-9.+;= -]+;base64,/, '').trim();
  const rawBuffer = Buffer.from(cleanBase64, 'base64');
  if (rawBuffer.length < 46) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: 'AUDIO_TOO_SMALL',
      message: 'Ses dosyası çok kısa veya geçersiz. Lütfen tekrar yükleyin/kaydedin.',
    };
  }
  if (rawBuffer.length > MAX_WAV_BYTES) {
    return {
      ok: false,
      statusCode: 413,
      errorCode: 'AUDIO_TOO_LARGE',
      message: 'WAV dosyası en fazla 5 MB olabilir.',
    };
  }

  let converted;
  try {
    // Verify real RIFF/WAVE payload and truly normalize/resample to 16 kHz mono 16-bit LE WAV.
    converted = convertWavTo16kMonoWavAndPcm(rawBuffer);
  } catch (err) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: 'INVALID_WAV_CONTENT',
      message: err instanceof Error ? err.message : 'Geçersiz WAV içeriği.',
    };
  }

  if (converted.pcm.length < 2) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: 'AUDIO_EMPTY',
      message: 'Ses dosyası boş görünüyor.',
    };
  }

  try {
    const cfg = readLocalConfig();
    await uploadClipToSupabase(clipId, 'custom', converted.wav, converted.durationMs, {
      promptText: cfg.clips[clipId].text,
    });

    ensureDirs();
    const oldPath = safeFileInDir(getPaths().customDir, cfg.clips[clipId].customFileName);
    if (oldPath && path.basename(oldPath) !== `${clipId}.wav`) {
      fs.unlinkSync(oldPath);
    }

    const fileName = `${clipId}.wav`;
    fs.writeFileSync(path.join(getPaths().customDir, fileName), converted.wav);

    cfg.clips[clipId].customFileName = fileName;
    cfg.clips[clipId].customMimeType = 'audio/wav';
    cfg.clips[clipId].customSizeBytes = converted.wav.length;
    cfg.clips[clipId].customDurationMs = converted.durationMs;
    cfg.clips[clipId].customUpdatedAt = new Date().toISOString();
    writeLocalConfig(cfg);

    const state = await getVoiceStudioState();
    return { ok: true, state, durationMs: converted.durationMs, sizeBytes: converted.wav.length };
  } catch (err) {
    return {
      ok: false,
      statusCode: 502,
      errorCode: 'STORAGE_SAVE_FAILED',
      message: err instanceof Error ? err.message : 'Ses dosyası kaydedilemedi.',
    };
  }
}

export async function deleteCustomClipAudio(clipId: VoiceClipId): Promise<VoiceStudioState> {
  await deleteClipFromSupabase(clipId, 'custom');
  const cfg = readLocalConfig();
  const oldPath = safeFileInDir(getPaths().customDir, cfg.clips[clipId].customFileName);
  if (oldPath) {
    fs.unlinkSync(oldPath);
  }
  cfg.clips[clipId].customFileName = null;
  cfg.clips[clipId].customMimeType = null;
  cfg.clips[clipId].customSizeBytes = 0;
  cfg.clips[clipId].customDurationMs = 0;
  cfg.clips[clipId].customUpdatedAt = null;
  writeLocalConfig(cfg);
  return getVoiceStudioState();
}

export async function deleteGeminiClipCache(clipId: VoiceClipId): Promise<VoiceStudioState> {
  await deleteClipFromSupabase(clipId, 'gemini');
  const cfg = readLocalConfig();
  const oldPath = safeFileInDir(getPaths().geminiDir, cfg.clips[clipId].geminiFileName);
  if (oldPath) {
    fs.unlinkSync(oldPath);
  }
  cfg.clips[clipId].geminiCacheKey = null;
  cfg.clips[clipId].geminiFileName = null;
  cfg.clips[clipId].geminiSizeBytes = 0;
  cfg.clips[clipId].geminiDurationMs = 0;
  cfg.clips[clipId].geminiUpdatedAt = null;
  writeLocalConfig(cfg);
  return getVoiceStudioState();
}

export async function resolveClipAudioForPlayback(
  clipId: VoiceClipId,
  source: VoiceClipSource
): Promise<
  | { ok: true; buffer: Buffer; mimeType: string; cached: boolean; source: 'bundled' | 'gemini' | 'custom' }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const { cfg } = await loadEffectiveConfig();

  const tryRead = async (src: 'custom' | 'gemini') => {
    try {
      const buf = await readStoredClipWav(clipId, src);
      if (!buf) return null;
      return { ok: true as const, buffer: buf, mimeType: 'audio/wav', cached: true, source: src };
    } catch (err) {
      return {
        ok: false as const,
        statusCode: 502,
        errorCode: 'SUPABASE_DOWNLOAD_FAILED',
        message: err instanceof Error ? err.message : 'Ses dosyası okunamadı.',
      };
    }
  };

  if (source === 'bundled') {
    const p = getBundledClipPath(clipId);
    if (!p) {
      return {
        ok: false,
        statusCode: 404,
        errorCode: 'BUNDLED_CLIP_NOT_FOUND',
        message: 'Bu anons için yüklenmiş varsayılan MP3 dosyası bulunamadı.',
      };
    }
    return {
      ok: true,
      buffer: fs.readFileSync(p),
      mimeType: 'audio/mpeg',
      cached: true,
      source: 'bundled',
    };
  }

  if (source === 'custom') {
    const custom = await tryRead('custom');
    if (!custom) {
      return {
        ok: false,
        statusCode: 404,
        errorCode: 'CUSTOM_CLIP_NOT_FOUND',
        message: 'Bu anons için henüz yüklenmiş/kaydedilmiş WAV bulunamadı.',
      };
    }
    return custom;
  }

  if (source === 'gemini') {
    const gemini = await tryRead('gemini');
    if (!gemini) {
      return {
        ok: false,
        statusCode: 404,
        errorCode: 'GEMINI_CLIP_NOT_READY',
        message: 'Gemini önbellek dosyası henüz oluşturulmadı.',
      };
    }
    return gemini;
  }

  // source === 'auto'
  if (cfg.mode === 'gemini_cached') {
    const gen = await getOrGenerateGeminiClip(clipId, false);
    if (!gen.ok) return gen;
    return {
      ok: true,
      buffer: gen.buffer,
      mimeType: gen.mimeType,
      cached: gen.cached,
      source: 'gemini',
    };
  }

  const custom = await tryRead('custom');
  if (custom) return custom;

  const gemini = await tryRead('gemini');
  if (gemini) return gemini;

  const bundledPath = getBundledClipPath(clipId);
  if (bundledPath) {
    return {
      ok: true,
      buffer: fs.readFileSync(bundledPath),
      mimeType: 'audio/mpeg',
      cached: true,
      source: 'bundled',
    };
  }

  return {
    ok: false,
    statusCode: 404,
    errorCode: 'CLIP_NOT_FOUND',
    message: 'Bu anons için oynatılabilir bir ses dosyası bulunamadı.',
  };
}

/**
 * Resolves a stored clip (custom uploaded/recorded WAV or Gemini WAV) and returns
 * canonical headerless raw PCM (16000 Hz, mono, signed 16-bit little-endian).
 * Zero ffmpeg dependency. Returns 404 when no clip has been saved/generated.
 */
export async function resolveDeviceClipPcm(
  clipId: VoiceClipId
): Promise<
  | {
      ok: true;
      buffer: Buffer;
      source: 'custom' | 'gemini';
      sampleRate: number;
      channels: number;
      bitDepth: number;
      durationMs: number;
    }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const candidates: Array<'custom' | 'gemini'> = ['custom', 'gemini'];
  for (const source of candidates) {
    let wavBuf: Buffer | null = null;
    try {
      wavBuf = await readStoredClipWav(clipId, source);
    } catch (err) {
      return {
        ok: false,
        statusCode: 502,
        errorCode: 'STORAGE_READ_ERROR',
        message: err instanceof Error ? err.message : 'Ses deposu okunamadı.',
      };
    }
    if (!wavBuf) continue;

    try {
      const converted = convertWavTo16kMonoWavAndPcm(wavBuf);
      return {
        ok: true,
        buffer: converted.pcm,
        source,
        sampleRate: converted.sampleRate,
        channels: converted.channels,
        bitDepth: converted.bitDepth,
        durationMs: converted.durationMs,
      };
    } catch (err) {
      return {
        ok: false,
        statusCode: 500,
        errorCode: 'INVALID_STORED_WAV',
        message: err instanceof Error ? err.message : 'Kayıtlı WAV dosyası geçersiz.',
      };
    }
  }

  return {
    ok: false,
    statusCode: 404,
    errorCode: 'CLIP_NOT_FOUND',
    message: `Cihaz için '${clipId}' klibi bulunamadı. Yönetici Ses Stüdyosundan yükleyin veya Gemini ile üretin.`,
  };
}

export async function getOrConvertClipPcm(
  clipId: VoiceClipId,
  source: VoiceClipSource = 'auto'
): Promise<
  | {
      ok: true;
      buffer: Buffer;
      source: 'gemini' | 'custom';
      cached: boolean;
      sampleRate: number;
      channels: number;
      bitDepth: number;
      durationMs: number;
    }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  if (source === 'auto') {
    const dev = await resolveDeviceClipPcm(clipId);
    if (!dev.ok) return dev;
    return { ...dev, cached: true };
  }

  if (source === 'bundled') {
    return {
      ok: false,
      statusCode: 400,
      errorCode: 'BUNDLED_MP3_REQUIRES_BROWSER_WAV',
      message: 'Varsayılan MP3 dosyaları tarayıcıda Web Audio API ile 16 kHz mono WAV formatına çevrilip yüklenmelidir.',
    };
  }

  let wavBuf: Buffer | null = null;
  try {
    wavBuf = await readStoredClipWav(clipId, source);
  } catch (err) {
    return {
      ok: false,
      statusCode: 502,
      errorCode: 'STORAGE_READ_ERROR',
      message: err instanceof Error ? err.message : 'Ses deposu okunamadı.',
    };
  }

  if (!wavBuf) {
    return {
      ok: false,
      statusCode: 404,
      errorCode: 'CLIP_NOT_FOUND',
      message: `İstenen '${clipId}' (${source}) sesi bulunamadı.`,
    };
  }

  try {
    const converted = convertWavTo16kMonoWavAndPcm(wavBuf);
    return {
      ok: true,
      buffer: converted.pcm,
      source,
      cached: true,
      sampleRate: converted.sampleRate,
      channels: converted.channels,
      bitDepth: converted.bitDepth,
      durationMs: converted.durationMs,
    };
  } catch (err) {
    return {
      ok: false,
      statusCode: 500,
      errorCode: 'INVALID_STORED_WAV',
      message: err instanceof Error ? err.message : 'Kayıtlı WAV dosyası çözümlenemedi.',
    };
  }
}
