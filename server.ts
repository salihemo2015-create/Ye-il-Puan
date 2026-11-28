import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import { env } from './server/config/env';
import { adminRouter } from './server/routes/admin';
import { authRouter } from './server/routes/auth';
import { studentRouter } from './server/routes/student';
import { getStorageMode, getStore } from './server/services/db';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Initialize store on boot so SQLite schema/seed runs once early
  getStore();

  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());

  // Health endpoint (no secrets or PII)
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'yesil-puan-v2',
      storageMode: getStorageMode(),
      geminiConfigured: Boolean(env.geminiApiKey),
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api', authRouter);
  app.use('/api/student', studentRouter);
  app.use('/api/admin', adminRouter);

  // API 404 fallback
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND', message: 'API uç noktası bulunamadı.' });
  });

  if (!env.isProd) {
    const vite = await import('vite');
    const viteServer = await vite.createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(viteServer.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(500).send('Build çıktısı (dist/index.html) bulunamadı.');
      }
    });
  }

  app.listen(env.port, '0.0.0.0', () => {
    console.log(`[YesilPuanV2] Server running on http://0.0.0.0:${env.port} (${env.nodeEnv})`);
  });
}

startServer().catch((err) => {
  console.error('[YesilPuanV2] Fatal startup error:', err);
  process.exit(1);
});
