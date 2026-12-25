import { MatchModel, PredictionModel } from '../matches/models.js';
import { withTransaction } from '../config/mongo.js';
import { errors } from '../shared/errors.js';

export function serializePrediction(p) {
  return {
    id: String(p._id),
    matchId: p.matchId,
    cycleId: p.cycleId,
    innings: p.innings,
    over: p.over,
    userId: p.userId,
    bucket: p.bucket,
    status: p.status,
    actualRuns: p.actualRuns ?? null,
    points: p.points ?? null,
    createdAt: new Date(p.createdAt).toISOString(),
    scoredAt: p.scoredAt ? new Date(p.scoredAt).toISOString() : null,
  };
}

/**
 * Atomically submit a prediction using the SAME match revision write boundary
 * as the simulator's first-delivery lock (PDF p. 13).
 *
 * Guarantees:
 * - Zero write skew between prediction accept and over lock across instances
 * - At most one prediction per user per (matchId, cycleId, innings, over)
 * - Cycle boundary stale-submission protection via firstObservedCycleId
 */
export async function submitPrediction({
  matchId,
  userId,
  innings,
  over,
  bucket,
  cycleId: requestedCycleId = null,
}) {
  let firstObservedCycleId = requestedCycleId;

  try {
    const created = await withTransaction(async (session) => {
      const m = await MatchModel.findById(matchId).session(session).lean();
      if (!m) {
        throw errors.notFound(`Unknown match: ${matchId}`, 'MATCH_NOT_FOUND');
      }

      const w = m.predictionWindow;
      if (!w || !w.open) {
        throw errors.conflict('Prediction window is currently locked', 'PREDICTION_LOCKED');
      }

      if (w.innings !== innings || w.over !== over) {
        throw errors.conflict(
          `Predictions are only open for cycle ${w.cycleId}, innings ${w.innings}, over ${w.over}`,
          'PREDICTION_LOCKED'
        );
      }

      // Guard against crossing a cycle boundary during retries
      if (firstObservedCycleId === null || firstObservedCycleId === undefined) {
        firstObservedCycleId = w.cycleId;
      } else if (firstObservedCycleId !== w.cycleId) {
        throw errors.conflict(
          `Prediction window rolled over to cycle ${w.cycleId}; please resubmit`,
          'STALE_WINDOW'
        );
      }

      const targetCycleId = w.cycleId;

      // Shared revision CAS update serializes against simulator first-delivery lock
      const lockedMatch = await MatchModel.findOneAndUpdate(
        {
          _id: matchId,
          revision: m.revision,
          'predictionWindow.open': true,
          'predictionWindow.cycleId': targetCycleId,
          'predictionWindow.innings': innings,
          'predictionWindow.over': over,
        },
        {
          $inc: { revision: 1 },
        },
        { session, new: true }
      ).lean();

      if (!lockedMatch) {
        const retryErr = new Error('Prediction window revision conflict');
        retryErr.errorLabels = ['TransientTransactionError'];
        throw retryErr;
      }

      const now = new Date();
      const [prediction] = await PredictionModel.create(
        [
          {
            matchId,
            cycleId: targetCycleId,
            innings,
            over,
            userId,
            bucket,
            status: 'pending',
            actualRuns: null,
            points: null,
            createdAt: now,
            scoredAt: null,
          },
        ],
        { session }
      );

      return prediction.toObject ? prediction.toObject() : prediction;
    });

    return serializePrediction(created);
  } catch (err) {
    if (err?.code === 11000) {
      throw errors.conflict(
        'You have already submitted a prediction for this over',
        'DUPLICATE_PREDICTION'
      );
    }
    throw err;
  }
}

export async function getUserPredictions(matchId, userId, cycleId = null) {
  const query = { matchId, userId };
  if (cycleId !== null) query.cycleId = cycleId;
  const rows = await PredictionModel.find(query)
    .sort({ cycleId: -1, innings: -1, over: -1 })
    .limit(50)
    .lean();
  return rows.map(serializePrediction);
}
