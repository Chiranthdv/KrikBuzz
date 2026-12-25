import { useCallback, useEffect, useReducer, useState } from 'react';
import {
  api,
  clearStoredAuth,
  getStoredAuth,
  setStoredAuth,
} from './lib/api.js';
import { loadSnapshotCursor } from './lib/cursorStore.js';
import {
  createInitialMatchState,
  matchReducer,
} from './lib/matchReducer.js';
import { useMatchSocket } from './hooks/useMatchSocket.js';
import ScoreboardHeader from './features/scoreboard/ScoreboardHeader.jsx';
import LiveMatchStrip from './features/scoreboard/LiveMatchStrip.jsx';
import ProjectedScoreCard from './features/scoreboard/ProjectedScoreCard.jsx';
import ScorecardPanel from './features/scoreboard/ScorecardPanel.jsx';
import BallFeed from './features/feed/BallFeed.jsx';
import PredictionsPanel from './features/predictions/PredictionsPanel.jsx';
import ChatPanel from './features/chat/ChatPanel.jsx';
import AskPanel from './features/ask/AskPanel.jsx';
import AuthModal from './features/auth/AuthModal.jsx';

const MATCH_ID = 'demo';

export default function App() {
  const [state, dispatch] = useReducer(matchReducer, undefined, createInitialMatchState);
  const [booted, setBooted] = useState(false);
  const [bootError, setBootError] = useState(null);
  const [initialSince, setInitialSince] = useState(0);
  const [activeTab, setActiveTab] = useState('live'); // live | scorecard | leaderboard | chat | ask
  const [sideTab, setSideTab] = useState('chat'); // chat | ask (in Live view right sidebar)
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [simBusy, setSimBusy] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMessage, setAuthModalMessage] = useState(null);
  const [auth, setAuth] = useState(() => getStoredAuth());

  const user = auth?.user || null;
  const token = auth?.token || null;

  const handleAuthExpired = useCallback(
    (message = 'Your session expired. Please sign in again.') => {
      clearStoredAuth();
      setAuth(null);
      setAuthModalMessage(message);
      setAuthModalOpen(true);
    },
    []
  );

  const refreshAdjuncts = useCallback(async () => {
    try {
      const [lbRes, chatRes, cardRes] = await Promise.allSettled([
        api.getLeaderboard(MATCH_ID),
        api.getChatHistory(MATCH_ID, 50),
        api.getScorecard(MATCH_ID),
      ]);
      if (lbRes.status === 'fulfilled') {
        dispatch({
          type: 'SET_LEADERBOARD',
          leaderboard: lbRes.value.data.leaderboard,
          version: cardRes.status === 'fulfilled' ? cardRes.value.data.asOfSeq : 0,
        });
      }
      if (chatRes.status === 'fulfilled') {
        dispatch({ type: 'SET_CHAT_HISTORY', messages: chatRes.value.data.messages });
      }
      if (cardRes.status === 'fulfilled') {
        dispatch({
          type: 'SET_SCORECARDS',
          scorecards: cardRes.value.data.innings,
          asOfSeq: cardRes.value.data.asOfSeq,
        });
      }
      if (token) {
        const predRes = await api.getMyPredictions(MATCH_ID, token).catch((err) => {
          if (err?.status === 401) handleAuthExpired('Your session expired. Please sign in again.');
          return null;
        });
        if (predRes?.data?.predictions) {
          dispatch({ type: 'SET_MY_PREDICTIONS', predictions: predRes.data.predictions });
        }
      }
    } catch {
      // Transient adjunct errors do not disturb live ball stream
    }
  }, [token, handleAuthExpired]);

  const bootstrap = useCallback(async () => {
    setBootError(null);
    const cached = loadSnapshotCursor(MATCH_ID);
    if (cached?.match) {
      dispatch({ type: 'SET_SNAPSHOT', match: cached.match });
    }

    try {
      const { data } = await api.getMatch(MATCH_ID);
      const snapshot = data.match;
      dispatch({
        type: 'SET_SNAPSHOT',
        match: snapshot,
        summaries: data.summaries || [],
        force: true,
      });
      setInitialSince(snapshot.lastSeq || 0);
      setBooted(true);

      const historyFrom = Math.max(0, (snapshot.lastSeq || 0) - 36);
      api
        .getBallsSince(MATCH_ID, historyFrom)
        .then((res) => dispatch({ type: 'SET_HISTORY_BALLS', balls: res.data.balls }))
        .catch(() => {});

      void refreshAdjuncts();
    } catch (err) {
      setBootError(err.message || 'Unable to reach Krikbuzz Live server.');
    }
  }, [refreshAdjuncts]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    if (!token) {
      dispatch({ type: 'SET_MY_PREDICTIONS', predictions: [] });
      return;
    }
    api
      .getMyPredictions(MATCH_ID, token)
      .then((res) => dispatch({ type: 'SET_MY_PREDICTIONS', predictions: res.data.predictions }))
      .catch((err) => {
        if (err?.status === 401) handleAuthExpired('Your session expired. Please sign in again.');
      });
  }, [token, state.leaderboardVersion, handleAuthExpired]);

  useEffect(() => {
    if (!booted || !state.lastAppliedSeq) return;
    api
      .getScorecard(MATCH_ID)
      .then((res) =>
        dispatch({
          type: 'SET_SCORECARDS',
          scorecards: res.data.innings,
          asOfSeq: res.data.asOfSeq,
        })
      )
      .catch(() => {});
  }, [booted, state.lastAppliedSeq]);

  const { status: wsStatus } = useMatchSocket({
    matchId: MATCH_ID,
    initialSince,
    enabled: booted,
    gapDetected: state.gapDetected,
    lastAppliedSeq: state.lastAppliedSeq,
    matchSnapshot: state.match,
    dispatch,
    onReplayComplete: refreshAdjuncts,
    onPolicyReset: bootstrap,
  });

  async function handleLoadOlder() {
    setLoadingOlder(true);
    try {
      const oldestSeq = state.balls.length > 0 ? state.balls[0].seq : state.lastAppliedSeq;
      const fromSeq = Math.max(0, oldestSeq - 40);
      const { data } = await api.getBallsSince(MATCH_ID, fromSeq);
      dispatch({ type: 'SET_HISTORY_BALLS', balls: data.balls });
    } catch {
      // Ignore transient error
    } finally {
      setLoadingOlder(false);
    }
  }

  async function handleSimulateOne() {
    if (!token) return;
    setSimBusy(true);
    try {
      await api.simulateOne(MATCH_ID, token);
    } catch (err) {
      if (err?.status === 401) handleAuthExpired('Your session expired. Please sign in again.');
    } finally {
      setSimBusy(false);
    }
  }

  function handleAuthenticated(nextToken, nextUser) {
    setStoredAuth(nextToken, nextUser);
    setAuth({ token: nextToken, user: nextUser });
    setAuthModalMessage(null);
  }

  function handleLogout() {
    clearStoredAuth();
    setAuth(null);
    setAuthModalMessage(null);
  }

  const openAuth = () => {
    setAuthModalMessage(null);
    setAuthModalOpen(true);
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#f3f6fa] text-slate-900">
      <ScoreboardHeader
        match={state.match}
        wsStatus={wsStatus}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        user={user}
        onOpenAuth={openAuth}
        onLogout={handleLogout}
        onSimulateOne={handleSimulateOne}
        simBusy={simBusy}
      />

      <main className="mx-auto w-full max-w-7xl flex-1 px-3 py-4 sm:px-5">
        {bootError && !state.match ? (
          <div className="mx-auto max-w-md py-16 text-center">
            <div className="rounded-2xl border border-rose-200 bg-white p-6 shadow-sm">
              <h1 className="text-base font-bold text-slate-900">Connection Error</h1>
              <p className="mt-2 text-xs text-rose-600">{bootError}</p>
              <button
                type="button"
                onClick={bootstrap}
                className="mt-4 rounded-xl bg-[#0d1c2e] px-4 py-2 text-xs font-bold text-white hover:bg-slate-800"
              >
                Retry
              </button>
            </div>
          </div>
        ) : !state.match ? (
          <div className="space-y-3">
            <div className="h-28 animate-pulse rounded-2xl bg-slate-200/80" />
            <div className="h-64 animate-pulse rounded-2xl bg-slate-200/80" />
          </div>
        ) : activeTab === 'scorecard' ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-8">
              <ScorecardPanel
                match={state.match}
                scorecardAsOfSeq={state.scorecardAsOfSeq}
              />
            </div>
            <aside className="space-y-4 lg:col-span-4">
              <ProjectedScoreCard match={state.match} />
              <PredictionsPanel
                match={state.match}
                user={user}
                token={token}
                leaderboard={state.leaderboard}
                myPredictions={state.myPredictions}
                onPredictionCreated={(pred) =>
                  dispatch({ type: 'ADD_MY_PREDICTION', prediction: pred })
                }
                onOpenAuth={openAuth}
                onAuthExpired={handleAuthExpired}
                compactLeaderboard
                onViewAllLeaderboard={() => setActiveTab('leaderboard')}
              />
            </aside>
          </div>
        ) : activeTab === 'leaderboard' ? (
          <div className="mx-auto max-w-2xl">
            <PredictionsPanel
              match={state.match}
              user={user}
              token={token}
              leaderboard={state.leaderboard}
              myPredictions={state.myPredictions}
              onPredictionCreated={(pred) =>
                dispatch({ type: 'ADD_MY_PREDICTION', prediction: pred })
              }
              onOpenAuth={openAuth}
              onAuthExpired={handleAuthExpired}
              showLeaderboard
              compactLeaderboard={false}
            />
          </div>
        ) : activeTab === 'chat' ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-8">
              <ChatPanel
                matchId={MATCH_ID}
                user={user}
                token={token}
                messages={state.chatMessages}
                onOpenAuth={openAuth}
                onAuthExpired={handleAuthExpired}
                tall
              />
            </div>
            <aside className="space-y-4 lg:col-span-4">
              <ProjectedScoreCard match={state.match} />
              <AskPanel matchId={MATCH_ID} token={token} />
            </aside>
          </div>
        ) : activeTab === 'ask' ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-8">
              <AskPanel matchId={MATCH_ID} token={token} />
            </div>
            <aside className="space-y-4 lg:col-span-4">
              <ProjectedScoreCard match={state.match} />
              <ChatPanel
                matchId={MATCH_ID}
                user={user}
                token={token}
                messages={state.chatMessages}
                onOpenAuth={openAuth}
                onAuthExpired={handleAuthExpired}
              />
            </aside>
          </div>
        ) : (
          /* Default CREX-inspired balanced 8 / 4 Live View */
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
            {/* Main column: Active batters/bowler + Over strip + Commentary */}
            <div className="space-y-4 lg:col-span-8">
              <LiveMatchStrip match={state.match} balls={state.balls} />
              <BallFeed
                match={state.match}
                balls={state.balls}
                summaries={state.summaries}
                onLoadOlder={handleLoadOlder}
                loadingOlder={loadingOlder}
              />
            </div>

            {/* Right sidebar: Predict + Projected Score + Tabbed Chat/Ask + Compact Board */}
            <aside className="space-y-4 lg:col-span-4">
              <PredictionsPanel
                match={state.match}
                user={user}
                token={token}
                leaderboard={state.leaderboard}
                myPredictions={state.myPredictions}
                onPredictionCreated={(pred) =>
                  dispatch({ type: 'ADD_MY_PREDICTION', prediction: pred })
                }
                onOpenAuth={openAuth}
                onAuthExpired={handleAuthExpired}
                showLeaderboard={false}
              />

              <ProjectedScoreCard match={state.match} />

              {/* Unified Fan Chat / Ask AI sidebar tabs to keep height compact */}
              <div className="space-y-2">
                <div className="grid grid-cols-2 rounded-xl border border-slate-200 bg-white p-1 shadow-xs">
                  {[
                    { id: 'chat', label: 'Fan Chat' },
                    { id: 'ask', label: 'Ask AI' },
                  ].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSideTab(t.id)}
                      className={`rounded-lg py-1.5 text-xs font-bold transition ${
                        sideTab === t.id
                          ? 'bg-[#0d1c2e] text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                {sideTab === 'ask' ? (
                  <AskPanel matchId={MATCH_ID} token={token} />
                ) : (
                  <ChatPanel
                    matchId={MATCH_ID}
                    user={user}
                    token={token}
                    messages={state.chatMessages}
                    onOpenAuth={openAuth}
                    onAuthExpired={handleAuthExpired}
                  />
                )}
              </div>

              {/* Compact Top 5 Leaderboard */}
              <section className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm">
                <div className="mb-2.5 flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900">Leaderboard</h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('leaderboard')}
                    className="text-[11px] font-semibold text-teal-700 hover:underline"
                  >
                    View all →
                  </button>
                </div>
                {state.leaderboard.length === 0 ? (
                  <p className="rounded-xl bg-slate-50 p-3 text-center text-xs text-slate-500">
                    No scored picks in Cycle {state.match.cycleId} yet.
                  </p>
                ) : (
                  <ol className="space-y-1.5">
                    {state.leaderboard.slice(0, 5).map((entry) => {
                      const isMe = user && entry.userId === user.id;
                      return (
                        <li
                          key={entry.userId}
                          className={`flex items-center justify-between rounded-xl px-3 py-1.5 text-xs ${
                            isMe
                              ? 'bg-teal-50 font-semibold text-teal-900 ring-1 ring-teal-300'
                              : 'bg-slate-50 text-slate-700'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="font-mono-num w-5 font-bold text-amber-600">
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
              </section>
            </aside>
          </div>
        )}
      </main>

      {/* Clean Minimal Footer */}
      <footer className="mt-8 border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 py-5 text-xs text-slate-500 sm:flex-row sm:px-5">
          <div className="text-center sm:text-left">
            <span className="font-bold text-slate-800">Krikbuzz Live</span> · Simulated T20 match centre with fictional teams (<span className="font-medium">Azure Strikers</span> vs <span className="font-medium">Ember Titans</span>).
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4">
            {['live', 'scorecard', 'leaderboard', 'chat', 'ask'].map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setActiveTab(id);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="capitalize transition hover:text-teal-700"
              >
                {id === 'ask' ? 'Ask AI' : id}
              </button>
            ))}
          </div>
        </div>
      </footer>

      <AuthModal
        open={authModalOpen}
        initialMessage={authModalMessage}
        onClose={() => {
          setAuthModalMessage(null);
          setAuthModalOpen(false);
        }}
        onAuthenticated={handleAuthenticated}
      />
    </div>
  );
}
