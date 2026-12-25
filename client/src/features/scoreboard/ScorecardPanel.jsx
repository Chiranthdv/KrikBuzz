import { useState } from 'react';
import { buildPlayerMap } from './ScoreboardHeader.jsx';
import { CricketBallIcon, CricketBatIcon } from './LiveMatchStrip.jsx';

function formatOvers(legalBalls) {
  const safe = Math.max(0, Math.floor(legalBalls || 0));
  return `${Math.floor(safe / 6)}.${safe % 6}`;
}

export default function ScorecardPanel({ match, scorecardAsOfSeq = null }) {
  const [selectedInnings, setSelectedInnings] = useState(match?.innings || 1);
  const scorecards = match?.scorecards || [];
  const playerMap = buildPlayerMap(match?.teams || []);
  const teamMap = new Map((match?.teams || []).map((t) => [t.id, t]));
  const activeStrikerId = match?.inningsState?.strikerId;

  const currentCard =
    scorecards.find((sc) => sc.innings === selectedInnings) ||
    scorecards[scorecards.length - 1] ||
    null;

  return (
    <section className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-slate-900">Scorecard</h2>
          <p className="text-xs text-slate-500">
            Cycle {match?.cycleId ?? 1} · authoritative snapshot as of ball #{scorecardAsOfSeq ?? match?.lastSeq ?? 0}
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5">
          {[1, 2].map((inn) => (
            <button
              key={inn}
              type="button"
              onClick={() => setSelectedInnings(inn)}
              className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                (currentCard?.innings || selectedInnings) === inn
                  ? 'bg-[#0d1c2e] text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Innings {inn}
            </button>
          ))}
        </div>
      </div>

      {!currentCard ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-500">
          No scorecard statistics recorded for this innings yet.
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-slate-50 px-4 py-2.5 ring-1 ring-slate-200/80">
            <span className="text-sm font-bold text-slate-900">
              {teamMap.get(currentCard.battingTeamId)?.name || currentCard.battingTeamId}
            </span>
            <span className="font-mono-num text-sm font-bold text-teal-700">
              {currentCard.runs}-{currentCard.wickets} ({formatOvers(currentCard.legalBalls)} ov · {currentCard.extras} ext)
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[320px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="py-2 pr-2 font-semibold">Batter</th>
                  <th className="px-2 py-2 text-right font-semibold">R</th>
                  <th className="px-2 py-2 text-right font-semibold">B</th>
                  <th className="px-2 py-2 text-right font-semibold">4s</th>
                  <th className="px-2 py-2 text-right font-semibold">6s</th>
                  <th className="py-2 pl-2 text-right font-semibold">SR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(currentCard.batterStats || []).map((b) => {
                  const p = playerMap.get(b.playerId);
                  const sr = b.balls > 0 ? ((b.runs / b.balls) * 100).toFixed(1) : '0.0';
                  const isStriker =
                    b.playerId === activeStrikerId &&
                    currentCard.status === 'in_progress' &&
                    !b.out;
                  return (
                    <tr key={b.playerId} className={isStriker ? 'bg-teal-50/50' : ''}>
                      <td className="py-2.5 pr-2 font-semibold text-slate-800">
                        <span className="inline-flex items-center gap-1.5">
                          <span>{p?.name || b.playerId}</span>
                          {isStriker && <CricketBatIcon className="h-3.5 w-3.5 shrink-0" />}
                          {b.out && <span className="text-[10px] font-medium text-rose-600">out</span>}
                        </span>
                      </td>
                      <td className="font-mono-num px-2 py-2.5 text-right font-bold text-slate-900">{b.runs}</td>
                      <td className="font-mono-num px-2 py-2.5 text-right text-slate-500">{b.balls}</td>
                      <td className="font-mono-num px-2 py-2.5 text-right text-slate-500">{b.fours}</td>
                      <td className="font-mono-num px-2 py-2.5 text-right text-slate-500">{b.sixes}</td>
                      <td className="font-mono-num py-2.5 pl-2 text-right text-slate-600">{sr}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[320px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="py-2 pr-2 font-semibold">Bowler</th>
                  <th className="px-2 py-2 text-right font-semibold">O</th>
                  <th className="px-2 py-2 text-right font-semibold">R</th>
                  <th className="px-2 py-2 text-right font-semibold">W</th>
                  <th className="py-2 pl-2 text-right font-semibold">Econ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(currentCard.bowlerStats || []).map((bw) => {
                  const p = playerMap.get(bw.playerId);
                  const isCurrentBowler =
                    bw.playerId === match?.inningsState?.currentBowlerId &&
                    currentCard.status === 'in_progress';
                  const econ =
                    bw.legalBalls > 0 ? ((bw.runs * 6) / bw.legalBalls).toFixed(2) : '0.00';
                  return (
                    <tr key={bw.playerId} className={isCurrentBowler ? 'bg-rose-50/40' : ''}>
                      <td className="py-2.5 pr-2 font-semibold text-slate-800">
                        <span className="inline-flex items-center gap-1.5">
                          <span>{p?.name || bw.playerId}</span>
                          {isCurrentBowler && <CricketBallIcon className="h-3.5 w-3.5 shrink-0" />}
                        </span>
                      </td>
                      <td className="font-mono-num px-2 py-2.5 text-right text-slate-600">
                        {formatOvers(bw.legalBalls)}
                      </td>
                      <td className="font-mono-num px-2 py-2.5 text-right text-slate-600">{bw.runs}</td>
                      <td className="font-mono-num px-2 py-2.5 text-right font-bold text-rose-600">
                        {bw.wickets}
                      </td>
                      <td className="font-mono-num py-2.5 pl-2 text-right text-slate-500">{econ}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
