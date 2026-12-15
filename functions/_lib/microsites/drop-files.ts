import { z } from 'zod';
import { MicrositeError, type Storage } from './commands';
import { imageDimensions } from './image-review';
import { readSourceJson } from './source-storage';
import type { ApiActor } from '../internal-api';

export const dropChoices = {
  document: ['Update this section from document', 'Add download button pointing to this document', 'Preview and print', 'Convert to PDF'],
  photo: ['Wrap text around it', 'Place above', 'Place below', 'Photo popup with thumbnail'],
  gallery: ['Thumbnail gallery with popup images', 'Medium sized gallery images with captions', 'Full width images in carousel', 'Custom gallery layout'],
} as const;
export const dropSchema = z.object({
  choice: z.string().max(80),
  files: z.array(z.object({name:z.string().trim().min(1).max(180),content:z.string().min(4).max(1398104)}).strict()).min(1).max(16),
}).strict();
export const documentTypes:Record<string,string> = {pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',txt:'text/plain; charset=utf-8'};
export type StoredDrop = {name:string;path:string;content:string;sha256:string;choice:string};
export async function prepareDrop(drop:z.infer<typeof dropSchema>, changeIndex:number) {
  const files:StoredDrop[]=[];
  for(const [index,file] of drop.files.entries()){
    const ext=file.name.split('.').pop()?.toLowerCase()??'';
    if(!/^(jpg|jpeg|png|webp|pdf|docx|txt)$/.test(ext))throw new MicrositeError('Use a JPEG, PNG, WebP, PDF, DOCX or TXT file.');
    const group=documentTypes[ext]?'document':drop.files.length>1?'gallery':'photo';
    if(!(dropChoices[group] as readonly string[]).includes(drop.choice)||(group==='document'&&drop.files.length!==1))throw new MicrositeError('Choose a layout matching the dropped files.');
    let raw:string;
    try{raw=atob(file.content)}catch{throw new MicrositeError('Invalid attachment encoding.')}
    if(!raw.length||raw.length>1048576)throw new MicrositeError('Each prepared attachment must fit within 1 MiB.');
    const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
    if(group!=='document'&&!imageDimensions(bytes)||ext==='pdf'&&!raw.startsWith('%PDF-')||ext==='docx'&&!raw.startsWith('PK\x03\x04'))throw new MicrositeError('File contents do not match the selected type.');
    const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
    const stem=file.name.slice(0,-ext.length-1).replace(/[^A-Za-z0-9_-]+/g,'-').slice(0,48)||'file';
    files.push({name:file.name,choice:drop.choice,content:file.content,sha256,path:'assets/drops/'+sha256.slice(0,24)+'-'+changeIndex+'-'+index+'-'+stem+'.'+ext});
  }
  return files;
}

export async function receiptFiles(env:Storage,actor:ApiActor,draftId:string,revision:string,requestId:string){
  const row=await env.MICROSITE_DATA.prepare('SELECT result FROM microsite_requests WHERE actor=? AND request_id=?').bind(actor.id,requestId).first<{result:string}>();
  const receipt=row&&await readSourceJson<{draftId?:string;expectedRevision?:string;privateFiles?:StoredDrop[]}>(env,row.result);
  if(receipt?.draftId!==draftId||receipt.expectedRevision!==revision||!receipt.privateFiles?.length)throw new MicrositeError('Attachments are unavailable for this draft revision.',404);
  return receipt.privateFiles;
}

export async function readDropChunk(env:Storage,actor:ApiActor,draft:{id:string;revision:string},requestId:string,path:string,offset:number){
  const files=await receiptFiles(env,actor,draft.id,draft.revision,requestId);
  const file=files.find(f=>f.path===path);
  if(!file||!Number.isSafeInteger(offset)||offset<0||offset>file.content.length)throw new MicrositeError('Invalid attachment or offset.');
  const end=Math.min(offset+60000,file.content.length);
  return {name:file.name,path,encoding:'base64',content:file.content.slice(offset,end),offset,nextOffset:end===file.content.length?null:end};
}
