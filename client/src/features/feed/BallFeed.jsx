import { buildPlayerMap, formatBallChip } from '../scoreboard/ScoreboardHeader.jsx';

export default function BallFeed({ match, balls, summaries, onLoadOlder, loadingOlder }) {
  const playerMap = buildPlayerMap(match?.teams || []);
  const ordered = [...balls].reverse(); // Newest-first visual presentation

  return (
    <section className="space-y-3" aria-label="Live ball-by-ball feed">
      {/* G2 Innings Summary cards */}
      {summaries.length > 0 && (
        <div className="space-y-2">
          {summaries.slice(-2).reverse().map((s) => (
            <div
              key={`${s.cycleId}-${s.innings}`}
              className="animate-pop-in rounded-2xl border border-teal-500/30 bg-teal-950/25 p-3.5"
            >
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-teal-300">
                  Innings {s.innings} Summary · Cycle {s.cycleId}
                </h3>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-300">
                  {s.source === 'ai' ? 'AI' : 'Fallback'}
                </span>
              </div>
              <ul className="space-y-1 text-xs text-slate-200">
                {s.highlights.map((h, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="text-teal-400">•</span>
                    <span>{h}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between px-1">
        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">
          Ball-by-Ball Commentary ({ordered.length})
        </h2>
        <button
          type="button"
          onClick={onLoadOlder}
          disabled={loadingOlder}
          className="text-xs font-medium text-teal-400 transition hover:text-teal-300 disabled:opacity-50"
        >
          {loadingOlder ? 'Loading…' : 'Sync history'}
        </button>
      </div>

      {ordered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-[#0d1422] p-8 text-center">
          <p className="text-sm font-medium text-slate-300">Waiting for the next delivery…</p>
          <p className="mt-1 text-xs text-slate-500">
            Deliveries commit to MongoDB before broadcasting via native WebSocket.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {ordered.map((ball, idx) => {
            const chip = formatBallChip(ball);
            const batter = playerMap.get(ball.batterId)?.name || ball.batterId;
            const bowler = playerMap.get(ball.bowlerId)?.name || ball.bowlerId;
            const commentary = ball.commentary;

            return (
              <article
                key={ball.seq}
                className={`rounded-2xl border border-slate-800/80 bg-[#0d1422] p-3.5 transition ${
                  idx === 0 ? 'animate-pop-in border-slate-700/90 shadow-lg shadow-slate-950/50' : ''
                }`}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`font-mono-num flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm ring-1 ${chip.cls}`}
                  >
                    {chip.label}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-num text-xs font-bold text-slate-200" title="1-based over and legal ball slot">
                          Ov {ball.over}·B{ball.ball}
                        </span>
                        <span className="text-xs font-medium text-slate-300">
                          {bowler} to {batter}
                        </span>
                        {ball.isFreeHit && (
                          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-300">
                            Free Hit
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="font-mono-num text-[11px] font-semibold text-teal-300">
                          {ball.scoreAfter?.runs}/{ball.scoreAfter?.wickets} ({ball.scoreAfter?.overs})
                        </span>
                        <span className="font-mono-num text-[10px] text-slate-500">
                          #{ball.seq}
                        </span>
                      </div>
                    </div>

                    <div className="mt-1.5 flex items-start justify-between gap-2">
                      {commentary?.text ? (
                        <p className="text-xs leading-relaxed text-slate-300">{commentary.text}</p>
                      ) : (
                        <p className="text-xs italic text-slate-500">
                          Generating commentary…
                        </p>
                      )}

                      {commentary?.source && (
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider ${
                            commentary.source === 'ai'
                              ? 'bg-teal-500/15 text-teal-300'
                              : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {commentary.source === 'ai' ? 'AI' : 'Fallback'}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
