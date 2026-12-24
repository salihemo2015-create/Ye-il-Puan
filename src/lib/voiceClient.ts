import { decodeAudioBlobTo16kHzPcm } from './adpcmEncoder';
import { normalizeBaseUrl } from './hardwareClient';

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

export const VALID_VOICE_CLIP_IDS = new Set<string>([
  'ready',
  'card',
  'pet',
  'glass',
  'metal',
  'reject',
  'full',
  'wifi',
  'card_invalid',
  'camera_error',
]);

export function isVoiceClipId(value: string): value is VoiceClipId {
  return VALID_VOICE_CLIP_IDS.has(value);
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
  deviceReady?: boolean;
  deviceSource?: 'custom' | 'gemini' | null;
}

export interface VoiceStudioState {
  mode: VoiceMode;
  voice: GeminiVoiceName;
  style: string;
  volume: number;
  storageBackend?: 'supabase' | 'local';
  storageWarning?: string | null;
  geminiConfigured: boolean;
  ttsModel: string;
  pcmFormat?: { sampleRate: number; channels: number; bitDepth: number };
  updatedAt: string;
  summary: {
    totalClips: number;
    bundledReadyCount?: number;
    geminiReadyCount: number;
    geminiStaleCount: number;
    customReadyCount: number;
    deviceReadyCount?: number;
  };
  clips: VoiceClipView[];
}

export interface PlayVoiceResult {
  ok: boolean;
  source: 'bundled' | 'gemini' | 'custom' | 'wemos' | 'wemos_stream' | 'muted';
  cached?: boolean;
  bytesSent?: number;
  durationMs?: number;
  error?: string;
}

interface LocalPcmRequestInit extends RequestInit {
  targetAddressSpace?: 'local' | 'private' | 'public';
}

let activeAudioEl: HTMLAudioElement | null = null;
let activeObjectUrl: string | null = null;
let playbackChain: Promise<unknown> = Promise.resolve();
let lastDispatchedClip = '';
let lastDispatchedAt = 0;

function cleanupActiveAudio() {
  if (activeAudioEl) {
    activeAudioEl.pause();
    activeAudioEl.src = '';
    activeAudioEl = null;
  }
  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
    activeObjectUrl = null;
  }
}

export function stopVoicePlayback() {
  cleanupActiveAudio();
}

async function fetchWemosLocal(url: string, init: LocalPcmRequestInit = {}, timeoutMs = 15000): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const isHttpsPage = typeof window !== 'undefined' && window.location?.protocol === 'https:';
  const baseInit: LocalPcmRequestInit = {
    ...init,
    mode: 'cors',
    cache: 'no-store',
    credentials: 'omit',
    signal: controller.signal,
  };
  try {
    if (isHttpsPage && url.startsWith('http://')) {
      try {
        return await fetch(url, {
          ...baseInit,
          targetAddressSpace: 'local',
        } as RequestInit);
      } catch (firstErr) {
        if (firstErr instanceof TypeError && !controller.signal.aborted) {
          return await fetch(url, baseInit as RequestInit);
        }
        throw firstErr;
      }
    }
    return await fetch(url, baseInit as RequestInit);
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchClipBlob(
  clipId: VoiceClipId,
  source: VoiceClipSource = 'auto'
): Promise<{ blob: Blob; source: string; cached: boolean }> {
  const res = await fetch(
    `/api/admin/voice/clips/${encodeURIComponent(clipId)}/audio?source=${source}&_=${Date.now()}`,
    {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    }
  );
  if (!res.ok) {
    const errPayload = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(errPayload.message || `Ses alınamadı (HTTP ${res.status}).`);
  }
  const blob = await res.blob();
  return {
    blob,
    source: res.headers.get('X-Voice-Source') || source,
    cached: res.headers.get('X-Voice-Cached') === 'true',
  };
}

export async function fetchClipPcm(
  clipId: VoiceClipId,
  source: VoiceClipSource = 'auto'
): Promise<{
  buffer: ArrayBuffer;
  sampleRate: number;
  source: 'bundled' | 'gemini' | 'custom';
  cached: boolean;
  durationMs: number;
}> {
  const res = await fetch(
    `/api/admin/voice/clips/${encodeURIComponent(clipId)}/pcm?source=${source}&_=${Date.now()}`,
    {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    }
  );

  if (res.ok) {
    const buffer = await res.arrayBuffer();
    const rawSrc = res.headers.get('X-Voice-Source') || source;
    const normalizedSrc: 'bundled' | 'gemini' | 'custom' =
      rawSrc === 'gemini' ? 'gemini' : rawSrc === 'custom' ? 'custom' : 'bundled';
    return {
      buffer,
      sampleRate: Number(res.headers.get('X-Sample-Rate') || '16000') || 16000,
      source: normalizedSrc,
      cached: res.headers.get('X-Voice-Cached') === 'true',
      durationMs: Number(res.headers.get('X-Duration-Ms') || '0') || Math.round((buffer.byteLength / 32000) * 1000),
    };
  }

  // Fallback: sunucuda ffmpeg yoksa tarayıcıda 16 kHz mono s16le PCM'ye çevir.
  const errPayload = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (res.status === 501 || errPayload.error === 'FFMPEG_UNAVAILABLE') {
    const audioFetched = await fetchClipBlob(clipId, source);
    const samples = await decodeAudioBlobTo16kHzPcm(audioFetched.blob);
    const bytes = new ArrayBuffer(samples.length * 2);
    const view = new DataView(bytes);
    for (let i = 0; i < samples.length; i++) {
      view.setInt16(i * 2, samples[i], true);
    }
    const normalizedSrc: 'bundled' | 'gemini' | 'custom' =
      audioFetched.source === 'gemini' ? 'gemini' : audioFetched.source === 'custom' ? 'custom' : 'bundled';
    return {
      buffer: bytes,
      sampleRate: 16000,
      source: normalizedSrc,
      cached: false,
      durationMs: Math.round((samples.length / 16000) * 1000),
    };
  }

  throw new Error(errPayload.message || `PCM ses verisi alınamadı (HTTP ${res.status}).`);
}

export async function playClipBlobNow(blob: Blob, volumePercent = 42): Promise<void> {
  cleanupActiveAudio();
  const objectUrl = URL.createObjectURL(blob);
  const audio = new Audio(objectUrl);
  audio.volume = Math.max(0, Math.min(1, volumePercent / 100));
  activeAudioEl = audio;
  activeObjectUrl = objectUrl;

  await new Promise<void>((resolve, reject) => {
    audio.onended = () => {
      cleanupActiveAudio();
      resolve();
    };
    audio.onerror = () => {
      cleanupActiveAudio();
      reject(new Error('Ses dosyası tarayıcıda oynatılamadı.'));
    };
    audio.play().catch((err) => {
      cleanupActiveAudio();
      reject(err instanceof Error ? err : new Error('Tarayıcı otomatik oynatmayı engelledi.'));
    });
  });
}

export async function streamClipToWemos(
  wemosIp: string,
  clipId: VoiceClipId,
  options?: { source?: VoiceClipSource; volume?: number }
): Promise<{ ok: true; source: 'bundled' | 'gemini' | 'custom'; cached: boolean; bytesSent: number; durationMs: number }> {
  const base = normalizeBaseUrl(wemosIp);
  if (!base) throw new Error('Wemos IP adresi girilmedi.');

  const pcm = await fetchClipPcm(clipId, options?.source || 'auto');
  const vol = Math.max(0, Math.min(100, Math.round(options?.volume ?? 42)));

  const form = new FormData();
  const pcmBlob = new Blob([pcm.buffer], { type: 'application/octet-stream' });
  form.append('audio', pcmBlob, `${clipId}.pcm`);

  const targetUrl = `${base}/audio-upload?clip=${encodeURIComponent(clipId)}&rate=${pcm.sampleRate}&vol=${vol}&_=${Date.now()}`;
  const timeoutMs = Math.max(12000, pcm.durationMs + 10000);
  const res = await fetchWemosLocal(targetUrl, { method: 'POST', body: form }, timeoutMs);
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; bytes?: number };

  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Wemos ses aktarımı başarısız (HTTP ${res.status}).`);
  }

  return {
    ok: true,
    source: pcm.source,
    cached: pcm.cached,
    bytesSent: data.bytes ?? pcm.buffer.byteLength,
    durationMs: pcm.durationMs,
  };
}

export async function triggerWemosAudioClip(wemosIp: string, clipId: VoiceClipId): Promise<void> {
  const base = normalizeBaseUrl(wemosIp);
  if (!base) throw new Error('Wemos IP adresi girilmedi.');
  const res = await fetchWemosLocal(
    `${base}/audio-test?clip=${encodeURIComponent(clipId)}&_=${Date.now()}`,
    { method: 'GET' },
    6000
  );
  if (!res.ok) {
    throw new Error(`Wemos ses komutu başarısız (HTTP ${res.status}).`);
  }
}

export async function triggerWemosBeep(wemosIp: string, freq = 1000, ms = 600): Promise<void> {
  const base = normalizeBaseUrl(wemosIp);
  if (!base) throw new Error('Wemos IP adresi girilmedi.');
  const res = await fetchWemosLocal(
    `${base}/audio-beep?freq=${encodeURIComponent(String(freq))}&ms=${encodeURIComponent(String(ms))}&_=${Date.now()}`,
    { method: 'POST' },
    6000
  );
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `Wemos bip testi başarısız (HTTP ${res.status}).`);
  }
}

export async function setWemosAudioVolume(wemosIp: string, volume: number): Promise<void> {
  const base = normalizeBaseUrl(wemosIp);
  if (!base) return;
  const vol = Math.max(0, Math.min(100, Math.round(volume)));
  await fetchWemosLocal(
    `${base}/audio-config?volume=${vol}&_=${Date.now()}`,
    { method: 'POST' },
    4500
  );
}

export function queueVoicePrompt(
  clipId: VoiceClipId,
  options?: {
    mode?: VoiceMode;
    volume?: number;
    wemosIp?: string;
    source?: VoiceClipSource;
    forceBrowser?: boolean;
  }
): Promise<PlayVoiceResult> {
  const task = playbackChain.then(async (): Promise<PlayVoiceResult> => {
    const mode = options?.mode ?? 'wemos_stream';
    if (mode === 'muted' && !options?.forceBrowser) {
      return { ok: true, source: 'muted' };
    }

    if (mode === 'wemos_stream' && !options?.forceBrowser) {
      if (!options?.wemosIp?.trim()) {
        return { ok: false, source: 'wemos_stream', error: 'Wemos IP adresi tanımlı değil.' };
      }
      try {
        const streamed = await streamClipToWemos(options.wemosIp, clipId, {
          source: options?.source || 'auto',
          volume: options?.volume ?? 42,
        });
        return {
          ok: true,
          source: 'wemos_stream',
          cached: streamed.cached,
          bytesSent: streamed.bytesSent,
          durationMs: streamed.durationMs,
        };
      } catch (err) {
        return {
          ok: false,
          source: 'wemos_stream',
          error: err instanceof Error ? err.message : 'Wemos PCM ses akışı başarısız.',
        };
      }
    }

    if (mode === 'wemos_local' && !options?.forceBrowser && (!options?.source || options.source === 'auto')) {
      if (!options?.wemosIp?.trim()) {
        return { ok: false, source: 'wemos', error: 'Wemos IP adresi tanımlı değil.' };
      }
      try {
        await triggerWemosAudioClip(options.wemosIp, clipId);
        return { ok: true, source: 'wemos' };
      } catch (err) {
        return {
          ok: false,
          source: 'wemos',
          error: err instanceof Error ? err.message : 'Wemos ses çalma hatası.',
        };
      }
    }

    try {
      const fetched = await fetchClipBlob(clipId, options?.source || 'auto');
      await playClipBlobNow(fetched.blob, options?.volume ?? 42);
      const src: 'bundled' | 'gemini' | 'custom' =
        fetched.source === 'gemini' ? 'gemini' : fetched.source === 'custom' ? 'custom' : 'bundled';
      return {
        ok: true,
        source: src,
        cached: fetched.cached,
      };
    } catch (err) {
      return {
        ok: false,
        source: mode === 'custom_recorded' ? 'custom' : mode === 'gemini_cached' ? 'gemini' : 'bundled',
        error: err instanceof Error ? err.message : 'Ses oynatılamadı.',
      };
    }
  });
  playbackChain = task.catch(() => undefined);
  return task;
}

export async function triggerVoiceEventForMachine(
  clipId: VoiceClipId,
  wemosIp?: string,
  options?: { dedupeMs?: number }
): Promise<PlayVoiceResult | null> {
  const dedupeMs = options?.dedupeMs ?? 2500;
  const now = Date.now();
  if (lastDispatchedClip === clipId && now - lastDispatchedAt < dedupeMs) {
    return null;
  }
  lastDispatchedClip = clipId;
  lastDispatchedAt = now;

  try {
    const res = await fetch('/api/admin/voice/state', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const state = (await res.json()) as VoiceStudioState;
    if (state.mode === 'muted') return { ok: true, source: 'muted' };
    return await queueVoicePrompt(clipId, {
      mode: state.mode,
      volume: state.volume,
      wemosIp,
      source: 'auto',
    });
  } catch {
    // Non-fatal: never block recycling pipeline due to audio errors.
    return null;
  }
}
