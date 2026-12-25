import crypto from 'node:crypto';
import {
  MatchModel,
  OverResultModel,
  PredictionModel,
} from '../matches/models.js';
import { UserModel } from '../auth/model.js';
import { scorePredictionBucket } from '../matches/engine.js';
import { withTransaction } from '../config/mongo.js';
import { enqueueOutboxEvent } from '../jobs/outbox.js';

/**
 * Derive authoritative leaderboard directly from scored predictions in the active cycle (PDF p. 8).
 * Sorting: points DESC, userId ASC. Shared competition rank (1, 1, 3).
 * Never exposes email or passwordHash.
 */
export async function computeLeaderboard(matchId, cycleId) {
  const agg = await PredictionModel.aggregate([
    {
      $match: {
        matchId,
        cycleId,
        status: 'scored',
      },
    },
    {
      $group: {
        _id: '$userId',
        points: { $sum: '$points' },
      },
    },
    {
      $sort: {
        points: -1,
        _id: 1,
      },
    },
  ]);

  if (agg.length === 0) return [];

  const userIds = agg.map((row) => String(row._id));
  const users = await UserModel.find(
    { _id: { $in: userIds } },
    { _id: 1, name: 1 }
  ).lean();
  const nameMap = new Map(users.map((u) => [String(u._id), u.name]));

  const leaderboard = [];
  let prevPoints = null;
  let currentRank = 0;

  for (let i = 0; i < agg.length; i += 1) {
    const row = agg[i];
    const pts = Number(row.points || 0);
    if (prevPoints === null || pts < prevPoints) {
      currentRank = i + 1;
      prevPoints = pts;
    }
    leaderboard.push({
      userId: String(row._id),
      name: nameMap.get(String(row._id)) || 'Fan',
      points: pts,
      rank: currentRank,
    });
  }

  return leaderboard;
}

/**
 * Idempotently settle one OverResult document inside a MongoDB transaction (PDF p. 13).
 * Sets absolute points/status (never $inc) on pending predictions only, then marks settled.
 */
export async function settleOverResult(overResultId) {
  const txOutcome = await withTransaction(async (session) => {
    const overResult = await OverResultModel.findById(overResultId).session(session).lean();
    if (!overResult || overResult.settled) {
      return null;
    }

    const now = new Date();
    const pendingPredictions = await PredictionModel.find({
      matchId: overResult.matchId,
      cycleId: overResult.cycleId,
      innings: overResult.innings,
      over: overResult.over,
      status: 'pending',
    })
      .session(session)
      .lean();

    for (const pred of pendingPredictions) {
      if (overResult.status === 'void') {
        await PredictionModel.updateOne(
          { _id: pred._id, status: 'pending' },
          {
            $set: {
              status: 'void',
              actualRuns: null,
              points: 0,
              scoredAt: now,
            },
          },
          { session }
        );
      } else {
        const points = scorePredictionBucket(pred.bucket, overResult.runs);
        await PredictionModel.updateOne(
          { _id: pred._id, status: 'pending' },
          {
            $set: {
              status: 'scored',
              actualRuns: overResult.runs,
              points,
              scoredAt: now,
            },
          },
          { session }
        );
      }
    }

    await OverResultModel.updateOne(
      { _id: overResult._id, settled: false },
      { $set: { settled: true, settledAt: now } },
      { session }
    );

    return {
      matchId: overResult.matchId,
      cycleId: overResult.cycleId,
      innings: overResult.innings,
      over: overResult.over,
      status: overResult.status,
      completedAtSeq: overResult.completedAtSeq,
      predictionsUpdated: pendingPredictions.length,
    };
  });

  if (!txOutcome) return null;

  // Compute versioned leaderboard outside transaction & enqueue post-commit event
  const match = await MatchModel.findById(txOutcome.matchId, { cycleId: 1, lastSeq: 1 }).lean();
  const activeCycleId = match ? match.cycleId : txOutcome.cycleId;
  const leaderboard = await computeLeaderboard(txOutcome.matchId, activeCycleId);
  const version = Math.max(txOutcome.completedAtSeq, Number(match?.lastSeq || 0));

  await withTransaction(async (session) => {
    await enqueueOutboxEvent(
      {
        eventId: `leaderboard:${txOutcome.matchId}:${txOutcome.cycleId}:${txOutcome.innings}:${txOutcome.over}:${crypto.randomUUID().slice(0, 8)}`,
        matchId: txOutcome.matchId,
        kind: 'leaderboard',
        payload: {
          cycleId: activeCycleId,
          version,
          leaderboard,
        },
      },
      session
    );
  });

  return { ...txOutcome, version, leaderboard };
}

/**
 * Find and idempotently settle all unsettled overResults for a match.
 */
export async function settleUnsettledOvers(matchId = null) {
  const query = { settled: false };
  if (matchId) query.matchId = matchId;

  const unsettled = await OverResultModel.find(query)
    .sort({ completedAtSeq: 1 })
    .limit(50)
    .lean();

  const results = [];
  for (const or of unsettled) {
    const settled = await settleOverResult(or._id);
    if (settled) results.push(settled);
  }
  return {
    settledCount: results.length,
    results,
  };
}
