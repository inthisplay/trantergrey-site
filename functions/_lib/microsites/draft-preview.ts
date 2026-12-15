import { documentTypes } from './drop-files';
import { PITCH_CONTENT_SANDBOX } from '../../../lib/pitch-sandbox';
import {readSourceJson} from './source-storage';
import { micrositeFrameAncestors } from './frame-ancestors';
import type { Storage } from './commands';
import { hash, type DraftFile } from './drafts';
import { compileDraft } from './preview-document';

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'X-Content-Type-Options': 'nosniff' };
export async function draftPreviewResponse(request: Request, env: Storage) {
  const url = new URL(request.url);
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405, headers });
  const token = url.searchParams.get('ticket') ?? '';
  if (!/^[a-f0-9-]{72}$/.test(token)) return new Response('Preview not available.', { status: 404, headers });
  const row = await env.MICROSITE_DATA.prepare(`SELECT v.files_json,t.channel FROM microsite_draft_tickets t JOIN microsite_draft_versions v ON v.id=t.revision AND v.draft_id=t.draft_id JOIN microsite_drafts d ON d.id=t.draft_id WHERE t.hash=? AND t.expires_at>?`).bind(await hash(token), Math.floor(Date.now() / 1000)).first<{ files_json: string; channel: string }>();
  if (!row) return new Response('Preview expired. Refresh it in ChatGPT.', { status: 404, headers });
  try {
    const files=await readSourceJson<DraftFile[]>(env,row.files_json);
    const path=url.searchParams.get('path')??'index.html',ext=path.split('.').pop()??'';
    if(Object.hasOwn(documentTypes,ext)){
      const f=files.find(file=>file.path===path);if(!f)return new Response(null,{status:404,headers});
      const body=f.encoding==='base64'?Uint8Array.from(atob(f.content),c=>c.charCodeAt(0)):f.content;
      return new Response(request.method==='HEAD'?null:body,{headers:{...headers,'Content-Type':documentTypes[ext],'Content-Disposition':(url.searchParams.get('download')==='1'||ext==='docx'?'attachment':'inline')+'; filename="'+path.split('/').pop()+'"','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"}});
    }
    const html = compileDraft(files,path,row.channel,url.href);
    return new Response(request.method === 'HEAD' ? null : html, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `sandbox ${PITCH_CONTENT_SANDBOX}; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: https://image.mux.com; font-src data:; media-src data:; frame-src https://player.mux.com https://www.youtube-nocookie.com; connect-src 'none'; object-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors ${micrositeFrameAncestors(env.MICROSITE_ORIGIN)} https://chatgpt.com https://*.chatgpt.com https://*.oaiusercontent.com https://*.openai.com`,
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' } });
  } catch { return new Response('Draft preview cannot render this file. Use bundled local assets and refresh the draft.', { status: 422, headers }); }
}
