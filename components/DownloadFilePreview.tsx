'use client';
import { useEffect,useRef,useState } from 'react';
import { ClientDrivePdf } from './ClientDrivePdf';
import styles from './ClientDownloads.module.css';
export function DownloadFilePreview({name,url,onClose}:{name:string;url:string;onClose:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null),[info,setInfo]=useState<{kind:string;name:string;downloadable:boolean}|null>(null),[error,setError]=useState(''),[text,setText]=useState('');
 useEffect(()=>{const el=dialog.current!,trigger=document.activeElement as HTMLElement,overflow=document.body.style.overflow;el.showModal();document.body.style.overflow='hidden';return()=>{el.close();document.body.style.overflow=overflow;trigger?.focus();};},[]);
 useEffect(()=>{const abort=new AbortController();
  void (async()=>{const response=await fetch(`${url}&info=1`,{signal:abort.signal,cache:'no-store'}),data=await response.json();if(!response.ok)throw new Error(data.error||'Preview unavailable.');setInfo(data);if(data.kind==='text'){const content=await fetch(url,{signal:abort.signal,cache:'no-store'});if(!content.ok)throw new Error('Preview unavailable.');setText(await content.text());}})().catch(e=>{if(e.name!=='AbortError')setError(e.message);});return()=>abort.abort();
 },[url]);
 const failed=()=>setError('This browser could not display the file. You can still try downloading it.');
 return <dialog ref={dialog} className={styles.previewModal} aria-label={`Preview ${name}`} onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
  <header><h2>{name}</h2><button onClick={onClose} aria-label="Close preview">Close</button></header>
  <div className={styles.previewBody}>{error?<p role="alert">{error}</p>:!info?<p role="status">Loading preview…</p>:info.kind==='image'?<img src={url} alt={name} onError={failed}/>:info.kind==='pdf'?<ClientDrivePdf url={url}/>:info.kind==='video'?<video src={url} controls autoPlay playsInline onError={failed}/>:info.kind==='audio'?<audio src={url} controls onError={failed}/>:info.kind==='text'?<pre>{text}</pre>:<p>A larger preview isn’t available for this format.</p>}</div>
  <footer><a href={`${url}&download=1`} download>Download file</a></footer>
 </dialog>;
}
