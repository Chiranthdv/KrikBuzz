/**
 * Deterministic Projected Score / Chase Required Rate card (CREX-style, zero LLM calls).
 */
export default function ProjectedScoreCard({ match }) {
  const score = match?.score;
  if (!score) return null;

  const runs = score.runs || 0;
  const legalBalls = score.legalBalls || 0;
  const crr = Number(score.runRate || 0);

  if (match.innings === 2 && match.target != null) {
    const remaining = Math.max(0, match.target - runs);
    const ballsLeft = Math.max(0, 120 - legalBalls);
    const rrr = ballsLeft > 0 ? ((remaining * 6) / ballsLeft).toFixed(2) : '0.00';
    const progress = Math.min(100, Math.round((runs / Math.max(1, match.target)) * 100));

    return (
      <section className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm">
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Chase Tracker</h2>
          <span className="font-mono-num text-[11px] font-semibold text-slate-500">
            Target {match.target}
          </span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-gradient-to-r from-teal-500 to-emerald-500 transition-all duration-300"
            style={{ width: `${progress}%` }}
          />
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-slate-50 p-2">
            <div className="text-[10px] font-semibold uppercase text-slate-500">Need</div>
            <div className="font-mono-num text-sm font-extrabold text-slate-900">{remaining}</div>
          </div>
          <div className="rounded-xl bg-slate-50 p-2">
            <div className="text-[10px] font-semibold uppercase text-slate-500">Balls Left</div>
            <div className="font-mono-num text-sm font-extrabold text-slate-900">{ballsLeft}</div>
          </div>
          <div className="rounded-xl bg-amber-50 p-2">
            <div className="text-[10px] font-semibold uppercase text-amber-700">Req RR</div>
            <div className="font-mono-num text-sm font-extrabold text-amber-700">{rrr}</div>
          </div>
        </div>
      </section>
    );
  }

  const projectAt = (targetOver, rate) => {
    const targetBalls = targetOver * 6;
    if (legalBalls >= targetBalls) return runs;
    const remBalls = targetBalls - legalBalls;
    return Math.round(runs + (remBalls * rate) / 6);
  };

  const rates = [
    { label: `${crr.toFixed(2)}*`, rate: crr },
    { label: '7.00', rate: 7 },
    { label: '8.00', rate: 8 },
    { label: '9.00', rate: 9 },
  ];

  return (
    <section className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm">
      <div className="mb-2.5 flex items-baseline justify-between">
        <h2 className="text-sm font-bold text-slate-900">Projected Score</h2>
        <span className="text-[11px] text-slate-500">as per RR</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-center text-xs">
          <thead>
            <tr className="bg-slate-100 text-[11px] font-semibold text-slate-600">
              <th className="rounded-l-lg py-1.5 pl-2.5 text-left">Run Rate</th>
              {rates.map((r, i) => (
                <th
                  key={r.label}
                  className={`font-mono-num py-1.5 ${i === rates.length - 1 ? 'rounded-r-lg pr-2' : ''}`}
                >
                  {r.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            <tr>
              <td className="py-2 pl-2.5 text-left font-medium text-slate-600">6 Overs</td>
              {rates.map((r) => (
                <td key={`6-${r.label}`} className="font-mono-num py-2 font-bold text-slate-900">
                  {projectAt(6, r.rate)}
                </td>
              ))}
            </tr>
            <tr>
              <td className="py-2 pl-2.5 text-left font-medium text-slate-600">20 Overs</td>
              {rates.map((r) => (
                <td key={`20-${r.label}`} className="font-mono-num py-2 font-bold text-slate-900">
                  {projectAt(20, r.rate)}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}
