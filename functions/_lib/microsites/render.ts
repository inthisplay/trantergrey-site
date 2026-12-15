import { preparePitchLinks } from './links';
import { PITCH_MEDIA_ALLOW, PITCH_CONTENT_SANDBOX, isolatedPitchOrigin } from '../../../lib/pitch-sandbox';
import { page, validPath, type Storage } from './commands';
import { micrositeFrameAncestors } from './frame-ancestors';

const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const common = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
export async function publicResponse(request: Request, env: Storage, wrapperOrigin: string, contentOrigin: string) {
  if (!isolatedPitchOrigin(wrapperOrigin, contentOrigin)) return new Response('Page temporarily unavailable.', { status: 503, headers: common });
  const url = new URL(request.url);
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405, headers: common });
  const wrapper = url.origin === wrapperOrigin;
  if (!wrapper && url.origin !== contentOrigin) return new Response(null, { status: 403, headers: common });
  const match = url.pathname.match(wrapper ? /^\/p\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/(.*))?$/ : /^\/s\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/(.*))?$/);
  const missing = () => new Response('Not found', { status: 404, headers: common });
  if (!match) return missing();
  const p = await env.MICROSITE_DATA.prepare('SELECT * FROM microsite_pages WHERE slug=? AND published=1').bind(match[1]).first<Awaited<ReturnType<typeof page>>>();
  if (!p) return missing();
  let path = match[2] || 'index.html'; if (path.endsWith('/')) path += 'index.html';
  if (!validPath(path)) return missing();
  if (wrapper) {
    const src = `${contentOrigin}/s/${p.slug}/${path}${escape(url.search)}`;
    const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(p.title)}</title><style>html,body,iframe{margin:0;width:100%;height:100%;border:0}iframe{display:block}</style></head><body><iframe title="${escape(p.title)}" sandbox="${PITCH_CONTENT_SANDBOX}" allow="${PITCH_MEDIA_ALLOW}" allowfullscreen referrerpolicy="no-referrer" src="${src}"></iframe></body></html>`;
    return new Response(request.method === 'HEAD' ? null : html, { headers: { ...common, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; frame-src ${contentOrigin}; frame-ancestors ${micrositeFrameAncestors(wrapperOrigin)}; base-uri 'none'; form-action 'none'` } });
  }
  // Never expose bucket/version keys, even for historical versions. Every asset checks publication.
  const v = await env.MICROSITE_DATA.prepare('SELECT manifest FROM microsite_versions WHERE id=? AND page_id=?').bind(p.version, p.id).first<{ manifest: string }>();
  const file = v && (JSON.parse(v.manifest) as { path: string; type: string }[]).find(f => f.path === path);
  if (!file) return missing();
  const object = await env.MICROSITE_FILES.get(`${p.id}/${p.version}/${path}`); if (!object) return missing();
  if(/\.(?:pdf|docx|txt)$/.test(path))return new Response(request.method==='HEAD'?null:object.body,{headers:{...common,'Content-Type':file.type,'Content-Disposition':(url.searchParams.get('download')==='1'||path.endsWith('.docx')?'attachment':'inline')+'; filename="'+path.split('/').pop()+'"','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"}});
  return new Response(request.method === 'HEAD' ? null : file.type.split(';')[0].trim() === 'text/html' ? preparePitchLinks(await new Response(object.body).text(), url.href) : object.body, { headers: { ...common, 'Content-Type': file.type,
    'Access-Control-Allow-Origin': '*', // Public proof assets only; no credentials are exposed.
    'Content-Security-Policy': `sandbox ${PITCH_CONTENT_SANDBOX}; default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://image.mux.com; font-src 'self'; media-src 'self'; frame-src https://player.mux.com https://www.youtube-nocookie.com; connect-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors ${micrositeFrameAncestors(wrapperOrigin)}`,
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' } });
}
