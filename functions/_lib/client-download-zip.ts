import { ZipWriter } from '@zip.js/zip.js/lib/zip-core-custom.js';
import { drivePreviewResponse } from './client-drive-preview';
import type { DriveFile } from './client-drive';
import { deliveryHeaders, DownloadError } from './client-downloads';

export function zipEntryNames(files:DriveFile[]){
 const used=new Set<string>();
 return files.map(file=>{
  let name=file.name.replace(/[\\/\x00-\x1f\x7f:]/g,'_').replace(/^\.+/,'_').trim().slice(0,180)||'file';
  if(['application/vnd.google-apps.document','application/vnd.google-apps.spreadsheet','application/vnd.google-apps.presentation','application/vnd.google-apps.drawing'].includes(file.mimeType))name+='.pdf';
  const dot=name.lastIndexOf('.'),base=dot>0?name.slice(0,dot):name,ext=dot>0?name.slice(dot):'';let candidate=name,n=1;
  while(used.has(candidate.toLowerCase()))candidate=`${base} (${++n})${ext}`;
  used.add(candidate.toLowerCase());return candidate;
 });
}
// One input at a time; STORE mode, ZIP64, data descriptors and backpressure keep
// memory bounded. Disconnecting the consumer cancels the upstream fetch/reader.
export function deliveryZip(request:Request,token:string,files:DriveFile[],title:string,onFailure:()=>Promise<void>){
 if(!files.length||files.reduce((n,f)=>n+Number(f.size||0),0)>20*1024**3)throw new DownloadError('This ZIP exceeds the delivery limit. Download files individually.');
 const abort=new AbortController();
 const stream=new TransformStream<Uint8Array,Uint8Array>();
 const writer=new ZipWriter(stream.writable,{level:0,useWebWorkers:false,bufferedWrite:false,dataDescriptor:true,zip64:true});
 const names=zipEntryNames(files);
 const cancel=()=>abort.abort();request.signal.addEventListener('abort',cancel,{once:true});
 const work=(async()=>{
  try{
   for(let i=0;i<files.length;i++){
    if(abort.signal.aborted)throw new Error('cancelled');
    const url=new URL(request.url);url.search='?download=1';
    const response=await drivePreviewResponse(new Request(url,{signal:abort.signal}),token,files[i]);
    if(!response.ok||!response.body){await response.body?.cancel();throw new Error('upstream');}
    await writer.add(names[i],response.body,{signal:abort.signal});
   }
   await writer.close();
  }catch{
   const cancelled=abort.signal.aborted;abort.abort();
   // zip.js may retain the stream lock after an entry error; the outer body is
   // explicitly errored too, so an incomplete archive cannot look successful.
   if(!cancelled)await onFailure();
   throw new Error('The ZIP could not be completed. Please retry the download.');
  }finally{request.signal.removeEventListener('abort',cancel);}
 })();
 const reader=stream.readable.getReader();let failure:Error|undefined;
 // Observe producer errors immediately, even while pull is waiting for bytes.
 let activeController:ReadableStreamDefaultController<Uint8Array>|undefined;
 const completion=work.catch(error=>{failure=error;activeController?.error(error);void reader.cancel(error).catch(()=>{});});
 const body=new ReadableStream<Uint8Array>({
  start(controller){activeController=controller;},
  async pull(controller){try{if(failure)throw failure;const chunk=await reader.read();if(failure)throw failure;if(chunk.done)controller.close();else controller.enqueue(chunk.value);}catch(error){controller.error(error);}},
  async cancel(reason){abort.abort();await reader.cancel(reason).catch(()=>{});}
 });
 const filename=title.replace(/[\\/\x00-\x1f\x7f]/g,'_').slice(0,150)||'Files';
 return {response:new Response(body,{headers:{...deliveryHeaders,'Content-Type':'application/zip','Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(filename)}.zip`}}),completion};
}
