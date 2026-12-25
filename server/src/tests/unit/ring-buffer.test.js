import { describe, expect, it } from 'vitest';
import { BallRingBuffer } from '../../realtime/replay.js';

describe('BallRingBuffer', () => {
  it('stores contiguous balls, ignores duplicates, and serves ranges', () => {
    const buf = new BallRingBuffer(5);
    for (let s = 1; s <= 5; s += 1) {
      buf.push({ seq: s, val: s });
    }
    // Duplicate ignored
    buf.push({ seq: 5, val: 999 });
    expect(buf.getEntry(5).ball.val).toBe(5);

    const range = buf.getContiguousRange(1, 4);
    expect(range.map((e) => e.seq)).toEqual([2, 3, 4]);

    // Overflow evicts seq 1 and 2
    buf.push({ seq: 6, val: 6 });
    buf.push({ seq: 7, val: 7 });
    expect(buf.getContiguousRange(0, 3)).toBeNull();
    expect(buf.getContiguousRange(2, 7).map((e) => e.seq)).toEqual([3, 4, 5, 6, 7]);
  });

  it('resets safely on non-contiguous jump to prevent serving gaps', () => {
    const buf = new BallRingBuffer(10);
    buf.push({ seq: 1 });
    buf.push({ seq: 2 });
    buf.push({ seq: 5 }); // gap jump
    expect(buf.getContiguousRange(0, 5)).toBeNull();
    expect(buf.getEntry(5).seq).toBe(5);
  });
});
