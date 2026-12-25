import { BallModel, MatchModel } from '../matches/models.js';
import { serializeBallEvent } from '../matches/simulator.js';

export class RetryableGapError extends Error {
  constructor(message = 'Sequence gap detected during replay') {
    super(message);
    this.name = 'RetryableGapError';
  }
}

/**
 * Fetch the committed high-water mark `lastSeq` for a match directly from MongoDB primary.
 * Returns null if match does not exist.
 */
export async function getCommittedLastSeq(matchId) {
  const doc = await MatchModel.findById(matchId, { lastSeq: 1 })
    .read('primary')
    .lean();
  if (!doc) return null;
  return Number(doc.lastSeq);
}

/**
 * Fetch up to `limit` committed ball events with seq in (afterSeq, upToSeq],
 * strictly ordered ascending from MongoDB primary.
 */
export async function fetchBallsRange(matchId, afterSeq, upToSeq, limit = 500) {
  const rows = await BallModel.find({
    matchId,
    seq: { $gt: afterSeq, $lte: upToSeq },
  })
    .sort({ seq: 1 })
    .limit(limit)
    .read('primary')
    .lean();

  return rows.map((row) => serializeBallEvent(row));
}

/**
 * Bounded per-match ring buffer (optimization only; MongoDB remains source of truth).
 * Enables zero-DB-query live fan-out for caught-up clients.
 */
export class BallRingBuffer {
  constructor(capacity = 256) {
    this.capacity = capacity;
    this.items = []; // entries: { seq, wire, json }
  }

  push(ball) {
    const seq = ball.seq;
    const last = this.items[this.items.length - 1];
    if (last && seq <= last.seq) {
      // Ignore duplicates / out-of-order fills
      return last.seq === seq ? last : null;
    }
    if (last && seq !== last.seq + 1) {
      // Non-contiguous jump: reset buffer to preserve contiguity guarantee
      this.items = [];
    }
    const entry = {
      seq,
      ball,
      json: JSON.stringify(ball),
    };
    this.items.push(entry);
    if (this.items.length > this.capacity) {
      this.items.shift();
    }
    return entry;
  }

  getEntry(seq) {
    if (this.items.length === 0) return null;
    const firstSeq = this.items[0].seq;
    const lastSeq = this.items[this.items.length - 1].seq;
    if (seq < firstSeq || seq > lastSeq) return null;
    const idx = seq - firstSeq;
    const entry = this.items[idx];
    return entry && entry.seq === seq ? entry : null;
  }

  getContiguousRange(afterSeq, upToSeq) {
    if (this.items.length === 0) return null;
    const firstSeq = this.items[0].seq;
    const lastSeq = this.items[this.items.length - 1].seq;
    const start = afterSeq + 1;
    if (start < firstSeq || upToSeq > lastSeq || start > upToSeq) {
      return null;
    }
    const out = [];
    for (let s = start; s <= upToSeq; s += 1) {
      const entry = this.items[s - firstSeq];
      if (!entry || entry.seq !== s) return null;
      out.push(entry);
    }
    return out;
  }

  clear() {
    this.items = [];
  }
}
