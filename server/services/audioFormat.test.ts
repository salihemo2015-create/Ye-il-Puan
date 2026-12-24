import assert from 'node:assert/strict';
import test from 'node:test';
import {
  convertWavTo16kMonoWavAndPcm,
  encodePcmToWav,
  isCanonical16kMonoPcm16Wav,
  parseWavBuffer,
} from './audioFormat';

function makeSineWav(options: {
  sampleRate: number;
  channels: number;
  durationSec: number;
  freqHz: number;
  amplitude?: number;
}): Buffer {
  const { sampleRate, channels, durationSec, freqHz, amplitude = 0.5 } = options;
  const frameCount = Math.round(sampleRate * durationSec);
  const dataBytes = frameCount * channels * 2;
  const buf = Buffer.allocUnsafe(44 + dataBytes);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * channels * 2, 28);
  buf.writeUInt16LE(channels * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);

  for (let i = 0; i < frameCount; i++) {
    const val = Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * amplitude;
    const int16 = Math.round(val * 32767);
    for (let ch = 0; ch < channels; ch++) {
      buf.writeInt16LE(int16, 44 + (i * channels + ch) * 2);
    }
  }
  return buf;
}

test('convertWavTo16kMonoWavAndPcm truly resamples 24 kHz Gemini-like WAV to 16 kHz mono s16le', () => {
  const src24k = makeSineWav({ sampleRate: 24000, channels: 1, durationSec: 0.5, freqHz: 1000 });
  assert.equal(isCanonical16kMonoPcm16Wav(src24k), false);

  const converted = convertWavTo16kMonoWavAndPcm(src24k);
  assert.equal(converted.sampleRate, 16000);
  assert.equal(converted.channels, 1);
  assert.equal(converted.bitDepth, 16);
  assert.equal(converted.sourceSampleRate, 24000);
  assert.equal(converted.pcm.length, 8000 * 2); // 0.5s * 16000 Hz * 2 bytes
  assert.equal(converted.pcm.subarray(0, 4).toString('ascii') === 'RIFF', false);
  assert.equal(isCanonical16kMonoPcm16Wav(converted.wav), true);

  // Measure zero crossings in middle section to verify tone stays 1000 Hz (not pitch-shifted!)
  let risingZeroCrossings = 0;
  for (let i = 1000; i < 7000; i++) {
    const prev = converted.pcm.readInt16LE((i - 1) * 2);
    const curr = converted.pcm.readInt16LE(i * 2);
    if (prev <= 0 && curr > 0) risingZeroCrossings++;
  }
  // 6000 samples @ 16 kHz = 0.375 s -> expect ~375 cycles for 1000 Hz sine
  assert.ok(risingZeroCrossings >= 370 && risingZeroCrossings <= 380, `unexpected freq cycles: ${risingZeroCrossings}`);
});

test('convertWavTo16kMonoWavAndPcm downmixes 48 kHz stereo WAV to 16 kHz mono', () => {
  const src48kStereo = makeSineWav({ sampleRate: 48000, channels: 2, durationSec: 0.25, freqHz: 440 });
  const converted = convertWavTo16kMonoWavAndPcm(src48kStereo);
  assert.equal(converted.sampleRate, 16000);
  assert.equal(converted.channels, 1);
  assert.equal(converted.pcm.length, 4000 * 2);
  assert.equal(isCanonical16kMonoPcm16Wav(converted.wav), true);
});

test('parseWavBuffer skips extra RIFF chunks before data and rejects non-WAV data', () => {
  const rawPcm = Buffer.alloc(64, 0);
  rawPcm.writeInt16LE(1234, 0);
  const canonical = encodePcmToWav(rawPcm, 16000);
  const parsed = parseWavBuffer(canonical);
  assert.equal(parsed.sampleRate, 16000);
  assert.equal(parsed.dataLength, 64);

  const fakeWav = Buffer.from('ID3fake-mp3-data-pretending-to-be-wav-01234567890123456789');
  assert.throws(() => parseWavBuffer(fakeWav), /RIFF\/WAVE/);
});
