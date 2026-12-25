export function formatBallChip(ball) {
  if (ball.isWicket) {
    return {
      label: 'W',
      cls: 'bg-rose-600 text-white font-extrabold ring-rose-600/30',
    };
  }
  if (ball.kind === 'wide') {
    return {
      label: 'Wd',
      cls: 'bg-amber-50 text-amber-800 font-bold ring-amber-300',
    };
  }
  if (ball.kind === 'noball') {
    return {
      label: 'Nb',
      cls: 'bg-orange-50 text-orange-800 font-bold ring-orange-300',
    };
  }
  if (ball.runsBat === 6) {
    return {
      label: '6',
      cls: 'bg-teal-600 text-white font-extrabold ring-teal-600/30',
    };
  }
  if (ball.runsBat === 4) {
    return {
      label: '4',
      cls: 'bg-sky-600 text-white font-extrabold ring-sky-600/30',
    };
  }
  return {
    label: String(ball.runsBat),
    cls: 'bg-slate-100 text-slate-800 font-semibold ring-slate-300',
  };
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

const NAV_TABS = [
  { id: 'live', label: 'Live' },
  { id: 'scorecard', label: 'Scorecard' },
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'chat', label: 'Fan Chat' },
  { id: 'ask', label: 'Ask AI' },
];

export default function ScoreboardHeader({
  match,
  wsStatus,
  activeTab,
  onSelectTab,
  user,
  onOpenAuth,
  onLogout,
  onSimulateOne,
  simBusy,
}) {
  const teams = match?.teams || [];
  const team1 = teams[0];
  const team2 = teams[1];
  const scorecards = match?.scorecards || [];
  const inn1Card = scorecards.find((c) => c.innings === 1);
  const inn2Card = scorecards.find((c) => c.innings === 2);

  const isInn2 = match?.innings === 2;
  const activeScore = match?.score || { runs: 0, wickets: 0, overs: '0.0', runRate: 0, legalBalls: 0 };
  const freeHit = Boolean(match?.inningsState?.freeHit);

  const formatOvers = (legalBalls = 0) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;

  const leftScore = isInn2
    ? `${activeScore.runs}-${activeScore.wickets}`
    : inn1Card
    ? `${inn1Card.runs}-${inn1Card.wickets}`
    : `${activeScore.runs}-${activeScore.wickets}`;
  const leftOvers = isInn2
    ? activeScore.overs
    : inn1Card
    ? formatOvers(inn1Card.legalBalls)
    : activeScore.overs;

  const rightScore = isInn2 && inn1Card
    ? `${inn1Card.runs}-${inn1Card.wickets}`
    : inn2Card
    ? `${inn2Card.runs}-${inn2Card.wickets}`
    : null;
  const rightOvers = isInn2 && inn1Card
    ? formatOvers(inn1Card.legalBalls)
    : inn2Card
    ? formatOvers(inn2Card.legalBalls)
    : null;

  const leftTeam = isInn2 ? team2 : team1;
  const rightTeam = isInn2 ? team1 : team2;

  const remaining =
    isInn2 && match?.target != null ? Math.max(0, match.target - activeScore.runs) : null;
  const ballsLeft = isInn2 ? Math.max(0, 120 - (activeScore.legalBalls || 0)) : null;

  const statusMeta =
    wsStatus === 'live'
      ? { label: 'LIVE', dot: 'bg-emerald-400 animate-pulse-soft', badge: 'bg-emerald-500/20 text-emerald-300 ring-emerald-400/30' }
      : wsStatus === 'offline'
      ? { label: 'OFFLINE', dot: 'bg-rose-400', badge: 'bg-rose-500/20 text-rose-200 ring-rose-400/30' }
      : { label: 'SYNCING', dot: 'bg-amber-400 animate-pulse-soft', badge: 'bg-amber-500/20 text-amber-200 ring-amber-400/30' };

  return (
    <header className="sticky top-0 z-30 bg-[#0d1c2e] text-white shadow-md">
      {/* Row 1: Compact Navbar */}
      <div className="border-b border-white/10">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3 py-2.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-teal-400 to-emerald-500 text-xs font-black text-slate-950">
              KB
            </div>
            <button
              type="button"
              onClick={() => onSelectTab('live')}
              className="truncate text-sm font-extrabold tracking-tight text-white sm:text-base"
            >
              Krikbuzz Live
            </button>
            <span className="hidden rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-300 sm:inline">
              Simulated T20
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ring-1 ${statusMeta.badge}`}
              aria-label={`Connection status: ${statusMeta.label}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dot}`} />
              {statusMeta.label}
            </span>

            {user?.role === 'admin' && (
              <button
                type="button"
                onClick={onSimulateOne}
                disabled={simBusy}
                className="hidden rounded-lg bg-amber-500 px-2.5 py-1 text-xs font-bold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50 sm:inline-flex"
              >
                {simBusy ? 'Queuing…' : '+1 Ball'}
              </button>
            )}

            {user ? (
              <div className="flex items-center gap-2">
                <span className="hidden max-w-[120px] truncate text-xs font-medium text-slate-200 sm:inline">
                  {user.name}
                  {user.role === 'admin' && (
                    <span className="ml-1 rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-bold text-amber-300">
                      ADMIN
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={onLogout}
                  className="rounded-lg border border-white/20 bg-white/5 px-2.5 py-1 text-xs font-medium text-slate-100 transition hover:bg-white/15"
                >
                  Log out
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onOpenAuth}
                className="rounded-lg bg-teal-400 px-3 py-1 text-xs font-bold text-slate-950 transition hover:bg-teal-300"
              >
                Sign in
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Row 2: Compact CREX-style Match Hero Banner */}
      <div className="mx-auto max-w-7xl px-3 py-3 sm:px-5 sm:py-3.5" aria-live="polite" aria-atomic="false">
        <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-400">
          <span>
            {leftTeam?.shortName || 'AZR'} vs {rightTeam?.shortName || 'EMB'} · Match Cycle {match?.cycleId ?? 1} · Innings {match?.innings ?? 1}
          </span>
          <span className="font-mono-num font-semibold text-teal-300">
            CRR {Number(activeScore.runRate || 0).toFixed(2)}
            {freeHit && (
              <span className="ml-2 rounded bg-amber-400 px-1.5 py-0.5 text-[10px] font-extrabold uppercase text-slate-950">
                Free Hit
              </span>
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Left: Batting team */}
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-extrabold text-white shadow-sm ring-2 ring-white/20 sm:h-10 sm:w-10"
              style={{ backgroundColor: leftTeam?.color || '#0d9488' }}
            >
              {leftTeam?.shortName || 'AZR'}
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-300">{leftTeam?.name || 'Azure Strikers'}</div>
              <div className="flex items-baseline gap-1.5">
                <span className="font-mono-num text-xl font-extrabold tracking-tight text-white sm:text-2xl">
                  {leftScore}
                </span>
                <span className="font-mono-num text-xs text-slate-300">({leftOvers})</span>
              </div>
            </div>
          </div>

          {/* Center: Match situation / result */}
          <div className="order-3 w-full text-center sm:order-2 sm:w-auto">
            {match?.status === 'cycle_break' && match?.lastResult ? (
              <span className="inline-block rounded-full bg-amber-400/15 px-3 py-1 text-xs font-bold text-amber-300 ring-1 ring-amber-400/30 sm:text-sm">
                {match.lastResult}
              </span>
            ) : match?.status === 'innings_break' ? (
              <span className="inline-block rounded-full bg-teal-400/15 px-3 py-1 text-xs font-bold text-teal-200 ring-1 ring-teal-400/30 sm:text-sm">
                Innings Break · Target {match.target}
              </span>
            ) : remaining !== null ? (
              <span className="text-xs font-bold text-amber-300 sm:text-sm">
                Need {remaining} run{remaining === 1 ? '' : 's'} off {ballsLeft} ball{ballsLeft === 1 ? '' : 's'}
              </span>
            ) : (
              <span className="text-xs font-medium text-slate-300">
                1st Innings in progress · 20 overs
              </span>
            )}
          </div>

          {/* Right: Bowling / 1st innings team */}
          <div className="order-2 flex items-center gap-2.5 text-right sm:order-3">
            <div>
              <div className="text-xs font-semibold text-slate-300">{rightTeam?.name || 'Ember Titans'}</div>
              {rightScore ? (
                <div className="flex items-baseline justify-end gap-1.5">
                  <span className="font-mono-num text-xs text-slate-400">({rightOvers})</span>
                  <span className="font-mono-num text-lg font-bold text-slate-100 sm:text-xl">
                    {rightScore}
                  </span>
                </div>
              ) : (
                <div className="text-[11px] text-slate-400">Bowling</div>
              )}
            </div>
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-extrabold text-white shadow-sm ring-2 ring-white/20 sm:h-10 sm:w-10"
              style={{ backgroundColor: rightTeam?.color || '#d97706' }}
            >
              {rightTeam?.shortName || 'EMB'}
            </div>
          </div>
        </div>
      </div>

      {/* Row 3: Clean Sub-Nav Tabs (CREX-style underline) */}
      <nav aria-label="Match centre sections" className="border-t border-white/10 bg-[#12253c]">
        <div className="scroll-slim mx-auto flex max-w-7xl overflow-x-auto px-2 sm:px-4">
          {NAV_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className={`relative shrink-0 px-2.5 py-2.5 text-[11px] font-semibold transition sm:px-5 sm:text-[13px] ${
                  active ? 'text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                {tab.label}
                {active && (
                  <span className="absolute bottom-0 left-2 right-2 h-[3px] rounded-t-full bg-rose-500" />
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </header>
  );
}
