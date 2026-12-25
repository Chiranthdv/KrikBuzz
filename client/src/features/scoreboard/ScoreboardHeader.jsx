export function formatBallChip(ball) {
  if (ball.isWicket) return { label: 'W', cls: 'bg-amber-500 text-slate-950 font-extrabold ring-amber-400/50' };
  if (ball.kind === 'wide') return { label: 'Wd', cls: 'bg-slate-700 text-amber-200 font-bold ring-slate-500/40' };
  if (ball.kind === 'noball') return { label: 'Nb', cls: 'bg-slate-700 text-rose-200 font-bold ring-slate-500/40' };
  if (ball.runsBat === 6) return { label: '6', cls: 'bg-teal-400 text-slate-950 font-extrabold ring-teal-300/60' };
  if (ball.runsBat === 4) return { label: '4', cls: 'bg-teal-600 text-white font-extrabold ring-teal-400/50' };
  return { label: String(ball.runsBat), cls: 'bg-slate-800 text-slate-200 font-semibold ring-slate-600/40' };
}

export function buildPlayerMap(teams = []) {
  const map = new Map();
  for (const t of teams) {
    for (const p of t.roster || []) {
      map.set(p.id, { ...p, teamShortName: t.shortName, teamName: t.name });
    }
  }
  return map;
}

/**
 * Group recent deliveries into CREX / Cricbuzz-style overs:
 * - Shows previous completed over (when available in the same cycle & innings)
 * - Separated by `/`
 * - Current over shows bowled deliveries + empty dashed slots for remaining legal balls
 */
function buildOverStrip(balls = [], match) {
  if (!match) return { prevOver: null, currentOver: { over: 1, balls: [], emptySlots: 6 } };
  const cycleId = match.cycleId;
  const innings = match.innings;
  const sameInnings = balls.filter((b) => b.cycleId === cycleId && b.innings === innings);

  const legalBalls = match.score?.legalBalls || 0;
  // Active over is floor(legalBalls / 6) + 1 (clamped to 20)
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
    prevOver: prevBalls.length > 0 ? { over: prevOverNum, balls: prevBalls, runs: prevRuns } : null,
    currentOver: { over: currentOverNum, balls: currentBalls, emptySlots, runs: currentRuns },
  };
}

export default function ScoreboardHeader({
  match,
  balls,
  wsStatus,
  user,
  onOpenAuth,
  onLogout,
  onSimulateOne,
  simBusy,
}) {
  const teams = match?.teams || [];
  const battingTeam = match?.innings === 2 ? teams[1] : teams[0];
  const bowlingTeam = match?.innings === 2 ? teams[0] : teams[1];
  const playerMap = buildPlayerMap(teams);
  const overStrip = buildOverStrip(balls, match);
  const score = match?.score || { runs: 0, wickets: 0, overs: '0.0', runRate: 0 };
  const freeHit = Boolean(match?.inningsState?.freeHit);
  const striker = playerMap.get(match?.inningsState?.strikerId);
  const bowler = playerMap.get(match?.inningsState?.currentBowlerId);

  const statusMeta =
    wsStatus === 'live'
      ? { label: 'LIVE', dot: 'bg-teal-400 animate-pulse-soft', badge: 'border-teal-500/40 bg-teal-500/10 text-teal-300' }
      : wsStatus === 'offline'
      ? { label: 'OFFLINE', dot: 'bg-rose-500', badge: 'border-rose-500/40 bg-rose-500/10 text-rose-300' }
      : { label: 'RECONNECTING', dot: 'bg-amber-400 animate-pulse-soft', badge: 'border-amber-500/40 bg-amber-500/10 text-amber-300' };

  const remaining =
    match?.target != null && match?.innings === 2
      ? Math.max(0, match.target - score.runs)
      : null;

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#080d17]/95 backdrop-blur-md">
      {/* Top utility bar */}
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-2 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-teal-400 to-emerald-600 text-xs font-black text-slate-950 shadow-sm shadow-teal-500/20">
            KB
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-sm font-bold tracking-tight text-white">
                Krikbuzz Live
              </span>
              <span className="shrink-0 rounded border border-slate-700 bg-slate-800/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-300">
                <span className="hidden sm:inline">Simulated</span>
                <span className="sm:hidden">Demo</span>
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${statusMeta.badge}`}
            aria-label={`Connection status: ${statusMeta.label}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dot}`} />
            {wsStatus === 'reconnecting' ? (
              <>
                <span className="hidden sm:inline">RECONNECTING</span>
                <span className="sm:hidden">SYNCING</span>
              </>
            ) : (
              statusMeta.label
            )}
          </span>

          {user?.role === 'admin' && (
            <button
              type="button"
              onClick={onSimulateOne}
              disabled={simBusy}
              className="hidden rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50 sm:inline-flex"
            >
              {simBusy ? 'Queuing…' : '+1 Ball'}
            </button>
          )}

          {user ? (
            <div className="flex items-center gap-2">
              <span className="hidden max-w-[110px] truncate text-xs font-medium text-slate-300 sm:inline">
                {user.name}
                {user.role === 'admin' && (
                  <span className="ml-1 text-[10px] font-bold text-amber-400">ADMIN</span>
                )}
              </span>
              <button
                type="button"
                onClick={onLogout}
                className="rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
              >
                Log out
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="rounded-lg bg-teal-500 px-3 py-1 text-xs font-bold text-slate-950 transition hover:bg-teal-400"
            >
              Sign in
            </button>
          )}
        </div>
      </div>

      {/* Authoritative sticky scoreboard strip */}
      <div className="border-t border-slate-800/70 bg-gradient-to-r from-[#0d1526] via-[#0f172a] to-[#0d1526] overflow-x-hidden">
        <div
          className="mx-auto flex max-w-7xl flex-col gap-2 px-3 py-2.5 md:flex-row md:flex-wrap md:items-center md:justify-between sm:px-5"
          aria-live="polite"
          aria-atomic="false"
        >
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 md:justify-start">
            {/* Teams + score */}
            <div className="flex items-center gap-3">
              <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: battingTeam?.color || '#14b8a6' }}
                />
                <span className="text-sm font-extrabold tracking-tight text-white">
                  {battingTeam?.shortName || 'AZR'}
                </span>
                <span className="text-xs text-slate-500">vs</span>
                <span className="text-xs font-semibold text-slate-400">
                  {bowlingTeam?.shortName || 'EMB'}
                </span>
              </div>

              <div className="flex shrink-0 items-baseline gap-2 whitespace-nowrap">
                <span className="font-mono-num text-2xl font-bold tracking-tight text-white sm:text-3xl">
                  {score.runs}/{score.wickets}
                </span>
                <span className="font-mono-num text-xs font-medium text-slate-300 sm:text-sm">
                  ({score.overs})
                </span>
              </div>
            </div>

            {/* Compact RR + Cycle pills */}
            <div className="flex flex-col items-end whitespace-nowrap md:items-start">
              <div className="flex items-center gap-1.5">
                <span className="font-mono-num text-xs font-semibold text-teal-300">
                  RR {Number(score.runRate || 0).toFixed(2)}
                </span>
                {freeHit && (
                  <span className="rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-extrabold uppercase text-slate-950">
                    Free Hit
                  </span>
                )}
              </div>
              <span className="text-[11px] text-slate-400">
                Cycle {match?.cycleId ?? 1} · Innings {match?.innings ?? 1}
              </span>
            </div>
          </div>

          {/* Right side: target/result + CREX-style over-by-over ball strip */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 md:justify-end">
            <div className="min-w-0 text-[11px] text-slate-300">
              {match?.status === 'cycle_break' && match?.lastResult ? (
                <span className="font-semibold text-amber-300">{match.lastResult}</span>
              ) : match?.status === 'innings_break' ? (
                <span className="font-semibold text-teal-300">
                  Innings break · Target {match.target}
                </span>
              ) : remaining !== null ? (
                <span>
                  Target <strong className="font-mono-num text-white">{match.target}</strong> · Need{' '}
                  <strong className="font-mono-num text-teal-300">{remaining}</strong>
                </span>
              ) : (
                <span className="truncate text-slate-400">
                  {striker ? `${striker.name}*` : '—'}
                  {bowler ? ` · ${bowler.name}` : ''}
                </span>
              )}
            </div>

            <div
              className="flex max-w-full items-center gap-1.5 overflow-x-auto scroll-slim py-0.5"
              aria-label={`Over ${overStrip.currentOver.over} deliveries`}
            >
              {/* Previous completed over (shown on tablet/desktop separated by '/') */}
              {overStrip.prevOver && (
                <div
                  className="hidden items-center gap-1 opacity-75 sm:flex"
                  title={`Over ${overStrip.prevOver.over} completed (${overStrip.prevOver.runs} runs)`}
                >
                  <span className="mr-0.5 whitespace-nowrap text-[10px] font-semibold text-slate-400">
                    Ov {overStrip.prevOver.over}
                  </span>
                  {overStrip.prevOver.balls.map((b) => {
                    const chip = formatBallChip(b);
                    return (
                      <span
                        key={b.seq}
                        className={`font-mono-num flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[10px] ring-1 ${chip.cls}`}
                      >
                        {chip.label}
                      </span>
                    );
                  })}
                  <span className="font-mono-num ml-0.5 rounded bg-slate-800/90 px-1 py-0.5 text-[10px] font-bold text-slate-300">
                    ={overStrip.prevOver.runs}
                  </span>
                  <span className="mx-1.5 select-none text-sm font-bold text-slate-600" aria-hidden="true">
                    /
                  </span>
                </div>
              )}

              {/* Current active over: bowled deliveries + empty dashed slots */}
              <div
                className="flex shrink-0 items-center gap-1"
                title={`Over ${overStrip.currentOver.over} in progress (${overStrip.currentOver.runs} runs)`}
              >
                <span className="mr-0.5 whitespace-nowrap text-[10px] font-bold text-teal-400">
                  Ov {overStrip.currentOver.over}
                </span>
                {overStrip.currentOver.balls.map((b) => {
                  const chip = formatBallChip(b);
                  return (
                    <span
                      key={b.seq}
                      className={`font-mono-num flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[11px] ring-1 ${chip.cls}`}
                    >
                      {chip.label}
                    </span>
                  );
                })}
                {Array.from({ length: overStrip.currentOver.emptySlots }).map((_, idx) => (
                  <span
                    key={`empty-${overStrip.currentOver.over}-${idx}`}
                    aria-label="Upcoming ball"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-dashed border-slate-700/90 bg-slate-900/50"
                  />
                ))}
                {overStrip.currentOver.balls.length > 0 && (
                  <span className="font-mono-num ml-0.5 rounded bg-teal-500/15 px-1.5 py-0.5 text-[10px] font-bold text-teal-300">
                    ={overStrip.currentOver.runs}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
