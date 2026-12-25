import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { createAuthRouter } from './auth/routes.js';
import { createAuthMiddleware } from './auth/middleware.js';
import { createMatchesRouter } from './matches/routes.js';
import { createPredictionsRouter } from './predictions/routes.js';
import { createChatRouter } from './chat/routes.js';
import { createAskRouter } from './ai/ask.js';
import { errorHandler, notFoundHandler } from './shared/errors.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CLIENT_DIST = path.resolve(__dirname, '../../client/dist');

export function createApp({
  config,
  redisClient = null,
  llmProvider = null,
  onSimulateEnqueued = null,
  onMessageCommitted = null,
  onActivity = null,
  getMetrics = null,
  clientDistPath = DEFAULT_CLIENT_DIST,
}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Attach requestId for structured tracing (never leaks secrets)
  app.use((req, res, next) => {
    const incomingId = req.headers['x-request-id'];
    req.requestId =
      typeof incomingId === 'string' && incomingId.length <= 64
        ? incomingId
        : crypto.randomUUID();
    res.set('X-Request-Id', req.requestId);
    next();
  });

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: false,
    })
  );

  // Exact allowed Origin list; allow non-browser test clients with no Origin header (PDF p. 14)
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        if (config.ALLOWED_ORIGINS.includes(origin)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      credentials: false,
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
      methods: ['GET', 'POST', 'OPTIONS'],
    })
  );

  app.use(express.json({ limit: '64kb' }));

  const { requireAuth, optionalAuth, requireAdmin } = createAuthMiddleware(config);

  // Mandatory exact health response contract (PDF pp. 5, 20)
  app.get('/api/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  // Operational metrics endpoint (non-sensitive aggregates only, PDF p. 20)
  if (getMetrics) {
    app.get('/api/internal/metrics', async (_req, res, next) => {
      try {
        const snapshot = await getMetrics();
        res.status(200).json(snapshot);
      } catch (err) {
        next(err);
      }
    });
  }

  // Wake idle simulator/worker whenever any viewer or evaluator hits /api/matches
  if (onActivity) {
    app.use('/api/matches', (_req, _res, next) => {
      onActivity();
      next();
    });
  }

  // Module routes
  app.use('/api/auth', createAuthRouter({ config, redisClient }));
  app.use(
    '/api/matches',
    createMatchesRouter({ requireAuth, requireAdmin, onSimulateEnqueued })
  );
  app.use('/api/matches', createPredictionsRouter({ requireAuth }));
  app.use(
    '/api/matches',
    createChatRouter({
      config,
      requireAuth,
      redisClient,
      llmProvider,
      onMessageCommitted,
    })
  );
  app.use(
    '/api/matches',
    createAskRouter({ config, optionalAuth, redisClient, llmProvider })
  );

  // JSON 404 for unknown /api routes BEFORE SPA fallback (PDF p. 20)
  app.use('/api', notFoundHandler);

  // Single-origin production SPA serving from client/dist
  const indexHtmlPath = path.join(clientDistPath, 'index.html');
  if (fs.existsSync(indexHtmlPath)) {
    app.use(express.static(clientDistPath));
    app.get('*', (_req, res) => {
      res.sendFile(indexHtmlPath);
    });
  } else {
    app.use(notFoundHandler);
  }

  app.use(errorHandler);

  return app;
}
