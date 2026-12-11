import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendCacheBuster,
  buildCameraEndpointUrl,
  normalizeBaseUrl,
  normalizeDeneyapStatus,
  normalizeWemosDiagnostics,
  normalizeWemosStatus,
  servoGpioForMaterial,
  servoPinLabel,
} from '../../src/lib/hardwareClient';

test('normalizeBaseUrl and buildCameraEndpointUrl validate schemes and handle port/path suffixes', () => {
  assert.equal(normalizeBaseUrl('192.168.1.119/'), 'http://192.168.1.119');
  assert.equal(normalizeBaseUrl('http://192.168.1.120:80/'), 'http://192.168.1.120');
  assert.throws(() => normalizeBaseUrl('javascript:alert(1)'), /Geçersiz protokol/);

  assert.equal(
    buildCameraEndpointUrl('192.168.1.120', '/capture'),
    'http://192.168.1.120/capture'
  );
  assert.equal(
    buildCameraEndpointUrl('http://192.168.1.120', ':81/stream'),
    'http://192.168.1.120:81/stream'
  );
  assert.match(
    appendCacheBuster('http://192.168.1.120/capture', 12345),
    /^http:\/\/192\.168\.1\.120\/capture\?_=12345$/
  );
});

test('normalizeWemosStatus handles both HTML-reference and legacy firmware payloads', () => {
  const modern = normalizeWemosStatus({
    wifiConnected: true,
    state: 'waiting',
    scanId: 'scan-42',
    uid: 'A1B2C3D4',
    objectDetected: false,
    waitingElapsedMs: 1450,
  });
  assert.equal(modern.state, 'waiting');
  assert.equal(modern.wifiConnected, true);
  assert.equal(modern.waitingElapsedMs, 1450);
  assert.equal(modern.objectDetected, false);

  const boxFull = normalizeWemosStatus({
    wifiConnected: true,
    state: 'box_full',
    objectDetected: true,
  });
  assert.equal(boxFull.state, 'box_full');
  assert.equal(boxFull.objectDetected, true);

  const legacy = normalizeWemosStatus({
    device: 'wemos',
    state: 'authorized',
    irBlocked: true,
    irRaw: 0,
    rssi: -61,
  });
  assert.equal(legacy.state, 'open');
  assert.equal(legacy.objectDetected, true);
  assert.equal(legacy.rssi, -61);
});

test('normalizeWemosDiagnostics prevents undefined crashes across both firmware JSON formats', () => {
  const htmlFormat = normalizeWemosDiagnostics({
    wifi: { ok: true, ip: '192.168.1.119', detail: 'Bağlı' },
    lcd: { ok: true, address: '0x27', detail: 'Hazır' },
    rfid: { ok: true, version: '0x92', detail: 'MFRC522' },
    servo: { ok: true, verified: false, detail: 'PWM hazır' },
    irSensor: {
      ok: true,
      pin: 14,
      rawLevel: 'HIGH',
      activeLevel: 'HIGH',
      detectedVotes: 0,
      sampleCount: 7,
      unstable: true,
      flipCount: 4,
      objectDetected: false,
      detail: 'Engel yok',
    },
    servos: {
      ok: false,
      pet: { gpio: 13, pwmAttached: true },
      glass: { gpio: 17, pwmAttached: false },
      metal: { gpio: 4, pwmAttached: true },
    },
    lastPwmCommand: 'TEST CAM GPIO17 -> 90deg',
    lastError: 'CAM servo PWM bagli degil',
  });
  assert.equal(htmlFormat.wifi.ok, true);
  assert.equal(htmlFormat.lcd.address, '0x27');
  assert.equal(htmlFormat.rfid.version, '0x92');
  assert.equal(htmlFormat.ir.gpio, 14);
  assert.equal(htmlFormat.ir.rawLevel, 'HIGH');
  assert.equal(htmlFormat.ir.activeLevel, 'HIGH');
  assert.equal(htmlFormat.ir.unstable, true);
  assert.equal(htmlFormat.ir.flipCount, 4);
  assert.equal(htmlFormat.ir.detectedVotes, 0);
  assert.equal(htmlFormat.servos.pet.gpio, 13);
  assert.equal(htmlFormat.servos.pet.pwmAttached, true);
  assert.equal(htmlFormat.servos.glass.gpio, 17);
  assert.equal(htmlFormat.servos.glass.pwmAttached, false);
  assert.equal(htmlFormat.servos.metal.gpio, 4);
  assert.equal(htmlFormat.servos.metal.pwmAttached, true);
  assert.equal(htmlFormat.servos.verified, false);
  assert.equal(htmlFormat.lastPwmCommand, 'TEST CAM GPIO17 -> 90deg');
  assert.equal(htmlFormat.lastError, 'CAM servo PWM bagli degil');

  const emptySafe = normalizeWemosDiagnostics({});
  assert.equal(emptySafe.ir.gpio, 14);
  assert.equal(emptySafe.servos.glass.gpio, 17);
  assert.equal(servoGpioForMaterial('pet'), 13);
  assert.equal(servoGpioForMaterial('glass'), 17);
  assert.equal(servoGpioForMaterial('metal'), 4);
  assert.equal(servoPinLabel(13), 'GPIO13 (IO13)');
  assert.equal(servoPinLabel(17), 'GPIO17 (IO17)');
  assert.equal(servoPinLabel(4), 'GPIO4 (A1)');
});

test('normalizeDeneyapStatus parses Wi-Fi and camera readiness accurately', () => {
  const ready = normalizeDeneyapStatus({
    ok: true,
    wifiConnected: true,
    cameraReady: true,
    ip: '192.168.1.120',
    detail: 'OV2640 hazır',
  });
  assert.equal(ready.wifiConnected, true);
  assert.equal(ready.cameraReady, true);
  assert.equal(ready.ip, '192.168.1.120');

  const wifiOnly = normalizeDeneyapStatus({
    ok: true,
    wifiConnected: true,
    cameraReady: false,
  });
  assert.equal(wifiOnly.wifiConnected, true);
  assert.equal(wifiOnly.cameraReady, false);
});
