import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Camera,
  CheckCircle2,
  Cpu,
  Play,
  Radio,
  RefreshCw,
  ShieldAlert,
  Square,
  Upload,
  Wifi,
  XCircle,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/UiStates';
import { api, ApiError } from '../../lib/api';
import { formatIstanbulDateTime, formatNumberTR, formatWeight, materialColor, materialLabel } from '../../lib/formatters';
import {
  authorizeWemosServo,
  buildCameraEndpointUrl,
  captureFrameFromDeneyap,
  fetchWemosDiagnostics,
  fetchWemosStatus,
  rejectWemosScan,
  testDeneyapCamera,
  type WemosDiagnosticsResponse,
  type WemosStatusResponse,
} from '../../lib/hardwareClient';
import type { DeviceConfig, MaterialType, RecyclingEvent } from '../../types';

interface OverviewPayload {
  kpis_24h: { items: number; weight_kg: number; points: number; active_students: number };
  totals: {
    total_students: number;
    pending_rfid: number;
    pending_redemptions: number;
    material_distribution: { pet: number; glass: number; metal: number };
  };
  recent_events: RecyclingEvent[];
}

type PipelineStage = 'idle' | 'rfid' | 'camera' | 'gemini' | 'decision' | 'servo' | 'database' | 'error';

export const AdminOverviewMachine: React.FC<{ onNavigate: (tab: string) => void }> = ({ onNavigate }) => {
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [config, setConfig] = useState<DeviceConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Local Hardware Connection State (Never auto-starts on page load)
  const [pollingActive, setPollingActive] = useState(false);
  const [wemosReachable, setWemosReachable] = useState<'idle' | 'ok' | 'error'>('idle');
  const [wemosStatus, setWemosStatus] = useState<WemosStatusResponse | null>(null);
  const [wemosDiagnostics, setWemosDiagnostics] = useState<WemosDiagnosticsResponse | null>(null);
  const [wemosError, setWemosError] = useState<string | null>(null);

  const [cameraState, setCameraState] = useState<{
    reachable: boolean;
    verified: boolean;
    message: string;
  }>({
    reachable: false,
    verified: false,
    message: 'Henüz doğrulanmadı (Yerel cihazlara bağlan ile test edin)',
  });

  // Active Scan Pipeline Visual State
  const [stage, setStage] = useState<PipelineStage>('idle');
  const [stageNote, setStageNote] = useState<string>('Bekleniyor — Kart okutulduğunda akış başlar.');
  const [lastUidMasked, setLastUidMasked] = useState<string>('—');
  const [lastScanId, setLastScanId] = useState<string>('—');
  const [lastMatchName, setLastMatchName] = useState<string>('—');
  const [capturedPreviewUrl, setCapturedPreviewUrl] = useState<string | null>(null);
  const [lastClassification, setLastClassification] = useState<{
    material: string;
    confidence: number;
    reason: string;
    servoGpio: number | null;
    authorized: boolean;
  } | null>(null);

  // Manual image test (Gemini endpoint verification without hardware)
  const [manualTestBusy, setManualTestBusy] = useState(false);
  const [manualTestResult, setManualTestResult] = useState<string | null>(null);

  const busyRef = useRef(false);
  const processedScansRef = useRef<Set<string>>(new Set());
  const streamImgRef = useRef<HTMLImageElement | null>(null);

  const loadServerData = () => {
    setError(null);
    Promise.all([
      api.get<OverviewPayload>('/api/admin/overview'),
      api.get<{ config: DeviceConfig }>('/api/admin/device-config'),
    ])
      .then(([ov, cfg]) => {
        setOverview(ov);
        setConfig(cfg.config);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Yönetici verileri yüklenemedi.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadServerData();
  }, []);

  const handleConnectLocalHardware = async () => {
    if (!config) return;
    setWemosError(null);

    if (!config.wemos_ip.trim()) {
      setWemosReachable('error');
      setWemosError('Önce Donanım / Kamera Ayarları sekmesinden Wemos IP adresini kaydedin.');
      return;
    }

    try {
      const [status, diag] = await Promise.all([
        fetchWemosStatus(config.wemos_ip),
        fetchWemosDiagnostics(config.wemos_ip).catch(() => null),
      ]);
      setWemosReachable('ok');
      setWemosStatus(status);
      if (diag) setWemosDiagnostics(diag);
      setPollingActive(true);
      setStage('idle');
      setStageNote('Wemos D1 R32 bağlantısı aktif. Kart okutulması bekleniyor.');
    } catch (err) {
      setWemosReachable('error');
      setPollingActive(false);
      setWemosError(err instanceof Error ? err.message : 'Wemos cihazına bağlanılamadı.');
    }

    if (config.camera_ip.trim()) {
      const camRes = await testDeneyapCamera({
        cameraIp: config.camera_ip,
        mode: config.camera_mode,
        statusPath: config.camera_status_path,
        capturePath: config.camera_capture_path,
        streamPath: config.camera_stream_path,
      });
      setCameraState({
        reachable: camRes.reachable,
        verified: camRes.imageEndpointVerified,
        message: camRes.statusMessage,
      });
      if (camRes.previewDataUrl) {
        setCapturedPreviewUrl(camRes.previewDataUrl);
      }
    }
  };

  const handleDisconnect = () => {
    setPollingActive(false);
    setStage('idle');
    setStageNote('Yerel cihaz izleme durduruldu.');
  };

  // Controlled polling loop when admin explicitly started it
  useEffect(() => {
    if (!pollingActive || !config?.wemos_ip) return;

    let cancelled = false;
    const intervalMs = Math.max(1000, Math.min(3000, config.poll_interval_ms || 1250));

    const runPoll = async () => {
      if (cancelled || busyRef.current) return;
      try {
        const st = await fetchWemosStatus(config.wemos_ip);
        if (cancelled) return;
        setWemosReachable('ok');
        setWemosStatus(st);
        setWemosError(null);

        if (st.state === 'waiting' && st.scanId && !processedScansRef.current.has(st.scanId)) {
          busyRef.current = true;
          processedScansRef.current.add(st.scanId);
          setLastScanId(st.scanId);
          await executeScanPipeline(st, config);
          busyRef.current = false;
        }
      } catch (err) {
        if (!cancelled) {
          setWemosReachable('error');
          setWemosError(err instanceof Error ? err.message : 'Bağlantı kesildi.');
        }
        busyRef.current = false;
      }
    };

    const timer = window.setInterval(runPoll, intervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [pollingActive, config]);

  const executeScanPipeline = async (st: WemosStatusResponse, cfg: DeviceConfig) => {
    setCapturedPreviewUrl(null);
    setLastClassification(null);

    try {
      // 1. RFID Eşleşme
      setStage('rfid');
      setStageNote('RFID kart sunucu üzerinden doğrulanıyor...');
      let resolved: { matched: boolean; userId?: string; fullName?: string; className?: string; uidMasked: string; reason?: string };
      try {
        resolved = await api.post('/api/admin/scans/resolve', {
          scanId: st.scanId,
          uid: st.uid,
        });
      } catch (err) {
        const reason = err instanceof ApiError ? err.message : 'Kart onaylı değil';
        setLastUidMasked('••••');
        setLastMatchName(reason);
        setStage('error');
        setStageNote(`Reddedildi: ${reason}`);
        await rejectWemosScan(cfg.wemos_ip, st.scanId, 'KART ONAYSIZ').catch(() => undefined);
        return;
      }

      setLastUidMasked(resolved.uidMasked);
      setLastMatchName(`${resolved.fullName} (${resolved.className})`);

      // 2. Kamera bekleme & fotoğraf çekme
      setStage('camera');
      const delayMs = cfg.camera_delay_ms || 3000;
      setStageNote(`Kart eşleşti (${resolved.fullName}). Kamera için ${(delayMs / 1000).toFixed(1)} sn bekleniyor...`);
      await new Promise((r) => setTimeout(r, delayMs));

      const frame = await captureFrameFromDeneyap({
        cameraIp: cfg.camera_ip,
        mode: cfg.camera_mode,
        capturePath: cfg.camera_capture_path,
        streamImgEl: streamImgRef.current,
      });
      setCapturedPreviewUrl(frame.dataUrl);

      // 3. Gemini Sınıflandırma
      setStage('gemini');
      setStageNote('Görüntü sunucuda Gemini ile sınıflandırılıyor...');
      const cls = await api.post<{
        ok: boolean;
        material: string;
        confidence: number;
        reason: string;
        authorized: boolean;
        servoGpio: number | null;
        rejectionReason: string | null;
      }>('/api/admin/scans/classify', {
        scanId: st.scanId,
        imageBase64: frame.base64,
        mimeType: frame.mimeType,
      });

      setLastClassification({
        material: cls.material,
        confidence: cls.confidence,
        reason: cls.reason,
        servoGpio: cls.servoGpio,
        authorized: cls.authorized,
      });

      // 4. Karar
      setStage('decision');
      if (!cls.authorized || !['pet', 'glass', 'metal'].includes(cls.material)) {
        const rejMsg = cls.rejectionReason || 'Atık uygun değil';
        setStage('error');
        setStageNote(`Reddedildi: ${rejMsg}`);
        await rejectWemosScan(cfg.wemos_ip, st.scanId, 'UYGUN DEGIL').catch(() => undefined);
        return;
      }

      // 5. İlgili Servo Açma
      setStage('servo');
      setStageNote(`GPIO${cls.servoGpio} (${materialLabel(cls.material as MaterialType)}) PWM komutu gönderiliyor...`);
      const servoRes = await authorizeWemosServo(
        cfg.wemos_ip,
        st.scanId,
        cls.material as MaterialType,
        {
          openAngle: cfg.servo_open_angle,
          closedAngle: cfg.servo_closed_angle,
          openMs: cfg.servo_open_ms,
        }
      );

      // 6. Veritabanı ve Puan Yazma (yalnızca Wemos 200 OK sonrası)
      setStage('database');
      setStageNote('Puan defteri, görevler ve rozetler güncelleniyor...');
      const completion = await api.post<{ pointsAwarded: number; newBalance: number }>('/api/admin/scans/complete', {
        scanId: st.scanId,
        userId: resolved.userId,
        material: cls.material,
        confidence: cls.confidence,
        verificationNote: servoRes.note || 'PWM komutu gönderildi; fiziksel hareket gözle kontrol edilmeli',
      });

      setStageNote(
        `Tamamlandı! ${resolved.fullName} +${completion.pointsAwarded} puan kazandı (GPIO${servoRes.servoGpio} PWM komutu gönderildi; fiziksel hareket gözle kontrol edilmeli).`
      );
      loadServerData();

      // Gizlilik: önizleme görüntüsünü kısa süre sonra bellekten temizle
      window.setTimeout(() => setCapturedPreviewUrl(null), 15000);
    } catch (err) {
      setStage('error');
      setStageNote(
        `İşlem hatası (puan yazılmadı): ${err instanceof Error ? err.message : 'Bilinmeyen hata'}`
      );
    }
  };

  const handleManualClassifyFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setManualTestBusy(true);
    setManualTestResult(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Dosya okunamadı'));
        reader.readAsDataURL(file);
      });
      setCapturedPreviewUrl(dataUrl);
      const base64 = dataUrl.split(',')[1] || '';
      const mimeType = file.type === 'image/png' ? 'image/png' : file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
      const res = await api.post<{
        material: string;
        confidence: number;
        reason: string;
        authorized: boolean;
        servoGpio: number | null;
        rejectionReason: string | null;
      }>('/api/admin/scans/classify', {
        scanId: `manual-test-${Date.now()}`,
        imageBase64: base64,
        mimeType,
      });
      setLastClassification({
        material: res.material,
        confidence: res.confidence,
        reason: res.reason,
        servoGpio: res.servoGpio,
        authorized: res.authorized,
      });
      setManualTestResult(
        `Sonuç: ${materialLabel(res.material as MaterialType)} · Güven %${res.confidence} · ${
          res.authorized ? `Yetkili Servo: GPIO${res.servoGpio}` : `Red: ${res.rejectionReason}`
        } (Test modu — veritabanına puan yazılmadı)`
      );
    } catch (err) {
      setManualTestResult(err instanceof ApiError ? err.message : 'Gemini testi başarısız.');
    } finally {
      setManualTestBusy(false);
      e.target.value = '';
    }
  };

  if (loading) return <LoadingSkeleton rows={4} />;
  if (error && !overview) return <ErrorBanner message={error} onRetry={loadServerData} />;
  if (!overview || !config) return null;

  const distData = [
    { name: 'PET', count: overview.totals.material_distribution.pet, color: materialColor('pet') },
    { name: 'Cam', count: overview.totals.material_distribution.glass, color: materialColor('glass') },
    { name: 'Metal', count: overview.totals.material_distribution.metal, color: materialColor('metal') },
  ];

  const steps: Array<{ id: PipelineStage; label: string }> = [
    { id: 'rfid', label: '1. RFID' },
    { id: 'camera', label: '2. Kamera' },
    { id: 'gemini', label: '3. Gemini' },
    { id: 'decision', label: '4. Karar' },
    { id: 'servo', label: '5. İlgili Servo' },
    { id: 'database', label: '6. Puan Defteri' },
  ];

  const activeServoGpio = lastClassification?.authorized ? lastClassification.servoGpio : null;

  return (
    <div className="space-y-6 animate-page-enter">
      {/* Üst Bağlantı Kontrol Çubuğu */}
      <div className="bg-[#123E2C] text-white rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="text-xs text-[#E8F5EC]/75">
            {config.bin_name} · Güven Eşiği: %{config.confidence_threshold} · Bekleme: {config.camera_delay_ms} ms
          </div>
          <h1 className="font-display text-xl sm:text-2xl font-bold mt-0.5">
            Makine Kontrolü ve Genel Bakış
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!pollingActive ? (
            <button
              type="button"
              onClick={handleConnectLocalHardware}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#29B56F] hover:bg-[#178653] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
            >
              <Play className="w-4 h-4" />
              Yerel Cihazlara Bağlan
            </button>
          ) : (
            <button
              type="button"
              onClick={handleDisconnect}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#D95757] text-white text-xs sm:text-sm font-semibold whitespace-nowrap"
            >
              <Square className="w-4 h-4" />
              İzlemeyi Durdur
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('hardware')}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold whitespace-nowrap"
          >
            Donanım / IP Ayarları
          </button>
          <button
            type="button"
            onClick={loadServerData}
            aria-label="Verileri yenile"
            className="p-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {wemosError && <ErrorBanner message={wemosError} />}

      {/* Cihaz Durum Kartları */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-4 flex items-start gap-3">
          <Wifi className={`w-5 h-5 shrink-0 mt-0.5 ${wemosReachable === 'ok' ? 'text-[#29B56F]' : 'text-[#718277]'}`} />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[#718277]">Wemos D1 R32 (ESP32)</div>
            <div className="font-display font-bold text-sm text-[#19372A] mt-0.5">
              {wemosReachable === 'ok' ? 'Erişilebilir (Canlı)' : wemosReachable === 'error' ? 'Erişilemiyor' : 'Bağlantı Başlatılmadı'}
            </div>
            <div className="text-xs text-[#718277] mt-1 font-mono-tabular truncate">
              {config.wemos_ip || 'IP tanımlanmadı'} {wemosStatus ? `· RSSI ${wemosStatus.rssi} dBm` : ''}
            </div>
          </div>
        </div>

        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-4 flex items-start gap-3">
          <Camera className={`w-5 h-5 shrink-0 mt-0.5 ${cameraState.verified ? 'text-[#29B56F]' : 'text-[#E9A23B]'}`} />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[#718277]">Deneyap Kart 1A Kamera</div>
            <div className="font-display font-bold text-sm text-[#19372A] mt-0.5">
              {cameraState.verified
                ? 'Görüntü Alınıyor'
                : cameraState.reachable
                  ? 'IP Erişilebilir · Endpoint Doğrulanmadı'
                  : 'Doğrulanmadı'}
            </div>
            <div className="text-xs text-[#718277] mt-1">{cameraState.message}</div>
          </div>
        </div>

        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-4 flex items-start gap-3">
          <Radio className="w-5 h-5 text-[#178653] shrink-0 mt-0.5" />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[#718277]">Son RFID Tarama</div>
            <div className="font-mono-tabular font-bold text-sm text-[#19372A] mt-0.5">
              {lastUidMasked} · {lastMatchName}
            </div>
            <div className="text-xs text-[#718277] mt-1 truncate">Tarama ID: {lastScanId}</div>
          </div>
        </div>
      </div>

      {/* Anlık İşlem Aşaması + 3 Servo Yönlendirme Görseli + Kamera Önizleme */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-5">
          <div>
            <h2 className="font-display text-base font-bold text-[#19372A]">Anlık İşlem Akışı ve 3 Servo Yönlendirme</h2>
            <p className="text-xs text-[#718277] mt-0.5">{stageNote}</p>
          </div>

          {/* 6 Adımlı Süreç Barı */}
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
            {steps.map((s) => {
              const active = stage === s.id;
              return (
                <div
                  key={s.id}
                  className={`p-2.5 rounded-xl border text-center text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[#178653] text-white border-[#178653]'
                      : 'bg-[#F5F8F5] text-[#718277] border-[#DCE7DE]'
                  }`}
                >
                  {s.label}
                </div>
              );
            })}
          </div>

          {/* 3 Servo Görseli (Aynı anda sadece biri açılır) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {(
              [
                { mat: 'pet', gpio: 13, title: 'PET Haznesi', color: '#347FCB' },
                { mat: 'glass', gpio: 32, title: 'Cam Haznesi', color: '#1A9B8A' },
                { mat: 'metal', gpio: 33, title: 'Metal Haznesi', color: '#77838D' },
              ] as const
            ).map((sv) => {
              const isSelected = activeServoGpio === sv.gpio;
              return (
                <div
                  key={sv.gpio}
                  className={`p-3.5 rounded-xl border transition-all ${
                    isSelected ? 'bg-[#E8F5EC] border-[#29B56F]' : 'bg-[#F5F8F5] border-[#DCE7DE]'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-bold text-[#19372A]">{sv.title}</span>
                    <span className="font-mono-tabular text-[11px] font-semibold" style={{ color: sv.color }}>
                      GPIO {sv.gpio}
                    </span>
                  </div>
                  <div className="text-xs font-semibold text-[#19372A]">
                    {isSelected ? 'PWM Açma Komutu Gönderildi' : 'Kapalı Konum'}
                  </div>
                  <div className="text-[11px] text-[#718277] mt-0.5">
                    {isSelected ? 'Fiziksel hareket gözle kontrol edilmeli' : `Açı: ${config.servo_closed_angle}°`}
                  </div>
                </div>
              );
            })}
          </div>

          {lastClassification && (
            <div className="p-3.5 rounded-xl bg-[#F5F8F5] border border-[#DCE7DE] flex items-start gap-2.5 text-xs">
              {lastClassification.authorized ? (
                <CheckCircle2 className="w-4 h-4 text-[#29B56F] shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 text-[#D95757] shrink-0 mt-0.5" />
              )}
              <div>
                <strong>
                  Gemini: {materialLabel(lastClassification.material as MaterialType)} (%
                  {lastClassification.confidence})
                </strong>
                <p className="text-[#718277] mt-0.5">{lastClassification.reason}</p>
              </div>
            </div>
          )}
        </div>

        {/* Kamera Önizleme ve Gemini Fotoğraf Testi */}
        <div className="lg:col-span-5 bg-white border border-[#DCE7DE] rounded-2xl p-5 flex flex-col justify-between space-y-4">
          <div>
            <h2 className="font-display text-base font-bold text-[#19372A] mb-2">
              Kamera Önizleme Katmanı
            </h2>
            <div className="aspect-video w-full rounded-xl bg-[#123E2C]/5 border border-[#DCE7DE] overflow-hidden flex items-center justify-center relative">
              {capturedPreviewUrl ? (
                <img
                  src={capturedPreviewUrl}
                  alt="Kamera yakalama görüntüsü"
                  className="w-full h-full object-contain"
                />
              ) : config.camera_mode === 'mjpeg_stream' && config.camera_ip ? (
                <img
                  ref={streamImgRef}
                  src={buildCameraEndpointUrl(config.camera_ip, config.camera_stream_path)}
                  alt="Canlı Deneyap MJPEG akışı"
                  crossOrigin="anonymous"
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="text-center p-4 text-xs text-[#718277]">
                  <Camera className="w-7 h-7 mx-auto mb-2 opacity-50" />
                  Gerçek kamera karesi yakalandığında burada gösterilir.
                </div>
              )}
            </div>
          </div>

          <div className="pt-3 border-t border-[#DCE7DE] space-y-2">
            <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#E8F5EC] hover:bg-[#DCE7DE] text-[#123E2C] text-xs font-semibold cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              {manualTestBusy ? 'Gemini Analiz Ediyor...' : 'Fotoğraf Yükleyerek Gemini Testi Yap'}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                disabled={manualTestBusy}
                onChange={handleManualClassifyFile}
              />
            </label>
            {manualTestResult && (
              <p className="text-xs text-[#19372A] bg-[#F5F8F5] p-2.5 rounded-xl border border-[#DCE7DE]">
                {manualTestResult}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Son 24 Saat KPI'ları + Bekleyen İşlem Uyarıları */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-4">
          <div className="text-xs text-[#718277]">Son 24 Saat Atık</div>
          <div className="font-display text-2xl font-bold text-[#19372A] tabular-nums mt-1">
            {overview.kpis_24h.items} adet
          </div>
        </div>
        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-4">
          <div className="text-xs text-[#718277]">Son 24 Saat Ağırlık</div>
          <div className="font-display text-2xl font-bold text-[#19372A] tabular-nums mt-1">
            {formatNumberTR(overview.kpis_24h.weight_kg, 2)} kg
          </div>
        </div>
        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-4">
          <div className="text-xs text-[#718277]">Son 24 Saat Puan</div>
          <div className="font-display text-2xl font-bold text-[#178653] tabular-nums mt-1">
            +{overview.kpis_24h.points}
          </div>
        </div>
        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-4">
          <div className="text-xs text-[#718277]">Bekleyen Onaylar</div>
          <div className="font-display text-sm font-bold text-[#19372A] mt-1 tabular-nums">
            <button type="button" onClick={() => onNavigate('students')} className="hover:underline text-[#178653]">
              {overview.totals.pending_rfid} RFID Kart
            </button>
            {' · '}
            <button type="button" onClick={() => onNavigate('rewards')} className="hover:underline text-[#7866C6]">
              {overview.totals.pending_redemptions} Ödül Talebi
            </button>
          </div>
        </div>
      </div>

      {/* Donanım Sağlık Raporu + Malzeme Dağılımı */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-[#178653]" />
            <h2 className="font-display text-base font-bold text-[#19372A]">Donanım Sağlık Raporu</h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="p-3 rounded-xl bg-[#F5F8F5] border border-[#DCE7DE]">
              <div className="font-semibold">MFRC522 RFID (SPI)</div>
              <div className="text-[#718277] mt-0.5 font-mono-tabular">
                {wemosDiagnostics
                  ? `VersionReg: ${wemosDiagnostics.rfid.versionReg} (${wemosDiagnostics.rfid.ok ? 'OK' : 'Hata'})`
                  : 'Bağlantı bekleniyor'}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#F5F8F5] border border-[#DCE7DE]">
              <div className="font-semibold">LCD I2C (GPIO 21/22)</div>
              <div className="text-[#718277] mt-0.5">
                {wemosDiagnostics ? (wemosDiagnostics.lcd.i2cAck ? 'I2C ACK alındı' : 'Yanıt yok') : 'Bağlantı bekleniyor'}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#F5F8F5] border border-[#DCE7DE]">
              <div className="font-semibold">IR Sensör (GPIO 14)</div>
              <div className="text-[#718277] mt-0.5 font-mono-tabular">
                {wemosDiagnostics
                  ? `Ham: ${wemosDiagnostics.ir.raw} (${wemosDiagnostics.ir.blocked ? 'ENGEL VAR' : 'Açık'})`
                  : 'Bağlantı bekleniyor'}
              </div>
              <div className="text-[11px] text-[#E9A23B] mt-1">
                Tek ortak sensör; 3 hazne doluluğu bağımsız olarak henüz izlenmiyor.
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#F5F8F5] border border-[#DCE7DE]">
              <div className="font-semibold">3 Servo PWM Kanalları</div>
              <div className="text-[#718277] mt-0.5">
                {wemosDiagnostics
                  ? `PET(13): ${wemosDiagnostics.servos.pet.pwmAttached ? 'Hazır' : 'Yok'} · Cam(32): ${wemosDiagnostics.servos.glass.pwmAttached ? 'Hazır' : 'Yok'} · Metal(33): ${wemosDiagnostics.servos.metal.pwmAttached ? 'Hazır' : 'Yok'}`
                  : 'Bağlantı bekleniyor'}
              </div>
              <div className="text-[11px] text-[#718277] mt-1">
                PWM kanalı hazır — mekanik hareket gözle kontrol edilmeli (verified: false)
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6 bg-white border border-[#DCE7DE] rounded-2xl p-5">
          <div className="flex items-center gap-2 mb-3">
            <Activity className="w-4 h-4 text-[#178653]" />
            <h2 className="font-display text-base font-bold text-[#19372A]">Toplam Malzeme Dağılımı</h2>
          </div>
          <div className="h-48 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={distData} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#DCE7DE" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#19372A' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#718277' }} />
                <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #DCE7DE', fontSize: 12 }} />
                <Bar dataKey="count" name="Adet" radius={[8, 8, 0, 0]}>
                  {distData.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Son İşlemler */}
      <div className="bg-white border border-[#DCE7DE] rounded-2xl p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-display text-base font-bold text-[#19372A]">Son Doğrulanan İşlemler</h2>
          <button
            type="button"
            onClick={() => onNavigate('events')}
            className="text-xs font-semibold text-[#178653] hover:underline"
          >
            Tüm Geçmiş
          </button>
        </div>

        {overview.recent_events.length === 0 ? (
          <EmptyState
            title="Henüz geri dönüşüm işlemi yok"
            description="Onaylı bir öğrenci kartı okutulup kamera + Gemini doğrulaması tamamlandığında kayıtlar burada görünür."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#DCE7DE] text-xs text-[#718277]">
                  <th className="py-2 pr-3 font-medium">Tarih</th>
                  <th className="py-2 pr-3 font-medium">Öğrenci</th>
                  <th className="py-2 pr-3 font-medium">Sınıf</th>
                  <th className="py-2 pr-3 font-medium">Malzeme</th>
                  <th className="py-2 pr-3 font-medium">Ağırlık</th>
                  <th className="py-2 pr-3 font-medium">Servo</th>
                  <th className="py-2 text-right font-medium">Puan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE7DE]/60">
                {overview.recent_events.map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-2.5 pr-3 text-xs text-[#718277] tabular-nums whitespace-nowrap">
                      {formatIstanbulDateTime(ev.created_at)}
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-[#19372A]">{ev.student_name}</td>
                    <td className="py-2.5 pr-3 text-xs text-[#718277]">{ev.class_name}</td>
                    <td className="py-2.5 pr-3 font-semibold">{materialLabel(ev.material)}</td>
                    <td className="py-2.5 pr-3 text-xs text-[#718277] tabular-nums">{formatWeight(ev.weight_g)}</td>
                    <td className="py-2.5 pr-3 text-xs font-mono-tabular">GPIO{ev.servo_gpio}</td>
                    <td className="py-2.5 text-right font-bold text-[#178653] tabular-nums">+{ev.points_awarded}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Yerel Ağ İzni Notu */}
      <div className="p-4 rounded-2xl bg-white border border-[#DCE7DE] flex items-start gap-3 text-xs text-[#718277]">
        <ShieldAlert className="w-4 h-4 text-[#178653] shrink-0 mt-0.5" />
        <span>
          Güvenlik ve Ağ Mimari Notu: Wemos ve Deneyap Kamera istekleri yalnızca yönetici tarayıcısından yerel ağa
          gönderilir. Öğrenci arayüzü yerel IP isteği yapmaz. HTTPS üzerinden yerel cihaza bağlanırken Chrome izin
          penceresinde &ldquo;Yerel Ağ Erişimi&rdquo; iznini onaylamanız gerekir.
        </span>
      </div>
    </div>
  );
};
