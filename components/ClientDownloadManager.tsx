'use client';
import { useEffect,useRef,useState } from 'react';
import { hqRequest } from './ClientHQ';
import hq from './ClientHQ.module.css';
import styles from './ClientDownloads.module.css';
import { DownloadFilePreview } from './DownloadFilePreview';
import { UiIcon } from './UiIcon';
type DeliveryClient={id:string;name?:string};
export type SelectedDeliveryFile={id:string;rootId:string;name:string;mimeType?:string;hasThumbnail?:boolean};
type Page={id:string;client_id:string;title:string;message:string;files:SelectedDeliveryFile[];expires_at:string|null;disabled:number;version:string;url:string};
function deliveryPreviewUrl(client:string,file:SelectedDeliveryFile){return `/api/admin/client-hq-drive?${new URLSearchParams({client,root:file.rootId,preview:file.id})}`;}
function DeliveryFileCard({file,client,disabled,onPreview,onRemove}:{file:SelectedDeliveryFile;client:string;disabled:boolean;onPreview:()=>void;onRemove:()=>void}){
 const [failed,setFailed]=useState(false);
 const thumbnail=`/api/admin/client-hq-drive?${new URLSearchParams({client,root:file.rootId,thumbnail:file.id})}`;
 return <div className={styles.editorFile}>
  <button className={styles.editorThumbnail} type="button" disabled={disabled} onClick={onPreview} aria-label={`Preview ${file.name}`} aria-haspopup="dialog">
   {file.hasThumbnail!==false&&!failed?<img src={thumbnail} loading="lazy" alt="" onError={()=>setFailed(true)}/>:<span className={styles.editorFallback}><UiIcon name={file.mimeType?.startsWith('video/')?'video':'quote'}/><span>{file.name.split('.').at(-1)?.slice(0,8).toUpperCase()}</span></span>}
   <span className={styles.editorPreviewLabel}>Preview</span>
  </button>
  <strong title={file.name}>{file.name}</strong>
  <button type="button" disabled={disabled} onClick={onRemove} aria-label={`Remove ${file.name}`}>Remove</button>
 </div>;
}
function DeliveryDestination({client,selected,onClose,onChoose}:{client:DeliveryClient;selected:SelectedDeliveryFile[];onClose:()=>void;onChoose:(page:Page,files:SelectedDeliveryFile[])=>void}){
 const dialog=useRef<HTMLDialogElement>(null),sequence=useRef(0);
 const [pages,setPages]=useState<Page[]>([]),[next,setNext]=useState<number|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
 useEffect(()=>{const el=dialog.current!,trigger=document.activeElement as HTMLElement,overflow=document.body.style.overflow;el.showModal();document.body.style.overflow='hidden';return()=>{sequence.current++;el.close();document.body.style.overflow=overflow;trigger?.focus();};},[]);
 async function load(offset=0){const current=++sequence.current;setLoading(true);setError('');try{const data=await hqRequest(`/api/admin/client-downloads?${new URLSearchParams({client:client.id,offset:String(offset)})}`);if(current!==sequence.current)return;setPages(old=>offset?[...old,...data.pages]:data.pages);setNext(data.nextOffset);}catch(reason){if(current===sequence.current)setError(reason instanceof Error?reason.message:'Unable to load download pages.');}finally{if(current===sequence.current)setLoading(false);}}
 useEffect(()=>{void load();},[client.id]);
 function choose(page:Page){const ids=new Set(page.files.map(file=>file.id)),additions=selected.filter(file=>{if(ids.has(file.id))return false;ids.add(file.id);return true;});if(!additions.length){setError('These files are already included in that page. Choose another page.');return;}if(page.files.length+additions.length>50){setError('That page would exceed 50 files. Select fewer files or remove files from the page first.');return;}onChoose(page,[...page.files,...additions]);}
 const available=pages.filter(page=>!page.disabled);
 return <dialog ref={dialog} className={hq.noteModal} aria-label="Add to existing page" onCancel={event=>{event.preventDefault();onClose();}}>
  <header><div><p>{client.name}</p><h2>Add to existing page</h2></div><button type="button" onClick={onClose} aria-label="Close page selection">Close</button></header>
  <div className={styles.form}><p>Choose a download page for your {selected.length} selected {selected.length===1?'file':'files'}. You’ll review the combined selection before saving. Its link stays the same.</p>
   {error&&<p role="alert" className={styles.error}>{error} <button type="button" disabled={loading} onClick={()=>void load()}>Reload pages</button></p>}
   <div className={styles.destinationList}>{available.map(page=><button type="button" key={page.id} disabled={loading} onClick={()=>choose(page)}><strong>{page.title}</strong><span>{page.files.length} files{page.expires_at&&Date.parse(page.expires_at)<=Date.now()?' · Expired':''}</span></button>)}</div>
   {loading?<p role="status">Loading download pages…</p>:!error&&!available.length?<p>{next!==null?'No available pages in this batch. Load more to continue.':'No available download pages. Create a new page from your selection instead.'}</p>:null}
   {next!==null&&<button type="button" disabled={loading} onClick={()=>void load(next)}>Load more pages</button>}
   <div className={styles.formActions}><button type="button" onClick={onClose}>Cancel</button></div>
  </div>
 </dialog>;
}
function localTime(value:string|null){if(!value)return '';const date=new Date(value);return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);}
function DeliveryEditor({client,page,initialFiles,onClose,onSaved}:{client:DeliveryClient;page:Page|null;initialFiles:SelectedDeliveryFile[];onClose:()=>void;onSaved:()=>void}){
 const [title,setTitle]=useState(page?.title||'Your files'),[message,setMessage]=useState(page?.message||''),[expires,setExpires]=useState(localTime(page?.expires_at||null)),[files,setFiles]=useState(initialFiles),[busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState<Page|null>(null),[copied,setCopied]=useState(false);
 const dialog=useRef<HTMLDialogElement>(null),lock=useRef(false),retry=useRef<{payload:string;id:string}|null>(null);
 const [preview,setPreview]=useState<SelectedDeliveryFile|null>(null);
 useEffect(()=>{const el=dialog.current!,trigger=document.activeElement as HTMLElement,overflow=document.body.style.overflow;el.showModal();document.body.style.overflow='hidden';return()=>{el.close();document.body.style.overflow=overflow;trigger?.focus();};},[]);
 async function save(e:React.FormEvent){e.preventDefault();if(lock.current)return;lock.current=true;setBusy(true);setError('');
  try{const body={action:page?'edit':'create',clientId:client.id,...(page?{id:page.id,expectedVersion:page.version}:{}),title,message,expiresAt:expires?new Date(expires).toISOString():null,files:files.map(({id,rootId})=>({id,rootId}))};const payload=JSON.stringify(body);if(retry.current?.payload!==payload)retry.current={payload,id:crypto.randomUUID()};const result=await hqRequest('/api/admin/client-downloads',{...body,requestId:retry.current.id});setSaved(result.page);onSaved();}
  catch(e){setError((e as Error).message);}finally{setBusy(false);lock.current=false;}
 }
 const fileSelection=(<div><p aria-live="polite">{files.length} of 50 files selected</p>
    {page?<div className={styles.editorFileGrid}>{files.map(file=><DeliveryFileCard key={file.id} file={file} client={client.id} disabled={busy} onPreview={()=>setPreview(file)} onRemove={()=>setFiles(old=>old.filter(item=>item.id!==file.id))}/>)}</div>:<div className={styles.selectionList}>{files.map(file=><div className={styles.selectionItem} key={file.id}><span>{file.name}</span><button type="button" disabled={busy} onClick={()=>setFiles(old=>old.filter(item=>item.id!==file.id))} aria-label={`Remove ${file.name}`}>Remove</button></div>)}</div>}
    {!files.length&&<p>Add at least one file before saving.</p>}{page&&<p>Preview a file to check it before removing it. Save changes to update the existing link; files remain in Google Drive. To add files, select them in Docs &amp; files and choose “Add to existing page”.</p>}
   </div>);
 const fullUrl=saved?`${window.location.origin}${saved.url}`:'';
 return <><dialog ref={dialog} className={hq.noteModal} aria-label={page?'Edit download page':'Prepare download page'} onCancel={e=>{e.preventDefault();if(!lock.current)onClose();}}>
  <header><div><p>{client.name}</p><h2>{saved?'Download page ready':page?'Edit download page':'Prepare download page'}</h2></div><button disabled={busy} onClick={onClose} aria-label="Close download page dialog">Close</button></header>
  {saved?<div className={styles.form}><p>Anyone with this link can preview and download the selected files. Google Drive permissions remain unchanged.</p><div className={styles.successLink}><a href={fullUrl} target="_blank" rel="noreferrer">{fullUrl}</a><button onClick={()=>void navigator.clipboard.writeText(fullUrl).then(()=>setCopied(true)).catch(()=>setError('Copy the link above manually.'))}>{copied?'Copied':'Copy link'}</button><a href={fullUrl} target="_blank" rel="noreferrer">Open download page</a></div>{error&&<p role="alert" className={styles.error}>{error}</p>}</div>:<form className={styles.form} onSubmit={e=>void save(e)}>
   {page?fileSelection:<p>Standard TG navigation, followed by “Download files prepared for {client.name}” and the client logo when available.</p>}
   <label>Delivery title<input required maxLength={160} value={title} onChange={e=>setTitle(e.target.value)} disabled={busy}/></label>
   <label>Message <span>(optional)</span><textarea maxLength={3000} value={message} onChange={e=>setMessage(e.target.value)} disabled={busy}/></label>
   <label>Link expiration <span>(optional, your local time)</span><input type="datetime-local" value={expires} onChange={e=>setExpires(e.target.value)} disabled={busy}/></label>
   {!page&&fileSelection}
   <p>Creating this link authorizes anyone who has it to access these files. Files stay in Drive; changes to the originals appear in future previews and downloads. You can disable the link anytime.</p>
   {error&&<p role="alert" className={styles.error}>{error}</p>}
   <div className={styles.formActions}><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button disabled={busy||!files.length||files.length>50} type="submit">{busy?'Saving…':page?'Save changes':'Create download page'}</button></div>
  </form>}
 </dialog>{preview&&<DownloadFilePreview key={preview.id} name={preview.name} url={deliveryPreviewUrl(client.id,preview)} onClose={()=>setPreview(null)}/>}</>;
}
export function ClientDownloadManager({client,selected,prepareKey,addKey=0}:{client:DeliveryClient;selected:SelectedDeliveryFile[];prepareKey:number;addKey?:number}){
 const [pages,setPages]=useState<Page[]>([]),[next,setNext]=useState<number|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState(''),[editing,setEditing]=useState<{page:Page|null;files:SelectedDeliveryFile[]}|null>(null),[notice,setNotice]=useState('');
 const [adding,setAdding]=useState<SelectedDeliveryFile[]|null>(null);
 const locks=useRef(new Set<string>()),disableRetries=useRef(new Map<string,string>());
 async function load(offset=0){setLoading(true);setError('');try{const data=await hqRequest(`/api/admin/client-downloads?client=${client.id}&offset=${offset}`);setPages(old=>offset?[...old,...data.pages]:data.pages);setNext(data.nextOffset);}catch(e){setError((e as Error).message);}finally{setLoading(false);}}
 useEffect(()=>{void load();},[client.id]);
 useEffect(()=>{if(prepareKey)setEditing({page:null,files:[...selected]});},[prepareKey]);
 useEffect(()=>{if(addKey&&selected.length)setAdding([...selected]);},[addKey]);
 async function disable(page:Page){
  if(locks.current.has(page.id)||!confirm(`Disable “${page.title}”? Anyone with the link will lose access to this download page. Drive files will stay in place.`))return;
  locks.current.add(page.id);setError('');
  try{const key=`${page.id}:${page.version}`;if(!disableRetries.current.has(key))disableRetries.current.set(key,crypto.randomUUID());await hqRequest('/api/admin/client-downloads',{action:'disable',clientId:client.id,id:page.id,expectedVersion:page.version,requestId:disableRetries.current.get(key)});await load();setNotice('Download link disabled.');}catch(e){setError((e as Error).message);}finally{locks.current.delete(page.id);}
 }
 return <div className={styles.manager}>
  <details><summary>Download pages {pages.length?`(${pages.length}${next!==null?'+':''})`:''}</summary>
   <div className={styles.managerList}>{pages.map(page=><div key={page.id} className={styles.managerRow}><strong>{page.title}</strong><small>{page.files.length} files · {page.disabled?'Disabled':page.expires_at&&Date.parse(page.expires_at)<=Date.now()?'Expired':'Active'}{page.expires_at?` · Expires ${new Date(page.expires_at).toLocaleString()}`:''}</small><div className={styles.managerActions}><a href={page.url} target="_blank" rel="noreferrer">Open page</a><button onClick={()=>void navigator.clipboard.writeText(`${window.location.origin}${page.url}`).then(()=>setNotice('Link copied.')).catch(()=>setError('Unable to copy. Open the page and copy its address.'))}>Copy link</button>{!page.disabled&&<><button onClick={()=>setEditing({page,files:page.files})}>Edit</button><button onClick={()=>void disable(page)}>Disable link</button></>}</div></div>)}{loading?<p role="status">Loading download pages…</p>:!pages.length?<p>No download pages yet. Select files to prepare one.</p>:null}{next!==null&&<button disabled={loading} onClick={()=>void load(next)}>Load more</button>}</div>
  </details>{error&&<p className={styles.error} role="alert">{error} <button onClick={()=>void load()}>Reload</button></p>}{notice&&<p role="status">{notice}</p>}
  {adding&&<DeliveryDestination client={client} selected={adding} onClose={()=>setAdding(null)} onChoose={(page,files)=>{setAdding(null);setEditing({page,files});}}/>}
  {editing&&<DeliveryEditor key={editing.page?.id??"new"} client={client} page={editing.page} initialFiles={editing.files} onClose={()=>setEditing(null)} onSaved={()=>void load()}/>}
 </div>;
}
