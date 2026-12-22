import assert from 'node:assert/strict';
import test from 'node:test';
import {
  VOICE_CLIP_DEFINITIONS,
  computeGeminiCacheKey,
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
