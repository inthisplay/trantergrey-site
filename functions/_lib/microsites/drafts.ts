import {dropSchema,prepareDrop,receiptFiles,type StoredDrop} from './drop-files';
import { reviewImages } from './image-review';
import {storeSourceJson,readSourceJson} from './source-storage';
import { z } from 'zod';
import type { ApiActor } from '../internal-api';
import { fileSchema, publishSchema, validateFiles, MicrositeError, storageFailure, mutate, prior, get, type Storage } from './commands';
import { elementsForFile } from './preview-document';

export type DraftEnvironment = Storage & { CONTENT_ORIGIN?: string; PREVIEW_SESSION_ID?: string };
export type DraftFile = z.infer<typeof fileSchema>;
export type Draft = { id: string; owner: string; title: string; slug: string; revision: string; created_at: string; updated_at: string; page_id: string | null };
export const draftSchema = publishSchema.omit({ approved: true }).extend({ attachmentRequestId:z.string().uuid().optional(), files:publishSchema.shape.files.optional(), assetEdits:z.array(fileSchema.extend({ path: z.string().max(160).regex(/\.(?:jpg|jpeg|png|webp|pdf)$/i), encoding:z.literal('base64') })).min(1).max(64).optional(), edits:z.array(fileSchema.extend({encoding:z.literal('utf8').default('utf8')})).min(1).max(64).optional(), pageId: z.string().uuid().optional(), pageVersion: z.string().uuid().optional(), draftId: z.string().uuid().optional(), expectedRevision: z.string().uuid().optional() }).strict();
export const changeItemSchema = z.object({path:z.string().min(1).max(160),elementId:z.string().regex(/^e[0-9]{1,5}$/),change:z.string().trim().min(1).max(2000),drop:dropSchema.optional()} ).strict();
export const changesSchema = z.object({draftId:z.string().uuid(),expectedRevision:z.string().uuid(),changes:z.array(changeItemSchema).min(1).max(10),requestId:z.string().uuid()}).strict().refine(input=>input.changes.reduce((n,item)=>n+item.change.length,0)<=8000,'Keep the batch under 8,000 characters.');
export const changeSchema = z.object({ draftId: z.string().uuid(), expectedRevision: z.string().uuid(), path: z.string().min(1).max(160), elementId: z.string().regex(/^e[0-9]{1,5}$/), change: z.string().trim().min(1).max(2000), requestId: z.string().uuid() }).strict();
export function permitDraft(actor: ApiActor, write = false) { if (!actor.scopes.has(write ? 'pages:publish' : 'pages:read')) throw new MicrositeError('Permission denied.'); }
export async function hash(value: string) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))).map(b => b.toString(16).padStart(2, '0')).join(''); }
export async function readDraft(env: Storage, actor: ApiActor, id: string) {
  permitDraft(actor);
  const row = await env.MICROSITE_DATA.prepare('SELECT * FROM microsite_drafts d WHERE id=? AND NOT EXISTS (SELECT 1 FROM microsite_draft_trash t WHERE t.draft_id=d.id)').bind(id).first<Draft>();
  if (!row) throw new MicrositeError('Draft not found or not accessible.');
  const version = await env.MICROSITE_DATA.prepare('SELECT files_json FROM microsite_draft_versions WHERE id=? AND draft_id=?').bind(row.revision, id).first<{ files_json: string }>();
  if (!version) throw new MicrositeError('Draft source unavailable.');
  const { owner: _owner, ...draft } = row;
  const files = await readSourceJson<DraftFile[]>(env,version.files_json);
  return { ...draft, status: 'draft' as const, files, imageReview: await reviewImages(files), published: false as const };
}
async function replay(env: Storage, actor: ApiActor, requestId: string, digest: string) {
  const row = await env.MICROSITE_DATA.prepare('SELECT digest,result FROM microsite_requests WHERE actor=? AND request_id=?').bind(actor.id, requestId).first<{ digest: string; result: string }>();
  if (!row) return null;
  if (row.digest !== digest) throw new MicrositeError('Retry ID already used with different input.');
  return await readSourceJson<Record<string,unknown>>(env,row.result);
}
export async function saveDraft(env: Storage, actor: ApiActor, raw: unknown) {
  permitDraft(actor, true); permitDraft(actor);
  const parsed = draftSchema.safeParse(raw); if (!parsed.success) throw new MicrositeError('Invalid draft input. Use a name, slug, complete file set, UUID requestId and current revision for edits.');
  const input = parsed.data;
  if(input.attachmentRequestId&&(!input.draftId||!input.edits))throw new MicrositeError('Import submitted files together with edits to the same draft.');
  if(input.files&&(input.edits||input.assetEdits))throw new MicrositeError('Use files for complete replacement or edits for partial text changes, not both.');
  if(input.assetEdits&&!input.draftId)throw new MicrositeError('Image edits require an existing draft and current revision.');
  if(input.edits&&!input.draftId)throw new MicrositeError('Text edits require an existing draft and current revision.');
  if (Boolean(input.draftId) !== Boolean(input.expectedRevision)) throw new MicrositeError('Draft edits require both draftId and expectedRevision.');
  const digest = await hash(JSON.stringify({ action: 'save_draft', input }));
  const previous = await replay(env, actor, input.requestId, digest); if (previous) return previous;
  const current = input.draftId ? await readDraft(env, actor, input.draftId) : null;
  if (current && current.revision !== input.expectedRevision) throw new MicrositeError('Draft conflict: read the latest draft before editing.');
  if(input.pageVersion&&(!input.pageId||current||input.files||input.edits||input.assetEdits))throw new MicrositeError('A retained pageVersion requires pageId and a new draft without files or edits.');
  const pageId = current?.page_id ?? input.pageId ?? null;
  if (current && input.pageId && input.pageId !== current.page_id) throw new MicrositeError('A draft cannot be reassigned to another page.');
  if (pageId) {
    const linked = await env.MICROSITE_DATA.prepare('SELECT slug FROM microsite_pages WHERE id=?').bind(pageId).first<{slug: string}>();
    if (!linked || linked.slug !== input.slug) throw new MicrositeError('Use the existing page URL when creating an update draft.');
  }
  let files=input.files;
  if(input.edits&&current){const paths=new Set<string>();for(const edit of input.edits){if(paths.has(edit.path))throw new MicrositeError('Duplicate edit path.');paths.add(edit.path);if(current.files.some(file=>file.path===edit.path&&file.encoding==='base64'))throw new MicrositeError('Text edits cannot replace a stored binary asset.');}files=[...current.files.filter(file=>!paths.has(file.path)),...input.edits];}
  if(input.assetEdits&&current){const paths=new Set<string>();for(const edit of input.assetEdits){if(paths.has(edit.path)||input.edits?.some(file=>file.path===edit.path))throw new MicrositeError('Duplicate edit path.');paths.add(edit.path);}files=[...(files??current.files).filter(file=>!paths.has(file.path)),...input.assetEdits];}
  if(!files&&pageId&&!current)files=(await get(env,actor,pageId,0,input.pageVersion)).files;
  if(!files)throw new MicrositeError('Supply a complete file set, text edits for an existing draft, or pageId to copy a page.');
  if(input.attachmentRequestId&&current){
    const attachments=await receiptFiles(env,actor,current.id,current.revision,input.attachmentRequestId);
    for(const attachment of attachments){
      if(attachment.choice==='Update this section from document'||attachment.choice==='Convert to PDF'&&!attachment.path.endsWith('.pdf')||attachment.choice==='Preview and print'&&!attachment.path.endsWith('.pdf'))continue;
      const stored=files.find(file=>file.path===attachment.path);
      if(stored&&stored.content!==attachment.content)throw new MicrositeError('Attachment path conflicts with existing source.');
      if(!stored)files.push({path:attachment.path,encoding:'base64',content:attachment.content});
    }
  }
  validateFiles(files);
  const id = current?.id ?? crypto.randomUUID(), revision = crypto.randomUUID(), now = new Date().toISOString();
  const statements = [];
  if (current) {
    statements.push(env.MICROSITE_DATA.prepare('INSERT INTO microsite_guards VALUES(?,(SELECT COUNT(*) FROM microsite_drafts WHERE id=? AND revision=? AND NOT EXISTS (SELECT 1 FROM microsite_draft_trash t WHERE t.draft_id=microsite_drafts.id)))').bind(revision, id, current.revision));
    statements.push(env.MICROSITE_DATA.prepare('UPDATE microsite_drafts SET title=?,slug=?,revision=?,updated_at=? WHERE id=?').bind(input.title, input.slug, revision, now, id));
  } else statements.push(env.MICROSITE_DATA.prepare('INSERT INTO microsite_drafts VALUES(?,?,?,?,?,?,?,?)').bind(id, actor.id, input.title, input.slug, revision, now, now, pageId));
  statements.push(env.MICROSITE_DATA.prepare('INSERT INTO microsite_draft_versions VALUES(?,?,?,?)').bind(revision, id, await storeSourceJson(env,files), now));
  const result = { id, page_id: pageId, title: input.title, slug: input.slug, revision, created_at: current?.created_at ?? now, updated_at: now, files, imageReview: await reviewImages(files), status: 'draft', published: false };
  statements.push(env.MICROSITE_DATA.prepare('INSERT INTO microsite_requests VALUES(?,?,?,?)').bind(actor.id, input.requestId, digest, await storeSourceJson(env,result)));
  statements.push(env.MICROSITE_DATA.prepare('INSERT INTO microsite_audit VALUES(?,?,?,?,?)').bind(crypto.randomUUID(), actor.id, 'save_draft', id, now));
  if (current) statements.push(env.MICROSITE_DATA.prepare('DELETE FROM microsite_guards WHERE id=?').bind(revision));
  try { await env.MICROSITE_DATA.batch(statements); }
  catch(error) { const previous = await replay(env, actor, input.requestId, digest); if (previous) return previous; throw storageFailure(error,'Draft conflict or storage failure. Read current state and retry identical input with the same requestId.'); }
  return result;
}
export async function previewTicket(env: DraftEnvironment, actor: ApiActor, draftId: string) {
  const draft = await readDraft(env, actor, draftId);
  const token = crypto.randomUUID() + crypto.randomUUID(), channel = crypto.randomUUID();
  const expiresAt = Math.floor(Date.now() / 1000) + 900;
  await env.MICROSITE_DATA.prepare('INSERT INTO microsite_draft_tickets VALUES(?,?,?,?,?,?)').bind(await hash(token), draft.id, draft.revision, channel, env.PREVIEW_SESSION_ID ?? '', expiresAt).run();
  const url = new URL('/draft-preview', env.CONTENT_ORIGIN ?? env.MICROSITE_ORIGIN); url.searchParams.set('ticket', token); url.searchParams.set('path', 'index.html');
  return { url: url.href, channel, expiresAt };
}
export async function requestChange(env: Storage, actor: ApiActor, raw: unknown) {
  permitDraft(actor, true); const parsed = changeSchema.safeParse(raw);
  if (!parsed.success) throw new MicrositeError('Choose an element and describe the requested change.');
  const input = parsed.data, digest = await hash(JSON.stringify({ action: 'draft_change', input }));
  const previous = await replay(env, actor, input.requestId, digest); if (previous) return previous;
  const draft = await readDraft(env, actor, input.draftId);
  if (draft.revision !== input.expectedRevision) throw new MicrositeError('This preview is out of date. Refresh it before requesting a change.');
  const file = draft.files.find(f => f.path === input.path && f.encoding === 'utf8' && f.path.endsWith('.html'));
  const element = file && elementsForFile(file.content).find(e => e.id === input.elementId);
  if (!element) throw new MicrositeError('Element is not in this saved draft. Refresh the preview and select again.');
  const result = { changeRequestId: input.requestId, draftId: draft.id, expectedRevision: draft.revision, path: file!.path, element, change: input.change, publishApproved: false };
  try { await env.MICROSITE_DATA.batch([
    env.MICROSITE_DATA.prepare('INSERT INTO microsite_guards VALUES(?,(SELECT COUNT(*) FROM microsite_drafts WHERE id=? AND revision=? AND NOT EXISTS (SELECT 1 FROM microsite_draft_trash t WHERE t.draft_id=microsite_drafts.id)))').bind(input.requestId, draft.id, draft.revision),
    env.MICROSITE_DATA.prepare('INSERT INTO microsite_requests VALUES(?,?,?,?)').bind(actor.id, input.requestId, digest, await storeSourceJson(env,result)),
    env.MICROSITE_DATA.prepare('INSERT INTO microsite_audit VALUES(?,?,?,?,?)').bind(crypto.randomUUID(), actor.id, 'draft_change', draft.id, new Date().toISOString()),
    env.MICROSITE_DATA.prepare('DELETE FROM microsite_guards WHERE id=?').bind(input.requestId),
  ]); } catch(error) { const retry = await replay(env, actor, input.requestId, digest); if (retry) return retry; throw storageFailure(error,'Draft changed while submitting. Refresh before trying again.'); }
  return result;
}

export async function listDrafts(env: Storage, actor: ApiActor, offset = 0, limit = 20, trashed = false) {
  permitDraft(actor);
  const admin = actor.type==='user' && actor.scopes.has('pages:admin') ? 1 : 0;
  if(trashed&&!admin)throw new MicrositeError('Permission denied.',403);
  const filter=trashed?'t.draft_id IS NOT NULL':'t.draft_id IS NULL';
  const rows = await env.MICROSITE_DATA.prepare(`SELECT d.id,d.title,d.slug,d.revision,d.created_at,d.updated_at,d.page_id,t.trashed_at AS deleted_at FROM microsite_drafts d LEFT JOIN microsite_draft_trash t ON t.draft_id=d.id WHERE ${filter} ORDER BY d.updated_at DESC,d.id LIMIT ? OFFSET ?`).bind(limit,offset).all();
  const count = await env.MICROSITE_DATA.prepare(`SELECT COUNT(*) AS total FROM microsite_drafts d LEFT JOIN microsite_draft_trash t ON t.draft_id=d.id WHERE ${filter}`).first<{total:number}>();
  return {drafts: rows.results,total:count!.total,nextOffset:offset+rows.results.length<count!.total?offset+rows.results.length:null};
}
export const publishDraftSchema = z.object({draftId:z.string().uuid(),expectedRevision:z.string().uuid(),pageExpectedRevision:z.string().uuid().optional(),requestId:z.string().uuid(),approved:z.literal(true),imageReview:z.string().regex(/^[a-f0-9]{64}$/).optional()}).strict();
export async function publishDraft(env: Storage, actor: ApiActor, raw: unknown) {
  permitDraft(actor,true); permitDraft(actor);
  const parsed = publishDraftSchema.safeParse(raw); if(!parsed.success) throw new MicrositeError('Read the current draft/page revisions and explicitly approve publication.');
  const input=parsed.data,digest=await hash(JSON.stringify({action:'publish_draft',input}));
  const previous=await prior(env,actor,input.requestId,digest);if(previous)return previous;
  const draft=await readDraft(env,actor,input.draftId);
  if(draft.revision!==input.expectedRevision)throw new MicrositeError('Draft conflict: refresh before publishing.');
  if(draft.page_id&&!input.pageExpectedRevision)throw new MicrositeError('Read the current published page revision before updating it.');
  return mutate(env,actor,draft.page_id?'update':'publish',{title:draft.title,files:draft.files,imageReview:input.imageReview,approved:true,requestId:input.requestId,...(draft.page_id?{id:draft.page_id,expectedRevision:input.pageExpectedRevision}:{slug:draft.slug})},{id:draft.id,revision:draft.revision,pageId:draft.page_id,digest});
}

// One atomic receipt for a whole preview revision; no source is changed here.
export async function requestChanges(env:Storage,actor:ApiActor,raw:unknown){
  permitDraft(actor,true);
  const parsed=changesSchema.safeParse(raw);if(!parsed.success)throw new MicrositeError('Queue 1–10 element changes, at most 8,000 characters in total.');
  const input=parsed.data,digest=await hash(JSON.stringify({action:'draft_changes',input}));
  const previous=await replay(env,actor,input.requestId,digest);if(previous){const {privateFiles:_,...receipt}=previous;return receipt;}
  const draft=await readDraft(env,actor,input.draftId);
  if(draft.revision!==input.expectedRevision)throw new MicrositeError('This preview is out of date. Refresh it before sending the change list.',409);
  const indexed=new Map<string,ReturnType<typeof elementsForFile>>();
  if(input.changes.reduce((n,item)=>n+(item.drop?.files.reduce((sum,file)=>sum+file.content.length,0)??0),0)>11184816)throw new MicrositeError('Attachments exceed the 8 MiB change-list limit.');
  const privateFiles:StoredDrop[]=[];
  const changes=[];
  for(const [index,item] of input.changes.entries()){
    const file=draft.files.find(file=>file.path===item.path&&file.encoding==='utf8'&&file.path.endsWith('.html'));
    if(!file)throw new MicrositeError('An element is not in this saved draft. Refresh the preview and select again.');
    let elements=indexed.get(file.path);if(!elements){elements=elementsForFile(file.content);indexed.set(file.path,elements);}
    const element=elements.find(element=>element.id===item.elementId);
    if(!element)throw new MicrositeError('An element is not in this saved draft. Refresh the preview and select again.');
    const files=item.drop?await prepareDrop(item.drop,index):[];
    privateFiles.push(...files);
    changes.push({path:item.path,element,change:item.change,...(item.drop?{choice:item.drop.choice,attachments:files.map(({content:_,choice:__,...meta})=>meta)}:{})});
  }
  const result={changeRequestId:input.requestId,draftId:draft.id,expectedRevision:draft.revision,changes,publishApproved:false};
  try{await env.MICROSITE_DATA.batch([
    env.MICROSITE_DATA.prepare('INSERT INTO microsite_guards VALUES(?,(SELECT COUNT(*) FROM microsite_drafts d WHERE id=? AND revision=? AND NOT EXISTS (SELECT 1 FROM microsite_draft_trash t WHERE t.draft_id=d.id)))').bind(input.requestId,draft.id,draft.revision),
    env.MICROSITE_DATA.prepare('INSERT INTO microsite_requests VALUES(?,?,?,?)').bind(actor.id,input.requestId,digest,await storeSourceJson(env,privateFiles.length?{...result,privateFiles}:result)),
    env.MICROSITE_DATA.prepare('INSERT INTO microsite_audit VALUES(?,?,?,?,?)').bind(crypto.randomUUID(),actor.id,'draft_changes',draft.id,new Date().toISOString()),
    env.MICROSITE_DATA.prepare('DELETE FROM microsite_guards WHERE id=?').bind(input.requestId),
  ]);}catch(error){const retry=await replay(env,actor,input.requestId,digest);if(retry){const {privateFiles:_,...receipt}=retry;return receipt;}throw storageFailure(error,'Draft changed while submitting. Refresh before trying again.');}
  return result;
}
export const draftLifecycleSchema=z.object({draftId:z.string().uuid(),expectedRevision:z.string().uuid(),requestId:z.string().uuid(),approved:z.literal(true)}).strict();
export async function manageDraft(env:Storage,actor:ApiActor,action:'trash'|'restore',raw:unknown){
  if(actor.type!=='user'||!actor.scopes.has('pages:admin'))throw new MicrositeError('Permission denied.',403);
  permitDraft(actor,true);permitDraft(actor);
  const parsed=draftLifecycleSchema.safeParse(raw);if(!parsed.success)throw new MicrositeError('Read the latest draft revision and explicitly approve this action.');
  const input=parsed.data,digest=await hash(JSON.stringify({action:action+'_draft',input}));
  const previous=await replay(env,actor,input.requestId,digest);if(previous)return previous;
  const current=await env.MICROSITE_DATA.prepare('SELECT d.*,t.trashed_at FROM microsite_drafts d LEFT JOIN microsite_draft_trash t ON t.draft_id=d.id WHERE d.id=?').bind(input.draftId).first<Draft&{trashed_at:string|null}>();
  if(!current)throw new MicrositeError('Draft not found.',404);
  if(current.revision!==input.expectedRevision)throw new MicrositeError('Draft conflict: refresh before changing its status.',409);
  if(Boolean(current.trashed_at)===(action==='trash'))throw new MicrositeError(action==='trash'?'Draft is already in Trash.':'Draft is not in Trash.',409);
  const now=new Date().toISOString(),condition=action==='trash'?'NOT EXISTS':'EXISTS';
  const statements=[env.MICROSITE_DATA.prepare(`INSERT INTO microsite_guards VALUES(?,(SELECT COUNT(*) FROM microsite_drafts d WHERE id=? AND revision=? AND ${condition} (SELECT 1 FROM microsite_draft_trash t WHERE t.draft_id=d.id)))`).bind(input.requestId,current.id,current.revision)];
  if(action==='trash')statements.push(env.MICROSITE_DATA.prepare('INSERT INTO microsite_draft_trash VALUES(?,?,?)').bind(current.id,now,actor.id));
  else statements.push(env.MICROSITE_DATA.prepare('DELETE FROM microsite_draft_trash WHERE draft_id=?').bind(current.id));
  statements.push(env.MICROSITE_DATA.prepare('DELETE FROM microsite_draft_tickets WHERE draft_id=?').bind(current.id));
  statements.push(env.MICROSITE_DATA.prepare('UPDATE microsite_drafts SET updated_at=? WHERE id=?').bind(now,current.id));
  const result={draftId:current.id,revision:current.revision,status:action==='trash'?'trashed':'draft',updatedAt:now};
  statements.push(env.MICROSITE_DATA.prepare('INSERT INTO microsite_requests VALUES(?,?,?,?)').bind(actor.id,input.requestId,digest,JSON.stringify(result)));
  statements.push(env.MICROSITE_DATA.prepare('INSERT INTO microsite_audit VALUES(?,?,?,?,?)').bind(crypto.randomUUID(),actor.id,action+'_draft',current.id,now));
  statements.push(env.MICROSITE_DATA.prepare('DELETE FROM microsite_guards WHERE id=?').bind(input.requestId));
  try{await env.MICROSITE_DATA.batch(statements);}catch(error){const retry=await replay(env,actor,input.requestId,digest);if(retry)return retry;throw storageFailure(error,'Draft conflict or storage failure. Refresh and retry with the same requestId.');}
  return result;
}
