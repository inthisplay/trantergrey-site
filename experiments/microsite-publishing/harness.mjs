import { createServer as httpServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { build } from 'esbuild';
import { getPlatformProxy } from 'wrangler';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';

// Binds only to loopback. No deployment entry point, OAuth impersonation, or remote resources.
export async function startProof({ persist = false, ports = [0, 0], scopes = ['pages:read', 'pages:publish'] } = {}) {
  const temp = await mkdtemp(join(tmpdir(), 'tg-microsite-proof-'));
  let platform, client; const servers = [];
  const close = async () => {
    await client?.close().catch(() => {});
    await Promise.all(servers.filter(s => s.listening).map(s => new Promise(res => { s.closeAllConnections(); s.close(res); })));
    await platform?.dispose(); await rm(temp, { recursive: true, force: true });
  };
  try {
  await build({ entryPoints: ['experiments/microsite-publishing/mcp.ts'], bundle: true, platform: 'node', format: 'esm', outfile: join(temp, 'proof.mjs') });
  const { createProofServer, publicResponse, draftPreviewResponse } = await import(pathToFileURL(join(temp, 'proof.mjs')));
  platform = await getPlatformProxy({ configPath: resolve('experiments/microsite-publishing/storage.jsonc'), envFiles: [], persist, remoteBindings: false });
  for (const sql of (await readFile('experiments/microsite-publishing/schema.sql', 'utf8')).split(';')) if (sql.trim()) await platform.env.POC_DB.prepare(sql).run();
  for (const sql of (await readFile('migrations/0054_integration_health.sql', 'utf8')).replace(/^--.*$/gm, '').split(';')) if (sql.trim()) await platform.env.POC_DB.prepare(sql).run();
  for (const sql of (await readFile('experiments/microsite-publishing/draft-schema.sql','utf8')).replace(/^--.*$/gm,'').split(';')) if(sql.trim()) await platform.env.POC_DB.prepare(sql).run();
  const actor = { type: 'integration', surface: 'mcp', id: 'local-proof-tester', name: 'Local proof tester', email: null, scopes: new Set(scopes) };
  const bucket = platform.env.POC_FILES;
  const env = { ...platform.env, POC_FILES: { get: (...args) => bucket.get(...args), put: (...args) => bucket.put(...args), head: (...args) => bucket.head(...args) }, TG_DATA: platform.env.POC_DB, MCP_AUTH: platform.env.POC_DB, DECK_ORIGIN: 'http://127.0.0.1', MCP_ORIGIN: 'http://127.0.0.1', TEST_ACCESS_CODE: '' };
  env.DESIGN_ASSETS = { async fetch(request) {
    const match = new URL(request.url).pathname.match(/^\/(editorial-presentation|immersive-campaign|bold-product-story|clean-service-profile|monochrome-showcase)\.jpg$/);
    if (!match) return new Response(null, { status: 404 });
    return new Response(await readFile(resolve('experiments/microsite-publishing/design-images', match[1] + '.jpg')), { headers: { 'Content-Type': 'image/jpeg' } });
  } };
  const token = randomUUID() + randomUUID(); let wrapperOrigin, contentOrigin;
  const handler = kind => async (incoming, outgoing) => {
    try {
      const origin = kind === 'wrapper' ? wrapperOrigin : contentOrigin;
      if (incoming.headers.host !== new URL(origin).host) { outgoing.writeHead(403); outgoing.end(); return; }
      const url = new URL(incoming.url, origin);
      let response;
      if (url.pathname === '/mcp' && kind === 'wrapper') {
        const supplied = Buffer.from(incoming.headers.authorization ?? ''); const expected = Buffer.from(`Bearer ${token}`);
        if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected) || incoming.headers.origin && incoming.headers.origin !== wrapperOrigin) { outgoing.writeHead(401); outgoing.end(); return; }
        if (incoming.method !== 'POST') { outgoing.writeHead(405); outgoing.end(); return; }
        const chunks = []; let size = 0;
        for await (const chunk of incoming) { size += chunk.length; if (size > 32768) { outgoing.writeHead(413); outgoing.end(); return; } chunks.push(chunk); }
        const request = new Request(url, { method: 'POST', headers: incoming.headers, body: Buffer.concat(chunks) });
        const server = createProofServer(env, actor);
        const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        await server.connect(transport);
        try { response = await transport.handleRequest(request); } finally { await server.close(); }
      } else if (kind === 'content' && url.pathname === '/draft-preview') response = await draftPreviewResponse(new Request(url, { method: incoming.method }), env);
      else response = await publicResponse(new Request(url, { method: incoming.method }), env, wrapperOrigin, contentOrigin);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) for await (const chunk of response.body) outgoing.write(chunk);
      outgoing.end();
    } catch { outgoing.writeHead(500); outgoing.end('Local proof failed.'); }
  };
  for (let i = 0; i < 2; i++) {
    const server = httpServer(handler(i === 0 ? 'wrapper' : 'content')); servers.push(server);
    await new Promise((res, rej) => { server.once('error', rej); server.listen(ports[i], '127.0.0.1', res); });
    if (i === 0) wrapperOrigin = `http://127.0.0.1:${server.address().port}`;
    else contentOrigin = `http://127.0.0.1:${server.address().port}`;
  }
  env.POC_ORIGIN = wrapperOrigin; env.CONTENT_ORIGIN = contentOrigin;
  client = new Client({ name: 'tg-local-publishing-proof', version: '1.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', wrapperOrigin), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return { client, env, wrapperOrigin, contentOrigin, close };
  } catch (error) { await close(); throw error; }
}

export const sampleFiles = [
  { path: 'index.html', content: '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TranterGrey publishing proof</title><link rel="stylesheet" href="style.css"></head><body><main><p>TRANTERGREY / PUBLISHING PROOF</p><h1>An idea, made live.</h1><p>A small interactive site delivered through MCP.</p><button type="button">Explore the idea</button><output aria-live="polite"></output><p><a href="about.html">How it works</a></p></main><script src="app.js"></script></body></html>' },
  { path: 'style.css', content: 'html{color-scheme:dark}body{margin:0;background:#111;color:#fff;font:18px system-ui}main{max-width:760px;margin:12vh auto;padding:24px}h1{font-size:clamp(3rem,9vw,6rem);line-height:1}button{padding:16px 24px;background:#c7ff59;border:0;font:inherit;color:#111;cursor:pointer}output{display:block;margin-top:24px}a{color:#c7ff59}' },
  { path: 'app.js', content: 'document.querySelector("button").addEventListener("click",()=>{document.querySelector("output").textContent="ChatGPT creates. The employee approves. TranterGrey publishes."})' },
  { path: 'about.html', content: '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>About this proof</title><link rel="stylesheet" href="style.css"><main><h1>Created in conversation.</h1><p>Static files, isolated rendering, durable versions.</p><a href="index.html">Back to the idea</a></main></html>' }
];

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const proof = await startProof({ persist: { path: resolve('.wrangler/microsite-poc-only') }, ports: [4317, 4318] });
  const existing = await proof.client.callTool({ name: 'list_pages', arguments: {} });
  let page = JSON.parse(existing.content[0].text).pages.find(p => p.slug === 'publishing-proof');
  if (!page) {
    const response = await proof.client.callTool({ name: 'publish_page', arguments: { title: 'TranterGrey publishing proof', slug: 'publishing-proof', files: sampleFiles, approved: true, requestId: randomUUID() } });
    if (response.isError) throw new Error('Unable to create local demo.');
    page = JSON.parse(response.content[0].text);
  }
  console.log(`LOCAL ONLY: ${new URL(page.url, proof.wrapperOrigin).href}`);
  console.log('MCP transfer, D1 metadata and R2 files are local. Press Ctrl-C to stop.');
  const stop = async () => { await proof.close(); process.exit(0); };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
}
