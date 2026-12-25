const PREFIX = 'krikbuzz_cursor_v1:';

export function saveSnapshotCursor(matchId, { lastSeq, match }) {
  try {
    const payload = {
      lastSeq: Number(lastSeq || 0),
      match,
      savedAt: new Date().toISOString(),
    };
    localStorage.setItem(`${PREFIX}${matchId}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function loadSnapshotCursor(matchId) {
  try {
    const raw = localStorage.getItem(`${PREFIX}${matchId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Number.isSafeInteger(parsed.lastSeq)) return null;
    return parsed;
  } catch {
    return null;
  }
}
