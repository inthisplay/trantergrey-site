import { PITCH_MEDIA_ALLOW, PITCH_CONTENT_SANDBOX } from '../../../lib/pitch-sandbox';
import type { AdminEnvironment } from '../admin';
import { apiActor } from '../internal-api';
import { MicrositeError, validPath } from './commands';
import { micrositeEnvironment } from './environment';
import { readDraft, previewTicket } from './drafts';

const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive, nosnippet, noimageindex',
  'X-Content-Type-Options': 'nosniff',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};
const escape = (value: string) => value.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]!);

// The wrapper stays on the authenticated website. Generated proposal HTML only
// executes in the existing sandbox on the separate content origin.
export async function fullDraftPreview(request: Request, environment: AdminEnvironment) {
  if (!['GET', 'HEAD'].includes(request.method)) return new Response('Use GET or HEAD.', {status:405,headers:{...headers,Allow:'GET, HEAD'}});
  const url = new URL(request.url);
  const actor = await apiActor(request, environment);
  if (!actor) {
    const login = new URL('/login', url.origin);
    login.searchParams.set('next', url.pathname + url.search);
    return new Response(null, {status:302,headers:{...headers,Location:login.pathname+login.search}});
  }
  if (actor.type !== 'user' || !actor.scopes.has('pages:read')) return new Response('Sign in with a team website account to preview drafts.', {status:403,headers});
  const draftId = url.searchParams.get('draftId') ?? '', path = url.searchParams.get('path') ?? 'index.html';
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(draftId) || !validPath(path) || !path.endsWith('.html')) return new Response('Draft preview not found.', {status:404,headers});
  try {
    const env = micrositeEnvironment(environment);
    const draft = await readDraft(env, actor, draftId);
    if (!draft.files.some(file => file.path === path && file.encoding === 'utf8')) return new Response('Draft preview not found.', {status:404,headers});
    const policy = `default-src 'none'; style-src 'unsafe-inline'; frame-src ${new URL(env.CONTENT_ORIGIN).origin}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`;
    if (request.method === 'HEAD') return new Response(null, {headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':policy}});
    const preview = await previewTicket(env, actor, draftId);
    const frame = new URL(preview.url); frame.searchParams.set('path', path);
    const reload = new URLSearchParams({draftId,...(path !== 'index.html' ? {path} : {})});
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(draft.title)} — Private preview</title><style>*{box-sizing:border-box}html,body{margin:0;height:100%;overflow:hidden;background:white;font:13px/1.4 system-ui,sans-serif}header{height:44px;display:flex;align-items:center;gap:18px;padding:0 16px;background:#171515;color:#f5f2ed}a{color:inherit;text-underline-offset:3px;white-space:nowrap}a:focus-visible{outline:2px solid #ef9da5;outline-offset:4px}.title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.private{color:#d8b3b7}iframe{position:fixed;inset:44px 0 0;width:100%;height:calc(100vh - 44px);height:calc(100dvh - 44px);border:0;background:white}@media(max-width:560px){.title{display:none}header{justify-content:space-between;gap:8px;font-size:12px;padding-inline:10px}}</style></head><body><header aria-label="Private preview controls"><a href="/admin/pitch">← Pitch Pages</a><span class="title">${escape(draft.title)}</span><span class="private">Private draft</span><a href="/admin/pitch-preview?${escape(reload.toString())}" title="Reload the latest saved draft and renew the private preview">Reload latest</a></header><iframe title="Full Pitch Page draft preview" sandbox="${PITCH_CONTENT_SANDBOX}" allow="${PITCH_MEDIA_ALLOW}" allowfullscreen referrerpolicy="no-referrer" src="${escape(frame.href)}"></iframe></body></html>`;
    return new Response(html, {headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':policy}});
  } catch (error) {
    if (!(error instanceof MicrositeError) || error.status >= 500) throw error;
    return new Response('Draft preview not found or no longer available.', {status:404,headers});
  }
}
