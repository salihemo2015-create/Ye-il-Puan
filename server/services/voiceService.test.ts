import assert from 'node:assert/strict';
import test from 'node:test';
import {
  VOICE_CLIP_DEFINITIONS,
  computeGeminiCacheKey,
  getBundledClipPath,
  getOrConvertClipPcm,
  isValidVoiceClipId,
  normalizeCustomAudioMime,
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
  });
  assert.equal(isValidVoiceClipId('unknown_clip'), false);
});

test('all 10 bundled MP3 prompt files exist and convert to 16kHz mono s16le PCM', async () => {
  for (const def of VOICE_CLIP_DEFINITIONS) {
    const filePath = getBundledClipPath(def.id);
    assert.ok(filePath, `Missing bundled MP3 for ${def.id}: ${def.bundledFileName}`);
    const pcmRes = await getOrConvertClipPcm(def.id, 'bundled');
    assert.equal(pcmRes.ok, true, pcmRes.ok ? '' : pcmRes.message);
    if (pcmRes.ok) {
      assert.equal(pcmRes.sampleRate, 16000);
      assert.equal(pcmRes.channels, 1);
      assert.equal(pcmRes.bitDepth, 16);
      assert.equal(pcmRes.source, 'bundled');
      assert.equal(pcmRes.buffer.length % 2, 0, `${def.id} PCM must be 16-bit aligned`);
      assert.ok(pcmRes.buffer.length > 32000, `${def.id} PCM too short (${pcmRes.buffer.length} B)`);
      assert.ok(pcmRes.durationMs >= 2000, `${def.id} duration too short`);
    }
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

test('normalizeCustomAudioMime accepts browser recordings and rejects invalid types', () => {
  assert.deepEqual(normalizeCustomAudioMime('audio/webm;codecs=opus'), {
    mimeType: 'audio/webm',
    ext: 'webm',
  });
  assert.deepEqual(normalizeCustomAudioMime('audio/x-wav'), {
    mimeType: 'audio/wav',
    ext: 'wav',
  });
  assert.equal(normalizeCustomAudioMime('video/mp4'), null);
  assert.equal(normalizeCustomAudioMime('text/plain'), null);
});
