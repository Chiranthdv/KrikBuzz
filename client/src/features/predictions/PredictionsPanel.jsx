import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';

const BUCKETS = [
  { value: '0-5', label: '0–5', hint: 'Tight over' },
  { value: '6-10', label: '6–10', hint: 'Par over' },
  { value: '11+', label: '11+', hint: 'Big over' },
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
}) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const windowInfo = match?.predictionWindow;
  const isOpen = Boolean(windowInfo?.open);
  const windowKey = windowInfo ? `${windowInfo.cycleId}:${windowInfo.innings}:${windowInfo.over}` : '';

  // Clear previous over's confirmation/error banner when a new over window opens or user changes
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

  return (
    <div className="space-y-4">
      {/* Prediction card */}
      <section className="rounded-2xl border border-slate-800/80 bg-[#0d1422] p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-white">Predict Next Over Runs</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {windowInfo
                ? `Cycle ${windowInfo.cycleId} · Inn ${windowInfo.innings} · Over ${windowInfo.over}`
                : 'Loading window…'}
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
              isOpen
                ? 'border-teal-500/40 bg-teal-500/15 text-teal-300'
                : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
            }`}
          >
            {isOpen ? 'Open' : 'Locked'}
          </span>
        </div>

        {cycleRolloverNotice && (
          <p className="mt-2 rounded-lg border border-teal-500/30 bg-teal-500/10 px-2.5 py-1.5 text-[11px] text-teal-200">
            New match cycle #{windowInfo.cycleId} opens next delivery. Terminal score from cycle #{match.cycleId} remains visible above.
          </p>
        )}

        <div className="mt-3 grid grid-cols-3 gap-2">
          {BUCKETS.map((b) => (
            <button
              key={b.value}
              type="button"
              disabled={!isOpen || alreadySubmitted || submitting}
              onClick={() => handlePredict(b.value)}
              className="flex flex-col items-center justify-center rounded-xl border border-slate-700 bg-slate-900/80 px-2 py-3 text-center transition hover:border-teal-400 hover:bg-teal-500/10 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span className="font-mono-num text-sm font-extrabold text-white">{b.label}</span>
              <span className="mt-0.5 text-[10px] text-slate-400">{b.hint}</span>
            </button>
          ))}
        </div>

        <p className="mt-2.5 text-[11px] text-slate-500">
          Exact: <strong className="text-slate-300">10 pts</strong> · Adjacent:{' '}
          <strong className="text-slate-300">3 pts</strong> · Unfinished overs void (0 pts).
          Locks atomically on first delivery.
        </p>

        {!user && (
          <button
            type="button"
            onClick={onOpenAuth}
            className="mt-3 w-full rounded-xl border border-teal-500/40 bg-teal-500/10 py-2 text-xs font-semibold text-teal-300 transition hover:bg-teal-500/20"
          >
            Sign in to submit predictions
          </button>
        )}

        {alreadySubmitted && (
          <p className="mt-2.5 rounded-lg bg-slate-800/80 px-3 py-1.5 text-xs text-teal-300">
            Prediction saved for this over — waiting for over completion.
          </p>
        )}

        {notice && (
          <p className="mt-2 rounded-lg bg-teal-500/10 px-3 py-1.5 text-xs text-teal-200">
            {notice}
          </p>
        )}

        {error && (
          <p
            role="alert"
            className="mt-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200"
          >
            {error}
          </p>
        )}

        {user && myPredictions.length > 0 && (
          <div className="mt-4 border-t border-slate-800 pt-3">
            <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Your Recent Picks
            </h3>
            <ul className="space-y-1.5 text-xs">
              {myPredictions.slice(0, 4).map((p) => (
                <li
                  key={p.id}
                  className="flex items-center justify-between rounded-lg bg-slate-900/60 px-2.5 py-1.5"
                >
                  <span className="text-slate-300">
                    C{p.cycleId} I{p.innings} Ov{p.over} ·{' '}
                    <strong className="font-mono-num text-white">{p.bucket}</strong>
                  </span>
                  {p.status === 'pending' ? (
                    <span className="text-[11px] text-amber-300">Pending</span>
                  ) : p.status === 'void' ? (
                    <span className="text-[11px] text-slate-500">Void (0)</span>
                  ) : (
                    <span className="font-mono-num font-bold text-teal-300">
                      {p.actualRuns}r → +{p.points}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Leaderboard card */}
      <section className="rounded-2xl border border-slate-800/80 bg-[#0d1422] p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold text-white">Live Leaderboard</h2>
          <span className="text-[11px] text-slate-400">Cycle {match?.cycleId ?? 1}</span>
        </div>

        {leaderboard.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 p-5 text-center text-xs text-slate-500">
            No scored predictions in this cycle yet. Be the first on the board!
          </div>
        ) : (
          <ol className="space-y-1.5">
            {leaderboard.slice(0, 10).map((entry) => {
              const isMe = user && entry.userId === user.id;
              return (
                <li
                  key={entry.userId}
                  className={`flex items-center justify-between rounded-xl px-3 py-2 text-xs ${
                    isMe
                      ? 'border border-teal-500/40 bg-teal-500/15 font-semibold text-white'
                      : 'bg-slate-900/60 text-slate-200'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="font-mono-num w-5 text-center font-bold text-amber-300">
                      #{entry.rank}
                    </span>
                    <span className="truncate">
                      {entry.name}
                      {isMe && <span className="ml-1 text-[10px] text-teal-300">(you)</span>}
                    </span>
                  </div>
                  <span className="font-mono-num font-bold text-teal-300">
                    {entry.points} pts
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
