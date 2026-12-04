'use client';
import { useEffect,useState } from 'react';
import { DownloadFilePreview } from './DownloadFilePreview';
import styles from './ClientDownloads.module.css';
type FileItem={index:number;name:string;size:string;kind:string;hasThumbnail:boolean;downloadName:string};
type Manifest={title:string;message:string;client:string;hasLogo:boolean;expiresAt:string|null;files:FileItem[]};
export function fileSize(value:string){const bytes=Number(value);if(!bytes)return '';const units=['B','KB','MB','GB'];const i=Math.min(3,Math.floor(Math.log(bytes)/Math.log(1024)));return `${(bytes/1024**i).toFixed(i>1?1:0)} ${units[i]}`;}
function Thumbnail({file,url}:{file:FileItem;url:string}){
 const [failed,setFailed]=useState(false);
 return <>{file.hasThumbnail&&!failed?<img src={url} alt="" loading="lazy" onError={()=>setFailed(true)}/>:<span className={styles.fallback}>{file.kind==='pdf'?'PDF':file.kind==='audio'?'Audio':file.kind==='video'?'Video':file.name.split('.').at(-1)?.slice(0,8).toUpperCase()||'File'}</span>}{file.kind==='video'&&<span className={styles.play} aria-hidden="true">▶</span>}</>;
}
export function ClientDownloadsPage(){
 const [data,setData]=useState<Manifest|null>(null),[error,setError]=useState(''),[share,setShare]=useState(''),[selected,setSelected]=useState<number[]>([]),[preview,setPreview]=useState<FileItem|null>(null);
 useEffect(()=>{const token=window.location.pathname.match(/^\/d\/([A-Za-z0-9]{12}|[a-f0-9]{64})\/?$/)?.[1]||new URLSearchParams(window.location.search).get('share')||'';setShare(token);const abort=new AbortController();fetch(`/api/downloads?${new URLSearchParams({share:token})}`,{signal:abort.signal,cache:'no-store'}).then(async response=>{const result=await response.json();if(!response.ok)throw new Error(result.error||'Download page unavailable.');setData(result);document.title=`${result.title} — TranterGrey`;}).catch(e=>{if(e.name!=='AbortError')setError(e.message);});return()=>abort.abort();},[]);
 const url=(mode:string,index?:number)=>`/api/downloads?${new URLSearchParams({share,mode,...(index===undefined?{}:{file:String(index)})})}`;
 return <section className={styles.delivery}>
  {error?<div className={styles.empty}><h1>Download link unavailable</h1><p role="alert">{error}</p><p>Please contact your TG team for an updated link.</p></div>:!data?<p role="status">Loading your files…</p>:<>
   <div className={styles.prepared}><span>Download files prepared for</span><span className={styles.recipient}>{data.hasLogo&&<img src={url('logo')} alt="" onError={e=>{e.currentTarget.hidden=true;}}/>}<strong>{data.client}</strong></span></div>
   <div className={styles.heading}><div><p className={styles.eyebrow}>Your files, ready to go</p><h1>{data.title}</h1>{data.message&&<p className={styles.message}>{data.message}</p>}</div><a className={styles.primary} href={url('zip')} download>Download all <span>({data.files.length})</span></a></div>
   <div className={styles.selectionBar} aria-live="polite"><span>{selected.length?`${selected.length} selected`:`${data.files.length} ${data.files.length===1?'file':'files'}`}</span>{selected.length>0&&<><button onClick={()=>setSelected([])}>Clear selection</button><a href={`${url('zip')}&files=${selected.join(',')}`} download>Download selected</a></>}{data.expiresAt&&<span className={styles.expiry}>Link expires {new Date(data.expiresAt).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})}</span>}</div>
   <div className={styles.grid}>{data.files.map(file=><article key={file.index} className={styles.file} data-selected={selected.includes(file.index)||undefined}>
    <div className={styles.fileActions}><a href={`${url('file',file.index)}&download=1`} download aria-label={`Download ${file.name}`}>Download</a><button aria-pressed={selected.includes(file.index)} aria-label={`${selected.includes(file.index)?'Deselect':'Select'} ${file.name}`} onClick={()=>setSelected(old=>old.includes(file.index)?old.filter(i=>i!==file.index):[...old,file.index])}>{selected.includes(file.index)?'Selected ✓':'Select'}</button></div>
    <button className={styles.thumbnail} onClick={()=>setPreview(file)} aria-label={`Preview ${file.name}`} aria-haspopup="dialog"><Thumbnail file={file} url={url('thumbnail',file.index)}/></button>
    <div className={styles.caption}><span title={file.name}>{file.name}</span><small>{fileSize(file.size)}</small></div>
   </article>)}</div>
   {preview&&<DownloadFilePreview key={preview.index} name={preview.name} url={url('file',preview.index)} onClose={()=>setPreview(null)}/>}
  </>}
 </section>;
}
