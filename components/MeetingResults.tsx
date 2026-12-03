'use client';

import { useEffect, useState } from 'react';
import { meetingDisplayText } from '@/lib/meeting-result-content';
import styles from './MeetingResults.module.css';

type Kind = 'summary' | 'transcript';
type Session = { id: string; access: string; title: string; startedAt: string | null; endedAt: string | null; participants: number };
type Artifact = { id: string; kind: Kind; createdAt: string | null; ready: boolean; bytes: number };
type Page<T> = { data: T[]; meta: { total: number; offset: number; nextOffset: number | null } };
type Preview = Artifact & { content: string; truncated: boolean };
const date = (value: string | null) => value ? new Date(value).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' }) : 'Date unavailable';
const endpoint = (params: Record<string, string>) => `/api/admin/meeting-results?${new URLSearchParams(params)}`;

export function MeetingResults() {
  const [sessions, setSessions] = useState<Page<Session> | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [offset, setOffset] = useState(0), [kind, setKind] = useState<Kind>('summary');
  const [files, setFiles] = useState<Page<Artifact> | null>(null), [fileOffset, setFileOffset] = useState(0);
  const [selected, setSelected] = useState<string | null>(null), [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState(''), [filesError, setFilesError] = useState(''), [previewError, setPreviewError] = useState('');
  const [needsLogin, setNeedsLogin] = useState(false), [refresh, setRefresh] = useState(0);

  async function load<T>(params: Record<string, string>, signal: AbortSignal): Promise<T> {
    const response = await fetch(endpoint(params), { cache: 'no-store', signal });
    if (response.status === 401) { setNeedsLogin(true); throw new Error('Sign in with your team account to view meeting notes.'); }
    let payload;
    try { payload = await response.json(); }
    catch { throw new Error('Meeting notes are temporarily unavailable. Please refresh and try again.'); }
    if (!response.ok) throw new Error(typeof payload.error === 'string' ? payload.error : payload.error?.message || 'Unable to load meeting notes.');
    return payload;
  }

  useEffect(() => {
    const controller = new AbortController();
    setSessions(null); setError(''); setSession(null); setFiles(null); setSelected(null); setPreview(null);
    load<Page<Session>>({ mode: 'sessions', offset: String(offset) }, controller.signal).then(page => {
      if (controller.signal.aborted) return;
      setSessions(page); setSession(page.data[0] ?? null); setFileOffset(0);
    }).catch(reason => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [offset, refresh]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const controller = new AbortController();
    setFiles(null); setFilesError(''); setSelected(null); setPreview(null);
    if (session) load<Page<Artifact>>({ mode: 'artifacts', session: session.access, kind, offset: String(fileOffset) }, controller.signal).then(page => {
      if (controller.signal.aborted) return;
      setFiles(page); setSelected(page.data.find(file => file.ready)?.id ?? null);
    }).catch(reason => { if (!controller.signal.aborted) setFilesError(reason.message); });
    return () => controller.abort();
  }, [session, kind, fileOffset]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const controller = new AbortController();
    setPreview(null); setPreviewError('');
    if (selected) load<Preview>({ mode: 'preview', id: selected }, controller.signal).then(value => { if (!controller.signal.aborted) setPreview({ ...value, content: meetingDisplayText(value.content, value.kind) }); }).catch(reason => {
      if (!controller.signal.aborted) setPreviewError(reason.message);
    });
    return () => controller.abort();
  }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps

  const chooseSession = (value: Session) => { setSession(value); setFileOffset(0); setSelected(null); setPreview(null); };
  const chooseKind = (value: Kind) => { setKind(value); setFileOffset(0); setSelected(null); setPreview(null); };
  return <main className={styles.page}>
    <header className={styles.header}><a href="/admin" aria-label="TranterGrey control room"><img src="/assets/tg-logo-white-red.png" alt="TranterGrey" /></a><nav aria-label="Meeting navigation"><a href="/admin">Control room</a><a href="/meet/">Join meeting ↗</a></nav></header>
    <div className={styles.heading}><div><p className={styles.eyebrow}>The conversation, kept.</p><h1>Meeting <em>notes.</em></h1><p>Summaries and transcripts from TG Meeting. Private to the team.</p></div><button onClick={() => { setOffset(0); setRefresh(value => value + 1); }}>Refresh results ↻</button></div>
    {needsLogin ? <section className={styles.empty}><h2>Your team sign-in is required.</h2><p>Saved conversations are available to verified TG website users.</p><a className={styles.primary} href="/login?next=/meet/results">Sign in to view notes ↗</a></section> : <>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {!error && !sessions && <p role="status" className={styles.empty}>Loading past meetings…</p>}
      {sessions?.data.length === 0 && <section className={styles.empty}><h2>No past meetings yet.</h2><p>Completed meetings appear here after the room ends.</p></section>}
      {sessions && sessions.data.length > 0 && <div className={styles.workspace}>
        <aside className={styles.sidebar}><div className={styles.listHeading}><h2>Past meetings</h2><span>{sessions.meta.total}</span></div><p className={styles.zone}>All times Eastern</p><div className={styles.sessions}>{sessions.data.map(item => <button key={item.id} onClick={() => chooseSession(item)} aria-pressed={session?.id === item.id}><strong>{item.title}</strong><span>{date(item.startedAt)}</span><small>{item.endedAt ? `Ended ${date(item.endedAt)}` : 'End time unavailable'}</small></button>)}</div><div className={styles.paging}><button disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 20))}>← Newer</button><button disabled={sessions.meta.nextOffset === null} onClick={() => setOffset(sessions.meta.nextOffset!)}>Older →</button></div></aside>
        <section className={styles.details} aria-label="Meeting results"><div className={styles.detailsHeading}><p className={styles.eyebrow}>Meeting archive</p><h2>{session?.title}</h2><p>{date(session?.startedAt ?? null)}</p></div><div className={styles.tabs} aria-label="Result type"><button aria-pressed={kind === 'summary'} onClick={() => chooseKind('summary')}>Summaries</button><button aria-pressed={kind === 'transcript'} onClick={() => chooseKind('transcript')}>Transcripts</button></div>
          {filesError ? <p role="alert" className={styles.error}>{filesError}</p> : !files ? <p role="status" className={styles.empty}>Loading {kind === 'summary' ? 'summaries' : 'transcripts'}…</p> : files.data.length === 0 ? <div className={styles.empty}><h3>No {kind === 'summary' ? 'summary' : 'saved transcript'} for this meeting.</h3><p>{kind === 'summary' ? 'A host must start meeting summarization in AI Tools. Results appear after summarization stops and processing finishes.' : 'Enable transcription in the room, then each speaker must start their own session with transcript storage allowed.'}</p></div> : <>
            <div className={styles.fileList}>{files.data.map((file, index) => <button key={file.id} disabled={!file.ready} aria-pressed={selected === file.id} onClick={() => setSelected(file.id)}><span>{kind === 'summary' ? 'Summary' : 'Transcript'} {files.meta.total > 1 ? files.meta.offset + index + 1 : ''}</span><small>{file.ready ? date(file.createdAt) : 'File not available yet'}</small></button>)}</div>
            {(fileOffset > 0 || files.meta.nextOffset !== null) && <div className={styles.paging}><button disabled={!fileOffset} onClick={() => setFileOffset(Math.max(0, fileOffset - 20))}>← Newer</button><button disabled={files.meta.nextOffset === null} onClick={() => setFileOffset(files.meta.nextOffset!)}>Older →</button></div>}
            {selected && <div className={styles.document}><div className={styles.documentBar}><span>{kind === 'summary' ? 'Meeting summary' : 'Transcript · WebVTT'}</span><a href={endpoint({ mode: 'download', id: selected })} download>Download {kind === 'summary' ? '.txt' : '.vtt'} ↓</a></div>{previewError ? <p role="alert" className={styles.error}>{previewError}</p> : !preview ? <p role="status">Opening result…</p> : <><pre>{preview.content || 'This file is empty.'}</pre>{preview.truncated && <p className={styles.notice}>Preview shortened. Download the file to read the full result.</p>}</>}</div>}
          </>}
        </section>
      </div>}
    </>}
    <details className={styles.help}><summary>How to capture meeting notes</summary><div><p><strong>Summaries:</strong> As host, open More options → AI Tools → Meeting summarization. Enter a prompt, start it, and stop it when finished. A summary is generated after processing; refresh this page to check.</p><p><strong>Transcripts:</strong> Enable Transcription &amp; Translation in the room. Each speaker must then start their own transcription session, allow storage, and keep their microphone on while speaking. Live captions alone do not guarantee a saved transcript.</p><p>Insights uses your PlugNmeet Cloud credits. Missing results can also mean processing is still underway, capture was never started, or the service ran out of credits. The archive lists completed sessions and available files; it does not diagnose provider jobs. Up to 2 MB per text file.</p></div></details>
  </main>;
}
