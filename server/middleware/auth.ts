import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { env, isSupabaseConfigured } from '../config/env';
import { getStore } from '../services/db';
import { SupabaseStore } from '../services/supabaseStore';
import type { ProfileRecord } from '../services/types';

export const ADMIN_COOKIE_NAME = 'yp_admin_session';

interface SignedPayload {
  sub: string;
  role: 'admin' | 'student';
  email: string;
  exp: number;
}

function signToken(payload: SignedPayload): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', env.adminSessionSecret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token: string): SignedPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto.createHmac('sha256', env.adminSessionSecret).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SignedPayload;
    if (!decoded.exp || Date.now() > decoded.exp) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function createAdminSessionToken(email: string): string {
  return signToken({
    sub: 'admin',
    role: 'admin',
    email,
    exp: Date.now() + 8 * 3600_000,
  });
}

export function createStudentSessionToken(userId: string, email: string): string {
  return signToken({
    sub: userId,
    role: 'student',
    email,
    exp: Date.now() + 24 * 3600_000,
  });
}

export function setAdminCookie(req: Request, res: Response, token: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https' || env.cookieSecure;
  if (isHttps) {
    res.cookie(ADMIN_COOKIE_NAME, token, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      maxAge: 8 * 3600_000,
      path: '/',
    });
  } else {
    res.cookie(ADMIN_COOKIE_NAME, token, {
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      maxAge: 8 * 3600_000,
      path: '/',
    });
  }
}

export function clearAdminCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https' || env.cookieSecure;
  res.clearCookie(ADMIN_COOKIE_NAME, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    partitioned: isHttps ? true : undefined,
    path: '/',
  });
}

export interface AuthedRequest extends Request {
  student?: ProfileRecord;
  adminEmail?: string;
}

export function readAdminFromRequest(req: Request): string | null {
  const cookieToken = req.cookies?.[ADMIN_COOKIE_NAME];
  if (!cookieToken || typeof cookieToken !== 'string') return null;
  const payload = verifyToken(cookieToken);
  if (!payload || payload.role !== 'admin') return null;
  return payload.email;
}

function verifyCsrfOrigin(req: Request): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  const requestedWith = req.headers['x-requested-with'];
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;

  if (origin) {
    try {
      const parsed = new URL(origin);
      if (host && parsed.host === host) return true;
      if (env.appOrigin && parsed.origin === env.appOrigin) return true;
    } catch {
      return false;
    }
    return false;
  }
  return requestedWith === 'yesilpuan-app';
}

export function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  const adminEmail = readAdminFromRequest(req);
  if (!adminEmail) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Yönetici oturumu bulunamadı veya süresi doldu.' });
    return;
  }
  if (!verifyCsrfOrigin(req)) {
    res.status(403).json({ error: 'CSRF_FORBIDDEN', message: 'Geçersiz istek kaynağı (CSRF koruması).' });
    return;
  }
  req.adminEmail = adminEmail;
  next();
}

export async function requireStudent(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Öğrenci oturumu gerekli.' });
    return;
  }

  try {
    const store = getStore();
    let profile: ProfileRecord | null = null;
    if (isSupabaseConfigured() && store instanceof SupabaseStore) {
      profile = await store.verifyAccessToken(token);
    } else {
      const payload = verifyToken(token);
      if (payload && payload.role === 'student') {
        const p = await store.getProfileById(payload.sub);
        if (p && p.is_active && p.role === 'student') profile = p;
      }
    }

    if (!profile) {
      res.status(401).json({ error: 'UNAUTHORIZED', message: 'Geçersiz veya süresi dolmuş oturum.' });
      return;
    }

    req.student = profile;
    next();
  } catch {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Oturum doğrulanamadı.' });
  }
}

// Simple in-memory rate limiter for auth endpoints
const loginBuckets = new Map<string, { count: number; resetAt: number }>();

export function authRateLimit(req: Request, res: Response, next: NextFunction): void {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const key = `${req.path}:${ip}`;
  const now = Date.now();
  const bucket = loginBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    loginBuckets.set(key, { count: 1, resetAt: now + 15 * 60_000 });
    next();
    return;
  }
  if (bucket.count >= 15) {
    res.status(429).json({
      error: 'RATE_LIMITED',
      message: 'Çok fazla başarısız giriş denemesi. Lütfen birkaç dakika sonra tekrar deneyin.',
    });
    return;
  }
  bucket.count += 1;
  next();
}
