import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import { env, getSupabaseConfigStatus } from './server/config/env';
import { adminRouter } from './server/routes/admin';
import { authRouter } from './server/routes/auth';
import { deviceAudioRouter } from './server/routes/deviceAudio';
import { studentRouter } from './server/routes/student';
import { getProductionConfigError, getStorageMode, getStore } from './server/services/db';

function readCliArg(flag: string): string | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === flag && args[i + 1]) {
      return args[i + 1];
    }
    if (arg.startsWith(`${flag}=`)) {
      return arg.slice(flag.length + 1);
    }
  }
  return undefined;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  const cliPortRaw = readCliArg('--port');
  const parsedCliPort = cliPortRaw ? Number(cliPortRaw) : NaN;
  const listenPort = Number.isFinite(parsedCliPort) && parsedCliPort > 0 ? parsedCliPort : env.port;
  const listenHost = readCliArg('--host') || '0.0.0.0';

  const prodError = getProductionConfigError();
  if (prodError) {
    console.error(`[YesilPuanV2] CRITICAL CONFIGURATION ERROR: ${prodError}`);
  } else {
    // Initialize store on boot so SQLite schema/seed runs once early in dev/preview
    getStore();
  }

  app.use(express.json({ limit: '8mb' }));
  app.use(cookieParser());

  // Health endpoint (no secrets or PII)
  app.get('/api/health', (_req, res) => {
    const storageMode = getStorageMode();
    const configError = getProductionConfigError();
    const sbStatus = getSupabaseConfigStatus();

    if (configError) {
      res.status(503).json({
        ok: false,
        service: 'yesil-puan-v2',
        storageMode,
        criticalConfigError: true,
        message: configError,
        supabaseChecks: {
          urlConfigured: sbStatus.urlConfigured,
          anonKeyConfigured: sbStatus.anonKeyConfigured,
          serviceRoleKeyConfigured: sbStatus.serviceRoleKeyConfigured,
        },
        geminiConfigured: Boolean(env.geminiApiKey),
        timestamp: new Date().toISOString(),
      });
      return;
    }

    res.json({
      ok: true,
      service: 'yesil-puan-v2',
      storageMode,
      geminiConfigured: Boolean(env.geminiApiKey),
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/device', deviceAudioRouter);
  app.use('/api', authRouter);
  app.use('/api/student', studentRouter);
  app.use('/api/admin', adminRouter);

  // API 404 fallback
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND', message: 'API uç noktası bulunamadı.' });
  });

  if (!env.isProd) {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const viteReady = import('vite').then((vite) =>
      vite.createServer({
        server: {
          middlewareMode: true,
          allowedHosts: true,
          hmr: disableHmr ? false : undefined,
        },
        appType: 'spa',
      })
    );

    viteReady.catch((err) => {
      console.error('[YesilPuanV2] Vite dev middleware initialization failed:', err);
      process.exit(1);
    });

    app.use((req, res, next) => {
      viteReady
        .then((viteServer) => viteServer.middlewares(req, res, next))
        .catch(next);
    });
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

  const httpServer = app.listen(listenPort, listenHost, () => {
    console.log(`[YesilPuanV2] Server running on http://${listenHost}:${listenPort} (${env.nodeEnv})`);
  });

  httpServer.on('error', (err) => {
    console.error('[YesilPuanV2] HTTP server error:', err);
    process.exit(1);
  });
}

startServer().catch((err) => {
  console.error('[YesilPuanV2] Fatal startup error:', err);
  process.exit(1);
});
