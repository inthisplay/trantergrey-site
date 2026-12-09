'use client';
import { useEffect, useState } from 'react';
import { PITCH_MEDIA_ALLOW, PITCH_CONTENT_SANDBOX } from '../lib/pitch-sandbox';
import type { ImageReview } from '../functions/_lib/microsites/image-review';
import styles from './MicrositeAdmin.module.css';
import { PitchTemplateGallery } from './PitchTemplateGallery';

type Page = { id: string; title: string; slug: string; revision: string; status: string; updated_at: string; url: string; version: string; creator: string; created_at: string };
type Draft = { id: string; title: string; slug: string; revision: string; updated_at: string; page_id: string | null; deleted_at?: string | null };
type ImageFile = {path:string;content:string;encoding:string};
type PageDetail = Page & { reviewVersion?: string; files?: ImageFile[]; imageReview?: ImageReview; versions: { id: string; created_at: string }[]; nextVersionsOffset: number | null };
type DraftDetail = { draft: Draft & { files?: ImageFile[]; imageReview?: ImageReview }; preview: { url: string; expiresAt: number } };
type Kind = 'pages' | 'drafts' | 'trash';
const endpoint = '/api/admin/microsites';
const pendingWrites = new Map<string, string>();
async function read<T>(path = ''): Promise<T> {
  const response = await fetch(endpoint + path, { cache: 'no-store' });
  if (response.status === 401) { window.location.assign('/login?next=/admin/pitch'); throw Error('Sign in to manage Pitch Pages.'); }
  const payload = await response.json();
  if (!response.ok) throw Error(payload.error?.message ?? 'Pitch Pages are temporarily unavailable.');
  return payload.data;
}
async function write(body: Record<string, unknown>) {
  const signature = JSON.stringify({ ...body, requestId: undefined });
  const requestId = pendingWrites.get(signature) ?? String(body.requestId ?? crypto.randomUUID());
  pendingWrites.set(signature, requestId);
  const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, requestId }) });
  const payload = await response.json();
  if (response.ok || response.status >= 400 && response.status < 429) pendingWrites.delete(signature);
  if (!response.ok) throw Error(payload.error?.message ?? 'Unable to save. Refresh and check current state before retrying.');
  return payload.data;
}
export function MicrositeAdmin() {
  const [kind, setKind] = useState<Kind>('pages'), [offset, setOffset] = useState(0), [items, setItems] = useState<(Page | Draft)[]>([]);
  const [total, setTotal] = useState(0), [next, setNext] = useState<number | null>(null), [selected, setSelected] = useState<PageDetail | null>(null);
  const [draft, setDraft] = useState<DraftDetail | null>(null), [trashed, setTrashed] = useState<Draft | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true), [error, setError] = useState(''), [message, setMessage] = useState(''), [reload, setReload] = useState(0);
  useEffect(() => {
    let current = true; setLoading(true); setListFailed(false); setError('');
    read<{ pages?: Page[]; drafts?: Draft[]; total: number; nextOffset: number | null }>(`?kind=${kind}&offset=${offset}`).then(data => {
      if (current) { setItems(data.pages ?? data.drafts ?? []); setTotal(data.total); setNext(data.nextOffset); }
    }).catch(reason => { if (current) { setError(reason.message); setListFailed(true); setItems([]); setNext(null); } }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [kind, offset, reload]);
  function tab(value: Kind) { setKind(value); setOffset(0); setSelected(null); setDraft(null); setTrashed(null); setRestoreReview(null); setRestoreReviewed(false); setMessage(''); setError(''); }
  async function run(action: () => Promise<void>) { setBusy(true); setError(''); setMessage(''); try { await action(); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Please try again.'); } finally { setBusy(false); } }
  async function open(item: Page | Draft) {
    await run(async () => {
      setSelected(null); setDraft(null); setTrashed(null); setRestoreReview(null); setRestoreReviewed(false);
      if (kind === 'trash') setTrashed(item as Draft);
      else if (kind === 'drafts') setDraft(await read<DraftDetail>('?draftId=' + item.id));
      else setSelected(await read<PageDetail>('?id=' + item.id));
    });
  }
  const [restoreReview, setRestoreReview] = useState<PageDetail | null>(null);
  const [restoreReviewed, setRestoreReviewed] = useState(false);
  const [imagesReviewed, setImagesReviewed] = useState(false);
  useEffect(() => { setImagesReviewed(false); }, [draft?.draft.revision]);
  const imageReport = draft?.draft.imageReview;
  const imageBlocked = Boolean(imageReport && (imageReport.blockers.length || imageReport.images.some(image => image.blockers.length)));
  async function publish() {
    if (!draft || imageBlocked || imageReport?.requiresReview && !imagesReviewed) return; const source = draft.draft;
    const page = source.page_id ? await read<PageDetail>('?id=' + source.page_id) : null;
    if (!window.confirm(`Publish “${source.title}” at https://trantergrey.com/p/${source.slug}/? This makes the saved draft public${page ? ' and replaces the current page' : ''}.`)) return;
    const result = await write({ action: 'publish-draft', ...(imageReport ? { imageReview: imageReport.reviewId } : {}), draftId: source.id, expectedRevision: source.revision, ...(page ? { pageExpectedRevision: page.revision } : {}), approved: true, requestId: crypto.randomUUID() });
    setDraft(null); setSelected(await read<PageDetail>('?id=' + result.id)); setKind('pages'); setOffset(0); setReload(value => value + 1); setMessage('Published the saved draft.');
  }
  async function managePage(action: 'unpublish' | 'restore', version?: string) {
    if(action === 'restore' && (!restoreReview || restoreReview.reviewVersion !== version || hasImageBlockers(restoreReview.imageReview) || restoreReview.imageReview?.requiresReview && !restoreReviewed)) return;
    if (!selected) return;
    if (!window.confirm(action === 'unpublish' ? `Unpublish “${selected.title}”? Its URL and assets will stop serving.` : `Publish the selected retained version of “${selected.title}”?`)) return;
    await write({ action, ...(action === 'restore' ? {imageReview:restoreReview?.imageReview?.reviewId} : {}), id: selected.id, expectedRevision: selected.revision, ...(version ? { version } : {}), approved: true, requestId: crypto.randomUUID() });
    setRestoreReview(null); setRestoreReviewed(false); setSelected(await read<PageDetail>('?id=' + selected.id)); setReload(value => value + 1); setMessage(action === 'unpublish' ? 'Page unpublished.' : 'Version published.');
  }
  async function trashDraft() {
    if (!draft) return; const item = draft.draft;
    if (!window.confirm(`Move “${item.title}” to Trash? Its preview links will stop working. You can restore the draft from Trash.`)) return;
    await write({ action: 'trash-draft', draftId: item.id, expectedRevision: item.revision, approved: true, requestId: crypto.randomUUID() });
    setDraft(null); setReload(value => value + 1); setMessage('Draft moved to Trash.');
  }
  async function restoreDraft() {
    if (!trashed) return;
    await write({ action: 'restore-draft', draftId: trashed.id, expectedRevision: trashed.revision, approved: true, requestId: crypto.randomUUID() });
    const restored = await read<DraftDetail>('?draftId=' + trashed.id); setTrashed(null); setDraft(restored); setKind('drafts'); setOffset(0); setReload(value => value + 1); setMessage('Draft restored.');
  }
  return <section className={styles.root}>
    <header className={styles.intro}><p className={styles.eyebrow}>Private control room / Publishing</p><h1>Pitch Pages</h1><p>Review drafts and manage pages published from ChatGPT. Live pages use <strong>trantergrey.com/p/</strong>.</p><p className={styles.note}>Published pages are public and unlisted. Draft previews expire after 15 minutes. Publishing requires a separate approval.</p><a className={styles.back} href="/admin">← All management</a></header>
    <PitchTemplateGallery />
    <div className={styles.toolbar}><div className={styles.tabs}>{(['pages', 'drafts', 'trash'] as const).map(value => <button key={value} disabled={busy} aria-pressed={kind === value} onClick={() => tab(value)}>{value === 'pages' ? 'Pages' : value === 'drafts' ? 'Drafts' : 'Trash'}</button>)}</div><button disabled={busy || loading} onClick={() => setReload(value => value + 1)}>Refresh list</button></div>
    {error && <p role="alert" className={styles.error}>{error}</p>}{message && <p className={styles.notice} role="status">{message}</p>}
    <div className={styles.layout}><div className={styles.sidebar}>
      <p className={styles.listHeading}>{loading ? 'Loading…' : listFailed ? 'List unavailable' : `${total} ${kind === 'trash' ? 'trashed drafts' : kind}`} · {kind === 'pages' ? 'Published and unpublished pages' : kind === 'trash' ? 'Restorable drafts' : 'All team drafts'}</p>
      {!loading && !listFailed && !items.length && <p>{kind === 'trash' ? 'Trash is empty.' : `No ${kind} yet. Start a Pitch Page in your TG ChatGPT connection.`}</p>}
      <ul className={styles.list}>{!loading && items.map(item => <li key={item.id}><button disabled={busy} aria-current={(selected?.id ?? draft?.draft.id ?? trashed?.id) === item.id ? true : undefined} onClick={() => open(item)}><strong>{item.title}</strong><span>/p/{item.slug}/</span><small>{kind === 'trash' ? 'Trashed' : 'status' in item ? item.status : 'Draft'} · {new Date(item.updated_at).toLocaleString()}</small></button></li>)}</ul>
      <div className={styles.tabs}><button disabled={offset === 0 || busy || loading || listFailed} onClick={() => setOffset(Math.max(0, offset - 20))}>Previous</button><button disabled={next === null || busy || loading || listFailed} onClick={() => setOffset(next!)}>Next</button></div>
    </div><div className={`${styles.detail} ${!selected && !draft && !trashed ? styles.empty : ''}`}>
      {!selected && !draft && !trashed && <><h2>Choose a Pitch Page.</h2><p>Select a page or draft to preview it and manage its next steps.</p></>}
      {trashed && <><h2>{trashed.title}</h2><p>/p/{trashed.slug}/ · In Trash</p><p>This draft’s source is retained for recovery. Restore it to create a new private preview.</p><button disabled={busy} onClick={() => run(restoreDraft)}>Restore draft</button></>}
      {draft && <><h2>{draft.draft.title}</h2><p>/p/{draft.draft.slug}/ · Private draft</p><div className={styles.tabs}><a className={styles.previewLink} href={'/admin/pitch-preview?draftId='+draft.draft.id} target="_blank" rel="noopener noreferrer">Open full preview ↗</a></div><iframe title="Private Pitch Page draft" sandbox={PITCH_CONTENT_SANDBOX} allow={PITCH_MEDIA_ALLOW} allowFullScreen referrerPolicy="no-referrer" src={draft.preview.url} />{imageReport && <ImageReviewPanel report={imageReport} files={draft.draft.files} reviewed={imagesReviewed} onReviewed={setImagesReviewed} />}<div className={styles.tabs}><button disabled={busy} onClick={() => run(async () => { setDraft(await read<DraftDetail>('?draftId=' + draft.draft.id)); })}>Refresh preview</button><button className={styles.primary} disabled={busy || imageBlocked || Boolean(imageReport?.requiresReview && !imagesReviewed)} onClick={() => run(publish)}>Publish saved draft</button><button className={styles.danger} disabled={busy} onClick={() => run(trashDraft)}>Delete draft</button></div><p>Use ChatGPT’s edit mode to describe content or layout changes.</p></>}
      {selected && <><h2>{selected.title}</h2><p>{selected.status} · /p/{selected.slug}/</p><p>Created {new Date(selected.created_at).toLocaleString()} · {selected.creator}</p><button onClick={() => run(async () => { await navigator.clipboard.writeText(selected.url); setMessage('URL copied.'); })}>Copy URL</button>
        <form key={selected.revision} onSubmit={event => {
          event.preventDefault(); const values = new FormData(event.currentTarget), title = String(values.get('title') ?? ''), slug = String(values.get('slug') ?? '');
          void run(async () => {
            if (slug !== selected.slug) { const check = await read<{ available: boolean }>('?slug=' + encodeURIComponent(slug)); if (!check.available) throw Error('That URL is already in use.'); if (!window.confirm('Change the page URL to https://trantergrey.com/p/' + slug + '/? The old URL will stop working.')) return; }
            await write({ action: 'details', id: selected.id, expectedRevision: selected.revision, title, slug, approved: true, requestId: crypto.randomUUID() }); setSelected(await read<PageDetail>('?id=' + selected.id)); setReload(value => value + 1); setMessage('Page details saved.');
          });
        }}><label>Page title<input name="title" defaultValue={selected.title} required maxLength={160} /></label><label>URL path /p/<input name="slug" defaultValue={selected.slug} required maxLength={80} pattern="[a-z0-9]+(-[a-z0-9]+)*" /></label><button disabled={busy} type="submit">Save page details</button></form>
        {selected.status === 'published' && <>
          <a href={selected.url} target="_blank" rel="noopener noreferrer">Open live page</a>
          {/* This trusted /p/ wrapper applies its own sandbox to the generated content. */}
          <iframe key={selected.revision} title={`Published Pitch Page: ${selected.title}`} referrerPolicy="no-referrer" src={selected.url} />
        </>}
        <div className={styles.tabs}><button disabled={busy} onClick={() => run(async () => { const result = await write({ action: 'draft-from-page', id: selected.id, requestId: crypto.randomUUID() }); setSelected(null); setDraft(await read<DraftDetail>('?draftId=' + result.id)); setKind('drafts'); setOffset(0); setReload(value => value + 1); })}>Create edit draft</button>{selected.status === 'published' && <button disabled={busy} onClick={() => run(() => managePage('unpublish'))}>Unpublish</button>}</div>
        {restoreReview?.imageReview && <><h3>Review retained version</h3><ImageReviewPanel report={restoreReview.imageReview} files={restoreReview.files} reviewed={restoreReviewed} onReviewed={setRestoreReviewed} /><button disabled={busy} onClick={() => run(async () => { const result = await write({action:'save-draft',pageId:selected.id,pageVersion:restoreReview.reviewVersion,title:selected.title,slug:selected.slug,requestId:crypto.randomUUID()});setSelected(null);setRestoreReview(null);setRestoreReviewed(false);setDraft(await read<DraftDetail>('?draftId='+result.id));setKind('drafts');setOffset(0);setReload(value=>value+1); })}>Create edit draft of this version</button><button disabled={busy || hasImageBlockers(restoreReview.imageReview) || Boolean(restoreReview.imageReview.requiresReview && !restoreReviewed)} onClick={() => run(() => managePage('restore', restoreReview.reviewVersion))}>Publish reviewed version</button><button onClick={() => setRestoreReview(null)}>Cancel review</button></>}<h3>Retained versions</h3><p>Restoring a version publishes that exact content at the existing URL.</p><ul className={styles.versions}>{selected.versions.map(version => <li key={version.id}><span>{new Date(version.created_at).toLocaleString()}{version.id === selected.version ? ' · Current' : ''}</span><button disabled={busy} onClick={() => run(async () => { const detail = await read<PageDetail>(`?id=${selected.id}&version=${version.id}`); if(detail.revision !== selected.revision) throw Error('Page changed. Refresh before reviewing a retained version.'); setRestoreReview(detail); setRestoreReviewed(false); })}>Review this version</button></li>)}</ul>
        {selected.nextVersionsOffset !== null && <button disabled={busy} onClick={() => run(async () => { const more = await read<PageDetail>(`?id=${selected.id}&versionsOffset=${selected.nextVersionsOffset}`); if (more.revision !== selected.revision) throw Error('Page changed. Reopen it before reviewing older versions.'); setSelected({ ...selected, versions: [...selected.versions, ...more.versions], nextVersionsOffset: more.nextVersionsOffset }); })}>Older versions</button>}
      </>}
    </div></div>
  </section>;
}

function hasImageBlockers(report?: ImageReview) {
  return Boolean(report && (report.blockers.length || report.images.some(image => image.blockers.length)));
}
function ImageReviewPanel({report, files, reviewed, onReviewed}: {report:ImageReview;files?:ImageFile[];reviewed:boolean;onReviewed:(value:boolean)=>void}) {
  const blocked = hasImageBlockers(report);
  return <section className={styles.imageReview} aria-label="Image review">
    <h3>Image review</h3>
    <p>{report.images.length} bundled photographs. Review images and crops at desktop and phone sizes. The private preview’s Image quality control checks the current rendered size.</p>
    {report.blockers.map((warning,index) => <p role="alert" key={index}>{warning}</p>)}
    <ul>{report.images.map(image => {
      const file = files?.find(file => file.path === image.path);
      return <li key={image.path}>
        {file?.encoding === 'base64' && <img alt={`Review: ${image.path}`} src={`data:image/${image.path.endsWith('.png') ? 'png' : image.path.endsWith('.webp') ? 'webp' : 'jpeg'};base64,${file.content}`} style={{width:180,height:110,objectFit:'contain',display:'block'}} />}
        <strong>{image.path}</strong> · {image.width ?? '?'} × {image.height ?? '?'} pixels
        {image.provenance && <p>{image.provenance.credit} · Usage {image.provenance.usage}. {image.provenance.usageNote} {image.provenance.sourcePageUrl && <a href={image.provenance.sourcePageUrl} target="_blank" rel="noreferrer">Source page</a>}</p>}
        {[...image.blockers,...image.warnings].map((warning,index) => <p key={index}>{warning}</p>)}
      </li>;
    })}</ul>
    {report.requiresReview && <label><input type="checkbox" checked={reviewed} disabled={blocked} onChange={event => onReviewed(event.target.checked)} /> I reviewed these images and crops in the current version, including quality warnings.</label>}
    {blocked && <p>Publication is blocked until source details and usage approvals are complete. Private draft editing remains available.</p>}
  </section>;
}
