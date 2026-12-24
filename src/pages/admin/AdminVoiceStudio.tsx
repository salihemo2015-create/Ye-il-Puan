import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Mic,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  Cpu,
  Radio,
} from 'lucide-react';
import { ErrorBanner, LoadingSkeleton } from '../../components/UiStates';
import { api, ApiError } from '../../lib/api';
import {
  buildAudioPromptsHeader,
  convertAudioBlobTo16kMonoWavBlob,
  decodeAudioBlobTo16kHzPcm,
  encodePcmToImaAdpcm,
} from '../../lib/adpcmEncoder';
import {
  fetchClipBlob,
  playClipBlobNow,
  queueVoicePrompt,
  setWemosAudioVolume,
  stopVoicePlayback,
  triggerWemosAudioClip,
  triggerWemosBeep,
  type GeminiVoiceName,
  type VoiceClipId,
  type VoiceClipSource,
  type VoiceMode,
  type VoiceStudioState,
} from '../../lib/voiceClient';

const VOICE_OPTIONS: Array<{ id: GeminiVoiceName; label: string; desc: string }> = [
  { id: 'Kore', label: 'Kore', desc: 'Net, dengeli ve anlaşılır' },
  { id: 'Zephyr', label: 'Zephyr', desc: 'Canlı ve güler yüzlü' },
  { id: 'Puck', label: 'Puck', desc: 'Enerjik ve genç' },
  { id: 'Charon', label: 'Charon', desc: 'Sakin ve tok' },
  { id: 'Fenrir', label: 'Fenrir', desc: 'Güçlü ve belirgin' },
];

const MODE_CARDS: Array<{
  id: VoiceMode;
  title: string;
  desc: string;
  icon: React.ReactNode;
}> = [
  {
    id: 'wemos_local',
    title: 'ESP32 Doğrudan HTTPS (Önerilen)',
    desc: 'Kart /api/device/audio/:clip adresinden ham 16 kHz PCM indirip çalar; bağlantı/hata durumunda karttaki audio_prompts.h yedeğini kullanır.',
    icon: <Radio className="w-4 h-4" />,
  },
  {
    id: 'custom_recorded',
    title: 'Kendi Sesim / Yüklenen WAV',
    desc: 'Yüklenen MP3/WAV veya mikrofon kaydı tarayıcıda 16 kHz mono 16-bit WAV formatına dönüştürülür.',
    icon: <Mic className="w-4 h-4" />,
  },
  {
    id: 'gemini_cached',
    title: 'Gemini AI Sesi (16 kHz WAV)',
    desc: 'İlk üretimden sonra 16 kHz mono 16-bit WAV olarak dönüştürülür ve kalıcı saklanır.',
    icon: <Sparkles className="w-4 h-4" />,
  },
  {
    id: 'wemos_stream',
    title: 'Tarayıcıdan Test Akışı',
    desc: 'Yalnızca tarayıcıda önizleme veya eski uyumluluk için kullanılır.',
    icon: <Cpu className="w-4 h-4" />,
  },
  {
    id: 'muted',
    title: 'Sessiz Mod',
    desc: 'Tarayıcı tarafı anonsları geçici olarak kapatır.',
    icon: <VolumeX className="w-4 h-4" />,
  },
];

function formatKb(bytes: number): string {
  if (bytes <= 0) return '0 KB';
  return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const base64 = result.split(',')[1] || '';
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('Ses verisi okunamadı.'));
    reader.readAsDataURL(blob);
  });
}

export const AdminVoiceStudio: React.FC = () => {
  const [state, setState] = useState<VoiceStudioState | null>(null);
  const [wemosIp, setWemosIp] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [draftTexts, setDraftTexts] = useState<Record<string, string>>({});
  const [draftStyle, setDraftStyle] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);

  const [busyClip, setBusyClip] = useState<string | null>(null);
  const [batchGenerating, setBatchGenerating] = useState(false);
  const [exportingHeader, setExportingHeader] = useState(false);

  // Sıralı kayıt sihirbazı durumları
  const [wizardIndex, setWizardIndex] = useState(0);
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [pendingBlob, setPendingBlob] = useState<Blob | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);

  const syncDraftsFromState = (next: VoiceStudioState) => {
    const map: Record<string, string> = {};
    for (const c of next.clips) map[c.id] = c.text;
    setDraftTexts(map);
    setDraftStyle(next.style);
  };

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    Promise.all([
      api.get<VoiceStudioState>('/api/admin/voice/state'),
      api.get<{ config: { wemos_ip: string } }>('/api/admin/device-config').catch(() => null),
    ])
      .then(([voiceState, devCfg]) => {
        if (!voiceState || !Array.isArray(voiceState.clips) || voiceState.clips.length === 0 || !voiceState.summary) {
          throw new Error('Ses stüdyosu yanıtı geçersiz veya eksik döndü.');
        }
        setState(voiceState);
        syncDraftsFromState(voiceState);
        if (devCfg?.config?.wemos_ip) setWemosIp(devCfg.config.wemos_ip);
      })
      .catch((err) => {
        setState(null);
        setError(
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Ses stüdyosu yüklenemedi.'
        );
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
    return () => {
      stopVoicePlayback();
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
    };
  }, [load]);

  const clearPendingRecording = () => {
    if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
    setPendingPreviewUrl(null);
    setPendingBlob(null);
    setRecordSeconds(0);
  };

  const patchConfig = async (payload: Partial<{ mode: VoiceMode; voice: GeminiVoiceName; style: string; volume: number; texts: Record<string, string> }>, msg?: string) => {
    setSavingConfig(true);
    setError(null);
    try {
      const next = await api.patch<VoiceStudioState>('/api/admin/voice/config', payload);
      setState(next);
      syncDraftsFromState(next);
      if (msg) setStatusMsg(msg);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Ayar kaydedilemedi.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSaveTextAndStyle = async () => {
    await patchConfig(
      { style: draftStyle, texts: draftTexts },
      'Anons metinleri ve ses tarzı kaydedildi. Değiştirilen metinlerin Gemini önbelleği yenilenmek üzere işaretlendi.'
    );
  };

  const handleResetTexts = async () => {
    setSavingConfig(true);
    setError(null);
    try {
      const next = await api.post<VoiceStudioState>('/api/admin/voice/reset-texts');
      setState(next);
      syncDraftsFromState(next);
      setStatusMsg('Varsayılan Türkçe anons metinleri geri yüklendi.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Metinler sıfırlanamadı.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleGenerateOne = async (clipId: VoiceClipId, force = false) => {
    setBusyClip(clipId);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await api.post<{
        ok: boolean;
        cached: boolean;
        sizeBytes: number;
        state: VoiceStudioState;
      }>(`/api/admin/voice/clips/${clipId}/generate`, { force });
      setState(res.state);
      setStatusMsg(
        res.cached
          ? `${clipId}: Önbellekten hazır (${formatKb(res.sizeBytes)}, yeni API çağrısı yapılmadı).`
          : `${clipId}: Gemini TTS ile üretildi ve kalıcı kaydedildi (${formatKb(res.sizeBytes)}).`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gemini ses üretimi başarısız oldu.');
    } finally {
      setBusyClip(null);
    }
  };

  const handleGenerateAllMissing = async () => {
    if (!state) return;
    setBatchGenerating(true);
    setError(null);
    setStatusMsg('Eksik veya güncellenmesi gereken Gemini anonsları sırayla hazırlanıyor...');
    let generated = 0;
    let skipped = 0;

    try {
      for (const clip of state.clips) {
        if (clip.geminiCached && !clip.geminiCacheStale) {
          skipped++;
          continue;
        }
        setBusyClip(clip.id);
        const res = await api.post<{
          ok: boolean;
          cached: boolean;
          state: VoiceStudioState;
        }>(`/api/admin/voice/clips/${clip.id}/generate`, { force: clip.geminiCacheStale });
        setState(res.state);
        if (!res.cached) generated++;
        else skipped++;
      }
      setStatusMsg(
        `Toplu üretim tamamlandı: ${generated} yeni ses üretildi, ${skipped} kayıt önbellekten korundu.`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Toplu ses üretimi kesildi.');
    } finally {
      setBusyClip(null);
      setBatchGenerating(false);
    }
  };

  const handlePlay = async (clipId: VoiceClipId, source: VoiceClipSource, forceBrowser = false) => {
    if (!state) return;
    setBusyClip(clipId);
    setError(null);
    try {
      const result = await queueVoicePrompt(clipId, {
        mode: state.mode,
        volume: state.volume,
        wemosIp,
        source,
        forceBrowser,
      });
      if (!result.ok) {
        setError(result.error || 'Ses oynatılamadı.');
        return;
      }
      if (result.source === 'gemini') {
        setStatusMsg(
          result.cached
            ? `${clipId} önbellekten çalındı (API çağrısı yapılmadı).`
            : `${clipId} ilk kez Gemini ile üretilip kaydedildi ve çalındı.`
        );
        const refreshed = await api.get<VoiceStudioState>('/api/admin/voice/state').catch(() => null);
        if (refreshed) setState(refreshed);
      } else if (result.source === 'bundled') {
        setStatusMsg(`${clipId} yüklü MP3 dosyasından tarayıcıda oynatıldı.`);
      } else if (result.source === 'custom') {
        setStatusMsg(`${clipId} kendi ses kaydınızdan çalındı.`);
      } else if (result.source === 'wemos_stream') {
        setStatusMsg(
          `${clipId} 16 kHz PCM olarak Wemos MAX98357A hoparlörüne aktarıldı (${formatKb(result.bytesSent ?? 0)}${result.cached ? ', önbellekten' : ''}).`
        );
      } else if (result.source === 'wemos') {
        setStatusMsg(`${clipId} komutu Wemos MAX98357A hoparlörüne gönderildi.`);
      }
    } finally {
      setBusyClip(null);
    }
  };

  const handleTriggerOnWemos = async (clipId: VoiceClipId) => {
    if (!wemosIp.trim()) {
      setError('Önce Donanım / IP Ayarları sekmesinden Wemos D1 R32 IP adresini kaydedin.');
      return;
    }
    setBusyClip(clipId);
    setError(null);
    setStatusMsg(`${clipId} komutu Wemos kartına gönderiliyor (kart HTTPS ile /api/device/audio/${clipId} adresinden indirecek)...`);
    try {
      await triggerWemosAudioClip(wemosIp, clipId);
      setStatusMsg(
        `${clipId} çalma komutu Wemos'a iletildi. Kart sesi /api/device/audio/${clipId} adresinden HTTPS ile indirip çalacak; hata olursa Seri Monitör'e HTTP kodunu yazıp yedek sesi çalar.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Wemos ses komutu başarısız oldu.');
    } finally {
      setBusyClip(null);
    }
  };

  const handleWemosBeepTest = async () => {
    if (!wemosIp.trim()) {
      setError('Önce Donanım / IP Ayarları sekmesinden Wemos D1 R32 IP adresini kaydedin.');
      return;
    }
    setBusyClip('__beep__');
    setError(null);
    try {
      await triggerWemosBeep(wemosIp, 1000, 600);
      setStatusMsg('Wemos MAX98357A hoparlörüne 1000 Hz bip testi gönderildi.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Wemos bip testi başarısız.');
    } finally {
      setBusyClip(null);
    }
  };

  const handleDeleteGemini = async (clipId: VoiceClipId) => {
    setBusyClip(clipId);
    try {
      const res = await api.delete<{ state: VoiceStudioState }>(`/api/admin/voice/clips/${clipId}/gemini`);
      setState(res.state);
      setStatusMsg(`${clipId} Gemini önbelleği temizlendi.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Önbellek silinemedi.');
    } finally {
      setBusyClip(null);
    }
  };

  const handleDeleteCustom = async (clipId: VoiceClipId) => {
    setBusyClip(clipId);
    try {
      const res = await api.delete<{ state: VoiceStudioState }>(`/api/admin/voice/clips/${clipId}/custom`);
      setState(res.state);
      setStatusMsg(`${clipId} kendi ses kaydınız silindi.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kayıt silinemedi.');
    } finally {
      setBusyClip(null);
    }
  };

  const handleStartRecording = async () => {
    clearPendingRecording();
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
      const mimeType = preferredTypes.find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t));
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const type = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type });
        setPendingBlob(blob);
        setPendingPreviewUrl(URL.createObjectURL(blob));
        if (mediaStreamRef.current) {
          mediaStreamRef.current.getTracks().forEach((t) => t.stop());
          mediaStreamRef.current = null;
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setRecordSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      setError(
        err instanceof Error
          ? `Mikrofon erişimi alınamadı: ${err.message}`
          : 'Mikrofon erişimi reddedildi. Tarayıcı iznini kontrol edin.'
      );
    }
  };

  const handleStopRecording = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setIsRecording(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleSaveCustomBlob = async (clipId: VoiceClipId, blob: Blob, advanceWizard = false) => {
    setBusyClip(clipId);
    setError(null);
    setStatusMsg(`${clipId}: Tarayıcıda Web Audio API ile 16 kHz mono 16-bit WAV formatına dönüştürülüyor...`);
    try {
      const converted = await convertAudioBlobTo16kMonoWavBlob(blob);
      const base64 = await blobToBase64(converted.blob);
      const res = await api.post<{ ok: boolean; sizeBytes?: number; durationMs?: number; state: VoiceStudioState }>(
        `/api/admin/voice/clips/${clipId}/custom`,
        { audioBase64: base64, mimeType: 'audio/wav' }
      );
      setState(res.state);
      clearPendingRecording();
      setStatusMsg(
        `${clipId}: 16 kHz mono 16-bit WAV olarak kaydedildi (${formatKb(res.sizeBytes ?? converted.blob.size)}, ~${((res.durationMs ?? converted.durationMs) / 1000).toFixed(1)} sn — ${res.state.storageBackend === 'supabase' ? 'Supabase Storage' : 'Yerel Disk'}).`
      );
      if (advanceWizard && state && wizardIndex < state.clips.length - 1) {
        setWizardIndex((idx) => idx + 1);
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? `Ses dönüştürme/yükleme başarısız: ${err.message}`
            : 'Ses kaydı yüklenemedi.'
      );
    } finally {
      setBusyClip(null);
    }
  };

  const handleImportBundledMp3 = async (clipId: VoiceClipId) => {
    setBusyClip(clipId);
    setError(null);
    setStatusMsg(`${clipId}: Hazır MP3 alınıp 16 kHz mono 16-bit WAV formatına dönüştürülüyor...`);
    try {
      const fetched = await fetchClipBlob(clipId, 'bundled');
      const converted = await convertAudioBlobTo16kMonoWavBlob(fetched.blob);
      const base64 = await blobToBase64(converted.blob);
      const res = await api.post<{ ok: boolean; sizeBytes?: number; durationMs?: number; state: VoiceStudioState }>(
        `/api/admin/voice/clips/${clipId}/custom`,
        { audioBase64: base64, mimeType: 'audio/wav' }
      );
      setState(res.state);
      setStatusMsg(
        `${clipId}: Hazır MP3, 16 kHz mono 16-bit WAV olarak dönüştürülüp kaydedildi (${formatKb(res.sizeBytes ?? converted.blob.size)}, ${res.state.storageBackend === 'supabase' ? 'Supabase Storage' : 'Yerel Disk'}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hazır MP3 aktarılamadı.');
    } finally {
      setBusyClip(null);
    }
  };

  const handleUploadCustomFile = async (clipId: VoiceClipId, file: File | null) => {
    if (!file) return;
    await handleSaveCustomBlob(clipId, file, false);
  };

  const handleExportAudioHeader = async () => {
    if (!state) return;
    setExportingHeader(true);
    setError(null);
    setStatusMsg('Aktif ses seti 16 kHz mono IMA-ADPCM formatına dönüştürülüyor...');
    try {
      const encodedItems = [];
      for (const clip of state.clips) {
        const preferredSource: 'gemini' | 'custom' | 'auto' =
          state.mode === 'custom_recorded'
            ? clip.customRecorded
              ? 'custom'
              : 'gemini'
            : clip.geminiCached
              ? 'gemini'
              : clip.customRecorded
                ? 'custom'
                : 'gemini';

        const fetched = await fetchClipBlob(clip.id, preferredSource);
        const pcm = await decodeAudioBlobTo16kHzPcm(fetched.blob);
        const encoded = encodePcmToImaAdpcm(pcm);
        encodedItems.push({ clip, encoded });
      }

      const headerText = buildAudioPromptsHeader(encodedItems);
      const downloadBlob = new Blob([headerText], { type: 'text/x-c-header;charset=utf-8' });
      const url = URL.createObjectURL(downloadBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'audio_prompts.h';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatusMsg(
        `audio_prompts.h başarıyla dışa aktarıldı (${formatKb(downloadBlob.size)}). Wemos sketch klasörüne koyup Partition Scheme: Huge APP ile yükleyebilirsiniz.`
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? `audio_prompts.h dışa aktarılamadı: ${err.message}`
          : 'Dışa aktarma başarısız oldu.'
      );
    } finally {
      setExportingHeader(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={5} />;

  if (!state) {
    return (
      <div className="space-y-4 animate-page-enter">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#19372A]">Ses Stüdyosu</h1>
          <p className="text-sm text-[#718277] mt-0.5">
            Ses stüdyosu durumu sunucudan alınamadı.
          </p>
        </div>
        <ErrorBanner
          message={error || 'Ses stüdyosu yüklenemedi. Oturumunuzu veya sunucu bağlantısını kontrol edip tekrar deneyin.'}
          onRetry={load}
        />
      </div>
    );
  }

  const activeWizardClip = state.clips[wizardIndex] ?? state.clips[0];

  return (
    <div className="space-y-6 animate-page-enter">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#19372A]">Ses Stüdyosu</h1>
          <p className="text-sm text-[#718277] mt-0.5">
            MP3/WAV yükleyin, mikrofonla kaydedin veya Gemini ile üretin. Tüm sesler 16 kHz mono 16-bit WAV olarak kaydedilir ve ESP32 doğrudan <code>/api/device/audio/:clip</code> üzerinden HTTPS ile indirip çalar (sunucuda ffmpeg gerekmez).
          </p>
          <p className="text-xs text-[#178653] font-semibold mt-1">
            Depolama: {state.storageBackend === 'supabase' ? 'Supabase Storage (voice-clips)' : state.storageWarning ? 'Yerel Disk (Supabase migration bekleniyor)' : 'Yerel Disk (Supabase yapılandırılmadı)'} · Cihaz API hazır: {state.summary.deviceReadyCount ?? 0}/{state.summary.totalClips}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyClip === '__beep__'}
            onClick={handleWemosBeepTest}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#E8F5EC] hover:bg-[#DCE7DE] text-[#123E2C] text-xs font-semibold disabled:opacity-60"
          >
            <Volume2 className="w-4 h-4" />
            {busyClip === '__beep__' ? 'Gönderiliyor...' : 'Wemos Bip Testi'}
          </button>
          <button
            type="button"
            disabled={exportingHeader}
            onClick={handleExportAudioHeader}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#123E2C] hover:bg-[#178653] text-white text-xs font-semibold disabled:opacity-60"
          >
            <Download className="w-4 h-4" />
            {exportingHeader ? 'Dönüştürülüyor...' : 'audio_prompts.h Dışa Aktar'}
          </button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}
      {statusMsg && (
        <div className="p-3.5 rounded-xl bg-[#E8F5EC] border border-[#29B56F]/40 text-xs sm:text-sm text-[#19372A]">
          {statusMsg}
        </div>
      )}

      {state.storageWarning && (
        <div
          role="alert"
          className="p-3.5 rounded-xl bg-[#E9A23B]/15 border border-[#E9A23B]/45 text-xs text-[#19372A]"
        >
          <strong>Depolama Uyarısı:</strong> {state.storageWarning}
        </div>
      )}

      {!state.geminiConfigured && (
        <div className="p-3.5 rounded-xl bg-[#E9A23B]/15 border border-[#E9A23B]/40 text-xs text-[#19372A]">
          Sunucuda <strong>GEMINI_API_KEY</strong> tanımlı değil. Kendi sesinizi kaydedebilir veya mevcut kayıtları kullanabilirsiniz; Gemini ses üretimi için Settings &gt; Secrets alanını yapılandırın.
        </div>
      )}

      {/* Mod Seçimi */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {MODE_CARDS.map((card) => {
          const active = state.mode === card.id;
          return (
            <button
              key={card.id}
              type="button"
              disabled={savingConfig}
              onClick={() => patchConfig({ mode: card.id }, `Aktif ses modu: ${card.title}`)}
              className={`p-4 rounded-2xl border text-left transition-colors ${
                active
                  ? 'bg-[#123E2C] text-white border-[#123E2C]'
                  : 'bg-white text-[#19372A] border-[#DCE7DE] hover:border-[#178653]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className={`w-8 h-8 rounded-xl flex items-center justify-center ${active ? 'bg-[#29B56F] text-white' : 'bg-[#E8F5EC] text-[#178653]'}`}>
                  {card.icon}
                </div>
                {active && <span className="text-[11px] font-semibold text-[#A7F3D0]">Aktif</span>}
              </div>
              <div className="font-display font-bold text-sm">{card.title}</div>
              <p className={`text-xs mt-1 leading-relaxed ${active ? 'text-[#E8F5EC]/85' : 'text-[#718277]'}`}>
                {card.desc}
              </p>
            </button>
          );
        })}
      </section>

      {/* Özet & Gemini Ayarları */}
      <section className="bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-[#19372A] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#178653]" /> Gemini TTS Ayarları ({state.ttsModel})
            </h2>
            <p className="text-xs text-[#718277] mt-0.5">
              Hazır önbellek: {state.summary.geminiReadyCount}/{state.summary.totalClips}
              {state.summary.geminiStaleCount > 0 ? ` · Güncellenecek: ${state.summary.geminiStaleCount}` : ''} · Kendi kaydınız: {state.summary.customReadyCount}/{state.summary.totalClips}
            </p>
          </div>

          <button
            type="button"
            disabled={batchGenerating || !state.geminiConfigured}
            onClick={handleGenerateAllMissing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#178653] hover:bg-[#123E2C] text-white text-xs font-semibold disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${batchGenerating ? 'animate-spin' : ''}`} />
            {batchGenerating ? 'Üretiliyor...' : 'Eksik Tüm Gemini Seslerini Üret'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label htmlFor="voice-name" className="block text-xs font-semibold mb-1">Ses Karakteri</label>
            <select
              id="voice-name"
              value={state.voice}
              onChange={(e) => patchConfig({ voice: e.target.value as GeminiVoiceName }, 'Gemini ses karakteri güncellendi.')}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
            >
              {VOICE_OPTIONS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label} — {v.desc}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="voice-style" className="block text-xs font-semibold mb-1">Okuma Tarzı</label>
            <input
              id="voice-style"
              type="text"
              value={draftStyle}
              onChange={(e) => setDraftStyle(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
            />
          </div>

          <div>
            <label htmlFor="voice-vol" className="block text-xs font-semibold mb-1">
              Oynatma Seviyesi: %{state.volume}
            </label>
            <div className="flex items-center gap-2.5 pt-2">
              <Volume2 className="w-4 h-4 text-[#178653] shrink-0" />
              <input
                id="voice-vol"
                type="range"
                min={0}
                max={100}
                value={state.volume}
                onChange={(e) => setState({ ...state, volume: Number(e.target.value) })}
                onMouseUp={() => {
                  void patchConfig({ volume: state.volume });
                  if (wemosIp.trim()) void setWemosAudioVolume(wemosIp, state.volume).catch(() => undefined);
                }}
                onTouchEnd={() => {
                  void patchConfig({ volume: state.volume });
                  if (wemosIp.trim()) void setWemosAudioVolume(wemosIp, state.volume).catch(() => undefined);
                }}
                className="w-full accent-[#178653]"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Sıralı Ses Kayıt Sihirbazı */}
      <section className="bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-[#19372A] flex items-center gap-2">
              <Mic className="w-4 h-4 text-[#178653]" /> Sırayla Kendi Sesini Kaydetme Sihirbazı
            </h2>
            <p className="text-xs text-[#718277]">
              Adım {wizardIndex + 1} / {state.clips.length} — Ekrandaki metni okuyup kaydedin, dinleyin ve sonrakine geçin.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={wizardIndex === 0 || isRecording}
              onClick={() => {
                clearPendingRecording();
                setWizardIndex((i) => Math.max(0, i - 1));
              }}
              className="p-2 rounded-lg border border-[#DCE7DE] hover:bg-[#F5F8F5] disabled:opacity-40"
              aria-label="Önceki anons"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={wizardIndex >= state.clips.length - 1 || isRecording}
              onClick={() => {
                clearPendingRecording();
                setWizardIndex((i) => Math.min(state.clips.length - 1, i + 1));
              }}
              className="p-2 rounded-lg border border-[#DCE7DE] hover:bg-[#F5F8F5] disabled:opacity-40"
              aria-label="Sonraki anons"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* İlerleme Çubuğu */}
        <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5">
          {state.clips.map((c, idx) => (
            <button
              key={c.id}
              type="button"
              disabled={isRecording}
              onClick={() => {
                clearPendingRecording();
                setWizardIndex(idx);
              }}
              title={c.label}
              className={`h-8 rounded-lg text-[11px] font-mono-tabular font-semibold border transition-colors ${
                idx === wizardIndex
                  ? 'bg-[#123E2C] text-white border-[#123E2C]'
                  : c.customRecorded
                    ? 'bg-[#E8F5EC] text-[#178653] border-[#29B56F]/50'
                    : 'bg-[#F5F8F5] text-[#718277] border-[#DCE7DE]'
              }`}
            >
              {idx + 1}
            </button>
          ))}
        </div>

        {/* Aktif Adım Kutusu */}
        <div className="p-4 rounded-xl bg-[#F5F8F5] border border-[#DCE7DE] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-mono-tabular text-[#178653] font-semibold">
                {activeWizardClip.enumName}
              </div>
              <div className="font-display text-lg font-bold text-[#19372A]">
                {activeWizardClip.label}
              </div>
              <p className="text-xs text-[#718277]">{activeWizardClip.triggerHint}</p>
            </div>
            {activeWizardClip.customRecorded && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#178653]">
                <CheckCircle2 className="w-4 h-4" /> Kayıt mevcut ({formatKb(activeWizardClip.customSizeBytes)})
              </span>
            )}
          </div>

          <div className="p-3.5 rounded-xl bg-white border border-[#DCE7DE] text-sm font-medium text-[#19372A]">
            “{draftTexts[activeWizardClip.id] ?? activeWizardClip.text}”
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isRecording ? (
              <button
                type="button"
                onClick={handleStartRecording}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#D95757] hover:bg-[#B83E3E] text-white text-xs font-semibold"
              >
                <Mic className="w-4 h-4" /> Kaydı Başlat
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStopRecording}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#19372A] text-white text-xs font-semibold"
              >
                <Square className="w-3.5 h-3.5 fill-current" /> Kaydı Durdur ({recordSeconds} sn)
              </button>
            )}

            <label className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white border border-[#DCE7DE] hover:bg-[#E8F5EC] text-[#19372A] text-xs font-semibold cursor-pointer">
              <Upload className="w-3.5 h-3.5" /> Dosya Yükle
              <input
                type="file"
                accept="audio/*"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  e.target.value = '';
                  void handleUploadCustomFile(activeWizardClip.id, file);
                }}
              />
            </label>

            {pendingBlob && pendingPreviewUrl && (
              <>
                <button
                  type="button"
                  onClick={() => void playClipBlobNow(pendingBlob, state.volume)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white border border-[#DCE7DE] text-[#123E2C] text-xs font-semibold"
                >
                  <Play className="w-3.5 h-3.5" /> Dinle
                </button>
                <button
                  type="button"
                  disabled={busyClip === activeWizardClip.id}
                  onClick={() => handleSaveCustomBlob(activeWizardClip.id, pendingBlob, true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#178653] hover:bg-[#123E2C] text-white text-xs font-semibold disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {wizardIndex < state.clips.length - 1 ? 'Kaydet ve Sonrakine Geç' : 'Kaydet ve Bitir'}
                </button>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Tüm Anonslar Listesi */}
      <section className="bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold text-[#19372A]">
            Tüm Anons Metinleri ve Ses Dosyaları (10 Klip)
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={savingConfig}
              onClick={handleResetTexts}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#DCE7DE] text-xs font-semibold text-[#718277] hover:text-[#19372A]"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Varsayılan Metinler
            </button>
            <button
              type="button"
              disabled={savingConfig}
              onClick={handleSaveTextAndStyle}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#178653] hover:bg-[#123E2C] text-white text-xs font-semibold disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" /> Metinleri Kaydet
            </button>
          </div>
        </div>

        <div className="divide-y divide-[#DCE7DE]">
          {state.clips.map((clip, idx) => (
            <div key={clip.id} className="py-4 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-tabular text-[11px] text-[#718277]">#{idx + 1}</span>
                    <span className="font-display font-bold text-sm text-[#19372A]">{clip.label}</span>
                    <span className="font-mono-tabular text-[11px] text-[#178653]">{clip.enumName}</span>
                  </div>
                  <input
                    type="text"
                    value={draftTexts[clip.id] ?? clip.text}
                    onChange={(e) => setDraftTexts((prev) => ({ ...prev, [clip.id]: e.target.value }))}
                    className="w-full px-3 py-1.5 rounded-lg border border-[#DCE7DE] bg-[#F5F8F5] text-xs sm:text-sm text-[#19372A]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-3 text-[#718277]">
                  <span className={clip.deviceReady ? 'text-[#178653] font-semibold' : 'text-[#D95757] font-semibold'}>
                    Cihaz API: {clip.deviceReady ? `Hazır (${clip.deviceSource === 'custom' ? 'Yüklü WAV' : 'Gemini WAV'})` : 'Yok (404)'}
                  </span>
                  <span className={clip.customRecorded ? 'text-[#178653] font-semibold' : ''}>
                    Yüklü/Kayıt WAV: {clip.customRecorded ? `Hazır (${formatKb(clip.customSizeBytes)})` : 'Yok'}
                  </span>
                  <span className={clip.geminiCached ? (clip.geminiCacheStale ? 'text-[#B47412] font-semibold' : 'text-[#178653] font-semibold') : ''}>
                    Gemini WAV: {clip.geminiCached ? (clip.geminiCacheStale ? `Güncellenmeli (${formatKb(clip.geminiSizeBytes)})` : `Hazır (${formatKb(clip.geminiSizeBytes)})`) : 'Yok'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#DCE7DE] hover:bg-[#F5F8F5] text-[#19372A] font-semibold cursor-pointer">
                    <Upload className="w-3 h-3" /> MP3/WAV Yükle
                    <input
                      type="file"
                      accept="audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/ogg,audio/mp4,audio/webm,audio/*"
                      className="sr-only"
                      disabled={busyClip === clip.id}
                      onChange={(e) => {
                        const file = e.target.files?.[0] ?? null;
                        e.target.value = '';
                        void handleUploadCustomFile(clip.id, file);
                      }}
                    />
                  </label>
                  {clip.bundledAvailable && (
                    <button
                      type="button"
                      disabled={busyClip === clip.id}
                      onClick={() => handleImportBundledMp3(clip.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#E8F5EC] hover:bg-[#DCE7DE] text-[#123E2C] font-semibold"
                    >
                      <Upload className="w-3 h-3" /> Hazır MP3 Aktar
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyClip === clip.id}
                    onClick={() => handleTriggerOnWemos(clip.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#178653] hover:bg-[#123E2C] text-white font-semibold"
                  >
                    <Radio className="w-3 h-3" /> Kartta Çal
                  </button>
                  {clip.deviceReady && (
                    <button
                      type="button"
                      disabled={busyClip === clip.id}
                      onClick={() => handlePlay(clip.id, clip.deviceSource === 'gemini' ? 'gemini' : 'custom', true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#123E2C] text-white font-semibold"
                    >
                      <Play className="w-3 h-3" /> Dinle
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyClip === clip.id || !state.geminiConfigured}
                    onClick={() => handleGenerateOne(clip.id, clip.geminiCached)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#DCE7DE] hover:bg-[#F5F8F5] text-[#19372A] font-semibold disabled:opacity-40"
                  >
                    <RefreshCw className={`w-3 h-3 ${busyClip === clip.id ? 'animate-spin' : ''}`} />
                    {clip.geminiCached ? 'Gemini Yenile' : 'Gemini Üret'}
                  </button>
                  {clip.geminiCached && (
                    <button
                      type="button"
                      disabled={busyClip === clip.id}
                      onClick={() => handleDeleteGemini(clip.id)}
                      className="p-1.5 rounded-lg border border-[#DCE7DE] text-[#718277] hover:text-[#D95757]"
                      title="Gemini WAV kaydını sil"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                  {clip.customRecorded && (
                    <button
                      type="button"
                      disabled={busyClip === clip.id}
                      onClick={() => handleDeleteCustom(clip.id)}
                      className="p-1.5 rounded-lg border border-[#DCE7DE] text-[#718277] hover:text-[#D95757]"
                      title="Yüklü/kayıtlı WAV dosyasını sil"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      clearPendingRecording();
                      setWizardIndex(idx);
                      window.scrollTo({ top: 320, behavior: 'smooth' });
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#DCE7DE] hover:bg-[#F5F8F5] text-[#19372A] font-semibold"
                  >
                    <Mic className="w-3 h-3" /> Kaydet
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
