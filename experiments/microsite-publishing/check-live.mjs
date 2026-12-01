// All mutations are confined to explicitly provisioned microsite test resources.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { sampleFiles } from './harness.mjs';

const origin = 'https://tg-microsite-test.t-jackson.workers.dev';
const content = 'https://tg-microsite-test-content.t-jackson.workers.dev';
const accessCode = (await readFile('data/microsite-test-access.txt', 'utf8')).trim();
const request = (path, init = {}) => fetch(origin + path, { ...init, redirect: 'manual', signal: AbortSignal.timeout(30000) });
const form = (path, values, headers) => request(path, { method: 'POST', body: new URLSearchParams(values), headers });
assert.equal((await request('/mcp', { method: 'POST', body: '{}' })).status, 401);
const discovery = await (await request('/.well-known/oauth-authorization-server')).json();
assert.equal(discovery.issuer, origin); assert.deepEqual(discovery.scopes_supported, ['tg:personal']);
const registration = await request('/register', { method: 'POST', body: JSON.stringify({ redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'], token_endpoint_auth_method: 'none' }) });
assert.equal(registration.status, 201); const { client_id } = await registration.json();
const verifier = crypto.randomUUID() + crypto.randomUUID();
const challenge = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))).toString('base64url');
const params = { client_id, redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect', response_type: 'code', code_challenge_method: 'S256', code_challenge: challenge, resource: origin + '/mcp', scope: 'tg:personal' };
const consent = await request('/authorize?' + new URLSearchParams(params)); assert.equal(consent.status, 200);
const html = await consent.text(); assert.match(html, /cannot access the live TG/);
const transaction = html.match(/name="transaction" value="([^"]+)"/)[1];
const cookie = consent.headers.get('set-cookie').split(';')[0];
const approved = await form('/authorize', { transaction, access_code: accessCode }, { origin, cookie }); assert.equal(approved.status, 303);
const code = new URL(approved.headers.get('location')).searchParams.get('code');
const exchanged = await form('/token', { grant_type: 'authorization_code', code, client_id, code_verifier: verifier, redirect_uri: params.redirect_uri, resource: params.resource });
assert.equal(exchanged.status, 200); const initial = await exchanged.json(); assert.ok(initial.refresh_token);
const refresh = await form('/token', { grant_type: 'refresh_token', refresh_token: initial.refresh_token, client_id, resource: params.resource });
assert.equal(refresh.status, 200); const renewed = await refresh.json(); assert.ok(renewed.refresh_token && renewed.refresh_token !== initial.refresh_token, 'Refresh rotation failed');
let draftPreviewUrl;
const client = new Client({ name: 'microsite-isolated-smoke', version: '0.1' });
try {
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin), { requestInit: { headers: { Authorization: `Bearer ${renewed.access_token}` } } }));
  const names = (await client.listTools()).tools.map(t => t.name).sort();
  assert.deepEqual(names, ['check_page_slug', 'get_design_options', 'get_microsite_video', 'get_page', 'get_page_draft', 'list_pages', 'publish_page', 'request_page_change', 'restore_page', 'save_page_draft', 'search_microsite_videos', 'unpublish_page', 'update_page']);
  const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, `Test tool ${name} failed`); return r.structuredContent ?? JSON.parse(r.content[0].text); };
  assert.match(client.getInstructions(), /What would you like to name the page/);
  const references = await client.callTool({ name: 'get_design_options', arguments: {} });
  assert.ok(!references.isError, 'Design reference read failed');
  assert.equal(references.content.filter(c => c.type === 'image').length, 5);
  assert.equal((await request('/editorial-presentation.jpg')).status, 404);
  assert.equal((await call('check_page_slug', { slug: 'unused-check-' + crypto.randomUUID().slice(0, 8) })).available, true);
  const listing = await call('list_pages');
  let demo = listing.pages.find(p => p.slug === 'publishing-proof');
  if (!demo) demo = await call('publish_page', { title: 'TranterGrey isolated publishing proof', slug: 'publishing-proof', files: sampleFiles, approved: true, requestId: crypto.randomUUID() });
  assert.equal((await call('check_page_slug', { slug: 'publishing-proof' })).available, false);
  assert.equal((await request('/p/publishing-proof/')).status, 200);
  const served = await fetch(content + '/s/publishing-proof/index.html'); assert.equal(served.status, 200);
  assert.match(served.headers.get('content-security-policy'), /sandbox allow-scripts/);
  assert.equal((await fetch(content + '/mcp')).status, 404);
  if (process.argv.includes('--mutations')) {
    const slug = 'smoke-' + crypto.randomUUID().slice(0, 8);
    const first = await call('publish_page', { title: 'Isolated disposable smoke fixture', slug, files: sampleFiles, approved: true, requestId: crypto.randomUUID() });
    const stored = await call('get_page', { id: first.id }); assert.equal(stored.files[0].content, sampleFiles[0].content);
    const changed = await call('update_page', { id: first.id, expectedRevision: first.revision, title: 'Updated smoke fixture', files: [{ path: 'index.html', content: '<h1>Updated fixture</h1>' }], approved: true, requestId: crypto.randomUUID() });
    assert.equal(changed.url, first.url);
    const hidden = await call('unpublish_page', { id: first.id, expectedRevision: changed.revision, approved: true, requestId: crypto.randomUUID() });
    assert.equal((await request('/p/' + slug + '/')).status, 404);
    assert.equal((await fetch(content + '/s/' + slug + '/index.html')).status, 404);
    const restored = await call('restore_page', { id: first.id, expectedRevision: hidden.revision, version: first.version, approved: true, requestId: crypto.randomUUID() });
    assert.equal((await fetch(content + '/s/' + slug + '/app.js')).status, 200);
    await call('unpublish_page', { id: first.id, expectedRevision: restored.revision, approved: true, requestId: crypto.randomUUID() });
    console.log('Isolated publish/source/update/unpublish/restore mutations passed; disposable fixture left unpublished.');
  }
  assert.equal((await call('search_microsite_videos')).enabled,false);
  const resource=await client.readResource({uri:'ui://trantergrey/microsite-workbench-v1.html'});
  assert.equal(resource.contents[0].mimeType,'text/html;profile=mcp-app');
  if(process.argv.includes('--drafts')){
    const before=(await call('list_pages')).total;
    const saved=await client.callTool({name:'save_page_draft',arguments:{title:'Private editor smoke fixture',slug:'draft-smoke-'+crypto.randomUUID().slice(0,8),files:sampleFiles,requestId:crypto.randomUUID()}});
    assert.ok(!saved.isError,'Draft save failed');let draft=saved.structuredContent.draft;draftPreviewUrl=saved._meta.preview.url;
    const response=await fetch(draftPreviewUrl);assert.equal(response.status,200);const html=await response.text();
    const elementId=html.match(/<h1 data-tg-element="(e[0-9]+)"/)[1];
    const change=await call('request_page_change',{draftId:draft.id,expectedRevision:draft.revision,path:'index.html',elementId,change:'Use the headline Updated private draft.',requestId:crypto.randomUUID()});
    assert.equal(change.request.publishApproved,false);
    const source=await call('get_page_draft',{draftId:draft.id});
    const files=source.draft.files.map(f=>({...f,content:f.path==='index.html'?f.content.replace('An idea, made live.','Updated private draft.'):f.content}));
    const updated=await client.callTool({name:'save_page_draft',arguments:{draftId:draft.id,expectedRevision:draft.revision,title:draft.title,slug:draft.slug,files,requestId:crypto.randomUUID()}});
    assert.ok(!updated.isError,'Draft refresh failed');assert.match(await(await fetch(updated._meta.preview.url)).text(),/Updated private draft/);
    assert.equal((await call('list_pages')).total,before);
    console.log('Private draft save/select/change/read/refresh passed. Published page count unchanged.');
  }
  const health = await request('/test-health', { headers: { Authorization: `Bearer ${renewed.access_token}` } }); assert.equal(health.status, 200);
  console.log('Thirteen test tools, five original reference images, URL checks, onboarding instructions, separate content origin, OAuth discovery/PKCE/rotation and owner-only health passed.');
  console.log('Verified demo: ' + demo.url);
} finally {
  await client.close();
  assert.equal((await form('/revoke', { token: renewed.refresh_token, client_id })).status, 200);
  assert.equal((await request('/mcp', { method: 'POST', body: '{}', headers: { Authorization: `Bearer ${renewed.access_token}` } })).status, 401);
  assert.equal((await form('/token', { grant_type: 'refresh_token', refresh_token: renewed.refresh_token, client_id, resource: params.resource })).status, 400);
  if(draftPreviewUrl)assert.equal((await fetch(draftPreviewUrl)).status,404,'Revoked preview must be inaccessible');
  console.log('Smoke OAuth connection revoked; access and renewal denied. Production was not targeted.');
}
