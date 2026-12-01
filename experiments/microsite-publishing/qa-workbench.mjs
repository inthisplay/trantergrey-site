// Local-only MCP host simulator for browser QA. Never deployed or used by ChatGPT.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { startProof, sampleFiles } from './harness.mjs';
const f = await startProof(); const key = randomUUID(); let draft, draftResult;
const call = async (name, args = {}) => { const r = await f.client.callTool({ name, arguments: args }); if (r.isError) throw Error('QA tool failed: ' + name); return r; };
const widget = (await f.client.readResource({ uri: 'ui://trantergrey/microsite-workbench-v1.html' })).contents[0].text;
const designs = await call('get_design_options');
const safe = x => JSON.stringify(x).replace(/</g, '\\u003c');
const server = createServer(async (req, res) => {
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    if (req.headers.host !== new URL(origin).host) { res.writeHead(403); res.end(); return; }
    const url = new URL(req.url, origin);
    if (!url.pathname.startsWith('/' + key + '/')) { res.writeHead(404); res.end(); return; }
    if (url.pathname.endsWith('/rpc') && req.method === 'POST') {
      if (req.headers.origin !== origin) { res.writeHead(403); res.end(); return; }
      let text = ''; for await (const chunk of req) { text += chunk; if (text.length > 32768) throw Error('too large'); }
      const input = JSON.parse(text); let result;
      if (input.kind === 'tool') result = await call(input.name, input.args);
      else {
        const latest = await call('get_page_draft', { draftId: draft.id }); draft = latest.structuredContent.draft;
        const files = draft.files.map(file => ({ ...file, content: file.path === 'index.html' ? file.content.replace('An idea, made live.', 'Updated by the QA fixture.') : file.content }));
        draftResult = await call('save_page_draft', { draftId: draft.id, expectedRevision: draft.revision, title: draft.title, slug: draft.slug, files, requestId: randomUUID() });
        result = { promptAccepted: true, updatedDraft: draftResult };
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(result)); return;
    }
    const initial = url.pathname.endsWith('/designs') ? designs : draftResult;
    const html = `<!doctype html><html><meta charset="utf-8"><title>Microsite local QA</title><style>body{font:16px system-ui;margin:20px}iframe{width:100%;height:1200px;border:1px solid #bbb}</style><p>Local QA host simulator. Draft changes use a synthetic fixture response, not an AI model.</p><p id="received"></p><iframe id="app" title="Microsite workbench QA" sandbox="allow-scripts allow-same-origin"></iframe><script>const frame=document.querySelector('#app');frame.srcdoc=${safe(widget)};const initial=${safe(initial)};addEventListener('message',async e=>{if(e.source!==frame.contentWindow||e.data?.jsonrpc!=='2.0')return;const m=e.data;const reply=result=>frame.contentWindow.postMessage({jsonrpc:'2.0',id:m.id,result},location.origin);if(m.method==='ui/initialize'){reply({protocolVersion:'2026-01-26',hostCapabilities:{message:{text:{}}},hostInfo:{name:'Local QA',version:'1'}});setTimeout(()=>frame.contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:initial},location.origin),30)}else if(m.method==='tools/call'){const r=await fetch('./rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:'tool',name:m.params.name,args:m.params.arguments})});reply(await r.json())}else if(m.method==='ui/message'){document.querySelector('#received').textContent='Change request reached the host.';const r=await fetch('./rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:'message',prompt:m.params.content?.[0]?.text})});const data=await r.json();reply({});if(data.updatedDraft)frame.contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:data.updatedDraft},location.origin)}});</script></html>`;
    res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }); res.end(html);
  } catch { res.writeHead(500); res.end('QA fixture unavailable.'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`; f.env.POC_ORIGIN = origin;
draftResult = await call('save_page_draft', { title: 'Editable QA fixture', slug: 'qa-fixture', files: sampleFiles, requestId: randomUUID() }); draft = draftResult.structuredContent.draft;
console.log('DRAFT_QA=' + origin + '/' + key + '/draft'); console.log('DESIGNS_QA=' + origin + '/' + key + '/designs');
const stop = async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); await f.close(); process.exit(0); };
process.once('SIGINT', stop); process.once('SIGTERM', stop);
