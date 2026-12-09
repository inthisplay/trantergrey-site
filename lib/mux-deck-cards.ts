export type MuxDeckCard = { id: string; title: string; client: string };

/** Client suggestions when idle; an explicit search always covers the whole Deck. */
export async function loadMuxDeckCards(client: string, query: string, signal: AbortSignal): Promise<MuxDeckCard[]> {
  const search = query.trim();
  const suggestedClient = client.trim();
  const found: MuxDeckCard[] = [];
  let cursor: string | null = null;
  do {
    const params = new URLSearchParams({ limit: '100' });
    if (search) params.set('query', search);
    else if (suggestedClient) params.set('client', suggestedClient);
    if (cursor) params.set('cursor', cursor);
    const response = await fetch(`/api/internal/v1/cards?${params}`, { cache: 'no-store', signal });
    const payload = await response.json() as { data?: MuxDeckCard[]; meta?: { nextCursor?: string | null }; error?: { message?: string } };
    if (!response.ok) throw new Error(payload.error?.message || 'Unable to load Deck cards.');
    found.push(...(payload.data || []).filter(card => search || !suggestedClient || card.client.trim().toLocaleLowerCase() === suggestedClient.toLocaleLowerCase()));
    cursor = payload.meta?.nextCursor || null;
  } while (cursor);
  return found;
}
