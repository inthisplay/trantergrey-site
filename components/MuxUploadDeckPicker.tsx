'use client';

import { useEffect, useRef, useState } from 'react';
import { useRetryId } from './useRetryId';
import { UiIcon } from './UiIcon';
import { ExternalLink } from 'pixelarticons/react';
import { loadMuxDeckCards, type MuxDeckCard } from '@/lib/mux-deck-cards';
import { muxDeckComment, type UploadDeckVideo, type MuxDeckGroup } from '@/lib/mux-deck-comment';

export type { UploadDeckVideo } from '@/lib/mux-deck-comment';

export function MuxUploadDeckPicker({ client, videos, group, onClose, onAdded }: { client: string; videos: UploadDeckVideo[]; group?: MuxDeckGroup; onClose: () => void; onAdded: (title: string) => void }) {
  const [cards, setCards] = useState<MuxDeckCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [posting, setPosting] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const busy = useRef(false);
  const retryCommentId = useRetryId();
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    closeButton.current?.focus();
    return () => { previousFocus?.focus(); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(''); setCards([]); setSelectedId('');
    const timer = window.setTimeout(async () => {
      try {
        const found = await loadMuxDeckCards(client, query, controller.signal);
        if (!controller.signal.aborted) setCards(found);
      } catch (reason) {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Unable to load Deck cards.');
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }, query.trim() ? 200 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [client, query]);
  async function add() {
    if (!selectedId || busy.current || uncertain) return;
    const body = muxDeckComment(videos, group);
    // Keep the same request ID for identical submissions to the rich-comment endpoint.
    if (JSON.stringify(body).length > 10000) { setError(group ? 'This group is too large for one Deck comment. No videos were added. Use its public link or split it into smaller groups.' : 'This batch is too large for one Deck comment. Save the uploads, then add smaller groups from the library.'); return; }
    busy.current = true; setPosting(true); setError('');
    try {
      const response = await fetch(`/api/admin/production-board/${encodeURIComponent(selectedId)}/comments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requestId: retryCommentId({ cardId: selectedId, body }), body }) });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error || 'The comment could not be confirmed.');
      onAdded(cards.find(card => card.id === selectedId)?.title || 'the Deck card');
    } catch {
      setUncertain(true);
      setError('Could not confirm the comment. Check the Deck card before trying again; it may have been added. Your uploads are unchanged.');
    } finally { setPosting(false); busy.current = false; }
  }
  const matches = cards.filter(card => `${card.title} ${card.client}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <div className="mux-bulk-modal mux-upload-deck-modal" role="dialog" aria-modal="true" aria-labelledby="upload-deck-heading" onMouseDown={() => !posting && onClose()} onKeyDown={event => {
    if (event.key === 'Escape' && !posting) { event.stopPropagation(); onClose(); }
    if (event.key === 'Tab') {
      const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input, a[href]'));
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  }}><div onMouseDown={event => event.stopPropagation()}>
    <button ref={closeButton} type="button" className="mux-bulk-modal-close" aria-label="Close Deck picker" disabled={posting} onClick={onClose}><UiIcon name="close" /></button>
    <form className="mux-bulk-simple-form" onSubmit={event => { event.preventDefault(); void add(); }}>
      <h3 id="upload-deck-heading">Add to Deck</h3><small>{query.trim() ? 'Searching all Deck cards.' : client.trim() ? `Suggested cards for ${client}. Search to find any Deck card.` : 'All Deck cards.'} {group ? `Add “${group.title}” with all ${videos.length} videos and a public-page button as one comment.` : `Add ${videos.length === 1 ? 'this video' : `these ${videos.length} videos`} as one comment.`}</small>
      <label><span>Search cards</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search all cards by title or client" disabled={posting} /></label>
      {error && <small role="alert">{error}</small>}
      {loading ? <span>Loading cards…</span> : <div className="mux-upload-deck-results">{matches.map(card => <div className="mux-upload-deck-result" key={card.id}><button type="button" disabled={posting || uncertain} aria-pressed={selectedId === card.id} onClick={() => setSelectedId(card.id)}><span>{card.title}</span><small>{card.client || 'No client'}</small></button><a href={`/app/deck?card=${encodeURIComponent(card.id)}`} target="_blank" rel="noreferrer noopener" aria-label={`Open ${card.title} in a new tab`} title="Open card in a new tab"><ExternalLink aria-hidden="true" /></a></div>)}{!matches.length && <span>No matching cards.</span>}</div>}
      {uncertain && <a href={`/app/deck?card=${encodeURIComponent(selectedId)}`} target="_blank" rel="noreferrer">Check Deck card</a>}
      <button type="submit" disabled={!selectedId || posting || uncertain || loading}>{posting ? 'Adding…' : 'Add as comment'}</button>
    </form>
  </div></div>;
}
