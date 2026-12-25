import crypto from 'node:crypto';
import {
  AiJobModel,
  BallModel,
  MatchModel,
  SummaryModel,
} from '../matches/models.js';
import { buildPlayerDirectory } from '../matches/roster.js';
import { generateCommentaryLine } from './commentary.js';
import { generateInningsSummary } from './summary.js';
import { enqueueOutboxEvent } from '../jobs/outbox.js';
import { withTransaction } from '../config/mongo.js';
import { logger } from '../shared/logger.js';

/**
 * Off-hot-path AI worker claiming durable `aiJobs` via atomic lease tokens (PDF pp. 15, 17).
 * - Never blocks simulator delivery or WebSocket broadcast.
 * - Retries transient failures with exponential backoff + jitter.
 * - Shows honest labeled `source: "fallback"` when provider is unavailable,
 *   and overwrites with genuine `source: "ai"` when provider succeeds on retry.
 */
export function createAiWorker({
  llmProvider,
  pollIntervalMs = 500,
  claimLeaseMs = 15000,
  maxAttempts = 3,
  concurrency = 3,
  timeoutMs = 6000,
  onJobPublished = null,
  isActive = () => true,
} = {}) {
  let running = false;
  let timer = null;
  let activeCount = 0;
  let sleeping = false;

  async function processCommentaryJob(job) {
    const ball = await BallModel.findOne({ matchId: job.matchId, seq: job.seq }).lean();
    if (!ball) {
      await AiJobModel.updateOne(
        { _id: job._id, claimToken: job.claimToken },
        { $set: { status: 'failed', errorCode: 'BALL_NOT_FOUND', updatedAt: new Date() } }
      );
      return;
    }

    const match = await MatchModel.findById(job.matchId, { teams: 1 }).lean();
    const playerDir = buildPlayerDirectory(match?.teams);
    const result = await generateCommentaryLine(ball, playerDir, llmProvider, timeoutMs);
    const now = new Date();

    const shouldRetry =
      result.source === 'fallback' &&
      result.retryable &&
      job.attempts < maxAttempts;

    // Persist commentary idempotently ONLY if our claim token is still current
    const jobUpdated = await AiJobModel.findOneAndUpdate(
      { _id: job._id, claimToken: job.claimToken },
      {
        $set: {
          status: shouldRetry ? 'pending' : result.source === 'ai' ? 'done' : 'fallback',
          output: { text: result.text, source: result.source },
          errorCode: result.errorCode,
          claimedUntil: null,
          nextAttemptAt: shouldRetry
            ? new Date(
                now.getTime() +
                  Math.max(
                    (result.retryAfterSeconds || 0) * 1000,
                    Math.min(30000, 1000 * 2 ** job.attempts + Math.floor(Math.random() * 500))
                  )
              )
            : now,
          updatedAt: now,
        },
      },
      { new: true }
    ).lean();

    if (!jobUpdated) return; // Lost lease; discard stale completion

    // Only update MongoDB & broadcast when genuine AI succeeds, OR if the ball has no commentary yet.
    // Eliminates redundant fallback outbox publishes on free-tier MongoDB/Redis!
    const needsFallbackWrite = result.source !== 'ai' && !ball.commentary?.text;
    if (result.source !== 'ai' && !needsFallbackWrite) {
      return;
    }

    const ballFilter =
      result.source === 'ai'
        ? { matchId: job.matchId, seq: job.seq }
        : { matchId: job.matchId, seq: job.seq, 'commentary.source': { $ne: 'ai' } };

    await withTransaction(async (session) => {
      await BallModel.updateOne(
        ballFilter,
        {
          $set: {
            commentary: {
              text: result.text,
              source: result.source,
              status: result.source === 'ai' ? 'ready' : 'fallback',
            },
          },
        },
        { session }
      );

      await enqueueOutboxEvent(
        {
          eventId: `commentary:${job.matchId}:${job.seq}:${result.source}:${crypto.randomUUID().slice(0, 6)}`,
          matchId: job.matchId,
          kind: 'commentary',
          payload: {
            ballSeq: job.seq,
            text: result.text,
            source: result.source,
          },
        },
        session
      );
    });

    if (onJobPublished) onJobPublished({ kind: 'commentary', matchId: job.matchId, seq: job.seq });
  }

  async function processSummaryJob(job) {
    const [cycleStr, inningsStr] = String(job.summaryKey || '').split(':');
    const cycleId = Number(cycleStr);
    const innings = Number(inningsStr);
    if (!Number.isFinite(cycleId) || (innings !== 1 && innings !== 2)) {
      await AiJobModel.updateOne(
        { _id: job._id, claimToken: job.claimToken },
        { $set: { status: 'failed', errorCode: 'INVALID_SUMMARY_KEY', updatedAt: new Date() } }
      );
      return;
    }

    const match = await MatchModel.findById(job.matchId, { teams: 1 }).lean();
    const playerDir = buildPlayerDirectory(match?.teams);
    const result = await generateInningsSummary({
      matchId: job.matchId,
      cycleId,
      innings,
      asOfSeq: job.seq || 0,
      playerDir,
      llmProvider,
      timeoutMs,
    });

    const now = new Date();
    await withTransaction(async (session) => {
      await SummaryModel.updateOne(
        { matchId: job.matchId, cycleId, innings },
        {
          $set: {
            asOfSeq: job.seq || 0,
            highlights: result.highlights,
            source: result.source,
            createdAt: now,
          },
        },
        { upsert: true, session }
      );

      await AiJobModel.updateOne(
        { _id: job._id, claimToken: job.claimToken },
        {
          $set: {
            status: result.source === 'ai' ? 'done' : 'fallback',
            output: result,
            claimedUntil: null,
            updatedAt: now,
          },
        },
        { session }
      );

      await enqueueOutboxEvent(
        {
          eventId: `summary:${job.matchId}:${cycleId}:${innings}:${crypto.randomUUID().slice(0, 6)}`,
          matchId: job.matchId,
          kind: 'innings_summary',
          payload: {
            cycleId,
            innings,
            highlights: result.highlights,
            source: result.source,
          },
        },
        session
      );
    });

    if (onJobPublished) onJobPublished({ kind: 'innings_summary', matchId: job.matchId });
  }

  async function processNextJob() {
    const now = new Date();
    const claimToken = crypto.randomUUID();
    const job = await AiJobModel.findOneAndUpdate(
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
          updatedAt: now,
        },
        $inc: { attempts: 1 },
      },
      // Prioritize newest live balls first so fans on screen see commentary immediately
      { sort: { kind: -1, seq: -1, nextAttemptAt: 1 }, new: true }
    ).lean();

    if (!job) return false;

    try {
      if (job.kind === 'commentary') {
        await processCommentaryJob(job);
      } else if (job.kind === 'summary') {
        await processSummaryJob(job);
      }
    } catch (err) {
      logger.error('AI worker job failed', { jobId: job._id, kind: job.kind, err });
      await AiJobModel.updateOne(
        { _id: job._id, claimToken },
        {
          $set: {
            status: job.attempts >= maxAttempts ? 'failed' : 'pending',
            errorCode: err?.code || 'WORKER_ERROR',
            claimedUntil: null,
            nextAttemptAt: new Date(Date.now() + 3000),
            updatedAt: new Date(),
          },
        }
      );
    }

    return true;
  }

  async function drain(maxJobs = 12) {
    let totalProcessed = 0;
    const workerSlot = async () => {
      activeCount += 1;
      try {
        while (totalProcessed < maxJobs) {
          totalProcessed += 1;
          const didWork = await processNextJob();
          if (!didWork) break;
        }
      } finally {
        activeCount -= 1;
      }
    };

    const slotsToLaunch = Math.max(0, concurrency - activeCount);
    if (slotsToLaunch === 0) return 0;
    await Promise.all(Array.from({ length: slotsToLaunch }, () => workerSlot()));
    return totalProcessed;
  }

  function start() {
    if (running) return;
    running = true;
    const loop = async () => {
      if (!running) return;
      if (!isActive()) {
        if (!sleeping) {
          sleeping = true;
          logger.info('AI worker paused (idle — no active viewers)');
        }
        if (running) {
          timer = setTimeout(loop, 2500);
          timer.unref?.();
        }
        return;
      }
      if (sleeping) {
        sleeping = false;
        logger.info('AI worker resumed (viewer active)');
      }
      try {
        await drain(concurrency * 2);
      } catch (err) {
        logger.error('AI worker loop error', { err });
      }
      if (running) {
        timer = setTimeout(loop, pollIntervalMs);
        timer.unref?.();
      }
    };
    void loop();
    logger.info('AI worker started', {
      providerConfigured: Boolean(llmProvider?.isConfigured?.()),
      pollIntervalMs,
      concurrency,
    });
  }

  function wake() {
    if (running && activeCount < concurrency) {
      void drain(concurrency);
    }
  }

  function stop() {
    running = false;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  return { start, stop, wake, drain, processNextJob };
}
