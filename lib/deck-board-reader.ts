const storageKey = 'tg-deck-board-v2';

/** A saved per-tab snapshot is displayed only after an authenticated revalidation. */
export function createDeckBoardReader<T>(loginDestination = '/admin/production') {
  let etag: string | null = null;
  let board: T | null = null;
  let sequence = 0;
  let storage: Storage | undefined;
  try {
    storage = sessionStorage;
    storage.removeItem('tg-deck-board-v1');
    const saved = JSON.parse(storage.getItem(storageKey) || 'null');
    if (/^(?:W\/)?"deck-board-v2-\d+"$/.test(saved?.etag) && saved.board
      && ['cards', 'columns', 'clients', 'assignees'].every(key => Array.isArray(saved.board[key]))) {
      etag = saved.etag;
      board = saved.board;
    }
  } catch { /* A missing, full or unavailable per-tab store falls back to a full read. */ }

  return async function readBoard(signal?: AbortSignal): Promise<T | null> {
    const request = ++sequence;
    const response = await fetch('/api/admin/production-board', {
      cache: 'no-store', signal,
      headers: etag ? { 'If-None-Match': etag } : {},
    });
    if (request !== sequence || signal?.aborted) return null;
    if (response.status === 401) {
      etag = null;
      board = null;
      try { storage?.removeItem(storageKey); } catch { /* Storage can be disabled. */ }
      location.replace(`/login?next=${encodeURIComponent(loginDestination)}`);
      return null;
    }
    // 304 has no JSON body. Reusing the same object also avoids idle rerenders.
    if (response.status === 304) return board;
    const payload = await response.json();
    if (request !== sequence || signal?.aborted) return null;
    if (!response.ok) throw new Error(payload.error || 'Unable to open the production board.');
    etag = response.headers.get('ETag');
    board = payload as T;
    try {
      if (etag) storage?.setItem(storageKey, JSON.stringify({ etag, board }));
      else storage?.removeItem(storageKey);
    } catch { /* Keep using the in-memory snapshot when storage is unavailable. */ }
    return board;
  };
}
