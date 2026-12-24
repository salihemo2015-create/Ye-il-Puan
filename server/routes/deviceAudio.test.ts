import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { encodePcmToWav } from '../services/audioFormat';
import { deleteCustomClipAudio, saveCustomClipAudio } from '../services/voiceService';
import { createDeviceAudioRouter } from './deviceAudio';

function makeTestPcm(sampleCount = 1600): Buffer {
  const pcm = Buffer.allocUnsafe(sampleCount * 2);
  for (let i = 0; i < sampleCount; i++) {
    const s = Math.round(Math.sin((2 * Math.PI * 1000 * i) / 16000) * 12000);
    pcm.writeInt16LE(s, i * 2);
  }
  return pcm;
}

async function startTempServer(expectedKey: string) {
  const app = express();
  app.use('/api/device', createDeviceAudioRouter({ getExpectedKey: () => expectedKey }));
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND' });
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Could not bind ephemeral test port');
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

test('GET /api/device/audio/:clip returns 200 (raw PCM + Content-Length), 401 (bad/missing key), and 404 (missing/unknown clip)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yesil-device-audio-test-'));
  const prevVoiceDir = process.env.VOICE_DATA_DIR;
  process.env.VOICE_DATA_DIR = tmpDir;

  const expectedKey = 'test-esp32-device-key-9876';
  const srv = await startTempServer(expectedKey);

  try {
    // 1) 401: missing X-Device-Key header
    const missingKeyRes = await fetch(`${srv.baseUrl}/api/device/audio/ready`);
    assert.equal(missingKeyRes.status, 401);

    // 2) 401: wrong X-Device-Key header
    const wrongKeyRes = await fetch(`${srv.baseUrl}/api/device/audio/ready`, {
      headers: { 'X-Device-Key': 'wrong-key' },
    });
    assert.equal(wrongKeyRes.status, 401);

    // 3) 404: valid key, unknown clip ID
    const unknownClipRes = await fetch(`${srv.baseUrl}/api/device/audio/nonexistent`, {
      headers: { 'X-Device-Key': expectedKey },
    });
    assert.equal(unknownClipRes.status, 404);

    // 4) 404: valid key, valid clip ID, but audio not uploaded yet
    const notUploadedRes = await fetch(`${srv.baseUrl}/api/device/audio/ready`, {
      headers: { 'X-Device-Key': expectedKey },
    });
    assert.equal(notUploadedRes.status, 404);

    // 5) Upload a real 16 kHz mono 16-bit WAV and verify 200 raw headerless PCM response
    const rawPcm = makeTestPcm(3200);
    const wav = encodePcmToWav(rawPcm, 16000);
    const saved = await saveCustomClipAudio('ready', wav.toString('base64'), 'audio/wav');
    assert.equal(saved.ok, true, saved.ok ? '' : saved.message);

    const okRes = await fetch(`${srv.baseUrl}/api/device/audio/ready`, {
      headers: { 'X-Device-Key': expectedKey },
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('content-type'), 'application/octet-stream');
    assert.equal(okRes.headers.get('content-length'), String(rawPcm.length));
    assert.equal(okRes.headers.get('x-sample-rate'), '16000');
    assert.equal(okRes.headers.get('x-channels'), '1');
    assert.equal(okRes.headers.get('x-bit-depth'), '16');
    assert.equal(okRes.headers.get('x-sample-format'), 's16le');

    const body = Buffer.from(await okRes.arrayBuffer());
    assert.equal(body.length, rawPcm.length);
    assert.notEqual(body.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.deepEqual(body, rawPcm);

    // 6) Delete clip and confirm 404 again
    await deleteCustomClipAudio('ready');
    const deletedRes = await fetch(`${srv.baseUrl}/api/device/audio/ready`, {
      headers: { 'X-Device-Key': expectedKey },
    });
    assert.equal(deletedRes.status, 404);

    // 7) 401 when server DEVICE_AUDIO_KEY is unset (fail closed)
    const emptyKeySrv = await startTempServer('');
    try {
      const failClosedRes = await fetch(`${emptyKeySrv.baseUrl}/api/device/audio/ready`, {
        headers: { 'X-Device-Key': 'anything' },
      });
      assert.equal(failClosedRes.status, 401);
    } finally {
      await emptyKeySrv.close();
    }
  } finally {
    await srv.close();
    if (prevVoiceDir === undefined) delete process.env.VOICE_DATA_DIR;
    else process.env.VOICE_DATA_DIR = prevVoiceDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
