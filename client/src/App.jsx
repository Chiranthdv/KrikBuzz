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
import ScorecardPanel from './features/scoreboard/ScorecardPanel.jsx';
import BallFeed from './features/feed/BallFeed.jsx';
import PredictionsPanel from './features/predictions/PredictionsPanel.jsx';
import ChatPanel from './features/chat/ChatPanel.jsx';
import AskPanel from './features/ask/AskPanel.jsx';
import AuthModal from './features/auth/AuthModal.jsx';

const MATCH_ID = 'demo';
const MOBILE_TABS = [
  { id: 'feed', label: 'Live' },
  { id: 'scorecard', label: 'Card' },
  { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Chat' },
  { id: 'ask', label: 'Ask AI' },
];

export default function App() {
  const [state, dispatch] = useReducer(matchReducer, undefined, createInitialMatchState);
  const [booted, setBooted] = useState(false);
  const [bootError, setBootError] = useState(null);
  const [initialSince, setInitialSince] = useState(0);
  const [activeTab, setActiveTab] = useState('feed');
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [simBusy, setSimBusy] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMessage, setAuthModalMessage] = useState(null);
  const [auth, setAuth] = useState(() => getStoredAuth());

  const user = auth?.user || null;
  const token = auth?.token || null;

  const handleAuthExpired = useCallback((message = 'Your session expired. Please sign in again.') => {
    clearStoredAuth();
    setAuth(null);
    setAuthModalMessage(message);
    setAuthModalOpen(true);
  }, []);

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
      // Initial load order per PDF p. 6: fetch snapshot FIRST, then open socket with its lastSeq
      const { data } = await api.getMatch(MATCH_ID);
      const snapshot = data.match;
      dispatch({
        type: 'SET_SNAPSHOT',
        match: snapshot,
        summaries: data.summaries || [],
      });
      setInitialSince(snapshot.lastSeq || 0);
      setBooted(true);

      // Load recent historical balls separately without overwriting newer snapshot scores
      const historyFrom = Math.max(0, (snapshot.lastSeq || 0) - 30);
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

  // Refresh user predictions when auth state changes OR when leaderboard settles a new version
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

  // Refresh scorecard on every live ball so banner and scorecard snapshot stay in lockstep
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

  return (
    <div className="min-h-screen bg-[#080d17] text-slate-100">
      <ScoreboardHeader
        match={state.match}
        balls={state.balls}
        wsStatus={wsStatus}
        user={user}
        onOpenAuth={() => setAuthModalOpen(true)}
        onLogout={handleLogout}
        onSimulateOne={handleSimulateOne}
        simBusy={simBusy}
      />

      {bootError && !state.match ? (
        <main className="mx-auto max-w-md px-4 py-16 text-center">
          <div className="rounded-2xl border border-rose-500/30 bg-rose-950/20 p-6">
            <h1 className="text-base font-bold text-white">Connection Error</h1>
            <p className="mt-2 text-xs text-rose-200">{bootError}</p>
            <button
              type="button"
              onClick={bootstrap}
              className="mt-4 rounded-xl bg-teal-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-teal-400"
            >
              Retry
            </button>
          </div>
        </main>
      ) : !state.match ? (
        <main className="mx-auto max-w-7xl px-4 py-10">
          <div className="space-y-3">
            <div className="h-24 animate-pulse rounded-2xl bg-slate-900" />
            <div className="h-24 animate-pulse rounded-2xl bg-slate-900" />
            <div className="h-24 animate-pulse rounded-2xl bg-slate-900" />
          </div>
        </main>
      ) : (
        <main className="mx-auto max-w-7xl px-3 pb-24 pt-4 sm:px-5 lg:pb-8">
          {/* Desktop 3-column layout; Mobile uses bottom navigation */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Left column: Predict + Leaderboard */}
            <aside className={`${activeTab === 'predict' ? 'block' : 'hidden'} lg:col-span-3 lg:block`}>
              <PredictionsPanel
                match={state.match}
                user={user}
                token={token}
                leaderboard={state.leaderboard}
                myPredictions={state.myPredictions}
                onPredictionCreated={(pred) =>
                  dispatch({ type: 'ADD_MY_PREDICTION', prediction: pred })
                }
                onOpenAuth={() => {
                  setAuthModalMessage(null);
                  setAuthModalOpen(true);
                }}
                onAuthExpired={handleAuthExpired}
              />
            </aside>

            {/* Center column: Live Feed / Scorecard */}
            <div
              className={`${
                activeTab === 'feed' || activeTab === 'scorecard' ? 'block' : 'hidden'
              } space-y-4 lg:col-span-5 lg:block`}
            >
              <div className="hidden gap-2 lg:flex">
                <button
                  type="button"
                  onClick={() => setActiveTab('feed')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    activeTab !== 'scorecard'
                      ? 'bg-teal-500 text-slate-950'
                      : 'bg-slate-900 text-slate-400 hover:text-white'
                  }`}
                >
                  Live Ball Feed
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('scorecard')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    activeTab === 'scorecard'
                      ? 'bg-teal-500 text-slate-950'
                      : 'bg-slate-900 text-slate-400 hover:text-white'
                  }`}
                >
                  Scorecard
                </button>
              </div>

              {activeTab === 'scorecard' ? (
                <ScorecardPanel
                  match={state.match}
                  scorecardAsOfSeq={state.scorecardAsOfSeq}
                />
              ) : (
                <BallFeed
                  match={state.match}
                  balls={state.balls}
                  summaries={state.summaries}
                  onLoadOlder={handleLoadOlder}
                  loadingOlder={loadingOlder}
                />
              )}
            </div>

            {/* Right column: Ask AI + Moderated Chat */}
            <aside className={`${activeTab === 'chat' || activeTab === 'ask' ? 'block' : 'hidden'} space-y-4 lg:col-span-4 lg:block`}>
              <div className={activeTab === 'chat' ? 'hidden lg:block' : 'block'}>
                <AskPanel matchId={MATCH_ID} token={token} />
              </div>
              <div className={activeTab === 'ask' ? 'hidden lg:block' : 'block'}>
                <ChatPanel
                  matchId={MATCH_ID}
                  user={user}
                  token={token}
                  messages={state.chatMessages}
                  onOpenAuth={() => {
                    setAuthModalMessage(null);
                    setAuthModalOpen(true);
                  }}
                  onAuthExpired={handleAuthExpired}
                />
              </div>
            </aside>
          </div>
        </main>
      )}

      {/* Mobile-first bottom navigation bar (360px+) */}
      <nav
        aria-label="Match centre sections"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-800 bg-[#080d17]/95 backdrop-blur-md lg:hidden"
      >
        <div className="mx-auto grid max-w-md grid-cols-5">
          {MOBILE_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative py-3 text-[11px] font-semibold transition ${
                  active ? 'text-teal-300' : 'text-slate-400 hover:text-white'
                }`}
              >
                {active && (
                  <span className="absolute left-1/4 right-1/4 top-0 h-0.5 rounded-full bg-teal-400" />
                )}
                {tab.label}
              </button>
            );
          })}
        </div>
      </nav>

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
