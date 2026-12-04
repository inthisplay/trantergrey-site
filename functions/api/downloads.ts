import type { AdminEnvironment } from '../_lib/admin';
import { checkDeliveryFile,deliveryHeaders,DownloadError,publicDelivery } from '../_lib/client-downloads';
import { driveToken,driveThumbnail } from '../_lib/client-drive';
import { drivePreviewInfo,drivePreviewResponse } from '../_lib/client-drive-preview';
import { deliveryZip } from '../_lib/client-download-zip';
import { recordIntegrationEvent } from '../_lib/integration-health';
type Context={request:Request;env:AdminEnvironment;waitUntil:(work:Promise<unknown>)=>void};
export async function onRequest(context:Context){
 const {request,env}=context;
 if(request.method!=='GET')return new Response(null,{status:405,headers:{...deliveryHeaders,Allow:'GET'}});
 try{
  const url=new URL(request.url),{page,client,files}=await publicDelivery(env,url.searchParams.get('share')||'');
  const mode=url.searchParams.get('mode')||'manifest';
  if(mode==='manifest')return Response.json({title:page.title,message:page.message,client:client.name,hasLogo:Boolean(client.logo_key),expiresAt:page.expires_at,files:files.map((f,index)=>({index,name:f.name,size:f.size,kind:f.kind,hasThumbnail:f.hasThumbnail,downloadName:f.downloadName}))},{headers:deliveryHeaders});
  if(mode==='logo'){
   const object=client.logo_key?await env.PRODUCTION_ARCHIVE?.get(client.logo_key):null;
   if(!object)throw new DownloadError('Logo unavailable.',404);
   return new Response(object.body,{headers:{...deliveryHeaders,'Content-Type':object.httpMetadata?.contentType||'image/png'}});
  }
  if(!['file','thumbnail','zip'].includes(mode))throw new DownloadError('Unknown download action.');
  const token=await driveToken(env);
  if(mode==='zip'){
   const raw=url.searchParams.get('files');
   if(raw!==null&&!/^\d+(,\d+)*$/.test(raw))throw new DownloadError('Invalid file selection.');
   const indexes=raw===null?files.map((_,i)=>i):raw.split(',').map(Number);
   if(indexes.length>files.length||new Set(indexes).size!==indexes.length||indexes.some(i=>!files[i]))throw new DownloadError('Invalid file selection.');
   const checked=[];
   // Fail before sending headers if a file moved, was trashed or lost permission.
   for(const i of indexes)checked.push(await checkDeliveryFile(env,token,client.id,files[i]));
   const zip=deliveryZip(request,token,checked,page.title,async()=>{await recordIntegrationEvent(env,'api','client-downloads/zip','server_error',502);});
   context.waitUntil(zip.completion);return zip.response;
  }
  const index=url.searchParams.get('file');if(index===null||!/^\d{1,2}$/.test(index)||!files[Number(index)])throw new DownloadError('File not included in this delivery.',404);
  const file=await checkDeliveryFile(env,token,client.id,files[Number(index)]);
  if(mode==='thumbnail'){
   const response=file.thumbnailLink?await driveThumbnail(token,file.thumbnailLink):null;
   if(!response)throw new DownloadError('Thumbnail unavailable.',404);
   return new Response(response.body,{headers:{...deliveryHeaders,'Content-Type':response.headers.get('content-type')||'image/jpeg'}});
  }
  if(url.searchParams.has('info')){const info=drivePreviewInfo(file);return Response.json({kind:info.kind,name:info.name,downloadable:info.downloadable},{headers:deliveryHeaders});}
  return drivePreviewResponse(request,token,file);
 }catch(error){if(error instanceof DownloadError)return Response.json({error:error.message},{status:error.status,headers:deliveryHeaders});return Response.json({error:'This file is temporarily unavailable. Please try again.'},{status:503,headers:deliveryHeaders});}
}
