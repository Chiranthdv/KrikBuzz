import '../config/loadDotenv.js';
import { loadEnv } from '../config/env.js';
import { connectMongo, disconnectMongo, ensureAllIndexes } from '../config/mongo.js';
import { createRedisClients } from '../config/redis.js';
import { ALL_MODELS } from '../matches/models.js';
import { createLlmProvider } from './provider.js';
import { createAiWorker } from './worker.js';
import { createOutboxDispatcher } from '../jobs/outbox.js';
import { logger } from '../shared/logger.js';

/**
 * Standalone AI worker process (for G1/production separation):
 *   node server/src/ai/worker-runner.js
 */
async function main() {
  const config = loadEnv(process.env);
  await connectMongo(config.MONGODB_URI, { autoIndex: false });
  await ensureAllIndexes(ALL_MODELS);

  const redis = createRedisClients(config.REDIS_URL);
  await redis.connectAll();

  const outbox = createOutboxDispatcher({ redisPublisher: redis.publisher });
  outbox.start();

  const llmProvider = createLlmProvider({
    apiKey: config.LLM_API_KEY,
    model: config.LLM_MODEL,
    baseUrl: config.LLM_BASE_URL,
    defaultTimeoutMs: config.LLM_TIMEOUT_MS,
  });

  const worker = createAiWorker({
    llmProvider,
    timeoutMs: config.LLM_TIMEOUT_MS,
    onJobPublished: () => outbox.wake(),
  });
  worker.start();

  const shutdown = async (signal) => {
    logger.info('AI worker runner shutting down', { signal });
    worker.stop();
    outbox.stop();
    await redis.closeAll();
    await disconnectMongo();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.error('AI worker runner failed', { err });
  process.exit(1);
});
