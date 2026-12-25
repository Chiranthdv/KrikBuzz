import { createClient } from 'redis';
import { logger } from '../shared/logger.js';

/**
 * Create three dedicated Redis connections as recommended in the spec (p. 3):
 * - command: rate limiting, reads/writes
 * - publisher: post-commit Pub/Sub notifications
 * - subscriber: dedicated Pub/Sub listener
 */
export function createRedisClients(redisUrl) {
  const commandOptions = {
    url: redisUrl,
    disableOfflineQueue: true,
    socket: {
      reconnectStrategy: (retries) => Math.min(retries * 200, 3000),
    },
  };
  const subOptions = {
    url: redisUrl,
    socket: {
      reconnectStrategy: (retries) => Math.min(retries * 200, 3000),
    },
  };

  const command = createClient(commandOptions);
  const publisher = createClient(commandOptions);
  const subscriber = createClient(subOptions);

  for (const [role, client] of [
    ['command', command],
    ['publisher', publisher],
    ['subscriber', subscriber],
  ]) {
    client.on('error', (err) => {
      logger.error('Redis client error', { role, err });
    });
    client.on('reconnecting', () => {
      logger.warn('Redis client reconnecting', { role });
    });
  }

  return {
    command,
    publisher,
    subscriber,
    async connectAll({ timeoutMs = 2500 } = {}) {
      const connectPromise = Promise.all([
        command.connect(),
        publisher.connect(),
        subscriber.connect(),
      ]);
      // Prevent unhandled rejection if connect fails after timeout race wins
      connectPromise.catch(() => {});

      let timer;
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Redis connection timed out after ${timeoutMs}ms`)),
          timeoutMs
        );
        timer.unref?.();
      });

      try {
        await Promise.race([connectPromise, timeoutPromise]);
        logger.info('Connected Redis clients (command, publisher, subscriber)');
      } finally {
        clearTimeout(timer);
      }
    },
    async closeAll() {
      await Promise.allSettled([
        command.isOpen ? command.quit().catch(() => command.disconnect()) : Promise.resolve(),
        publisher.isOpen ? publisher.quit().catch(() => publisher.disconnect()) : Promise.resolve(),
        subscriber.isOpen ? subscriber.quit().catch(() => subscriber.disconnect()) : Promise.resolve(),
      ]);
      logger.info('Closed Redis clients');
    },
  };
}
