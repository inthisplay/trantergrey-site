// Experimental commands: no production adapter imports this module.
import type { AdminEnvironment } from '../../functions/_lib/admin';
import type { ApiActor } from '../../functions/_lib/internal-api';
import { z } from 'zod';

export type Storage = { POC_DB: AdminEnvironment['TG_DATA']; POC_FILES: NonNullable<AdminEnvironment['PRODUCTION_ARCHIVE']>; POC_ORIGIN: string };
export const fileSchema = z.object({ path: z.string().max(160), content: z.string().max(22000), encoding: z.enum(['utf8', 'base64']).default('utf8') }).strict();
export const publishSchema = z.object({ title: z.string().trim().min(1).max(160), slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80), files: z.array(fileSchema).min(1).max(16), requestId: z.string().uuid(), approved: z.literal(true) }).strict();
export const updateSchema = publishSchema.omit({ slug: true }).extend({ id: z.string().uuid(), expectedRevision: z.string().uuid() });
export const manageSchema = z.object({ id: z.string().uuid(), expectedRevision: z.string().uuid(), requestId: z.string().uuid(), approved: z.literal(true) }).strict();
type Page = { id: string; slug: string; title: string; creator: string; created_at: string; updated_at: string; revision: string; version: string; published: number };
type File = z.infer<typeof fileSchema>;
type Manifest = { path: string; type: string; encoding: File['encoding'] }[];
const types: Record<string, string> = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', woff2: 'font/woff2' };
export class ProofError extends Error {}
function fail(message: string): never { throw new ProofError(message); }
function permit(actor: ApiActor, scope: string) { if (!actor.scopes.has(scope)) fail('Permission denied.'); }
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
    if (body.byteLength > 16384 || bytes > 20480) fail('Proof limit: 16 KiB per file, 20 KiB total.');
    return { file, body, type };
  });
  if (!seen.has('index.html')) fail('index.html is required.');
  return entries;
}
export async function page(env: Storage, id: string) {
  return await env.POC_DB.prepare('SELECT * FROM poc_pages WHERE id=?').bind(id).first<Page>() ?? fail('Page not found.');
}
function result(p: Page, origin: string) {
  return { ...p, status: p.published ? 'published' : 'unpublished', url: `${origin}/p/${p.slug}/`, warnings: ['Isolated test site; not published on TranterGrey.com. Public URL, no password protection.'] };
}
async function prior(env: Storage, actor: ApiActor, requestId: string, digest: string) {
  const row = await env.POC_DB.prepare('SELECT digest,result FROM poc_requests WHERE actor=? AND request_id=?').bind(actor.id, requestId).first<{ digest: string; result: string }>();
  if (!row) return null;
  if (row.digest !== digest) fail('Retry ID already used with different input.');
  return JSON.parse(row.result) as ReturnType<typeof result>;
}
export async function mutate(env: Storage, actor: ApiActor, action: 'publish' | 'update' | 'unpublish' | 'restore', raw: unknown) {
  permit(actor, 'pages:publish');
  const schema = action === 'publish' ? publishSchema : action === 'update' ? updateSchema : action === 'restore' ? manageSchema.extend({ version: z.string().uuid() }) : manageSchema;
  const parsed = schema.safeParse(raw); if (!parsed.success) fail('Invalid input; explicit approval and a UUID requestId are required.');
  const input = parsed.data;
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify({ action, input }))))).map(x => x.toString(16).padStart(2, '0')).join('');
  const previous = await prior(env, actor, input.requestId, digest); if (previous) return previous;
  const current = 'id' in input ? await page(env, input.id) : null;
  if (current && 'expectedRevision' in input && current.revision !== input.expectedRevision) fail('Conflict: read the page again.');
  const id = current?.id ?? crypto.randomUUID(); const now = new Date().toISOString();
  let version = current?.version ?? crypto.randomUUID();
  const statements = [];
  if ('files' in input) {
    const entries = validateFiles(input.files); version = crypto.randomUUID();
    // All files must be durable before a single SQL transaction advances the live pointer.
    for (const { file, body, type } of entries) await env.POC_FILES.put(`${id}/${version}/${file.path}`, body, { httpMetadata: { contentType: type } });
    const manifest: Manifest = entries.map(({ file, type }) => ({ path: file.path, type, encoding: file.encoding }));
    statements.push(env.POC_DB.prepare('INSERT INTO poc_versions VALUES(?,?,?,?)').bind(version, id, JSON.stringify(manifest), now));
  } else if ('version' in input && typeof input.version === 'string') {
    const exists = await env.POC_DB.prepare('SELECT id FROM poc_versions WHERE id=? AND page_id=?').bind(input.version, id).first();
    if (!exists) fail('Version not found for this page.');
    version = input.version;
  }
  const next: Page = { id, slug: current?.slug ?? ('slug' in input ? input.slug : ''), title: 'title' in input ? input.title : current!.title,
    creator: current?.creator ?? actor.id, created_at: current?.created_at ?? now, updated_at: now,
    revision: crypto.randomUUID(), version, published: action === 'unpublish' ? 0 : 1 };
  if (current) {
    // CHECK failure rolls the entire D1 batch back, including version, retry ledger and audit.
    statements.unshift(env.POC_DB.prepare('INSERT INTO poc_guards VALUES(?,(SELECT COUNT(*) FROM poc_pages WHERE id=? AND revision=?))').bind(next.revision, id, current.revision));
    statements.push(env.POC_DB.prepare('UPDATE poc_pages SET title=?,updated_at=?,revision=?,version=?,published=? WHERE id=?').bind(next.title, now, next.revision, version, next.published, id));
    statements.push(env.POC_DB.prepare('DELETE FROM poc_guards WHERE id=?').bind(next.revision));
  } else statements.push(env.POC_DB.prepare('INSERT INTO poc_pages VALUES(?,?,?,?,?,?,?,?,?)').bind(id, next.slug, next.title, actor.id, now, now, next.revision, version, 1));
  const output = result(next, env.POC_ORIGIN);
  statements.push(env.POC_DB.prepare('INSERT INTO poc_requests VALUES(?,?,?,?)').bind(actor.id, input.requestId, digest, JSON.stringify(output)));
  statements.push(env.POC_DB.prepare('INSERT INTO poc_audit VALUES(?,?,?,?,?)').bind(crypto.randomUUID(), actor.id, action, id, now));
  try { await env.POC_DB.batch(statements); }
  catch { const retry = await prior(env, actor, input.requestId, digest); if (retry) return retry; fail('Publish conflict or storage failure. Read current state; retry identical input with the same requestId.'); }
  return output;
}
export async function list(env: Storage, actor: ApiActor, offset: number, limit: number) {
  permit(actor, 'pages:read');
  const pages = await env.POC_DB.prepare('SELECT * FROM poc_pages ORDER BY created_at,id LIMIT ? OFFSET ?').bind(limit, offset).all<Page>();
  const count = await env.POC_DB.prepare('SELECT COUNT(*) AS total FROM poc_pages').first<{ total: number }>();
  return { pages: pages.results.map(p => result(p, env.POC_ORIGIN)), total: count!.total, nextOffset: offset + pages.results.length < count!.total ? offset + pages.results.length : null };
}
export async function get(env: Storage, actor: ApiActor, id: string, versionsOffset = 0) {
  permit(actor, 'pages:read'); const p = await page(env, id);
  const v = await env.POC_DB.prepare('SELECT manifest FROM poc_versions WHERE id=? AND page_id=?').bind(p.version, id).first<{ manifest: string }>();
  if (!v) fail('Version not found.');
  const files: File[] = [];
  for (const file of JSON.parse(v.manifest) as Manifest) {
    const object = await env.POC_FILES.get(`${id}/${p.version}/${file.path}`); if (!object) fail('Incomplete stored version.');
    const bytes = new Uint8Array(await new Response(object.body).arrayBuffer());
    files.push({ path: file.path, encoding: file.encoding, content: file.encoding === 'utf8' ? new TextDecoder().decode(bytes) : btoa(String.fromCharCode(...bytes)) });
  }
  const versions = await env.POC_DB.prepare('SELECT id,created_at FROM poc_versions WHERE page_id=? ORDER BY created_at DESC,id DESC LIMIT 20 OFFSET ?').bind(id, versionsOffset).all();
  const count = await env.POC_DB.prepare('SELECT COUNT(*) AS total FROM poc_versions WHERE page_id=?').bind(id).first<{ total: number }>();
  return { ...result(p, env.POC_ORIGIN), files, versions: versions.results, versionsTotal: count!.total, nextVersionsOffset: versionsOffset + versions.results.length < count!.total ? versionsOffset + versions.results.length : null };
}
