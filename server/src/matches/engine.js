import { SIMULATED_TEAMS, getEligibleBowlerIds } from './roster.js';

export const MAX_OVERS_PER_INNINGS = 20;
export const MAX_LEGAL_BALLS_PER_INNINGS = MAX_OVERS_PER_INNINGS * 6; // 120
export const MAX_WICKETS = 10;
export const MAX_LEGAL_BALLS_PER_BOWLER = 24; // 4 overs

/**
 * Weighted outcome distribution per spec p. 10 (sums to 100).
 */
export const OUTCOME_WEIGHTS = [
  { key: 'dot', weight: 29 },
  { key: 'single', weight: 32 },
  { key: 'double', weight: 10 },
  { key: 'triple', weight: 2 },
  { key: 'four', weight: 13 },
  { key: 'six', weight: 5 },
  { key: 'wicket', weight: 5 },
  { key: 'wide', weight: 3 },
  { key: 'noball', weight: 1 },
];

export const OUTCOME_DEFS = {
  dot: { kind: 'normal', runsBat: 0, extras: 0, isLegal: true, isWicket: false },
  single: { kind: 'normal', runsBat: 1, extras: 0, isLegal: true, isWicket: false },
  double: { kind: 'normal', runsBat: 2, extras: 0, isLegal: true, isWicket: false },
  triple: { kind: 'normal', runsBat: 3, extras: 0, isLegal: true, isWicket: false },
  four: { kind: 'normal', runsBat: 4, extras: 0, isLegal: true, isWicket: false },
  six: { kind: 'normal', runsBat: 6, extras: 0, isLegal: true, isWicket: false },
  wide: { kind: 'wide', runsBat: 0, extras: 1, isLegal: false, isWicket: false },
  noball: { kind: 'noball', runsBat: 0, extras: 1, isLegal: false, isWicket: false },
  wicket: { kind: 'wicket', runsBat: 0, extras: 0, isLegal: true, isWicket: true },
};

/**
 * Deterministic PRNG (Mulberry32) for repeatable unit/property/integration tests.
 * Returns a function yielding floats in [0, 1).
 */
export function createSeededRng(seed = 42) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Pure integer formatting for cricket overs (never uses decimal float math).
 * Example: 14 legal balls -> "2.2".
 */
export function formatOvers(legalBalls) {
  const safe = Math.max(0, Math.floor(legalBalls));
  return `${Math.floor(safe / 6)}.${safe % 6}`;
}

export function calcRunRate(runs, legalBalls) {
  if (!legalBalls || legalBalls <= 0) return 0;
  return Math.round(((6 * runs) / legalBalls) * 100) / 100;
}

export function createEmptyScore() {
  return {
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    runRate: 0,
  };
}

/**
 * Prediction run bucket for an over (ASCII hyphens per contract).
 */
export function bucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

const BUCKET_INDEX = { '0-5': 0, '6-10': 1, '11+': 2 };

export function scorePredictionBucket(predictedBucket, actualRuns) {
  const actualBucket = bucketForRuns(actualRuns);
  const diff = Math.abs(BUCKET_INDEX[predictedBucket] - BUCKET_INDEX[actualBucket]);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

/**
 * Select the next valid bowler for an over:
 * - Must not have bowled the previous over (no consecutive overs)
 * - Must have bowled fewer than 24 legal balls (max 4 overs)
 */
export function selectNextBowler(bowlingTeam, bowlerLegalBalls = {}, lastOverBowlerId = null, rng = Math.random) {
  const candidates = getEligibleBowlerIds(bowlingTeam).filter((id) => {
    const balls = bowlerLegalBalls[id] || 0;
    return balls < MAX_LEGAL_BALLS_PER_BOWLER && id !== lastOverBowlerId;
  });

  if (candidates.length === 0) {
    // Defensive fallback across entire roster if eligible pool is unexpectedly exhausted
    const fallback = bowlingTeam.roster
      .map((p) => p.id)
      .filter((id) => (bowlerLegalBalls[id] || 0) < MAX_LEGAL_BALLS_PER_BOWLER && id !== lastOverBowlerId);
    if (fallback.length === 0) {
      throw new Error('No eligible bowler available under T20 bowling constraints');
    }
    return fallback[Math.floor(rng() * fallback.length)];
  }

  // Prefer bowlers with fewer overs bowled so bowling rotates realistically
  const minBalls = Math.min(...candidates.map((id) => bowlerLegalBalls[id] || 0));
  const leastUsed = candidates.filter((id) => (bowlerLegalBalls[id] || 0) === minBalls);
  return leastUsed[Math.floor(rng() * leastUsed.length)];
}

export function createInitialInningsState(battingTeam, bowlingTeam, rng = Math.random) {
  const openingBowlerId = selectNextBowler(bowlingTeam, {}, null, rng);
  return {
    battingTeamId: battingTeam.id,
    bowlingTeamId: bowlingTeam.id,
    strikerId: battingTeam.roster[0].id,
    nonStrikerId: battingTeam.roster[1].id,
    nextBatterIndex: 2,
    currentBowlerId: openingBowlerId,
    lastOverBowlerId: null,
    bowlerLegalBalls: {},
    freeHit: false,
    dismissedIds: [],
    overDeliveryCount: 0, // includes illegal deliveries in current over
    pendingTransition: null,
    firstInningsScore: null,
  };
}

export function createInitialMatchDocument({
  matchId = 'demo',
  name = 'Azure Strikers vs Ember Titans (Simulated T20)',
  teams = SIMULATED_TEAMS,
  cycleId = 1,
  rng = Math.random,
  now = new Date(),
} = {}) {
  const battingTeam = teams[0];
  const bowlingTeam = teams[1];
  return {
    _id: matchId,
    name,
    teams,
    cycleId,
    innings: 1,
    lastSeq: 0,
    revision: 0,
    status: 'live',
    score: createEmptyScore(),
    target: null,
    inningsState: createInitialInningsState(battingTeam, bowlingTeam, rng),
    currentOverRuns: 0,
    predictionWindow: {
      cycleId,
      innings: 1,
      over: 1,
      open: true,
      closesAt: null,
    },
    lastResult: null,
    nextDueAt: now,
    updatedAt: now,
  };
}

function getTeamById(teams, teamId) {
  const team = teams.find((t) => t.id === teamId);
  if (!team) throw new Error(`Unknown teamId: ${teamId}`);
  return team;
}

/**
 * Pick a valid weighted outcome given the current innings state.
 * Suppresses bowled/caught wickets when a free hit is active.
 */
export function generateOutcomeKey(inningsState, rng = Math.random) {
  const suppressWicket = Boolean(inningsState?.freeHit);
  const pool = suppressWicket
    ? OUTCOME_WEIGHTS.filter((o) => o.key !== 'wicket')
    : OUTCOME_WEIGHTS;
  const totalWeight = pool.reduce((sum, o) => sum + o.weight, 0);
  let roll = rng() * totalWeight;
  for (const item of pool) {
    roll -= item.weight;
    if (roll < 0) return item.key;
  }
  return pool[0].key;
}

export function resolveOutcome(outcomeKey, inningsState, rng = Math.random) {
  let effectiveKey = outcomeKey;
  if (!OUTCOME_DEFS[effectiveKey]) {
    throw new Error(`Unknown outcome key: ${effectiveKey}`);
  }
  // Free hit suppresses bowled/caught wickets (PDF p. 9)
  if (effectiveKey === 'wicket' && inningsState?.freeHit) {
    effectiveKey = 'dot';
  }
  const def = OUTCOME_DEFS[effectiveKey];
  const dismissal = def.isWicket ? (rng() < 0.5 ? 'bowled' : 'caught') : null;
  return {
    outcomeKey: effectiveKey,
    kind: def.kind,
    runsBat: def.runsBat,
    extras: def.extras,
    runs: def.runsBat + def.extras,
    isLegal: def.isLegal,
    isWicket: def.isWicket,
    dismissal,
  };
}

function cloneInningsState(state) {
  return {
    ...state,
    bowlerLegalBalls: { ...(state.bowlerLegalBalls || {}) },
    dismissedIds: [...(state.dismissedIds || [])],
  };
}

function formatResult(teams, firstTeamId, firstScore, secondTeamId, secondScore) {
  const firstTeam = getTeamById(teams, firstTeamId);
  const secondTeam = getTeamById(teams, secondTeamId);
  if (secondScore.runs > firstScore.runs) {
    const wicketsLeft = MAX_WICKETS - secondScore.wickets;
    return `${secondTeam.name} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
  }
  if (firstScore.runs > secondScore.runs) {
    const margin = firstScore.runs - secondScore.runs;
    return `${firstTeam.name} won by ${margin} run${margin === 1 ? '' : 's'}`;
  }
  return 'Match Tied (no super over)';
}

/**
 * Pure transition helper: apply any pending innings/cycle break before
 * generating the next delivery.
 */
export function applyPendingTransition(match, rng = Math.random) {
  const pending = match.inningsState?.pendingTransition;
  if (!pending) {
    return {
      match,
      transitioned: null,
    };
  }

  if (pending === 'start_innings_2') {
    const battingTeam = getTeamById(match.teams, match.teams[1].id);
    const bowlingTeam = getTeamById(match.teams, match.teams[0].id);
    const firstInningsScore = match.inningsState.firstInningsScore || { ...match.score };
    const nextInningsState = createInitialInningsState(battingTeam, bowlingTeam, rng);
    nextInningsState.firstInningsScore = firstInningsScore;

    return {
      transitioned: 'innings_2_started',
      match: {
        ...match,
        innings: 2,
        status: 'live',
        score: createEmptyScore(),
        currentOverRuns: 0,
        target: firstInningsScore.runs + 1,
        inningsState: nextInningsState,
        predictionWindow: {
          cycleId: match.cycleId,
          innings: 2,
          over: 1,
          open: true,
          closesAt: null,
        },
      },
    };
  }

  if (pending === 'start_next_cycle') {
    const nextCycleId = match.cycleId + 1;
    const battingTeam = match.teams[0];
    const bowlingTeam = match.teams[1];
    return {
      transitioned: 'next_cycle_started',
      match: {
        ...match,
        cycleId: nextCycleId,
        innings: 1,
        status: 'live',
        score: createEmptyScore(),
        currentOverRuns: 0,
        target: null,
        inningsState: createInitialInningsState(battingTeam, bowlingTeam, rng),
        predictionWindow: {
          cycleId: nextCycleId,
          innings: 1,
          over: 1,
          open: true,
          closesAt: null,
        },
      },
    };
  }

  throw new Error(`Unknown pending transition: ${pending}`);
}

/**
 * Pure deterministic T20 delivery engine.
 * Given a match state snapshot and an outcome key, returns the next match state,
 * immutable BallEvent record, overResult(s) to persist, and optional cycle/innings end metadata.
 * Never mutates the input `match`.
 */
export function applyDelivery(rawMatch, { outcomeKey, rng = Math.random, now = new Date() }) {
  const { match: activeMatch, transitioned } = applyPendingTransition(rawMatch, rng);
  const inningsState = cloneInningsState(activeMatch.inningsState);
  const battingTeam = getTeamById(activeMatch.teams, inningsState.battingTeamId);
  const bowlingTeam = getTeamById(activeMatch.teams, inningsState.bowlingTeamId);

  const prevLegalBalls = activeMatch.score.legalBalls;
  const over = Math.floor(prevLegalBalls / 6) + 1; // 1-based (1..20)
  const ballSlot = (prevLegalBalls % 6) + 1; // 1-based (1..6), reused on illegal delivery
  const isFirstDeliveryOfOver = inningsState.overDeliveryCount === 0;
  const wasFreeHit = Boolean(inningsState.freeHit);

  const outcome = resolveOutcome(outcomeKey, inningsState, rng);
  const batterId = inningsState.strikerId;
  const bowlerId = inningsState.currentBowlerId;

  // Update score using pure integer arithmetic
  const nextRuns = activeMatch.score.runs + outcome.runs;
  const nextWickets = activeMatch.score.wickets + (outcome.isWicket ? 1 : 0);
  const nextLegalBalls = prevLegalBalls + (outcome.isLegal ? 1 : 0);
  const nextScore = {
    runs: nextRuns,
    wickets: nextWickets,
    legalBalls: nextLegalBalls,
    overs: formatOvers(nextLegalBalls),
    runRate: calcRunRate(nextRuns, nextLegalBalls),
  };

  if (nextWickets > MAX_WICKETS) {
    throw new Error('Invariant violation: wickets exceeded 10');
  }

  // Update bowler legal ball count
  if (outcome.isLegal) {
    inningsState.bowlerLegalBalls[bowlerId] = (inningsState.bowlerLegalBalls[bowlerId] || 0) + 1;
  }

  // Update free hit flag: no-ball sets it; legal delivery clears it; wide preserves it
  if (outcome.kind === 'noball') {
    inningsState.freeHit = true;
  } else if (outcome.isLegal) {
    inningsState.freeHit = false;
  }

  const nextOverRuns = activeMatch.currentOverRuns + outcome.runs;
  const completedOver = outcome.isLegal && nextLegalBalls % 6 === 0;
  inningsState.overDeliveryCount += 1;

  // Check innings end conditions (PDF p. 10)
  const allOut = nextWickets >= MAX_WICKETS;
  const oversComplete = nextLegalBalls >= MAX_LEGAL_BALLS_PER_INNINGS;
  const targetChased = activeMatch.innings === 2 && activeMatch.target !== null && nextRuns >= activeMatch.target;
  const inningsEnded = allOut || oversComplete || targetChased;

  // Handle prediction window on FIRST delivery of the over (legal or illegal)
  let nextPredictionWindow = { ...activeMatch.predictionWindow };
  const overResultsToRecord = [];

  if (isFirstDeliveryOfOver) {
    if (over < MAX_OVERS_PER_INNINGS) {
      nextPredictionWindow = {
        cycleId: activeMatch.cycleId,
        innings: activeMatch.innings,
        over: over + 1,
        open: true,
        closesAt: null,
      };
    } else {
      // No over 21
      nextPredictionWindow = {
        cycleId: activeMatch.cycleId,
        innings: activeMatch.innings,
        over: MAX_OVERS_PER_INNINGS,
        open: false,
        closesAt: now,
      };
    }
  }

  // Strike rotation & batter replacement
  if (outcome.isWicket) {
    inningsState.dismissedIds.push(batterId);
    if (!inningsEnded && inningsState.nextBatterIndex < battingTeam.roster.length) {
      inningsState.strikerId = battingTeam.roster[inningsState.nextBatterIndex].id;
      inningsState.nextBatterIndex += 1;
    }
  } else if (outcome.runsBat % 2 === 1) {
    const tmp = inningsState.strikerId;
    inningsState.strikerId = inningsState.nonStrikerId;
    inningsState.nonStrikerId = tmp;
  }

  const seq = activeMatch.lastSeq + 1;

  // Record over result if the over completed naturally
  if (completedOver) {
    overResultsToRecord.push({
      matchId: activeMatch._id,
      cycleId: activeMatch.cycleId,
      innings: activeMatch.innings,
      over,
      runs: nextOverRuns,
      status: 'complete',
      completedAtSeq: seq,
    });
  }

  let nextStatus = 'live';
  let nextTarget = activeMatch.target;
  let nextCurrentOverRuns = completedOver ? 0 : nextOverRuns;
  let nextLastResult = activeMatch.lastResult || null;
  let completedCycle = null;

  if (inningsEnded) {
    // If innings ended mid-over, void the partial over (0 points)
    if (!completedOver) {
      overResultsToRecord.push({
        matchId: activeMatch._id,
        cycleId: activeMatch.cycleId,
        innings: activeMatch.innings,
        over,
        runs: nextOverRuns,
        status: 'void',
        completedAtSeq: seq,
      });
    }

    // Also void any future unplayed over window that was opened on delivery #1 of this over
    if (nextPredictionWindow.open && nextPredictionWindow.over > over && nextPredictionWindow.innings === activeMatch.innings) {
      overResultsToRecord.push({
        matchId: activeMatch._id,
        cycleId: activeMatch.cycleId,
        innings: activeMatch.innings,
        over: nextPredictionWindow.over,
        runs: 0,
        status: 'void',
        completedAtSeq: seq,
      });
    }

    nextCurrentOverRuns = 0;

    if (activeMatch.innings === 1) {
      nextStatus = 'innings_break';
      nextTarget = nextRuns + 1;
      inningsState.firstInningsScore = { ...nextScore };
      inningsState.pendingTransition = 'start_innings_2';
      // Open innings 2 over 1 prediction window immediately (PDF p. 10)
      nextPredictionWindow = {
        cycleId: activeMatch.cycleId,
        innings: 2,
        over: 1,
        open: true,
        closesAt: null,
      };
    } else {
      // End of 2nd innings -> record cycle result and open next cycle's innings 1 over 1 window
      const firstScore = inningsState.firstInningsScore || createEmptyScore();
      const firstTeamId = activeMatch.teams[0].id;
      const secondTeamId = activeMatch.teams[1].id;
      nextLastResult = formatResult(activeMatch.teams, firstTeamId, firstScore, secondTeamId, nextScore);
      nextStatus = 'cycle_break';
      inningsState.pendingTransition = 'start_next_cycle';

      completedCycle = {
        matchId: activeMatch._id,
        cycleId: activeMatch.cycleId,
        teams: [firstTeamId, secondTeamId],
        finalScores: {
          [firstTeamId]: firstScore,
          [secondTeamId]: nextScore,
        },
        target: activeMatch.target,
        result: nextLastResult,
        endedAt: now,
      };

      // Reserve cycleId+1 and open its innings 1 over 1 window while keeping terminal score visible
      nextPredictionWindow = {
        cycleId: activeMatch.cycleId + 1,
        innings: 1,
        over: 1,
        open: true,
        closesAt: null,
      };
    }
  } else if (completedOver) {
    // Rotate strike at end of over and select next bowler
    const tmp = inningsState.strikerId;
    inningsState.strikerId = inningsState.nonStrikerId;
    inningsState.nonStrikerId = tmp;
    inningsState.lastOverBowlerId = bowlerId;
    inningsState.currentBowlerId = selectNextBowler(
      bowlingTeam,
      inningsState.bowlerLegalBalls,
      bowlerId,
      rng
    );
    inningsState.overDeliveryCount = 0;
  }

  const stateAfter = {
    cycleId: activeMatch.cycleId,
    innings: activeMatch.innings,
    status: nextStatus,
    target: nextTarget,
    windowCycleId: nextPredictionWindow.cycleId,
    windowInnings: nextPredictionWindow.innings,
    windowOver: nextPredictionWindow.over,
    windowOpen: nextPredictionWindow.open,
    freeHit: inningsState.freeHit,
    strikerId: inningsState.strikerId,
    nonStrikerId: inningsState.nonStrikerId,
    currentBowlerId: inningsState.currentBowlerId,
    lastResult: nextLastResult,
  };

  const ballEvent = {
    matchId: activeMatch._id,
    seq,
    cycleId: activeMatch.cycleId,
    innings: activeMatch.innings,
    over,
    ball: ballSlot,
    batterId,
    bowlerId,
    kind: outcome.kind,
    runsBat: outcome.runsBat,
    extras: outcome.extras,
    runs: outcome.runs,
    isLegal: outcome.isLegal,
    isWicket: outcome.isWicket,
    dismissal: outcome.dismissal,
    isFreeHit: wasFreeHit,
    scoreAfter: nextScore,
    stateAfter,
    completedOver,
    commentary: {
      text: null,
      source: null,
      status: 'pending',
    },
    createdAt: now,
  };

  const nextMatch = {
    ...activeMatch,
    lastSeq: seq,
    revision: activeMatch.revision + 1,
    status: nextStatus,
    score: nextScore,
    target: nextTarget,
    inningsState,
    currentOverRuns: nextCurrentOverRuns,
    predictionWindow: nextPredictionWindow,
    lastResult: nextLastResult,
    updatedAt: now,
  };

  return {
    match: nextMatch,
    ball: ballEvent,
    overResults: overResultsToRecord,
    transitioned,
    inningsEnded,
    completedCycle,
    battingTeamId: battingTeam.id,
    bowlingTeamId: bowlingTeam.id,
    wasFirstDeliveryOfOver: isFirstDeliveryOfOver,
  };
}

/**
 * Derive authoritative MatchView shape returned by GET /api/matches (PDF p. 6).
 */
export function toMatchView(match, scorecards = []) {
  return {
    id: String(match._id),
    name: match.name,
    teams: match.teams,
    cycleId: match.cycleId,
    innings: match.innings,
    status: match.status,
    lastSeq: match.lastSeq,
    score: match.score,
    target: match.target ?? null,
    lastResult: match.lastResult ?? null,
    inningsState: match.inningsState
      ? {
          strikerId: match.inningsState.strikerId ?? null,
          nonStrikerId: match.inningsState.nonStrikerId ?? null,
          currentBowlerId: match.inningsState.currentBowlerId ?? null,
          freeHit: Boolean(match.inningsState.freeHit),
        }
      : null,
    predictionWindow: {
      cycleId: match.predictionWindow.cycleId,
      innings: match.predictionWindow.innings,
      over: match.predictionWindow.over,
      open: match.predictionWindow.open,
      ...(match.predictionWindow.closesAt
        ? { closesAt: new Date(match.predictionWindow.closesAt).toISOString() }
        : {}),
    },
    scorecards,
    updatedAt: match.updatedAt ? new Date(match.updatedAt).toISOString() : null,
  };
}

/**
 * Update an inningsStats object purely from a committed ball event.
 */
export function applyBallToInningsStats(existing, ball, battingTeamId, bowlingTeamId) {
  const stats = existing
    ? {
        ...existing,
        batterStats: existing.batterStats.map((b) => ({ ...b })),
        bowlerStats: existing.bowlerStats.map((b) => ({ ...b })),
      }
    : {
        matchId: ball.matchId,
        cycleId: ball.cycleId,
        innings: ball.innings,
        battingTeamId,
        bowlingTeamId,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        extras: 0,
        batterStats: [],
        bowlerStats: [],
        status: 'in_progress',
      };

  stats.runs += ball.runs;
  stats.extras += ball.extras;
  if (ball.isLegal) stats.legalBalls += 1;
  if (ball.isWicket) stats.wickets += 1;

  let batter = stats.batterStats.find((b) => b.playerId === ball.batterId);
  if (!batter) {
    batter = { playerId: ball.batterId, runs: 0, balls: 0, fours: 0, sixes: 0, out: false };
    stats.batterStats.push(batter);
  }
  batter.runs += ball.runsBat;
  if (ball.isLegal) batter.balls += 1;
  if (ball.runsBat === 4) batter.fours += 1;
  if (ball.runsBat === 6) batter.sixes += 1;
  if (ball.isWicket) batter.out = true;

  let bowler = stats.bowlerStats.find((b) => b.playerId === ball.bowlerId);
  if (!bowler) {
    bowler = { playerId: ball.bowlerId, legalBalls: 0, runs: 0, wickets: 0 };
    stats.bowlerStats.push(bowler);
  }
  bowler.runs += ball.runs;
  if (ball.isLegal) bowler.legalBalls += 1;
  if (ball.isWicket) bowler.wickets += 1;

  return stats;
}
