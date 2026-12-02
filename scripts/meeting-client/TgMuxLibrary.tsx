import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAppSelector } from '../../../store';

type Video = { id: string; title: string; client: string | null; duration: number; thumbnailUrl: string | null; url: string };
type Result = { data?: Video[]; meta?: { nextCursor: string | null; total: number }; error?: string };

export default function TgMuxLibrary({ selectedUrl, setSelectedUrl }: {
  selectedUrl: string; setSelectedUrl: React.Dispatch<React.SetStateAction<string>>;
}) {
  const token = useAppSelector(state => state.session.token);
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const [query, setQuery] = useState('');
  const [videos, setVideos] = useState<Video[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selection, setSelection] = useState<Video | null>(null);
  const generation = useRef(0);

  const load = useCallback(async (search: string, after: string | null, signal: AbortSignal, version: number) => {
    setLoading(true); setError('');
    try {
      const params = new URLSearchParams({ query: search, limit: '12' });
      if (after) params.set('cursor', after);
      const response = await fetch(`/api/meet/videos?${params}`, {
        headers: { Authorization: `Bearer ${tokenRef.current}` }, cache: 'no-store', signal,
      });
      const result: Result = await response.json();
      if (!response.ok) throw new Error(result.error || 'The Mux library could not be loaded.');
      if (generation.current !== version) return;
      setVideos(old => after ? [...old, ...(result.data || [])] : result.data || []);
      setCursor(result.meta?.nextCursor || null); setTotal(result.meta?.total || 0);
    } catch (failure) {
      if (signal.aborted || generation.current !== version) return;
      setError(failure instanceof Error ? failure.message : 'The Mux library could not be loaded.');
    } finally {
      if (!signal.aborted && generation.current === version) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const version = ++generation.current;
    setVideos([]); setCursor(null); setTotal(0); setError(''); setLoading(true);
    const timer = setTimeout(() => { void load(query.trim(), null, controller.signal, version); }, 250);
    return () => { clearTimeout(timer); controller.abort(); generation.current += 1; };
  }, [query, load]);

  function retry() {
    setVideos([]); setCursor(null);
    void load(query.trim(), null, new AbortController().signal, ++generation.current);
  }

  function more() {
    if (cursor && !loading) void load(query.trim(), cursor, new AbortController().signal, generation.current);
  }

  return <section className="tg-meet-library" aria-label="Mux video library">
    <label className="tg-meet-library-search">Search the Mux library
      <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Title, client or tag" />
    </label>
    <p className="tg-meet-library-note">Choose a video, then press Play to share it with everyone. Only public, ready videos appear.</p>
    {selection && selectedUrl === selection.url && <p className="tg-meet-library-selected" role="status">Selected: {selection.title}</p>}
    {error && <div role="alert" className="tg-meet-library-error"><p>{error}</p><button type="button" onClick={retry}>Try again</button></div>}
    <div className="tg-meet-library-results" aria-busy={loading}>
      {videos.map(video => <button type="button" key={video.id} className="tg-meet-library-video" aria-pressed={selectedUrl === video.url} onClick={() => { setSelectedUrl(video.url); setSelection(video); }}>
        {video.thumbnailUrl ? <img src={video.thumbnailUrl} alt="" loading="lazy" /> : <span className="tg-meet-library-no-thumb">Video</span>}
        <span><strong>{video.title}</strong><small>{video.client || 'Unassigned'} · {Math.floor(video.duration / 60)}:{String(Math.floor(video.duration % 60)).padStart(2, '0')}</small></span>
        <span className="tg-meet-library-choice">{selectedUrl === video.url ? 'Selected' : 'Select'}</span>
      </button>)}
      {!loading && !error && videos.length === 0 && <p>No matching videos.</p>}
    </div>
    <div className="tg-meet-library-pagination" aria-live="polite">
      <span>{loading ? 'Loading videos…' : `${videos.length} of ${total} videos`}</span>
      {cursor && <button type="button" onClick={more} disabled={loading}>Load more</button>}
    </div>
  </section>;
}
