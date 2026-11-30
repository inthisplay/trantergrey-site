'use client';

import { useId, useRef, useState, type FormEvent } from 'react';
import { hasDistinctRatios, ratioLabel, type VideoProject } from '@/lib/video-projects-shared';
import type { MatchedMuxLibraryAsset } from '@/lib/mux-matching';

type Entry = { project: VideoProject; assets: Array<{ asset: MatchedMuxLibraryAsset; variant: VideoProject['variants'][number] }> };

export function CollectionRatioManager({ collectionId, entries, videoCount, onDelete, onSaved, createOnly = false }: {
  collectionId: string;
  entries: Entry[];
  videoCount: number;
  onDelete?: () => void;
  createOnly?: boolean;
  onSaved: () => Promise<void>;
}) {
  const createDialog = useRef<HTMLDialogElement>(null);
  const createHeadingId = useId();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  const soloVideos = entries.flatMap(({ project, assets }) => {
    const variant = project.variants[0];
    if (project.variants.length !== 1 || !variant) return [];
    const asset = assets[0]?.asset;
    return [{ id: variant.assetId, title: asset?.title ?? project.title, aspectRatio: asset?.aspectRatio ?? variant.aspectRatio }];
  });
  const selectedSolos = soloVideos.filter(({ id }) => selected.includes(id));
  const canCreate = selected.length === selectedSolos.length && hasDistinctRatios(selectedSolos);

  function selectVideo(id: string, checked: boolean, defaultTitle: string) {
    setSelected((current) => checked ? [...current, id] : current.filter((item) => item !== id));
    if (checked) setTitle((current) => current.trim() ? current : defaultTitle);
  }

  function resetForm() {
    setSelected([]);
    setTitle('');
    setMessage('');
  }

  async function save(event: FormEvent<HTMLFormElement>, creating = false) {
    event.preventDefault();
    if (saving || (creating ? !canCreate : selected.length < 2) || !title.trim()) return;
    setSaving(true);
    setMessage('');
    try {
      const response = await fetch('/api/admin/video-projects', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ collectionId, assetIds: selected, title }),
      });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error || 'Could not save the ratio group.');
      await onSaved();
      setSelected([]);
      setTitle('');
      setOpen(false);
      if (creating) createDialog.current?.close();
      setMessage('Ratio group saved.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save the ratio group.');
    } finally {
      setSaving(false);
    }
  }

  return <>
    <header className="mux-collection-manager-head">
      {!createOnly && <div><p>Collection manager</p><span>{videoCount} videos</span></div>}
      <div className="mux-collection-manager-buttons">
        <button className="mux-collection-manage-ratios" type="button" aria-haspopup="dialog" disabled={saving} onClick={() => {
          resetForm();
          setOpen(false);
          createDialog.current?.showModal();
        }}>Create ratio group</button>
        {!createOnly && <button className="mux-collection-manage-ratios" type="button" aria-expanded={open} disabled={saving} onClick={() => { resetForm(); setOpen(!open); }}>Manage ratios</button>}
        {onDelete && <button className="mux-collection-delete-button" type="button" disabled={saving} onClick={onDelete}>Delete collection</button>}
      </div>
    </header>
    {(open || message) && <section className="mux-collection-ratio-manager">
      {open && <form className="mux-bulk-simple-form" onSubmit={(event) => void save(event)}>
        <p>Choose two or more collection videos to group. Existing multi-ratio groups stay intact unless all of their versions are selected.</p>
        <label><span>Group title</span><input required maxLength={160} value={title} disabled={saving} onChange={(event) => setTitle(event.target.value)} /></label>
        <div className="mux-collection-ratio-options">
          {entries.flatMap(({ project, assets }) => assets.length === 1 ? assets.map(({ asset, variant }) => <label className="mux-collection-ratio-option" key={asset.id}>
            <input type="checkbox" disabled={saving} checked={selected.includes(asset.id)} onChange={(event) => selectVideo(asset.id, event.target.checked, project.title)} />
            {asset.title} · {asset.aspectRatio || variant.label}
          </label>) : <fieldset key={project.id} disabled={saving}>
            <legend>{project.title} · ratio group</legend>
            {assets.map(({ asset, variant }) => <label key={asset.id}>
              <input type="checkbox" checked={selected.includes(asset.id)} onChange={(event) => selectVideo(asset.id, event.target.checked, project.title)} />
              {asset.title} · {asset.aspectRatio || variant.label}
            </label>)}
          </fieldset>)}</div>
        <button type="submit" disabled={saving || selected.length < 2 || !title.trim()}>{saving ? 'Saving…' : 'Save ratio group'}</button>
      </form>}
      {message && <p role="status">{message}</p>}
    </section>}
    <dialog className="mux-collection-create-ratio-dialog" ref={createDialog} aria-labelledby={createHeadingId}
      onCancel={(event) => { if (saving) event.preventDefault(); }}>
      <form className="mux-bulk-simple-form" onSubmit={(event) => void save(event, true)}>
        <h3 id={createHeadingId}>Create ratio group</h3>
        <p>Select at least two standalone videos with different aspect ratios.</p>
        <label><span>Group title</span><input required maxLength={160} value={title} disabled={saving} onChange={(event) => setTitle(event.target.value)} /></label>
        <div className="mux-collection-ratio-options">
          {soloVideos.map(({ id, title: videoTitle, aspectRatio }) => <label className="mux-collection-ratio-option" key={id}>
            <input type="checkbox" disabled={saving || !aspectRatio} checked={selected.includes(id)}
              onChange={(event) => selectVideo(id, event.target.checked, videoTitle)} />
            {videoTitle} · {aspectRatio ? ratioLabel(aspectRatio) : 'Ratio unavailable'}
          </label>)}
          {soloVideos.length < 2 && <p>This collection needs at least two standalone videos to create a ratio group.</p>}
        </div>
        {selected.length >= 2 && !canCreate && <p role="status">Choose videos with different aspect ratios.</p>}
        {message && <p role="alert">{message}</p>}
        <div className="mux-collection-create-ratio-actions">
          <button className="mux-collection-manage-ratios" type="button" disabled={saving} onClick={() => {
            createDialog.current?.close();
            resetForm();
          }}>Cancel</button>
          <button className="mux-collection-manage-ratios" type="submit" disabled={saving || !canCreate || !title.trim()}>
            {saving ? 'Creating…' : 'Create ratio group'}
          </button>
        </div>
      </form>
    </dialog>
  </>;
}
