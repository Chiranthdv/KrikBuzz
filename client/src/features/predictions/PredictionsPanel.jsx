import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';

const BUCKETS = [
  { value: '0-5', label: '0–5', hint: 'Tight' },
  { value: '6-10', label: '6–10', hint: 'Par' },
  { value: '11+', label: '11+', hint: 'Big' },
];

export default function PredictionsPanel({
  match,
  user,
  token,
  leaderboard,
  myPredictions,
  onPredictionCreated,
  onOpenAuth,
  onAuthExpired,
  showLeaderboard = true,
  compactLeaderboard = false,
  onViewAllLeaderboard = null,
}) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const windowInfo = match?.predictionWindow;
  const isOpen = Boolean(windowInfo?.open);
  const windowKey = windowInfo ? `${windowInfo.cycleId}:${windowInfo.innings}:${windowInfo.over}` : '';

  useEffect(() => {
    setNotice(null);
    setError(null);
  }, [windowKey, user?.id, token]);

  const alreadySubmitted = Boolean(
    windowInfo &&
      myPredictions.some(
        (p) =>
          p.cycleId === windowInfo.cycleId &&
          p.innings === windowInfo.innings &&
          p.over === windowInfo.over
      )
  );

  const cycleRolloverNotice =
    windowInfo && match && windowInfo.cycleId !== match.cycleId;

  async function handlePredict(bucket) {
    if (!user || !token) {
      onOpenAuth();
      return;
    }
    if (!windowInfo || !isOpen) return;
    setError(null);
    setNotice(null);
    setSubmitting(true);

    try {
      const { data } = await api.submitPrediction(
        match.id,
        {
          innings: windowInfo.innings,
          over: windowInfo.over,
          bucket,
          cycleId: windowInfo.cycleId,
        },
        token
      );
      onPredictionCreated(data.prediction);
      setNotice(
        `Locked in "${bucket}" for Cycle ${windowInfo.cycleId}, Inn ${windowInfo.innings}, Over ${windowInfo.over}.`
      );
    } catch (err) {
      if (err.status === 401) {
        if (onAuthExpired) onAuthExpired('Your session expired. Please sign in again.');
        return;
      }
      setError(err.message || 'Could not submit prediction');
    } finally {
      setSubmitting(false);
    }
  }

  const displayedBoard = compactLeaderboard ? leaderboard.slice(0, 5) : leaderboard.slice(0, 25);

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Predict Next Over</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {windowInfo
                ? `Cycle ${windowInfo.cycleId} · Inn ${windowInfo.innings} · Over ${windowInfo.over}`
                : 'Loading window…'}
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ring-1 ${
              isOpen
                ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                : 'bg-amber-50 text-amber-700 ring-amber-200'
            }`}
          >
            {isOpen ? 'Open' : 'Locked'}
          </span>
        </div>

        {cycleRolloverNotice && (
          <p className="mt-2 rounded-lg bg-teal-50 px-2.5 py-1.5 text-[11px] text-teal-800 ring-1 ring-teal-200">
            New match cycle #{windowInfo.cycleId} starts next ball. Final score stays visible above.
          </p>
        )}

        <div className="mt-3 grid grid-cols-3 gap-2">
          {BUCKETS.map((b) => (
            <button
              key={b.value}
              type="button"
              disabled={!isOpen || alreadySubmitted || submitting}
              onClick={() => handlePredict(b.value)}
              className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-2 py-2.5 text-center transition hover:border-teal-500 hover:bg-teal-50 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span className="font-mono-num text-sm font-extrabold text-slate-900">{b.label}</span>
              <span className="text-[10px] font-medium text-slate-500">{b.hint}</span>
            </button>
          ))}
        </div>

        <p className="mt-2 text-[11px] text-slate-500">
          Exact: <strong className="text-slate-700">10 pts</strong> · Adjacent:{' '}
          <strong className="text-slate-700">3 pts</strong> · Locks on first ball.
        </p>

        {!user && (
          <button
            type="button"
            onClick={onOpenAuth}
            className="mt-2.5 w-full rounded-xl bg-[#0d1c2e] py-2 text-xs font-semibold text-white transition hover:bg-slate-800"
          >
            Sign in to predict
          </button>
        )}

        {alreadySubmitted && (
          <p className="mt-2 rounded-lg bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800">
            Prediction saved — scoring after over completes.
          </p>
        )}

        {notice && (
          <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-1.5 text-xs text-emerald-800">
            {notice}
          </p>
        )}

        {error && (
          <p
            role="alert"
            className="mt-2 rounded-lg bg-rose-50 px-3 py-1.5 text-xs text-rose-700 ring-1 ring-rose-200"
          >
            {error}
          </p>
        )}

        {user && myPredictions.length > 0 && (
          <div className="mt-3 border-t border-slate-100 pt-2.5">
            <h3 className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Your Recent Picks
            </h3>
            <ul className="space-y-1 text-xs">
              {myPredictions.slice(0, 3).map((p) => (
                <li
                  key={p.id}
                  className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5"
                >
                  <span className="text-slate-600">
                    C{p.cycleId} I{p.innings} Ov {p.over} ·{' '}
                    <strong className="font-mono-num text-slate-900">{p.bucket}</strong>
                  </span>
                  {p.status === 'pending' ? (
                    <span className="text-[11px] font-semibold text-amber-600">Pending</span>
                  ) : p.status === 'void' ? (
                    <span className="text-[11px] text-slate-400">Void (0)</span>
                  ) : (
                    <span className="font-mono-num font-bold text-teal-700">
                      {p.actualRuns}r → +{p.points}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {showLeaderboard && (
        <section className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Live Leaderboard</h2>
            <span className="text-[11px] text-slate-500">Cycle {match?.cycleId ?? 1}</span>
          </div>

          {displayedBoard.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-5 text-center text-xs text-slate-500">
              No scored predictions in this cycle yet.
            </div>
          ) : (
            <ol className="space-y-1.5">
              {displayedBoard.map((entry) => {
                const isMe = user && entry.userId === user.id;
                return (
                  <li
                    key={entry.userId}
                    className={`flex items-center justify-between rounded-xl px-3 py-2 text-xs ${
                      isMe
                        ? 'bg-teal-50 font-semibold text-teal-900 ring-1 ring-teal-300'
                        : 'bg-slate-50 text-slate-700'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="font-mono-num w-5 text-center font-bold text-amber-600">
                        #{entry.rank}
                      </span>
                      <span className="truncate">
                        {entry.name}
                        {isMe && <span className="ml-1 text-[10px] text-teal-700">(you)</span>}
                      </span>
                    </div>
                    <span className="font-mono-num font-bold text-slate-900">
                      {entry.points} pts
                    </span>
                  </li>
                );
              })}
            </ol>
          )}

          {compactLeaderboard && onViewAllLeaderboard && leaderboard.length > 5 && (
            <button
              type="button"
              onClick={onViewAllLeaderboard}
              className="mt-2.5 w-full text-center text-xs font-semibold text-teal-700 hover:underline"
            >
              View full leaderboard →
            </button>
          )}
        </section>
      )}
    </div>
  );
}
