import crypto from 'node:crypto';
import {
  AiJobModel,
  BallModel,
  InningsStatsModel,
  MatchCycleModel,
  MatchModel,
  OverResultModel,
  SimulatorCommandModel,
} from './models.js';
import {
  applyBallToInningsStats,
  applyDelivery,
  createInitialMatchDocument,
  generateOutcomeKey,
} from './engine.js';
import { DEMO_MATCH_ID, DEMO_MATCH_NAME, SIMULATED_TEAMS, buildPlayerDirectory } from './roster.js';
import { buildFallbackCommentary } from '../ai/commentary.js';
import { withTransaction } from '../config/mongo.js';
import { enqueueOutboxEvent } from '../jobs/outbox.js';
import { createLeaseManager } from '../jobs/leases.js';
import { logger } from '../shared/logger.js';

/**
 * Format a committed BallModel document into the exact public WS / REST wire shape (PDF p. 6).
 */
export function serializeBallEvent(ball) {
  return {
    type: 'ball',
    matchId: ball.matchId,
    seq: ball.seq,
    cycleId: ball.cycleId,
    innings: ball.innings,
    over: ball.over,
    ball: ball.ball,
    batterId: ball.batterId,
    bowlerId: ball.bowlerId,
    runsBat: ball.runsBat,
    extras: ball.extras,
    runs: ball.runs,
    isLegal: ball.isLegal,
    isWicket: ball.isWicket,
    kind: ball.kind,
    dismissal: ball.dismissal ?? null,
    isFreeHit: Boolean(ball.isFreeHit),
    createdAt: new Date(ball.createdAt).toISOString(),
    scoreAfter: ball.scoreAfter,
    commentary: ball.commentary?.text
      ? {
          text: ball.commentary.text,
          source: ball.commentary.source || 'fallback',
        }
      : null,
    stateAfter: ball.stateAfter,
    completedOver: Boolean(ball.completedOver),
  };
}

/**
 * Idempotently seed the demo match ONLY if absent so restarts preserve seq & state.
 */
export async function ensureDemoMatchExists({
  matchId = DEMO_MATCH_ID,
  name = DEMO_MATCH_NAME,
  teams = SIMULATED_TEAMS,
  rng = Math.random,
} = {}) {
  const existing = await MatchModel.findById(matchId).lean();
  if (existing) return existing;

  const initial = createInitialMatchDocument({ matchId, name, teams, rng, now: new Date() });
  try {
    await MatchModel.create(initial);
    logger.info('Seeded demo match', { matchId, cycleId: initial.cycleId });
    return initial;
  } catch (err) {
    if (err?.code === 11000) {
      return MatchModel.findById(matchId).lean();
    }
    throw err;
  }
}

/**
 * Single-writer transactional match simulator (PDF pp. 10, 13, 19).
 * Supports monotonic scheduling, injected RNG/clock for deterministic tests,
 * admin command draining (simulatorCommands), and post-commit callbacks.
 */
export function createMatchSimulator({
  matchId = DEMO_MATCH_ID,
  intervalMs = 2500,
  rng = Math.random,
  nowFn = () => new Date(),
  outcomeProvider = null,
  onCommitted = null,
  useLease = true,
  leaseMs = 15000,
  onOverSettlementDue = null,
  isActive = () => true,
} = {}) {
  const leaseManager = createLeaseManager({ leaseMs });
  let running = false;
  let timer = null;
  let inFlight = false;
  let wakeRequested = false;
  let nextDueMono = 0;
  let sleeping = false;

  async function commitOneDelivery({ commandId = null, forcedOutcomeKey = null } = {}) {
    let leaseEpoch = null;
    if (useLease) {
      const lease = await leaseManager.acquire(matchId, nowFn());
      if (!lease.acquired) {
        logger.debug('Skipping tick; another writer holds lease', {
          matchId,
          holder: lease.ownerId,
        });
        return null;
      }
      leaseEpoch = lease.epoch;
    }

    const txResult = await withTransaction(async (session) => {
      if (useLease && leaseEpoch !== null) {
        const stillOwner = await leaseManager.assertOwnershipInSession(
          matchId,
          leaseEpoch,
          session
        );
        if (!stillOwner) {
          throw new Error('Fenced lease lost during delivery transaction');
        }
      }

      const matchDoc = await MatchModel.findById(matchId).session(session).lean();
      if (!matchDoc) {
        throw new Error(`Match not found: ${matchId}`);
      }

      const oldRevision = matchDoc.revision;
      const now = nowFn();

      // Determine outcome using injected override (tests) or weighted RNG
      const effectiveOutcomeKey =
        forcedOutcomeKey ||
        (outcomeProvider ? outcomeProvider(matchDoc) : generateOutcomeKey(matchDoc.inningsState, rng));

      const result = applyDelivery(matchDoc, {
        outcomeKey: effectiveOutcomeKey,
        rng,
        now,
      });

      // CAS update on revision prevents write skew against concurrent prediction locks (PDF p. 13)
      const updatedMatch = await MatchModel.findOneAndUpdate(
        { _id: matchId, revision: oldRevision },
        {
          $set: {
            cycleId: result.match.cycleId,
            innings: result.match.innings,
            lastSeq: result.match.lastSeq,
            revision: result.match.revision,
            status: result.match.status,
            score: result.match.score,
            target: result.match.target,
            inningsState: result.match.inningsState,
            currentOverRuns: result.match.currentOverRuns,
            predictionWindow: result.match.predictionWindow,
            lastResult: result.match.lastResult,
            nextDueAt: new Date(now.getTime() + intervalMs),
            updatedAt: now,
          },
        },
        { session, new: true }
      ).lean();

      if (!updatedMatch) {
        // Trigger Mongoose session.withTransaction retry via TransientTransactionError label
        const conflictErr = new Error('Match revision conflict during delivery commit');
        conflictErr.errorLabels = ['TransientTransactionError'];
        throw conflictErr;
      }

      // Populate instant, honestly labeled factual fallback so UI never stalls on "Commentary arriving…"
      // The async AI worker overwrites this with genuine source:"ai" when the LLM succeeds.
      const playerDir = buildPlayerDirectory(matchDoc.teams);
      result.ball.commentary = {
        text: buildFallbackCommentary(result.ball, playerDir),
        source: 'fallback',
        status: 'fallback',
      };

      // Insert immutable ball record
      await BallModel.create([result.ball], { session });

      // Update inningsStats snapshot atomically
      const existingStats = await InningsStatsModel.findOne({
        matchId,
        cycleId: result.ball.cycleId,
        innings: result.ball.innings,
      })
        .session(session)
        .lean();

      const nextStats = applyBallToInningsStats(
        existingStats,
        result.ball,
        result.battingTeamId,
        result.bowlingTeamId
      );
      if (result.inningsEnded) {
        nextStats.status = 'complete';
      }

      await InningsStatsModel.updateOne(
        {
          matchId,
          cycleId: result.ball.cycleId,
          innings: result.ball.innings,
        },
        { $set: nextStats },
        { upsert: true, session }
      );

      // Persist overResults (completed or voided partial/unplayed overs)
      for (const or of result.overResults) {
        await OverResultModel.updateOne(
          {
            matchId: or.matchId,
            cycleId: or.cycleId,
            innings: or.innings,
            over: or.over,
          },
          {
            $setOnInsert: {
              runs: or.runs,
              status: or.status,
              completedAtSeq: or.completedAtSeq,
              settled: false,
              settledAt: null,
            },
          },
          { upsert: true, session }
        );
      }

      // Persist final cycle outcome before next cycle begins (PDF p. 7)
      if (result.completedCycle) {
        await MatchCycleModel.updateOne(
          { matchId, cycleId: result.completedCycle.cycleId },
          {
            $setOnInsert: {
              teams: result.completedCycle.teams,
              finalScores: result.completedCycle.finalScores,
              target: result.completedCycle.target,
              result: result.completedCycle.result,
              startedAt: result.completedCycle.endedAt,
              endedAt: result.completedCycle.endedAt,
            },
          },
          { upsert: true, session }
        );
      }

      // Record durable commentary AI job (unique per kind+matchId+targetKey)
      await AiJobModel.updateOne(
        { kind: 'commentary', matchId, targetKey: String(result.ball.seq) },
        {
          $setOnInsert: {
            seq: result.ball.seq,
            summaryKey: null,
            status: 'pending',
            attempts: 0,
            nextAttemptAt: now,
            claimedUntil: null,
            claimToken: null,
            output: null,
            errorCode: null,
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true, session }
      );

      // G2: enqueue unique innings summary job when an innings finishes
      if (result.inningsEnded) {
        const summaryKey = `${result.ball.cycleId}:${result.ball.innings}`;
        await AiJobModel.updateOne(
          { kind: 'summary', matchId, targetKey: summaryKey },
          {
            $setOnInsert: {
              seq: result.ball.seq,
              summaryKey,
              status: 'pending',
              attempts: 0,
              nextAttemptAt: now,
              claimedUntil: null,
              claimToken: null,
              output: null,
              errorCode: null,
              createdAt: now,
              updatedAt: now,
            },
          },
          { upsert: true, session }
        );
      }

      // Mark queued admin command processed inside the exact same transaction
      if (commandId) {
        await SimulatorCommandModel.updateOne(
          { commandId },
          {
            $set: {
              status: 'processed',
              resultSeq: result.ball.seq,
              processedAt: now,
            },
          },
          { session }
        );
      }

      // Enqueue post-commit outbox event
      await enqueueOutboxEvent(
        {
          eventId: `ball:${matchId}:${result.ball.seq}`,
          matchId,
          kind: 'ball',
          payload: {
            matchId,
            seq: result.ball.seq,
          },
        },
        session
      );

      return {
        ball: result.ball,
        overResults: result.overResults,
        inningsEnded: result.inningsEnded,
        completedCycle: result.completedCycle,
      };
    });

    // Stamp post-commit timestamp for accurate commit-to-receive latency telemetry (PDF p. 22)
    const committedAt = new Date();
    void BallModel.updateOne(
      { matchId, seq: txResult.ball.seq },
      { $set: { committedAt } }
    ).catch(() => {});

    logger.debug('Committed delivery', {
      matchId,
      seq: txResult.ball.seq,
      over: txResult.ball.over,
      ball: txResult.ball.ball,
      kind: txResult.ball.kind,
      runs: txResult.ball.runs,
    });

    // Post-commit hooks ONLY — never called inside transaction callback!
    if (onCommitted) {
      try {
        onCommitted({
          matchId,
          seq: txResult.ball.seq,
          committedAt: committedAt.toISOString(),
          ball: serializeBallEvent(txResult.ball),
        });
      } catch (err) {
        logger.error('onCommitted callback failed', { matchId, seq: txResult.ball.seq, err });
      }
    }

    if (txResult.overResults.length > 0 && onOverSettlementDue) {
      setImmediate(() => {
        Promise.resolve(onOverSettlementDue(matchId)).catch((err) => {
          logger.error('Async over settlement trigger failed', { matchId, err });
        });
      });
    }

    return {
      ...txResult,
      committedAt,
      wireBall: serializeBallEvent(txResult.ball),
    };
  }

  async function processPendingCommands() {
    const cmd = await SimulatorCommandModel.findOne({ matchId, status: 'pending' })
      .sort({ createdAt: 1 })
      .lean();
    if (!cmd) return false;
    await commitOneDelivery({ commandId: cmd.commandId });
    return true;
  }

  async function runTick() {
    if (inFlight) return;
    if (!isActive()) {
      if (!sleeping) {
        sleeping = true;
        logger.info('Simulator paused (idle — no active viewers or recent requests)', { matchId });
      }
      if (running) {
        timer = setTimeout(runTick, 2000);
        timer.unref?.();
      }
      return;
    }
    if (sleeping) {
      sleeping = false;
      nextDueMono = performance.now();
      logger.info('Simulator resumed (viewer/request active)', { matchId });
    }
    inFlight = true;
    wakeRequested = false;
    try {
      // Drain at most one admin command per tick first so admin /simulate uses the same writer
      const handledCommand = await processPendingCommands();
      if (!handledCommand) {
        await commitOneDelivery();
      }
    } catch (err) {
      logger.error('Simulator tick failed; will retry fresh state', { matchId, err });
    } finally {
      inFlight = false;
      if (running) {
        const nowMono = performance.now();
        if (wakeRequested) {
          timer = setTimeout(runTick, 10);
        } else {
          // Monotonic deadline scheduling prevents drift (PDF p. 10)
          nextDueMono = Math.max(nowMono + 100, nextDueMono + intervalMs);
          timer = setTimeout(runTick, nextDueMono - nowMono);
        }
        timer.unref?.();
      }
    }
  }

  function start() {
    if (running) return;
    running = true;
    nextDueMono = performance.now();
    timer = setTimeout(runTick, 50);
    timer.unref?.();
    logger.info('Match simulator started', { matchId, intervalMs, ownerId: leaseManager.ownerId });
  }

  function wake() {
    if (!running) return;
    if (inFlight) {
      wakeRequested = true;
      return;
    }
    if (timer) clearTimeout(timer);
    timer = setTimeout(runTick, 5);
    timer.unref?.();
  }

  async function stop() {
    running = false;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    while (inFlight) {
      await new Promise((r) => setTimeout(r, 20));
    }
    if (useLease) {
      await leaseManager.release(matchId).catch(() => {});
    }
    logger.info('Match simulator stopped', { matchId });
  }

  async function enqueueSimulateCommand(requestedBy) {
    const commandId = crypto.randomUUID();
    await SimulatorCommandModel.create({
      commandId,
      matchId,
      status: 'pending',
      requestedBy,
      resultSeq: null,
      createdAt: new Date(),
      processedAt: null,
    });
    wake();
    return commandId;
  }

  return {
    start,
    stop,
    wake,
    commitOneDelivery,
    processPendingCommands,
    enqueueSimulateCommand,
    ownerId: leaseManager.ownerId,
  };
}
