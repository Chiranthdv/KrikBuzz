import { REDIS_CHANNEL_EVENTS } from '../jobs/outbox.js';
import { logger } from '../shared/logger.js';

/**
 * Subscribe to the shared Redis Pub/Sub channel and forward parsed post-commit
 * hints to the local WebSocket hub. Redis is strictly a hint; MongoDB remains truth.
 */
export async function startRedisEventSubscriber(redisSubscriber, hub) {
  if (!redisSubscriber || !redisSubscriber.isOpen) {
    logger.warn('Redis subscriber unavailable; relying on local outbox and Mongo poll recovery');
    return async () => {};
  }

  const handler = (rawMessage) => {
    try {
      const event = JSON.parse(rawMessage);
      if (!event || !event.matchId || !event.kind) return;
      hub.handleSignal(event);
    } catch (err) {
      logger.warn('Failed to parse Redis Pub/Sub message', { err });
    }
  };

  await redisSubscriber.subscribe(REDIS_CHANNEL_EVENTS, handler);
  logger.info('Subscribed to Redis event channel', { channel: REDIS_CHANNEL_EVENTS });

  return async () => {
    try {
      if (redisSubscriber.isOpen) {
        await redisSubscriber.unsubscribe(REDIS_CHANNEL_EVENTS, handler);
      }
    } catch (err) {
      logger.warn('Failed to unsubscribe from Redis event channel', { err });
    }
  };
}
