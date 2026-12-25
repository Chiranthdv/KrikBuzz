import { WebSocketServer, WebSocket } from 'ws';
import {
  BallRingBuffer,
  RetryableGapError,
  fetchBallsRange,
  getCommittedLastSeq,
} from './replay.js';
import { parseSinceCursor, matchIdSchema } from '../shared/validation.js';
import { logger } from '../shared/logger.js';

const MAX_BUFFERED_BYTES = 256 * 1024; // 256 KB slow-client cap (PDF p. 12)
const REPLAY_BATCH_SIZE = 500;
const HEARTBEAT_INTERVAL_MS = 25000;
const POLL_RECOVERY_INTERVAL_MS = 350;
const WS_CLOSE_POLICY = 1008;
const WS_CLOSE_RETRY = 1013;

/**
 * Race-free native WebSocket hub (PDF pp. 11–12).
 * Implements:
 * - Register session BEFORE reading primary watermark H
 * - Contiguous ascending MongoDB replay with gap detection
 * - Synchronous atomic transition from REPLAY -> LIVE (no await between check & switch)
 * - Per-match serialized live fan-out with bounded ring buffer optimization
 * - Global match lastSeq polling fallback (~350ms) for Redis outage recovery
 * - Ping/pong heartbeat and slow-client bufferedAmount backpressure
 */
export function createWsHub({
  httpServer,
  allowedOrigins = [],
  pollIntervalMs = POLL_RECOVERY_INTERVAL_MS,
  heartbeatIntervalMs = HEARTBEAT_INTERVAL_MS,
  maxBufferedBytes = MAX_BUFFERED_BYTES,
  onClientConnected = null,
} = {}) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 16 * 1024,
  });

  // matchId -> { sessions: Set<Session>, ring: BallRingBuffer, lastObservedSeq: number, dispatching: boolean, targetSeq: number }
  const matchStates = new Map();
  let pollTimer = null;
  let heartbeatTimer = null;
  let closed = false;

  function getMatchState(matchId) {
    let state = matchStates.get(matchId);
    if (!state) {
      state = {
        matchId,
        sessions: new Set(),
        ring: new BallRingBuffer(256),
        lastObservedSeq: 0,
        targetSeq: 0,
        dispatching: false,
      };
      matchStates.set(matchId, state);
    }
    return state;
  }

  function safeSendRaw(ws, payloadStr) {
    if (ws.readyState !== WebSocket.OPEN) return false;
    if (ws.bufferedAmount > maxBufferedBytes) {
      try {
        ws.close(WS_CLOSE_RETRY, 'Client too slow; reconnect with cursor');
      } catch {
        ws.terminate();
      }
      return false;
    }
    ws.send(payloadStr);
    return true;
  }

  function closeForRetry(session, err) {
    if (session.ws.readyState === WebSocket.OPEN) {
      logger.warn('Closing WS session for retry', {
        matchId: session.matchId,
        lastSent: session.lastSent,
        pending: session.pending,
        reason: err?.message,
      });
      try {
        session.ws.close(WS_CLOSE_RETRY, 'Replay gap; reconnect with last applied seq');
      } catch {
        session.ws.terminate();
      }
    }
  }

  /**
   * Serialized per-session replay/catch-up drain.
   * Guarantees strictly ascending contiguous delivery and atomic REPLAY -> LIVE switch.
   */
  async function drainSession(session) {
    if (session.draining || session.ws.readyState !== WebSocket.OPEN) return;
    session.draining = true;
    const state = getMatchState(session.matchId);

    try {
      while (session.lastSent < session.pending) {
        if (session.ws.readyState !== WebSocket.OPEN) return;

        // Fast path: serve from contiguous in-memory ring buffer if available
        let entries = state.ring.getContiguousRange(
          session.lastSent,
          Math.min(session.pending, session.lastSent + REPLAY_BATCH_SIZE)
        );

        if (!entries) {
          const rows = await fetchBallsRange(
            session.matchId,
            session.lastSent,
            session.pending,
            REPLAY_BATCH_SIZE
          );
          if (!rows.length) {
            throw new RetryableGapError(
              `No rows returned for (${session.lastSent}, ${session.pending}]`
            );
          }
          entries = rows.map((b) => ({ seq: b.seq, ball: b, json: JSON.stringify(b) }));
        }

        for (const entry of entries) {
          if (entry.seq !== session.lastSent + 1) {
            throw new RetryableGapError(
              `Expected seq ${session.lastSent + 1}, got ${entry.seq}`
            );
          }
          const sent = safeSendRaw(session.ws, entry.json);
          if (!sent) return;
          session.lastSent = entry.seq;
        }
      } // CRITICAL: NO `await` between loop exit and LIVE transition below!

      if (session.mode === 'REPLAY' && session.ws.readyState === WebSocket.OPEN) {
        const completeMsg = JSON.stringify({
          type: 'replay_complete',
          matchId: session.matchId,
          lastSeq: session.lastSent,
        });
        safeSendRaw(session.ws, completeMsg);
        session.mode = 'LIVE';
      }
    } catch (err) {
      closeForRetry(session, err);
    } finally {
      session.draining = false;
      // If a new signal arrived while we were finalizing, drain again
      if (
        session.mode === 'LIVE' &&
        session.lastSent < session.pending &&
        session.ws.readyState === WebSocket.OPEN
      ) {
        void drainSession(session);
      }
    }
  }

  /**
   * Per-match live dispatcher: loads newly committed balls ONCE, serializes ONCE,
   * caches in ring buffer, and fans out the pre-serialized JSON to all LIVE caught-up clients.
   */
  async function dispatchMatchLive(matchId, hintSeq) {
    const state = getMatchState(matchId);
    if (hintSeq > state.targetSeq) {
      state.targetSeq = hintSeq;
    }
    if (state.dispatching) return;
    state.dispatching = true;

    try {
      while (state.lastObservedSeq < state.targetSeq) {
        const fromSeq = state.lastObservedSeq;
        const rows = await fetchBallsRange(
          matchId,
          fromSeq,
          state.targetSeq,
          REPLAY_BATCH_SIZE
        );
        if (!rows.length) break;

        for (const ball of rows) {
          if (fromSeq > 0 && ball.seq !== state.lastObservedSeq + 1) {
            // Re-sync ring buffer safely and nudge clients to drain from DB
            logger.warn('Dispatcher noticed non-contiguous ball; nudging sessions', {
              matchId,
              expected: state.lastObservedSeq + 1,
              got: ball.seq,
            });
            state.ring.clear();
          }
          const entry = state.ring.push(ball) || {
            seq: ball.seq,
            ball,
            json: JSON.stringify(ball),
          };
          state.lastObservedSeq = Math.max(state.lastObservedSeq, ball.seq);

          for (const session of state.sessions) {
            if (session.ws.readyState !== WebSocket.OPEN) continue;
            session.pending = Math.max(session.pending, ball.seq);

            if (session.mode === 'LIVE' && !session.draining && session.lastSent === ball.seq - 1) {
              if (safeSendRaw(session.ws, entry.json)) {
                session.lastSent = ball.seq;
              }
            } else if (session.mode === 'LIVE' && !session.draining && session.lastSent < ball.seq) {
              void drainSession(session);
            }
          }
        }
      }
    } catch (err) {
      logger.error('Match live dispatcher error', { matchId, err });
    } finally {
      state.dispatching = false;
    }
  }

  function broadcastNonBallEvent(matchId, eventObj) {
    const state = matchStates.get(matchId);
    if (!state || state.sessions.size === 0) return;
    const json = JSON.stringify(eventObj);
    for (const session of state.sessions) {
      if (session.mode === 'LIVE' && session.ws.readyState === WebSocket.OPEN) {
        safeSendRaw(session.ws, json);
      }
    }
  }

  /**
   * Handle any post-commit notification (from local outbox OR Redis Pub/Sub).
   * Duplicate or out-of-order signals are completely harmless!
   */
  function handleSignal(event) {
    const { matchId, kind, payload } = event;
    if (!matchId || !kind) return;

    if (kind === 'ball') {
      const seq = Number(payload?.seq || 0);
      if (seq <= 0) return;
      const state = getMatchState(matchId);
      // Raise pending watermark for all active sessions synchronously
      for (const s of state.sessions) {
        s.pending = Math.max(s.pending, seq);
      }
      if (state.sessions.size > 0) {
        void dispatchMatchLive(matchId, seq);
      }
      return;
    }

    if (kind === 'commentary') {
      broadcastNonBallEvent(matchId, {
        type: 'commentary',
        matchId,
        ballSeq: payload.ballSeq,
        text: payload.text,
        source: payload.source,
      });
      return;
    }

    if (kind === 'chat') {
      broadcastNonBallEvent(matchId, {
        type: 'chat',
        matchId,
        message: payload.message,
      });
      return;
    }

    if (kind === 'leaderboard') {
      broadcastNonBallEvent(matchId, {
        type: 'leaderboard',
        matchId,
        cycleId: payload.cycleId,
        version: payload.version,
        leaderboard: payload.leaderboard,
      });
      return;
    }

    if (kind === 'innings_summary') {
      broadcastNonBallEvent(matchId, {
        type: 'innings_summary',
        matchId,
        cycleId: payload.cycleId,
        innings: payload.innings,
        highlights: payload.highlights,
        source: payload.source,
      });
    }
  }

  async function attachSession(ws, matchId, since) {
    const state = getMatchState(matchId);
    const session = {
      ws,
      matchId,
      lastSent: since,
      pending: since,
      mode: 'REPLAY',
      draining: false,
      isAlive: true,
    };

    // CRITICAL: register BEFORE awaiting MongoDB so concurrent signals raise session.pending
    state.sessions.add(session);
    if (onClientConnected) onClientConnected(matchId);

    ws.on('pong', () => {
      session.isAlive = true;
    });

    ws.on('close', () => {
      state.sessions.delete(session);
    });

    ws.on('error', () => {
      state.sessions.delete(session);
    });

    try {
      const highWaterMark = await getCommittedLastSeq(matchId);
      if (highWaterMark === null) {
        state.sessions.delete(session);
        ws.close(WS_CLOSE_POLICY, 'Unknown matchId');
        return;
      }

      if (since > highWaterMark) {
        state.sessions.delete(session);
        ws.close(WS_CLOSE_POLICY, `Cursor ${since} exceeds current lastSeq ${highWaterMark}`);
        return;
      }

      if (state.lastObservedSeq === 0 && highWaterMark > 0) {
        state.lastObservedSeq = highWaterMark;
      }

      session.pending = Math.max(session.pending, highWaterMark);
      await drainSession(session);
    } catch (err) {
      closeForRetry(session, err);
    }
  }

  function isOriginAllowed(req) {
    const origin = req.headers.origin;
    if (!origin) return true; // Non-browser test clients allowed (PDF p. 14)
    // Always allow same-origin upgrades (single-origin Express + WS serving)
    try {
      const originHost = new URL(origin).host;
      if (req.headers.host && originHost.toLowerCase() === req.headers.host.toLowerCase()) {
        return true;
      }
    } catch {
      return false;
    }
    if (allowedOrigins.length === 0) return true;
    return allowedOrigins.includes(origin);
  }

  function handleUpgrade(req, socket, head) {
    let url;
    try {
      url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    if (url.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    if (!isOriginAllowed(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    const rawMatchId = url.searchParams.get('matchId') || 'demo';
    const matchIdParsed = matchIdSchema.safeParse(rawMatchId);
    let since;
    try {
      since = parseSinceCursor(url.searchParams.get('since') ?? undefined);
    } catch {
      wss.handleUpgrade(req, socket, head, (ws) => {
        ws.close(WS_CLOSE_POLICY, 'Invalid since cursor');
      });
      return;
    }

    if (!matchIdParsed.success) {
      wss.handleUpgrade(req, socket, head, (ws) => {
        ws.close(WS_CLOSE_POLICY, 'Invalid matchId');
      });
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      void attachSession(ws, matchIdParsed.data, since);
    });
  }

  if (httpServer) {
    httpServer.on('upgrade', handleUpgrade);
  }

  // Global per-match MongoDB poll recovery (once per match, NOT once per socket!)
  async function pollMatches() {
    if (closed) return;
    for (const [matchId, state] of matchStates.entries()) {
      if (state.sessions.size === 0) continue;
      try {
        const latestSeq = await getCommittedLastSeq(matchId);
        if (latestSeq !== null && latestSeq > state.lastObservedSeq) {
          for (const s of state.sessions) {
            s.pending = Math.max(s.pending, latestSeq);
          }
          void dispatchMatchLive(matchId, latestSeq);
        }
      } catch (err) {
        logger.debug('WS poll recovery check failed', { matchId, err });
      }
    }
    if (!closed) {
      pollTimer = setTimeout(pollMatches, pollIntervalMs);
      pollTimer.unref?.();
    }
  }

  pollTimer = setTimeout(pollMatches, pollIntervalMs);
  pollTimer.unref?.();

  heartbeatTimer = setInterval(() => {
    for (const state of matchStates.values()) {
      for (const session of state.sessions) {
        if (!session.isAlive) {
          state.sessions.delete(session);
          session.ws.terminate();
          continue;
        }
        session.isAlive = false;
        if (session.ws.readyState === WebSocket.OPEN) {
          session.ws.ping();
        }
      }
    }
  }, heartbeatIntervalMs);
  heartbeatTimer.unref?.();

  function getStats() {
    const byMatch = {};
    let totalClients = 0;
    for (const [matchId, state] of matchStates.entries()) {
      let live = 0;
      let replaying = 0;
      for (const s of state.sessions) {
        if (s.mode === 'LIVE') live += 1;
        else replaying += 1;
      }
      byMatch[matchId] = {
        clients: state.sessions.size,
        live,
        replaying,
        lastObservedSeq: state.lastObservedSeq,
      };
      totalClients += state.sessions.size;
    }
    return { totalClients, byMatch };
  }

  function close() {
    closed = true;
    if (pollTimer) clearTimeout(pollTimer);
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    for (const state of matchStates.values()) {
      for (const session of state.sessions) {
        try {
          session.ws.close(1001, 'Server shutting down');
        } catch {
          session.ws.terminate();
        }
      }
      state.sessions.clear();
    }
    wss.close();
  }

  return {
    wss,
    handleSignal,
    handleUpgrade,
    getStats,
    close,
    broadcastNonBallEvent,
    _internal: { getMatchState },
  };
}
