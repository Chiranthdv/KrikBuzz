import './config/loadDotenv.js';
import http from 'node:http';
import { loadEnv } from './config/env.js';
import { connectMongo, disconnectMongo, ensureAllIndexes } from './config/mongo.js';
import { createRedisClients } from './config/redis.js';
import { ALL_MODELS, AiJobModel, MatchModel } from './matches/models.js';
import { ensureDemoMatchExists, createMatchSimulator } from './matches/simulator.js';
import { DEMO_MATCH_ID } from './matches/roster.js';
import { settleUnsettledOvers } from './predictions/scoring.js';
import { createOutboxDispatcher } from './jobs/outbox.js';
import { createWsHub } from './realtime/hub.js';
import { startRedisEventSubscriber } from './realtime/subscriber.js';
import { createLlmProvider } from './ai/provider.js';
import { createAiWorker } from './ai/worker.js';
import { createApp } from './app.js';
import { logger } from './shared/logger.js';

async function main() {
  const config = loadEnv(process.env);
  await connectMongo(config.MONGODB_URI, { autoIndex: false });
  await ensureAllIndexes(ALL_MODELS);
  await ensureDemoMatchExists({ matchId: DEMO_MATCH_ID });

  const redis = createRedisClients(config.REDIS_URL);
  let redisReady = false;
  try {
    await redis.connectAll();
    redisReady = true;
  } catch (err) {
    logger.warn('Redis unavailable at startup; chat/ask limiters will fail closed (503)', {
      err,
    });
  }

  const llmProvider = createLlmProvider({
    apiKey: config.LLM_API_KEY,
    model: config.LLM_MODEL,
    baseUrl: config.LLM_BASE_URL,
    defaultTimeoutMs: config.LLM_TIMEOUT_MS,
  });

  let hub = null;
  let simulator = null;
  let worker = null;

  const outbox = createOutboxDispatcher({
    redisPublisher: redisReady ? redis.publisher : null,
    onLocalEvent: (event) => {
      if (hub) hub.handleSignal(event);
    },
  });

  const app = createApp({
    config,
    redisClient: redis.command,
    llmProvider,
    onSimulateEnqueued: () => {
      if (simulator) simulator.wake();
    },
    onMessageCommitted: () => {
      outbox.wake();
    },
    getMetrics: async () => {
      const [match, pendingAiJobs, oldestAiJob] = await Promise.all([
        MatchModel.findById(DEMO_MATCH_ID, { lastSeq: 1, updatedAt: 1, cycleId: 1 }).lean(),
        AiJobModel.countDocuments({ status: { $in: ['pending', 'claimed'] } }),
        AiJobModel.findOne({ status: 'pending' }, { createdAt: 1 })
          .sort({ createdAt: 1 })
          .lean(),
      ]);
      const lastBallAgeMs = match?.updatedAt
        ? Date.now() - new Date(match.updatedAt).getTime()
        : null;
      return {
        uptimeSeconds: Math.floor(process.uptime()),
        redisConnected: Boolean(redis.command.isReady),
        match: match
          ? { id: match._id, cycleId: match.cycleId, lastSeq: match.lastSeq, lastBallAgeMs }
          : null,
        ws: hub ? hub.getStats() : { totalClients: 0, byMatch: {} },
        ai: {
          ...llmProvider.getMetrics(),
          jobsPending: pendingAiJobs,
          oldestJobAgeMs: oldestAiJob
            ? Date.now() - new Date(oldestAiJob.createdAt).getTime()
            : 0,
        },
      };
    },
  });

  const server = http.createServer(app);
  hub = createWsHub({
    httpServer: server,
    allowedOrigins: config.ALLOWED_ORIGINS,
  });

  let unsubscribeRedis = async () => {};
  if (redisReady) {
    unsubscribeRedis = await startRedisEventSubscriber(redis.subscriber, hub);
  }

  outbox.start();

  if (config.SIMULATOR_ENABLED) {
    simulator = createMatchSimulator({
      matchId: DEMO_MATCH_ID,
      intervalMs: config.BALL_INTERVAL_MS,
      onCommitted: () => {
        outbox.wake();
        if (worker) worker.wake();
      },
      onOverSettlementDue: (matchId) =>
        settleUnsettledOvers(matchId).then((res) => {
          if (res.settledCount > 0) outbox.wake();
        }),
    });
    simulator.start();
  }

  if (config.WORKER_ENABLED) {
    worker = createAiWorker({
      llmProvider,
      timeoutMs: config.LLM_TIMEOUT_MS,
      onJobPublished: () => outbox.wake(),
    });
    worker.start();
  }

  server.listen(config.PORT, () => {
    logger.info('Krikbuzz Live server listening', {
      port: config.PORT,
      env: config.NODE_ENV,
      simulatorEnabled: config.SIMULATOR_ENABLED,
      workerEnabled: config.WORKER_ENABLED,
      redisConnected: redisReady,
      llmConfigured: llmProvider.isConfigured(),
    });
  });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('Shutting down gracefully', { signal });

    if (simulator) await simulator.stop();
    if (worker) worker.stop();
    outbox.stop();
    await unsubscribeRedis();
    hub.close();

    server.close(async () => {
      await redis.closeAll();
      await disconnectMongo();
      process.exit(0);
    });

    setTimeout(() => {
      logger.error('Forced shutdown after timeout');
      process.exit(1);
    }, 10000).unref();
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.error('Server boot failed', { err });
  process.exit(1);
});
