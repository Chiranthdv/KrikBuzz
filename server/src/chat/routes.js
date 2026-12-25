import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { MatchModel, MessageModel, ModerationMetricModel } from '../matches/models.js';
import { UserModel } from '../auth/model.js';
import { moderateChatText } from './moderation.js';
import { createChatRateLimiter } from './rateLimit.js';
import { withTransaction } from '../config/mongo.js';
import { enqueueOutboxEvent } from '../jobs/outbox.js';
import { errors } from '../shared/errors.js';
import { matchIdSchema, validateBody } from '../shared/validation.js';

const chatBodySchema = z.object({
  text: z
    .string()
    .transform((s) => s.trim())
    .refine((s) => s.length >= 1 && s.length <= 300, {
      message: 'Message text must be between 1 and 300 characters',
    }),
});

export function serializeChatMessage(msg) {
  return {
    id: String(msg._id),
    matchId: msg.matchId,
    userId: msg.userId,
    displayName: msg.displayName,
    text: msg.text,
    createdAt: new Date(msg.createdAt).toISOString(),
  };
}

export function createChatRouter({
  config,
  requireAuth,
  redisClient,
  llmProvider,
  onMessageCommitted = null,
}) {
  const router = Router();
  const chatLimiter = createChatRateLimiter({
    redisClient,
    windowMs: config.CHAT_RATE_LIMIT_WINDOW_MS,
    maxRequests: config.CHAT_RATE_LIMIT_MAX,
  });

  function parseMatchId(raw) {
    const parsed = matchIdSchema.safeParse(raw);
    if (!parsed.success) throw errors.badRequest('Invalid match ID', 'INVALID_MATCH_ID');
    return parsed.data;
  }

  // Companion read: GET /api/matches/:id/chat?limit=50 -> 200 { messages }
  router.get('/:id/chat', async (req, res, next) => {
    try {
      const matchId = parseMatchId(req.params.id);
      const exists = await MatchModel.exists({ _id: matchId });
      if (!exists) throw errors.notFound(`Unknown match: ${matchId}`, 'MATCH_NOT_FOUND');

      const rawLimit = Number(req.query.limit ?? 50);
      const limit = Number.isFinite(rawLimit)
        ? Math.min(100, Math.max(1, Math.floor(rawLimit)))
        : 50;

      const rows = await MessageModel.find({ matchId })
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit)
        .lean();

      // Return chronological ascending order for UI display
      rows.reverse();
      return res.status(200).json({ messages: rows.map(serializeChatMessage) });
    } catch (err) {
      return next(err);
    }
  });

  // Mandatory M5 pipeline (PDF p. 14):
  // authenticate -> validate text -> Redis Lua 5/10s -> local + LLM moderation
  // -> 422 abuse / 503 outage -> persist approved + outbox -> broadcast -> 201
  router.post(
    '/:id/chat',
    requireAuth,
    validateBody(chatBodySchema),
    chatLimiter,
    async (req, res, next) => {
      try {
        const matchId = parseMatchId(req.params.id);
        const exists = await MatchModel.exists({ _id: matchId });
        if (!exists) throw errors.notFound(`Unknown match: ${matchId}`, 'MATCH_NOT_FOUND');

        const { text } = req.validatedBody;
        const decision = await moderateChatText(text, {
          llmProvider,
          timeoutMs: Math.min(3000, config.LLM_TIMEOUT_MS),
        });

        if (!decision.allowed) {
          // Audit blocked count without retaining abusive text (PDF p. 8)
          const day = new Date().toISOString().slice(0, 10);
          void ModerationMetricModel.updateOne(
            { matchId, day, reasonCode: decision.reasonCode || 'ABUSE' },
            { $inc: { count: 1 } },
            { upsert: true }
          ).catch(() => {});

          throw errors.unprocessable(
            `Message blocked by moderation (${decision.reasonCode})`,
            'MODERATION_BLOCKED'
          );
        }

        const user = await UserModel.findById(req.auth.userId, { name: 1 }).lean();
        if (!user) throw errors.unauthorized('User account not found', 'INVALID_TOKEN');

        const now = new Date();
        const saved = await withTransaction(async (session) => {
          const [doc] = await MessageModel.create(
            [
              {
                matchId,
                userId: req.auth.userId,
                displayName: user.name,
                text,
                createdAt: now,
                moderationDecision: {
                  allowed: true,
                  reasonCode: decision.reasonCode,
                  source: decision.source,
                },
              },
            ],
            { session }
          );

          const wireMsg = serializeChatMessage(doc.toObject ? doc.toObject() : doc);
          await enqueueOutboxEvent(
            {
              eventId: `chat:${wireMsg.id}:${crypto.randomUUID().slice(0, 8)}`,
              matchId,
              kind: 'chat',
              payload: { message: wireMsg },
            },
            session
          );

          return wireMsg;
        });

        if (onMessageCommitted) {
          onMessageCommitted(saved);
        }

        return res.status(201).json({ message: saved });
      } catch (err) {
        return next(err);
      }
    }
  );

  return router;
}
