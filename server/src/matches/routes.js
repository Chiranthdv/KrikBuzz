import crypto from 'node:crypto';
import { Router } from 'express';
import {
  BallModel,
  InningsStatsModel,
  MatchModel,
  SimulatorCommandModel,
  SummaryModel,
} from './models.js';
import { toMatchView } from './engine.js';
import { serializeBallEvent } from './simulator.js';
import { errors } from '../shared/errors.js';
import { matchIdSchema, parseSinceCursor } from '../shared/validation.js';

export function createMatchesRouter({ requireAuth, requireAdmin, onSimulateEnqueued = null }) {
  const router = Router();

  function parseMatchId(raw) {
    const parsed = matchIdSchema.safeParse(raw);
    if (!parsed.success) {
      throw errors.badRequest('Invalid match ID', 'INVALID_MATCH_ID');
    }
    return parsed.data;
  }

  async function buildScorecards(matchId, cycleId) {
    const docs = await InningsStatsModel.find({ matchId, cycleId })
      .sort({ innings: 1 })
      .lean();
    return docs.map((s) => ({
      innings: s.innings,
      battingTeamId: s.battingTeamId,
      bowlingTeamId: s.bowlingTeamId,
      runs: s.runs,
      wickets: s.wickets,
      legalBalls: s.legalBalls,
      extras: s.extras,
      status: s.status,
      batterStats: s.batterStats,
      bowlerStats: s.bowlerStats,
    }));
  }

  // GET /api/matches -> 200 { matches: [MatchView] }
  router.get('/', async (_req, res, next) => {
    try {
      const matches = await MatchModel.find({}).sort({ _id: 1 }).lean();
      const views = [];
      for (const m of matches) {
        const scorecards = await buildScorecards(m._id, m.cycleId);
        views.push(toMatchView(m, scorecards));
      }
      return res.status(200).json({ matches: views });
    } catch (err) {
      return next(err);
    }
  });

  // Companion read: GET /api/matches/:id -> 200 { match }
  router.get('/:id', async (req, res, next) => {
    try {
      const matchId = parseMatchId(req.params.id);
      const match = await MatchModel.findById(matchId).lean();
      if (!match) {
        throw errors.notFound(`Unknown match: ${matchId}`, 'MATCH_NOT_FOUND');
      }
      const scorecards = await buildScorecards(match._id, match.cycleId);
      const summaries = await SummaryModel.find({ matchId, cycleId: match.cycleId })
        .sort({ innings: 1 })
        .lean();
      return res.status(200).json({
        match: toMatchView(match, scorecards),
        summaries: summaries.map((s) => ({
          cycleId: s.cycleId,
          innings: s.innings,
          asOfSeq: s.asOfSeq,
          highlights: s.highlights,
          source: s.source,
        })),
      });
    } catch (err) {
      return next(err);
    }
  });

  // Companion read: GET /api/matches/:id/scorecard -> 200 { innings, asOfSeq }
  router.get('/:id/scorecard', async (req, res, next) => {
    try {
      const matchId = parseMatchId(req.params.id);
      const match = await MatchModel.findById(matchId).read('primary').lean();
      if (!match) {
        throw errors.notFound(`Unknown match: ${matchId}`, 'MATCH_NOT_FOUND');
      }
      const innings = await buildScorecards(match._id, match.cycleId);
      return res.status(200).json({
        cycleId: match.cycleId,
        innings,
        asOfSeq: match.lastSeq,
      });
    } catch (err) {
      return next(err);
    }
  });

  // Mandatory: GET /api/matches/:id/balls?since=N -> 200 { balls: [BallEvent] }
  // Captures committed high-water mark and streams all qualifying rows ascending
  // via bounded DB cursor batches (no silent truncation, PDF p. 5).
  router.get('/:id/balls', async (req, res, next) => {
    try {
      const matchId = parseMatchId(req.params.id);
      const since = parseSinceCursor(req.query.since);

      const match = await MatchModel.findById(matchId, { lastSeq: 1 })
        .read('primary')
        .lean();
      if (!match) {
        throw errors.notFound(`Unknown match: ${matchId}`, 'MATCH_NOT_FOUND');
      }

      const highWaterMark = Number(match.lastSeq);
      if (since > highWaterMark) {
        throw errors.conflict(
          `Cursor ${since} exceeds current lastSeq ${highWaterMark}`,
          'CURSOR_AHEAD'
        );
      }

      res.set('Content-Type', 'application/json; charset=utf-8');
      res.write('{"balls":[');

      let first = true;
      const cursor = BallModel.find({
        matchId,
        seq: { $gt: since, $lte: highWaterMark },
      })
        .sort({ seq: 1 })
        .read('primary')
        .lean()
        .cursor({ batchSize: 250 });

      for await (const doc of cursor) {
        const chunk = JSON.stringify(serializeBallEvent(doc));
        if (!first) res.write(',');
        res.write(chunk);
        first = false;
      }

      res.end(']}');
    } catch (err) {
      if (!res.headersSent) {
        return next(err);
      }
      res.end();
    }
    return undefined;
  });

  // Mandatory: POST /api/matches/:id/simulate (Admin only) -> 202 { accepted: true }
  // Queues one delivery command on the same single-writer simulator (never writes a ball directly).
  router.post('/:id/simulate', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      const matchId = parseMatchId(req.params.id);
      const exists = await MatchModel.exists({ _id: matchId });
      if (!exists) {
        throw errors.notFound(`Unknown match: ${matchId}`, 'MATCH_NOT_FOUND');
      }

      const commandId = crypto.randomUUID();
      await SimulatorCommandModel.create({
        commandId,
        matchId,
        status: 'pending',
        requestedBy: req.user.id,
        resultSeq: null,
        createdAt: new Date(),
        processedAt: null,
      });

      if (onSimulateEnqueued) {
        onSimulateEnqueued(matchId);
      }

      return res.status(202).json({ accepted: true, commandId });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
