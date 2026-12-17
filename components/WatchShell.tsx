'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { WatchDownloadIcon, WatchShareIcon } from './WatchActionIcons';
import { WatchHeaderActions } from './WatchHeader';
import { SoloVideoPlayer, selectorLabel, type SoloVideoVariant } from './SoloVideoPlayer';
import { ExternalLink } from 'pixelarticons/react';
import { CollectionDownloads } from './CollectionDownloads';
import { VideoModal, type ModalVideo } from './VideoModal';
import { ratioLabel, type VideoProjectCollection, type VideoProjectVariant } from '@/lib/video-projects-shared';

type VideoData = { replacedAt?: string | null; replacementOriginalDate?: string | null; originalCreatedAt?: string | null; uploadedAt?: string | null; pending?: boolean; clientLogoUrl?: string | null; title: string; client: string | null; description: string | null; unbrandedPublicPage: boolean; variants: SoloVideoVariant[]; collections: VideoProjectCollection[] };
type CollectionData = { client?: string | null; clientLogoUrl?: string | null; collection: VideoProjectCollection; downloadAssetIds: string[]; projects: Array<{ id: string; title: string; slug: string; client: string | null; variants: VideoProjectVariant[]; thumbnailUrl: string | null; thumbnailAspectRatio?: string | null }> };

function VideoTitle({ video }: { video: VideoData }) {
  const [showOriginal, setShowOriginal] = useState(false);
  const tooltipId = useId();
  const dateRef = useRef<HTMLDivElement>(null);
  const formatDate = (value?: string | null) => value && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' }).format(new Date(value)) : null;
  const dateValue = video.replacedAt || video.originalCreatedAt || video.uploadedAt;
  const dateLabel = formatDate(dateValue);
  const originalLabel = video.replacedAt ? formatDate(video.replacementOriginalDate) : null;
  useEffect(() => {
    if (!showOriginal) return;
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && !dateRef.current?.contains(event.target)) setShowOriginal(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setShowOriginal(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [showOriginal]);
  return <div className="solo-video-title"><h1>{video.title}</h1>{dateLabel && <div className="solo-video-uploaded" ref={dateRef}>
    <time dateTime={dateValue!}>{dateLabel}</time>{originalLabel && <>
      <button type="button" className="solo-video-date-info" aria-label={`Original date: ${originalLabel}`} aria-describedby={tooltipId} aria-expanded={showOriginal}
        onPointerEnter={event => { if (event.pointerType === 'mouse') setShowOriginal(true); }} onPointerLeave={event => { if (event.pointerType === 'mouse') setShowOriginal(false); }}
        onFocus={() => setShowOriginal(true)} onBlur={() => setShowOriginal(false)} onClick={() => setShowOriginal(true)}>*</button>
      <span className="solo-video-date-tooltip" id={tooltipId} role="tooltip" hidden={!showOriginal}>Original date: {originalLabel}</span>
    </>}
  </div>}</div>;
}

export function WatchShell({ unbranded = false, linkBase = '/watch', compactPlayer = false, headerActions = false }: { unbranded?: boolean; linkBase?: string; compactPlayer?: boolean; headerActions?: boolean }) {
  const [videoFrameWidth, setVideoFrameWidth] = useState(0);
  const [logoFailed, setLogoFailed] = useState(false);
  const [video, setVideo] = useState<VideoData | null>(null);
  const [collection, setCollection] = useState<CollectionData | null>(null);
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const [copyNotice, setCopyNotice] = useState('');
  useEffect(() => {
    if (!downloadsOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDownloadsOpen(false);
    };
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest('.solo-collection-download')) setDownloadsOpen(false);
    };
    document.addEventListener('keydown', closeOnEscape);
    document.addEventListener('pointerdown', closeOutside);
    return () => {
      document.removeEventListener('keydown', closeOnEscape);
      document.removeEventListener('pointerdown', closeOutside);
    };
  }, [downloadsOpen]);
  async function copyCollectionUrl() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopyNotice('Copied!');
    } catch {
      setCopyNotice('Could not copy. Copy the URL from your address bar.');
    }
  }
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<(ModalVideo & { variants: SoloVideoVariant[]; href: string; previewAssetId?: string; hasRatioGroup: boolean }) | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [loadingSlug, setLoadingSlug] = useState('');
  const previewRequest = useRef<AbortController | null>(null);
  const previewTrigger = useRef<HTMLAnchorElement | HTMLButtonElement | null>(null);

  const closePreview = useCallback(() => {
    previewRequest.current?.abort();
    setLoadingSlug('');
    setPreview(null);
    previewTrigger.current?.focus();
  }, []);

  async function openPreview(event: React.MouseEvent<HTMLAnchorElement | HTMLButtonElement>, project: CollectionData['projects'][number], previewAssetId?: string) {
    if (event.currentTarget instanceof HTMLAnchorElement && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
    event.preventDefault();
    previewTrigger.current = event.currentTarget;
    previewRequest.current?.abort();
    const controller = new AbortController();
    previewRequest.current = controller;
    setLoadingSlug(project.slug);
    setPreviewError('');
    try {
      const response = await fetch(`/api/watch/${encodeURIComponent(project.slug)}`, { signal: controller.signal });
      const { video } = await response.json() as { video?: VideoData };
      const variants = previewAssetId ? video?.variants.filter((item) => item.assetId === previewAssetId) : video?.variants;
      const variant = variants?.[0];
      if (!response.ok || !video || !variant) throw new Error('Video unavailable');
      if (!controller.signal.aborted) {
        setPreview({ id: variant.assetId, title: video.title, client: video.client || project.client || (unbranded ? '' : 'TranterGrey'), thumbnail: variant.thumbnailUrl || project.thumbnailUrl || '', muxPlaybackId: variant.playbackId, variants: variants!, previewAssetId, hasRatioGroup: video.variants.length > 1, href: `${linkBase}/${project.slug}` });
      }
    } catch {
      if (!controller.signal.aborted) setPreviewError(`Could not open “${project.title}.” Try again or open its video page.`);
    } finally {
      if (!controller.signal.aborted) setLoadingSlug('');
    }
  }


  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    const collectionSlug = search.get('collection');
    const videoSlug = search.get('slug') || (unbranded ? window.location.pathname.split('/').filter(Boolean).at(-1) : '');
    const isCollection = Boolean(collectionSlug);
    const slug = collectionSlug || videoSlug || '';
    if (!slug) { setError('This video link is incomplete.'); return; }
    const endpoint = isCollection ? `/api/watch/collection/${encodeURIComponent(slug)}` : `/api/watch/${encodeURIComponent(slug)}`;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let retryable = true;
    const load = () => fetch(endpoint, { cache: 'no-store', signal: controller.signal }).then(async (response) => {
      const payload = await response.json() as { video?: VideoData; collection?: VideoProjectCollection; downloadAssetIds?: string[]; projects?: CollectionData['projects']; client?: string | null; clientLogoUrl?: string | null; error?: string };
      if (!response.ok) { retryable = response.status >= 500 || response.status === 429; throw new Error(payload.error || 'This page is unavailable.'); }
      retryable = true;
      setError('');
      if (isCollection && payload.collection) { setCollection({ client: payload.client, clientLogoUrl: payload.clientLogoUrl, collection: payload.collection, projects: payload.projects ?? [], downloadAssetIds: payload.downloadAssetIds ?? [] }); document.title = unbranded ? payload.collection.name : `${payload.collection.name} — TranterGrey`; }
      else if (payload.video) { if (controller.signal.aborted) return; setVideo(payload.video);
        if (payload.video.pending || payload.video.variants.some(variant => variant.status && !['ready', 'errored'].includes(variant.status))) timer = setTimeout(load, 5000); document.title = unbranded ? payload.video.title : `${payload.video.title} — TranterGrey`; }
      else throw new Error('This page is unavailable.');
    }).catch((reason) => { if (!controller.signal.aborted) { setError(reason instanceof Error ? reason.message : 'This page is unavailable.'); if (retryable) timer = setTimeout(load, 15000); } });
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);

  useEffect(() => {
    if (!preview?.variants.some(variant => variant.status && !['ready', 'errored'].includes(variant.status))) return;
    const href = preview.href;
    const slug = href.split('/').at(-1)!;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const response = await fetch(`/api/watch/${encodeURIComponent(slug)}`, { cache: 'no-store', signal: controller.signal });
        if (response.ok) {
          const { video } = await response.json() as { video?: VideoData };
          if (video && !controller.signal.aborted) setPreview(current => current?.href === href ? { ...current, variants: current.previewAssetId ? video.variants.filter((item) => item.assetId === current.previewAssetId) : video.variants } : current);
          if (video && video.variants.every(variant => !variant.status || ['ready', 'errored'].includes(variant.status))) return;
        }
      } catch { /* Keep the received state and retry after temporary outages. */ }
      if (!controller.signal.aborted) timer = setTimeout(poll, 5000);
    };
    timer = setTimeout(poll, 5000);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [preview?.href, preview?.previewAssetId]);

  const clientLogoUrl = video?.clientLogoUrl || collection?.clientLogoUrl;
  const client = video?.client || collection?.client;
  const clientHeader = unbranded && clientLogoUrl && !logoFailed
    ? <header className="unbranded-client-header"><img src={clientLogoUrl} alt={`${client || 'Client'} logo`} onError={() => setLogoFailed(true)} /></header>
    : null;
  const frameStyle = unbranded && videoFrameWidth > 0 ? { width: videoFrameWidth, maxWidth: '100%', marginInline: 'auto' } : undefined;
  const shellClass = `solo-video-shell${unbranded ? ' unbranded-watch-shell' : ''}`;

  if (video && !video.variants.length) return <section className={shellClass}>{clientHeader}<VideoTitle video={video} /><p role="status">{video.pending ? 'Video received. Preparing playback… This page will update automatically.' : 'Playback is not available for this video.'}</p></section>;

  if (collection) return <section className={`${shellClass} collection-page`}>
    {clientHeader}
    <header className="solo-collection-header">
      <div className="solo-video-heading"><p className="eyebrow">{unbranded ? 'Collection' : 'TranterGrey collection'}</p><h1>{collection.collection.name}</h1>{collection.collection.description && <p>{collection.collection.description}</p>}</div>
      <WatchHeaderActions enabled={headerActions}><div className="solo-collection-download"><div className="solo-video-action-buttons">
        <button type="button" onClick={() => void copyCollectionUrl()}><WatchShareIcon />{copyNotice === 'Copied!' ? 'Copied!' : 'Copy URL'}</button>
        {collection.downloadAssetIds.length > 0 && <button type="button" aria-expanded={downloadsOpen} onClick={() => setDownloadsOpen(open => !open)}><WatchDownloadIcon />{downloadsOpen ? 'Close downloads' : 'Download all'}</button>}</div>
        <div role="status">{copyNotice}</div>
        {downloadsOpen && <CollectionDownloads items={Array.from(new Map(collection.projects.flatMap(project => project.variants.filter(variant => collection.downloadAssetIds.includes(variant.assetId)).map(variant => [variant.assetId, {assetId: variant.assetId, label: `${project.title} — ${selectorLabel(variant)}`} ] as const))).values())} />}
      </div>
    </WatchHeaderActions></header>
    {previewError && <p role="alert">{previewError}</p>}
    {collection.projects.length ? <div className="solo-collection-grid balanced-video-grid">{collection.projects.map((project) => {
      const href = `${linkBase}/${project.slug}`;
      const thumbnailRatio = project.thumbnailAspectRatio === undefined ? project.variants[0]?.aspectRatio : project.thumbnailAspectRatio;
      const [width, height] = ratioLabel(thumbnailRatio ?? null).split(':').map(Number);
      const portraitThumbnail = Boolean(project.thumbnailUrl && width > 0 && width < height);
      return <article className="solo-collection-card" key={project.id}>
        <a href={href} onClick={(event) => void openPreview(event, project)} aria-haspopup="dialog" aria-busy={loadingSlug === project.slug}>
          <span className={portraitThumbnail ? 'solo-collection-portrait-thumbnail' : undefined}>
            {project.thumbnailUrl ? <>
              {portraitThumbnail && <img className="solo-collection-thumbnail-backdrop" src={project.thumbnailUrl} alt="" />}
              <img className={portraitThumbnail ? 'solo-collection-thumbnail-artwork' : undefined} src={project.thumbnailUrl} alt="" />
            </> : <i>Preview unavailable</i>}
            {project.variants.length > 1 && <span className="solo-collection-ratio-chip">{project.variants.length} ratios</span>}
          </span>
          {(project.client || !unbranded) && <small>{project.client || 'TranterGrey'}</small>}
          <h2>{project.title}</h2>
        </a>
        <div className="solo-collection-actions">
        {project.variants.length > 1 && <div className="solo-collection-ratio-previews" role="group" aria-label={`Preview ${project.title}`}>
          {project.variants.map((variant) => <button type="button" key={variant.assetId}
            aria-haspopup="dialog" aria-label={`Preview ${project.title} — ${selectorLabel(variant)}`}
            onClick={(event) => void openPreview(event, project, variant.assetId)}>
            {selectorLabel(variant)}
          </button>)}
          <button type="button" aria-haspopup="dialog" aria-label={`Preview ${project.title} — all ratios`}
            onClick={(event) => void openPreview(event, project)}>All ratios</button>
        </div>}

          <a className="solo-collection-open" href={href} target="_blank" rel="noopener" aria-label={`Open ${project.title} in a new tab`}>
            <ExternalLink aria-hidden="true" />
            <span aria-hidden="true">Open video page in a new tab</span>
          </a>
        </div>
      </article>;
    })}</div> : <p className="solo-video-unavailable">No videos have been added to this collection yet.</p>}
    <VideoModal video={preview} onClose={closePreview}>
      {preview && <div className="video-ratio-preview">
        <SoloVideoPlayer key={`${preview.href}:${preview.previewAssetId ?? 'all'}`} title={preview.title} variants={preview.variants} splitPlayControls={!preview.hasRatioGroup} standaloneHref={preview.href} compact={compactPlayer} />
      </div>}
    </VideoModal>
  </section>;

  return <section className={shellClass}>
    {clientHeader}
    {video ? <div className="solo-video-presentation"><div className="solo-video-public-media-region"><SoloVideoPlayer title={video.title} variants={video.variants} compact={compactPlayer} headerActions={headerActions} alignActionsToVideo={unbranded && !headerActions} onFrameWidthChange={unbranded ? setVideoFrameWidth : undefined} /></div><div className="solo-video-heading" style={frameStyle}><p className="eyebrow">{unbranded ? video.client || 'Video' : `TranterGrey film${video.client ? ` / ${video.client}` : ''}`}</p><VideoTitle video={video} />{video.description && <p>{video.description}</p>}</div>{video.collections.length > 0 && <nav className="solo-video-collections" style={frameStyle} aria-label="Video collections"><span>Part of</span>{video.collections.map((item) => <a href={`${linkBase}/collection/${item.slug}`} key={item.id}>{item.name} <UiIcon name="forward" /></a>)}</nav>}</div> : <div className="solo-video-heading"><p className="eyebrow">{unbranded ? 'Video' : 'TranterGrey film'}</p><h1>{error || 'Opening video…'}</h1></div>}
  </section>;
}

import { UiIcon } from '@/components/UiIcon';
