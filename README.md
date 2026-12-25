# Krikbuzz Live

> **Simulated T20 Cricket Match Centre** — Fictional teams (**Azure Strikers** vs **Ember Titans**), deterministic rules engine, persistent monotonic ball sequences, race-free native WebSocket replay, atomic fan predictions, AI-moderated realtime chat, and grounded AI commentary & Q&A.

## Key Features
- **M1 Auth & RBAC:** Signup/login with bcrypt (work factor 12), `HS256` JWT allowlist, role injection protection, DB-verified admin role checks, and explicit admin seeding script.
- **M2 Always-Live Simulated T20 Engine:** Commits deliveries atomically to MongoDB replica set every `2.5s` (`<= 3s` target) with strictly increasing `seq` across innings and demo cycles, pure integer overs math, free-hit rules, and bowler rotation constraints.
- **M3 Native WebSocket Replay:** Direct `/ws?matchId=demo&since=N` endpoint with race-free register-before-watermark replay, synchronous `REPLAY -> LIVE` switch, `replay_complete` handshake, ring-buffer fan-out, Redis Pub/Sub hints + global MongoDB poll recovery, ping/pong heartbeat, and slow-client backpressure.
- **M4 Atomic Predictions & Leaderboard:** Shared match `revision` CAS locking prevents write skew against the simulator's first-delivery lock. Unique index enforces one prediction per user per over. Idempotent settlement awards `10 / 3 / 0` points on ASCII buckets `"0-5" | "6-10" | "11+"`; partial/unplayed overs void (`0` pts). Active-cycle leaderboard updates live.
- **M5 Realtime Moderated Chat:** Authenticated fan chat protected by an atomic Redis Lua sliding window (`5 attempts / 10s`, fail-closed `503` on Redis outage), local abuse filter + structured AI moderation (`422` abuse with blocked-count audit and no retained abusive text; `503` on classifier outage).
- **M6 Grounded AI Commentary & Ask Q&A:** Off-hot-path lease-claimed `aiJobs` worker generates one-line factual commentary (validated against ball numbers; honest `source: "fallback"` when provider is unavailable). `POST /api/matches/:id/ask` classifies into allowlisted intents and computes verified answers strictly from MongoDB (`asOfSeq`), refusing prompt injection and out-of-scope questions.
- **G2 Innings Summaries:** Automatically generates 3 short highlights when an innings concludes and delivers them live via `innings_summary`.
- **Mobile-First Responsive UI:** Deep Midnight Pitch broadcast theme built with React 19, Vite 6, and Tailwind v4 (`360px` bottom tabs + desktop 3-column split view, `aria-live` scoreboard, reduced-motion support).

## Quick Start (Local)

### Prerequisites
- Node.js 20+ LTS (tested on Node `v24.21.0`)
- Docker Desktop (for MongoDB 8.0 replica set + Redis 7.4), or a MongoDB Atlas replica set + Redis URL

### 1. Start MongoDB Replica Set & Redis
```bash
docker compose up -d
```

### 2. Configure Environment
```bash
cp .env.example .env
# Edit JWT_SECRET (min 32 chars in prod) and LLM_API_KEY (Groq / Cerebras / OpenAI-compat)
```

### 3. Install Dependencies & Seed Admin
```bash
npm ci
npm run seed:admin
```

### 4. Build Client & Run Server
```bash
npm run build
npm start
# Or for local development:
npm run dev          # backend on http://localhost:4000
npm run dev:client   # Vite dev server on http://localhost:5173 (proxies /api and /ws)
```

## Environment Variables
See [.env.example](./.env.example). Supports any **OpenAI-compatible LLM provider** (`LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`):
- **Groq:** `https://api.groq.com/openai/v1` (e.g. `openai/gpt-oss-20b` — check live limits in Groq Console)
- **Cerebras / OpenRouter / Gemini OpenAI-compat / OpenAI:** swap the 3 env vars with zero code changes.

## Verification, Load Testing & CI

```bash
npm run lint              # ESLint check across server/src
npm run test:unit         # Engine invariants (5,000 balls), auth, validation, AI guardrails, ring buffer
npm run test:integration  # Real MongoDB replica set contracts, 50-client WS replay, 20x pred race, chat 422/429/503
npm run build             # Production Vite client bundle

# Against a running server (local or deployed):
node scripts/smoke.js --url http://localhost:4000
node scripts/load-ws.js --url http://localhost:4000 --clients 50 --balls 30
```

## Deployment & Operational Runbook
- Single-origin deployment: `npm run build` outputs `client/dist`; Express serves `/api` and `/ws` **before** SPA fallback.
- Use always-on hosting with WebSocket upgrade support, HTTPS/WSS, and no idle sleep.
- Runtime role entrypoints:
  - `web`: `node server/src/index.js`
  - `simulator`: `node server/src/matches/simulator-runner.js` (single replica only)
  - `worker`: `node server/src/ai/worker-runner.js`
- Monitor `GET /api/health` (exact `{"status":"ok"}`) and `GET /api/internal/metrics` (`lastBallAgeMs`, `ws.totalClients`, `ai.jobsPending`, `ai.rateLimited429`).

## Measured Local Benchmark Results
Measured on `2026-12-24` against localhost (`127.0.0.1`), Node `v24.21.0`, local MongoDB 8.0 single-node replica set (`rs0`), `BALL_INTERVAL_MS=500`, `scripts/load-ws.js --clients 50 --balls 20 --disconnect 10` *(re-run against your deployed public HTTPS/WSS URL before submission)*:
- **Clients:** `50` simultaneous native WS clients (`10` disconnected mid-stream and reconnected after 5 balls)
- **Correctness:** `missing: 0`, `duplicates: 0`, `outOfOrder: 0`
- **Arrival spread across clients:** P50 `0.9 ms` · P95 `3.18 ms` · P99 `3.18 ms` · max `3.18 ms`
- **Generated-to-receive latency:** P50 `18 ms` · P95 `33 ms` · P99 `34 ms` · max `34 ms` (target: `<= 1000 ms`)

## Known Limitations
- Simulated T20 rules omit byes, leg byes, run-outs, weather/DLS, and super overs (see [docs/cricket-rules.md](./docs/cricket-rules.md)).
- Free-tier LLM quotas cannot sustain nonstop 24/7 commentary at 2.5s/ball (~34,560 calls/day). The system degrades honestly to labeled `source: "fallback"` commentary and retries when quota recovers.
- Exact API/WS contracts are documented in [docs/api.md](./docs/api.md); architectural tradeoffs and concurrency proofs are in [ARCHITECTURE.md](./ARCHITECTURE.md).
