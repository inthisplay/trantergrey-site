import type { CardSignalFields } from './card-signal';

export type TeamDeckColumn = { id: string; name: string; cardCount: number; color?: string | null };
export type TeamDeckCard = CardSignalFields & { id: string; title: string; client: string; columnSourceId: string; dueOn: string | null; updatedAt?: string | null };
export type TeamDeckBucket = { items: TeamDeckCard[]; nextCursor: string | null; loading?: boolean };
type Snapshot = { columns: TeamDeckColumn[]; cardsByColumn: Record<string, TeamDeckBucket> };
const storageKey = 'tg-team-deck-v1';
const endpoint = '/api/internal/v1/boards/production';

/** Revalidate the whole loaded view with one cheap revision read. */
export function createTeamDeckReader() {
  let etag: string | null = null;
  let snapshot: Snapshot | null = null;
  let sequence = 0;
  let storage: Storage | undefined;
  try {
    storage = sessionStorage;
    const saved = JSON.parse(storage.getItem(storageKey) || 'null');
    if (/^(?:W\/)?"deck-columns-v1-\d+"$/.test(saved?.etag) && Array.isArray(saved.snapshot?.columns)
      && saved.snapshot.cardsByColumn && Object.values(saved.snapshot.cardsByColumn).every((bucket: unknown) =>
        bucket && typeof bucket === 'object' && 'items' in bucket && Array.isArray(bucket.items))) {
      etag = saved.etag;
      snapshot = saved.snapshot;
    }
  } catch { /* Missing or unavailable per-tab storage falls back to fresh reads. */ }

  function invalidate() {
    sequence++;
    etag = null;
    snapshot = null;
    try { storage?.removeItem(storageKey); } catch { /* Storage can be disabled. */ }
  }

  async function read(loaded: Record<string, TeamDeckBucket>, signal?: AbortSignal): Promise<Snapshot | null> {
    const request = ++sequence;
    const current = () => request === sequence && !signal?.aborted;
    async function fetchData(url: string, headers?: Record<string, string>) {
      const response = await fetch(url, { cache: 'no-store', signal, headers });
      if (response.status === 401 && current()) {
        invalidate();
        location.assign(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
        throw new Error('Sign in to open The Deck.');
      }
      return response;
    }
    let response = await fetchData(endpoint, etag ? { 'If-None-Match': etag } : {});
    if (!current()) return null;
    if (response.status === 304) return snapshot;
    for (let attempt = 0; attempt < 3; attempt++) {
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message || 'Unable to load The Deck.');
      const nextTag = response.headers.get('ETag');
      const columns = payload.data.columns as TeamDeckColumn[];
      const wanted = columns.filter(column => loaded[column.id] || ['in progress', 'edit'].includes(column.name.toLowerCase()));
      const entries = await Promise.all(wanted.map(async column => {
        const target = Math.max(30, loaded[column.id]?.items.length || 0);
        const items: TeamDeckCard[] = [];
        let cursor: string | null = null;
        do {
          const pageResponse = await fetchData(`/api/internal/v1/cards?columnId=${encodeURIComponent(column.id)}&limit=30${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
          const page = await pageResponse.json();
          if (!pageResponse.ok) throw new Error(page.error?.message || 'Unable to load cards.');
          items.push(...page.data);
          cursor = page.meta?.nextCursor || null;
        } while (cursor && items.length < target && current());
        return [column.id, { items, nextCursor: cursor }] as const;
      }));
      if (!current()) return null;
      // Changes while paging must not label older cards with a newer revision.
      response = await fetchData(endpoint, nextTag ? { 'If-None-Match': nextTag } : {});
      if (!current()) return null;
      if (response.status !== 304) continue;
      etag = nextTag;
      snapshot = { columns, cardsByColumn: Object.fromEntries(entries) };
      try { storage?.setItem(storageKey, JSON.stringify({ etag, snapshot })); } catch { /* Retain the memory cache. */ }
      return snapshot;
    }
    throw new Error('The board is changing. Please try again.');
  }
  return { read, invalidate };
}
