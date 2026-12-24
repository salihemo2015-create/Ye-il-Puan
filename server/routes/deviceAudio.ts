import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { env } from '../config/env';
import {
  PCM_BIT_DEPTH,
  PCM_CHANNELS,
  PCM_SAMPLE_RATE,
  isValidVoiceClipId,
  resolveDeviceClipPcm,
} from '../services/voiceService';

export function isValidDeviceKey(providedKey: string | undefined, expectedKey: string): boolean {
  const expected = expectedKey.trim();
  const provided = (providedKey || '').trim();
  if (!expected || !provided) return false;

  const expectedHash = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const providedHash = crypto.createHash('sha256').update(provided, 'utf8').digest();
  return crypto.timingSafeEqual(expectedHash, providedHash);
}

export function createDeviceAudioRouter(options?: {
  getExpectedKey?: () => string;
}) {
  const router = Router();
  const getExpectedKey = options?.getExpectedKey ?? (() => env.deviceAudioKey);

  router.get('/audio/:clip', async (req: Request, res: Response) => {
    const providedHeader = req.get('X-Device-Key');
    const expectedKey = getExpectedKey();

    if (!isValidDeviceKey(providedHeader, expectedKey)) {
      res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Geçersiz veya eksik X-Device-Key başlığı.',
      });
      return;
    }

    const rawClip = String(req.params.clip || '').trim().toLowerCase();
    if (!isValidVoiceClipId(rawClip)) {
      res.status(404).json({
        error: 'CLIP_NOT_FOUND',
        message: 'Geçersiz veya bulunamayan anons kimliği.',
      });
      return;
    }

    const result = await resolveDeviceClipPcm(rawClip);
    if (!result.ok) {
      res.status(result.statusCode).json({
        error: result.errorCode,
        message: result.message,
      });
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(result.buffer.length));
    res.setHeader('X-Sample-Rate', String(PCM_SAMPLE_RATE));
    res.setHeader('X-Channels', String(PCM_CHANNELS));
    res.setHeader('X-Bit-Depth', String(PCM_BIT_DEPTH));
    res.setHeader('X-Sample-Format', 's16le');
    res.setHeader('X-Audio-Clip', rawClip);
    res.setHeader('X-Audio-Source', result.source);
    res.setHeader('X-Duration-Ms', String(result.durationMs));
    res.setHeader('Cache-Control', 'no-store');
    res.end(result.buffer);
  });

  return router;
}

export const deviceAudioRouter = createDeviceAudioRouter();
