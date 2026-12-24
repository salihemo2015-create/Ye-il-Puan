import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env';

const execFileAsync = promisify(execFile);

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

export const PCM_SAMPLE_RATE = 16000;
export const PCM_CHANNELS = 1;
export const PCM_BIT_DEPTH = 16;

export const VALID_CLIP_IDS = new Set<string>(VOICE_CLIP_DEFINITIONS.map((c) => c.id));
export const GEMINI_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
export const GEMINI_VOICES: GeminiVoiceName[] = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'];

const ALLOWED_CUSTOM_MIMES = new Map<string, string>([
  ['audio/webm', 'webm'],
  ['audio/wav', 'wav'],
  ['audio/x-wav', 'wav'],
  ['audio/wave', 'wav'],
  ['audio/mpeg', 'mp3'],
  ['audio/mp3', 'mp3'],
  ['audio/ogg', 'ogg'],
  ['audio/mp4', 'm4a'],
  ['audio/aac', 'm4a'],
]);

interface StoredClipEntry {
  text: string;
  geminiCacheKey: string | null;
  geminiFileName: string | null;
  geminiSizeBytes: number;
  geminiUpdatedAt: string | null;
  customFileName: string | null;
  customMimeType: string | null;
  customSizeBytes: number;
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
}

export interface VoiceStudioState {
  mode: VoiceMode;
  voice: GeminiVoiceName;
  style: string;
  volume: number;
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
  };
  clips: VoiceClipView[];
}

const DATA_ROOT = path.resolve(process.cwd(), 'data', 'voice-studio');
const GEMINI_DIR = path.join(DATA_ROOT, 'gemini');
const CUSTOM_DIR = path.join(DATA_ROOT, 'custom');
const PCM_CACHE_DIR = path.join(DATA_ROOT, 'pcm');
const BUNDLED_DIR = path.resolve(process.cwd(), 'public', 'assets', 'aistudio');
const CONFIG_FILE = path.join(DATA_ROOT, 'config.json');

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

function ensureDirs() {
  fs.mkdirSync(GEMINI_DIR, { recursive: true });
  fs.mkdirSync(CUSTOM_DIR, { recursive: true });
  fs.mkdirSync(PCM_CACHE_DIR, { recursive: true });
}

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
  const full = path.join(BUNDLED_DIR, safeName);
  return fs.existsSync(full) ? full : null;
}

export function computeGeminiCacheKey(text: string, voice: GeminiVoiceName, style: string): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ model: GEMINI_TTS_MODEL, text: text.trim(), voice, style: style.trim() }))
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
  const canonical = base === 'audio/x-wav' || base === 'audio/wave' ? 'audio/wav' : base === 'audio/mp3' ? 'audio/mpeg' : base;
  return { mimeType: canonical, ext };
}

function buildDefaultConfig(): StoredVoiceConfig {
  const clips = {} as Record<VoiceClipId, StoredClipEntry>;
  for (const def of VOICE_CLIP_DEFINITIONS) {
    clips[def.id] = {
      text: def.defaultText,
      geminiCacheKey: null,
      geminiFileName: null,
      geminiSizeBytes: 0,
      geminiUpdatedAt: null,
      customFileName: null,
      customMimeType: null,
      customSizeBytes: 0,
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

function readConfig(): StoredVoiceConfig {
  ensureDirs();
  const fallback = buildDefaultConfig();
  if (!fs.existsSync(CONFIG_FILE)) {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(fallback, null, 2), 'utf8');
    return fallback;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) as Partial<StoredVoiceConfig>;
    const merged: StoredVoiceConfig = {
      mode:
        raw.mode === 'wemos_stream' ||
        raw.mode === 'gemini_cached' ||
        raw.mode === 'custom_recorded' ||
        raw.mode === 'wemos_local' ||
        raw.mode === 'muted'
          ? raw.mode
          : fallback.mode,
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
        geminiUpdatedAt: typeof saved.geminiUpdatedAt === 'string' ? saved.geminiUpdatedAt : null,
        customFileName: typeof saved.customFileName === 'string' ? path.basename(saved.customFileName) : null,
        customMimeType: typeof saved.customMimeType === 'string' ? saved.customMimeType : null,
        customSizeBytes: typeof saved.customSizeBytes === 'number' ? saved.customSizeBytes : 0,
        customUpdatedAt: typeof saved.customUpdatedAt === 'string' ? saved.customUpdatedAt : null,
      };
    }
    return merged;
  } catch {
    return fallback;
  }
}

function writeConfig(cfg: StoredVoiceConfig) {
  ensureDirs();
  cfg.updatedAt = new Date().toISOString();
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
}

function fileExistsSafe(dir: string, name: string | null): string | null {
  if (!name) return null;
  const safeName = path.basename(name);
  const full = path.join(dir, safeName);
  return fs.existsSync(full) ? full : null;
}

export function getVoiceStudioState(): VoiceStudioState {
  const cfg = readConfig();
  let bundledReadyCount = 0;
  let geminiReadyCount = 0;
  let geminiStaleCount = 0;
  let customReadyCount = 0;

  const clips: VoiceClipView[] = VOICE_CLIP_DEFINITIONS.map((def) => {
    const entry = cfg.clips[def.id];
    const expectedKey = computeGeminiCacheKey(entry.text, cfg.voice, cfg.style);
    const bundledPath = getBundledClipPath(def.id);
    const bundledAvailable = Boolean(bundledPath);
    const geminiPath = fileExistsSafe(GEMINI_DIR, entry.geminiFileName);
    const geminiCached = Boolean(geminiPath);
    const geminiCacheStale = geminiCached && entry.geminiCacheKey !== expectedKey;
    const customPath = fileExistsSafe(CUSTOM_DIR, entry.customFileName);
    const customRecorded = Boolean(customPath);

    if (bundledAvailable) bundledReadyCount++;
    if (geminiCached && !geminiCacheStale) geminiReadyCount++;
    if (geminiCacheStale) geminiStaleCount++;
    if (customRecorded) customReadyCount++;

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
      geminiSizeBytes: geminiPath ? fs.statSync(geminiPath).size : 0,
      geminiUpdatedAt: entry.geminiUpdatedAt,
      customRecorded,
      customMimeType: entry.customMimeType,
      customSizeBytes: customPath ? fs.statSync(customPath).size : 0,
      customUpdatedAt: entry.customUpdatedAt,
    };
  });

  return {
    mode: cfg.mode,
    voice: cfg.voice,
    style: cfg.style,
    volume: cfg.volume,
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
    },
    clips,
  };
}

export function updateVoiceConfig(patch: {
  mode?: VoiceMode;
  voice?: GeminiVoiceName;
  style?: string;
  volume?: number;
  texts?: Partial<Record<VoiceClipId, string>>;
}): VoiceStudioState {
  const cfg = readConfig();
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
  writeConfig(cfg);
  return getVoiceStudioState();
}

export function resetVoiceTextsToDefault(): VoiceStudioState {
  const cfg = readConfig();
  for (const def of VOICE_CLIP_DEFINITIONS) {
    cfg.clips[def.id].text = def.defaultText;
  }
  writeConfig(cfg);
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
      message: 'Sunucu Gemini API anahtarı geçersiz veya yetkisiz. Settings > Secrets alanını kontrol edin.',
    };
  }
  return {
    status: 502,
    code: 'GEMINI_TTS_ERROR',
    message: `Gemini TTS ses üretme hatası: ${raw.slice(0, 180)}`,
  };
}

export async function getOrGenerateGeminiClip(
  clipId: VoiceClipId,
  forceRegenerate = false
): Promise<
  | { ok: true; buffer: Buffer; mimeType: string; cached: boolean; sizeBytes: number }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const cfg = readConfig();
  const entry = cfg.clips[clipId];
  const expectedKey = computeGeminiCacheKey(entry.text, cfg.voice, cfg.style);
  const existingPath = fileExistsSafe(GEMINI_DIR, entry.geminiFileName);

  // Return cached WAV immediately with zero API calls when key matches.
  if (!forceRegenerate && existingPath && entry.geminiCacheKey === expectedKey) {
    const buffer = fs.readFileSync(existingPath);
    return { ok: true, buffer, mimeType: 'audio/wav', cached: true, sizeBytes: buffer.length };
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

    // Unary Gemini 3.8 TTS returns a complete RIFF/WAVE file (24kHz mono 16-bit).
    const wavBuffer = Buffer.from(audio.data, 'base64');
    if (wavBuffer.length < 100) {
      throw new Error('Üretilen WAV dosyası beklenenden küçük.');
    }

    ensureDirs();
    const fileName = `${clipId}.wav`;
    const filePath = path.join(GEMINI_DIR, fileName);
    fs.writeFileSync(filePath, wavBuffer);

    const freshCfg = readConfig();
    freshCfg.clips[clipId].geminiCacheKey = expectedKey;
    freshCfg.clips[clipId].geminiFileName = fileName;
    freshCfg.clips[clipId].geminiSizeBytes = wavBuffer.length;
    freshCfg.clips[clipId].geminiUpdatedAt = new Date().toISOString();
    writeConfig(freshCfg);

    return { buffer: wavBuffer, mimeType: 'audio/wav', cached: false };
  })();

  inFlightGenerations.set(clipId, work);
  try {
    const result = await work;
    return { ok: true, ...result, sizeBytes: result.buffer.length };
  } catch (err) {
    const parsed = parseTtsError(err);
    return { ok: false, statusCode: parsed.status, errorCode: parsed.code, message: parsed.message };
  } finally {
    inFlightGenerations.delete(clipId);
  }
}

export function saveCustomClipAudio(
  clipId: VoiceClipId,
  base64Data: string,
  rawMimeType: string
): { ok: true; state: VoiceStudioState } | { ok: false; statusCode: number; errorCode: string; message: string } {
  const mimeInfo = normalizeCustomAudioMime(rawMimeType);
  if (!mimeInfo) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: 'INVALID_AUDIO_MIME',
      message: 'Desteklenmeyen ses biçimi. WAV, WebM, OGG, MP3 veya M4A kullanın.',
    };
  }

  const cleanBase64 = base64Data.replace(/^data:audio\/[a-zA-Z0-9.+;= -]+;base64,/, '').trim();
  const buffer = Buffer.from(cleanBase64, 'base64');
  if (buffer.length < 100) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: 'AUDIO_TOO_SMALL',
      message: 'Kayıt çok kısa veya boş görünüyor. Lütfen tekrar kaydedin.',
    };
  }
  if (buffer.length > 4_000_000) {
    return {
      ok: false,
      statusCode: 413,
      errorCode: 'AUDIO_TOO_LARGE',
      message: 'Ses dosyası en fazla 4 MB olabilir.',
    };
  }

  ensureDirs();
  const cfg = readConfig();
  const oldPath = fileExistsSafe(CUSTOM_DIR, cfg.clips[clipId].customFileName);
  if (oldPath) {
    fs.unlinkSync(oldPath);
  }

  const fileName = `${clipId}.${mimeInfo.ext}`;
  fs.writeFileSync(path.join(CUSTOM_DIR, fileName), buffer);

  cfg.clips[clipId].customFileName = fileName;
  cfg.clips[clipId].customMimeType = mimeInfo.mimeType;
  cfg.clips[clipId].customSizeBytes = buffer.length;
  cfg.clips[clipId].customUpdatedAt = new Date().toISOString();
  writeConfig(cfg);

  return { ok: true, state: getVoiceStudioState() };
}

export function deleteCustomClipAudio(clipId: VoiceClipId): VoiceStudioState {
  const cfg = readConfig();
  const oldPath = fileExistsSafe(CUSTOM_DIR, cfg.clips[clipId].customFileName);
  if (oldPath) {
    fs.unlinkSync(oldPath);
  }
  cfg.clips[clipId].customFileName = null;
  cfg.clips[clipId].customMimeType = null;
  cfg.clips[clipId].customSizeBytes = 0;
  cfg.clips[clipId].customUpdatedAt = null;
  writeConfig(cfg);
  return getVoiceStudioState();
}

export function deleteGeminiClipCache(clipId: VoiceClipId): VoiceStudioState {
  const cfg = readConfig();
  const oldPath = fileExistsSafe(GEMINI_DIR, cfg.clips[clipId].geminiFileName);
  if (oldPath) {
    fs.unlinkSync(oldPath);
  }
  cfg.clips[clipId].geminiCacheKey = null;
  cfg.clips[clipId].geminiFileName = null;
  cfg.clips[clipId].geminiSizeBytes = 0;
  cfg.clips[clipId].geminiUpdatedAt = null;
  writeConfig(cfg);
  return getVoiceStudioState();
}

function resolveClipFileForPlayback(
  clipId: VoiceClipId,
  source: VoiceClipSource
):
  | { ok: true; filePath: string; mimeType: string; source: 'bundled' | 'gemini' | 'custom' }
  | { ok: false; statusCode: number; errorCode: string; message: string } {
  const cfg = readConfig();
  const entry = cfg.clips[clipId];

  const getCustom = () => {
    const p = fileExistsSafe(CUSTOM_DIR, entry.customFileName);
    if (!p) return null;
    return {
      ok: true as const,
      filePath: p,
      mimeType: entry.customMimeType || 'audio/webm',
      source: 'custom' as const,
    };
  };

  const getBundled = () => {
    const p = getBundledClipPath(clipId);
    if (!p) return null;
    return {
      ok: true as const,
      filePath: p,
      mimeType: 'audio/mpeg',
      source: 'bundled' as const,
    };
  };

  if (source === 'bundled') {
    const bundled = getBundled();
    if (!bundled) {
      return {
        ok: false,
        statusCode: 404,
        errorCode: 'BUNDLED_CLIP_NOT_FOUND',
        message: 'Bu anons için yüklenmiş varsayılan MP3 dosyası bulunamadı.',
      };
    }
    return bundled;
  }

  if (source === 'custom') {
    const custom = getCustom();
    if (!custom) {
      return {
        ok: false,
        statusCode: 404,
        errorCode: 'CUSTOM_CLIP_NOT_FOUND',
        message: 'Bu anons için henüz kendi ses kaydınız eklenmemiş.',
      };
    }
    return custom;
  }

  if (source === 'gemini') {
    const p = fileExistsSafe(GEMINI_DIR, entry.geminiFileName);
    if (!p) {
      return {
        ok: false,
        statusCode: 404,
        errorCode: 'GEMINI_CLIP_NOT_READY',
        message: 'Gemini önbellek dosyası henüz oluşturulmadı.',
      };
    }
    return { ok: true, filePath: p, mimeType: 'audio/wav', source: 'gemini' };
  }

  // source === 'auto'
  if (cfg.mode === 'custom_recorded') {
    const custom = getCustom();
    if (custom) return custom;
    return {
      ok: false,
      statusCode: 404,
      errorCode: 'CUSTOM_CLIP_NOT_FOUND',
      message: 'Kendi Sesim modu aktif ancak bu anons henüz kaydedilmemiş.',
    };
  }

  if (cfg.mode === 'wemos_stream' || cfg.mode === 'wemos_local') {
    const custom = getCustom();
    if (custom) return custom;
    const bundled = getBundled();
    if (bundled) return bundled;
    const geminiPath = fileExistsSafe(GEMINI_DIR, entry.geminiFileName);
    if (geminiPath) return { ok: true, filePath: geminiPath, mimeType: 'audio/wav', source: 'gemini' };
    return {
      ok: false,
      statusCode: 404,
      errorCode: 'CLIP_NOT_FOUND',
      message: 'Bu anons için oynatılabilir bir ses dosyası bulunamadı.',
    };
  }

  return {
    ok: false,
    statusCode: 409,
    errorCode: 'MODE_NOT_BROWSER_AUDIO',
    message: 'Aktif ses modu ses dosyası oynatmayı kullanmıyor.',
  };
}

export async function resolveClipAudioForPlayback(
  clipId: VoiceClipId,
  source: VoiceClipSource
): Promise<
  | { ok: true; buffer: Buffer; mimeType: string; cached: boolean; source: 'bundled' | 'gemini' | 'custom' }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const cfg = readConfig();

  if (source === 'gemini' || (source === 'auto' && cfg.mode === 'gemini_cached')) {
    const res = await getOrGenerateGeminiClip(clipId, false);
    if (!res.ok) return res;
    return { ok: true, buffer: res.buffer, mimeType: res.mimeType, cached: res.cached, source: 'gemini' };
  }

  const resolved = resolveClipFileForPlayback(clipId, source);
  if (!resolved.ok) return resolved;
  return {
    ok: true,
    buffer: fs.readFileSync(resolved.filePath),
    mimeType: resolved.mimeType,
    cached: true,
    source: resolved.source,
  };
}

const inFlightPcm = new Map<
  string,
  Promise<{ buffer: Buffer; cached: boolean; durationMs: number }>
>();

export async function getOrConvertClipPcm(
  clipId: VoiceClipId,
  source: VoiceClipSource = 'auto'
): Promise<
  | {
      ok: true;
      buffer: Buffer;
      source: 'bundled' | 'gemini' | 'custom';
      cached: boolean;
      sampleRate: number;
      channels: number;
      bitDepth: number;
      durationMs: number;
    }
  | { ok: false; statusCode: number; errorCode: string; message: string }
> {
  const cfg = readConfig();
  let filePath: string | null = null;
  let resolvedSource: 'bundled' | 'gemini' | 'custom' = 'bundled';

  if (source === 'gemini' || (source === 'auto' && cfg.mode === 'gemini_cached')) {
    const gen = await getOrGenerateGeminiClip(clipId, false);
    if (!gen.ok) return gen;
    filePath = path.join(GEMINI_DIR, `${clipId}.wav`);
    resolvedSource = 'gemini';
  } else {
    const resolved = resolveClipFileForPlayback(clipId, source);
    if (!resolved.ok) return resolved;
    filePath = resolved.filePath;
    resolvedSource = resolved.source;
  }

  if (!filePath || !fs.existsSync(filePath)) {
    return {
      ok: false,
      statusCode: 404,
      errorCode: 'CLIP_FILE_MISSING',
      message: 'Kaynak ses dosyası bulunamadı.',
    };
  }

  ensureDirs();
  const stat = fs.statSync(filePath);
  const hash = crypto
    .createHash('sha256')
    .update(`${filePath}:${stat.size}:${Math.floor(stat.mtimeMs)}:${PCM_SAMPLE_RATE}:v1`)
    .digest('hex')
    .slice(0, 16);
  const cacheFile = path.join(PCM_CACHE_DIR, `${clipId}_${resolvedSource}_${hash}.pcm`);

  if (fs.existsSync(cacheFile)) {
    const buf = fs.readFileSync(cacheFile);
    if (buf.length >= 2 && buf.length % 2 === 0) {
      const durationMs = Math.round((buf.length / (PCM_SAMPLE_RATE * 2)) * 1000);
      return {
        ok: true,
        buffer: buf,
        source: resolvedSource,
        cached: true,
        sampleRate: PCM_SAMPLE_RATE,
        channels: PCM_CHANNELS,
        bitDepth: PCM_BIT_DEPTH,
        durationMs,
      };
    }
  }

  const running = inFlightPcm.get(cacheFile);
  if (running) {
    const r = await running;
    return {
      ok: true,
      buffer: r.buffer,
      source: resolvedSource,
      cached: r.cached,
      sampleRate: PCM_SAMPLE_RATE,
      channels: PCM_CHANNELS,
      bitDepth: PCM_BIT_DEPTH,
      durationMs: r.durationMs,
    };
  }

  const work = (async () => {
    const tmpFile = `${cacheFile}.${process.pid}.${Date.now()}.tmp`;
    try {
      await execFileAsync(
        'ffmpeg',
        [
          '-nostdin',
          '-loglevel',
          'error',
          '-y',
          '-i',
          filePath!,
          '-af',
          'highpass=f=80,alimiter=limit=0.89',
          '-ar',
          String(PCM_SAMPLE_RATE),
          '-ac',
          String(PCM_CHANNELS),
          '-f',
          's16le',
          tmpFile,
        ],
        { timeout: 15000 }
      );
      let pcm = fs.readFileSync(tmpFile);
      if (pcm.length % 2 !== 0) {
        pcm = pcm.subarray(0, pcm.length - 1);
      }
      if (pcm.length < 2) {
        throw new Error('Dönüştürülen PCM verisi boş.');
      }

      // Eski aynı clip+source önbelleklerini temizle
      const prefix = `${clipId}_${resolvedSource}_`;
      for (const existing of fs.readdirSync(PCM_CACHE_DIR)) {
        if (existing.startsWith(prefix) && existing.endsWith('.pcm') && existing !== path.basename(cacheFile)) {
          fs.unlinkSync(path.join(PCM_CACHE_DIR, existing));
        }
      }

      fs.renameSync(tmpFile, cacheFile);
      const durationMs = Math.round((pcm.length / (PCM_SAMPLE_RATE * 2)) * 1000);
      return { buffer: pcm, cached: false, durationMs };
    } finally {
      if (fs.existsSync(tmpFile)) {
        try {
          fs.unlinkSync(tmpFile);
        } catch {
          // ignore cleanup error
        }
      }
    }
  })();

  inFlightPcm.set(cacheFile, work);
  try {
    const result = await work;
    return {
      ok: true,
      buffer: result.buffer,
      source: resolvedSource,
      cached: result.cached,
      sampleRate: PCM_SAMPLE_RATE,
      channels: PCM_CHANNELS,
      bitDepth: PCM_BIT_DEPTH,
      durationMs: result.durationMs,
    };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const missingFfmpeg = raw.includes('ENOENT');
    return {
      ok: false,
      statusCode: missingFfmpeg ? 501 : 500,
      errorCode: missingFfmpeg ? 'FFMPEG_UNAVAILABLE' : 'PCM_CONVERT_FAILED',
      message: missingFfmpeg
        ? 'Sunucuda ffmpeg bulunamadı; tarayıcı tarafı PCM dönüştürme yedeği kullanılmalıdır.'
        : `Ses PCM dönüştürme hatası: ${raw.slice(0, 180)}`,
    };
  } finally {
    inFlightPcm.delete(cacheFile);
  }
}
