import { Router } from 'express';
import { z } from 'zod';
import { MatchModel } from '../matches/models.js';
import { submitPrediction, getUserPredictions } from './service.js';
import { computeLeaderboard } from './scoring.js';
import { errors } from '../shared/errors.js';
import { matchIdSchema, predictionBucketSchema, validateBody } from '../shared/validation.js';

const predictionBodySchema = z.object({
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(1).max(20),
  bucket: predictionBucketSchema,
  cycleId: z.number().int().min(1).optional(),
});

export function createPredictionsRouter({ requireAuth }) {
  const router = Router();

  function parseMatchId(raw) {
    const parsed = matchIdSchema.safeParse(raw);
    if (!parsed.success) throw errors.badRequest('Invalid match ID', 'INVALID_MATCH_ID');
    return parsed.data;
  }

  // Mandatory: POST /api/matches/:id/predictions -> 201 { prediction }
  router.post(
    '/:id/predictions',
    requireAuth,
    validateBody(predictionBodySchema),
    async (req, res, next) => {
      try {
        const matchId = parseMatchId(req.params.id);
        const prediction = await submitPrediction({
          matchId,
          userId: req.auth.userId,
          innings: req.validatedBody.innings,
          over: req.validatedBody.over,
          bucket: req.validatedBody.bucket,
          cycleId: req.validatedBody.cycleId ?? null,
        });
        return res.status(201).json({ prediction });
      } catch (err) {
        return next(err);
      }
    }
  );

  // Companion read: GET /api/matches/:id/predictions/me -> 200 { predictions }
  router.get('/:id/predictions/me', requireAuth, async (req, res, next) => {
    try {
      const matchId = parseMatchId(req.params.id);
      const match = await MatchModel.findById(matchId, { cycleId: 1 }).lean();
      if (!match) throw errors.notFound(`Unknown match: ${matchId}`, 'MATCH_NOT_FOUND');
      const predictions = await getUserPredictions(matchId, req.auth.userId, null);
      return res.status(200).json({ predictions });
    } catch (err) {
      return next(err);
    }
  });

  // Mandatory: GET /api/matches/:id/leaderboard -> 200 { leaderboard: [{userId,name,points,rank}] }
  router.get('/:id/leaderboard', async (req, res, next) => {
    try {
      const matchId = parseMatchId(req.params.id);
      const match = await MatchModel.findById(matchId, { cycleId: 1, lastSeq: 1 }).lean();
      if (!match) throw errors.notFound(`Unknown match: ${matchId}`, 'MATCH_NOT_FOUND');
      const leaderboard = await computeLeaderboard(matchId, match.cycleId);
      return res.status(200).json({ leaderboard });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
