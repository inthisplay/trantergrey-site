export function requestMuxLibraryRefresh() {
  return fetch('/api/admin/mux-refresh', {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(60000),
  });
}

/** One fresh snapshot per mounted library, shared by concurrent/filter reads. */
export function createMuxLibraryRefresh() {
  let initial: Promise<void> | undefined;
  let inFlight: Promise<void> | undefined;
  function refresh() {
    if (!inFlight) {
      inFlight = (async () => {
        const response = await requestMuxLibraryRefresh();
        if (!response.ok) throw new Error('The Mux cache could not be refreshed. Displayed videos may be out of date.');
      })().finally(() => { inFlight = undefined; });
    }
    return inFlight;
  }
  return { ensure: () => initial ??= refresh(), retry: () => initial = refresh() };
}

/** Apply deletion confirmations even to an older response that arrives later. */
export function excludeDeletedMuxAssets<T extends { id: string }>(assets: T[], deleted: ReadonlySet<string>): T[] {
  return assets.filter(asset => !deleted.has(asset.id));
}

type LibraryPage<T> = { assets?: T[]; pageAssetIds?: string[]; nextCursor?: number | null };

/** Revalidate the loaded range before replacing it, retaining first-page metadata. */
export async function restoreMuxLibraryPages<T extends { id: string }, P extends LibraryPage<T>>(
  first: P,
  loadedCount: number,
  readPage: (cursor: number) => Promise<P>,
  isCurrent: () => boolean,
): Promise<P> {
  const assets = new Map((first.assets ?? []).map(asset => [asset.id, asset]));
  const ids = new Set(first.pageAssetIds ?? []);
  let nextCursor = first.nextCursor ?? null;
  while (nextCursor !== null && nextCursor < loadedCount && isCurrent()) {
    const cursor = nextCursor;
    const page = await readPage(cursor);
    for (const asset of page.assets ?? []) assets.set(asset.id, asset);
    for (const id of page.pageAssetIds ?? []) ids.add(id);
    nextCursor = page.nextCursor ?? null;
    if (nextCursor !== null && nextCursor <= cursor) throw new Error('The library returned an invalid page cursor. Please retry.');
  }
  return { ...first, assets: [...assets.values()], pageAssetIds: [...ids], nextCursor };
}
