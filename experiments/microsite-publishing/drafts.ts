import { z } from 'zod';
import type { ApiActor } from '../../functions/_lib/internal-api';
import { fileSchema, publishSchema, validateFiles, ProofError, type Storage } from './commands';
import { elementsForFile } from './preview-document';

export type DraftEnvironment = Storage & { CONTENT_ORIGIN?: string; PREVIEW_SESSION_ID?: string };
export type DraftFile = z.infer<typeof fileSchema>;
export type Draft = { id: string; owner: string; title: string; slug: string; revision: string; created_at: string; updated_at: string };
export const draftSchema = publishSchema.omit({ approved: true }).extend({ draftId: z.string().uuid().optional(), expectedRevision: z.string().uuid().optional() }).strict();
export const changeSchema = z.object({ draftId: z.string().uuid(), expectedRevision: z.string().uuid(), path: z.string().min(1).max(160), elementId: z.string().regex(/^e[0-9]{1,5}$/), change: z.string().trim().min(1).max(2000), requestId: z.string().uuid() }).strict();
export function permitDraft(actor: ApiActor, write = false) { if (!actor.scopes.has(write ? 'pages:publish' : 'pages:read')) throw new ProofError('Permission denied.'); }
export async function hash(value: string) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))).map(b => b.toString(16).padStart(2, '0')).join(''); }
export async function readDraft(env: Storage, actor: ApiActor, id: string) {
  permitDraft(actor);
  const row = await env.POC_DB.prepare('SELECT * FROM poc_drafts WHERE id=? AND owner=?').bind(id, actor.id).first<Draft>();
  if (!row) throw new ProofError('Draft not found or not accessible.');
  const version = await env.POC_DB.prepare('SELECT files_json FROM poc_draft_versions WHERE id=? AND draft_id=?').bind(row.revision, id).first<{ files_json: string }>();
  if (!version) throw new ProofError('Draft source unavailable.');
  const { owner: _owner, ...draft } = row;
  return { ...draft, status: 'draft' as const, files: JSON.parse(version.files_json) as DraftFile[], published: false as const };
}
async function replay(env: Storage, actor: ApiActor, requestId: string, digest: string) {
  const row = await env.POC_DB.prepare('SELECT digest,result FROM poc_requests WHERE actor=? AND request_id=?').bind(actor.id, requestId).first<{ digest: string; result: string }>();
  if (!row) return null;
  if (row.digest !== digest) throw new ProofError('Retry ID already used with different input.');
  return JSON.parse(row.result) as Record<string, unknown>;
}
export async function saveDraft(env: Storage, actor: ApiActor, raw: unknown) {
  permitDraft(actor, true); permitDraft(actor);
  const parsed = draftSchema.safeParse(raw); if (!parsed.success) throw new ProofError('Invalid draft input. Use a name, slug, complete file set, UUID requestId and current revision for edits.');
  const input = parsed.data; validateFiles(input.files);
  if (Boolean(input.draftId) !== Boolean(input.expectedRevision)) throw new ProofError('Draft edits require both draftId and expectedRevision.');
  const digest = await hash(JSON.stringify({ action: 'save_draft', input }));
  const previous = await replay(env, actor, input.requestId, digest); if (previous) return previous;
  const current = input.draftId ? await readDraft(env, actor, input.draftId) : null;
  if (current && current.revision !== input.expectedRevision) throw new ProofError('Draft conflict: read the latest draft before editing.');
  const id = current?.id ?? crypto.randomUUID(), revision = crypto.randomUUID(), now = new Date().toISOString();
  const statements = [];
  if (current) {
    statements.push(env.POC_DB.prepare('INSERT INTO poc_guards VALUES(?,(SELECT COUNT(*) FROM poc_drafts WHERE id=? AND owner=? AND revision=?))').bind(revision, id, actor.id, current.revision));
    statements.push(env.POC_DB.prepare('UPDATE poc_drafts SET title=?,slug=?,revision=?,updated_at=? WHERE id=? AND owner=?').bind(input.title, input.slug, revision, now, id, actor.id));
  } else statements.push(env.POC_DB.prepare('INSERT INTO poc_drafts VALUES(?,?,?,?,?,?,?)').bind(id, actor.id, input.title, input.slug, revision, now, now));
  statements.push(env.POC_DB.prepare('INSERT INTO poc_draft_versions VALUES(?,?,?,?)').bind(revision, id, JSON.stringify(input.files), now));
  const result = { id, title: input.title, slug: input.slug, revision, created_at: current?.created_at ?? now, updated_at: now, files: input.files, status: 'draft', published: false };
  statements.push(env.POC_DB.prepare('INSERT INTO poc_requests VALUES(?,?,?,?)').bind(actor.id, input.requestId, digest, JSON.stringify(result)));
  statements.push(env.POC_DB.prepare('INSERT INTO poc_audit VALUES(?,?,?,?,?)').bind(crypto.randomUUID(), actor.id, 'save_draft', id, now));
  if (current) statements.push(env.POC_DB.prepare('DELETE FROM poc_guards WHERE id=?').bind(revision));
  try { await env.POC_DB.batch(statements); }
  catch { const previous = await replay(env, actor, input.requestId, digest); if (previous) return previous; throw new ProofError('Draft conflict or storage failure. Read current state and retry identical input with the same requestId.'); }
  return result;
}
export async function previewTicket(env: DraftEnvironment, actor: ApiActor, draftId: string) {
  const draft = await readDraft(env, actor, draftId);
  const token = crypto.randomUUID() + crypto.randomUUID(), channel = crypto.randomUUID();
  const expiresAt = Math.floor(Date.now() / 1000) + 900;
  await env.POC_DB.prepare('INSERT INTO poc_draft_tickets VALUES(?,?,?,?,?,?)').bind(await hash(token), draft.id, draft.revision, channel, env.PREVIEW_SESSION_ID ?? '', expiresAt).run();
  const url = new URL('/draft-preview', env.CONTENT_ORIGIN ?? env.POC_ORIGIN); url.searchParams.set('ticket', token); url.searchParams.set('path', 'index.html');
  return { url: url.href, channel, expiresAt };
}
export async function requestChange(env: Storage, actor: ApiActor, raw: unknown) {
  permitDraft(actor, true); const parsed = changeSchema.safeParse(raw);
  if (!parsed.success) throw new ProofError('Choose an element and describe the requested change.');
  const input = parsed.data, digest = await hash(JSON.stringify({ action: 'draft_change', input }));
  const previous = await replay(env, actor, input.requestId, digest); if (previous) return previous;
  const draft = await readDraft(env, actor, input.draftId);
  if (draft.revision !== input.expectedRevision) throw new ProofError('This preview is out of date. Refresh it before requesting a change.');
  const file = draft.files.find(f => f.path === input.path && f.encoding === 'utf8' && f.path.endsWith('.html'));
  const element = file && elementsForFile(file.content).find(e => e.id === input.elementId);
  if (!element) throw new ProofError('Element is not in this saved draft. Refresh the preview and select again.');
  const result = { changeRequestId: input.requestId, draftId: draft.id, expectedRevision: draft.revision, path: file!.path, element, change: input.change, publishApproved: false };
  try { await env.POC_DB.batch([
    env.POC_DB.prepare('INSERT INTO poc_guards VALUES(?,(SELECT COUNT(*) FROM poc_drafts WHERE id=? AND owner=? AND revision=?))').bind(input.requestId, draft.id, actor.id, draft.revision),
    env.POC_DB.prepare('INSERT INTO poc_requests VALUES(?,?,?,?)').bind(actor.id, input.requestId, digest, JSON.stringify(result)),
    env.POC_DB.prepare('INSERT INTO poc_audit VALUES(?,?,?,?,?)').bind(crypto.randomUUID(), actor.id, 'draft_change', draft.id, new Date().toISOString()),
    env.POC_DB.prepare('DELETE FROM poc_guards WHERE id=?').bind(input.requestId),
  ]); } catch { const retry = await replay(env, actor, input.requestId, digest); if (retry) return retry; throw new ProofError('Draft changed while submitting. Refresh before trying again.'); }
  return result;
}
