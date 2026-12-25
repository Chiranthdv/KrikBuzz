import { describe, it, expect } from 'vitest';
import {
  applyDelivery,
  applyBallToInningsStats,
  bucketForRuns,
  calcRunRate,
  createInitialMatchDocument,
  createSeededRng,
  formatOvers,
  generateOutcomeKey,
  MAX_LEGAL_BALLS_PER_BOWLER,
  MAX_LEGAL_BALLS_PER_INNINGS,
  MAX_WICKETS,
  scorePredictionBucket,
} from '../../matches/engine.js';

function playSequence(initialMatch, outcomes, seed = 123) {
  const rng = createSeededRng(seed);
  let match = initialMatch;
  const balls = [];
  const overResults = [];
  const cycles = [];

  for (let i = 0; i < outcomes.length; i += 1) {
    const res = applyDelivery(match, {
      outcomeKey: outcomes[i],
      rng,
      now: new Date(1700000000000 + i * 2500),
    });
    match = res.match;
    balls.push(res.ball);
    overResults.push(...res.overResults);
    if (res.completedCycle) cycles.push(res.completedCycle);
  }

  return { match, balls, overResults, cycles };
}

describe('cricket engine — deterministic rules & invariants', () => {
  it('formats overs using pure integer math and computes run rate', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(1)).toBe('0.1');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(14)).toBe('2.2');
    expect(formatOvers(15)).toBe('2.3');
    expect(formatOvers(120)).toBe('20.0');

    expect(calcRunRate(0, 0)).toBe(0);
    expect(calcRunRate(23, 15)).toBe(9.2);
    expect(calcRunRate(18, 14)).toBe(7.71);
  });

  it('matches the PDF p. 9 boundary example (wide + four after 18/0 in 2.2)', () => {
    const rng = createSeededRng(7);
    const initial = createInitialMatchDocument({ rng });
    // Build to 14 legal balls totaling 18 runs: four(4) x 4 = 16, two singles = 18
    const setup = [
      'four', 'four', 'four', 'four', 'dot', 'dot', // over 1: 16 runs, 6 balls
      'single', 'single', 'dot', 'dot', 'dot', 'dot', // over 2: 2 runs, 12 balls (18/0)
      'dot', 'dot', // over 3 balls 1 & 2: 14 legal balls (18/0, 2.2)
    ];
    const afterSetup = playSequence(initial, setup, 7);
    expect(afterSetup.match.score).toEqual({
      runs: 18,
      wickets: 0,
      legalBalls: 14,
      overs: '2.2',
      runRate: 7.71,
    });

    // Wide does not increment legalBalls and keeps next slot at ball 3
    const afterWide = applyDelivery(afterSetup.match, { outcomeKey: 'wide', rng: createSeededRng(9) });
    expect(afterWide.ball.over).toBe(3);
    expect(afterWide.ball.ball).toBe(3);
    expect(afterWide.ball.isLegal).toBe(false);
    expect(afterWide.ball.extras).toBe(1);
    expect(afterWide.match.score).toEqual({
      runs: 19,
      wickets: 0,
      legalBalls: 14,
      overs: '2.2',
      runRate: 8.14,
    });

    // Next legal delivery (four) reuses slot 3 -> 23/0 in 2.3, RR=9.20
    const afterFour = applyDelivery(afterWide.match, { outcomeKey: 'four', rng: createSeededRng(9) });
    expect(afterFour.ball.over).toBe(3);
    expect(afterFour.ball.ball).toBe(3);
    expect(afterFour.ball.isLegal).toBe(true);
    expect(afterFour.match.score).toEqual({
      runs: 23,
      wickets: 0,
      legalBalls: 15,
      overs: '2.3',
      runRate: 9.2,
    });
  });

  it('reuses ball slot 1 when the first delivery of an over is illegal and locks the window', () => {
    const initial = createInitialMatchDocument({ rng: createSeededRng(1) });
    expect(initial.predictionWindow).toEqual({
      cycleId: 1,
      innings: 1,
      over: 1,
      open: true,
      closesAt: null,
    });

    const first = applyDelivery(initial, { outcomeKey: 'wide', rng: createSeededRng(1) });
    expect(first.ball.over).toBe(1);
    expect(first.ball.ball).toBe(1);
    expect(first.ball.isLegal).toBe(false);
    expect(first.match.score.overs).toBe('0.0');
    // First delivery (even illegal) locks over 1 and opens over 2
    expect(first.match.predictionWindow).toEqual({
      cycleId: 1,
      innings: 1,
      over: 2,
      open: true,
      closesAt: null,
    });
  });

  it('rotates strike on odd bat runs, after over completion, and replaces dismissed striker', () => {
    const initial = createInitialMatchDocument({ rng: createSeededRng(11) });
    const s0 = initial.inningsState.strikerId;
    const ns0 = initial.inningsState.nonStrikerId;

    // Single swaps strike
    const r1 = applyDelivery(initial, { outcomeKey: 'single', rng: createSeededRng(11) });
    expect(r1.match.inningsState.strikerId).toBe(ns0);
    expect(r1.match.inningsState.nonStrikerId).toBe(s0);

    // Double keeps strike
    const r2 = applyDelivery(r1.match, { outcomeKey: 'double', rng: createSeededRng(11) });
    expect(r2.match.inningsState.strikerId).toBe(ns0);

    // Wicket replaces current striker (ns0) with roster[2]
    const r3 = applyDelivery(r2.match, { outcomeKey: 'wicket', rng: createSeededRng(11) });
    expect(r3.ball.batterId).toBe(ns0);
    expect(r3.match.inningsState.strikerId).toBe('azr-3');
    expect(r3.match.inningsState.nonStrikerId).toBe(s0);
    expect(r3.match.score.wickets).toBe(1);

    // Finish the over with 3 dots -> end-of-over rotates strike & changes bowler
    const openingBowler = r3.match.inningsState.currentBowlerId;
    const rEnd = playSequence(r3.match, ['dot', 'dot', 'dot'], 11);
    expect(rEnd.match.score.overs).toBe('1.0');
    expect(rEnd.match.inningsState.strikerId).toBe(s0);
    expect(rEnd.match.inningsState.nonStrikerId).toBe('azr-3');
    expect(rEnd.match.inningsState.currentBowlerId).not.toBe(openingBowler);
  });

  it('persists free hit across illegal deliveries and suppresses bowled/caught wicket', () => {
    const initial = createInitialMatchDocument({ rng: createSeededRng(5) });
    const r1 = applyDelivery(initial, { outcomeKey: 'noball', rng: createSeededRng(5) });
    expect(r1.match.inningsState.freeHit).toBe(true);

    // Wide keeps free hit active
    const r2 = applyDelivery(r1.match, { outcomeKey: 'wide', rng: createSeededRng(5) });
    expect(r2.match.inningsState.freeHit).toBe(true);

    // Wicket attempt on free hit is suppressed -> becomes legal dot, clears free hit
    const r3 = applyDelivery(r2.match, { outcomeKey: 'wicket', rng: createSeededRng(5) });
    expect(r3.ball.isFreeHit).toBe(true);
    expect(r3.ball.isWicket).toBe(false);
    expect(r3.ball.kind).toBe('normal');
    expect(r3.match.score.wickets).toBe(0);
    expect(r3.match.score.legalBalls).toBe(1);
    expect(r3.match.inningsState.freeHit).toBe(false);
  });

  it('handles all-out innings break, voids partial over and future unplayed window, then starts innings 2', () => {
    const initial = createInitialMatchDocument({ rng: createSeededRng(3) });
    // 10 wickets in a row ends innings 1 at 1.4 overs (ball 4 of over 2)
    const { match, overResults } = playSequence(initial, Array(10).fill('wicket'), 3);

    expect(match.status).toBe('innings_break');
    expect(match.score.wickets).toBe(10);
    expect(match.score.overs).toBe('1.4');
    expect(match.target).toBe(1);
    // Innings 2 over 1 window opens immediately
    expect(match.predictionWindow).toEqual({
      cycleId: 1,
      innings: 2,
      over: 1,
      open: true,
      closesAt: null,
    });

    // Over 1 complete, Over 2 void (partial), Over 3 void (opened on over 2 ball 1)
    expect(overResults.find((o) => o.over === 1)).toMatchObject({ status: 'complete', runs: 0 });
    expect(overResults.find((o) => o.over === 2)).toMatchObject({ status: 'void', runs: 0 });
    expect(overResults.find((o) => o.over === 3)).toMatchObject({ status: 'void', runs: 0 });

    // Next tick transitions to Innings 2 and delivers seq 11; seq NEVER resets
    const chase = applyDelivery(match, { outcomeKey: 'single', rng: createSeededRng(3) });
    expect(chase.transitioned).toBe('innings_2_started');
    expect(chase.ball.seq).toBe(11);
    expect(chase.ball.innings).toBe(2);
    expect(chase.ball.over).toBe(1);
    expect(chase.ball.ball).toBe(1);
    expect(chase.match.status).toBe('cycle_break'); // Target (1) chased immediately!
    expect(chase.completedCycle.result).toBe('Ember Titans won by 10 wickets');
    // Terminal score remains visible on finished cycleId=1 while window reserves cycleId=2
    expect(chase.match.cycleId).toBe(1);
    expect(chase.match.predictionWindow).toEqual({
      cycleId: 2,
      innings: 1,
      over: 1,
      open: true,
      closesAt: null,
    });
  });

  it('handles exact 20-over innings with no over 21 and tie result', () => {
    const initial = createInitialMatchDocument({ rng: createSeededRng(99) });
    // Innings 1: 120 dots -> 0/0 in 20.0
    const inn1 = playSequence(initial, Array(120).fill('dot'), 99);
    expect(inn1.match.status).toBe('innings_break');
    expect(inn1.match.score.overs).toBe('20.0');
    expect(inn1.match.target).toBe(1);
    expect(inn1.overResults.length).toBe(20);
    expect(inn1.overResults.every((o) => o.status === 'complete')).toBe(true);
    expect(inn1.balls[114].stateAfter.windowOver).toBe(20);
    expect(inn1.balls[114].stateAfter.windowOpen).toBe(false);

    // Innings 2: 120 dots -> Tie (0 vs 0, no super over)
    const inn2 = playSequence(inn1.match, Array(120).fill('dot'), 99);
    expect(inn2.match.status).toBe('cycle_break');
    expect(inn2.cycles).toHaveLength(1);
    expect(inn2.cycles[0].result).toBe('Match Tied (no super over)');

    // Next delivery rolls to cycleId=2 with seq=241
    const nextCycleBall = applyDelivery(inn2.match, { outcomeKey: 'four', rng: createSeededRng(99) });
    expect(nextCycleBall.match.cycleId).toBe(2);
    expect(nextCycleBall.ball.seq).toBe(241);
    expect(nextCycleBall.match.score.runs).toBe(4);
  });

  it('scores prediction buckets 10/3/0 using ASCII hyphen contract', () => {
    expect(bucketForRuns(0)).toBe('0-5');
    expect(bucketForRuns(5)).toBe('0-5');
    expect(bucketForRuns(6)).toBe('6-10');
    expect(bucketForRuns(10)).toBe('6-10');
    expect(bucketForRuns(11)).toBe('11+');
    expect(bucketForRuns(24)).toBe('11+');

    expect(scorePredictionBucket('0-5', 3)).toBe(10);
    expect(scorePredictionBucket('0-5', 8)).toBe(3);
    expect(scorePredictionBucket('0-5', 14)).toBe(0);
    expect(scorePredictionBucket('6-10', 4)).toBe(3);
    expect(scorePredictionBucket('6-10', 9)).toBe(10);
    expect(scorePredictionBucket('6-10', 12)).toBe(3);
    expect(scorePredictionBucket('11+', 2)).toBe(0);
    expect(scorePredictionBucket('11+', 7)).toBe(3);
    expect(scorePredictionBucket('11+', 15)).toBe(10);
  });

  it('satisfies all cricket invariants across 5,000 simulated deliveries', () => {
    const rng = createSeededRng(20261224);
    let match = createInitialMatchDocument({ rng });
    let lastSeq = 0;
    let currentInningsKey = '';
    let sumRunsInInnings = 0;
    let sumLegalInInnings = 0;
    let sumWicketsInInnings = 0;
    let inningsStats = null;
    let cyclesCompleted = 0;

    for (let i = 0; i < 5000; i += 1) {
      const outcomeKey = generateOutcomeKey(match.inningsState, rng);
      const res = applyDelivery(match, { outcomeKey, rng, now: new Date(1700000000000 + i * 2500) });
      const b = res.ball;

      // Strictly increasing seq across cycles
      expect(b.seq).toBe(lastSeq + 1);
      lastSeq = b.seq;

      const inningsKey = `${b.cycleId}:${b.innings}`;
      if (inningsKey !== currentInningsKey) {
        currentInningsKey = inningsKey;
        sumRunsInInnings = 0;
        sumLegalInInnings = 0;
        sumWicketsInInnings = 0;
        inningsStats = null;
      }

      sumRunsInInnings += b.runs;
      if (b.isLegal) sumLegalInInnings += 1;
      if (b.isWicket) sumWicketsInInnings += 1;

      inningsStats = applyBallToInningsStats(
        inningsStats,
        b,
        res.battingTeamId,
        res.bowlingTeamId
      );

      // Core invariants
      expect(b.scoreAfter.runs).toBe(sumRunsInInnings);
      expect(b.scoreAfter.legalBalls).toBe(sumLegalInInnings);
      expect(b.scoreAfter.wickets).toBe(sumWicketsInInnings);
      expect(b.scoreAfter.wickets).toBeLessThanOrEqual(MAX_WICKETS);
      expect(b.scoreAfter.legalBalls).toBeLessThanOrEqual(MAX_LEGAL_BALLS_PER_INNINGS);
      expect(b.over).toBeGreaterThanOrEqual(1);
      expect(b.over).toBeLessThanOrEqual(20);
      expect(b.ball).toBeGreaterThanOrEqual(1);
      expect(b.ball).toBeLessThanOrEqual(6);
      expect(b.runs).toBe(b.runsBat + b.extras);
      expect(b.scoreAfter.overs).toBe(formatOvers(sumLegalInInnings));

      // Free hit never yields a wicket
      if (b.isFreeHit) {
        expect(b.isWicket).toBe(false);
      }

      // Bowler max 4 overs (24 legal balls)
      for (const ballsBowled of Object.values(res.match.inningsState.bowlerLegalBalls)) {
        expect(ballsBowled).toBeLessThanOrEqual(MAX_LEGAL_BALLS_PER_BOWLER);
      }

      // InningsStats sums match ball sums exactly
      expect(inningsStats.runs).toBe(sumRunsInInnings);
      expect(inningsStats.legalBalls).toBe(sumLegalInInnings);
      expect(inningsStats.wickets).toBe(sumWicketsInInnings);

      if (res.completedCycle) cyclesCompleted += 1;
      match = res.match;
    }

    expect(cyclesCompleted).toBeGreaterThanOrEqual(10);
  });
});
