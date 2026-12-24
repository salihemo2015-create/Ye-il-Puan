import type { VoiceClipView } from './voiceClient';

const IMA_STEP_TABLE = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31,
  34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143,
  157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544,
  598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878,
  2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894,
  6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818,
  18500, 20350, 22385, 24623, 27086, 29794, 32767,
];

const IMA_INDEX_TABLE = [-1, -1, -1, -1, 2, 4, 6, 8];

export interface EncodedImaClip {
  data: Uint8Array;
  packedBytes: number;
  sampleCount: number;
  initialPredictor: number;
  initialIndex: number;
}

export async function decodeAudioBlobTo16kHzPcm(blob: Blob): Promise<Int16Array> {
  const arrayBuffer = await blob.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const targetRate = 16000;
    const frameCount = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offline = new OfflineAudioContext(1, frameCount, targetRate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    const channelData = rendered.getChannelData(0);

    const pcm = new Int16Array(channelData.length);
    for (let i = 0; i < channelData.length; i++) {
      const s = Math.max(-1, Math.min(1, channelData[i]));
      pcm[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
    }
    return pcm;
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

export function encodeInt16PcmToWavBlob(pcm: Int16Array, sampleRate = 16000): Blob {
  const dataBytes = pcm.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM subchunk size
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byteRate = rate * channels * bytesPerSample
  view.setUint16(32, 2, true); // blockAlign
  view.setUint16(34, 16, true); // 16-bit
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  for (let i = 0; i < pcm.length; i++) {
    view.setInt16(44 + i * 2, pcm[i], true);
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export async function convertAudioBlobTo16kMonoWavBlob(
  blob: Blob
): Promise<{ blob: Blob; sampleCount: number; durationMs: number }> {
  const pcm = await decodeAudioBlobTo16kHzPcm(blob);
  const wavBlob = encodeInt16PcmToWavBlob(pcm, 16000);
  return {
    blob: wavBlob,
    sampleCount: pcm.length,
    durationMs: Math.round((pcm.length / 16000) * 1000),
  };
}

export function encodePcmToImaAdpcm(pcm: Int16Array): EncodedImaClip {
  if (pcm.length === 0) {
    return {
      data: new Uint8Array([0]),
      packedBytes: 1,
      sampleCount: 1,
      initialPredictor: 0,
      initialIndex: 0,
    };
  }

  let predictor = pcm[0];
  let stepIndex = 0;
  const initialPredictor = predictor;
  const nibbleCount = Math.max(0, pcm.length - 1);
  const packedBytes = Math.ceil(nibbleCount / 2);
  const data = new Uint8Array(Math.max(1, packedBytes));

  for (let i = 1; i < pcm.length; i++) {
    const sample = pcm[i];
    const step = IMA_STEP_TABLE[stepIndex];
    let diff = sample - predictor;
    let code = 0;
    if (diff < 0) {
      code = 8;
      diff = -diff;
    }
    let delta = step >> 3;
    if (diff >= step) {
      code |= 4;
      diff -= step;
      delta += step;
    }
    if (diff >= (step >> 1)) {
      code |= 2;
      diff -= step >> 1;
      delta += step >> 1;
    }
    if (diff >= (step >> 2)) {
      code |= 1;
      delta += step >> 2;
    }

    predictor = code & 8 ? predictor - delta : predictor + delta;
    if (predictor > 32767) predictor = 32767;
    if (predictor < -32768) predictor = -32768;

    stepIndex += IMA_INDEX_TABLE[code & 0x07];
    if (stepIndex < 0) stepIndex = 0;
    if (stepIndex > 88) stepIndex = 88;

    const nibblePos = i - 1;
    const byteIdx = nibblePos >> 1;
    if (nibblePos & 1) {
      data[byteIdx] |= (code & 0x0f) << 4;
    } else {
      data[byteIdx] = code & 0x0f;
    }
  }

  return {
    data,
    packedBytes: data.length,
    sampleCount: pcm.length,
    initialPredictor,
    initialIndex: 0,
  };
}

function formatHexArray(bytes: Uint8Array): string {
  const lines: string[] = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const chunk = bytes.subarray(i, Math.min(i + 16, bytes.length));
    const hex = Array.from(chunk, (b) => `0x${b.toString(16).toUpperCase().padStart(2, '0')}`);
    lines.push(`  ${hex.join(', ')},`);
  }
  return lines.join('\n');
}

export function buildAudioPromptsHeader(
  clips: Array<{ clip: VoiceClipView; encoded: EncodedImaClip }>
): string {
  const sorted = [...clips].sort((a, b) => a.clip.order - b.clip.order);
  const parts: string[] = [
    '#pragma once',
    '#include <Arduino.h>',
    '',
    '// Yesil Puan V2 - Exported Turkish voice prompts, 16 kHz mono IMA-ADPCM (4-bit).',
    `// Exported at: ${new Date().toISOString()}`,
    'struct AudioPromptClip {',
    '  const uint8_t* data;',
    '  uint32_t packedBytes;',
    '  uint32_t sampleCount;',
    '  int16_t initialPredictor;',
    '  uint8_t initialIndex;',
    '};',
    '',
  ];

  for (const item of sorted) {
    parts.push(`static const uint8_t ${item.clip.arrayName}[] PROGMEM = {`);
    parts.push(formatHexArray(item.encoded.data));
    parts.push('};');
    parts.push('');
  }

  parts.push('enum AudioPromptId : uint8_t {');
  for (const item of sorted) {
    parts.push(`  ${item.clip.enumName} = ${item.clip.order},`);
  }
  parts.push('  PROMPT_COUNT');
  parts.push('};');
  parts.push('');
  parts.push('static const AudioPromptClip AUDIO_PROMPTS[PROMPT_COUNT] = {');
  for (const item of sorted) {
    parts.push(
      `  {${item.clip.arrayName}, ${item.encoded.packedBytes}u, ${item.encoded.sampleCount}u, ${item.encoded.initialPredictor}, ${item.encoded.initialIndex}},`
    );
  }
  parts.push('};');
  parts.push('');

  return parts.join('\n');
}
