import { buildPlayerMap, formatBallChip } from './ScoreboardHeader.jsx';

function formatOvers(legalBalls = 0) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function buildOverStrip(balls = [], match) {
  if (!match) return { prevOver: null, currentOver: { over: 1, balls: [], emptySlots: 6, runs: 0 } };
  // Deduplicate by seq defensively so no ball can ever render twice
  const seen = new Set();
  const sameInnings = [];
  for (const b of balls) {
    if (b.cycleId !== match.cycleId || b.innings !== match.innings) continue;
    if (seen.has(b.seq)) continue;
    seen.add(b.seq);
    sameInnings.push(b);
  }
  sameInnings.sort((a, b) => a.seq - b.seq);
  const legalBalls = match.score?.legalBalls || 0;
  const currentOverNum = Math.min(20, Math.floor(legalBalls / 6) + 1);
  const currentBalls = sameInnings.filter((b) => b.over === currentOverNum);
  const legalInCurrent = currentBalls.filter((b) => b.isLegal).length;
  const emptySlots = Math.max(0, 6 - legalInCurrent);
  const currentRuns = currentBalls.reduce((sum, b) => sum + (b.runs || 0), 0);

  const prevOverNum = currentOverNum - 1;
  const prevBalls =
    prevOverNum >= 1 ? sameInnings.filter((b) => b.over === prevOverNum) : [];
  const prevRuns = prevBalls.reduce((sum, b) => sum + (b.runs || 0), 0);

  return {
    prevOver:
      prevBalls.length > 0
        ? { over: prevOverNum, balls: prevBalls, runs: prevRuns }
        : null,
    currentOver: {
      over: currentOverNum,
      balls: currentBalls,
      emptySlots,
      runs: currentRuns,
    },
  };
}

export function CricketBatIcon({ className = 'h-3.5 w-3.5' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-label="On strike"
      role="img"
      className={className}
    >
      <title>On strike</title>
      <path
        d="M17.5 3.5l3 3M14.5 6.5l3 3-8.8 8.8a2 2 0 01-2.8 0l-1.2-1.2a2 2 0 010-2.8L14.5 6.5z"
        fill="#f59e0b"
        stroke="#b45309"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M16 5l3-3" stroke="#78350f" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

export function CricketBallIcon({ className = 'h-3.5 w-3.5' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-label="Bowling"
      role="img"
      className={className}
    >
      <title>Bowling</title>
      <circle cx="12" cy="12" r="8.5" fill="#e11d48" stroke="#9f1239" strokeWidth="1.5" />
      <path
        d="M7.5 5.8c2.2 2.4 2.2 10 0 12.4M16.5 5.8c-2.2 2.4-2.2 10 0 12.4"
        stroke="#fff1f2"
        strokeWidth="1.3"
        strokeDasharray="1.8 1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * CREX-inspired live player figures + over-by-over ball strip on a crisp white card.
 */
export default function LiveMatchStrip({ match, balls }) {
  const playerMap = buildPlayerMap(match?.teams || []);
  const activeCard = (match?.scorecards || []).find((c) => c.innings === match?.innings);
  const strikerId = match?.inningsState?.strikerId;
  const nonStrikerId = match?.inningsState?.nonStrikerId;
  const bowlerId = match?.inningsState?.currentBowlerId;

  const findBatter = (id) =>
    activeCard?.batterStats?.find((b) => b.playerId === id) || { runs: 0, balls: 0 };
  const findBowler = (id) =>
    activeCard?.bowlerStats?.find((b) => b.playerId === id) || {
      wickets: 0,
      runs: 0,
      legalBalls: 0,
    };

  const striker = strikerId ? playerMap.get(strikerId) : null;
  const nonStriker = nonStrikerId ? playerMap.get(nonStrikerId) : null;
  const bowler = bowlerId ? playerMap.get(bowlerId) : null;

  const strikerStat = strikerId ? findBatter(strikerId) : null;
  const nonStrikerStat = nonStrikerId ? findBatter(nonStrikerId) : null;
  const bowlerStat = bowlerId ? findBowler(bowlerId) : null;

  const overStrip = buildOverStrip(balls, match);

  return (
    <section className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm">
      {/* Active batters & bowler row */}
      <div className="grid grid-cols-1 gap-3 border-b border-slate-100 pb-3.5 sm:grid-cols-3">
        {/* Striker */}
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-50 text-xs font-extrabold text-teal-700 ring-1 ring-teal-200">
            {striker ? striker.name.split(' ').map((w) => w[0]).join('').slice(0, 2) : '—'}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
              <span className="truncate">{striker?.name || 'Striker'}</span>
              <CricketBatIcon className="h-3.5 w-3.5 shrink-0" />
            </div>
            <div className="font-mono-num text-xs text-slate-600">
              <strong className="font-bold text-slate-900">{strikerStat?.runs ?? 0}</strong>{' '}
              <span className="text-slate-400">({strikerStat?.balls ?? 0})</span>
            </div>
          </div>
        </div>

        {/* Non-striker */}
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-600 ring-1 ring-slate-200">
            {nonStriker ? nonStriker.name.split(' ').map((w) => w[0]).join('').slice(0, 2) : '—'}
          </div>
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-slate-700">
              {nonStriker?.name || 'Non-striker'}
            </div>
            <div className="font-mono-num text-xs text-slate-600">
              <strong className="font-bold text-slate-900">{nonStrikerStat?.runs ?? 0}</strong>{' '}
              <span className="text-slate-400">({nonStrikerStat?.balls ?? 0})</span>
            </div>
          </div>
        </div>

        {/* Bowler */}
        <div className="flex items-center gap-2.5 sm:border-l sm:border-slate-100 sm:pl-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-50 text-xs font-extrabold text-rose-700 ring-1 ring-rose-200">
            {bowler ? bowler.name.split(' ').map((w) => w[0]).join('').slice(0, 2) : '—'}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
              <span className="truncate">{bowler?.name || 'Bowler'}</span>
              <CricketBallIcon className="h-3.5 w-3.5 shrink-0" />
            </div>
            <div className="font-mono-num text-xs text-slate-600">
              <strong className="font-bold text-rose-600">
                {bowlerStat?.wickets ?? 0}-{bowlerStat?.runs ?? 0}
              </strong>{' '}
              <span className="text-slate-400">({formatOvers(bowlerStat?.legalBalls)})</span>
            </div>
          </div>
        </div>
      </div>

      {/* Over-by-over ball strip (CREX style: Prev Over | Current Over + empty slots) */}
      <div
        className="scroll-slim mt-3 flex items-center gap-1.5 overflow-x-auto pb-0.5"
        aria-label={`Over ${overStrip.currentOver.over} deliveries`}
      >
        {overStrip.prevOver && (
          <div className="flex shrink-0 items-center gap-1 opacity-80">
            <span className="mr-0.5 whitespace-nowrap text-[11px] font-semibold text-slate-500">
              Over {overStrip.prevOver.over}
            </span>
            {overStrip.prevOver.balls.map((b) => {
              const chip = formatBallChip(b);
              return (
                <span
                  key={b.seq}
                  className={`font-mono-num flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] ring-1 ${chip.cls}`}
                >
                  {chip.label}
                </span>
              );
            })}
            <span className="font-mono-num ml-0.5 whitespace-nowrap text-[11px] font-bold text-slate-500">
              = {overStrip.prevOver.runs}
            </span>
            <span className="mx-1.5 h-4 w-px bg-slate-300" aria-hidden="true" />
          </div>
        )}

        <div className="flex shrink-0 items-center gap-1">
          <span className="mr-0.5 whitespace-nowrap text-[11px] font-bold text-teal-700">
            Over {overStrip.currentOver.over}
          </span>
          {overStrip.currentOver.balls.map((b) => {
            const chip = formatBallChip(b);
            return (
              <span
                key={b.seq}
                className={`font-mono-num flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] ring-1 ${chip.cls}`}
              >
                {chip.label}
              </span>
            );
          })}
          {Array.from({ length: overStrip.currentOver.emptySlots }).map((_, idx) => (
            <span
              key={`empty-${overStrip.currentOver.over}-${idx}`}
              aria-label="Upcoming ball"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-dashed border-slate-300 bg-slate-50"
            />
          ))}
          {overStrip.currentOver.balls.length > 0 && (
            <span className="font-mono-num ml-0.5 whitespace-nowrap text-[11px] font-bold text-teal-700">
              = {overStrip.currentOver.runs}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
