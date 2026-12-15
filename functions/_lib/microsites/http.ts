import {readDropChunk} from './drop-files';
import { listPitchTemplates, getPitchTemplate } from './templates';
import {readMicrositeBody} from './source-storage';
import type { AdminEnvironment } from '../admin';
import { apiActor, apiData, apiError } from '../internal-api';
import { get, list, mutate, MicrositeError } from './commands';
import { micrositeEnvironment } from './environment';
import { listDrafts, readDraft, saveDraft, previewTicket, publishDraft, manageDraft,requestChanges } from './drafts';
import { checkSlug } from './onboarding';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function offset(value:string|null){const n=Number(value??0);if(!Number.isInteger(n)||n<0||n>100000)throw new MicrositeError('Invalid pagination offset.');return n;}
export async function micrositeHttp(request:Request,environment:AdminEnvironment,adminOnly=false){
  const actor=await apiActor(request,environment);
  if(!actor || adminOnly&&actor.type!=='user')return apiError('unauthorized','Sign in to manage microsites.',401);
  if(!actor.scopes.has('pages:read'))return apiError('forbidden','Microsite read permission is required.',403);
  if(actor.type==='user'&&!['GET','HEAD'].includes(request.method)&&request.headers.get('origin')!==new URL(request.url).origin)return apiError('invalid_origin','This request must come from the same site.',403);
  try{
    const env=micrositeEnvironment(environment),url=new URL(request.url);
    if(request.method==='GET'){
      if(url.searchParams.get('kind')==='templates'){
        const templateId=url.searchParams.get('templateId');
        return apiData(templateId===null?listPitchTemplates(actor):getPitchTemplate(actor,templateId));
      }
      if(url.searchParams.has('slug'))return apiData(await checkSlug(env,actor,url.searchParams.get('slug')!));
      const id=url.searchParams.get('id'),draftId=url.searchParams.get('draftId');
      if(id){if(!uuid.test(id))throw new MicrositeError('Invalid page ID.');const version=url.searchParams.get('version');if(version&&!uuid.test(version))throw new MicrositeError('Invalid version ID.');return apiData(await get(env,actor,id,offset(url.searchParams.get('versionsOffset')),version??undefined));}
      if(draftId){if(!uuid.test(draftId))throw new MicrositeError('Invalid draft ID.');const draft=await readDraft(env,actor,draftId);if(url.searchParams.has('attachmentRequestId'))return apiData(await readDropChunk(env,actor,draft,url.searchParams.get('attachmentRequestId')!,url.searchParams.get('attachmentPath')??'',Number(url.searchParams.get('sourceOffset')??0)));return apiData({draft,preview:await previewTicket(env,actor,draftId)});}
      const start=offset(url.searchParams.get('offset'));
      const kind=url.searchParams.get('kind');
      return apiData(kind==='drafts'||kind==='trash'?await listDrafts(env,actor,start,20,kind==='trash'):await list(env,actor,start,20));
    }
    if(request.method!=='POST')return apiError('method_not_allowed','Use GET or POST.',405);
    if(!actor.scopes.has('pages:publish'))return apiError('forbidden','Microsite publishing permission is required.',403);
    const text=await readMicrositeBody(request);if(text===null)return apiError('too_large','Microsite requests are limited to 12 MiB.',413);
    let body:Record<string,unknown>;try{body=JSON.parse(text);}catch{return apiError('invalid_json','Send JSON.',400);}
    if(!body||typeof body!=='object'||Array.isArray(body))return apiError('invalid_json','Send a JSON object.',400);
    const {action,...input}=body;
    if(action==='trash-draft'||action==='restore-draft')return apiData(await manageDraft(env,actor,action==='trash-draft'?'trash':'restore',input));
    if(action==='request-page-changes')return apiData(await requestChanges(env,actor,input));
    if(action==='save-draft')return apiData(await saveDraft(env,actor,input));
    if(action==='publish-draft')return apiData(await publishDraft(env,actor,input));
    if(action==='draft-from-page'){
      if(typeof input.id!=='string'||!uuid.test(input.id))throw new MicrositeError('Invalid page ID.');
      const source=await get(env,actor,input.id);
      return apiData(await saveDraft(env,actor,{title:source.title,slug:source.slug,pageId:source.id,files:source.files,requestId:input.requestId}));
    }
    if(action==='publish'||action==='update'||action==='unpublish'||action==='restore'||action==='details')return apiData(await mutate(env,actor,action,input));
    throw new MicrositeError('Unknown microsite action.');
  }catch(error){
    if(!(error instanceof MicrositeError)||error.status>=500)throw error;
    const status=error.status!==400?error.status:/Permission denied/.test(error.message)?403:/not found|not accessible/i.test(error.message)?404:/conflict|changed|Retry ID|out of date/i.test(error.message)?409:400;
    return apiError(status===409?'conflict':'microsite_error',error.message,status);
  }
}
