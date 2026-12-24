import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  Wrench,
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
  fetchDeneyapStatus,
  fetchSingleCameraBlob,
  fetchWemosDiagnostics,
  fetchWemosStatus,
  rejectWemosScan,
  runWemosServoTest,
  servoPinLabel,
  setWemosIrActiveLevel,
  testDeneyapCamera,
  type WemosDiagnosticsResponse,
  type WemosStatusResponse,
} from '../../lib/hardwareClient';
import type { DeviceConfig, MaterialType, RecyclingEvent } from '../../types';
import { isVoiceClipId, triggerVoiceEventForMachine, type VoiceClipId } from '../../lib/voiceClient';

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

  // Yerel donanım izleme ve anlık yenileme durumları
  const [pollingActive, setPollingActive] = useState(false);
  const [wemosReachable, setWemosReachable] = useState<'idle' | 'ok' | 'error'>('idle');
  const [wemosStatus, setWemosStatus] = useState<WemosStatusResponse | null>(null);
  const [wemosDiagnostics, setWemosDiagnostics] = useState<WemosDiagnosticsResponse | null>(null);
  const [wemosError, setWemosError] = useState<string | null>(null);

  const [cameraState, setCameraState] = useState<{
    reachable: boolean;
    cameraReady: boolean;
    verified: boolean;
    message: string;
  }>({
    reachable: false,
    cameraReady: false,
    verified: false,
    message: 'Henüz doğrulanmadı (Yerel cihazlara bağlan ile test edin)',
  });

  // Canlı kamera önizleme ve anlık kare yenileme
  const [livePreviewActive, setLivePreviewActive] = useState(false);
  const [livePreviewUrl, setLivePreviewUrl] = useState<string | null>(null);
  const [snapshotBusy, setSnapshotBusy] = useState(false);
  const [lastFrameTime, setLastFrameTime] = useState<string | null>(null);
  const [cameraPreviewError, setCameraPreviewError] = useState<string | null>(null);
  const [streamNonce, setStreamNonce] = useState<number>(() => Date.now());

  // Aktif Tarama İşlem Akışı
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

  // Manuel fotoğraf testi (donanım olmadan Gemini doğrulama)
  const [manualTestBusy, setManualTestBusy] = useState(false);
  const [manualTestResult, setManualTestResult] = useState<string | null>(null);

  // Bağımsız 3 Servo Test Sistemi & IR aktif seviye kontrolü
  const [servoTestBusy, setServoTestBusy] = useState<MaterialType | null>(null);
  const [servoTestFeedback, setServoTestFeedback] = useState<{
    ok: boolean;
    message: string;
    timestamp: string;
  } | null>(null);
  const [irConfigBusy, setIrConfigBusy] = useState(false);

  const busyRef = useRef(false);
  const manualBusyRef = useRef(false);
  const processedScansRef = useRef<Set<string>>(new Set());
  const streamImgRef = useRef<HTMLImageElement | null>(null);
  const liveObjectUrlRef = useRef<string | null>(null);
  const stageHoldUntilRef = useRef<number>(0);
  const prevWemosStateRef = useRef<string | null>(null);
  const lastSeenAudioSeqRef = useRef<number | null>(null);

  const revokeLiveObjectUrl = () => {
    if (liveObjectUrlRef.current) {
      URL.revokeObjectURL(liveObjectUrlRef.current);
      liveObjectUrlRef.current = null;
    }
  };

  useEffect(() => {
    manualBusyRef.current = manualTestBusy;
  }, [manualTestBusy]);

  useEffect(() => {
    return () => {
      revokeLiveObjectUrl();
    };
  }, []);

  const loadServerData = useCallback((silent = false) => {
    if (!silent) setError(null);
    Promise.all([
      api.get<OverviewPayload>('/api/admin/overview'),
      api.get<{ config: DeviceConfig }>('/api/admin/device-config'),
    ])
      .then(([ov, cfg]) => {
        setOverview(ov);
        setConfig(cfg.config);
      })
      .catch((err) => {
        if (!silent) {
          setError(err instanceof ApiError ? err.message : 'Yönetici verileri yüklenemedi.');
        }
      })
      .finally(() => {
        if (!silent) setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadServerData(false);
  }, [loadServerData]);

  const executeScanPipeline = useCallback(
    async (st: WemosStatusResponse, cfg: DeviceConfig) => {
      setCapturedPreviewUrl(null);
      setLastClassification(null);

      try {
        // 1. RFID Eşleşme
        setStage('rfid');
        setStageNote(`RFID kart (${st.uid || 'okunan'}) sunucu üzerinden doğrulanıyor...`);
        let resolved: {
          matched: boolean;
          userId?: string;
          fullName?: string;
          className?: string;
          uidMasked: string;
          reason?: string;
        };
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
          stageHoldUntilRef.current = Date.now() + 5000;
          void triggerVoiceEventForMachine('card_invalid', cfg.wemos_ip);
          await rejectWemosScan(cfg.wemos_ip, st.scanId, 'unregistered_card').catch(() => undefined);
          return;
        }

        void triggerVoiceEventForMachine('card', cfg.wemos_ip);

        setLastUidMasked(resolved.uidMasked);
        setLastMatchName(`${resolved.fullName} (${resolved.className})`);

        // 2. Kamera bekleme (Wemos waitingElapsedMs değerini dikkate al) & fotoğraf çekme
        setStage('camera');
        const delayMs = cfg.camera_delay_ms || 3000;
        const remainingMs = Math.max(0, delayMs - (st.waitingElapsedMs || 0));
        setStageNote(
          remainingMs > 0
            ? `Kart eşleşti (${resolved.fullName}). Kamera için ${(remainingMs / 1000).toFixed(1)} sn bekleniyor...`
            : `Kart eşleşti (${resolved.fullName}). Deneyap Kameradan kare alınıyor...`
        );
        if (remainingMs > 0) {
          await new Promise((r) => window.setTimeout(r, remainingMs));
        }

        const frame = await captureFrameFromDeneyap({
          cameraIp: cfg.camera_ip,
          mode: cfg.camera_mode,
          capturePath: cfg.camera_capture_path,
          streamImgEl: streamImgRef.current,
        });
        setCapturedPreviewUrl(frame.dataUrl);
        setLastFrameTime(
          new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        );
        setCameraPreviewError(null);
        setCameraState((prev) => ({
          ...prev,
          reachable: true,
          cameraReady: true,
          verified: true,
          message: `Son tarama karesi alındı (${(frame.sizeBytes / 1024).toFixed(1)} KB)`,
        }));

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
          stageHoldUntilRef.current = Date.now() + 5000;
          void triggerVoiceEventForMachine('reject', cfg.wemos_ip);
          await rejectWemosScan(cfg.wemos_ip, st.scanId, 'rejected_material').catch(() => undefined);
          return;
        }

        // 5. İlgili Servo Açma
        setStage('servo');
        setStageNote(
          `${servoPinLabel(cls.servoGpio || 13)} (${materialLabel(cls.material as MaterialType)}) PWM komutu gönderiliyor...`
        );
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
        void triggerVoiceEventForMachine(cls.material as VoiceClipId, cfg.wemos_ip);

        // 6. Veritabanı ve Puan Yazma (yalnızca Wemos 200 OK ve servoAttach doğrulaması sonrası)
        setStage('database');
        setStageNote('Puan defteri, görevler ve rozetler güncelleniyor...');
        const completion = await api.post<{ pointsAwarded: number; newBalance: number }>(
          '/api/admin/scans/complete',
          {
            scanId: st.scanId,
            userId: resolved.userId,
            material: cls.material,
            confidence: cls.confidence,
            servoAuthorized: servoRes.ok,
            servoGpio: servoRes.servoGpio,
            irBlocked: false,
            verificationNote:
              servoRes.note ||
              `${servoPinLabel(servoRes.servoGpio)} PWM komutu gönderildi; fiziksel hareket gözle kontrol edilmeli`,
          }
        );

        setStageNote(
          `Tamamlandı! ${resolved.fullName} +${completion.pointsAwarded} puan kazandı (${servoPinLabel(servoRes.servoGpio)} PWM komutu gönderildi; fiziksel hareket gözle kontrol edilmeli).`
        );
        stageHoldUntilRef.current = Date.now() + 5000;
        loadServerData(true);

        // Gizlilik: tarama karesini kısa süre sonra bellekten temizle
        window.setTimeout(() => setCapturedPreviewUrl(null), 12000);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Bilinmeyen hata';
        setStage('error');
        setStageNote(`İşlem hatası (puan yazılmadı): ${msg}`);
        stageHoldUntilRef.current = Date.now() + 5000;
        void triggerVoiceEventForMachine('camera_error', cfg.wemos_ip);
        await rejectWemosScan(cfg.wemos_ip, st.scanId, 'camera_or_gemini_error').catch(() => undefined);
      }
    },
    [loadServerData]
  );

  const handleConnectLocalHardware = async () => {
    if (!config) return;
    setWemosError(null);
    setCameraPreviewError(null);

    const hasWemos = Boolean(config.wemos_ip.trim());
    const hasCamera = Boolean(config.camera_ip.trim());

    if (!hasWemos && !hasCamera) {
      setWemosReachable('error');
      setWemosError('Önce Donanım / Kamera Ayarları sekmesinden Wemos ve Deneyap Kamera IP adreslerini kaydedin.');
      return;
    }

    let wemosConnected = false;
    if (hasWemos) {
      try {
        const [status, diag] = await Promise.all([
          fetchWemosStatus(config.wemos_ip),
          fetchWemosDiagnostics(config.wemos_ip).catch(() => null),
        ]);
        wemosConnected = true;
        setWemosReachable('ok');
        setWemosStatus(status);
        lastSeenAudioSeqRef.current = status.audioRequestSeq;
        if (diag) setWemosDiagnostics(diag);
        setStage('idle');
        setStageNote(
          status.state === 'box_full'
            ? 'KUTU DOLU — IR sensörü engel algıladı, kapak kilitli.'
            : 'Wemos D1 R32 bağlantısı aktif. Kart okutulması bekleniyor.'
        );
      } catch (err) {
        setWemosReachable('error');
        setWemosError(err instanceof Error ? err.message : 'Wemos cihazına bağlanılamadı.');
      }
    }

    let camReachable = false;
    if (hasCamera) {
      const camRes = await testDeneyapCamera({
        cameraIp: config.camera_ip,
        mode: config.camera_mode,
        statusPath: config.camera_status_path,
        capturePath: config.camera_capture_path,
        streamPath: config.camera_stream_path,
      });
      camReachable = camRes.reachable;
      setCameraState({
        reachable: camRes.reachable,
        cameraReady: camRes.cameraReady,
        verified: camRes.imageEndpointVerified,
        message: camRes.statusMessage,
      });
      if (camRes.previewDataUrl) {
        setCapturedPreviewUrl(null);
        setLivePreviewUrl(camRes.previewDataUrl);
        setLastFrameTime(
          new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        );
      }
      if (config.camera_mode === 'mjpeg_stream') {
        setStreamNonce(Date.now());
      }
      if (config.camera_mode === 'jpeg_endpoint' && (camRes.reachable || camRes.imageEndpointVerified)) {
        setLivePreviewActive(true);
      }
    }

    if (wemosConnected || camReachable) {
      setPollingActive(true);
    } else {
      setPollingActive(false);
    }
  };

  const handleDisconnect = () => {
    setPollingActive(false);
    setLivePreviewActive(false);
    revokeLiveObjectUrl();
    setLivePreviewUrl(null);
    setStage('idle');
    setStageNote('Yerel cihaz izleme durduruldu.');
  };

  const handleCaptureSingleFrame = async () => {
    if (!config?.camera_ip.trim()) {
      setCameraPreviewError('Önce Donanım / Kamera Ayarları sekmesinden kamera IP adresini girin.');
      return;
    }
    if (config.camera_mode === 'mjpeg_stream') {
      setStreamNonce(Date.now());
      setCameraPreviewError(null);
      return;
    }
    setSnapshotBusy(true);
    setCameraPreviewError(null);
    try {
      const { blob } = await fetchSingleCameraBlob(
        config.camera_ip,
        config.camera_capture_path || '/capture',
        12000
      );
      const nextUrl = URL.createObjectURL(blob);
      revokeLiveObjectUrl();
      liveObjectUrlRef.current = nextUrl;
      setCapturedPreviewUrl(null);
      setLivePreviewUrl(nextUrl);
      setLastFrameTime(
        new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
      setCameraState((prev) => ({
        ...prev,
        reachable: true,
        cameraReady: true,
        verified: true,
        message: `Anlık kare alındı (${(blob.size / 1024).toFixed(1)} KB)`,
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Kameradan anlık kare alınamadı.';
      setCameraPreviewError(msg);
      setCameraState((prev) => ({ ...prev, verified: false, message: msg }));
    } finally {
      setSnapshotBusy(false);
    }
  };

  // Ardışık (çakışmasız) Wemos durum yoklama döngüsü
  useEffect(() => {
    if (!pollingActive || !config?.wemos_ip.trim()) return;

    let cancelled = false;
    let timerId: number | null = null;
    const intervalMs = Math.max(900, Math.min(3500, config.poll_interval_ms || 1400));

    const runPoll = async () => {
      if (cancelled) return;
      if (!busyRef.current) {
        try {
          const st = await fetchWemosStatus(config.wemos_ip);
          if (cancelled) return;
          setWemosReachable('ok');
          setWemosStatus(st);

          if (st.state === 'box_full') {
            setWemosError('KUTU DOLU — IR sensörü engel algıladı, kapak güvenlik nedeniyle kilitli.');
            if (prevWemosStateRef.current !== 'box_full') {
              void triggerVoiceEventForMachine('full', config.wemos_ip);
            }
          } else {
            setWemosError(null);
          }
          prevWemosStateRef.current = st.state;

          if (lastSeenAudioSeqRef.current === null) {
            lastSeenAudioSeqRef.current = st.audioRequestSeq;
          } else if (st.audioRequestSeq > 0 && st.audioRequestSeq !== lastSeenAudioSeqRef.current) {
            lastSeenAudioSeqRef.current = st.audioRequestSeq;
            if (st.audioRequestClip && isVoiceClipId(st.audioRequestClip)) {
              void triggerVoiceEventForMachine(st.audioRequestClip, config.wemos_ip);
            }
          }

          if (st.state === 'waiting' && st.scanId && !processedScansRef.current.has(st.scanId)) {
            busyRef.current = true;
            processedScansRef.current.add(st.scanId);
            if (processedScansRef.current.size > 150) {
              const oldest = processedScansRef.current.values().next().value;
              if (oldest) processedScansRef.current.delete(oldest);
            }
            setLastScanId(st.scanId);
            try {
              await executeScanPipeline(st, config);
            } finally {
              busyRef.current = false;
            }
          } else if (st.state === 'open') {
            setStage('servo');
            setStageNote('Kapak açık — 5 saniyelik atık bırakma süresi devam ediyor.');
          } else if (st.state === 'closing') {
            setStage('servo');
            setStageNote('Kapak kapanıyor — servo başlangıç açısına dönüyor.');
          } else if (st.state === 'ready' && Date.now() > stageHoldUntilRef.current) {
            setStage((prev) => {
              if (prev !== 'idle') {
                setStageNote('Sistem hazır — RFID kartı bekleniyor.');
              }
              return 'idle';
            });
          }
        } catch (err) {
          if (!cancelled) {
            setWemosReachable('error');
            setWemosError(err instanceof Error ? err.message : 'Wemos bağlantısı kesildi.');
          }
        }
      }

      if (!cancelled) {
        timerId = window.setTimeout(runPoll, intervalMs);
      }
    };

    timerId = window.setTimeout(runPoll, 250);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [pollingActive, config, executeScanPipeline]);

  // Periyodik Donanım Sağlık Raporu (/diagnostics + Deneyap /status) ve Sunucu Özet Yenileme (9 sn)
  useEffect(() => {
    if (!pollingActive || !config) return;

    let cancelled = false;
    const runHealthCheck = async () => {
      if (cancelled || busyRef.current) return;

      if (config.wemos_ip.trim()) {
        fetchWemosDiagnostics(config.wemos_ip)
          .then((diag) => {
            if (!cancelled) setWemosDiagnostics(diag);
          })
          .catch(() => undefined);
      }

      if (config.camera_ip.trim()) {
        fetchDeneyapStatus(config.camera_ip, config.camera_status_path)
          .then((camStatus) => {
            if (!cancelled) {
              setCameraState((prev) => ({
                reachable: camStatus.wifiConnected,
                cameraReady: camStatus.cameraReady,
                verified: prev.verified || camStatus.cameraReady,
                message: camStatus.detail,
              }));
            }
          })
          .catch((err) => {
            if (!cancelled) {
              setCameraState((prev) => ({
                ...prev,
                reachable: false,
                cameraReady: false,
                message: err instanceof Error ? err.message : 'Deneyap /status erişilemiyor.',
              }));
            }
          });
      }

      loadServerData(true);
    };

    const healthTimer = window.setInterval(runHealthCheck, 9000);
    return () => {
      cancelled = true;
      window.clearInterval(healthTimer);
    };
  }, [pollingActive, config, loadServerData]);

  // Canlı JPEG Kamera Yenileme Döngüsü (tarama sırasında otomatik duraklar, ESP32'yi kilitlemez)
  useEffect(() => {
    if (
      !livePreviewActive ||
      !config?.camera_ip.trim() ||
      config.camera_mode !== 'jpeg_endpoint'
    ) {
      return;
    }

    let cancelled = false;
    let timerId: number | null = null;

    const refreshFrame = async () => {
      if (cancelled) return;
      if (busyRef.current || manualBusyRef.current) {
        timerId = window.setTimeout(refreshFrame, 800);
        return;
      }

      try {
        const { blob } = await fetchSingleCameraBlob(
          config.camera_ip,
          config.camera_capture_path || '/capture',
          9000
        );
        if (cancelled) return;
        const nextUrl = URL.createObjectURL(blob);
        revokeLiveObjectUrl();
        liveObjectUrlRef.current = nextUrl;
        setLivePreviewUrl(nextUrl);
        setCameraPreviewError(null);
        setLastFrameTime(
          new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        );
        setCameraState((prev) => ({
          ...prev,
          reachable: true,
          cameraReady: true,
          verified: true,
        }));
      } catch (err) {
        if (!cancelled) {
          setCameraPreviewError(err instanceof Error ? err.message : 'Anlık kare yenilenemedi.');
        }
      } finally {
        if (!cancelled) {
          timerId = window.setTimeout(refreshFrame, 1200);
        }
      }
    };

    void refreshFrame();
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [livePreviewActive, config?.camera_ip, config?.camera_mode, config?.camera_capture_path]);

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

  const handleIndependentServoTest = async (material: MaterialType) => {
    if (!config?.wemos_ip.trim()) {
      setServoTestFeedback({
        ok: false,
        message: 'Önce Donanım / IP Ayarları sekmesinden Wemos D1 R32 IP adresini kaydedin.',
        timestamp: new Date().toLocaleTimeString('tr-TR'),
      });
      return;
    }
    setServoTestBusy(material);
    setServoTestFeedback(null);
    try {
      const res = await runWemosServoTest(config.wemos_ip, material, {
        closedAngle: config.servo_closed_angle,
        openAngle: config.servo_open_angle,
        durationMs: 1200,
      });
      setServoTestFeedback({
        ok: true,
        message: `${servoPinLabel(res.servoGpio)} (${materialLabel(material)}) test PWM komutu gönderildi (${res.closedAngle}° → ${res.angle}°, ${res.durationMs} ms). Fiziksel hareket gözle kontrol edilmeli; öğrenci puanı/veritabanı etkilenmedi.`,
        timestamp: new Date().toLocaleTimeString('tr-TR'),
      });
      const [st, diag] = await Promise.all([
        fetchWemosStatus(config.wemos_ip).catch(() => null),
        fetchWemosDiagnostics(config.wemos_ip).catch(() => null),
      ]);
      if (st) setWemosStatus(st);
      if (diag) setWemosDiagnostics(diag);
    } catch (err) {
      setServoTestFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Servo testi başarısız oldu.',
        timestamp: new Date().toLocaleTimeString('tr-TR'),
      });
    } finally {
      setServoTestBusy(null);
    }
  };

  const handleToggleIrActiveLevel = async (nextLevel: 'LOW' | 'HIGH') => {
    if (!config?.wemos_ip.trim()) return;
    setIrConfigBusy(true);
    try {
      await setWemosIrActiveLevel(config.wemos_ip, nextLevel);
      const [st, diag] = await Promise.all([
        fetchWemosStatus(config.wemos_ip).catch(() => null),
        fetchWemosDiagnostics(config.wemos_ip).catch(() => null),
      ]);
      if (st) setWemosStatus(st);
      if (diag) setWemosDiagnostics(diag);
    } catch (err) {
      setWemosError(err instanceof Error ? err.message : 'IR aktif seviyesi güncellenemedi.');
    } finally {
      setIrConfigBusy(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={4} />;
  if (error && !overview) return <ErrorBanner message={error} onRetry={() => loadServerData(false)} />;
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
  const activePreviewSrc = capturedPreviewUrl || livePreviewUrl;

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
            onClick={() => loadServerData(false)}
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
              {wemosReachable === 'ok'
                ? wemosStatus?.state === 'box_full'
                  ? 'Bağlı (Kutu Dolu / Engel)'
                  : 'Erişilebilir (Canlı)'
                : wemosReachable === 'error'
                  ? 'Erişilemiyor'
                  : 'Bağlantı Başlatılmadı'}
            </div>
            <div className="text-xs text-[#718277] mt-1 font-mono-tabular truncate">
              {wemosStatus?.ip || config.wemos_ip || 'IP tanımlanmadı'}
              {wemosStatus?.rssi !== null && wemosStatus?.rssi !== undefined ? ` · RSSI ${wemosStatus.rssi} dBm` : ''}
            </div>
          </div>
        </div>

        <div className="bg-white border border-[#DCE7DE] rounded-2xl p-4 flex items-start gap-3">
          <Camera
            className={`w-5 h-5 shrink-0 mt-0.5 ${
              cameraState.verified || cameraState.cameraReady
                ? 'text-[#29B56F]'
                : cameraState.reachable
                  ? 'text-[#E9A23B]'
                  : 'text-[#718277]'
            }`}
          />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[#718277]">Deneyap Kart 1A Kamera</div>
            <div className="font-display font-bold text-sm text-[#19372A] mt-0.5">
              {cameraState.verified
                ? 'Görüntü Alınıyor'
                : cameraState.cameraReady
                  ? 'Kamera Hazır'
                  : cameraState.reachable
                    ? 'Wi-Fi Bağlı · Kamera Kontrol Ediliyor'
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
                { mat: 'pet', gpio: 13, pinText: 'GPIO 13 (IO13)', title: 'PET Haznesi', color: '#347FCB' },
                { mat: 'glass', gpio: 17, pinText: 'GPIO 17 (IO17)', title: 'Cam Haznesi', color: '#1A9B8A' },
                { mat: 'metal', gpio: 4, pinText: 'GPIO 4 (A1)', title: 'Metal Haznesi', color: '#77838D' },
              ] as const
            ).map((sv) => {
              const isSelected = activeServoGpio === sv.gpio;
              const attached =
                sv.mat === 'pet'
                  ? wemosDiagnostics?.servos.pet.pwmAttached
                  : sv.mat === 'glass'
                    ? wemosDiagnostics?.servos.glass.pwmAttached
                    : wemosDiagnostics?.servos.metal.pwmAttached;
              return (
                <div
                  key={sv.gpio}
                  className={`p-3.5 rounded-xl border transition-all ${
                    isSelected ? 'bg-[#E8F5EC] border-[#29B56F]' : 'bg-[#F5F8F5] border-[#DCE7DE]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                    <span className="text-xs font-bold text-[#19372A]">{sv.title}</span>
                    <span className="font-mono-tabular text-[11px] font-semibold whitespace-nowrap" style={{ color: sv.color }}>
                      {sv.pinText}
                    </span>
                  </div>
                  <div className="text-xs font-semibold text-[#19372A]">
                    {isSelected
                      ? 'PWM Açma Komutu Gönderildi'
                      : wemosDiagnostics
                        ? attached
                          ? 'PWM Hazır · Kapalı'
                          : 'PWM Bağlantısı Yok'
                        : 'Test Edilmedi'}
                  </div>
                  <div className="text-[11px] text-[#718277] mt-0.5">
                    {isSelected ? 'Fiziksel hareket gözle kontrol edilmeli' : `Kapalı Açı: ${config.servo_closed_angle}°`}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Bağımsız Servo Test Sistemi (Puan / Öğrenci Veritabanından Tamamen İzole) */}
          <div className="p-3.5 rounded-xl bg-[#F5F8F5] border border-[#DCE7DE] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#19372A]">
                <Wrench className="w-3.5 h-3.5 text-[#178653]" />
                Bağımsız Servo Test Sistemi
              </div>
              <span className="text-[11px] text-[#718277]">
                Öğrenci puanı veya veritabanı kaydı oluşturmaz
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  { mat: 'pet' as const, label: 'PET Servo Testi — GPIO13' },
                  { mat: 'glass' as const, label: 'CAM Servo Testi — GPIO17' },
                  { mat: 'metal' as const, label: 'METAL Servo Testi — GPIO4 (A1)' },
                ]
              ).map((btn) => (
                <button
                  key={btn.mat}
                  type="button"
                  disabled={servoTestBusy !== null}
                  onClick={() => handleIndependentServoTest(btn.mat)}
                  className="px-2.5 py-2 rounded-xl bg-white hover:bg-[#E8F5EC] border border-[#DCE7DE] text-[#123E2C] text-[11px] font-semibold transition-colors disabled:opacity-60 text-center whitespace-nowrap"
                >
                  {servoTestBusy === btn.mat ? 'PWM Testi Gönderiliyor...' : btn.label}
                </button>
              ))}
            </div>
            {servoTestFeedback && (
              <div
                className={`p-2.5 rounded-lg border text-xs ${
                  servoTestFeedback.ok
                    ? 'bg-[#E8F5EC] border-[#29B56F]/40 text-[#19372A]'
                    : 'bg-[#D95757]/10 border-[#D95757]/40 text-[#9B2C2C]'
                }`}
              >
                <span className="font-mono-tabular text-[11px] opacity-75 mr-1.5">
                  [{servoTestFeedback.timestamp}]
                </span>
                {servoTestFeedback.message}
              </div>
            )}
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
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <h2 className="font-display text-base font-bold text-[#19372A]">
                Kamera Önizleme Katmanı
              </h2>
              <div className="flex items-center gap-1.5">
                {config.camera_mode === 'jpeg_endpoint' && config.camera_ip.trim() && (
                  <button
                    type="button"
                    onClick={() => setLivePreviewActive((v) => !v)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                      livePreviewActive
                        ? 'bg-[#178653] text-white border-[#178653]'
                        : 'bg-[#F5F8F5] text-[#19372A] border-[#DCE7DE] hover:bg-[#E8F5EC]'
                    }`}
                  >
                    {livePreviewActive ? 'Canlı Yenileme: Açık' : 'Canlı Yenile'}
                  </button>
                )}
                {config.camera_ip.trim() && (
                  <button
                    type="button"
                    onClick={handleCaptureSingleFrame}
                    disabled={snapshotBusy}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#E8F5EC] hover:bg-[#DCE7DE] text-[#123E2C] text-[11px] font-semibold disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3 h-3 ${snapshotBusy ? 'animate-spin' : ''}`} />
                    {snapshotBusy ? 'Alınıyor...' : 'Anlık Kare Al'}
                  </button>
                )}
              </div>
            </div>

            <div className="aspect-video w-full rounded-xl bg-[#123E2C]/5 border border-[#DCE7DE] overflow-hidden flex items-center justify-center relative">
              {activePreviewSrc ? (
                <img
                  src={activePreviewSrc}
                  alt="Deneyap kamera görüntüsü"
                  className="w-full h-full object-contain"
                />
              ) : config.camera_mode === 'mjpeg_stream' && config.camera_ip.trim() ? (
                <img
                  key={streamNonce}
                  ref={streamImgRef}
                  src={`${buildCameraEndpointUrl(config.camera_ip, config.camera_stream_path)}?_=${streamNonce}`}
                  alt="Canlı Deneyap MJPEG akışı"
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="text-center p-4 text-xs text-[#718277]">
                  <Camera className="w-7 h-7 mx-auto mb-2 opacity-50" />
                  Gerçek kamera karesi yakalandığında burada gösterilir.
                </div>
              )}
              {lastFrameTime && (
                <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-[#123E2C]/80 text-white text-[10px] font-mono-tabular">
                  Son kare: {lastFrameTime}
                </span>
              )}
            </div>
            {cameraPreviewError && (
              <p className="text-[11px] text-[#D95757] mt-1.5">{cameraPreviewError}</p>
            )}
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
        <div className="lg:col-span-7 bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#178653]" />
              <h2 className="font-display text-base font-bold text-[#19372A]">Donanım Sağlık Raporu (15 Bileşen)</h2>
            </div>
            {wemosDiagnostics && (
              <div className="flex items-center gap-1.5 text-[11px]">
                <span className="text-[#718277]">IR Aktif Seviye:</span>
                {(['LOW', 'HIGH'] as const).map((lvl) => {
                  const current = wemosDiagnostics.ir.activeLevel === lvl;
                  return (
                    <button
                      key={lvl}
                      type="button"
                      disabled={irConfigBusy}
                      onClick={() => handleToggleIrActiveLevel(lvl)}
                      className={`px-2 py-0.5 rounded-md font-mono-tabular font-semibold border transition-colors ${
                        current
                          ? 'bg-[#178653] text-white border-[#178653]'
                          : 'bg-[#F5F8F5] text-[#19372A] border-[#DCE7DE] hover:bg-[#E8F5EC]'
                      }`}
                    >
                      {lvl}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {wemosDiagnostics?.ir.unstable && (
            <div className="p-2.5 rounded-xl bg-[#E9A23B]/15 border border-[#E9A23B]/40 flex items-start gap-2 text-[11px] text-[#19372A]">
              <AlertTriangle className="w-4 h-4 text-[#B47412] shrink-0 mt-0.5" />
              <span>
                IR sensör sinyali kararsız ({wemosDiagnostics.ir.flipCount ?? 0} değişim/pencere). Kablo gevşekliği veya aktif seviye ({wemosDiagnostics.ir.activeLevel}) ayarını kontrol edin.
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            {(
              [
                {
                  title: '1. Wemos Wi-Fi',
                  state:
                    wemosReachable === 'ok' && wemosDiagnostics?.wifi.connected
                      ? 'connected'
                      : wemosReachable === 'error'
                        ? 'disconnected'
                        : 'untested',
                  value: wemosDiagnostics?.wifi.ip
                    ? `${wemosDiagnostics.wifi.ip}${wemosDiagnostics.wifi.rssi !== null ? ` (${wemosDiagnostics.wifi.rssi} dBm)` : ''}`
                    : config.wemos_ip || 'IP yok',
                },
                {
                  title: '2. MFRC522 RFID',
                  state: wemosDiagnostics
                    ? wemosDiagnostics.rfid.ok
                      ? 'connected'
                      : 'disconnected'
                    : 'untested',
                  value: wemosDiagnostics
                    ? `Sürüm ${wemosDiagnostics.rfid.version} · SPI(5/18/19/23/27)`
                    : 'Bağlantı testi bekleniyor',
                },
                {
                  title: '3. LCD I2C (16x2)',
                  state: wemosDiagnostics
                    ? wemosDiagnostics.lcd.ok
                      ? 'connected'
                      : 'disconnected'
                    : 'untested',
                  value: wemosDiagnostics
                    ? `${wemosDiagnostics.lcd.address} · SDA21/SCL22`
                    : 'Bağlantı testi bekleniyor',
                },
                {
                  title: '4. IR Sensör (GPIO 14)',
                  state: wemosDiagnostics
                    ? wemosDiagnostics.ir.ok
                      ? 'connected'
                      : 'disconnected'
                    : 'untested',
                  value: wemosDiagnostics
                    ? `${wemosDiagnostics.ir.objectDetected ? 'ENGEL VAR' : 'Açık'}${wemosDiagnostics.ir.unstable ? ' · Kararsız' : ''}`
                    : 'Bağlantı testi bekleniyor',
                },
                {
                  title: '5. IR Ham / Aktif Seviye',
                  state: wemosDiagnostics ? 'connected' : 'untested',
                  value: wemosDiagnostics
                    ? `Ham: ${wemosDiagnostics.ir.rawLevel} (${wemosDiagnostics.ir.detectedVotes ?? 0}/${wemosDiagnostics.ir.sampleCount ?? 7}) · Aktif: ${wemosDiagnostics.ir.activeLevel}`
                    : 'Varsayılan Aktif: LOW',
                },
                {
                  title: '6. PET Servo (GPIO13)',
                  state: wemosDiagnostics
                    ? wemosDiagnostics.servos.pet.pwmAttached
                      ? 'connected'
                      : 'disconnected'
                    : 'untested',
                  value: wemosDiagnostics
                    ? wemosDiagnostics.servos.pet.pwmAttached
                      ? 'PWM Hazır (Gözle test edilmedi)'
                      : 'PWM Bağlantısı Yok'
                    : 'Test Edilmedi',
                },
                {
                  title: '7. CAM Servo (GPIO17)',
                  state: wemosDiagnostics
                    ? wemosDiagnostics.servos.glass.pwmAttached
                      ? 'connected'
                      : 'disconnected'
                    : 'untested',
                  value: wemosDiagnostics
                    ? wemosDiagnostics.servos.glass.pwmAttached
                      ? 'PWM Hazır (Gözle test edilmedi)'
                      : 'PWM Bağlantısı Yok'
                    : 'Test Edilmedi',
                },
                {
                  title: '8. METAL Servo (GPIO4/A1)',
                  state: wemosDiagnostics
                    ? wemosDiagnostics.servos.metal.pwmAttached
                      ? 'connected'
                      : 'disconnected'
                    : 'untested',
                  value: wemosDiagnostics
                    ? wemosDiagnostics.servos.metal.pwmAttached
                      ? 'PWM Hazır (Gözle test edilmedi)'
                      : 'PWM Bağlantısı Yok'
                    : 'Test Edilmedi',
                },
                {
                  title: '9. PWM Frekans / Aralık',
                  state: wemosDiagnostics ? 'connected' : 'untested',
                  value: wemosDiagnostics
                    ? `${wemosDiagnostics.servos.hz} Hz · ${wemosDiagnostics.servos.minUs}–${wemosDiagnostics.servos.maxUs} µs`
                    : '50 Hz · 500–2400 µs',
                },
                {
                  title: '10. Yeşil / Kırmızı LED',
                  state: 'untested',
                  value: `GPIO${wemosDiagnostics?.leds.greenGpio ?? 26} / GPIO${wemosDiagnostics?.leds.redGpio ?? 16} · Gözle kontrol edilmeli`,
                },
                {
                  title: '11. Buzzer (Timer 3)',
                  state: 'untested',
                  value: `GPIO${wemosDiagnostics?.buzzer.gpio ?? 25} · Ses gözle kontrol edilmeli`,
                },
                {
                  title: '12. Deneyap Kart 1A Kamera',
                  state: cameraState.verified
                    ? 'connected'
                    : cameraState.cameraReady
                      ? 'connected'
                      : cameraState.reachable
                        ? 'disconnected'
                        : 'untested',
                  value: cameraState.message,
                },
                {
                  title: '13. Son PWM Komutu',
                  state: wemosStatus?.lastPwmCommand || wemosDiagnostics?.lastPwmCommand ? 'connected' : 'untested',
                  value: wemosStatus?.lastPwmCommand || wemosDiagnostics?.lastPwmCommand || 'Henüz komut yok',
                },
                {
                  title: '14. Son Tarama & Durum',
                  state: wemosStatus ? 'connected' : 'untested',
                  value: wemosStatus
                    ? `${wemosStatus.state} · ${wemosStatus.scanId || lastScanId || '—'}`
                    : 'Bağlantı bekleniyor',
                },
                {
                  title: '15. Son Donanım Hatası',
                  state:
                    wemosStatus?.lastError || wemosDiagnostics?.lastError
                      ? 'disconnected'
                      : wemosDiagnostics
                        ? 'connected'
                        : 'untested',
                  value: wemosStatus?.lastError || wemosDiagnostics?.lastError || 'Hata kaydı yok',
                },
              ] as const
            ).map((item, idx) => {
              const badgeLabel =
                item.state === 'connected'
                  ? 'Bağlı'
                  : item.state === 'disconnected'
                    ? 'Bağlantı Yok'
                    : 'Test Edilmedi';
              const badgeClass =
                item.state === 'connected'
                  ? 'bg-[#E8F5EC] text-[#178653] border-[#29B56F]/30'
                  : item.state === 'disconnected'
                    ? 'bg-[#D95757]/10 text-[#9B2C2C] border-[#D95757]/30'
                    : 'bg-white text-[#718277] border-[#DCE7DE]';
              return (
                <div
                  key={item.title}
                  className={`p-2.5 rounded-xl bg-[#F5F8F5] border border-[#DCE7DE] ${
                    idx === 14 ? 'sm:col-span-2' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5 mb-1">
                    <span className="font-semibold text-[#19372A]">{item.title}</span>
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border shrink-0 ${badgeClass}`}>
                      {badgeLabel}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#718277] font-mono-tabular break-words">
                    {item.value}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-[#DCE7DE] rounded-2xl p-5">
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
