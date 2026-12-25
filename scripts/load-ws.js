import WebSocket from 'ws';

/**
 * 50-client native WebSocket load & reconnect benchmark (PDF p. 22).
 *
 * Usage:
 *   node scripts/load-ws.js --url https://your-app.example.com --clients 50 --balls 30
 */
const args = process.argv.slice(2);
function getArg(flag, fallback) {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}

const baseUrl = getArg('--url', 'http://localhost:4000').replace(/\/+$/, '');
const matchId = getArg('--matchId', 'demo');
const clientCount = Number(getArg('--clients', '50'));
const targetBalls = Number(getArg('--balls', '30'));
const disconnectCount = Math.min(Number(getArg('--disconnect', '10')), Math.floor(clientCount / 2));

const wsBase = baseUrl.replace(/^http/, 'ws');

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

function connectClient(since) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`);
    const state = {
      ws,
      lastSeq: since,
      replayComplete: false,
      received: new Map(), // seq -> { receivedAtMono, createdAtMs }
      duplicates: 0,
      outOfOrder: 0,
    };

    ws.on('message', (raw) => {
      const receivedAtMono = performance.now();
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'replay_complete') {
        state.replayComplete = true;
        return;
      }
      if (msg.type === 'ball') {
        if (state.received.has(msg.seq) || msg.seq <= since) {
          state.duplicates += 1;
          return;
        }
        if (msg.seq !== state.lastSeq + 1) {
          state.outOfOrder += 1;
        }
        state.lastSeq = msg.seq;
        state.received.set(msg.seq, {
          receivedAtMono,
          receivedAtWall: Date.now(),
          createdAtMs: Date.parse(msg.createdAt),
        });
      }
    });

    ws.once('open', () => resolve(state));
    ws.once('error', reject);
  });
}

async function waitFor(fn, timeoutMs, label) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function main() {
  const res = await fetch(`${baseUrl}/api/matches`);
  if (!res.ok) throw new Error(`GET /api/matches failed with ${res.status}`);
  const { matches } = await res.json();
  const match = matches.find((m) => m.id === matchId);
  if (!match) throw new Error(`Match ${matchId} not found`);

  const startSeq = match.lastSeq;
  console.log(`Starting load test: url=${baseUrl} clients=${clientCount} startSeq=${startSeq} targetBalls=${targetBalls}`);

  const clients = await Promise.all(Array.from({ length: clientCount }, () => connectClient(startSeq)));
  await waitFor(() => clients.every((c) => c.replayComplete), 15000, 'initial replay_complete');
  console.log('All clients caught up and switched to LIVE.');

  const firstPhaseSeq = startSeq + Math.max(2, Math.floor(targetBalls / 2));
  await waitFor(
    () => clients.every((c) => c.lastSeq >= firstPhaseSeq),
    Math.max(30000, targetBalls * 5000),
    `phase 1 seq ${firstPhaseSeq}`
  );

  // Disconnect subset, wait 5 balls, reconnect from saved cursor
  const savedCursors = clients.slice(0, disconnectCount).map((c) => {
    c.ws.close();
    return c.lastSeq;
  });
  const reconnectTargetSeq = Math.max(...savedCursors) + 5;
  await waitFor(
    () => clients.slice(disconnectCount).every((c) => c.lastSeq >= reconnectTargetSeq),
    45000,
    `wait 5 balls to seq ${reconnectTargetSeq}`
  );

  const reconnected = await Promise.all(savedCursors.map((since) => connectClient(since)));
  await waitFor(
    () => reconnected.every((c) => c.replayComplete && c.lastSeq >= reconnectTargetSeq),
    20000,
    'reconnected clients catch-up'
  );

  const finalSeq = startSeq + targetBalls;
  await waitFor(
    () => [...clients.slice(disconnectCount), ...reconnected].every((c) => c.lastSeq >= finalSeq),
    Math.max(30000, targetBalls * 5000),
    `final seq ${finalSeq}`
  );

  const allSpreads = [];
  const generatedToReceive = [];
  let missing = 0;
  let duplicates = 0;
  let outOfOrder = 0;

  for (const c of [...clients.slice(disconnectCount), ...reconnected]) {
    duplicates += c.duplicates;
    outOfOrder += c.outOfOrder;
  }

  for (let seq = startSeq + 1; seq <= finalSeq; seq += 1) {
    const arrivals = [];
    for (let i = disconnectCount; i < clients.length; i += 1) {
      const hit = clients[i].received.get(seq);
      if (!hit) {
        missing += 1;
      } else {
        arrivals.push(hit.receivedAtMono);
        generatedToReceive.push(hit.receivedAtWall - hit.createdAtMs);
      }
    }
    if (arrivals.length > 1) {
      arrivals.sort((a, b) => a - b);
      allSpreads.push(arrivals[arrivals.length - 1] - arrivals[0]);
    }
  }

  allSpreads.sort((a, b) => a - b);
  generatedToReceive.sort((a, b) => a - b);

  const report = {
    date: new Date().toISOString(),
    url: baseUrl,
    clients: clientCount,
    reconnectedClients: disconnectCount,
    observedBalls: targetBalls,
    missing,
    duplicates,
    outOfOrder,
    arrivalSpreadMs: {
      p50: Number(percentile(allSpreads, 50).toFixed(2)),
      p95: Number(percentile(allSpreads, 95).toFixed(2)),
      p99: Number(percentile(allSpreads, 99).toFixed(2)),
      max: Number((allSpreads[allSpreads.length - 1] || 0).toFixed(2)),
    },
    generatedToReceiveMs: {
      p50: Number(percentile(generatedToReceive, 50).toFixed(2)),
      p95: Number(percentile(generatedToReceive, 95).toFixed(2)),
      p99: Number(percentile(generatedToReceive, 99).toFixed(2)),
      max: Number((generatedToReceive[generatedToReceive.length - 1] || 0).toFixed(2)),
    },
  };

  console.log(JSON.stringify(report, null, 2));

  for (const c of [...clients.slice(disconnectCount), ...reconnected]) {
    c.ws.close();
  }

  if (missing > 0 || duplicates > 0 || outOfOrder > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Load test failed:', err);
  process.exit(1);
});
