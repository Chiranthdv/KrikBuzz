import { useEffect, useRef, useState } from 'react';
import { saveSnapshotCursor } from '../lib/cursorStore.js';

/**
 * Manages the native WebSocket connection lifecycle:
 * - Connects to /ws?matchId=demo&since=<lastAppliedSeq>
 * - Reconnects with exponential backoff + jitter (capped at 10s)
 * - Stops auto-retry on policy close 1008 (invalid/future cursor) and triggers fresh snapshot
 * - Forces reconnect if reducer detects a sequence gap
 * - Calls onReplayComplete so caller can refresh adjunct snapshots (chat, leaderboard, scorecard)
 */
export function useMatchSocket({
  matchId,
  initialSince,
  enabled,
  gapDetected,
  lastAppliedSeq,
  matchSnapshot,
  dispatch,
  onReplayComplete,
  onPolicyReset,
}) {
  const [status, setStatus] = useState('connecting'); // live | reconnecting | offline | connecting
  const cursorRef = useRef(initialSince || 0);
  const matchRef = useRef(matchSnapshot);
  const retryAttemptRef = useRef(0);
  const reconnectTimerRef = useRef(null);
  const wsRef = useRef(null);
  const onReplayRef = useRef(onReplayComplete);
  const onPolicyResetRef = useRef(onPolicyReset);

  useEffect(() => {
    onReplayRef.current = onReplayComplete;
    onPolicyResetRef.current = onPolicyReset;
  }, [onReplayComplete, onPolicyReset]);

  useEffect(() => {
    // Allow downward reset ONLY when initialSince explicitly jumps back after a 1008 policy reset
    if (lastAppliedSeq === initialSince && initialSince !== cursorRef.current) {
      cursorRef.current = initialSince || 0;
    } else {
      const target = Math.max(lastAppliedSeq || 0, initialSince || 0);
      if (target > cursorRef.current) {
        cursorRef.current = target;
      }
    }
    matchRef.current = matchSnapshot;
    if (matchSnapshot && cursorRef.current >= 0) {
      saveSnapshotCursor(matchId, { lastSeq: cursorRef.current, match: matchSnapshot });
    }
  }, [matchId, lastAppliedSeq, initialSince, matchSnapshot]);

  // If reducer detected a gap, force socket close so reconnect replays cleanly from lastAppliedSeq
  useEffect(() => {
    if (gapDetected && wsRef.current) {
      dispatch({ type: 'CLEAR_GAP' });
      wsRef.current.close(4000, 'Client gap detected');
    }
  }, [gapDetected, dispatch]);

  useEffect(() => {
    if (!enabled || !matchId) return undefined;

    let disposed = false;

    function buildWsUrl(since) {
      const apiOrigin = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');
      if (apiOrigin) {
        const wsOrigin = apiOrigin.replace(/^http/i, 'ws');
        return `${wsOrigin}/ws?matchId=${encodeURIComponent(matchId)}&since=${encodeURIComponent(since)}`;
      }
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${encodeURIComponent(since)}`;
    }

    function connect() {
      if (disposed) return;
      if (!navigator.onLine) {
        setStatus('offline');
        return;
      }

      setStatus(retryAttemptRef.current === 0 ? 'connecting' : 'reconnecting');
      const ws = new WebSocket(buildWsUrl(cursorRef.current));
      wsRef.current = ws;

      ws.onmessage = (event) => {
        if (disposed) return;
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        switch (msg.type) {
          case 'ball':
            dispatch({ type: 'WS_BALL', ball: msg });
            break;
          case 'replay_complete':
            retryAttemptRef.current = 0;
            setStatus('live');
            if (typeof msg.lastSeq === 'number' && msg.lastSeq > cursorRef.current) {
              cursorRef.current = msg.lastSeq;
            }
            if (onReplayRef.current) onReplayRef.current();
            break;
          case 'commentary':
            dispatch({
              type: 'WS_COMMENTARY',
              ballSeq: msg.ballSeq,
              text: msg.text,
              source: msg.source,
            });
            break;
          case 'chat':
            dispatch({ type: 'WS_CHAT', message: msg.message });
            break;
          case 'leaderboard':
            dispatch({
              type: 'SET_LEADERBOARD',
              version: msg.version,
              leaderboard: msg.leaderboard,
            });
            break;
          case 'innings_summary':
            dispatch({
              type: 'WS_SUMMARY',
              cycleId: msg.cycleId,
              innings: msg.innings,
              highlights: msg.highlights,
              source: msg.source,
            });
            break;
          default:
            break;
        }
      };

      ws.onclose = (ev) => {
        if (disposed) return;
        wsRef.current = null;
        if (ev.code === 1008) {
          // Policy violation (e.g. cursor ahead of server) -> refresh snapshot cleanly
          if (onPolicyResetRef.current) onPolicyResetRef.current();
          return;
        }
        if (!navigator.onLine) {
          setStatus('offline');
          return;
        }
        setStatus('reconnecting');
        const expDelay = Math.min(10000, 500 * 2 ** Math.min(retryAttemptRef.current, 5));
        const jitter = Math.floor(Math.random() * 350);
        retryAttemptRef.current += 1;
        reconnectTimerRef.current = setTimeout(connect, expDelay + jitter);
      };

      ws.onerror = () => {
        // onclose handles retry scheduling cleanly
      };
    }

    const handleOnline = () => {
      if (wsRef.current) return;
      retryAttemptRef.current = 0;
      connect();
    };
    const handleOffline = () => {
      setStatus('offline');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    connect();

    return () => {
      disposed = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        wsRef.current.close(1000, 'Component unmounted');
        wsRef.current = null;
      }
    };
  }, [enabled, matchId, dispatch]);

  return { status };
}
