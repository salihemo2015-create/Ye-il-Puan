import { GoogleGenAI, Type } from '@google/genai';
import { z } from 'zod';
import { env } from '../config/env';
import type { GeminiLabel } from './recyclingLogic';

const ClassificationSchema = z.object({
  material: z.enum(['glass', 'pet', 'metal', 'other', 'uncertain']),
  confidence: z.number().min(0).max(100),
  reason: z.string().max(240),
});

export interface GeminiClassificationResponse {
  ok: true;
  material: GeminiLabel;
  confidence: number;
  reason: string;
  model: string;
}

export interface GeminiClassificationError {
  ok: false;
  statusCode: number;
  errorCode: string;
  message: string;
}

const PROMPT_TEXT = `Sen bir akıllı okul geri dönüşüm kutusu görüntü sınıflandırıcısısın.
Görüntüyü dikkatle incele ve YALNIZCA tek bir baskın atık nesnesi net biçimde seçilebiliyorsa sınıflandır.
Kategoriler:
- "glass": Yalnızca cam şişe veya cam kavanoz.
- "pet": Yalnızca şeffaf/renkli PET içecek şişesi (geri dönüşüm kodu 1 tipi su/meşrubat şişesi). Her plastik PET sayılmaz; poşet, köpük, sert kapak veya belirsiz plastikleri "other" veya "uncertain" işaretle.
- "metal": Alüminyum veya teneke içecek/gıda kutusu.
- "other": Kağıt, karton, organik atık, elektronik, pil, tekstil veya uygun olmayan nesne.
- "uncertain": Görüntü bulanık, çok karanlık, boş hazne, el/yüz görünüyor veya birden fazla farklı nesne var.

Güven puanını (confidence) 0 ile 100 arasında tam sayı veya ondalık olarak ver. Emin değilsen güveni düşük tut veya "uncertain" seç. Yanıtı Türkçe kısa gerekçe (reason) ile JSON döndür.`;

let aiClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI | null {
  if (!env.geminiApiKey) return null;
  if (!aiClient) {
    aiClient = new GoogleGenAI({
      apiKey: env.geminiApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return aiClient;
}

function parseErrorStatus(err: unknown): { status: number; code: string; msg: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      code: 'GEMINI_RATE_LIMIT',
      msg: 'Gemini API kota/istek sınırı aşıldı (429). Kısa süre bekleyip tekrar deneyin.',
    };
  }
  if (raw.includes('503') || raw.includes('UNAVAILABLE')) {
    return {
      status: 503,
      code: 'GEMINI_UNAVAILABLE',
      msg: 'Gemini servisi geçici olarak yoğun (503). Tekrar deneyin.',
    };
  }
  if (raw.includes('403') || raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID')) {
    return {
      status: 502,
      code: 'GEMINI_AUTH_ERROR',
      msg: 'Sunucu Gemini API anahtarı geçersiz veya yetkisiz.',
    };
  }
  return {
    status: 502,
    code: 'GEMINI_UPSTREAM_ERROR',
    msg: `Gemini sınıflandırma hatası: ${raw.slice(0, 140)}`,
  };
}

export async function classifyWasteImage(
  imageBase64: string,
  mimeType: string
): Promise<GeminiClassificationResponse | GeminiClassificationError> {
  const client = getAiClient();
  if (!client) {
    return {
      ok: false,
      statusCode: 503,
      errorCode: 'GEMINI_KEY_MISSING',
      message: 'Sunucuda GEMINI_API_KEY tanımlı değil; görüntü sınıflandırma yapılamadı.',
    };
  }

  const allowedMimes = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowedMimes.includes(mimeType)) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: 'INVALID_IMAGE_MIME',
      message: 'Desteklenmeyen görüntü biçimi. Yalnızca JPEG, PNG veya WebP kabul edilir.',
    };
  }

  const model = env.geminiModel || 'gemini-4-hydrogen';

  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await client.models.generateContent({
        model,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: imageBase64,
              },
            },
            { text: PROMPT_TEXT },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              material: {
                type: Type.STRING,
                description: 'glass, pet, metal, other, veya uncertain',
              },
              confidence: {
                type: Type.NUMBER,
                description: '0 ile 100 arasında güven yüzdesi',
              },
              reason: {
                type: Type.STRING,
                description: 'Kısa Türkçe sınıflandırma gerekçesi',
              },
            },
            required: ['material', 'confidence', 'reason'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        return {
          ok: false,
          statusCode: 502,
          errorCode: 'GEMINI_EMPTY_RESPONSE',
          message: 'Gemini boş yanıt döndürdü; atık onaylanmadı.',
        };
      }

      const parsedJson = JSON.parse(rawText);
      const validated = ClassificationSchema.safeParse(parsedJson);
      if (!validated.success) {
        return {
          ok: false,
          statusCode: 502,
          errorCode: 'GEMINI_INVALID_SCHEMA',
          message: 'Gemini yanıt şeması doğrulanamadı; güvenlik gereği reddedildi.',
        };
      }

      return {
        ok: true,
        material: validated.data.material,
        confidence: Math.round(validated.data.confidence * 100) / 100,
        reason: validated.data.reason,
        model,
      };
    } catch (err) {
      lastErr = err;
      const info = parseErrorStatus(err);
      if (attempt === 0 && (info.status === 429 || info.status === 503)) {
        await new Promise((r) => setTimeout(r, 700));
        continue;
      }
      return {
        ok: false,
        statusCode: info.status,
        errorCode: info.code,
        message: info.msg,
      };
    }
  }

  const fallbackInfo = parseErrorStatus(lastErr);
  return {
    ok: false,
    statusCode: fallbackInfo.status,
    errorCode: fallbackInfo.code,
    message: fallbackInfo.msg,
  };
}
