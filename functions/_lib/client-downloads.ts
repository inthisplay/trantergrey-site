import { adminSession, type AdminEnvironment } from './admin';
import { driveFile, driveId, driveToken, folderType, requireWithin, type DriveFile } from './client-drive';
import { drivePreviewInfo } from './client-drive-preview';

export class DownloadError extends Error { constructor(message:string, public status=400){super(message);} }
export type DeliveryFile = {id:string;rootId:string;name:string;mimeType:string;size:string;hasThumbnail:boolean;kind:string;downloadName:string};
export type Delivery = {id:string;client_id:string;share_token:string;legacy_share_token:string|null;title:string;message:string;files_json:string;expires_at:string|null;disabled:number;created_at:string;updated_at:string;version:string};
export const deliveryTokenPattern=/^(?:[A-Za-z0-9]{12}|[a-f0-9]{64})$/;
export function randomDeliveryKey(){
 const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';let key='';
 while(key.length<12){for(const byte of crypto.getRandomValues(new Uint8Array(24))){if(byte<248)key+=alphabet[byte%62];if(key.length===12)return key;}}
 return key;
}
async function uniqueDeliveryKey(env:AdminEnvironment){
 for(let attempt=0;attempt<8;attempt++){const key=randomDeliveryKey();if(!await env.TG_DATA.prepare('SELECT id FROM client_download_pages WHERE share_token=?').bind(key).first())return key;}
 throw new DownloadError('Could not allocate a download link. Retry with the same requestId.',503);
}
export const deliveryHeaders = {'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow, noarchive','Cross-Origin-Resource-Policy':'same-origin'};
export const maxDeliveryFiles=50;
const zipLimit=20*1024**3;
export async function deliveryClient(env:AdminEnvironment,id:string){
 const client=await env.TG_DATA.prepare('SELECT id,name,logo_key,drive_folder_id FROM client_directory WHERE id=?').bind(id).first<{id:string;name:string;logo_key:string|null;drive_folder_id:string|null}>();
 if(!client)throw new DownloadError('Client not found.',404);return client;
}
export async function checkDeliveryFile(env:AdminEnvironment,token:string,clientId:string,item:{id:string;rootId:string}):Promise<DriveFile>{
 const client=await deliveryClient(env,clientId);
 if(item.rootId!==client.drive_folder_id && !await env.TG_DATA.prepare('SELECT folder_id FROM client_drive_extra_folders WHERE client_id=? AND folder_id=?').bind(clientId,item.rootId).first())throw new DownloadError('The file’s folder is no longer linked to this client.',403);
 await requireWithin(token,item.rootId,driveId(env));
 const file=await requireWithin(token,item.id,item.rootId);
 if(file.driveId && file.driveId!==driveId(env))throw new DownloadError('This file is outside the configured shared drive.',403);
 if(file.mimeType===folderType || file.mimeType==='application/vnd.google-apps.shortcut' || !drivePreviewInfo(file).downloadable)throw new DownloadError('Choose downloadable files, rather than folders or shortcuts.');
 return file;
}
async function selectedFiles(env:AdminEnvironment,clientId:string,raw:unknown):Promise<DeliveryFile[]>{
 if(!Array.isArray(raw)||!raw.length||raw.length>maxDeliveryFiles)throw new DownloadError(`Select between 1 and ${maxDeliveryFiles} files.`);
 const token=await driveToken(env),files:DeliveryFile[]=[],ids=new Set<string>();
 for(const item of raw){
  if(!item || typeof item.id!=='string' || typeof item.rootId!=='string' || !/^[\w-]+$/.test(item.id) || !/^[\w-]+$/.test(item.rootId) || ids.has(item.id))throw new DownloadError('Choose unique, valid files.');
  ids.add(item.id);const file=await checkDeliveryFile(env,token,clientId,item), info=drivePreviewInfo(file);
  files.push({id:file.id,rootId:item.rootId,name:file.name,mimeType:file.mimeType,size:file.size||'0',hasThumbnail:Boolean(file.thumbnailLink),kind:info.kind,downloadName:info.name});
 }
 if(files.reduce((n,f)=>n+Number(f.size),0)>zipLimit)throw new DownloadError('Keep each delivery at or below 20 GB.');
 return files;
}
export async function getDelivery(env:AdminEnvironment,client:string,id:string){
 return env.TG_DATA.prepare('SELECT * FROM client_download_pages WHERE client_id=? AND id=?').bind(client,id).first<Delivery>();
}
export async function publicDelivery(env:AdminEnvironment,token:string){
 if(!deliveryTokenPattern.test(token))throw new DownloadError('This download link is unavailable.',404);
 const page=await env.TG_DATA.prepare('SELECT * FROM client_download_pages WHERE (share_token=? OR legacy_share_token=?) AND disabled=0 AND (expires_at IS NULL OR expires_at>?)').bind(token,token,new Date().toISOString()).first<Delivery>();
 if(!page)throw new DownloadError('This download link has expired or is unavailable.',404);
 const client=await deliveryClient(env,page.client_id);return {page,client,files:JSON.parse(page.files_json) as DeliveryFile[]};
}
function textField(value:unknown,max:number,required=false){
 if(typeof value!=='string'||value.length>max||(required&&!value.trim()))throw new DownloadError(`Enter ${required?'a title':'text'} of up to ${max} characters.`);return value.trim();
}
export async function saveDelivery(request:Request,env:AdminEnvironment,body:Record<string,unknown>){
 const actor=await adminSession(request,env);if(!actor?.email)throw new DownloadError('Sign in to manage download pages.',401);
 const {clientId,requestId,action}=body;
 if(typeof clientId!=='string'||typeof requestId!=='string'||!/^[a-f0-9-]{36}$/i.test(requestId)||!['create','edit','disable'].includes(String(action)))throw new DownloadError('Provide a client, action and UUID requestId.');
 // Canonicalized request payload is durable; retries cannot change the requested write.
 const payload=JSON.stringify(Object.fromEntries(Object.entries(body).sort(([a],[b])=>a.localeCompare(b))));
 const prior=await env.TG_DATA.prepare('SELECT payload,page_id FROM client_download_requests WHERE actor_id=? AND request_id=?').bind(actor.email,requestId).first<{payload:string;page_id:string}>();
 if(prior){if(prior.payload!==payload)throw new DownloadError('This request ID was already used for a different change.',409);const page=await getDelivery(env,clientId,prior.page_id);if(!page)throw new DownloadError('This delivery no longer exists.',410);return page;}
 await deliveryClient(env,clientId);
 const current=action==='create'?null:await getDelivery(env,clientId,String(body.id||''));
 if(action!=='create'&&!current)throw new DownloadError('Download page not found.',404);
 if(current && body.expectedVersion!==current.version)throw new DownloadError('This page changed. Reload it before saving.',409);
 const title=body.title===undefined&&current?current.title:textField(body.title,160,true);
 const message=body.message===undefined?current?.message||'':textField(body.message,3000);
 let expires=body.expiresAt===undefined?current?.expires_at||null:body.expiresAt;
 if(body.expiresAt!==undefined&&expires!==null&&(typeof expires!=='string'||!Number.isFinite(Date.parse(expires))||Date.parse(expires)<=Date.now()))throw new DownloadError('Choose a future expiration or no expiration.');
 if(expires)expires=new Date(expires as string).toISOString();
 const files=action==='disable'?JSON.parse(current!.files_json):body.files===undefined&&current?JSON.parse(current.files_json):await selectedFiles(env,clientId,body.files);
 const id=current?.id||crypto.randomUUID(),operation=crypto.randomUUID(),now=new Date().toISOString();
 const share=current?.share_token||await uniqueDeliveryKey(env);
 const guard='EXISTS (SELECT 1 FROM client_download_requests WHERE actor_id=? AND request_id=? AND operation_id=?)';
 const ledger=current?env.TG_DATA.prepare('INSERT OR IGNORE INTO client_download_requests SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM client_download_pages WHERE id=? AND client_id=? AND version=?)').bind(actor.email,requestId,clientId,payload,id,operation,now,id,clientId,current.version):env.TG_DATA.prepare('INSERT OR IGNORE INTO client_download_requests VALUES(?,?,?,?,?,?,?)').bind(actor.email,requestId,clientId,payload,id,operation,now);
 const write=current?env.TG_DATA.prepare(`UPDATE client_download_pages SET title=?,message=?,files_json=?,expires_at=?,disabled=?,updated_at=?,version=? WHERE id=? AND ${guard}`).bind(title,message,JSON.stringify(files),expires,action==='disable'?1:current.disabled,now,operation,id,actor.email,requestId,operation):env.TG_DATA.prepare(`INSERT INTO client_download_pages (id,client_id,share_token,title,message,files_json,expires_at,disabled,created_at,updated_at,version) SELECT ?,?,?,?,?,?,?,0,?,?,? WHERE ${guard}`).bind(id,clientId,share,title,message,JSON.stringify(files),expires,now,now,operation,actor.email,requestId,operation);
 await env.TG_DATA.batch([ledger,write,env.TG_DATA.prepare(`INSERT INTO client_activity(id,client_id,occurred_at,actor,action,category,summary) SELECT ?,?,?,?,?,?,? WHERE ${guard}`).bind(`download:${operation}`,clientId,now,actor.name,`download_page_${action}`,'management',action==='create'?'Created a client download page.':action==='disable'?'Disabled a client download link.':'Updated a client download page.',actor.email,requestId,operation)]);
 const result=await env.TG_DATA.prepare('SELECT payload,page_id FROM client_download_requests WHERE actor_id=? AND request_id=?').bind(actor.email,requestId).first<{payload:string;page_id:string}>();
 if(!result||result.payload!==payload)throw new DownloadError('This page changed or the request ID was reused. Reload before saving.',409);
 return (await getDelivery(env,clientId,result.page_id))!;
}
export function deliverySummary(page:Delivery){const {files_json,share_token,legacy_share_token,...rest}=page;return {...rest,files:JSON.parse(files_json) as DeliveryFile[],url:`/d/${share_token}`};}

// Deployment-only data migration. The actor is supplied by a trusted in-process
// caller, never by an HTTP identity or an existing API/MCP grant.
export async function shortenDeliveryLink(env:AdminEnvironment,actor:{id:string;name:string},input:{clientId:string;id:string;expectedVersion:string;requestId:string}){
 const {clientId,id,expectedVersion,requestId}=input,payload=JSON.stringify({action:'shorten-link',...input});
 const prior=await env.TG_DATA.prepare('SELECT payload FROM client_download_requests WHERE actor_id=? AND request_id=?').bind(actor.id,requestId).first<{payload:string}>();
 if(prior){if(prior.payload!==payload)throw new DownloadError('This request ID was already used for a different change.',409);return getDelivery(env,clientId,id);}
 const page=await getDelivery(env,clientId,id);if(!page)throw new DownloadError('Download page not found.',404);
 if(page.version!==expectedVersion)throw new DownloadError('This page changed. Reload it before shortening its link.',409);
 if(/^[A-Za-z0-9]{12}$/.test(page.share_token))return page;
 if(!/^[a-f0-9]{64}$/.test(page.share_token)||page.legacy_share_token)throw new DownloadError('This link format cannot be shortened automatically.',409);
 const key=await uniqueDeliveryKey(env),operation=crypto.randomUUID(),now=new Date().toISOString();
 const guard='EXISTS (SELECT 1 FROM client_download_requests WHERE actor_id=? AND request_id=? AND operation_id=?)';
 await env.TG_DATA.batch([
  env.TG_DATA.prepare('INSERT OR IGNORE INTO client_download_requests SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM client_download_pages WHERE id=? AND client_id=? AND version=?)').bind(actor.id,requestId,clientId,payload,id,operation,now,id,clientId,expectedVersion),
  env.TG_DATA.prepare(`UPDATE client_download_pages SET legacy_share_token=share_token,share_token=?,version=?,updated_at=? WHERE id=? AND ${guard}`).bind(key,operation,now,id,actor.id,requestId,operation),
  env.TG_DATA.prepare(`INSERT INTO client_activity(id,client_id,occurred_at,actor,action,category,summary) SELECT ?,?,?,?,?,?,? WHERE ${guard}`).bind(`download:${operation}`,clientId,now,actor.name,'download_page_shorten','management','Assigned a short download link; the original link remains valid.',actor.id,requestId,operation),
 ]);
 const receipt=await env.TG_DATA.prepare('SELECT payload FROM client_download_requests WHERE actor_id=? AND request_id=?').bind(actor.id,requestId).first<{payload:string}>();
 if(!receipt||receipt.payload!==payload)throw new DownloadError('This page changed. Reload before shortening its link.',409);
 return getDelivery(env,clientId,id);
}
