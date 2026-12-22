import { normalizeBaseUrl } from './hardwareClient';

export type VoiceMode = 'gemini_cached' | 'custom_recorded' | 'wemos_local' | 'muted';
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

export interface VoiceClipView {
  id: VoiceClipId;
  enumName: string;
  arrayName: string;
  order: number;
  label: string;
  triggerHint: string;
  text: string;
  defaultText: string;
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
  updatedAt: string;
  summary: {
    totalClips: number;
    geminiReadyCount: number;
    geminiStaleCount: number;
    customReadyCount: number;
  };
  clips: VoiceClipView[];
}

export interface PlayVoiceResult {
  ok: boolean;
  source: 'gemini' | 'custom' | 'wemos' | 'muted';
  cached?: boolean;
  error?: string;
}

let activeAudioEl: HTMLAudioElement | null = null;
let activeObjectUrl: string | null = null;
let playbackChain: Promise<unknown> = Promise.resolve();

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

export async function fetchClipBlob(
  clipId: VoiceClipId,
  source: 'auto' | 'gemini' | 'custom' = 'auto'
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

export async function playClipBlobNow(blob: Blob, volumePercent = 90): Promise<void> {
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

export async function triggerWemosAudioClip(wemosIp: string, clipId: VoiceClipId): Promise<void> {
  const base = normalizeBaseUrl(wemosIp);
  if (!base) throw new Error('Wemos IP adresi girilmedi.');
  const res = await fetch(`${base}/audio-test?clip=${encodeURIComponent(clipId)}&_=${Date.now()}`, {
    method: 'GET',
    mode: 'cors',
    cache: 'no-store',
    credentials: 'omit',
  });
  if (!res.ok) {
    throw new Error(`Wemos ses komutu başarısız (HTTP ${res.status}).`);
  }
}

export function queueVoicePrompt(
  clipId: VoiceClipId,
  options?: {
    mode?: VoiceMode;
    volume?: number;
    wemosIp?: string;
    source?: 'auto' | 'gemini' | 'custom';
  }
): Promise<PlayVoiceResult> {
  const task = playbackChain.then(async (): Promise<PlayVoiceResult> => {
    const mode = options?.mode ?? 'gemini_cached';
    if (mode === 'muted') {
      return { ok: true, source: 'muted' };
    }
    if (mode === 'wemos_local' && (!options?.source || options.source === 'auto')) {
      if (!options?.wemosIp) {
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
      await playClipBlobNow(fetched.blob, options?.volume ?? 90);
      return {
        ok: true,
        source: fetched.source === 'custom' ? 'custom' : 'gemini',
        cached: fetched.cached,
      };
    } catch (err) {
      return {
        ok: false,
        source: mode === 'custom_recorded' ? 'custom' : 'gemini',
        error: err instanceof Error ? err.message : 'Ses oynatılamadı.',
      };
    }
  });
  playbackChain = task.catch(() => undefined);
  return task;
}

export async function triggerVoiceEventForMachine(
  clipId: VoiceClipId,
  wemosIp?: string
): Promise<void> {
  try {
    const res = await fetch('/api/admin/voice/state', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) return;
    const state = (await res.json()) as VoiceStudioState;
    if (state.mode === 'muted') return;
    await queueVoicePrompt(clipId, {
      mode: state.mode,
      volume: state.volume,
      wemosIp,
      source: 'auto',
    });
  } catch {
    // Non-fatal: never block recycling pipeline due to audio errors.
  }
}
