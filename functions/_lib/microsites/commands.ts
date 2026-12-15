// Shared microsite commands used by Pages, the internal API and MCP.
import { reviewImages, imagePublicationProblem } from './image-review';
import type { AdminEnvironment } from '../admin';
import type { ApiActor } from '../internal-api';
import { z } from 'zod';

export type Storage = { MICROSITE_DATA: AdminEnvironment['TG_DATA']; MICROSITE_FILES: NonNullable<AdminEnvironment['PRODUCTION_ARCHIVE']>; MICROSITE_ORIGIN: string; TG_DATA?: AdminEnvironment['TG_DATA']; CONTENT_ORIGIN?: string };
export const fileSchema = z.object({ path: z.string().max(160), content: z.string().max(1400000), encoding: z.enum(['utf8', 'base64']).default('utf8') }).strict();
export const publishSchema = z.object({ title: z.string().trim().min(1).max(160), slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80), files: z.array(fileSchema).min(1).max(64), requestId: z.string().uuid(), approved: z.literal(true), imageReview: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();
export const updateSchema = publishSchema.omit({ slug: true }).extend({ id: z.string().uuid(), expectedRevision: z.string().uuid() });
export const manageSchema = z.object({ id: z.string().uuid(), expectedRevision: z.string().uuid(), requestId: z.string().uuid(), approved: z.literal(true), imageReview: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();
export const detailsSchema = manageSchema.extend({title:publishSchema.shape.title.optional(),slug:publishSchema.shape.slug.optional()}).refine(input=>input.title!==undefined||input.slug!==undefined,'Supply a title or slug.');
type Page = { id: string; slug: string; title: string; creator: string; created_at: string; updated_at: string; revision: string; version: string; published: number };
type File = z.infer<typeof fileSchema>;
type Manifest = { path: string; type: string; encoding: File['encoding'] }[];
const types: Record<string, string> = { pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', woff2: 'font/woff2', txt: 'text/plain; charset=utf-8' };
export class MicrositeError extends Error { constructor(message:string,public status=400){super(message);} }
export function storageFailure(error:unknown,message:string){const constraint=error instanceof Error && /(?:UNIQUE|CHECK) constraint failed/i.test(error.message);return new MicrositeError(message,constraint?409:503);}
function fail(message: string, status=400): never { throw new MicrositeError(message,status); }
function permit(actor: ApiActor, scope: string) { if (!actor.scopes.has(scope)) fail('Permission denied.',403); }
export function validPath(path: string) {
  return path.length <= 160 && /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*(?:\/[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*)*$/.test(path);
}
function decode(file: File) {
  if (file.encoding === 'utf8') return new TextEncoder().encode(file.content);
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.content)) fail('Invalid base64.');
  return Uint8Array.from(atob(file.content), c => c.charCodeAt(0));
}
export function validateFiles(files: File[]) {
  const seen = new Set<string>(); let bytes = 0;
  const entries = files.map(file => {
    if (!validPath(file.path) || seen.has(file.path)) fail('Invalid or duplicate file path.');
    seen.add(file.path);
    const type = types[file.path.split('.').pop()!]; if (!type) fail('Unsupported static file type.');
    const body = decode(file); bytes += body.byteLength;
    if (body.byteLength > 1024*1024 || bytes > 8*1024*1024) fail('Microsite limit: 1 MiB per file, 8 MiB total.');
    return { file, body, type };
  });
  if (!seen.has('index.html')) fail('index.html is required.');
  return entries;
}
export async function page(env: Storage, id: string) {
  return await env.MICROSITE_DATA.prepare('SELECT * FROM microsite_pages WHERE id=?').bind(id).first<Page>() ?? fail('Page not found.',404);
}
function result(p: Page, origin: string) {
  return { ...p, status: p.published ? 'published' : 'unpublished', url: `${origin}/p/${p.slug}/`, warnings: ['Public, unlisted URL; no password protection.'] };
}
export async function prior(env: Storage, actor: ApiActor, requestId: string, digest: string) {
  const row = await env.MICROSITE_DATA.prepare('SELECT digest,result FROM microsite_requests WHERE actor=? AND request_id=?').bind(actor.id, requestId).first<{ digest: string; result: string }>();
  if (!row) return null;
  if (row.digest !== digest) fail('Retry ID already used with different input.',409);
  return JSON.parse(row.result) as ReturnType<typeof result>;
}
export async function mutate(env: Storage, actor: ApiActor, action: 'publish' | 'update' | 'unpublish' | 'restore' | 'details', raw: unknown, draft?: { id: string; revision: string; pageId: string | null; digest: string }) {
  permit(actor, 'pages:publish');
  const schema = action === 'publish' ? publishSchema : action === 'update' ? updateSchema : action === 'details' ? detailsSchema : action === 'restore' ? manageSchema.extend({ version: z.string().uuid() }) : manageSchema;
  const parsed = schema.safeParse(raw); if (!parsed.success) fail('Invalid input; explicit approval and a UUID requestId are required.');
  const input = parsed.data;
  const digest = draft?.digest ?? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify({ action, input }))))).map(x => x.toString(16).padStart(2, '0')).join('');
  const previous = await prior(env, actor, input.requestId, digest); if (previous) return previous;
  const current = 'id' in input ? await page(env, input.id) : null;
  if (current && 'expectedRevision' in input && current.revision !== input.expectedRevision) fail('Conflict: read the page again.',409);
  const id = current?.id ?? crypto.randomUUID(); const now = new Date().toISOString();
  let version = current?.version ?? crypto.randomUUID();
  const statements = [];
  if ('files' in input) {
    validateFiles(input.files);
    const problem = imagePublicationProblem(await reviewImages(input.files), input.imageReview);
    if (problem) fail(problem);
  } else if (action === 'restore' && current && 'version' in input) {
    const files = await versionFiles(env, current.id, input.version as string);
    const problem = imagePublicationProblem(await reviewImages(files), input.imageReview);
    if (problem) fail(problem);
  }
  if (draft) {
    statements.push(env.MICROSITE_DATA.prepare('INSERT INTO microsite_guards VALUES(?,(SELECT COUNT(*) FROM microsite_drafts WHERE id=? AND revision=? AND page_id IS ? AND NOT EXISTS (SELECT 1 FROM microsite_draft_trash t WHERE t.draft_id=microsite_drafts.id)))').bind(nextGuard(id, version), draft.id, draft.revision, draft.pageId));
    statements.push(env.MICROSITE_DATA.prepare('UPDATE microsite_drafts SET page_id=? WHERE id=?').bind(id, draft.id));
    statements.push(env.MICROSITE_DATA.prepare('DELETE FROM microsite_guards WHERE id=?').bind(nextGuard(id, version)));
  }
  if ('files' in input) {
    const entries = validateFiles(input.files); version = crypto.randomUUID();
    // All files must be durable before a single SQL transaction advances the live pointer.
    for (const { file, body, type } of entries) await env.MICROSITE_FILES.put(`${id}/${version}/${file.path}`, body, { httpMetadata: { contentType: type } });
    const manifest: Manifest = entries.map(({ file, type }) => ({ path: file.path, type, encoding: file.encoding }));
    statements.push(env.MICROSITE_DATA.prepare('INSERT INTO microsite_versions VALUES(?,?,?,?)').bind(version, id, JSON.stringify(manifest), now));
  } else if ('version' in input && typeof input.version === 'string') {
    const exists = await env.MICROSITE_DATA.prepare('SELECT id FROM microsite_versions WHERE id=? AND page_id=?').bind(input.version, id).first();
    if (!exists) fail('Version not found for this page.');
    version = input.version;
  }
  const next: Page = { id, slug: ('slug' in input ? input.slug : undefined) ?? current?.slug ?? '', title: ('title' in input ? input.title : undefined) ?? current!.title,
    creator: current?.creator ?? actor.id, created_at: current?.created_at ?? now, updated_at: now,
    revision: crypto.randomUUID(), version, published: action === 'details' ? current!.published : action === 'unpublish' ? 0 : 1 };
  if (current) {
    // CHECK failure rolls the entire D1 batch back, including version, retry ledger and audit.
    statements.unshift(env.MICROSITE_DATA.prepare('INSERT INTO microsite_guards VALUES(?,(SELECT COUNT(*) FROM microsite_pages WHERE id=? AND revision=?))').bind(next.revision, id, current.revision));
    statements.push(env.MICROSITE_DATA.prepare('UPDATE microsite_pages SET title=?,slug=?,updated_at=?,revision=?,version=?,published=? WHERE id=?').bind(next.title, next.slug, now, next.revision, version, next.published, id));
    statements.push(env.MICROSITE_DATA.prepare('DELETE FROM microsite_guards WHERE id=?').bind(next.revision));
  } else statements.push(env.MICROSITE_DATA.prepare('INSERT INTO microsite_pages VALUES(?,?,?,?,?,?,?,?,?)').bind(id, next.slug, next.title, actor.id, now, now, next.revision, version, 1));
  const output = result(next, env.MICROSITE_ORIGIN);
  statements.push(env.MICROSITE_DATA.prepare('INSERT INTO microsite_requests VALUES(?,?,?,?)').bind(actor.id, input.requestId, digest, JSON.stringify(output)));
  statements.push(env.MICROSITE_DATA.prepare('INSERT INTO microsite_audit VALUES(?,?,?,?,?)').bind(crypto.randomUUID(), actor.id, action, id, now));
  try { await env.MICROSITE_DATA.batch(statements); }
  catch(error) { const retry = await prior(env, actor, input.requestId, digest); if (retry) return retry; throw storageFailure(error,'Publish conflict or storage failure. Read current state; retry identical input with the same requestId.'); }
  return output;
}
export async function list(env: Storage, actor: ApiActor, offset: number, limit: number) {
  permit(actor, 'pages:read');
  const pages = await env.MICROSITE_DATA.prepare('SELECT * FROM microsite_pages ORDER BY created_at,id LIMIT ? OFFSET ?').bind(limit, offset).all<Page>();
  const count = await env.MICROSITE_DATA.prepare('SELECT COUNT(*) AS total FROM microsite_pages').first<{ total: number }>();
  return { pages: pages.results.map(p => result(p, env.MICROSITE_ORIGIN)), total: count!.total, nextOffset: offset + pages.results.length < count!.total ? offset + pages.results.length : null };
}
export async function get(env: Storage, actor: ApiActor, id: string, versionsOffset = 0, sourceVersion?: string) {
  permit(actor, 'pages:read'); const p = await page(env, id);
  const files = await versionFiles(env, id, sourceVersion ?? p.version);
  const versions = await env.MICROSITE_DATA.prepare('SELECT id,created_at FROM microsite_versions WHERE page_id=? ORDER BY created_at DESC,id DESC LIMIT 20 OFFSET ?').bind(id, versionsOffset).all();
  const count = await env.MICROSITE_DATA.prepare('SELECT COUNT(*) AS total FROM microsite_versions WHERE page_id=?').bind(id).first<{ total: number }>();
  return { ...result(p, env.MICROSITE_ORIGIN), files, reviewVersion: sourceVersion ?? p.version, imageReview: await reviewImages(files), versions: versions.results, versionsTotal: count!.total, nextVersionsOffset: versionsOffset + versions.results.length < count!.total ? versionsOffset + versions.results.length : null };
}

function encodeBytes(bytes:Uint8Array){let value='';for(let i=0;i<bytes.length;i+=8192)value+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(value);}

function nextGuard(id: string, version: string) { return `publish-draft:${id}:${version}`; }

async function versionFiles(env: Storage, id: string, version: string): Promise<File[]> {
  const v = await env.MICROSITE_DATA.prepare('SELECT manifest FROM microsite_versions WHERE id=? AND page_id=?').bind(version, id).first<{ manifest: string }>();
  if (!v) fail('Version not found.');
  const files: File[] = [];
  for (const file of JSON.parse(v.manifest) as Manifest) {
    const object = await env.MICROSITE_FILES.get(`${id}/${version}/${file.path}`); if (!object) fail('Incomplete stored version.');
    const bytes = new Uint8Array(await new Response(object.body).arrayBuffer());
    files.push({ path: file.path, encoding: file.encoding, content: file.encoding === 'utf8' ? new TextDecoder().decode(bytes) : encodeBytes(bytes) });
  }
  return files;
}
