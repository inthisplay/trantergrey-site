'use client';
import { useEffect, useRef, useState } from 'react';
import { pitchTemplates, pitchTemplatePrompt, type PitchTemplate } from '@/lib/pitch-templates';
import styles from './PitchTemplateGallery.module.css';

export function PitchTemplateGallery() {
  const [selected, setSelected] = useState<PitchTemplate | null>(null);
  const [copyStatus, setCopyStatus] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const prompt = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (selected && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [selected]);
  function close() { dialog.current?.close(); }
  async function copy() {
    if (!selected) return;
    try {
      await navigator.clipboard.writeText(pitchTemplatePrompt(selected));
      setCopyStatus('Prompt copied. Paste it into a new ChatGPT chat with your TG connection.');
    } catch {
      prompt.current?.focus(); prompt.current?.select();
      setCopyStatus('Automatic copying is unavailable. The prompt is selected; copy it with your keyboard.');
    }
  }
  return <section className={styles.gallery} aria-labelledby="pitch-templates-title">
    <div className={styles.heading}><div><p className={styles.eyebrow}>Start a new proposal</p><h2 id="pitch-templates-title">Choose a template.</h2></div><p>Four ways to present your story. Choose a format, then copy its starter prompt into ChatGPT.</p></div>
    <div className={styles.grid}>{pitchTemplates.map(template => <article className={styles.card} key={template.id}>
      <a className={styles.preview} href={`/pitch-templates/${template.id}/`} target="_blank" rel="noopener noreferrer" aria-label={`Preview ${template.name} template (opens in a new tab)`}><img src={`/pitch-templates/${template.id}/thumbnail.svg`} alt={`${template.name} layout preview`} width={400} height={240} loading="lazy" /><span>Preview template</span></a>
      <div className={styles.cardBody}><h3>{template.name}</h3><p>{template.description}</p><button type="button" onClick={() => { setCopyStatus(''); setSelected(template); }}>Use template</button></div>
    </article>)}</div>
    <p className={styles.note}>Design and structure only. The previews use fake filler content; your new proposal starts with your own brief, branding, and assets.</p>
    <dialog className={styles.dialog} ref={dialog} aria-labelledby="pitch-prompt-title" aria-describedby="pitch-prompt-help" onClose={() => { setSelected(null); setCopyStatus(''); }} onClick={event => { if (event.target === dialog.current) { const box = dialog.current.getBoundingClientRect(); if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close(); } }}>
      {selected && <><div className={styles.dialogHeading}><div><p className={styles.eyebrow}>New proposal / Starter prompt</p><h2 id="pitch-prompt-title">{selected.name}</h2></div><button type="button" onClick={close} aria-label="Close starter prompt">Close</button></div>
        <p id="pitch-prompt-help">Copy this prompt into a new ChatGPT chat with your TG connection. ChatGPT will ask for the new proposal’s content before building.</p>
        <label htmlFor="pitch-template-prompt" className={styles.promptLabel}>Your starter prompt</label><textarea id="pitch-template-prompt" ref={prompt} readOnly value={pitchTemplatePrompt(selected)} spellCheck={false} />
        <div className={styles.actions}><button className={styles.copy} type="button" onClick={copy}>Copy prompt</button><a href={`/pitch-templates/${selected.id}/`} target="_blank" rel="noopener noreferrer">Preview this template</a></div>
        <p className={styles.status} role="status">{copyStatus}</p></>}
    </dialog>
  </section>;
}
