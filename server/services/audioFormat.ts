export const TARGET_SAMPLE_RATE = 16000;
export const TARGET_CHANNELS = 1;
export const TARGET_BIT_DEPTH = 16;

export interface ParsedWav {
  audioFormat: number; // 1 = PCM int, 3 = IEEE float
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  dataOffset: number;
  dataLength: number;
  rawData: Buffer;
}

export interface ConvertedPcmResult {
  pcm: Buffer;
  wav: Buffer;
  sampleRate: number;
  channels: number;
  bitDepth: number;
  sampleCount: number;
  durationMs: number;
  sourceSampleRate: number;
  sourceChannels: number;
  sourceBitDepth: number;
}

/**
 * Strictly parses a RIFF/WAVE buffer without trusting filename extensions.
 * Rejects non-WAV containers, truncated headers, and unsupported codecs.
 */
export function parseWavBuffer(buffer: Buffer): ParsedWav {
  if (!Buffer.isBuffer(buffer) || buffer.length < 44) {
    throw new Error('Geçersiz WAV dosyası: boyut çok küçük (en az 44 bayt olmalı).');
  }
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Geçersiz WAV dosyası: RIFF/WAVE başlığı bulunamadı.');
  }

  let offset = 12;
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let fmtFound = false;
  let dataOffset = -1;
  let dataLength = 0;

  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString('ascii', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const payloadStart = offset + 8;

    if (chunkId === 'fmt ') {
      if (chunkSize < 16 || payloadStart + 16 > buffer.length) {
        throw new Error('Geçersiz WAV dosyası: bozuk fmt bloğu.');
      }
      audioFormat = buffer.readUInt16LE(payloadStart);
      channels = buffer.readUInt16LE(payloadStart + 2);
      sampleRate = buffer.readUInt32LE(payloadStart + 4);
      bitsPerSample = buffer.readUInt16LE(payloadStart + 14);
      fmtFound = true;
    } else if (chunkId === 'data') {
      dataOffset = payloadStart;
      dataLength = Math.min(chunkSize, buffer.length - payloadStart);
      break;
    }

    // RIFF chunks are word-aligned (padded to even byte count).
    const paddedSize = chunkSize + (chunkSize & 1);
    const nextOffset = payloadStart + paddedSize;
    if (nextOffset <= offset) {
      throw new Error('Geçersiz WAV dosyası: geçersiz blok boyutu.');
    }
    offset = nextOffset;
  }

  if (!fmtFound) {
    throw new Error('Geçersiz WAV dosyası: fmt bloğu bulunamadı.');
  }
  if (dataOffset < 0 || dataLength <= 0) {
    throw new Error('Geçersiz WAV dosyası: boş veya eksik data bloğu.');
  }
  if (channels < 1 || channels > 8) {
    throw new Error(`Desteklenmeyen kanal sayısı: ${channels}.`);
  }
  if (sampleRate < 4000 || sampleRate > 192000) {
    throw new Error(`Desteklenmeyen örnekleme hızı: ${sampleRate} Hz.`);
  }
  const supportedPcm = audioFormat === 1 && (bitsPerSample === 8 || bitsPerSample === 16 || bitsPerSample === 24 || bitsPerSample === 32);
  const supportedFloat = audioFormat === 3 && bitsPerSample === 32;
  if (!supportedPcm && !supportedFloat) {
    throw new Error(`Desteklenmeyen WAV biçimi (codec=${audioFormat}, bit=${bitsPerSample}).`);
  }

  return {
    audioFormat,
    channels,
    sampleRate,
    bitsPerSample,
    dataOffset,
    dataLength,
    rawData: buffer.subarray(dataOffset, dataOffset + dataLength),
  };
}

export function isCanonical16kMonoPcm16Wav(buffer: Buffer): boolean {
  try {
    const parsed = parseWavBuffer(buffer);
    return (
      parsed.audioFormat === 1 &&
      parsed.channels === TARGET_CHANNELS &&
      parsed.sampleRate === TARGET_SAMPLE_RATE &&
      parsed.bitsPerSample === TARGET_BIT_DEPTH &&
      parsed.dataLength >= 2 &&
      parsed.dataLength % 2 === 0
    );
  } catch {
    return false;
  }
}

function decodeToMonoFloat32(parsed: ParsedWav): Float32Array {
  const bytesPerSample = parsed.bitsPerSample / 8;
  const frameSize = bytesPerSample * parsed.channels;
  const frameCount = Math.floor(parsed.dataLength / frameSize);
  if (frameCount <= 0) {
    throw new Error('WAV dosyası hiç ses örneği içermiyor.');
  }

  const mono = new Float32Array(frameCount);
  const raw = parsed.rawData;

  for (let i = 0; i < frameCount; i++) {
    const frameBase = i * frameSize;
    let sum = 0;
    for (let ch = 0; ch < parsed.channels; ch++) {
      const pos = frameBase + ch * bytesPerSample;
      let val = 0;
      if (parsed.audioFormat === 3 && parsed.bitsPerSample === 32) {
        val = raw.readFloatLE(pos);
        if (!Number.isFinite(val)) val = 0;
      } else if (parsed.bitsPerSample === 8) {
        // 8-bit PCM WAV is unsigned [0..255]
        val = (raw.readUInt8(pos) - 128) / 128;
      } else if (parsed.bitsPerSample === 16) {
        val = raw.readInt16LE(pos) / 32768;
      } else if (parsed.bitsPerSample === 24) {
        let int24 = raw.readUInt8(pos) | (raw.readUInt8(pos + 1) << 8) | (raw.readUInt8(pos + 2) << 16);
        if (int24 & 0x800000) int24 |= ~0xffffff;
        val = int24 / 8388608;
      } else if (parsed.bitsPerSample === 32) {
        val = raw.readInt32LE(pos) / 2147483648;
      }
      sum += val;
    }
    mono[i] = sum / parsed.channels;
  }

  return mono;
}

/**
 * Windowed-sinc low-pass filter (Blackman-windowed) applied before downsampling
 * so frequencies above Nyquist (8 kHz for 16 kHz output) never alias into harsh hiss.
 */
function lowPassFilter(samples: Float32Array, sampleRate: number, cutoffHz: number): Float32Array {
  const numTaps = 31;
  const half = (numTaps - 1) / 2;
  const fc = cutoffHz / sampleRate;
  const kernel = new Float32Array(numTaps);
  let sum = 0;

  for (let i = 0; i < numTaps; i++) {
    const n = i - half;
    const sinc = n === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * n) / (Math.PI * n);
    const window =
      0.42 -
      0.5 * Math.cos((2 * Math.PI * i) / (numTaps - 1)) +
      0.08 * Math.cos((4 * Math.PI * i) / (numTaps - 1));
    kernel[i] = sinc * window;
    sum += kernel[i];
  }

  for (let i = 0; i < numTaps; i++) {
    kernel[i] /= sum;
  }

  const out = new Float32Array(samples.length);
  const len = samples.length;
  for (let i = 0; i < len; i++) {
    let acc = 0;
    for (let k = 0; k < numTaps; k++) {
      const idx = i + k - half;
      if (idx >= 0 && idx < len) {
        acc += samples[idx] * kernel[k];
      }
    }
    out[i] = acc;
  }
  return out;
}

function resampleLinear(samples: Float32Array, srcRate: number, dstRate: number): Float32Array {
  if (srcRate === dstRate) return samples;
  const prepared = srcRate > dstRate ? lowPassFilter(samples, srcRate, dstRate * 0.45) : samples;
  const outLength = Math.max(1, Math.round((prepared.length * dstRate) / srcRate));
  const out = new Float32Array(outLength);
  const ratio = srcRate / dstRate;

  for (let i = 0; i < outLength; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = prepared[Math.min(idx, prepared.length - 1)];
    const s1 = prepared[Math.min(idx + 1, prepared.length - 1)];
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

function float32ToS16LeBuffer(samples: Float32Array): Buffer {
  const out = Buffer.allocUnsafe(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const intSample = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    out.writeInt16LE(intSample, i * 2);
  }
  return out;
}

/**
 * Wraps headerless 16-bit mono little-endian PCM in a canonical 44-byte RIFF/WAVE header.
 */
export function encodePcmToWav(pcmBuffer: Buffer, sampleRate = TARGET_SAMPLE_RATE): Buffer {
  if (pcmBuffer.length % 2 !== 0) {
    throw new Error('PCM verisi 16-bit (çift bayt) hizalı olmalıdır.');
  }
  const channels = TARGET_CHANNELS;
  const bitsPerSample = TARGET_BIT_DEPTH;
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.allocUnsafe(44);

  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM subchunk size
  header.writeUInt16LE(1, 20); // PCM linear quantization
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcmBuffer.length, 40);

  return Buffer.concat([header, pcmBuffer]);
}

/**
 * Truly converts any supported PCM/float WAV buffer into canonical
 * 16000 Hz, mono, signed 16-bit little-endian WAV + headerless raw PCM.
 * Requires zero external binaries (no ffmpeg).
 */
export function convertWavTo16kMonoWavAndPcm(wavBuffer: Buffer): ConvertedPcmResult {
  const parsed = parseWavBuffer(wavBuffer);

  // Fast path: already canonical 16 kHz mono 16-bit signed LE PCM
  if (
    parsed.audioFormat === 1 &&
    parsed.channels === TARGET_CHANNELS &&
    parsed.sampleRate === TARGET_SAMPLE_RATE &&
    parsed.bitsPerSample === TARGET_BIT_DEPTH &&
    parsed.dataLength >= 2 &&
    parsed.dataLength % 2 === 0
  ) {
    const pcm = Buffer.from(parsed.rawData);
    const wav = encodePcmToWav(pcm, TARGET_SAMPLE_RATE);
    const sampleCount = pcm.length / 2;
    return {
      pcm,
      wav,
      sampleRate: TARGET_SAMPLE_RATE,
      channels: TARGET_CHANNELS,
      bitDepth: TARGET_BIT_DEPTH,
      sampleCount,
      durationMs: Math.round((sampleCount / TARGET_SAMPLE_RATE) * 1000),
      sourceSampleRate: parsed.sampleRate,
      sourceChannels: parsed.channels,
      sourceBitDepth: parsed.bitsPerSample,
    };
  }

  const monoFloat = decodeToMonoFloat32(parsed);
  const resampled = resampleLinear(monoFloat, parsed.sampleRate, TARGET_SAMPLE_RATE);
  const pcm = float32ToS16LeBuffer(resampled);
  const wav = encodePcmToWav(pcm, TARGET_SAMPLE_RATE);
  const sampleCount = resampled.length;

  return {
    pcm,
    wav,
    sampleRate: TARGET_SAMPLE_RATE,
    channels: TARGET_CHANNELS,
    bitDepth: TARGET_BIT_DEPTH,
    sampleCount,
    durationMs: Math.round((sampleCount / TARGET_SAMPLE_RATE) * 1000),
    sourceSampleRate: parsed.sampleRate,
    sourceChannels: parsed.channels,
    sourceBitDepth: parsed.bitsPerSample,
  };
}
