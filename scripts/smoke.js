import WebSocket from 'ws';

/**
 * Post-deploy HTTP + native WebSocket smoke check (PDF p. 20).
 *
 * Usage:
 *   node scripts/smoke.js --url https://your-app.example.com
 */
const idx = process.argv.indexOf('--url');
const baseUrl = (idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : 'http://localhost:4000').replace(/\/+$/, '');
const wsUrl = baseUrl.replace(/^http/, 'ws');

async function main() {
  const healthRes = await fetch(`${baseUrl}/api/health`);
  const health = await healthRes.json();
  if (healthRes.status !== 200 || health.status !== 'ok') {
    throw new Error(`Health check failed: ${healthRes.status} ${JSON.stringify(health)}`);
  }
  console.log('[OK] GET /api/health ->', JSON.stringify(health));

  const matchesRes = await fetch(`${baseUrl}/api/matches`);
  const { matches } = await matchesRes.json();
  const demo = matches?.find((m) => m.id === 'demo');
  if (!demo) throw new Error('demo match missing from GET /api/matches');
  console.log(`[OK] GET /api/matches -> demo lastSeq=${demo.lastSeq}, score=${demo.score.runs}/${demo.score.wickets}`);

  const askRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'What is the current score?' }),
  });
  const askBody = await askRes.json();
  if (askRes.status !== 200 || !askBody.answer) {
    throw new Error(`Ask check failed: ${askRes.status} ${JSON.stringify(askBody)}`);
  }
  console.log(`[OK] POST /api/matches/demo/ask -> asOfSeq=${askBody.asOfSeq}`);

  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsUrl}/ws?matchId=demo&since=${demo.lastSeq}`);
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error('WS smoke timed out waiting for replay_complete'));
    }, 10000);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'replay_complete') {
        clearTimeout(timer);
        console.log(`[OK] WS replay_complete -> lastSeq=${msg.lastSeq}`);
        ws.close();
        resolve();
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  console.log('Smoke check passed.');
}

main().catch((err) => {
  console.error('Smoke check FAILED:', err);
  process.exit(1);
});
