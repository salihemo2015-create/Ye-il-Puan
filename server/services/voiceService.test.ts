import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { encodePcmToWav } from './audioFormat';
import {
  VOICE_CLIP_DEFINITIONS,
  computeGeminiCacheKey,
  deleteCustomClipAudio,
  getBundledClipPath,
  isMissingSupabaseVoiceSchemaError,
  isValidVoiceClipId,
  normalizeCustomAudioMime,
  resolveDeviceClipPcm,
  saveCustomClipAudio,
} from './voiceService';

test('VOICE_CLIP_DEFINITIONS matches all 10 Arduino audio_prompts.h entries in order', () => {
  assert.equal(VOICE_CLIP_DEFINITIONS.length, 10);
  const expectedEnums = [
    'PROMPT_READY',
    'PROMPT_CARD',
    'PROMPT_PET',
    'PROMPT_GLASS',
    'PROMPT_METAL',
    'PROMPT_REJECT',
    'PROMPT_FULL',
    'PROMPT_WIFI',
    'PROMPT_CARD_INVALID',
    'PROMPT_CAMERA_ERROR',
  ];
  assert.deepEqual(
    VOICE_CLIP_DEFINITIONS.map((c) => c.enumName),
    expectedEnums
  );
  VOICE_CLIP_DEFINITIONS.forEach((clip, idx) => {
    assert.equal(clip.order, idx);
    assert.equal(isValidVoiceClipId(clip.id), true);
    assert.ok(getBundledClipPath(clip.id), `Missing bundled MP3 for ${clip.id}`);
  });
  assert.equal(isValidVoiceClipId('unknown_clip'), false);
});

test('saveCustomClipAudio stores 16kHz mono WAV and resolveDeviceClipPcm returns headerless PCM without ffmpeg', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yesil-voice-svc-test-'));
  const prevDir = process.env.VOICE_DATA_DIR;
  process.env.VOICE_DATA_DIR = tmpDir;

  try {
    const rawPcm = Buffer.alloc(1600 * 2);
    for (let i = 0; i < 1600; i++) {
      rawPcm.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 800 * i) / 16000) * 10000), i * 2);
    }
    const wav = encodePcmToWav(rawPcm, 16000);

    // Reject raw MP3 (browser must convert to WAV via Web Audio API first)
    const rejectedMp3 = await saveCustomClipAudio('pet', wav.toString('base64'), 'audio/mpeg');
    assert.equal(rejectedMp3.ok, false);

    // Accept genuine WAV and serve exact headerless PCM
    const saved = await saveCustomClipAudio('pet', wav.toString('base64'), 'audio/wav');
    assert.equal(saved.ok, true, saved.ok ? '' : saved.message);

    const devPcm = await resolveDeviceClipPcm('pet');
    assert.equal(devPcm.ok, true, devPcm.ok ? '' : devPcm.message);
    if (devPcm.ok) {
      assert.equal(devPcm.sampleRate, 16000);
      assert.equal(devPcm.channels, 1);
      assert.equal(devPcm.bitDepth, 16);
      assert.equal(devPcm.source, 'custom');
      assert.deepEqual(devPcm.buffer, rawPcm);
    }

    // Delete removes clip so device endpoint returns 404
    await deleteCustomClipAudio('pet');
    const afterDelete = await resolveDeviceClipPcm('pet');
    assert.equal(afterDelete.ok, false);
    if (!afterDelete.ok) assert.equal(afterDelete.statusCode, 404);
  } finally {
    if (prevDir === undefined) delete process.env.VOICE_DATA_DIR;
    else process.env.VOICE_DATA_DIR = prevDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('computeGeminiCacheKey changes when text, voice, or style changes', () => {
  const base = computeGeminiCacheKey('Yeşil Puan hazır.', 'Kore', 'Net ton');
  const same = computeGeminiCacheKey('  Yeşil Puan hazır.  ', 'Kore', 'Net ton');
  const diffText = computeGeminiCacheKey('Hoş geldiniz.', 'Kore', 'Net ton');
  const diffVoice = computeGeminiCacheKey('Yeşil Puan hazır.', 'Puck', 'Net ton');
  const diffStyle = computeGeminiCacheKey('Yeşil Puan hazır.', 'Kore', 'Neşeli ton');

  assert.equal(base, same);
  assert.notEqual(base, diffText);
  assert.notEqual(base, diffVoice);
  assert.notEqual(base, diffStyle);
});

test('normalizeCustomAudioMime accepts only WAV and rejects non-WAV uploads', () => {
  assert.deepEqual(normalizeCustomAudioMime('audio/wav'), {
    mimeType: 'audio/wav',
    ext: 'wav',
  });
  assert.deepEqual(normalizeCustomAudioMime('audio/x-wav'), {
    mimeType: 'audio/wav',
    ext: 'wav',
  });
  assert.equal(normalizeCustomAudioMime('audio/mpeg'), null);
  assert.equal(normalizeCustomAudioMime('audio/webm;codecs=opus'), null);
  assert.equal(normalizeCustomAudioMime('text/plain'), null);
});

test('isMissingSupabaseVoiceSchemaError detects missing tables/buckets without masking real errors', () => {
  assert.equal(
    isMissingSupabaseVoiceSchemaError({
      code: 'PGRST205',
      message: "Could not find the table 'public.voice_studio_settings' in the schema cache",
    }),
    true
  );
  assert.equal(
    isMissingSupabaseVoiceSchemaError({
      code: '42P01',
      message: 'relation "public.voice_clip_assets" does not exist',
    }),
    true
  );
  assert.equal(
    isMissingSupabaseVoiceSchemaError({ message: 'Bucket not found' }),
    true
  );
  assert.equal(
    isMissingSupabaseVoiceSchemaError({ code: '42501', message: 'permission denied for table voice_clip_assets' }),
    false
  );
  assert.equal(
    isMissingSupabaseVoiceSchemaError({ message: 'Invalid API key' }),
    false
  );
  assert.equal(isMissingSupabaseVoiceSchemaError(null), false);
});

