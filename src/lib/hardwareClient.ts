import type { MaterialType } from '../types';

interface LocalRequestInit extends RequestInit {
  targetAddressSpace?: 'local' | 'private' | 'public';
}

export type WemosMachineState =
  | 'ready'
  | 'waiting'
  | 'open'
  | 'closing'
  | 'box_full'
  | 'testing'
  | 'rejected';

export interface WemosStatusResponse {
  device: string;
  wifiConnected: boolean;
  state: WemosMachineState;
  rawState: string;
  scanId: string;
  uid: string;
  objectDetected: boolean;
  irBlocked: boolean;
  irRaw: number | null;
  irActiveLevel: 'LOW' | 'HIGH';
  irUnstable: boolean;
  waitingElapsedMs: number;
  petAttached: boolean | null;
  glassAttached: boolean | null;
  metalAttached: boolean | null;
  lastPwmCommand: string;
  lastError: string;
  ip: string;
  rssi: number | null;
  uptimeMs: number | null;
  audioReady: boolean | null;
  audioPlaying: boolean;
  audioVolume: number | null;
  audioRequestClip: string;
  audioRequestSeq: number;
}

export interface WemosDiagnosticsResponse {
  wifi: { ok: boolean; connected: boolean; ip: string; rssi: number | null; detail: string };
  rfid: { ok: boolean; version: string; versionReg: string; detail: string };
  lcd: { ok: boolean; i2cAck: boolean; address: string; detail: string };
  ir: {
    ok: boolean;
    gpio: number;
    raw: string | number;
    rawLevel: string;
    activeLevel: 'LOW' | 'HIGH';
    detectedVotes: number | null;
    sampleCount: number | null;
    blocked: boolean;
    objectDetected: boolean;
    unstable: boolean;
    flipCount: number | null;
    detail: string;
  };
  servos: {
    ok: boolean;
    verified: boolean;
    hz: number;
    minUs: number;
    maxUs: number;
    detail: string;
    pet: { gpio: 13; pwmAttached: boolean; verified: boolean };
    glass: { gpio: 17; pwmAttached: boolean; verified: boolean };
    metal: { gpio: 4; pwmAttached: boolean; verified: boolean };
  };
  leds: { ok: boolean; verified: boolean; detail: string; greenGpio: number; redGpio: number };
  buzzer: { ok: boolean; verified: boolean; detail: string; gpio: number };
  lastPwmCommand: string;
  lastError: string;
}

export interface DeneyapStatusResponse {
  ok: boolean;
  wifiConnected: boolean;
  cameraReady: boolean;
  ip: string;
  detail: string;
}

export interface CameraTestResult {
  reachable: boolean;
  wifiConnected: boolean;
  cameraReady: boolean;
  imageEndpointVerified: boolean;
  statusMessage: string;
  previewDataUrl?: string;
}

export interface ServoTestResult {
  ok: boolean;
  material: MaterialType;
  servoGpio: 13 | 17 | 4;
  angle: number;
  closedAngle: number;
  durationMs: number;
  verified: false;
  note: string;
}

export function normalizeBaseUrl(rawIpOrUrl: string): string {
  const clean = String(rawIpOrUrl || '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (/^(javascript|data|vbscript|file):/i.test(clean)) {
    throw new Error('Geçersiz protokol: yalnızca http:// veya https:// desteklenir.');
  }
  const withScheme = /^https?:\/\//i.test(clean) ? clean : `http://${clean}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error('Geçerli bir IP adresi veya URL girin (ör. 192.168.1.119).');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Yalnızca http:// veya https:// adresleri desteklenir.');
  }
  return parsed.origin;
}

export function appendCacheBuster(url: string, nonce: number = Date.now()): string {
  if (!url) return '';
  return `${url}${url.includes('?') ? '&' : '?'}_=${nonce}`;
}

export function buildCameraEndpointUrl(
  ipOrUrl: string,
  pathOrPort: string,
  withCacheBuster = false
): string {
  const base = normalizeBaseUrl(ipOrUrl);
  if (!base) return '';
  const suffix = String(pathOrPort || '').trim();
  let built = base;
  if (suffix) {
    if (suffix.startsWith(':')) {
      const urlObj = new URL(base);
      built = `${urlObj.protocol}//${urlObj.hostname}${suffix}`;
    } else {
      built = `${base}${suffix.startsWith('/') ? suffix : `/${suffix}`}`;
    }
  }
  return withCacheBuster ? appendCacheBuster(built) : built;
}

export function servoGpioForMaterial(material: MaterialType): 13 | 17 | 4 {
  switch (material) {
    case 'pet':
      return 13;
    case 'glass':
      return 17;
    case 'metal':
      return 4;
  }
}

export function servoPinLabel(gpio: number): string {
  if (gpio === 13) return 'GPIO13 (IO13)';
  if (gpio === 17) return 'GPIO17 (IO17)';
  if (gpio === 4) return 'GPIO4 (A1)';
  return `GPIO${gpio}`;
}

export function normalizeWemosStatus(rawInput: unknown): WemosStatusResponse {
  const raw = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown>;
  const rawState = String(raw.state || 'ready').toLowerCase().trim();
  let state: WemosMachineState = 'ready';
  if (rawState === 'waiting') state = 'waiting';
  else if (rawState === 'open' || rawState === 'authorized') state = 'open';
  else if (rawState === 'closing') state = 'closing';
  else if (rawState === 'box_full') state = 'box_full';
  else if (rawState === 'testing') state = 'testing';
  else if (rawState === 'rejected') state = 'rejected';

  const objectDetected = Boolean(raw.objectDetected ?? raw.irBlocked);
  const rssiVal = Number(raw.rssi);
  const irRawVal = Number(raw.irRaw);
  const waitingVal = Number(raw.waitingElapsedMs);
  const uptimeVal = Number(raw.uptimeMs);

  const optBool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);

  return {
    device: typeof raw.device === 'string' && raw.device ? raw.device : 'yesil-puan-wemos-r32',
    wifiConnected: raw.wifiConnected !== false,
    state,
    rawState,
    scanId: raw.scanId != null ? String(raw.scanId) : '',
    uid: raw.uid != null ? String(raw.uid) : '',
    objectDetected,
    irBlocked: objectDetected,
    irRaw: Number.isFinite(irRawVal) ? irRawVal : null,
    irActiveLevel: String(raw.irActiveLevel || 'LOW').toUpperCase() === 'HIGH' ? 'HIGH' : 'LOW',
    irUnstable: Boolean(raw.irUnstable),
    waitingElapsedMs: Number.isFinite(waitingVal) && waitingVal >= 0 ? waitingVal : 0,
    petAttached: optBool(raw.petAttached),
    glassAttached: optBool(raw.glassAttached),
    metalAttached: optBool(raw.metalAttached),
    lastPwmCommand: typeof raw.lastPwmCommand === 'string' ? raw.lastPwmCommand : '',
    lastError: typeof raw.lastError === 'string' ? raw.lastError : '',
    ip: typeof raw.ip === 'string' ? raw.ip : '',
    rssi: Number.isFinite(rssiVal) ? rssiVal : null,
    uptimeMs: Number.isFinite(uptimeVal) ? uptimeVal : null,
    audioReady: optBool(raw.audioReady),
    audioPlaying: Boolean(raw.audioPlaying),
    audioVolume: Number.isFinite(Number(raw.audioVolume)) ? Number(raw.audioVolume) : null,
    audioRequestClip: typeof raw.audioRequestClip === 'string' ? raw.audioRequestClip : '',
    audioRequestSeq: Number.isFinite(Number(raw.audioRequestSeq)) && Number(raw.audioRequestSeq) >= 0 ? Number(raw.audioRequestSeq) : 0,
  };
}

export function normalizeWemosDiagnostics(rawInput: unknown): WemosDiagnosticsResponse {
  const raw = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown>;
  const asRec = (val: unknown): Record<string, unknown> =>
    val && typeof val === 'object' ? (val as Record<string, unknown>) : {};

  const wifi = asRec(raw.wifi);
  const rfid = asRec(raw.rfid);
  const lcd = asRec(raw.lcd);
  const irLegacy = asRec(raw.ir);
  const irModern = asRec(raw.irSensor);
  const irSrc = Object.keys(irModern).length ? irModern : irLegacy;

  const servoSingle = asRec(raw.servo);
  const servosLegacy = asRec(raw.servos);
  const leds = asRec(raw.leds);
  const buzzer = asRec(raw.buzzer);
  const ledBuzzer = asRec(raw.ledBuzzer);

  const wifiOk = wifi.ok !== undefined ? Boolean(wifi.ok) : wifi.connected !== false;
  const lcdOk = lcd.ok !== undefined ? Boolean(lcd.ok) : Boolean(lcd.i2cAck);
  const rfidOk = Boolean(rfid.ok);
  const irBlocked = Boolean(irSrc.objectDetected ?? irSrc.blocked);
  const irOk = irSrc.ok !== undefined ? Boolean(irSrc.ok) : true;
  const irActiveLevel =
    String(irSrc.activeLevel || 'LOW').toUpperCase() === 'HIGH' ? 'HIGH' : 'LOW';
  const irUnstable = Boolean(irSrc.unstable);
  const irFlipCount = Number.isFinite(Number(irSrc.flipCount)) ? Number(irSrc.flipCount) : null;

  const mapServoEntry = <G extends 13 | 17 | 4>(key: 'pet' | 'glass' | 'metal', fixedGpio: G) => {
    const sub = asRec(servosLegacy[key]);
    const hasSub = Object.keys(sub).length > 0;
    const pwmAttached = hasSub
      ? Boolean(sub.pwmAttached)
      : servoSingle.ok !== undefined
        ? Boolean(servoSingle.ok)
        : false;
    return {
      gpio: fixedGpio,
      pwmAttached,
      verified: sub.verified === true && servoSingle.verified === true,
    };
  };

  const pet = mapServoEntry('pet', 13);
  const glass = mapServoEntry('glass', 17);
  const metal = mapServoEntry('metal', 4);
  const allAttached = pet.pwmAttached && glass.pwmAttached && metal.pwmAttached;

  return {
    wifi: {
      ok: wifiOk,
      connected: wifi.connected !== undefined ? Boolean(wifi.connected) : wifiOk,
      ip: typeof wifi.ip === 'string' ? wifi.ip : '',
      rssi: Number.isFinite(Number(wifi.rssi)) ? Number(wifi.rssi) : null,
      detail:
        typeof wifi.detail === 'string' && wifi.detail
          ? wifi.detail
          : wifiOk
            ? 'Ana kart Wi-Fi erişilebilir.'
            : 'Wi-Fi yanıt vermedi.',
    },
    rfid: {
      ok: rfidOk,
      version: String(rfid.version ?? rfid.versionReg ?? '—'),
      versionReg: String(rfid.versionReg ?? rfid.version ?? '—'),
      detail: typeof rfid.detail === 'string' ? rfid.detail : '',
    },
    lcd: {
      ok: lcdOk,
      i2cAck: lcd.i2cAck !== undefined ? Boolean(lcd.i2cAck) : lcdOk,
      address: typeof lcd.address === 'string' ? lcd.address : '0x27',
      detail: typeof lcd.detail === 'string' ? lcd.detail : '',
    },
    ir: {
      ok: irOk,
      gpio: Number.isFinite(Number(irSrc.pin ?? irSrc.gpio)) ? Number(irSrc.pin ?? irSrc.gpio) : 14,
      raw:
        irSrc.raw !== undefined
          ? (irSrc.raw as string | number)
          : typeof irSrc.rawLevel === 'string'
            ? irSrc.rawLevel
            : '—',
      rawLevel: String(irSrc.rawLevel ?? (irSrc.raw === 0 ? 'LOW' : irSrc.raw === 1 ? 'HIGH' : '—')),
      activeLevel: irActiveLevel,
      detectedVotes: Number.isFinite(Number(irSrc.detectedVotes)) ? Number(irSrc.detectedVotes) : null,
      sampleCount: Number.isFinite(Number(irSrc.sampleCount)) ? Number(irSrc.sampleCount) : null,
      blocked: irBlocked,
      objectDetected: irBlocked,
      unstable: irUnstable,
      flipCount: irFlipCount,
      detail: typeof irSrc.detail === 'string' ? irSrc.detail : '',
    },
    servos: {
      ok: servoSingle.ok !== undefined ? Boolean(servoSingle.ok) : allAttached,
      verified: false,
      hz: Number.isFinite(Number(servoSingle.hz)) ? Number(servoSingle.hz) : 50,
      minUs: Number.isFinite(Number(servoSingle.minUs)) ? Number(servoSingle.minUs) : 500,
      maxUs: Number.isFinite(Number(servoSingle.maxUs)) ? Number(servoSingle.maxUs) : 2400,
      detail:
        typeof servoSingle.detail === 'string' && servoSingle.detail
          ? servoSingle.detail
          : allAttached
            ? '3 servo PWM kanalı hazır — fiziksel hareket gözle kontrol edilmeli.'
            : 'Bir veya daha fazla servo PWM bağlantısı yok.',
      pet,
      glass,
      metal,
    },
    leds: {
      ok: leds.ok !== undefined ? Boolean(leds.ok) : true,
      verified: leds.verified === true,
      detail: typeof leds.detail === 'string' ? leds.detail : '',
      greenGpio: Number.isFinite(Number(ledBuzzer.greenGpio)) ? Number(ledBuzzer.greenGpio) : 26,
      redGpio: Number.isFinite(Number(ledBuzzer.redGpio)) ? Number(ledBuzzer.redGpio) : 16,
    },
    buzzer: {
      ok: buzzer.ok !== undefined ? Boolean(buzzer.ok) : true,
      verified: buzzer.verified === true,
      detail: typeof buzzer.detail === 'string' ? buzzer.detail : '',
      gpio: Number.isFinite(Number(ledBuzzer.buzzerGpio)) ? Number(ledBuzzer.buzzerGpio) : 25,
    },
    lastPwmCommand: typeof raw.lastPwmCommand === 'string' ? raw.lastPwmCommand : '',
    lastError: typeof raw.lastError === 'string' ? raw.lastError : '',
  };
}

export function normalizeDeneyapStatus(rawInput: unknown): DeneyapStatusResponse {
  const c = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown>;
  const wifiConnected = c.wifiConnected === true || (c.wifiConnected === undefined && c.ok === true);
  const cameraReady = c.cameraReady === true;
  const detail =
    typeof c.detail === 'string' && c.detail
      ? c.detail
      : cameraReady
        ? 'Deneyap kamera kare üretebiliyor.'
        : wifiConnected
          ? 'Deneyap kartı erişilebilir; ancak kamera modülü henüz hazır kare üretmiyor.'
          : 'Deneyap kart Wi-Fi bağlantısı doğrulanamadı.';

  return {
    ok: c.ok !== false && wifiConnected,
    wifiConnected,
    cameraReady,
    ip: typeof c.ip === 'string' ? c.ip : '',
    detail,
  };
}

function classifyLocalNetworkError(err: unknown, url?: string): string {
  const msg = err instanceof Error ? err.message : String(err);
  if ((err instanceof DOMException && err.name === 'AbortError') || msg.includes('AbortError')) {
    return `Cihaz zaman aşımına uğradı${url ? ` (${url})` : ''}. Aynı Wi-Fi ağında olduğunuzu ve IP adresini kontrol edin.`;
  }
  const lower = msg.toLowerCase();
  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('private network') ||
    lower.includes('load failed')
  ) {
    const isHttps = typeof window !== 'undefined' && window.location?.protocol === 'https:';
    if (isHttps && url?.startsWith('http://')) {
      return 'Yerel ağ cihazına erişilemedi. HTTPS sayfasından http:// yerel cihaza bağlanırken Chrome adres çubuğundaki izin penceresinden "Yerel Ağ Erişimi" (veya güvensiz içerik) iznine onay verin ve cihazın aynı Wi-Fi ağında olduğundan emin olun.';
    }
    return 'Yerel ağ cihazına erişilemedi. Bilgisayarınızın Wemos ve Deneyap Kamera ile aynı Wi-Fi ağında olduğunu, IP adreslerini ve cihaz gücünü kontrol edin.';
  }
  return msg;
}

async function localFetch(url: string, init: LocalRequestInit = {}, timeoutMs = 5000): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const targetUrl = appendCacheBuster(url);
  const isHttpsPage = typeof window !== 'undefined' && window.location?.protocol === 'https:';

  const baseInit: LocalRequestInit = {
    ...init,
    mode: init.mode || 'cors',
    cache: 'no-store',
    credentials: 'omit',
    signal: controller.signal,
  };

  try {
    if (isHttpsPage && targetUrl.startsWith('http://')) {
      try {
        return await fetch(targetUrl, {
          ...baseInit,
          targetAddressSpace: 'local',
        } as RequestInit);
      } catch (firstErr) {
        if (firstErr instanceof TypeError && !controller.signal.aborted) {
          return await fetch(targetUrl, baseInit as RequestInit);
        }
        throw firstErr;
      }
    }
    return await fetch(targetUrl, baseInit as RequestInit);
  } catch (err) {
    throw new Error(classifyLocalNetworkError(err, url));
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchWemosStatus(wemosIp: string): Promise<WemosStatusResponse> {
  const base = normalizeBaseUrl(wemosIp);
  if (!base) throw new Error('Wemos IP adresi girilmedi.');
  const res = await localFetch(`${base}/status`, { method: 'GET' }, 4500);
  if (!res.ok) throw new Error(`Wemos /status HTTP ${res.status}`);
  const parsed = normalizeWemosStatus(await res.json());
  if (!parsed.wifiConnected) {
    throw new Error('Wemos Wi-Fi bağlantısı kesilmiş.');
  }
  return parsed;
}

export async function fetchWemosDiagnostics(wemosIp: string): Promise<WemosDiagnosticsResponse> {
  const base = normalizeBaseUrl(wemosIp);
  if (!base) throw new Error('Wemos IP adresi girilmedi.');
  const res = await localFetch(`${base}/diagnostics`, { method: 'GET' }, 6500);
  if (!res.ok) throw new Error(`Wemos /diagnostics HTTP ${res.status}`);
  const raw = (await res.json()) as Record<string, unknown>;
  const diag = normalizeWemosDiagnostics(raw);
  if (raw.wifi === undefined) {
    diag.wifi.ok = true;
    diag.wifi.connected = true;
  }
  return diag;
}

export async function setWemosIrActiveLevel(
  wemosIp: string,
  activeLevel: 'LOW' | 'HIGH'
): Promise<{ ok: boolean; activeLevel: 'LOW' | 'HIGH'; irRaw: number; objectDetected: boolean }> {
  const base = normalizeBaseUrl(wemosIp);
  if (!base) throw new Error('Wemos IP adresi girilmedi.');
  const form = new URLSearchParams();
  form.set('activeLevel', activeLevel);
  const res = await localFetch(
    `${base}/ir-config`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    },
    5000
  );
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    activeLevel?: 'LOW' | 'HIGH';
    irRaw?: number;
    objectDetected?: boolean;
    error?: string;
  };
  if (!res.ok || data.ok !== true) {
    throw new Error(data.error || `IR seviyesi güncellenemedi (HTTP ${res.status})`);
  }
  return {
    ok: true,
    activeLevel: data.activeLevel === 'HIGH' ? 'HIGH' : 'LOW',
    irRaw: Number(data.irRaw ?? 1),
    objectDetected: Boolean(data.objectDetected),
  };
}

export async function authorizeWemosServo(
  wemosIp: string,
  scanId: string,
  material: MaterialType,
  calibration?: { openAngle: number; closedAngle: number; openMs: number; minUs?: number; maxUs?: number }
): Promise<{ ok: boolean; servoGpio: 13 | 17 | 4; verified: false; note?: string }> {
  const base = normalizeBaseUrl(wemosIp);
  if (!base) throw new Error('Wemos IP adresi girilmedi.');
  const expectedGpio = servoGpioForMaterial(material);
  const form = new URLSearchParams();
  form.set('scan', scanId);
  form.set('material', material);
  if (calibration) {
    form.set('openAngle', String(calibration.openAngle));
    form.set('closedAngle', String(calibration.closedAngle));
    form.set('openMs', String(calibration.openMs));
    if (calibration.minUs) form.set('minUs', String(calibration.minUs));
    if (calibration.maxUs) form.set('maxUs', String(calibration.maxUs));
  }

  const res = await localFetch(
    `${base}/authorize`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    },
    9500
  );
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    reason?: string;
    error?: string;
    servoGpio?: number;
    servoAttached?: boolean;
    note?: string;
  };

  if (!res.ok || data.ok !== true || data.servoAttached === false) {
    if (data.reason === 'object_detected' || res.status === 423) {
      throw new Error('IR sensörü engel algıladı: kapak açılmadı ve puan verilmedi.');
    }
    if (data.reason === 'servo_not_attached' || data.servoAttached === false || res.status === 503) {
      throw new Error(
        `Servo PWM kanalı bağlı değil (${servoPinLabel(expectedGpio)}): puan yazılmadı.`
      );
    }
    if (data.reason === 'scan_expired' || res.status === 409) {
      throw new Error('İşlem süresi doldu; kartı yeniden okutun.');
    }
    throw new Error(
      data.error || data.reason || `Wemos kapak onayı başarısız (HTTP ${res.status})`
    );
  }

  const reportedGpio = Number(data.servoGpio);
  if (Number.isFinite(reportedGpio) && reportedGpio !== expectedGpio) {
    throw new Error(
      `Wemos beklenmeyen GPIO (${reportedGpio}) döndürdü; beklenen ${servoPinLabel(expectedGpio)}. Puan yazılmadı.`
    );
  }

  return {
    ok: true,
    servoGpio: expectedGpio,
    verified: false,
    note: data.note,
  };
}

export async function runWemosServoTest(
  wemosIp: string,
  material: MaterialType,
  options?: { closedAngle?: number; openAngle?: number; durationMs?: number }
): Promise<ServoTestResult> {
  const base = normalizeBaseUrl(wemosIp);
  if (!base) throw new Error('Wemos IP adresi girilmedi.');
  const expectedGpio = servoGpioForMaterial(material);
  const form = new URLSearchParams();
  form.set('material', material);
  form.set('gpio', String(expectedGpio));
  if (options?.closedAngle !== undefined) form.set('closedAngle', String(options.closedAngle));
  if (options?.openAngle !== undefined) form.set('openAngle', String(options.openAngle));
  if (options?.durationMs !== undefined) form.set('durationMs', String(options.durationMs));

  const res = await localFetch(
    `${base}/servo-test`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    },
    7000
  );
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    reason?: string;
    error?: string;
    servoGpio?: number;
    angle?: number;
    closedAngle?: number;
    durationMs?: number;
    servoAttached?: boolean;
    note?: string;
  };

  if (!res.ok || data.ok !== true || data.servoAttached === false) {
    if (data.reason === 'object_detected' || res.status === 423) {
      throw new Error('IR sensörü engel algıladığı için güvenlik gereği servo testi başlatılmadı.');
    }
    if (data.reason === 'servo_not_attached' || data.servoAttached === false || res.status === 503) {
      throw new Error(`${servoPinLabel(expectedGpio)} PWM kanalı bağlı değil; test başarısız.`);
    }
    if (data.reason === 'busy_or_blocked' || res.status === 409) {
      throw new Error(data.error || 'Makine başka bir işlem veya test yürütüyor; lütfen bekleyin.');
    }
    throw new Error(data.error || `Servo testi başarısız (HTTP ${res.status})`);
  }

  return {
    ok: true,
    material,
    servoGpio: expectedGpio,
    angle: Number(data.angle ?? options?.openAngle ?? 90),
    closedAngle: Number(data.closedAngle ?? options?.closedAngle ?? 0),
    durationMs: Number(data.durationMs ?? options?.durationMs ?? 1200),
    verified: false,
    note: data.note || 'PWM test komutu gönderildi; fiziksel hareket gözle kontrol edilmeli.',
  };
}

export async function rejectWemosScan(wemosIp: string, scanId: string, reason: string): Promise<void> {
  const base = normalizeBaseUrl(wemosIp);
  if (!base || !scanId) return;
  const form = new URLSearchParams();
  form.set('scan', scanId);
  form.set('reason', String(reason || 'rejected').slice(0, 80));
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

export async function fetchDeneyapStatus(
  cameraIp: string,
  statusPath = '/status'
): Promise<DeneyapStatusResponse> {
  const statusUrl = buildCameraEndpointUrl(cameraIp, statusPath || '/status');
  if (!statusUrl) throw new Error('Deneyap kamera IP adresi tanımlanmadı.');
  const res = await localFetch(statusUrl, { method: 'GET' }, 6500);
  if (!res.ok) throw new Error(`Deneyap ${statusPath} HTTP ${res.status}`);
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('application/json')) {
    return normalizeDeneyapStatus(await res.json());
  }
  return {
    ok: true,
    wifiConnected: true,
    cameraReady: true,
    ip: '',
    detail: 'Deneyap HTTP yanıt verdi (JSON /status yerine web sayfası).',
  };
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
  }
  return btoa(binary);
}

function blobToDataUrl(blob: Blob): Promise<{ base64: string; dataUrl: string }> {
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

export async function fetchSingleCameraBlob(
  cameraIp: string,
  capturePath = '/capture',
  timeoutMs = 15000
): Promise<{ blob: Blob; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' }> {
  const captureUrl = buildCameraEndpointUrl(cameraIp, capturePath || '/capture');
  if (!captureUrl) throw new Error('Deneyap kamera IP adresi tanımlanmadı.');
  const res = await localFetch(captureUrl, { method: 'GET' }, timeoutMs);
  if (!res.ok) {
    throw new Error(`Deneyap Kamera görüntü veremedi (HTTP ${res.status}). ${capturePath} yolunu kontrol edin.`);
  }
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('text/html')) {
    throw new Error(
      'Kamera JPEG yerine HTML döndürdü. Deneyap örnek kodunuzdaki gerçek JPEG fotoğraf yolunu (/capture) girin.'
    );
  }
  if (!ct.includes('image/')) {
    throw new Error(`Kamera ${capturePath} adresi görüntü döndürmedi (gelen tür: ${ct || 'bilinmiyor'}).`);
  }
  const blob = await res.blob();
  if (blob.size < 1000) {
    throw new Error(`Kamera fotoğrafı boş veya eksik geldi (${blob.size} bayt).`);
  }
  const mimeType = ct.includes('image/png')
    ? 'image/png'
    : ct.includes('image/webp')
      ? 'image/webp'
      : 'image/jpeg';
  return { blob, mimeType };
}

export async function testDeneyapCamera(params: {
  cameraIp: string;
  mode: 'jpeg_endpoint' | 'mjpeg_stream' | 'browser_preview';
  statusPath: string;
  capturePath: string;
  streamPath: string;
}): Promise<CameraTestResult> {
  let base = '';
  try {
    base = normalizeBaseUrl(params.cameraIp);
  } catch (err) {
    return {
      reachable: false,
      wifiConnected: false,
      cameraReady: false,
      imageEndpointVerified: false,
      statusMessage: err instanceof Error ? err.message : 'Geçersiz kamera IP adresi.',
    };
  }

  if (!base) {
    return {
      reachable: false,
      wifiConnected: false,
      cameraReady: false,
      imageEndpointVerified: false,
      statusMessage: 'Deneyap kamera IP adresi tanımlanmadı.',
    };
  }

  if (params.mode === 'browser_preview') {
    return {
      reachable: false,
      wifiConnected: false,
      cameraReady: false,
      imageEndpointVerified: false,
      statusMessage: 'Tarayıcıdan görüntü modu seçili; canlı yakalama için manuel fotoğraf yüklemesi kullanılır.',
    };
  }

  let statusInfo: DeneyapStatusResponse | null = null;
  let statusError: string | null = null;
  try {
    statusInfo = await fetchDeneyapStatus(base, params.statusPath || '/status');
  } catch (err) {
    statusError = err instanceof Error ? err.message : 'Durum endpoint yanıt vermedi.';
  }

  if (params.mode === 'mjpeg_stream') {
    if (statusInfo) {
      return {
        reachable: statusInfo.wifiConnected,
        wifiConnected: statusInfo.wifiConnected,
        cameraReady: statusInfo.cameraReady,
        imageEndpointVerified: statusInfo.cameraReady,
        statusMessage: statusInfo.wifiConnected
          ? `Deneyap Wi-Fi bağlı${statusInfo.ip ? ` (${statusInfo.ip})` : ''} · ${statusInfo.detail}`
          : statusInfo.detail,
      };
    }
    return {
      reachable: false,
      wifiConnected: false,
      cameraReady: false,
      imageEndpointVerified: false,
      statusMessage: statusError || 'MJPEG kamera durumuna ulaşılamadı.',
    };
  }

  try {
    const { blob } = await fetchSingleCameraBlob(base, params.capturePath || '/capture', 12000);
    const { dataUrl } = await blobToDataUrl(blob);
    const kb = (blob.size / 1024).toFixed(1);
    return {
      reachable: true,
      wifiConnected: statusInfo ? statusInfo.wifiConnected : true,
      cameraReady: true,
      imageEndpointVerified: true,
      statusMessage: `Deneyap Kamera hazır · Anlık kare alındı (${kb} KB)${statusInfo?.ip ? ` · ${statusInfo.ip}` : ''}.`,
      previewDataUrl: dataUrl,
    };
  } catch (captureErr) {
    const errMsg = captureErr instanceof Error ? captureErr.message : 'Kare alınamadı.';
    if (statusInfo?.wifiConnected) {
      return {
        reachable: true,
        wifiConnected: true,
        cameraReady: statusInfo.cameraReady,
        imageEndpointVerified: false,
        statusMessage: `Deneyap Wi-Fi bağlı ancak fotoğraf alınamadı: ${errMsg}`,
      };
    }
    return {
      reachable: false,
      wifiConnected: false,
      cameraReady: false,
      imageEndpointVerified: false,
      statusMessage: statusError && errMsg.includes('HTTP') ? `${statusError} · ${errMsg}` : errMsg,
    };
  }
}

export async function captureFrameFromDeneyap(params: {
  cameraIp: string;
  mode: 'jpeg_endpoint' | 'mjpeg_stream' | 'browser_preview';
  capturePath: string;
  streamImgEl?: HTMLImageElement | null;
}): Promise<{ base64: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; dataUrl: string; sizeBytes: number }> {
  if (params.mode === 'mjpeg_stream' && params.streamImgEl) {
    const img = params.streamImgEl;
    if (img.complete && img.naturalWidth > 0) {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        try {
          ctx.drawImage(img, 0, 0);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
          const base64 = dataUrl.split(',')[1] || '';
          if (base64.length > 500) {
            return { base64, mimeType: 'image/jpeg', dataUrl, sizeBytes: Math.round(base64.length * 0.75) };
          }
        } catch {
          // CORS-tainted MJPEG stream; fallback to /capture below
        }
      }
    }
  }

  if (params.mode === 'browser_preview') {
    throw new Error('Tarayıcı önizleme modunda otomatik kamera yakalama yapılamaz; JPEG veya MJPEG modunu seçin.');
  }

  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { blob, mimeType } = await fetchSingleCameraBlob(
        params.cameraIp,
        params.capturePath || '/capture',
        15000
      );
      const buffer = await blob.arrayBuffer();
      const base64 = arrayBufferToBase64(buffer);
      const dataUrl = `data:${mimeType};base64,${base64}`;
      return { base64, mimeType, dataUrl, sizeBytes: blob.size };
    } catch (err) {
      lastErr = err;
      if (attempt === 0) {
        await new Promise((r) => window.setTimeout(r, 350));
        continue;
      }
    }
  }
  throw (lastErr instanceof Error ? lastErr : new Error('Deneyap kamera görüntüsü alınamadı.'));
}
