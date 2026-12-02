'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { MuxEmbedLinks } from '@/lib/mux-embed-links';
import { UiIcon } from './UiIcon';
import styles from './MuxEmbedLinksDialog.module.css';

export function MuxEmbedLinksDialog({assetId, title, onClose}: {assetId: string; title: string; onClose: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const urlInput = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<'mp4' | 'iframe'>('mp4');
  const [links, setLinks] = useState<MuxEmbedLinks | null>(null);
  const [error, setError] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  const [checkAgain, setCheckAgain] = useState(0);
  const [checking, setChecking] = useState(true);
  const [theme] = useState(() => document.querySelector('.mux-asset-page')?.getAttribute('data-theme') || 'dark');

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let polls = 0;
    async function request(prepare: boolean) {
      const response = await fetch(prepare ? '/api/admin/mux-assets/static-rendition' : `/api/admin/mux-assets/static-rendition?assetId=${encodeURIComponent(assetId)}&purpose=embed`, {
        method: prepare ? 'POST' : 'GET',
        headers: prepare ? {'Content-Type':'application/json'} : undefined,
        body: prepare ? JSON.stringify({assetId,purpose:'embed'}) : undefined,
        cache: 'no-store',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      });
      const payload = await response.json() as {embedLinks?: MuxEmbedLinks; error?: string | {message?: string}};
      if (!response.ok || !payload.embedLinks) {
        throw new Error(typeof payload.error === 'string' ? payload.error : payload.error?.message || 'Unable to check embed links.');
      }
      return payload.embedLinks;
    }
    async function check(prepare = false) {
      try {
        let next = await request(prepare);
        if (next.mp4Status === 'missing') next = await request(true);
        if (controller.signal.aborted) return;
        setLinks(next);
        setChecking(false);
        setError('');
        if (['ready','errored','unavailable'].includes(next.mp4Status)) return;
        if (++polls >= 120) {
          setError('Mux is taking longer than expected. Check again when you are ready.');
          return;
        }
        timer = setTimeout(() => void check(), 5000);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setChecking(false);
        setError(cause instanceof Error ? cause.message : 'Unable to prepare embed links.');
      }
    }
    setChecking(true);
    setError('');
    // Opening the dialog authorizes preparation. Reopening reconciles the same durable request.
    void check(checkAgain === 0);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [assetId, checkAgain]);

  const selectedUrl = kind === 'mp4' ? links?.mp4Url : links?.iframeUrl;
  async function copy() {
    if (!selectedUrl) return;
    try {
      await navigator.clipboard.writeText(selectedUrl);
      setCopyMessage('Copied.');
    } catch {
      urlInput.current?.focus();
      urlInput.current?.select();
      setCopyMessage('The URL is selected. Copy it with your keyboard.');
    }
  }
  const preparing = links && !['ready','errored','unavailable'].includes(links.mp4Status);
  return createPortal(<dialog ref={dialog} className={styles.dialog} data-theme={theme} aria-labelledby="mux-embed-heading"
    onCancel={event => {event.preventDefault();onClose();}}
    onClick={event => {if (event.target === event.currentTarget) onClose();}}>
    <div className={styles.panel}>
      <header className={styles.header}>
        <div><h2 id="mux-embed-heading">Embed video</h2><p>{title}</p></div>
        <button type="button" className={styles.close} aria-label="Close embed links" autoFocus onClick={onClose}><UiIcon name="close" /></button>
      </header>
      <fieldset className={styles.choices}>
        <legend>Choose the link your WordPress field needs</legend>
        <label><input type="radio" name="mux-embed-kind" value="mp4" checked={kind === 'mp4'} onChange={() => {setKind('mp4');setCopyMessage('');}} /><span><strong>MP4 video file</strong><small>Backgrounds and video-file fields</small></span></label>
        <label><input type="radio" name="mux-embed-kind" value="iframe" checked={kind === 'iframe'} onChange={() => {setKind('iframe');setCopyMessage('');}} /><span><strong>Iframe player</strong><small>Embedded player with controls</small></span></label>
      </fieldset>
      <div className={styles.output}>
        <label htmlFor="mux-embed-url">{kind === 'mp4' ? 'Direct MP4 URL' : 'Iframe player URL'}</label>
        <input ref={urlInput} id="mux-embed-url" readOnly value={selectedUrl || ''} placeholder={checking ? 'Checking links…' : 'The link will appear when ready'} onFocus={event => event.currentTarget.select()} spellCheck={false} />
        <button type="button" className={styles.copy} disabled={!selectedUrl || checking} onClick={() => void copy()}>Copy {kind === 'mp4' ? 'MP4' : 'player'} URL</button>
        <p>{kind === 'mp4' ? 'Paste this URL into the background or video-file URL field.' : 'Use this URL as the src of an iframe in your WordPress embed.'}</p>
      </div>
      <div className={styles.status} role="status" aria-live="polite">
        {checking && <p>Checking embed links…</p>}
        {!checking && preparing && !error && <p>MP4 preparation is in progress. You can close this window while Mux continues.</p>}
        {!checking && links?.mp4Url && <p>MP4 ready{links.resolution && links.resolution !== 'highest' ? ` · ${links.resolution}` : ''}{links.width && links.height ? ` · ${links.width} × ${links.height}` : ''}</p>}
        {links?.notice && <p>{links.notice}</p>}
        {links?.mp4Status === 'errored' && !links.notice && <p>Mux could not prepare this MP4. Review the asset in Mux.</p>}
        {error && <p role="alert">{error}</p>}
        {copyMessage && <p>{copyMessage}</p>}
      </div>
      {error && <button type="button" className={styles.retry} disabled={checking} onClick={() => setCheckAgain(value => value+1)}>Check again</button>}
    </div>
  </dialog>, document.body);
}
