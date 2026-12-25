import '../config/loadDotenv.js';
import { loadEnv } from '../config/env.js';
import { connectMongo, disconnectMongo, ensureAllIndexes } from '../config/mongo.js';
import { createRedisClients } from '../config/redis.js';
import { ALL_MODELS } from './models.js';
import { ensureDemoMatchExists, createMatchSimulator } from './simulator.js';
import { createOutboxDispatcher } from '../jobs/outbox.js';
import { settleUnsettledOvers } from '../predictions/scoring.js';
import { logger } from '../shared/logger.js';

/**
 * Standalone single-writer simulator process (for G1 two-instance deployment):
 *   node server/src/matches/simulator-runner.js
 */
async function main() {
  const config = loadEnv(process.env);
  await connectMongo(config.MONGODB_URI, { autoIndex: false });
  await ensureAllIndexes(ALL_MODELS);
  await ensureDemoMatchExists();

  const redis = createRedisClients(config.REDIS_URL);
  await redis.connectAll();

  const outbox = createOutboxDispatcher({ redisPublisher: redis.publisher });
  outbox.start();

  const simulator = createMatchSimulator({
    matchId: 'demo',
    intervalMs: config.BALL_INTERVAL_MS,
    onCommitted: () => outbox.wake(),
    onOverSettlementDue: (matchId) =>
      settleUnsettledOvers(matchId).then((res) => {
        if (res.settledCount > 0) outbox.wake();
      }),
  });
  simulator.start();

  const shutdown = async (signal) => {
    logger.info('Simulator runner shutting down', { signal });
    await simulator.stop();
    outbox.stop();
    await redis.closeAll();
    await disconnectMongo();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.error('Simulator runner failed', { err });
  process.exit(1);
});
