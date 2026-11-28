import type { MaterialType } from '../types';

interface LocalRequestInit extends RequestInit {
  targetAddressSpace?: 'local' | 'private' | 'public';
}

export interface WemosStatusResponse {
  device: string;
  state: 'idle' | 'waiting' | 'authorized' | 'rejected';
  scanId: string;
  uid: string;
  irBlocked: boolean;
  irRaw: number;
  ip: string;
  rssi: number;
  uptimeMs: number;
}

export interface WemosDiagnosticsResponse {
  wifi: { connected: boolean; ip: string; rssi: number };
  rfid: { versionReg: string; ok: boolean };
  lcd: { i2cAck: boolean };
  ir: { gpio: number; raw: number; blocked: boolean; note: string };
  servos: {
    pet: { gpio: number; pwmAttached: boolean; verified: boolean };
    glass: { gpio: number; pwmAttached: boolean; verified: boolean };
    metal: { gpio: number; pwmAttached: boolean; verified: boolean };
  };
  ledBuzzer: { greenGpio: number; redGpio: number; buzzerGpio: number };
}

export function normalizeBaseUrl(rawIpOrUrl: string): string {
  const clean = rawIpOrUrl.trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (clean.startsWith('http://') || clean.startsWith('https://')) return clean;
  return `http://${clean}`;
}

export function buildCameraEndpointUrl(ipOrUrl: string, pathOrPort: string): string {
  const base = normalizeBaseUrl(ipOrUrl);
  if (!base) return '';
  const suffix = pathOrPort.trim();
  if (!suffix) return base;
  if (suffix.startsWith(':')) {
    const urlObj = new URL(base);
    return `${urlObj.protocol}//${urlObj.hostname}${suffix}`;
  }
  return `${base}${suffix.startsWith('/') ? suffix : `/${suffix}`}`;
}

function classifyLocalNetworkError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (err instanceof DOMException && err.name === 'AbortError') {
    return 'Cihaz zaman aşımına uğradı. Aynı Wi-Fi ağında olduğunuzu ve IP adresini kontrol edin.';
  }
  if (
    msg.toLowerCase().includes('failed to fetch') ||
    msg.toLowerCase().includes('networkerror') ||
    msg.toLowerCase().includes('private network')
  ) {
    return 'Yerel ağ cihazına erişilemedi. Chrome adres çubuğundaki kilit/site ayarlarından "Yerel Ağ Erişimi (Local Network Access)" iznine onay verin ve cihazın aynı Wi-Fi ağında olduğundan emin olun.';
  }
  return msg;
}

async function localFetch(url: string, init: LocalRequestInit = {}, timeoutMs = 4500): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const reqInit: LocalRequestInit = {
      ...init,
      mode: 'cors',
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
      targetAddressSpace: 'local',
    };
    return await fetch(url, reqInit as RequestInit);
  } catch (err) {
    throw new Error(classifyLocalNetworkError(err));
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchWemosStatus(wemosIp: string): Promise<WemosStatusResponse> {
  const base = normalizeBaseUrl(wemosIp);
  if (!base) throw new Error('Wemos IP adresi girilmedi.');
  const res = await localFetch(`${base}/status`, { method: 'GET' }, 3000);
  if (!res.ok) throw new Error(`Wemos /status HTTP ${res.status}`);
  return (await res.json()) as WemosStatusResponse;
}

export async function fetchWemosDiagnostics(wemosIp: string): Promise<WemosDiagnosticsResponse> {
  const base = normalizeBaseUrl(wemosIp);
  if (!base) throw new Error('Wemos IP adresi girilmedi.');
  const res = await localFetch(`${base}/diagnostics`, { method: 'GET' }, 4000);
  if (!res.ok) throw new Error(`Wemos /diagnostics HTTP ${res.status}`);
  return (await res.json()) as WemosDiagnosticsResponse;
}

export async function authorizeWemosServo(
  wemosIp: string,
  scanId: string,
  material: MaterialType,
  calibration?: { openAngle: number; closedAngle: number; openMs: number }
): Promise<{ ok: boolean; servoGpio: number; note?: string }> {
  const base = normalizeBaseUrl(wemosIp);
  if (!base) throw new Error('Wemos IP adresi girilmedi.');
  const form = new URLSearchParams();
  form.set('scan', scanId);
  form.set('material', material);
  if (calibration) {
    form.set('openAngle', String(calibration.openAngle));
    form.set('closedAngle', String(calibration.closedAngle));
    form.set('openMs', String(calibration.openMs));
  }

  const res = await localFetch(
    `${base}/authorize`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    },
    10000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Wemos /authorize reddedildi (${res.status})`);
  }
  return data as { ok: boolean; servoGpio: number; note?: string };
}

export async function rejectWemosScan(wemosIp: string, scanId: string, reason: string): Promise<void> {
  const base = normalizeBaseUrl(wemosIp);
  if (!base) return;
  const form = new URLSearchParams();
  form.set('scan', scanId);
  form.set('reason', reason.slice(0, 16));
  await localFetch(
    `${base}/reject`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    },
    4500
  );
}

export interface CameraTestResult {
  reachable: boolean;
  imageEndpointVerified: boolean;
  statusMessage: string;
  previewDataUrl?: string;
}

function blobToBase64(blob: Blob): Promise<{ base64: string; dataUrl: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.split(',')[1] || '';
      resolve({ base64, dataUrl });
    };
    reader.onerror = () => reject(new Error('Görüntü okunamadı.'));
    reader.readAsDataURL(blob);
  });
}

export async function testDeneyapCamera(params: {
  cameraIp: string;
  mode: 'jpeg_endpoint' | 'mjpeg_stream' | 'browser_preview';
  statusPath: string;
  capturePath: string;
  streamPath: string;
}): Promise<CameraTestResult> {
  const base = normalizeBaseUrl(params.cameraIp);
  if (!base) {
    return {
      reachable: false,
      imageEndpointVerified: false,
      statusMessage: 'Deneyap kamera IP adresi tanımlanmadı.',
    };
  }

  if (params.mode === 'jpeg_endpoint') {
    const captureUrl = buildCameraEndpointUrl(base, params.capturePath || '/capture');
    try {
      const res = await localFetch(captureUrl, { method: 'GET' }, 5000);
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && ct.includes('image/')) {
        const blob = await res.blob();
        const { dataUrl } = await blobToBase64(blob);
        return {
          reachable: true,
          imageEndpointVerified: true,
          statusMessage: `Görüntü alınıyor (${ct}).`,
          previewDataUrl: dataUrl,
        };
      }
      if (res.ok && ct.includes('text/html')) {
        return {
          reachable: true,
          imageEndpointVerified: false,
          statusMessage:
            'Kamera IP’si ulaşılıyor ama fotoğraf endpoint’i doğrulanmadı (yalnızca HTML arayüzü döndü). Deneyap örnek kodunuzdaki gerçek JPEG/stream yolunu girin.',
        };
      }
      return {
        reachable: true,
        imageEndpointVerified: false,
        statusMessage: `Kamera ulaştı ancak görüntü endpoint’i doğrulanmadı (HTTP ${res.status}).`,
      };
    } catch (err) {
      return {
        reachable: false,
        imageEndpointVerified: false,
        statusMessage: err instanceof Error ? err.message : 'Kameraya erişilemedi.',
      };
    }
  }

  if (params.mode === 'mjpeg_stream') {
    const statusUrl = buildCameraEndpointUrl(base, params.statusPath || '/');
    try {
      await localFetch(statusUrl, { method: 'GET' }, 4000);
      return {
        reachable: true,
        imageEndpointVerified: false,
        statusMessage:
          'Kamera IP’si ulaşılıyor. Canlı MJPEG akışını önizleme alanından görsel olarak doğrulayın.',
      };
    } catch (err) {
      return {
        reachable: false,
        imageEndpointVerified: false,
        statusMessage: err instanceof Error ? err.message : 'MJPEG kamera IP’sine ulaşılamadı.',
      };
    }
  }

  return {
    reachable: false,
    imageEndpointVerified: false,
    statusMessage: 'Tarayıcıdan görüntü modu seçili; canlı yakalama için kamera akış penceresi veya manuel kare yüklemesi kullanılır.',
  };
}

export async function captureFrameFromDeneyap(params: {
  cameraIp: string;
  mode: 'jpeg_endpoint' | 'mjpeg_stream' | 'browser_preview';
  capturePath: string;
  streamImgEl?: HTMLImageElement | null;
}): Promise<{ base64: string; mimeType: 'image/jpeg' | 'image/png'; dataUrl: string }> {
  if (params.mode === 'jpeg_endpoint') {
    const captureUrl = buildCameraEndpointUrl(params.cameraIp, params.capturePath || '/capture');
    const res = await localFetch(captureUrl, { method: 'GET' }, 6000);
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || !ct.includes('image/')) {
      throw new Error(
        'Kamera fotoğraf endpoint’i geçerli JPEG döndürmedi. Deneyap örnek kodundaki JPEG yolunu kontrol edin.'
      );
    }
    const blob = await res.blob();
    const { base64, dataUrl } = await blobToBase64(blob);
    return { base64, mimeType: 'image/jpeg', dataUrl };
  }

  if (params.mode === 'mjpeg_stream' && params.streamImgEl) {
    const img = params.streamImgEl;
    if (!img.complete || img.naturalWidth === 0) {
      throw new Error('Canlı MJPEG akışından henüz kare alınamadı.');
    }
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas bağlamı oluşturulamadı.');
    try {
      ctx.drawImage(img, 0, 0);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
      return { base64: dataUrl.split(',')[1] || '', mimeType: 'image/jpeg', dataUrl };
    } catch {
      throw new Error(
        'Tarayıcı CORS politikası nedeniyle MJPEG karesi canvas’a aktarılamadı. JPEG endpoint modunu veya CORS destekli kamera yolunu kullanın.'
      );
    }
  }

  throw new Error('Kamera modu için geçerli fotoğraf yakalama kaynağı doğrulanmadı.');
}
