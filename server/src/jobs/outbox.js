import crypto from 'node:crypto';
import { OutboxModel } from '../matches/models.js';
import { logger } from '../shared/logger.js';

export const REDIS_CHANNEL_EVENTS = 'krikbuzz:events';

/**
 * Create an outbox dispatcher that claims pending/expired-lease events
 * and publishes post-commit notifications to Redis Pub/Sub (at-least-once)
 * and/or an in-process listener (for single-process MVP without Redis).
 */
export function createOutboxDispatcher({
  redisPublisher = null,
  onLocalEvent = null,
  pollIntervalMs = 250,
  claimLeaseMs = 5000,
  batchSize = 50,
} = {}) {
  let timer = null;
  let running = false;
  let draining = false;

  async function publishEvent(event) {
    const wire = {
      eventId: event.eventId,
      matchId: event.matchId,
      kind: event.kind,
      payload: event.payload,
      createdAt: event.createdAt,
    };

    if (onLocalEvent) {
      try {
        onLocalEvent(wire);
      } catch (err) {
        logger.error('Local outbox handler threw', { eventId: event.eventId, err });
      }
    }

    if (redisPublisher && redisPublisher.isOpen && redisPublisher.isReady !== false) {
      await redisPublisher.publish(REDIS_CHANNEL_EVENTS, JSON.stringify(wire));
    }
  }

  async function claimAndFlush() {
    if (draining) return 0;
    draining = true;
    let processed = 0;

    try {
      while (processed < batchSize) {
        const now = new Date();
        const claimToken = crypto.randomUUID();
        const claimed = await OutboxModel.findOneAndUpdate(
          {
            status: { $in: ['pending', 'claimed'] },
            nextAttemptAt: { $lte: now },
            $or: [{ claimedUntil: null }, { claimedUntil: { $lte: now } }],
          },
          {
            $set: {
              status: 'claimed',
              claimToken,
              claimedUntil: new Date(now.getTime() + claimLeaseMs),
            },
            $inc: { attempts: 1 },
          },
          { sort: { createdAt: 1 }, new: true }
        ).lean();

        if (!claimed) break;

        try {
          await publishEvent(claimed);
          await OutboxModel.updateOne(
            { _id: claimed._id, claimToken },
            { $set: { status: 'published', claimedUntil: null } }
          );
          processed += 1;
        } catch (err) {
          const delayMs = Math.min(30000, 500 * 2 ** Math.min(claimed.attempts, 6));
          await OutboxModel.updateOne(
            { _id: claimed._id, claimToken },
            {
              $set: {
                status: claimed.attempts >= 12 ? 'failed' : 'pending',
                claimedUntil: null,
                nextAttemptAt: new Date(Date.now() + delayMs),
              },
            }
          );
          logger.warn('Outbox publish failed; scheduled retry', {
            eventId: claimed.eventId,
            attempts: claimed.attempts,
            delayMs,
            err,
          });
          break;
        }
      }
    } finally {
      draining = false;
    }

    return processed;
  }

  function start() {
    if (running) return;
    running = true;
    const loop = async () => {
      if (!running) return;
      try {
        await claimAndFlush();
      } catch (err) {
        logger.error('Outbox loop error', { err });
      }
      if (running) {
        timer = setTimeout(loop, pollIntervalMs);
        timer.unref?.();
      }
    };
    void loop();
  }

  function wake() {
    if (!draining) {
      void claimAndFlush();
    }
  }

  function stop() {
    running = false;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  return { start, stop, wake, claimAndFlush };
}

/**
 * Helper to enqueue an outbox document inside an active Mongoose transaction.
 */
export async function enqueueOutboxEvent({ eventId, matchId, kind, payload }, session) {
  const doc = {
    eventId: eventId || crypto.randomUUID(),
    matchId,
    kind,
    payload,
    status: 'pending',
    attempts: 0,
    nextAttemptAt: new Date(),
    claimedUntil: null,
    claimToken: null,
    createdAt: new Date(),
  };
  await OutboxModel.create([doc], { session });
  return doc;
}
