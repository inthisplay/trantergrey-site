import { z } from 'zod';
import type { ApiActor } from '../internal-api';
import { fileSchema, publishSchema, validateFiles, MicrositeError, storageFailure, mutate, prior, type Storage } from './commands';
import { elementsForFile } from './preview-document';

export type DraftEnvironment = Storage & { CONTENT_ORIGIN?: string; PREVIEW_SESSION_ID?: string };
export type DraftFile = z.infer<typeof fileSchema>;
export type Draft = { id: string; owner: string; title: string; slug: string; revision: string; created_at: string; updated_at: string; page_id: string | null };
export const draftSchema = publishSchema.omit({ approved: true }).extend({ pageId: z.string().uuid().optional(), draftId: z.string().uuid().optional(), expectedRevision: z.string().uuid().optional() }).strict();
export const changeSchema = z.object({ draftId: z.string().uuid(), expectedRevision: z.string().uuid(), path: z.string().min(1).max(160), elementId: z.string().regex(/^e[0-9]{1,5}$/), change: z.string().trim().min(1).max(2000), requestId: z.string().uuid() }).strict();
export function permitDraft(actor: ApiActor, write = false) { if (!actor.scopes.has(write ? 'pages:publish' : 'pages:read')) throw new MicrositeError('Permission denied.'); }
export async function hash(value: string) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))).map(b => b.toString(16).padStart(2, '0')).join(''); }
export async function readDraft(env: Storage, actor: ApiActor, id: string) {
  permitDraft(actor);
  const row = await env.MICROSITE_DATA.prepare('SELECT * FROM microsite_drafts WHERE id=? AND (owner=? OR ?=1)').bind(id, actor.id, actor.scopes.has('pages:admin') ? 1 : 0).first<Draft>();
  if (!row) throw new MicrositeError('Draft not found or not accessible.');
  const version = await env.MICROSITE_DATA.prepare('SELECT files_json FROM microsite_draft_versions WHERE id=? AND draft_id=?').bind(row.revision, id).first<{ files_json: string }>();
  if (!version) throw new MicrositeError('Draft source unavailable.');
  const { owner: _owner, ...draft } = row;
  return { ...draft, status: 'draft' as const, files: JSON.parse(version.files_json) as DraftFile[], published: false as const };
}
async function replay(env: Storage, actor: ApiActor, requestId: string, digest: string) {
  const row = await env.MICROSITE_DATA.prepare('SELECT digest,result FROM microsite_requests WHERE actor=? AND request_id=?').bind(actor.id, requestId).first<{ digest: string; result: string }>();
  if (!row) return null;
  if (row.digest !== digest) throw new MicrositeError('Retry ID already used with different input.');
  return JSON.parse(row.result) as Record<string, unknown>;
}
export async function saveDraft(env: Storage, actor: ApiActor, raw: unknown) {
  permitDraft(actor, true); permitDraft(actor);
  const parsed = draftSchema.safeParse(raw); if (!parsed.success) throw new MicrositeError('Invalid draft input. Use a name, slug, complete file set, UUID requestId and current revision for edits.');
  const input = parsed.data; validateFiles(input.files);
  if (Boolean(input.draftId) !== Boolean(input.expectedRevision)) throw new MicrositeError('Draft edits require both draftId and expectedRevision.');
  const digest = await hash(JSON.stringify({ action: 'save_draft', input }));
  const previous = await replay(env, actor, input.requestId, digest); if (previous) return previous;
  const current = input.draftId ? await readDraft(env, actor, input.draftId) : null;
  if (current && current.revision !== input.expectedRevision) throw new MicrositeError('Draft conflict: read the latest draft before editing.');
  const pageId = current?.page_id ?? input.pageId ?? null;
  if (current && input.pageId && input.pageId !== current.page_id) throw new MicrositeError('A draft cannot be reassigned to another page.');
  if (pageId) {
    const linked = await env.MICROSITE_DATA.prepare('SELECT slug FROM microsite_pages WHERE id=?').bind(pageId).first<{slug: string}>();
    if (!linked || linked.slug !== input.slug) throw new MicrositeError('Use the existing page URL when creating an update draft.');
  }
  const id = current?.id ?? crypto.randomUUID(), revision = crypto.randomUUID(), now = new Date().toISOString();
  const statements = [];
  if (current) {
    statements.push(env.MICROSITE_DATA.prepare('INSERT INTO microsite_guards VALUES(?,(SELECT COUNT(*) FROM microsite_drafts WHERE id=? AND (owner=? OR ?=1) AND revision=?))').bind(revision, id, actor.id, actor.scopes.has('pages:admin') ? 1 : 0, current.revision));
    statements.push(env.MICROSITE_DATA.prepare('UPDATE microsite_drafts SET title=?,slug=?,revision=?,updated_at=? WHERE id=?').bind(input.title, input.slug, revision, now, id));
  } else statements.push(env.MICROSITE_DATA.prepare('INSERT INTO microsite_drafts VALUES(?,?,?,?,?,?,?,?)').bind(id, actor.id, input.title, input.slug, revision, now, now, pageId));
  statements.push(env.MICROSITE_DATA.prepare('INSERT INTO microsite_draft_versions VALUES(?,?,?,?)').bind(revision, id, JSON.stringify(input.files), now));
  const result = { id, page_id: pageId, title: input.title, slug: input.slug, revision, created_at: current?.created_at ?? now, updated_at: now, files: input.files, status: 'draft', published: false };
  statements.push(env.MICROSITE_DATA.prepare('INSERT INTO microsite_requests VALUES(?,?,?,?)').bind(actor.id, input.requestId, digest, JSON.stringify(result)));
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
    env.MICROSITE_DATA.prepare('INSERT INTO microsite_guards VALUES(?,(SELECT COUNT(*) FROM microsite_drafts WHERE id=? AND (owner=? OR ?=1) AND revision=?))').bind(input.requestId, draft.id, actor.id, actor.scopes.has('pages:admin') ? 1 : 0, draft.revision),
    env.MICROSITE_DATA.prepare('INSERT INTO microsite_requests VALUES(?,?,?,?)').bind(actor.id, input.requestId, digest, JSON.stringify(result)),
    env.MICROSITE_DATA.prepare('INSERT INTO microsite_audit VALUES(?,?,?,?,?)').bind(crypto.randomUUID(), actor.id, 'draft_change', draft.id, new Date().toISOString()),
    env.MICROSITE_DATA.prepare('DELETE FROM microsite_guards WHERE id=?').bind(input.requestId),
  ]); } catch(error) { const retry = await replay(env, actor, input.requestId, digest); if (retry) return retry; throw storageFailure(error,'Draft changed while submitting. Refresh before trying again.'); }
  return result;
}

export async function listDrafts(env: Storage, actor: ApiActor, offset = 0, limit = 20) {
  permitDraft(actor);
  const admin = actor.scopes.has('pages:admin') ? 1 : 0;
  const rows = await env.MICROSITE_DATA.prepare('SELECT id,title,slug,revision,created_at,updated_at,page_id FROM microsite_drafts WHERE owner=? OR ?=1 ORDER BY updated_at DESC,id LIMIT ? OFFSET ?').bind(actor.id,admin,limit,offset).all();
  const count = await env.MICROSITE_DATA.prepare('SELECT COUNT(*) AS total FROM microsite_drafts WHERE owner=? OR ?=1').bind(actor.id,admin).first<{total:number}>();
  return {drafts: rows.results,total:count!.total,nextOffset:offset+rows.results.length<count!.total?offset+rows.results.length:null};
}
export const publishDraftSchema = z.object({draftId:z.string().uuid(),expectedRevision:z.string().uuid(),pageExpectedRevision:z.string().uuid().optional(),requestId:z.string().uuid(),approved:z.literal(true)}).strict();
export async function publishDraft(env: Storage, actor: ApiActor, raw: unknown) {
  permitDraft(actor,true); permitDraft(actor);
  const parsed = publishDraftSchema.safeParse(raw); if(!parsed.success) throw new MicrositeError('Read the current draft/page revisions and explicitly approve publication.');
  const input=parsed.data,digest=await hash(JSON.stringify({action:'publish_draft',input}));
  const previous=await prior(env,actor,input.requestId,digest);if(previous)return previous;
  const draft=await readDraft(env,actor,input.draftId);
  if(draft.revision!==input.expectedRevision)throw new MicrositeError('Draft conflict: refresh before publishing.');
  if(draft.page_id&&!input.pageExpectedRevision)throw new MicrositeError('Read the current published page revision before updating it.');
  return mutate(env,actor,draft.page_id?'update':'publish',{title:draft.title,files:draft.files,approved:true,requestId:input.requestId,...(draft.page_id?{id:draft.page_id,expectedRevision:input.pageExpectedRevision}:{slug:draft.slug})},{id:draft.id,revision:draft.revision,pageId:draft.page_id,digest});
}
