# Krikbuzz Live — Simulated T20 Cricket Rules (v1)

This document defines the deliberately bounded, deterministic T20 simulation rules used by `server/src/matches/engine.js`. It does **not** represent a real cricket match or full MCC Laws of Cricket.

## Teams & Rosters
- Fictional simulated teams: **Azure Strikers (`AZR`)** vs **Ember Titans (`EMB`)**.
- 11 players per team; each bowling unit has 7 eligible bowlers (3 all-rounders + 4 specialist bowlers).
- Bowling constraints: maximum **4 overs (24 legal balls)** per bowler per innings; **no consecutive overs** by the same bowler.

## Outcomes & Probabilities

| Outcome | Kind | Bat Runs | Extras | Legal Ball? | Wicket? | Default Weight |
|---|---|---:|---:|---|---|---:|
| Dot | `normal` | 0 | 0 | Yes | No | 29% |
| Single | `normal` | 1 | 0 | Yes | No | 32% |
| Double | `normal` | 2 | 0 | Yes | No | 10% |
| Triple | `normal` | 3 | 0 | Yes | No | 2% |
| Four | `normal` | 4 | 0 | Yes | No | 13% |
| Six | `normal` | 6 | 0 | Yes | No | 5% |
| Wicket | `wicket` | 0 | 0 | Yes | Yes (`bowled`/`caught`) | 5% |
| Wide | `wide` | 0 | 1 | No | No | 3% |
| No-ball | `noball` | 0 | 1 | No | No | 1% |

## Key v1 Simplifications
- No byes, leg byes, run-outs, penalty runs, batter runs off wides/no-balls, or weather/DLS adjustments.
- **Free hit:** triggered by a `noball`, persists across subsequent illegal deliveries (`wide`/`noball`), and clears on the next legal delivery. Bowled/caught wickets are suppressed on free hits (converted to a dot ball).
- **Batters:** legal deliveries increment balls faced; wides/no-balls do not.
- **Bowlers:** charged all modeled runs (bat + extras); credited with wickets for modeled dismissals.

## Scoring & Sequence Math
- All calculations use integer arithmetic (never floating-point decimal overs):
  - `overs = "${Math.floor(legalBalls / 6)}.${legalBalls % 6}"`
  - `runRate = legalBalls > 0 ? round((6 * runs / legalBalls), 2) : 0`
  - `target = firstInningsRuns + 1`
- `over` is 1-based (`1..20`); `ball` is the 1-based legal slot (`1..6`), reused for illegal deliveries.
- `seq` is scoped to `matchId`, strictly increasing by `+1`, and **never resets** across innings or demo cycles.

## Boundary Example
- Before: `18/0`, `2.2` overs (`14` legal balls), next delivery slot: over `3`, ball `3`.
- **Wide:** `19/0`, `2.2` overs (`14` legal balls), next slot still over `3`, ball `3`.
- **Four:** `23/0`, `2.3` overs (`15` legal balls), `runRate = 9.20`.

## End Conditions & Prediction Windows
- An innings ends at `120` legal balls (`20.0`), `10` wickets, or when Innings 2 reaches `target`. Equal scores produce a **Tie** (no super over).
- First over window (`over: 1`) opens at cycle creation / innings break / cycle rollover.
- On the **first delivery** (legal or illegal) of an over, that over locks and the next eligible over window opens (`over + 1`). There is **no over 21**.
- Unfinished terminal overs and unplayed future over windows are marked `void` (0 prediction points). Completed overs are scored `10` (exact), `3` (adjacent), `0` (opposite) using ASCII buckets `"0-5"`, `"6-10"`, `"11+"`.
- During `cycle_break`, `match.cycleId` stays on the finished cycle so the terminal score remains visible while `predictionWindow.cycleId` advances to `cycleId + 1` (innings `1`, over `1`).
