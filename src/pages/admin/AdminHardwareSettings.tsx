import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Camera, Cpu, Play, RefreshCw, Save, Wifi, Wrench } from 'lucide-react';
import { ErrorBanner, LoadingSkeleton } from '../../components/UiStates';
import { api, ApiError } from '../../lib/api';
import {
  buildCameraEndpointUrl,
  fetchSingleCameraBlob,
  fetchWemosDiagnostics,
  runWemosServoTest,
  servoPinLabel,
  setWemosIrActiveLevel,
  testDeneyapCamera,
  type WemosDiagnosticsResponse,
} from '../../lib/hardwareClient';
import { materialLabel } from '../../lib/formatters';
import type { DeviceConfig, MaterialType } from '../../types';

export const AdminHardwareSettings: React.FC = () => {
  const [config, setConfig] = useState<DeviceConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const [wemosTestMsg, setWemosTestMsg] = useState<string | null>(null);
  const [wemosDiag, setWemosDiag] = useState<WemosDiagnosticsResponse | null>(null);
  const [irConfigBusy, setIrConfigBusy] = useState(false);
  const [servoTestBusy, setServoTestBusy] = useState<MaterialType | null>(null);
  const [servoTestResult, setServoTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const [camTestMsg, setCamTestMsg] = useState<string | null>(null);
  const [camPreviewUrl, setCamPreviewUrl] = useState<string | null>(null);
  const [showMjpegModal, setShowMjpegModal] = useState(false);
  const [livePreviewUrl, setLivePreviewUrl] = useState<string | null>(null);
  const [livePreviewErr, setLivePreviewErr] = useState<string | null>(null);
  const [streamNonce, setStreamNonce] = useState<number>(() => Date.now());
  const liveObjectUrlRef = useRef<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .get<{ config: DeviceConfig }>('/api/admin/device-config')
      .then((res) => setConfig(res.config))
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Donanım ayarları yüklenemedi.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    return () => {
      if (liveObjectUrlRef.current) {
        URL.revokeObjectURL(liveObjectUrlRef.current);
        liveObjectUrlRef.current = null;
      }
    };
  }, []);

  // Canlı JPEG Önizleme penceresi açıkken ardışık anlık kare yenileme
  useEffect(() => {
    if (!showMjpegModal || !config?.camera_ip.trim() || config.camera_mode !== 'jpeg_endpoint') {
      if (liveObjectUrlRef.current) {
        URL.revokeObjectURL(liveObjectUrlRef.current);
        liveObjectUrlRef.current = null;
      }
      setLivePreviewUrl(null);
      setLivePreviewErr(null);
      return;
    }

    let cancelled = false;
    let timerId: number | null = null;

    const tick = async () => {
      if (cancelled) return;
      try {
        const { blob } = await fetchSingleCameraBlob(
          config.camera_ip,
          config.camera_capture_path || '/capture',
          9000
        );
        if (cancelled) return;
        const nextUrl = URL.createObjectURL(blob);
        if (liveObjectUrlRef.current) {
          URL.revokeObjectURL(liveObjectUrlRef.current);
        }
        liveObjectUrlRef.current = nextUrl;
        setLivePreviewUrl(nextUrl);
        setLivePreviewErr(null);
      } catch (err) {
        if (!cancelled) {
          setLivePreviewErr(err instanceof Error ? err.message : 'Kamera karesi yenilenemedi.');
        }
      } finally {
        if (!cancelled) {
          timerId = window.setTimeout(tick, 1200);
        }
      }
    };

    void tick();
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [showMjpegModal, config?.camera_ip, config?.camera_mode, config?.camera_capture_path]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!config) return;
    setSaving(true);
    setError(null);
    setInfoMsg(null);
    try {
      const res = await api.patch<{ config: DeviceConfig }>('/api/admin/device-config', {
        bin_name: config.bin_name,
        wemos_ip: config.wemos_ip,
        camera_ip: config.camera_ip,
        camera_mode: config.camera_mode,
        camera_status_path: config.camera_status_path,
        camera_capture_path: config.camera_capture_path,
        camera_stream_path: config.camera_stream_path,
        poll_interval_ms: config.poll_interval_ms,
        camera_delay_ms: config.camera_delay_ms,
        servo_closed_angle: config.servo_closed_angle,
        servo_open_angle: config.servo_open_angle,
        servo_open_ms: config.servo_open_ms,
      });
      setConfig(res.config);
      setInfoMsg('Donanım ve kamera yapılandırması kaydedildi.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Ayarlar kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  const handleTestWemos = async () => {
    if (!config) return;
    setWemosTestMsg('Wemos D1 R32 /diagnostics sorgulanıyor...');
    try {
      const diag = await fetchWemosDiagnostics(config.wemos_ip);
      setWemosDiag(diag);
      const rssiPart = diag.wifi.rssi !== null ? `, RSSI ${diag.wifi.rssi} dBm` : '';
      const ipPart = diag.wifi.ip || config.wemos_ip;
      setWemosTestMsg(
        `Wemos erişilebilir (${ipPart}${rssiPart}). RFID: ${
          diag.rfid.ok ? 'Hazır' : 'Kontrol Gerekli'
        }, LCD: ${diag.lcd.ok ? 'Hazır' : 'Yanıt yok'}.`
      );
    } catch (err) {
      setWemosDiag(null);
      setWemosTestMsg(err instanceof Error ? err.message : 'Wemos bağlantısı başarısız.');
    }
  };

  const handleSetIrLevel = async (level: 'LOW' | 'HIGH') => {
    if (!config?.wemos_ip.trim()) return;
    setIrConfigBusy(true);
    try {
      await setWemosIrActiveLevel(config.wemos_ip, level);
      const diag = await fetchWemosDiagnostics(config.wemos_ip);
      setWemosDiag(diag);
      setWemosTestMsg(`IR sensör aktif seviyesi ${level} olarak güncellendi.`);
    } catch (err) {
      setWemosTestMsg(err instanceof Error ? err.message : 'IR aktif seviyesi değiştirilemedi.');
    } finally {
      setIrConfigBusy(false);
    }
  };

  const handleServoTest = async (material: MaterialType) => {
    if (!config?.wemos_ip.trim()) {
      setServoTestResult({ ok: false, text: 'Önce Wemos D1 R32 IP adresini girin.' });
      return;
    }
    setServoTestBusy(material);
    setServoTestResult(null);
    try {
      const res = await runWemosServoTest(config.wemos_ip, material, {
        closedAngle: config.servo_closed_angle,
        openAngle: config.servo_open_angle,
        durationMs: 1200,
      });
      setServoTestResult({
        ok: true,
        text: `${servoPinLabel(res.servoGpio)} (${materialLabel(material)}) test PWM komutu gönderildi (${res.closedAngle}° → ${res.angle}°). Fiziksel hareket gözle doğrulanmalıdır (puan/veritabanı yazılmadı).`,
      });
      const diag = await fetchWemosDiagnostics(config.wemos_ip).catch(() => null);
      if (diag) setWemosDiag(diag);
    } catch (err) {
      setServoTestResult({
        ok: false,
        text: err instanceof Error ? err.message : 'Servo testi başarısız oldu.',
      });
    } finally {
      setServoTestBusy(null);
    }
  };

  const handleTestCamera = async () => {
    if (!config) return;
    setCamPreviewUrl(null);
    setCamTestMsg('Deneyap Kart 1A kamera (/status ve görüntü endpoint’i) test ediliyor...');
    const res = await testDeneyapCamera({
      cameraIp: config.camera_ip,
      mode: config.camera_mode,
      statusPath: config.camera_status_path,
      capturePath: config.camera_capture_path,
      streamPath: config.camera_stream_path,
    });
    setCamTestMsg(res.statusMessage);
    if (res.previewDataUrl) {
      setCamPreviewUrl(res.previewDataUrl);
    }
  };

  const handleManualRefreshPreview = async () => {
    if (!config?.camera_ip.trim()) return;
    if (config.camera_mode === 'mjpeg_stream') {
      setStreamNonce(Date.now());
      return;
    }
    try {
      const { blob } = await fetchSingleCameraBlob(
        config.camera_ip,
        config.camera_capture_path || '/capture',
        12000
      );
      const nextUrl = URL.createObjectURL(blob);
      if (liveObjectUrlRef.current) {
        URL.revokeObjectURL(liveObjectUrlRef.current);
      }
      liveObjectUrlRef.current = nextUrl;
      setLivePreviewUrl(nextUrl);
      setLivePreviewErr(null);
    } catch (err) {
      setLivePreviewErr(err instanceof Error ? err.message : 'Kare alınamadı.');
    }
  };

  if (loading || !config) return <LoadingSkeleton rows={4} />;

  return (
    <div className="space-y-6 animate-page-enter">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#19372A]">Donanım ve Kamera Ayarları</h1>
        <p className="text-sm text-[#718277] mt-0.5">
          Wemos D1 R32 ve Deneyap Kart 1A yerel ağ adreslerini, kamera modunu ve 3-servo açı kalibrasyonunu yönetin.
        </p>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}
      {infoMsg && (
        <div className="p-3.5 rounded-xl bg-[#E8F5EC] border border-[#29B56F]/40 text-sm text-[#19372A]">
          {infoMsg}
        </div>
      )}

      {/* Tek IR Sensör Uyarısı */}
      <div className="p-4 rounded-2xl bg-[#E9A23B]/15 border border-[#E9A23B]/40 flex items-start gap-3 text-xs text-[#19372A]">
        <AlertTriangle className="w-4 h-4 text-[#B47412] shrink-0 mt-0.5" />
        <div>
          <strong>Tek IR Sensör Kısıtı (GPIO 14 / IO14):</strong> Makinede tek bir ortak engel sensörü bağlıdır. Bu
          nedenle PET (GPIO 13 / IO13), Cam (GPIO 17 / IO17) ve Metal (GPIO 4 / A1) haznelerinin doluluk yüzdeleri ayrı ayrı
          <strong> henüz izlenmiyor</strong>; yalnızca giriş/atık algılama kontrolü yapılır.
        </div>
      </div>

      <form onSubmit={handleSave} className="space-y-6">
        {/* Ağ & Cihaz IP Ayarları */}
        <section className="bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-4">
          <h2 className="font-display text-base font-bold text-[#19372A] flex items-center gap-2">
            <Wifi className="w-4 h-4 text-[#178653]" /> Yerel Ağ Adresleri ve Zamanlama
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label htmlFor="hw-bin-name" className="block text-xs font-semibold mb-1">
                Makine Adı
              </label>
              <input
                id="hw-bin-name"
                type="text"
                required
                value={config.bin_name}
                onChange={(e) => setConfig({ ...config, bin_name: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
              />
            </div>
            <div>
              <label htmlFor="hw-wemos-ip" className="block text-xs font-semibold mb-1">
                Wemos D1 R32 IP / Adres
              </label>
              <input
                id="hw-wemos-ip"
                type="text"
                placeholder="192.168.1.119"
                value={config.wemos_ip}
                onChange={(e) => setConfig({ ...config, wemos_ip: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="hw-cam-ip" className="block text-xs font-semibold mb-1">
                Deneyap Kart 1A Kamera IP
              </label>
              <input
                id="hw-cam-ip"
                type="text"
                placeholder="192.168.1.120"
                value={config.camera_ip}
                onChange={(e) => setConfig({ ...config, camera_ip: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="hw-poll" className="block text-xs font-semibold mb-1">
                Wemos Sorgu Aralığı (ms)
              </label>
              <input
                id="hw-poll"
                type="number"
                min={800}
                max={5000}
                value={config.poll_interval_ms}
                onChange={(e) => setConfig({ ...config, poll_interval_ms: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="hw-delay" className="block text-xs font-semibold mb-1">
                Kart Sonrası Kamera Bekleme (ms)
              </label>
              <input
                id="hw-delay"
                type="number"
                min={500}
                max={10000}
                value={config.camera_delay_ms}
                onChange={(e) => setConfig({ ...config, camera_delay_ms: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            <button
              type="button"
              onClick={handleTestWemos}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#E8F5EC] hover:bg-[#DCE7DE] text-[#123E2C] text-xs font-semibold"
            >
              <Play className="w-3.5 h-3.5" /> Wemos Bağlantısını Test Et
            </button>
          </div>
          {wemosTestMsg && (
            <p className="text-xs text-[#19372A] bg-[#F5F8F5] p-3 rounded-xl border border-[#DCE7DE]">
              {wemosTestMsg}
            </p>
          )}
          {wemosDiag && (
            <div className="p-3 rounded-xl bg-[#F5F8F5] border border-[#DCE7DE] space-y-2 text-xs">
              <div className="font-mono-tabular text-[#19372A]">
                IR GPIO{wemosDiag.ir.gpio}: Ham {String(wemosDiag.ir.rawLevel)} · Aktif {wemosDiag.ir.activeLevel} (
                {wemosDiag.ir.objectDetected ? 'ENGEL VAR' : 'Açık'}
                {wemosDiag.ir.unstable ? ' · Kararsız Sinyal' : ''})
              </div>
              <div className="font-mono-tabular text-[#718277]">
                Servo PWM: PET GPIO13 ({wemosDiag.servos.pet.pwmAttached ? 'Bağlı' : 'Bağlantı Yok'}) · Cam GPIO17 (
                {wemosDiag.servos.glass.pwmAttached ? 'Bağlı' : 'Bağlantı Yok'}) · Metal GPIO4/A1 (
                {wemosDiag.servos.metal.pwmAttached ? 'Bağlı' : 'Bağlantı Yok'})
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[#718277]">IR Aktif Seviye Seçimi:</span>
                {(['LOW', 'HIGH'] as const).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    disabled={irConfigBusy}
                    onClick={() => handleSetIrLevel(lvl)}
                    className={`px-2 py-0.5 rounded-md font-mono-tabular font-semibold border ${
                      wemosDiag.ir.activeLevel === lvl
                        ? 'bg-[#178653] text-white border-[#178653]'
                        : 'bg-white text-[#19372A] border-[#DCE7DE]'
                    }`}
                  >
                    {lvl}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Deneyap Kart 1A Kamera Adaptörü */}
        <section className="bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-4">
          <h2 className="font-display text-base font-bold text-[#19372A] flex items-center gap-2">
            <Camera className="w-4 h-4 text-[#178653]" /> Deneyap Kart 1A Kamera Adaptörü (Kod Değiştirmeden)
          </h2>
          <p className="text-xs text-[#718277]">
            Arduino IDE dahili Deneyap kamera örneğinizi değiştirmeden buradan JPEG veya MJPEG yollarını uyarlayın.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label htmlFor="cam-mode" className="block text-xs font-semibold mb-1">
                Kamera Modu
              </label>
              <select
                id="cam-mode"
                value={config.camera_mode}
                onChange={(e) =>
                  setConfig({ ...config, camera_mode: e.target.value as DeviceConfig['camera_mode'] })
                }
                className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm"
              >
                <option value="jpeg_endpoint">JPEG Endpoint (/capture)</option>
                <option value="mjpeg_stream">MJPEG Canlı Akış (:81/stream)</option>
                <option value="browser_preview">Tarayıcı Önizleme / Manuel</option>
              </select>
            </div>
            <div>
              <label htmlFor="cam-status" className="block text-xs font-semibold mb-1">
                Durum Yolu
              </label>
              <input
                id="cam-status"
                type="text"
                value={config.camera_status_path}
                onChange={(e) => setConfig({ ...config, camera_status_path: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="cam-cap" className="block text-xs font-semibold mb-1">
                Fotoğraf (JPEG) Yolu
              </label>
              <input
                id="cam-cap"
                type="text"
                value={config.camera_capture_path}
                onChange={(e) => setConfig({ ...config, camera_capture_path: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label htmlFor="cam-stream" className="block text-xs font-semibold mb-1">
                MJPEG Akış Yolu / Portu
              </label>
              <input
                id="cam-stream"
                type="text"
                value={config.camera_stream_path}
                onChange={(e) => setConfig({ ...config, camera_stream_path: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm font-mono-tabular"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            <button
              type="button"
              onClick={handleTestCamera}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#E8F5EC] hover:bg-[#DCE7DE] text-[#123E2C] text-xs font-semibold"
            >
              <Camera className="w-3.5 h-3.5" /> Bağlantıyı Test Et
            </button>
            <button
              type="button"
              onClick={() => {
                setStreamNonce(Date.now());
                setShowMjpegModal((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#DCE7DE] text-[#19372A] text-xs font-semibold"
            >
              {showMjpegModal ? 'Önizlemeyi Kapat' : 'Canlı Önizlemeyi Aç'}
            </button>
          </div>
          {camTestMsg && (
            <p className="text-xs text-[#19372A] bg-[#F5F8F5] p-3 rounded-xl border border-[#DCE7DE]">
              {camTestMsg}
            </p>
          )}
          {camPreviewUrl && (
            <img
              src={camPreviewUrl}
              alt="Deneyap kamera test karesi"
              className="max-h-56 rounded-xl border border-[#DCE7DE]"
            />
          )}
          {showMjpegModal && (
            <div className="p-4 rounded-xl bg-[#F5F8F5] border border-[#DCE7DE] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[#19372A]">
                  Canlı Kamera Önizleme Adresi:{' '}
                  <span className="font-mono-tabular">
                    {config.camera_ip
                      ? buildCameraEndpointUrl(
                          config.camera_ip,
                          config.camera_mode === 'mjpeg_stream'
                            ? config.camera_stream_path
                            : config.camera_capture_path
                        )
                      : 'Kamera IP tanımlanmadı'}
                  </span>
                </div>
                {config.camera_ip && (
                  <button
                    type="button"
                    onClick={handleManualRefreshPreview}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-[#DCE7DE] text-[11px] font-semibold text-[#123E2C] hover:bg-[#E8F5EC]"
                  >
                    <RefreshCw className="w-3 h-3" /> Kareyi Yenile
                  </button>
                )}
              </div>
              {livePreviewErr && (
                <p className="text-xs text-[#D95757]">{livePreviewErr}</p>
              )}
              {config.camera_ip && config.camera_mode === 'mjpeg_stream' && (
                <img
                  key={streamNonce}
                  src={`${buildCameraEndpointUrl(config.camera_ip, config.camera_stream_path)}?_=${streamNonce}`}
                  alt="Kamera önizleme akışı"
                  className="max-h-60 rounded-xl border border-[#DCE7DE]"
                />
              )}
              {config.camera_ip && config.camera_mode === 'jpeg_endpoint' && livePreviewUrl && (
                <img
                  src={livePreviewUrl}
                  alt="Deneyap kamera canlı kare önizlemesi"
                  className="max-h-60 rounded-xl border border-[#DCE7DE]"
                />
              )}
            </div>
          )}
        </section>

        {/* 3 Servo Kalibrasyon */}
        <section className="bg-white border border-[#DCE7DE] rounded-2xl p-5 space-y-4">
          <h2 className="font-display text-base font-bold text-[#19372A] flex items-center gap-2">
            <Cpu className="w-4 h-4 text-[#178653]" /> 3 Servo Açı ve Süre Kalibrasyonu (GPIO 13, GPIO 17, GPIO 4 / A1)
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="sv-closed" className="block text-xs font-semibold mb-1">
                Kapalı Açı (°)
              </label>
              <input
                id="sv-closed"
                type="number"
                min={0}
                max={180}
                value={config.servo_closed_angle}
                onChange={(e) => setConfig({ ...config, servo_closed_angle: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="sv-open" className="block text-xs font-semibold mb-1">
                Açık Açı (°)
              </label>
              <input
                id="sv-open"
                type="number"
                min={0}
                max={180}
                value={config.servo_open_angle}
                onChange={(e) => setConfig({ ...config, servo_open_angle: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="sv-ms" className="block text-xs font-semibold mb-1">
                Açık Kalma Süresi (ms)
              </label>
              <input
                id="sv-ms"
                type="number"
                min={1000}
                max={15000}
                value={config.servo_open_ms}
                onChange={(e) => setConfig({ ...config, servo_open_ms: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl border border-[#DCE7DE] bg-[#F5F8F5] text-sm tabular-nums"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-[#DCE7DE] space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#19372A]">
              <Wrench className="w-3.5 h-3.5 text-[#178653]" /> Bağımsız Servo Kalibrasyon Testi (Puan Yazmaz)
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
                  onClick={() => handleServoTest(btn.mat)}
                  className="px-3 py-2 rounded-xl bg-[#F5F8F5] hover:bg-[#E8F5EC] border border-[#DCE7DE] text-[#123E2C] text-xs font-semibold disabled:opacity-60"
                >
                  {servoTestBusy === btn.mat ? 'Test Gönderiliyor...' : btn.label}
                </button>
              ))}
            </div>
            {servoTestResult && (
              <p
                className={`text-xs p-2.5 rounded-xl border ${
                  servoTestResult.ok
                    ? 'bg-[#E8F5EC] border-[#29B56F]/40 text-[#19372A]'
                    : 'bg-[#D95757]/10 border-[#D95757]/40 text-[#9B2C2C]'
                }`}
              >
                {servoTestResult.text}
              </p>
            )}
          </div>

          <p className="text-xs text-[#718277]">
            Her taramada yalnızca sınıflandırılan malzemeye ait servo (PET: GPIO 13 / IO13, Cam: GPIO 17 / IO17, Metal:
            GPIO 4 / A1) açılır; mekanik hareket harici 5V + ortak GND besleme üzerinde gözle doğrulanmalıdır.
          </p>
        </section>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#178653] hover:bg-[#123E2C] text-white text-sm font-semibold disabled:opacity-60"
        >
          <Save className="w-4 h-4" />
          {saving ? 'Kaydediliyor...' : 'Donanım Ayarlarını Kaydet'}
        </button>
      </form>
    </div>
  );
};
