# Krikbuzz Live — Architecture & Engineering Design

## 1. High-Level Architecture

Krikbuzz Live is a **modular monolith** backed by a **MongoDB replica set** (sole source of truth for cricket state, sequence order, predictions, chat, and durable job queues) and **Redis** (transport Pub/Sub hints + atomic Lua sliding-window rate limits).

```mermaid
flowchart LR
  UI["React + Vite + Tailwind\n(mobile-first client)"] -->|HTTPS /api| API["Express REST API"]
  UI -->|WSS /ws?matchId=demo&since=N| HUB["Native ws Hub\n(replay + live fan-out)"]
  API --> MONGO[("MongoDB Replica Set\n(source of truth)")]
  API --> REDIS[("Redis\n(Pub/Sub + Lua limits)")]
  SIM["Single-Writer Simulator\n(fenced DB lease + epoch)"] -->|multi-doc tx| MONGO
  SIM -->|outbox wake| REDIS
  REDIS -->|hints only| HUB
  HUB -->|ascending replay & poll| MONGO
  WORKER["AI Worker\n(off hot path)"] -->|claim aiJobs lease| MONGO
  WORKER --> LLM["OpenAI-compatible LLM\n(Groq / Cerebras / etc.)"]
```

### Runtime Roles
- `server/src/index.js` — HTTP API + native `ws` hub (single-origin also serves `client/dist`).
- `server/src/matches/simulator-runner.js` — single active writer for deliveries (`SIMULATOR_ENABLED=false` on extra web replicas).
- `server/src/ai/worker-runner.js` — async commentary & innings summary worker (`WORKER_ENABLED=false` on extra web replicas).

For MVP single-instance deployment, `web` runs all roles in one process. For **G1 two-instance verification**, run `web ×2` (`SIMULATOR_ENABLED=false`, `WORKER_ENABLED=false`), `simulator ×1`, and `worker ×1` sharing Atlas/replica-set MongoDB and Redis.

## 2. Module Responsibilities

| Module | Files | Responsibility |
|---|---|---|
| `config` | `env.js`, `mongo.js`, `redis.js` | Boot env validation, Mongoose connection & index enforcement, 3 Redis clients |
| `auth` | `model.js`, `service.js`, `middleware.js`, `routes.js` | Bcrypt (12), HS256 JWT allowlist, DB-verified admin RBAC |
| `matches` | `models.js`, `roster.js`, `engine.js`, `simulator.js`, `routes.js`, `simulator-runner.js` | All 14 Mongoose models, pure T20 engine, transactional writer, REST reads |
| `realtime` | `replay.js`, `subscriber.js`, `hub.js` | Ring buffer, Mongo primary replay, Redis hint listener, race-free WS hub |
| `predictions` | `scoring.js`, `service.js`, `routes.js` | Shared-revision prediction lock, idempotent settlement, derived leaderboard |
| `chat` | `moderation.js`, `rateLimit.js`, `routes.js` | Local + LLM moderation, Lua 5/10s limiter, blocked-count audit |
| `ai` | `provider.js`, `commentary.js`, `ask.js`, `summary.js`, `worker.js`, `worker-runner.js` | Circuit-broken OpenAI-compat adapter, grounded commentary, deterministic Ask, G2 summary |
| `jobs` | `outbox.js`, `leases.js` | At-least-once post-commit outbox dispatcher & fenced DB lease/epoch |

## 3. Database Schema & Key Unique Indexes

All unique indexes are installed and verified via `ensureAllIndexes()` **before** accepting traffic:
- `users`: unique `emailNormalized`
- `matches`: `_id` (`"demo"`), `revision` (CAS lock boundary), `lastSeq`, `cycleId`, `predictionWindow`
- `balls`: unique `(matchId, seq)`, query index `(matchId, cycleId, innings, over, seq)`
- `matchCycles`: unique `(matchId, cycleId)`
- `inningsStats`: unique `(matchId, cycleId, innings)`
- `predictions`: unique `(matchId, cycleId, innings, over, userId)`, index `(matchId, cycleId, status, innings, over)`
- `overResults`: unique `(matchId, cycleId, innings, over)`, index `(settled, completedAtSeq)`
- `messages`: index `(matchId, createdAt, _id)` (approved messages only)
- `moderationMetrics`: unique `(matchId, day, reasonCode)` (aggregate blocked counts, no sensitive text)
- `outbox`: unique `eventId`, index `(status, nextAttemptAt, claimedUntil)`
- `aiJobs`: unique `(kind, matchId, targetKey)`, index `(status, nextAttemptAt, claimedUntil)`
- `summaries`: unique `(matchId, cycleId, innings)`
- `simulatorCommands`: unique `commandId`, index `(matchId, status, createdAt)`
- `writerLeases`: `_id` (`matchId`), `ownerId`, `epoch`, `leaseUntil`

## 4. Critical Transaction Boundaries

1. **Delivery Commit (`simulator.js`):** One MongoDB transaction verifies fenced writer lease, CAS-updates `matches` (`WHERE revision == oldRevision`), inserts immutable `balls` (`seq = lastSeq + 1`), updates `inningsStats`, inserts `overResults` on over/innings end, records `matchCycles` on cycle end, inserts unique `aiJobs` (commentary + G2 summary), marks admin `simulatorCommands` processed, and enqueues `outbox`. Outbox/WS broadcast happens **only after commit**.
2. **Prediction Lock (`predictions/service.js`):** Both `POST /predictions` and the simulator's first-delivery lock conditionally update the **exact same `matches` document** (`revision` + `predictionWindow.open: true` + `cycleId/innings/over`). A race loser retries and sees `LOCKED` (`409`); unique DB index blocks concurrent duplicates (`409`).
3. **Idempotent Settlement (`predictions/scoring.js`):** Updates only `status: "pending"` predictions with **absolute** `points`/`status` (never `$inc`), then marks `overResult.settled = true`. Re-running settlement produces identical state. Leaderboard is derived via aggregation on active `cycleId`.

## 5. Race-Free WebSocket Replay Protocol

```mermaid
sequenceDiagram
  participant C as Client (since=102)
  participant H as Native WS Hub
  participant M as MongoDB Primary
  C->>H: Upgrade /ws?matchId=demo&since=102
  H->>H: Register session (mode=REPLAY) BEFORE await
  H->>M: Read primary lastSeq (H=105)
  Note over H: Concurrent commit 106 raises session.pending=106
  H->>M: Drain (102, 106] ascending contiguous batches
  H-->>C: ball 103, 104, 105, 106
  H->>H: Synchronous (no await): switch mode=LIVE
  H-->>C: replay_complete {lastSeq: 106}
  H-->>C: live ball 107, 108...
```

- Redis Pub/Sub carries only `{matchId, seq}` hints; duplicate or out-of-order signals are harmless.
- A per-match global `lastSeq` poller (`~350ms`) recovers automatically if Redis drops a notification.
- Caught-up `LIVE` sessions share a single pre-serialized JSON frame via a bounded 256-ball ring buffer.
- Heartbeat ping/pong every 25s; slow consumers exceeding `bufferedAmount > 256 KB` are closed with `1013`.
- Future/invalid cursors (`since > lastSeq`) close with `1008` (Policy Violation).

## 6. AI Guardrails & Failure Modes

- **Commentary (off hot path):** Worker claims durable `aiJobs` via atomic lease tokens. Input contains only immutable ball facts + display names. Output validator rejects multiline, `> 160` char, or **any unverified numeric token** not present in ball facts. When LLM fails/rate-limits, clearly labeled `source: "fallback"` renders and remains retryable so genuine `source: "ai"` overwrites it on recovery.
- **Ask the Match:** LLM classifies intent into an allowlisted enum (`top_scorer`, `score`, `best_bowler`, `last_over`, `latest_ball`, `target`, `unsupported`); if unavailable, a deterministic keyword classifier runs. Answers are computed strictly by deterministic functions against a consistent primary snapshot (`asOfSeq`). Prompt injection, historical/weather queries, and future-winner questions are refused honestly.
- **Chat Moderation:** Redis Lua sliding window (5 attempts / 10s, counting blocked attempts) fails closed (`503`) if Redis is unavailable. Local abuse filter + structured LLM classifier returns `422` for abuse (no sensitive text stored) and `503` on classifier outage (never published).

## 7. Scaling to 100,000 Concurrent Fans (Bottlenecks & Mitigations)

At ~1 KB per ball every 2.5s, raw outbound egress alone is `~40 MB/s (~320 Mbps)` before TLS/TCP framing overhead.
- **What breaks first:** socket/file-descriptor limits, burst reconnect storms (thundering herd on MongoDB replay), load balancer idle timeouts, outbound bandwidth, fan chat moderation throughput, and LLM quota (34,560 commentary calls/day at 2.5s/ball).
- **Mitigations:** horizontally partition clients across stateless WS hub instances fed by Redis Pub/Sub (single writer simulator), serialize each live ball once per hub, enforce `bufferedAmount` backpressure, jittered exponential reconnect backoff (capped at 10s), bounded ring buffer serving recent reconnects from RAM, and separate LLM workload budgets/batching.

## 8. Documented Assumptions & Tradeoffs
- **Mongoose** chosen over raw MongoDB driver for clear schemas and developer readability; `.lean()` used on hot read/replay paths to avoid hydration overhead.
- **One-based overs (`1..20`)** and legal slot (`1..6`), reused for illegal deliveries.
- **Simplified T20 cricket rules** (see [docs/cricket-rules.md](./cricket-rules.md)).
- **Cycle-specific leaderboard** (active `cycleId`, standard competition ranking `1, 1, 3`).
- **Adjacent prediction points:** `10` exact / `3` adjacent / `0` opposite; partial terminal overs and unplayed future windows are `void` (`0` points).
- **ASCII bucket strings:** `"0-5"`, `"6-10"`, `"11+"`.
- **Dedicated `simulatorCommands` collection** keeps inbound admin commands separated from outbound `outbox`.
- **Known limitation:** Continuous 24/7 AI commentary at 2.5s/ball (~34.5k calls/day) exceeds free-tier daily quotas on Groq/Gemini/OpenRouter; fallback protects continuity while a paid small-model tier or commentary batching is recommended for continuous live AI compliance.
