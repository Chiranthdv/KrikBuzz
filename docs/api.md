# Krikbuzz Live — HTTP & WebSocket API Reference

Base URL: `/api`. JSON request/response bodies. Protected endpoints require `Authorization: Bearer <token>`.

## Mandatory HTTP Endpoints

| Method & Path | Auth | Request / Response |
|---|---|---|
| `GET /api/health` | Public | `200 {"status":"ok"}` |
| `POST /api/auth/signup` | Public | `{email, password, name}` → `201 {token, user}` (always `role:"fan"`; duplicate → `409`) |
| `POST /api/auth/login` | Public | `{email, password}` → `200 {token, user}` (invalid → generic `401`) |
| `GET /api/matches` | Public | `200 {matches:[MatchView]}` |
| `GET /api/matches/:id/balls?since=N` | Public | `200 {balls:[BallEvent]}` (`seq > N`, ascending, streamed from cursor; `since > lastSeq` → `409`) |
| `POST /api/matches/:id/predictions` | Fan/Admin | `{innings, over, bucket, cycleId?}` (`"0-5" \| "6-10" \| "11+"`) → `201 {prediction}` (dup/locked/stale → `409`) |
| `GET /api/matches/:id/leaderboard` | Public | `200 {leaderboard:[{userId, name, points, rank}]}` (active cycle; no email/hash) |
| `POST /api/matches/:id/chat` | Fan/Admin | `{text}` (1..300 chars) → `201 {message}` (`422` abuse, `429` 5/10s + `Retry-After`, `503` outage) |
| `POST /api/matches/:id/ask` | Public* | `{question}` (1..300 chars) → `200 {answer, asOfSeq, intent}` (*stricter IP quota anon; user ID quota authed) |
| `POST /api/matches/:id/simulate` | Admin | `202 {accepted:true, commandId}` (queues 1 delivery on single-writer simulator) |

## Companion Read Endpoints

- `GET /api/matches/:id` → `200 {match, summaries}`
- `GET /api/matches/:id/scorecard` → `200 {cycleId, innings, asOfSeq}`
- `GET /api/matches/:id/chat?limit=50` → `200 {messages}` (chronological ascending)
- `GET /api/matches/:id/predictions/me` (Bearer) → `200 {predictions}`
- `GET /api/internal/metrics` → operational aggregates (uptime, `lastSeq`, `lastBallAgeMs`, WS counts, AI job age/tokens/429s)

## Error Envelope

All errors return `{ "error": { "code": "...", "message": "..." } }`:
- `400` invalid body/query/cursor
- `401` missing/invalid/expired token or credentials
- `403` role denied (DB-verified)
- `404` unknown match or route
- `409` duplicate email / duplicate, locked, or stale prediction / cursor ahead of `lastSeq`
- `422` chat moderation rejection
- `429` rate limit exceeded (includes `Retry-After` header)
- `503` dependency unavailable (Redis or AI moderation fail-closed)

## Native WebSocket Protocol

Connect to:
```
GET /ws?matchId=demo&since=N
```
Missing `since` defaults to `0`. Invalid `since`, unknown `matchId`, or `since > lastSeq` closes with **`1008` (Policy Violation)**. Slow clients (`bufferedAmount > 256 KB`) or replay gaps close with **`1013` (Try Again Later)**.

Event types:
1. `ball` — authoritative committed delivery (`type`, `matchId`, `seq`, `cycleId`, `innings`, `over`, `ball`, `batterId`, `bowlerId`, `runsBat`, `extras`, `runs`, `isLegal`, `isWicket`, `kind`, `createdAt`, `scoreAfter`, `commentary`, `stateAfter`)
2. `replay_complete` — `{type:"replay_complete", matchId, lastSeq}` emitted once when transitioning atomically from `REPLAY` → `LIVE`
3. `commentary` — `{type:"commentary", matchId, ballSeq, text, source:"ai"|"fallback"}`
4. `chat` — `{type:"chat", matchId, message:{id, matchId, userId, displayName, text, createdAt}}`
5. `leaderboard` — `{type:"leaderboard", matchId, cycleId, version, leaderboard}`
6. `innings_summary` (G2) — `{type:"innings_summary", matchId, cycleId, innings, highlights:[...], source}`
