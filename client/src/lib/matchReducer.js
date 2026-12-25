const MAX_FEED_BALLS = 120;
const MAX_CHAT_MESSAGES = 100;

export function createInitialMatchState() {
  return {
    match: null,
    scorecardAsOfSeq: null,
    balls: [], // stored ascending by seq; UI renders newest-first
    commentaryPatches: {}, // ballSeq -> { text, source } for out-of-order patches
    lastAppliedSeq: 0,
    gapDetected: false,
    leaderboard: [],
    leaderboardVersion: 0,
    myPredictions: [],
    chatMessages: [],
    summaries: [],
    lastUpdatedAt: null,
  };
}

function mergeCommentaryOntoBalls(balls, patches) {
  if (!Object.keys(patches).length) return balls;
  return balls.map((ball) => {
    const patch = patches[ball.seq];
    if (!patch) return ball;
    // Never overwrite genuine AI commentary with a fallback
    if (ball.commentary?.source === 'ai' && patch.source !== 'ai') return ball;
    return { ...ball, commentary: patch };
  });
}

function applySingleBall(state, ball) {
  if (!ball || typeof ball.seq !== 'number') return state;

  // Ignore duplicates & older seqs
  if (state.lastAppliedSeq > 0 && ball.seq <= state.lastAppliedSeq) {
    return state;
  }
  if (state.balls.some((b) => b.seq === ball.seq)) {
    return state;
  }

  // Detect gap strictly -> hook closes socket and reconnects from lastAppliedSeq
  if (state.lastAppliedSeq > 0 && ball.seq > state.lastAppliedSeq + 1) {
    return { ...state, gapDetected: true };
  }

  const pendingPatch = state.commentaryPatches[ball.seq];
  let mergedBall = ball;
  if (pendingPatch) {
    if (!(ball.commentary?.source === 'ai' && pendingPatch.source !== 'ai')) {
      mergedBall = { ...ball, commentary: pendingPatch };
    }
  }

  const nextBalls = [...state.balls, mergedBall].slice(-MAX_FEED_BALLS);
  const nextPatches = { ...state.commentaryPatches };
  delete nextPatches[ball.seq];

  let nextMatch = state.match;
  if (nextMatch) {
    const sa = ball.stateAfter || {};
    nextMatch = {
      ...nextMatch,
      cycleId: sa.cycleId ?? ball.cycleId ?? nextMatch.cycleId,
      innings: sa.innings ?? ball.innings ?? nextMatch.innings,
      status: sa.status ?? nextMatch.status,
      target: sa.target !== undefined ? sa.target : nextMatch.target,
      lastResult: sa.lastResult !== undefined ? sa.lastResult : nextMatch.lastResult,
      lastSeq: ball.seq,
      score: ball.scoreAfter || nextMatch.score,
      predictionWindow: {
        cycleId: sa.windowCycleId ?? sa.cycleId ?? nextMatch.predictionWindow.cycleId,
        innings: sa.windowInnings ?? nextMatch.predictionWindow.innings,
        over: sa.windowOver ?? nextMatch.predictionWindow.over,
        open: sa.windowOpen !== undefined ? sa.windowOpen : nextMatch.predictionWindow.open,
      },
      inningsState: {
        ...(nextMatch.inningsState || {}),
        freeHit: sa.freeHit ?? nextMatch.inningsState?.freeHit ?? false,
        strikerId: sa.strikerId ?? nextMatch.inningsState?.strikerId,
        nonStrikerId: sa.nonStrikerId ?? nextMatch.inningsState?.nonStrikerId,
        currentBowlerId: sa.currentBowlerId ?? nextMatch.inningsState?.currentBowlerId,
      },
    };
  }

  return {
    ...state,
    match: nextMatch,
    balls: nextBalls,
    commentaryPatches: nextPatches,
    lastAppliedSeq: ball.seq,
    gapDetected: false,
    lastUpdatedAt: new Date().toISOString(),
  };
}

export function matchReducer(state, action) {
  switch (action.type) {
    case 'SET_SNAPSHOT': {
      const incoming = action.match;
      if (!incoming) return state;
      // Allow authoritative bootstrap/policy-reset snapshots to replace a stale cached DB state
      if (!action.force && state.match && state.lastAppliedSeq > incoming.lastSeq) {
        return {
          ...state,
          match: {
            ...state.match,
            scorecards: incoming.scorecards || state.match.scorecards,
          },
          summaries: action.summaries || state.summaries,
        };
      }
      const isReset = Boolean(action.force && state.lastAppliedSeq > (incoming.lastSeq || 0));
      return {
        ...state,
        match: incoming,
        balls: isReset ? [] : state.balls,
        lastAppliedSeq: action.force
          ? incoming.lastSeq || 0
          : Math.max(state.lastAppliedSeq, incoming.lastSeq || 0),
        summaries: action.summaries || state.summaries,
        gapDetected: false,
        lastUpdatedAt: new Date().toISOString(),
      };
    }

    case 'SET_SCORECARDS': {
      if (!state.match) return state;
      return {
        ...state,
        match: { ...state.match, scorecards: action.scorecards },
        scorecardAsOfSeq:
          action.asOfSeq !== undefined ? action.asOfSeq : state.scorecardAsOfSeq,
      };
    }

    case 'SET_HISTORY_BALLS': {
      // Historical REST fetch populates feed WITHOUT overwriting newer match score!
      const incoming = Array.isArray(action.balls) ? action.balls : [];
      const bySeq = new Map();
      for (const b of state.balls) bySeq.set(b.seq, b);
      for (const b of incoming) {
        if (!bySeq.has(b.seq)) bySeq.set(b.seq, b);
      }
      const merged = Array.from(bySeq.values())
        .sort((a, b) => a.seq - b.seq)
        .slice(-MAX_FEED_BALLS);
      return {
        ...state,
        balls: mergeCommentaryOntoBalls(merged, state.commentaryPatches),
      };
    }

    case 'WS_BALL':
      return applySingleBall(state, action.ball);

    case 'WS_COMMENTARY': {
      const { ballSeq, text, source } = action;
      const patch = { text, source };
      let found = false;
      const nextBalls = state.balls.map((b) => {
        if (b.seq !== ballSeq) return b;
        found = true;
        if (b.commentary?.source === 'ai' && source !== 'ai') return b;
        return { ...b, commentary: patch };
      });
      if (found) {
        return { ...state, balls: nextBalls };
      }
      // Ball not loaded yet -> store patch for out-of-order merge
      return {
        ...state,
        commentaryPatches: {
          ...state.commentaryPatches,
          [ballSeq]: patch,
        },
      };
    }

    case 'SET_LEADERBOARD': {
      const incomingVersion = Number(action.version ?? 0);
      if (incomingVersion > 0 && incomingVersion < state.leaderboardVersion) {
        return state; // Ignore stale leaderboard update
      }
      return {
        ...state,
        leaderboard: action.leaderboard || [],
        leaderboardVersion: Math.max(state.leaderboardVersion, incomingVersion),
      };
    }

    case 'SET_MY_PREDICTIONS':
      return { ...state, myPredictions: action.predictions || [] };

    case 'ADD_MY_PREDICTION': {
      const pred = action.prediction;
      if (!pred) return state;
      const exists = state.myPredictions.some((p) => p.id === pred.id);
      if (exists) return state;
      return { ...state, myPredictions: [pred, ...state.myPredictions].slice(0, 50) };
    }

    case 'SET_CHAT_HISTORY': {
      const incoming = Array.isArray(action.messages) ? action.messages : [];
      const map = new Map();
      for (const m of state.chatMessages) map.set(m.id, m);
      for (const m of incoming) map.set(m.id, m);
      const merged = Array.from(map.values())
        .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
        .slice(-MAX_CHAT_MESSAGES);
      return { ...state, chatMessages: merged };
    }

    case 'WS_CHAT': {
      const msg = action.message;
      if (!msg?.id) return state;
      if (state.chatMessages.some((m) => m.id === msg.id)) return state;
      return {
        ...state,
        chatMessages: [...state.chatMessages, msg].slice(-MAX_CHAT_MESSAGES),
      };
    }

    case 'WS_SUMMARY': {
      const item = {
        cycleId: action.cycleId,
        innings: action.innings,
        highlights: action.highlights || [],
        source: action.source || 'fallback',
      };
      const filtered = state.summaries.filter(
        (s) => !(s.cycleId === item.cycleId && s.innings === item.innings)
      );
      return {
        ...state,
        summaries: [...filtered, item].sort((a, b) => a.cycleId - b.cycleId || a.innings - b.innings),
      };
    }

    case 'CLEAR_GAP':
      return { ...state, gapDetected: false };

    default:
      return state;
  }
}
