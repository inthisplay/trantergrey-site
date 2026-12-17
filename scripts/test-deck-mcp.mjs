import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { test, after } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { readyPublicPreview } from './lib/video-preview-smoke.mjs';

const temp = await mkdtemp(join(tmpdir(), 'tg-deck-mcp-'));
await build({ entryPoints: ['functions/_lib/microsites/links.ts','functions/admin/pitch-preview.ts','functions/_lib/microsites/preview-document.ts','lib/pitch-templates.ts','functions/_lib/microsites/image-review.ts','functions/_lib/microsites/render.ts','functions/_lib/microsites/drafts.ts','functions/_lib/microsites/http.ts','workers/microsite-content/index.ts','functions/_lib/video-comment-body.ts','functions/api/internal/v1/cards/[id]/videos.ts','functions/_lib/notifications.ts','functions/api/admin/inbox.ts','functions/api/internal/v1/notifications.ts','workers/deck-mcp/index.ts', 'functions/api/internal/v1/cards.ts', 'functions/api/admin/mcp-connections.ts', 'functions/api/internal/v1/client-hq.ts', 'functions/api/admin/client-hq.ts', 'functions/_lib/integration-request.ts', 'functions/_lib/integration-health.ts', 'functions/_lib/mcp-events.ts', 'functions/api/webhooks/mux.ts', 'functions/api/admin/integration-health.ts', 'functions/api/internal/v1/cards/[id]/comments.ts'], bundle: true, platform: 'node', format: 'esm', outbase: '.', outdir: temp, outExtension: { '.js': '.mjs' } });
const {reviewImages,imageDimensions}=await import(pathToFileURL(join(temp,'functions/_lib/microsites/image-review.mjs')));
const {publicResponse}=await import(pathToFileURL(join(temp,'functions/_lib/microsites/render.mjs')));
const {micrositeHttp}=await import(pathToFileURL(join(temp,'functions/_lib/microsites/http.mjs')));
const contentWorker=(await import(pathToFileURL(join(temp,'workers/microsite-content/index.mjs')))).default;
const micrositeSchema=await readFile('workers/microsite-content/schema.sql','utf8');
const worker = (await import(pathToFileURL(join(temp, 'workers/deck-mcp/index.mjs')))).default;
const { onRequestPost } = await import(pathToFileURL(join(temp, 'functions/api/internal/v1/cards.mjs')));
const { onRequest: manageConnections } = await import(pathToFileURL(join(temp, 'functions/api/admin/mcp-connections.mjs')));
const { onRequest: clientHQApi } = await import(pathToFileURL(join(temp, 'functions/api/internal/v1/client-hq.mjs')));
const { onRequest: clientHQAdmin } = await import(pathToFileURL(join(temp, 'functions/api/admin/client-hq.mjs')));
const { integrationRequest } = await import(pathToFileURL(join(temp, 'functions/_lib/integration-request.mjs')));
const { enforceRateLimit, cleanupIntegrationHealth } = await import(pathToFileURL(join(temp, 'functions/_lib/integration-health.mjs')));
const { onRequest: healthApi } = await import(pathToFileURL(join(temp, 'functions/api/admin/integration-health.mjs')));
const { onRequestGet: readComments } = await import(pathToFileURL(join(temp, 'functions/api/internal/v1/cards/[id]/comments.mjs')));
const { onRequestPost: linkVideoApi } = await import(pathToFileURL(join(temp, 'functions/api/internal/v1/cards/[id]/videos.mjs')));
const { videoCommentBody } = await import(pathToFileURL(join(temp, 'functions/_lib/video-comment-body.mjs')));
after(() => rm(temp, { recursive: true, force: true }));
const schemas = await Promise.all(['0008_production_board', '0009_production_card_overrides', '0010_production_card_work_fields', '0011_production_card_sort_order', '0012_production_column_controls', '0013_production_comment_blocks', '0015_production_comment_authors', '0051_comment_questions','0059_comment_retries', '0050_production_card_signals', '0035_card_media_gallery', '0017_internal_api_foundation', '0025_production_card_deletions', '0052_card_creation_requests', '0053_mcp_item_requests','0054_integration_health','0055_notifications','0056_client_drive_trash_requests','0057_client_deletion','0018_mux_library_snapshot','0072_mux_download_retention','0074_mux_review_queue'].map(name => readFile(`migrations/${name}.sql`, 'utf8')));
const refreshNoticeSchema = await readFile('workers/deck-mcp/refresh-notices-schema.sql','utf8');
const authSchema = await readFile('workers/deck-mcp/auth-schema.sql', 'utf8') + await readFile('workers/deck-mcp/events-schema.sql','utf8');
const {enqueueMuxReady,deliverEvents,liveSession,pruneSubscriptions}=await import(pathToFileURL(join(temp,'functions/_lib/mcp-events.mjs')));
const {onRequestPost:muxWebhook}=await import(pathToFileURL(join(temp,'functions/api/webhooks/mux.mjs')));
const hash = async value => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))).toString('base64url');


function binding(db) {
  let batchTail=Promise.resolve();
  return { prepare(sql) {
    let values = [];
    const s = { bind(...v) { values = v; return s; }, async first() { return db.prepare(sql).get(...values) ?? null; }, async all() { return { results: db.prepare(sql).all(...values) }; }, async run() { return db.prepare(sql).run(...values); } };
    return s;
  }, async batch(statements) {
    const previous=batchTail;let release;batchTail=new Promise(resolve=>{release=resolve;});await previous;
    db.exec('BEGIN');
    try { const result = []; for (const s of statements) result.push(await s.run()); db.exec('COMMIT'); return result; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
    finally {release();}
  } };
}
const replacementLedgerSchema = (await readFile('migrations/0058_media_safety.sql', 'utf8')).split('-- Register pre-existing generations')[0];
function fixture(t) {
  const micro=new DatabaseSync(':memory:');micro.exec(micrositeSchema);
  const db = new DatabaseSync(':memory:'); const auth = new DatabaseSync(':memory:');
  for (const schema of schemas) db.exec(schema);
  // Retention has separate provider-backed fixtures; unrelated OAuth/event tests
  // run with the automatic policy disabled and no live Mux credentials.
  db.exec('DELETE FROM mux_download_policy');
  db.exec(replacementLedgerSchema);
  auth.exec(authSchema);
  auth.exec(refreshNoticeSchema);
  db.exec(`CREATE TABLE client_directory(name TEXT PRIMARY KEY,created_at TEXT,id TEXT UNIQUE,archived INTEGER DEFAULT 0,drive_folder_id TEXT);
    CREATE TABLE client_workspace_items(id TEXT PRIMARY KEY,workspace_id TEXT,kind TEXT,title TEXT,body TEXT,body_format TEXT,body_json TEXT,completed INTEGER,due_on TEXT,assignee TEXT,updated_at TEXT,completed_at TEXT);
    CREATE TABLE admin_team_directory(nickname TEXT,email TEXT);
    CREATE TABLE client_drive_extra_folders(client_id TEXT,folder_id TEXT,name TEXT);
    CREATE TABLE client_activity(id TEXT PRIMARY KEY,client_id TEXT,occurred_at TEXT,actor TEXT,action TEXT,category TEXT,summary TEXT);
    INSERT INTO client_directory VALUES('Taylor BMW','now','bmw',0,NULL);
    CREATE TABLE client_drive_locks(id TEXT PRIMARY KEY,owner TEXT,expires_at TEXT);
    INSERT INTO admin_team_directory VALUES('Taylor','taylor@trantergrey.com');
    CREATE TABLE admin_sessions(id TEXT,user_name TEXT,user_email TEXT,expires_at TEXT);
    INSERT INTO production_columns(source_id,name,position,imported_at) VALUES ('ideas','Ideas',1,'now'),('production','Production',2,'now'),('archived','Archived',3,'now');
    INSERT INTO production_column_overrides(column_source_id,archived,edited_at) VALUES('archived',1,'now');`);
  db.exec("CREATE TABLE mux_asset_deletions(asset_id TEXT PRIMARY KEY,deleted_at TEXT); CREATE TABLE mux_asset_observations(asset_id TEXT PRIMARY KEY,value TEXT); CREATE TABLE mux_catalog_control(id TEXT PRIMARY KEY,revision INTEGER DEFAULT 0,refresh_token TEXT,refresh_until INTEGER DEFAULT 0,reconciled_at INTEGER DEFAULT 0); INSERT INTO mux_catalog_control(id) VALUES('library');");
  db.exec("CREATE TABLE deck_board_state(id TEXT PRIMARY KEY,revision INTEGER NOT NULL DEFAULT 0); INSERT INTO deck_board_state(id) VALUES('board');");
  const env = { TG_DATA: binding(db), MCP_AUTH: binding(auth), MCP_ORIGIN: 'https://mcp.test', DECK_ORIGIN: 'https://deck.test', TEST_ACCESS_CODE: 'trial-only-test-secret-1234567890123456789', TEST_EXPIRES_AT: new Date(Date.now() + 86400000).toISOString() };
  const objects=new Map();env.MICROSITE_DATA=binding(micro);env.MICROSITE_CONTENT_ORIGIN='https://content.test';
  env.MICROSITE_FILES={async put(key,value){objects.set(key,Buffer.from(value));},async get(key){const bytes=objects.get(key);return bytes?{body:new Response(bytes).body,size:bytes.length}:null;},async head(key){return objects.has(key)?{size:objects.get(key).length}:null;}};
  env.DESIGN_ASSETS={async fetch(request){return new Response(await readFile('workers/deck-mcp/design-images'+new URL(request.url).pathname));}};
  t.after(() => { db.close(); auth.close(); micro.close(); });
  const fetch = (path, options = {}) => worker.fetch(new Request(new URL(path, env.MCP_ORIGIN), options), env);
  const form = (path, body, headers = {}) => fetch(path, { method: 'POST', headers, body: new URLSearchParams(body) });
  async function grant(accessCode = env.TEST_ACCESS_CODE, scope = 'tg:personal') {
    const registration = await fetch('/register', { method: 'POST', body: JSON.stringify({ redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'], token_endpoint_auth_method: 'none' }) });
    assert.equal(registration.status, 201);
    const { client_id } = await registration.json();
    const verifier = 'x'.repeat(64);
    const parameters = { client_id, redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect', response_type: 'code', code_challenge_method: 'S256', code_challenge: await hash(verifier), resource: env.MCP_ORIGIN + '/mcp', scope, state: 'return-state' };
    const page = await fetch('/authorize?' + new URLSearchParams(parameters)); assert.equal(page.status, 200);
    assert.equal(page.headers.get('referrer-policy'), 'same-origin', 'Consent form must preserve browser Origin on same-site POST');
    assert.equal(page.headers.get('content-security-policy'), `default-src 'none'; form-action 'self' ${parameters.redirect_uri}; frame-ancestors 'none'; base-uri 'none'`);
    const cookie = page.headers.get('set-cookie').split(';')[0];
    const transaction = (await page.text()).match(/name="transaction" value="([^"]+)"/)[1];
    const approve = () => form('/authorize', { transaction, access_code: accessCode }, { origin: env.MCP_ORIGIN, cookie });
    return { parameters, client_id, verifier, approve, cookie, transaction };
  }
  async function token(accessCode = env.TEST_ACCESS_CODE, scope = 'tg:personal') {
    const g = await grant(accessCode, scope); const response = await g.approve(); assert.equal(response.status, 303);
    const target = new URL(response.headers.get('location')); assert.equal(target.searchParams.get('iss'), env.MCP_ORIGIN); assert.equal(target.searchParams.get('state'), 'return-state');
    const exchange = { grant_type: 'authorization_code', code: target.searchParams.get('code'), client_id: g.client_id, code_verifier: g.verifier, redirect_uri: g.parameters.redirect_uri, resource: g.parameters.resource };
    const r = await form('/token', exchange); assert.equal(r.status, 200);
    const tokens = await r.json(); return { access: tokens.access_token, refresh: tokens.refresh_token, exchange, grant: g };
  }
  return { db, auth, micro, env, fetch, form, grant, token };
}

test('OAuth discovery, PKCE, resource binding, consent CSRF, and single-use codes', async t => {
  const f = fixture(t);
  const unauth = await f.fetch('/mcp', { method: 'POST', body: '{}' }); assert.equal(unauth.status, 401); assert.match(unauth.headers.get('www-authenticate'), /oauth-protected-resource/);
  const metadata = await (await f.fetch('/.well-known/oauth-authorization-server')).json(); assert.deepEqual(metadata.code_challenge_methods_supported, ['S256']);
  assert.equal((await f.fetch('/register', { method: 'POST', body: JSON.stringify({ redirect_uris: ['https://attacker.test/callback'] }) })).status, 400);
  const g = await f.grant();
  assert.equal((await f.form('/authorize', { transaction: g.transaction, access_code: f.env.TEST_ACCESS_CODE }, { origin: 'null', cookie: g.cookie })).status, 403);
  assert.equal((await f.form('/authorize', { transaction: g.transaction, access_code: f.env.TEST_ACCESS_CODE }, { origin: 'https://chatgpt.com', cookie: g.cookie })).status, 403);
  assert.equal((await f.form('/authorize', { transaction: g.transaction, access_code: f.env.TEST_ACCESS_CODE }, { origin: f.env.MCP_ORIGIN })).status, 403);
  assert.equal((await f.form('/authorize', { transaction: g.transaction, access_code: 'wrong' }, { origin: f.env.MCP_ORIGIN, cookie: g.cookie })).status, 403);
  const consent = await g.approve(); assert.equal(consent.status, 303); assert.equal((await g.approve()).status, 400);
  const exchange = { grant_type: 'authorization_code', code: new URL(consent.headers.get('location')).searchParams.get('code'), client_id: g.client_id, code_verifier: g.verifier, redirect_uri: g.parameters.redirect_uri, resource: g.parameters.resource };
  for (const change of [{ code_verifier: 'z'.repeat(64) }, { resource: 'https://other.test/mcp' }, { client_id: 'another' }, { redirect_uri: 'https://attacker.test' }]) assert.equal((await f.form('/token', { ...exchange, ...change })).status, 400);
  assert.equal((await f.form('/token', exchange)).status, 200); assert.equal((await f.form('/token', exchange)).status, 400);
  const second = await f.token();
  f.auth.exec("UPDATE oauth_records SET expires_at=0 WHERE kind='token'");
  assert.equal((await f.fetch('/mcp', { method: 'POST', headers: { authorization: `Bearer ${second.access}` }, body: '{}' })).status, 401);
});

test('separate consent tabs survive retries and clear only their own cookie', async t => {
  const f = fixture(t);
  const first = await f.grant(); const second = await f.grant();
  const firstName = first.cookie.split('=')[0]; const secondName = second.cookie.split('=')[0];
  assert.notEqual(firstName, secondName);
  const browserCookies = `${first.cookie}; ${second.cookie}`;
  const submit = (g, cookie) => f.form('/authorize', { transaction: g.transaction, access_code: f.env.TEST_ACCESS_CODE }, { origin: f.env.MCP_ORIGIN, cookie });
  // Another tab's valid cookie must not authorize this transaction.
  assert.equal((await submit(first, second.cookie)).status, 403);
  const approvedFirst = await submit(first, browserCookies);
  assert.equal(approvedFirst.status, 303);
  assert.ok(approvedFirst.headers.get('set-cookie').startsWith(firstName + '='));
  assert.match(approvedFirst.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await submit(second, second.cookie)).status, 303);
  assert.equal((await submit(first, first.cookie)).status, 400);
});

test('real MCP client discovers 55 tools and creates one audited card across retries', async t => {
  const f = fixture(t); const { access } = await f.token();
  const client = new Client({ name: 'deck-test', version: '1.0' });
  const transport = new StreamableHTTPClientTransport(new URL(f.env.MCP_ORIGIN + '/mcp'), { requestInit: { headers: { Authorization: `Bearer ${access}` } }, fetch: (url, options) => f.fetch(url, options) });
  await client.connect(transport);
  try {
    const tools = await client.listTools(); assert.equal(tools.tools.length, 55); assert.equal(new Set(tools.tools.map(x => x.name)).size, 55); assert.ok(tools.tools.some(x => x.name === 'report_deck_moves')); for (const tool of tools.tools) assert.equal(typeof tool.annotations.readOnlyHint, 'boolean');
    const widgetUri = tools.tools.find(tool => tool.name === 'get_deck_card')._meta.ui.resourceUri;
    assert.equal(tools.tools.find(tool => tool.name === 'get_video')._meta.ui.resourceUri, widgetUri);
    assert.deepEqual(tools.tools.find(tool => tool.name === 'load_video_preview')._meta.ui.visibility, ['app']);
    const { contents: [widget] } = await client.readResource({ uri: widgetUri });
    assert.equal(widget.mimeType, 'text/html;profile=mcp-app');
    assert.deepEqual(widget._meta.ui.csp.frameDomains, ['https://player.mux.com']);
    assert.match(widget.text, /https:\/\/deck\.test\/app\/deck/);
    assert.doesNotThrow(() => new Function(widget.text.split('<script type="module">')[1].split('</script>')[0]));
    const columns = await client.callTool({ name: 'list_deck_columns', arguments: {} });
    assert.deepEqual(columns.structuredContent.columns, [{ id: 'ideas', name: 'Ideas' }, { id: 'production', name: 'Production' }]);
    const args = { title: 'Mabra fall campaign — MCP test', client: 'Mabra', columnSourceId: 'ideas', notes: '<script>alert(1)</script>', requestId: crypto.randomUUID() };
    const created = await client.callTool({ name: 'create_deck_card', arguments: args }); assert.equal(created.isError, undefined); assert.equal(created.structuredContent.created, true); assert.match(created.structuredContent.url, /^https:\/\/deck.test\/app\/deck\?card=local-card-/);
    const again = await client.callTool({ name: 'create_deck_card', arguments: args }); assert.equal(again.structuredContent.id, created.structuredContent.id); assert.equal(again.structuredContent.created, false);
    const conflict = await client.callTool({ name: 'create_deck_card', arguments: { ...args, title: 'Different campaign' } }); assert.equal(conflict.isError, true);
    for (const columnSourceId of ['missing', 'archived']) assert.equal((await client.callTool({ name: 'create_deck_card', arguments: { ...args, requestId: crypto.randomUUID(), columnSourceId } })).isError, true);
    assert.equal((await client.callTool({ name: 'create_deck_card', arguments: { ...args, title: '', requestId: crypto.randomUUID() } })).isError, true);
    assert.equal(f.db.prepare('SELECT COUNT(*) n FROM production_cards').get().n, 1);
    assert.equal(f.db.prepare('SELECT notes_html FROM production_card_overrides').get().notes_html, '&lt;script&gt;alert(1)&lt;/script&gt;');
    const audit = f.db.prepare('SELECT * FROM production_card_activity').get(); assert.equal(audit.actor_id, 'chatgpt-personal-mcp'); assert.equal(audit.event_type, 'card_created');
    assert.equal(f.db.prepare('SELECT COUNT(*) n FROM client_directory').get().n, 2);
  } finally { await client.close(); }
});

test('card writes roll back fully on database failure and retry can succeed', async t => {
  const f = fixture(t); const { access } = await f.token();
  const rpc = args => f.fetch('/mcp', { method: 'POST', headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_deck_card', arguments: args } }) });
  const args = { title: 'Rollback', columnSourceId: 'ideas', requestId: crypto.randomUUID() };
  f.db.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON production_card_activity BEGIN SELECT RAISE(ABORT,'fixture failure'); END;");
  assert.equal((await (await rpc(args)).json()).result.isError, true);
  for (const table of ['production_cards', 'production_card_overrides', 'card_creation_requests']) assert.equal(f.db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n, 0);
  f.db.exec('DROP TRIGGER fail_audit'); assert.equal((await (await rpc(args)).json()).result.structuredContent.created, true);
});

test('authentication fails closed for missing secret, hostile origins, and oversized requests', async t => {
  const f = fixture(t);
  assert.equal((await f.fetch('/mcp', { method: 'POST', headers: { origin: 'https://evil.test' }, body: '{}' })).status, 403);
  assert.equal((await f.fetch('/register', { method: 'POST', body: 'x'.repeat(32769) })).status, 413);
  f.env.TEST_ACCESS_CODE = ''; assert.equal((await f.fetch('/')).status, 503);
  f.env.TEST_ACCESS_CODE = 'x'.repeat(40); f.env.TEST_EXPIRES_AT = '2000-01-01'; assert.equal((await f.fetch('/')).status, 200, 'Legacy trial deadline no longer applies');
});

test('REST creation requires its dedicated scope and rejects revoked credentials', async t => {
  const f = fixture(t); const id = crypto.randomUUID(); const credential = `tg_${id}_${'x'.repeat(32)}`;
  const secretHash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(credential))).toString('hex');
  f.db.prepare('INSERT INTO api_integration_credentials(id,name,secret_hash,scopes_json,created_at) VALUES(?,?,?,?,?)').run(id, 'Test creator', secretHash, '["cards:read"]', 'now');
  const body = { title: 'API card', columnSourceId: 'ideas', requestId: crypto.randomUUID() };
  const call = (auth = credential, data = body) => onRequestPost({ env: f.env, request: new Request('https://deck.test/api/internal/v1/cards', { method: 'POST', headers: { authorization: `Bearer ${auth}` }, body: JSON.stringify(data) }) });
  assert.equal((await call('invalid')).status, 401); assert.equal((await call()).status, 403);
  f.db.prepare('UPDATE api_integration_credentials SET scopes_json=?').run('["cards:create"]');
  assert.equal((await call()).status, 201); assert.equal((await call()).status, 200);
  assert.equal((await call(credential, null)).status, 400);
  f.db.exec("UPDATE api_integration_credentials SET revoked_at='now'"); assert.equal((await call()).status, 401);
});

async function connected(f, t, accessCode) {
  const { access } = await f.token(accessCode);
  const client = new Client({ name: 'expanded-mcp-test', version: '1.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(f.env.MCP_ORIGIN + '/mcp'), { requestInit: { headers: { Authorization: `Bearer ${access}` } }, fetch: (url, options) => f.fetch(url, options) }));
  t.after(() => client.close());
  return async (name, args = {}) => client.callTool({ name, arguments: args });
}

test('client item retries are durable; partial edits preserve rich body and detect stale writes', async t => {
  const f = fixture(t), call = await connected(f, t);
  const args = { clientId: 'bmw', kind: 'todo', title: 'Create a contract', body: 'Keep details', assignee: 'Taylor', dueOn: '2026-12-01', requestId: crypto.randomUUID() };
  const first = await call('create_client_item', args); assert.equal(first.isError, undefined);
  const itemId = first.structuredContent.id;
  const retry = await call('create_client_item', args); assert.equal(retry.structuredContent.id, itemId); assert.equal(retry.structuredContent.created, false);
  assert.equal((await call('create_client_item', { ...args, title: 'Different' })).isError, true);
  assert.equal((await call('create_client_item', { ...args, requestId: crypto.randomUUID(), assignee: 'Unknown' })).isError, true);
  assert.equal((await call('create_client_item', { ...args, requestId: crypto.randomUUID(), dueOn: '2026-02-30' })).isError, true);
  f.db.prepare("UPDATE client_workspace_items SET body='<p>Rich</p>',body_format='html',body_json='{}',updated_at='2026-01-01T00:00:00Z' WHERE id=?").run(itemId);
  let item = f.db.prepare('SELECT * FROM client_workspace_items WHERE id=?').get(itemId);
  const updated = await call('update_client_item', { clientId: 'bmw', itemId, expectedUpdatedAt: item.updated_at, title: 'Draft a contract' }); assert.equal(updated.isError, undefined);
  assert.equal(updated.structuredContent.item.body, '<p>Rich</p>'); assert.equal(updated.structuredContent.item.body_format, 'html'); assert.equal(updated.structuredContent.item.assignee, 'Taylor');
  assert.equal((await call('set_client_todo_completed', { clientId: 'bmw', itemId, expectedUpdatedAt: item.updated_at, completed: true })).isError, true);
  item = updated.structuredContent.item;
  const completed = await call('set_client_todo_completed', { clientId: 'bmw', itemId, expectedUpdatedAt: item.updated_at, completed: true }); assert.equal(completed.isError, undefined); assert.equal(completed.structuredContent.item.completed, 1); assert.equal(completed.structuredContent.item.due_on, '2026-12-01');
  const deleted = await call('delete_client_item', { clientId: 'bmw', itemId, expectedUpdatedAt: completed.structuredContent.item.updated_at }); assert.equal(deleted.isError, true);
  assert.equal((await call('create_client_item', args)).structuredContent.created, false, 'Retry must not duplicate the item');
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM client_workspace_items').get().n, 1);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM client_activity').get().n, 3);
});

test('client create and audit roll back atomically on failure', async t => {
  const f = fixture(t), call = await connected(f, t);
  const args = { clientId: 'bmw', kind: 'note', title: 'Brief', requestId: crypto.randomUUID() };
  f.db.exec("CREATE TRIGGER fail_client_audit BEFORE INSERT ON client_activity BEGIN SELECT RAISE(ABORT,'fixture'); END;");
  assert.equal((await call('create_client_item', args)).isError, true);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM mcp_item_requests').get().n, 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM client_workspace_items').get().n, 0);
  f.db.exec('DROP TRIGGER fail_client_audit'); assert.equal((await call('create_client_item', args)).structuredContent.created, true);
});

test('calendar reporting uses Eastern boundaries, excludes reorders, counts repeat moves and deleted cards', async t => {
  const f = fixture(t), call = await connected(f, t);
  const created = await call('create_deck_card', { title: 'Campaign', columnSourceId: 'ideas', requestId: crypto.randomUUID() });
  const cardId = created.structuredContent.id;
  const sourceId = f.db.prepare('SELECT source_id FROM production_cards WHERE id=?').get(cardId).source_id;
  const insert = f.db.prepare('INSERT INTO production_card_edit_log(id,card_source_id,changed_at,actor,before_json,after_json) VALUES(?,?,?,?,?,?)');
  for (const [date,from,to] of [
    ['2026-11-01T03:59:59Z','ideas','production'], // October in New York
    ['2026-11-01T04:00:00Z','ideas','production'],
    ['2026-11-05T12:00:00Z','production','production'], // reorder
    ['2026-11-06T12:00:00Z','production','ideas'],
    ['2026-12-01T04:59:59Z','ideas','production'], // still November
    ['2026-12-01T05:00:00Z','ideas','production'], // December
  ]) insert.run(crypto.randomUUID(),sourceId,date,'Taylor',JSON.stringify({columnSourceId:from}),JSON.stringify({columnSourceId:to}));
  f.db.prepare("UPDATE production_card_overrides SET deleted_at='now' WHERE card_source_id=?").run(sourceId);
  const report = await call('report_deck_moves', { columnSourceId:'production',fromDate:'2026-11-01',toDate:'2026-12-01',limit:1 });
  assert.equal(report.isError, undefined); assert.equal(report.structuredContent.moveCount,2); assert.equal(report.structuredContent.uniqueCardCount,1); assert.equal(report.structuredContent.nextOffset,1); assert.equal(report.structuredContent.events[0].deleted,true);
  assert.equal((await call('report_deck_moves',{columnSourceId:'production',timeZone:'Mars/Test'})).isError,true);
  assert.equal((await call('search_deck_cards')).structuredContent.data.length,0);
  for (const name of ['get_deck_card','get_deck_card_activity','move_deck_card','add_deck_comment','link_video_to_card']) {
    assert.equal((await call(name,{cardId,columnSourceId:'production',body:'No',assetId:'abc123'})).isError,true,name);
  }
});

test('old narrow OAuth grants cannot gain expanded personal access', async t => {
  const f=fixture(t); const {access}=await f.token();
  const row=f.auth.prepare("SELECT id,data FROM oauth_records WHERE kind='token'").get();
  f.auth.prepare("UPDATE oauth_records SET data=? WHERE kind='token' AND id=?").run(JSON.stringify({...JSON.parse(row.data),scope:'deck:create'}),row.id);
  assert.equal((await f.fetch('/mcp',{method:'POST',headers:{authorization:`Bearer ${access}`},body:'{}'})).status,401);
  const grant=await f.grant();
  assert.equal((await f.fetch('/authorize?'+new URLSearchParams({...grant.parameters,scope:'deck:create'}))).status,400);
});

test('inline private playback uses owner-only expiring widget metadata and checks live Mux policy', async t => {
  const f = fixture(t), owner = await connected(f, t);
  const invitation = await (await management(f)({ action: 'invite', email: 'taylor@trantergrey.com', requestId: crypto.randomUUID() })).json();
  const teammate = await connected(f, t, invitation.code);
  f.env.MUX_TOKEN_ID = 'fixture';
  f.env.MUX_TOKEN_SECRET = 'fixture';
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const assetId = 'fixtureVideo';
  const input = { assetId };
  const originalFetch = globalThis.fetch;
  let policy = 'signed';
  let status = 'ready';
  globalThis.fetch = async (url, options) => {
    assert.equal(String(url), 'https://api.mux.com/video/v1/assets/' + assetId);
    assert.equal(options?.method, undefined, 'Mux is only read');
    return Response.json({ data: { id: assetId, duration: 60, status, playback_ids: [{ id: 'testPlayback', policy }] } });
  };
  try {
    assert.equal((await owner('load_video_preview', input)).isError, true);
    f.env.MUX_PREVIEW_SIGNING_KEY = JSON.stringify({
      id: 'fixture-key', privateKey: Buffer.from(privateKey.export({ type: 'pkcs1', format: 'pem' })).toString('base64'),
    });
    assert.equal((await teammate('load_video_preview', input)).isError, true);
    const preview = await owner('load_video_preview', input);
    assert.equal(preview.structuredContent, undefined);
    assert.deepEqual(preview.content, [{ type: 'text', text: 'Preview ready.' }]);
    const url = new URL(preview._meta.preview.url);
    assert.equal(url.origin + url.pathname, 'https://player.mux.com/testPlayback');
    for (const [parameter, aud] of [['playback-token', 'v'], ['thumbnail-token', 't'], ['storyboard-token', 's']]) {
      const [header, payload, signature] = url.searchParams.get(parameter).split('.');
      assert.equal(verify('RSA-SHA256', Buffer.from(header + '.' + payload), publicKey, Buffer.from(signature, 'base64url')), true);
      assert.equal(JSON.parse(Buffer.from(header, 'base64url')).kid, 'fixture-key');
      const claims = JSON.parse(Buffer.from(payload, 'base64url'));
      assert.equal(claims.sub, 'testPlayback');
      assert.equal(claims.aud, aud);
      assert.ok(Math.abs(claims.exp - Math.floor(Date.now() / 1000) - 360) < 5);
    }
    policy = 'drm';
    const unsupported = await owner('load_video_preview', input);
    assert.equal(unsupported.isError, true);
    assert.equal(unsupported._meta.previewError.code, 'playback_unavailable');
    policy = 'public';
    assert.equal((await teammate('load_video_preview', input))._meta.preview.url, 'https://player.mux.com/testPlayback');
    status = 'preparing';
    const preparing = await owner('load_video_preview', input);
    assert.equal(preparing.isError, true);
    assert.equal(preparing._meta.previewError.code, 'asset_processing');
    assert.match(preparing.content[0].text, /still processing/);
    status = 'errored';
    assert.equal((await owner('load_video_preview', input))._meta.previewError.code, 'asset_unavailable');
    status = 'ready';
    f.db.prepare('INSERT INTO mux_asset_deletions(asset_id,deleted_at) VALUES(?,?)').run(assetId,'now');
    const deleted = await owner('load_video_preview', input);
    assert.equal(deleted.isError,true);
    assert.match(deleted.content[0].text,/deleted/);
  } finally { globalThis.fetch = originalFetch; }
});

test('preview smoke uses live readiness and never hides backend or access failures', async () => {
  const videos = ['old', 'new'].map((id, index) => ({ id, createdAt: String(index), playbackId: id, playbackPolicy: 'public' }));
  const loaded = [];
  const result = await readyPublicPreview(videos, async id => {
    loaded.push(id);
    return id === 'old' ? { isError: true, _meta: { previewError: { code: 'asset_processing' } } } : { _meta: { preview: { url: 'https://player.mux.com/new' } } };
  });
  assert.deepEqual(loaded, ['old', 'new']);
  assert.equal(result.video.id, 'new');
  await assert.rejects(() => readyPublicPreview(videos, async () => ({ isError: true, content: [{ type: 'text', text: 'Backend unavailable.' }] })), /Backend unavailable/);
  await assert.rejects(() => readyPublicPreview(videos, async () => ({ isError: true, _meta: { previewError: { code: 'asset_unavailable' } } })), /playback was not verified/);
  await assert.rejects(() => readyPublicPreview(videos, async () => ({ isError: true, content: [{ type: 'text', text: 'Video access is required.' }] })), /Video access is required/);
});

test('video tools search newest uploads, return public links and refuse private playback', async t => {
  const f=fixture(t), call=await connected(f,t);
  f.db.exec(`CREATE TABLE mux_asset_metadata(asset_id TEXT,client TEXT,title TEXT,tags TEXT,status TEXT,thumbnail_time REAL,downloads_enabled INTEGER);
    CREATE TABLE mux_video_projects(value TEXT,updated_at TEXT);
    CREATE TABLE mux_video_collections(value TEXT,updated_at TEXT);
    CREATE TABLE archive_imports(asset_id TEXT,vimeo_id TEXT,upload_id TEXT);
    CREATE TABLE archive_videos(vimeo_id TEXT,title TEXT,created_at TEXT,client TEXT,folder TEXT);
    INSERT INTO mux_asset_metadata VALUES('newvideo','VGA','VGA fall','[]','published',NULL,1),('oldvideo','VGA','VGA spring','[]','published',NULL,1);`);
  f.db.prepare('INSERT INTO mux_library_snapshot_state VALUES(?,?,?)').run('library','fixture',new Date().toISOString());
  for(const [id,date] of [['oldvideo','2026-04-01'],['newvideo','2026-11-01']]) f.db.prepare("INSERT INTO mux_library_assets(asset_id,refresh_id,value,refreshed_at) VALUES(?,?,?,'now')").run(id,'fixture',JSON.stringify({id,title:id,status:'ready',createdAt:date,duration:30,playbackId:'play'+id,playbackPolicy:'public',thumbnailUrl:null,maxResolution:'1080p',staticRenditions:[{id:'mp4',name:'1080p.mp4',status:'ready',resolution:'1080p',url:'https://stream.mux.com/play'+id+'/1080p.mp4'}]}));
  const search=await call('search_videos',{client:'VGA',limit:1}); assert.equal(search.isError,undefined); assert.equal(search.structuredContent.data[0].id,'newvideo');
  const next=await call('search_videos',{client:'VGA',limit:1,cursor:search.structuredContent.meta.nextCursor}); assert.equal(next.structuredContent.data[0].id,'oldvideo');
  const detail=await call('get_video',{assetId:'newvideo'});
  assert.equal(detail.isError,undefined);
  assert.equal(detail.structuredContent.data.embedLinks.mp4Url,'https://stream.mux.com/playnewvideo/1080p.mp4');
  assert.equal(detail.structuredContent.data.embedLinks.iframeUrl,'https://player.mux.com/playnewvideo');
  f.db.prepare('INSERT INTO mux_asset_replacements VALUES(?,?,?,?,?)').run('oldvideo','newvideo','{}','fixture','now');
  const current=await call('search_videos',{client:'VGA',limit:10});
  assert.deepEqual(current.structuredContent.data.map(video=>video.id),['newvideo']);
  const retained=await call('get_video',{assetId:'oldvideo'});
  assert.equal(retained.isError,undefined);
  assert.equal(retained.structuredContent.data.replacedByAssetId,'newvideo');
  const replacementDetail=await call('get_video',{assetId:'newvideo'});
  assert.equal(replacementDetail.structuredContent.data.replacesAssetId,'oldvideo');
  f.env.MUX_TOKEN_ID='fixture';f.env.MUX_TOKEN_SECRET='fixture';
  const originalFetch=globalThis.fetch;
  const requests=[];
  globalThis.fetch=async(url,options)=>{ requests.push([String(url),options?.method||'GET']);const id=String(url).split('/').at(-1);return Response.json({data:{id,status:'ready',created_at:'1793491200',duration:30,playback_ids:[{id:'play'+id,policy:id==='privatevideo'?'signed':'public'}],meta:{title:'VGA fall'}}});};
  try {
    const link=await call('get_video_share_link',{assetIdOrSlug:'newvideo'}); assert.equal(link.isError,undefined);assert.equal(link.structuredContent.url,'https://deck.test/watch/u/newvideo');
    f.db.prepare('INSERT INTO mux_video_projects(value,updated_at) VALUES(?,?)').run(JSON.stringify({id:'share-project',slug:'Ab12',title:'VGA fall',variants:[{assetId:'newvideo',label:'16:9'}],collectionIds:[]}), 'now');
    for (const unbranded of [true,false]) {
      const short=await call('get_video_share_link',{assetIdOrSlug:'newvideo',unbranded});
      assert.equal(short.structuredContent.url,'https://deck.test/watch/'+(unbranded?'u/':'')+'Ab12');
    }
    assert.equal((await call('get_video_share_link',{assetIdOrSlug:'privatevideo'})).isError,true);
    const card=await call('create_deck_card',{title:'Link fixture',columnSourceId:'ideas',requestId:crypto.randomUUID()});
    const linked=await call('link_video_to_card',{cardId:card.structuredContent.id,assetId:'newvideo'});assert.equal(linked.isError,undefined);assert.equal(linked.structuredContent.data.created,true);
    const replay=await call('link_video_to_card',{cardId:card.structuredContent.id,assetId:'newvideo'});assert.equal(replay.structuredContent.data.created,false);
    assert.equal(f.db.prepare("SELECT COUNT(*) n FROM production_card_activity WHERE event_type='video_linked'").get().n,1);
    const commentId=linked.structuredContent.data.comment.id;
    const saved=f.db.prepare('SELECT * FROM production_local_comments WHERE id=?').get(commentId);
    assert.match(saved.body_html, /<iframe src="https:\/\/player.mux.com\/playnewvideo"/);
    assert.equal(JSON.parse(saved.body_json)[0].assetId,'newvideo');
    assert.equal(f.db.prepare('SELECT COUNT(*) n FROM production_local_comments').get().n,1);
    const comments=await call('get_deck_card_comments',{cardId:card.structuredContent.id});
    assert.ok(comments.structuredContent.data.some(c=>c.assetIds.includes('newvideo')));
    f.db.prepare("UPDATE production_local_comments SET deleted_at='now',body_html='',body_json=NULL WHERE id=?").run(commentId);
    const deletedRetry=await call('link_video_to_card',{cardId:card.structuredContent.id,assetId:'newvideo'});
    assert.equal(deletedRetry.structuredContent.data.comment.deleted,true);
    assert.equal(f.db.prepare('SELECT COUNT(*) n FROM production_local_comments').get().n,1);
    assert.equal((await call('link_video_to_card',{cardId:card.structuredContent.id,assetId:'privatevideo'})).isError,true);
    f.db.exec("CREATE TRIGGER fail_video_comment BEFORE INSERT ON production_local_comments BEGIN SELECT RAISE(ABORT,'fixture'); END;");
    assert.equal((await call('link_video_to_card',{cardId:card.structuredContent.id,assetId:'oldvideo'})).isError,true);
    assert.equal(f.db.prepare("SELECT COUNT(*) n FROM production_card_video_links WHERE asset_id='oldvideo'").get().n,0);
    f.db.exec('DROP TRIGGER fail_video_comment');
    // An existing association gains its missing comment on the next explicit request.
    f.db.prepare("INSERT INTO production_card_video_links(id,card_id,asset_id,linked_at,linked_by_type,linked_by_id) VALUES('legacy',?,'oldvideo','now','integration','fixture')").run(card.structuredContent.id);
    const repaired=await call('link_video_to_card',{cardId:card.structuredContent.id,assetId:'oldvideo'});
    assert.equal(repaired.structuredContent.data.created,false);
    assert.equal(repaired.structuredContent.data.comment.id,'video-link-legacy');
    const fallback=await call('add_deck_comment',{requestId:crypto.randomUUID(),cardId:card.structuredContent.id,body:'Review https://deck.test/watch/u/newvideo'});
    assert.equal(fallback.isError,undefined);
    const fallbackRow=f.db.prepare('SELECT body_html,body_json FROM production_local_comments WHERE id=?').get(fallback.structuredContent.data.id);
    assert.match(fallbackRow.body_html,/<iframe/);
    assert.equal(JSON.parse(fallbackRow.body_json)[1].assetId,'newvideo');
    assert.ok(requests.every(([url,method])=>url.startsWith('https://api.mux.com/video/v1/assets/')&&method==='GET'));
  } finally {globalThis.fetch=originalFetch;}
});

test('plain comment TG watch links render real video blocks without fetching arbitrary URLs',async t=>{
  const f=fixture(t); f.env.MUX_TOKEN_ID='fixture';f.env.MUX_TOKEN_SECRET='fixture';
  const original=globalThis.fetch, requests=[];
  globalThis.fetch=async url=>{requests.push(String(url));return Response.json({data:{id:'assetOne',status:'ready',created_at:'1793491200',duration:30,playback_ids:[{id:'playOne',policy:'public'}],meta:{title:'A <video>'}}});};
  try {
    const rich=await videoCommentBody(f.env,'Please review https://deck.test/watch/u/assetOne','https://deck.test');
    assert.match(rich.bodyHtml,/<iframe src="https:\/\/player.mux.com\/playOne"/);
    assert.match(rich.bodyHtml,/Please review/);assert.match(rich.bodyHtml,/A &lt;video&gt;/);
    assert.equal(JSON.parse(rich.bodyJson)[1].assetId,'assetOne');
    const count=requests.length;
    assert.equal(await videoCommentBody(f.env,'https://deck.test.evil.test/watch/assetOne','https://deck.test'),null);
    assert.equal(await videoCommentBody(f.env,'ordinary comment','https://deck.test'),null);
    assert.equal(requests.length,count);
    assert.ok(requests.every(url=>url==='https://api.mux.com/video/v1/assets/assetOne'));
    globalThis.fetch=async()=>Response.json({data:{id:'privateOne',status:'ready',playback_ids:[{id:'privatePlay',policy:'signed'}]}});
    await assert.rejects(videoCommentBody(f.env,'https://deck.test/watch/privateOne','https://deck.test'),/no public playable/);
  } finally {globalThis.fetch=original;}
});

test('video comment API requires comment scope without expanding association grants', async t => {
  const f=fixture(t), id=crypto.randomUUID(), secret='a'.repeat(32), token=`tg_${id}_${secret}`;
  const digest=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))).toString('hex');
  f.db.prepare('INSERT INTO api_integration_credentials(id,name,secret_hash,scopes_json,created_at) VALUES(?,?,?,?,?)').run(id,'fixture',digest,JSON.stringify(['associations:write']),'now');
  const invoke=(auth,body)=>linkVideoApi({env:f.env,params:{id:'missing'},request:new Request('https://deck.test/api/internal/v1/cards/missing/videos',{method:'POST',headers:auth?{authorization:`Bearer ${token}`}:{},body:JSON.stringify(body)})});
  assert.equal((await invoke(false,{assetId:'newvideo',addComment:true})).status,401);
  assert.equal((await invoke(true,{assetId:'newvideo',addComment:true})).status,403);
  assert.equal((await invoke(true,{assetId:'newvideo'})).status,404);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM production_local_comments').get().n,0);
});

test('previous-scope consent and authorization codes are rejected after expansion', async t => {
  const f=fixture(t),g=await f.grant();
  const pending=f.auth.prepare("SELECT id,data FROM oauth_records WHERE kind='pending'").get();
  f.auth.prepare("UPDATE oauth_records SET data=? WHERE kind='pending' AND id=?").run(JSON.stringify({...JSON.parse(pending.data),scope:'deck:create'}),pending.id);
  assert.equal((await g.approve()).status,400);
  const fresh=await f.grant(); const response=await fresh.approve();
  const row=f.auth.prepare("SELECT id,data FROM oauth_records WHERE kind='code'").get();
  f.auth.prepare("UPDATE oauth_records SET data=? WHERE kind='code' AND id=?").run(JSON.stringify({...JSON.parse(row.data),scope:'deck:create'}),row.id);
  assert.equal((await f.form('/token',{grant_type:'authorization_code',code:new URL(response.headers.get('location')).searchParams.get('code'),client_id:fresh.client_id,code_verifier:fresh.verifier,redirect_uri:fresh.parameters.redirect_uri,resource:fresh.parameters.resource})).status,400);
});


test('existing card movement and comments retain validation and audit attribution', async t => {
  const f=fixture(t),call=await connected(f,t);
  const created=await call('create_deck_card',{title:'Move fixture',columnSourceId:'ideas',requestId:crypto.randomUUID()});
  const cardId=created.structuredContent.id;
  const moved=await call('move_deck_card',{cardId,columnSourceId:'production'});assert.equal(moved.isError,undefined);assert.equal(moved.structuredContent.data.columnSourceId,'production');
  assert.equal(f.db.prepare('SELECT actor FROM production_card_edit_log').get().actor,'ChatGPT personal MCP');
  const comment=await call('add_deck_comment',{requestId:crypto.randomUUID(),cardId,body:'Please review <script>text</script>'});assert.equal(comment.isError,undefined);
  assert.equal(comment.structuredContent.data.authorName,'ChatGPT personal MCP');assert.ok(!comment.structuredContent.data.bodyHtml.includes('<script>'));
  const detail=await call('get_deck_card',{cardId});assert.equal(detail.structuredContent.data.columnSourceId,'production');
  const history=await call('get_deck_card_activity',{cardId});assert.ok(history.structuredContent.data.some(e=>e.type==='comment_added'));
});


test('refresh survives the old deadline and a year of inactivity; rotates and revokes on replay', async t => {
  const f=fixture(t), issued=await f.token(); assert.ok(issued.refresh);
  const metadata=await (await f.fetch('/.well-known/oauth-authorization-server')).json();
  assert.ok(metadata.grant_types_supported.includes('refresh_token'));assert.equal(metadata.revocation_endpoint,f.env.MCP_ORIGIN+'/revoke');
  const realNow=Date.now; Date.now=()=>realNow()+400*86400000;
  try {
    const rpc=token=>f.fetch('/mcp',{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})});
    assert.equal((await rpc(issued.access)).status,401);
    const body={grant_type:'refresh_token',refresh_token:issued.refresh,client_id:issued.grant.client_id};
    for(const change of [{client_id:'wrong'},{resource:'https://wrong.test/mcp'},{scope:'admin'}]) assert.equal((await f.form('/token',{...body,...change})).status,400);
    const renewed=await f.form('/token',body);assert.equal(renewed.status,200);
    const tokens=await renewed.json(); assert.notEqual(tokens.refresh_token,issued.refresh);assert.equal(tokens.expires_in,3600);
    assert.equal((await rpc(tokens.access_token)).status,200);
    assert.equal((await f.form('/token',body)).status,400,'Replayed refresh rejected');
    assert.equal((await rpc(tokens.access_token)).status,401,'Replay revokes the entire connection');
    assert.equal((await f.form('/token',{...body,refresh_token:tokens.refresh_token})).status,400);
  } finally {Date.now=realNow;}
});

test('revocation binds client and invalidates all tokens only for the target connection', async t => {
  const f=fixture(t),a=await f.token(),b=await f.token();
  f.db.exec(await readFile('migrations/0019_mux_library_browse_index.sql','utf8'));
  f.db.exec(await readFile('migrations/0058_media_safety.sql','utf8'));
  const refresh=x=>f.form('/token',{grant_type:'refresh_token',refresh_token:x.refresh,client_id:x.grant.client_id,resource:f.env.MCP_ORIGIN+'/mcp',scope:'tg:personal'});
  assert.equal((await f.form('/revoke',{token:a.refresh,client_id:b.grant.client_id})).status,200);
  const renewed=await refresh(a);assert.equal(renewed.status,200);
  const tokens=await renewed.json();
  assert.equal((await f.form('/revoke',{token:tokens.access_token,client_id:a.grant.client_id})).status,200);
  assert.equal((await refresh({...a,refresh:tokens.refresh_token})).status,400);
  assert.equal((await refresh(b)).status,200);
  assert.equal((await f.form('/revoke',{token:'unknown',client_id:a.grant.client_id})).status,200);
});

test('refresh rotation rolls back on storage failure without losing the valid refresh token', async t => {
  const f=fixture(t),issued=await f.token();
  const body={grant_type:'refresh_token',refresh_token:issued.refresh,client_id:issued.grant.client_id};
  f.auth.exec("CREATE TRIGGER fail_refresh BEFORE INSERT ON oauth_records WHEN NEW.kind='token' BEGIN SELECT RAISE(ABORT,'fixture'); END;");
  assert.equal((await f.form('/token',body)).status,500);
  f.auth.exec('DROP TRIGGER fail_refresh');
  assert.equal((await f.form('/token',body)).status,200);
});

test('cleanup removes revoked token families without removing persistent active grants', async t => {
  const f=fixture(t),a=await f.token(),b=await f.token();
  f.db.exec(await readFile('migrations/0019_mux_library_browse_index.sql','utf8'));
  f.db.exec(await readFile('migrations/0058_media_safety.sql','utf8'));
  await f.form('/revoke',{token:a.refresh,client_id:a.grant.client_id});
  await worker.scheduled({},f.env);
  assert.equal(f.auth.prepare("SELECT COUNT(*) n FROM oauth_records WHERE kind='refresh'").get().n,1);
  assert.equal((await f.form('/token',{grant_type:'refresh_token',refresh_token:b.refresh,client_id:b.grant.client_id})).status,200);
});


function management(f) {
  f.db.prepare('INSERT INTO admin_sessions VALUES(?,?,?,?)').run('owner','Tyler','tyler@trantergrey.com','2099-01-01');
  f.db.prepare('INSERT INTO admin_sessions VALUES(?,?,?,?)').run('teammate','Taylor','taylor@trantergrey.com','2099-01-01');
  return (body, user='owner', origin=f.env.DECK_ORIGIN) => manageConnections({env:f.env,request:new Request(f.env.DECK_ORIGIN+'/api/admin/mcp-connections',{method:body?'POST':'GET',headers:{cookie:`tg_admin=${user}`,origin},...(body?{body:JSON.stringify(body)}:{})})});
}

test('only access owner can manage invitations; codes are returned once and hashed',async t=>{
  const f=fixture(t),api=management(f);
  for(const user of ['missing','teammate']) {
    assert.equal((await api(undefined,user)).status,user==='missing'?401:403);
    assert.equal((await api({action:'invite',email:'taylor@trantergrey.com',requestId:crypto.randomUUID()},user)).status,user==='missing'?401:403);
  }
  assert.equal((await api({action:'invite'},'owner','https://evil.test')).status,403);
  const body={action:'invite',email:'taylor@trantergrey.com',requestId:crypto.randomUUID()};
  assert.equal((await api({...body,email:'outsider@example.com'})).status,400);
  const response=await api(body);assert.equal(response.status,201);const {code,invitation}=await response.json();
  assert.match(code,/^TG-[A-F0-9]{32}$/);
  const stored=f.auth.prepare('SELECT * FROM mcp_invitations WHERE id=?').get(invitation.id);assert.equal(stored.code_hash,await hash(code));assert.ok(!JSON.stringify(stored).includes(code));
  assert.equal((await api(body)).status,409);
  const listed=await (await api()).json();assert.equal(listed.invitations.length,1);assert.ok(!JSON.stringify(listed).includes(code));assert.ok(!JSON.stringify(listed).includes(stored.code_hash));
  assert.equal((await api({action:'revoke-invitation',id:invitation.id},'teammate')).status,403);
});

test('latest teammate invitation survives history truncation and equal creation timestamps',async t=>{
  const f=fixture(t),api=management(f);
  const first=await (await api({action:'invite',email:'taylor@trantergrey.com',requestId:crypto.randomUUID()})).json();
  f.auth.prepare("UPDATE mcp_invitations SET created_at='2020-01-01T00:00:00.000Z' WHERE id=?").run(first.invitation.id);
  const insert=f.auth.prepare('INSERT INTO mcp_invitations(id,email,nickname,code_hash,created_at,expires_at) VALUES(?,?,?,?,?,?)');
  for(let i=0;i<201;i++) insert.run(crypto.randomUUID(),'other@trantergrey.com','Other','hash-'+i,'2026-12-07T00:00:00.000Z',2000000000);
  const tieId=crypto.randomUUID();
  insert.run(tieId,'OTHER@trantergrey.com','Other','tie','2026-12-07T00:00:00.000Z',2000000000);
  const listed=await (await api()).json();
  assert.equal(listed.invitations.length,200);
  assert.ok(!listed.invitations.some(row=>row.id===first.invitation.id));
  assert.equal(listed.latestInvitations.length,2);
  assert.equal(listed.latestInvitations.find(row=>row.email==='taylor@trantergrey.com').id,first.invitation.id);
  assert.equal(listed.latestInvitations.find(row=>row.nickname==='Other').id,tieId);
  assert.ok(!JSON.stringify(listed.latestInvitations).includes('code_hash'));
  const replacement=await (await api({action:'invite',email:'taylor@trantergrey.com',requestId:crypto.randomUUID()})).json();
  const after=await (await api()).json();
  assert.equal(after.latestInvitations.find(row=>row.email==='taylor@trantergrey.com').id,replacement.invitation.id);
  assert.equal(f.auth.prepare('SELECT revoked_at FROM mcp_invitations WHERE id=?').get(first.invitation.id).revoked_at,null);
});

test('TG refresh notice follows each authenticated teammate across tools and sessions', async t => {
  const f = fixture(t);
  async function connect(token) {
    const client = new Client({name:'notice-fixture',version:'1'});
    await client.connect(new StreamableHTTPClientTransport(new URL(f.env.MCP_ORIGIN+'/mcp'), {
      requestInit:{headers:{Authorization:'Bearer '+token.access}}, fetch:(url,opts)=>f.fetch(url,opts)
    }));
    t.after(()=>client.close());
    return client;
  }
  const owner = await connect(await f.token());
  const invitation = await (await management(f)({action:'invite',email:'taylor@trantergrey.com',requestId:crypto.randomUUID()})).json();
  const member = await connect(await f.token(invitation.code));
  const columns = {name:'list_deck_columns',arguments:{}};
  const notices = result => result.content.filter(block=>block.text?.includes('[Open ChatGPT Plugins](https://chatgpt.com/plugins), then click **Manage → TG → Refresh tools**'));
  await member.listTools();
  for (const meta of [{'tg/suppressReleaseNotice':true},{'openai/widgetSessionId':'test-widget'}]) {
    assert.equal(notices(await member.callTool({...columns,_meta:meta})).length,0);
  }
  assert.equal(f.auth.prepare('SELECT COUNT(*) n FROM mcp_refresh_notice_receipts').get().n,0);
  const results = await Promise.all([member.callTool(columns),member.callTool({name:'list_clients',arguments:{}})]);
  assert.equal(results.flatMap(notices).length,1);
  assert.equal(results[0].structuredContent.columns[0].id,'ideas');
  assert.equal(notices(await member.callTool(columns)).length,0);
  assert.equal(notices(await owner.callTool(columns)).length,1);
  const otherOwnerSession = await connect(await f.token());
  assert.equal(notices(await otherOwnerSession.callTool(columns)).length,0);
  f.auth.exec("UPDATE mcp_refresh_notice_receipts SET release_id='previous-release'");
  assert.equal(notices(await member.callTool(columns)).length,1);
  f.auth.exec('DROP TABLE mcp_refresh_notice_receipts');
  assert.equal((await owner.callTool(columns)).structuredContent.columns[0].id,'ideas');
});

test('teammate code is single-use, grants survive renewal, actions identify teammate, owner revokes independently',async t=>{
  const f=fixture(t),api=management(f),owner=await f.token();
  const invitation=await (await api({action:'invite',email:'taylor@trantergrey.com',requestId:crypto.randomUUID()})).json();
  const member=await f.token(invitation.code);
  const second=await f.grant(invitation.code);assert.equal((await second.approve()).status,403);
  const client=new Client({name:'member-test',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL(f.env.MCP_ORIGIN+'/mcp'),{requestInit:{headers:{Authorization:`Bearer ${member.access}`}},fetch:(url,opts)=>f.fetch(url,opts)}));t.after(()=>client.close());
  const call=(name,args)=>client.callTool({name,arguments:args});
  const card=await call('create_deck_card',{title:'Member campaign',columnSourceId:'ideas',requestId:crypto.randomUUID()});assert.equal(card.isError,undefined);
  const audit=f.db.prepare("SELECT actor_id FROM production_card_activity WHERE event_type='card_created'").get();assert.equal(audit.actor_id,'mcp-invitation:'+invitation.invitation.id);
  const comment=await call('add_deck_comment',{requestId:crypto.randomUUID(),cardId:card.structuredContent.id,body:'From teammate'});assert.equal(comment.structuredContent.data.authorName,'Taylor (MCP)');assert.equal(comment.structuredContent.data.authorEmail,'taylor@trantergrey.com');
  const todo=await call('create_client_item',{clientId:'bmw',kind:'todo',title:'Member todo',requestId:crypto.randomUUID()});assert.equal(todo.isError,undefined);assert.equal(f.db.prepare('SELECT actor FROM client_activity').get().actor,'Taylor (MCP)');
  const renewed=await f.form('/token',{grant_type:'refresh_token',refresh_token:member.refresh,client_id:member.grant.client_id});assert.equal(renewed.status,200);const tokens=await renewed.json();
  const before=await (await api()).json();assert.equal(before.invitations[0].connectionCount,1);assert.ok(before.invitations[0].lastUsedAt);
  await api({action:'revoke-invitation',id:invitation.invitation.id});
  assert.equal((await f.fetch('/mcp',{method:'POST',headers:{authorization:`Bearer ${tokens.access_token}`},body:'{}'})).status,401);
  assert.equal((await f.form('/token',{grant_type:'refresh_token',refresh_token:tokens.refresh_token,client_id:member.grant.client_id})).status,400);
  assert.equal((await f.form('/token',{grant_type:'refresh_token',refresh_token:owner.refresh,client_id:owner.grant.client_id})).status,200);
});

test('expired or revoked invitations cannot be redeemed; revoke after consent blocks code exchange',async t=>{
  const f=fixture(t),api=management(f);
  const create=async()=> (await api({action:'invite',email:'taylor@trantergrey.com',requestId:crypto.randomUUID()})).json();
  const expired=await create();f.auth.prepare('UPDATE mcp_invitations SET expires_at=0 WHERE id=?').run(expired.invitation.id);
  assert.equal((await (await f.grant(expired.code)).approve()).status,403);
  const revoked=await create();await api({action:'revoke-invitation',id:revoked.invitation.id});assert.equal((await (await f.grant(revoked.code)).approve()).status,403);
  const pending=await create(),g=await f.grant(pending.code);const approved=await g.approve();assert.equal(approved.status,303);
  await api({action:'revoke-invitation',id:pending.invitation.id});
  const exchange={grant_type:'authorization_code',code:new URL(approved.headers.get('location')).searchParams.get('code'),client_id:g.client_id,code_verifier:g.verifier,redirect_uri:g.parameters.redirect_uri,resource:g.parameters.resource};
  assert.equal((await f.form('/token',exchange)).status,400);
});

function sessionRequest(f, body, path='/api/internal/v1/client-hq', owner=true) {
  const email=owner?'tyler@trantergrey.com':'taylor@trantergrey.com';
  f.db.prepare('INSERT INTO admin_sessions VALUES(?,?,?,?)').run(crypto.randomUUID(),'unused',email,'2000');
  f.db.prepare('INSERT INTO admin_sessions VALUES(?,?,?,?)').run('shared-session','Taylor',email,'9999');
  return new Request('https://deck.test'+path,{method:body===undefined?'GET':'POST',headers:{cookie:'tg_admin=shared-session',origin:'https://deck.test','content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
}
test('HTTP and MCP share rich-note preservation, conflict checks, validation and deletion',async t=>{
  const f=fixture(t); const {access}=await f.token();
  const call=async(name,args)=>(await(await f.fetch('/mcp',{method:'POST',headers:{authorization:`Bearer ${access}`,'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})})).json()).result;
  const http=body=>clientHQApi({request:sessionRequest(f,body),env:f.env});
  const rich=JSON.stringify([{type:'paragraph',children:[{text:'Keep this formatting',bold:true}]}]);
  const create={workspace_id:'bmw',kind:'note',title:'Rich note',body:'',body_format:'html',body_json:rich,requestId:crypto.randomUUID()};
  const made=await http(create); assert.equal(made.status,200);const {data:{id}}=await made.json();
  const retry=await http(create);assert.equal(retry.status,200);assert.equal((await retry.json()).data.id,id);
  assert.equal((await http({...create,title:'Changed retry'})).status,409);
  let item=f.db.prepare('SELECT * FROM client_workspace_items WHERE id=?').get(id);
  assert.equal(item.body_json,rich);assert.match(item.body,/<strong>/);
  const stale=item.updated_at;
  const edited=await call('update_client_item',{clientId:'bmw',itemId:id,title:'MCP title',expectedUpdatedAt:stale});assert.equal(edited.isError,undefined);
  assert.equal((await http({workspace_id:'bmw',id,title:'stale website',expectedUpdatedAt:stale})).status,409);
  assert.equal((await http({workspace_id:'bmw',id,title:'missing version'})).status,428);
  item=f.db.prepare('SELECT * FROM client_workspace_items WHERE id=?').get(id);assert.equal(item.body_json,rich);
  const current=item.updated_at;
  assert.equal((await http({workspace_id:'bmw',id,expectedUpdatedAt:current,due_on:'2026-02-30'})).status,400);
  assert.equal((await http({workspace_id:'bmw',id,expectedUpdatedAt:current,assignee:'Nobody'})).status,400);
  // The normal website submits the full rich note including completed:0.
  assert.equal((await http({...item,title:'Website edit',expectedUpdatedAt:current})).status,200);
  const conflict=await call('update_client_item',{clientId:'bmw',itemId:id,title:'stale MCP',expectedUpdatedAt:current});assert.equal(conflict.isError,true);
  item=f.db.prepare('SELECT * FROM client_workspace_items WHERE id=?').get(id);assert.equal(item.title,'Website edit');assert.equal(item.body_json,rich);
  assert.equal((await http({workspace_id:'bmw',id,action:'delete',expectedUpdatedAt:stale})).status,409);
  assert.equal((await http({workspace_id:'bmw',id,action:'delete',expectedUpdatedAt:item.updated_at})).status,200);
  const noResurrection=await http(create);assert.equal(noResurrection.status,200);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM client_workspace_items').get().n,0);
});
test('admin UI shares item commands and failed audit rolls back REST creation',async t=>{
  const f=fixture(t);
  const args={workspace_id:'bmw',kind:'todo',title:'Contract',due_on:'2026-12-01',assignee:'Taylor',requestId:crypto.randomUUID()};
  const http=body=>clientHQAdmin({request:sessionRequest(f,body,'/api/admin/client-hq'),env:f.env});
  f.db.exec("CREATE TRIGGER fail_item_audit BEFORE INSERT ON client_activity BEGIN SELECT RAISE(ABORT,'private-error-payload'); END;");
  await assert.rejects(http(args)); assert.equal(f.db.prepare('SELECT COUNT(*) n FROM client_workspace_items').get().n,0);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM mcp_item_requests').get().n,0);
  f.db.exec('DROP TRIGGER fail_item_audit');const created=await http(args);assert.equal(created.status,200);const{id}=await created.json();
  let item=f.db.prepare('SELECT * FROM client_workspace_items WHERE id=?').get(id);
  f.db.exec('DELETE FROM admin_team_directory');
  const completed=await http({...item,completed:1,expectedUpdatedAt:item.updated_at});assert.equal(completed.status,200,'Historical assignment can be retained');
  item=f.db.prepare('SELECT * FROM client_workspace_items WHERE id=?').get(id);assert.equal(item.completed,1);assert.ok(item.completed_at);assert.equal(item.due_on,'2026-12-01');
});
test('global rate limiter blocks bursts, isolates actors, rolls windows and cleans expired storage',async t=>{
  const f=fixture(t);const dateNow=Date.now;let time=1800000000000;Date.now=()=>time;t.after(()=>{Date.now=dateNow;});
  const responses=await Promise.all(Array.from({length:7},()=>enforceRateLimit(f.env,'api','test','actor-a',3)));
  assert.equal(responses.filter(Boolean).length,4);assert.equal(responses.find(Boolean).status,429);assert.equal(responses.find(Boolean).headers.get('retry-after'),'60');
  assert.equal(await enforceRateLimit(f.env,'api','test','actor-b',3),null);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM integration_events WHERE category='rate_limited'").get().n,1);
  assert.ok(!JSON.stringify(f.db.prepare('SELECT * FROM integration_rate_limits').all()).includes('actor-a'));
  time+=60000;assert.equal(await enforceRateLimit(f.env,'api','test','actor-a',3),null);
  time+=31*86400000;await cleanupIntegrationHealth(f.env);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM integration_rate_limits').get().n,0);
});
test('MCP limits public registration and authenticated requests without changing tool permissions',async t=>{
  const f=fixture(t);const {access}=await f.token();
  for(let i=1;i<20;i++)assert.equal((await f.fetch('/register',{method:'POST',body:JSON.stringify({redirect_uris:['https://chatgpt.com/connector_platform_oauth_redirect']})})).status,201);
  const denied=await f.fetch('/register',{method:'POST',body:'{}'});assert.equal(denied.status,429);assert.ok(Number(denied.headers.get('retry-after'))>0);
  await enforceRateLimit(f.env,'mcp','authenticated','chatgpt-personal-mcp',300);
  f.db.exec('UPDATE integration_rate_limits SET hits=300');
  const blocked=await f.fetch('/mcp',{method:'POST',headers:{authorization:`Bearer ${access}`},body:'{}'});assert.equal(blocked.status,429);
});
test('API middleware monitors caught and uncaught failures without recording secrets',async t=>{
  const f=fixture(t);const request=sessionRequest(f,undefined,'/api/internal/v1/cards/private-client-name?code=SECRET');
  const run=next=>integrationRequest({request,env:f.env,next});
  const response=await run(async()=>{throw new Error('SECRET token=TOPSECRET');});assert.equal(response.status,503);assert.ok(response.headers.get('x-request-id'));
  const handled=await run(async()=>Response.json({error:'SECRET database details'},{status:502}));assert.equal(handled.status,502);assert.ok(!(await handled.text()).includes('SECRET'));
  const events=f.db.prepare('SELECT * FROM integration_events').all();assert.equal(events.length,2);assert.equal(events[0].operation,'cards/detail');assert.ok(!JSON.stringify(events).includes('SECRET'));assert.ok(!JSON.stringify(events).includes('private-client-name'));
  const invalid=await run(async()=>Response.json({error:'Bad input'},{status:400}));assert.equal(invalid.status,400);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM integration_events').get().n,2);
  f.db.exec('DROP TABLE integration_rate_limits');const failClosed=await run(async()=>Response.json({ok:true}));assert.equal(failClosed.status,503);
});
test('monitoring catches MCP HTTP-200 tool failures and is owner-only',async t=>{
  const f=fixture(t);const{access}=await f.token();
  f.db.exec("CREATE TRIGGER fail_audit_health BEFORE INSERT ON production_card_activity BEGIN SELECT RAISE(ABORT,'SECRET'); END;");
  const response=await f.fetch('/mcp',{method:'POST',headers:{authorization:`Bearer ${access}`,'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'create_deck_card',arguments:{title:'secret title',columnSourceId:'ideas',requestId:crypto.randomUUID()}}})});assert.equal(response.status,200);assert.equal((await response.json()).result.isError,true);
  const event=f.db.prepare('SELECT * FROM integration_events').get();assert.equal(event.operation,'create_deck_card');assert.ok(!JSON.stringify(event).includes('secret title'));
  assert.equal((await healthApi({request:new Request('https://deck.test/api/admin/integration-health'),env:f.env})).status,401);
  assert.equal((await healthApi({request:sessionRequest(f,undefined,'/api/admin/integration-health',false),env:f.env})).status,403);
  f.db.exec('DELETE FROM admin_sessions');const read=await healthApi({request:sessionRequest(f,undefined,'/api/admin/integration-health'),env:f.env});assert.equal(read.status,200);assert.equal((await read.json()).events.length,1);
});

test('comment reader merges imported/local pages, excludes deleted records and isolates cards',async t=>{
  const f=fixture(t);const{access}=await f.token();
  const call=async(name,args)=>(await(await f.fetch('/mcp',{method:'POST',headers:{authorization:`Bearer ${access}`,'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})})).json()).result;
  const created=await call('create_deck_card',{title:'Comment test',columnSourceId:'ideas',requestId:crypto.randomUUID()});const cardId=created.structuredContent.id;
  const source=f.db.prepare('SELECT source_id FROM production_cards WHERE id=?').get(cardId).source_id;
  const local=(id,html,json=null,deleted=null)=>f.db.prepare('INSERT INTO production_local_comments(id,card_source_id,body_html,body_json,author_name,created_at,deleted_at) VALUES(?,?,?,?,?,?,?)').run(id,source,html,json,'Taylor','2026-11-22T12:00:00Z',deleted);
  const group=[{type:'mux-asset',assetId:'group-not-an-asset',itemKind:'ratio-group',href:'/watch/campaign',media:[{id:'assetOne',playerUrl:'https://player.mux.com/playOne?token=secret'},{id:'assetTwo',playerUrl:'https://player.mux.com/playTwo'}],children:[{text:''}]}];
  local('same','<p>Group review</p>',JSON.stringify(group));
  local('z','<p>Second local</p>');local('deleted','<p>Deleted secret</p>',null,'now');
  f.db.prepare('INSERT INTO production_comments(source_id,card_source_id,body_html,author_json,created_at,source_json,imported_at) VALUES(?,?,?,?,?,?,?)').run('same',source,'<p>Imported review &amp; notes</p><iframe src="https://player.mux.com/oldPlayback?token=hidden"></iframe>','{"name":"Imported Author"}','2026-11-22T12:00:00Z','{}','now');
  f.db.prepare('INSERT INTO mux_library_snapshot_state VALUES(?,?,?)').run('library','refresh','now');
  f.db.prepare('INSERT INTO mux_library_assets VALUES(?,?,?,?)').run('oldAsset','refresh',JSON.stringify({id:'oldAsset',playbackId:'oldPlayback'}),'now');
  let cursor,all=[];
  do {const page=await call('get_deck_card_comments',{cardId,limit:1,...(cursor?{cursor}:{})});assert.equal(page.isError,undefined);all.push(...page.structuredContent.data);cursor=page.structuredContent.meta.nextCursor;}while(cursor);
  assert.equal(all.length,3);assert.equal(new Set(all.map(c=>c.id)).size,3);assert.ok(!JSON.stringify(all).includes('Deleted secret'));
  const imported=all.find(c=>c.source==='imported');assert.equal(imported.authorName,'Imported Author');assert.deepEqual(imported.assetIds,['oldAsset']);assert.equal(imported.text,'Imported review & notes');assert.ok(!JSON.stringify(imported.mediaLinks).includes('token='));
  const grouped=all.find(c=>c.id==='local:same');assert.deepEqual(grouped.assetIds,['assetOne','assetTwo']);assert.ok(!grouped.assetIds.includes('group-not-an-asset'));assert.deepEqual(grouped.unresolvedPlaybackIds,['playOne','playTwo']);assert.deepEqual(grouped.watchLinks,['https://trantergrey.com/watch/campaign']);
  const page=await call('get_deck_card_comments',{cardId,limit:1});
  const other=(await call('create_deck_card',{title:'Other',columnSourceId:'ideas',requestId:crypto.randomUUID()})).structuredContent.id;
  assert.equal((await call('get_deck_card_comments',{cardId:other,cursor:page.structuredContent.meta.nextCursor})).isError,true);
  assert.deepEqual((await call('get_deck_card_comments',{cardId:other})).structuredContent.data,[]);
  const http=(headers={},query='')=>readComments({request:new Request('https://deck.test/api/internal/v1/cards/'+cardId+'/comments'+query,{headers}),env:f.env,params:{id:cardId}});
  assert.equal((await http()).status,401);
  const credentialId=crypto.randomUUID(), credential=`tg_${credentialId}_${'x'.repeat(32)}`;
  const digest=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(credential))).toString('hex');
  f.db.prepare('INSERT INTO api_integration_credentials(id,name,secret_hash,scopes_json,created_at) VALUES(?,?,?,?,?)').run(credentialId,'Comment reader',digest,'["cards:write"]','now');
  assert.equal((await http({authorization:`Bearer ${credential}`})).status,403);
  f.db.prepare('UPDATE api_integration_credentials SET scopes_json=? WHERE id=?').run('["cards:read"]',credentialId);
  assert.equal((await http({authorization:`Bearer ${credential}`})).status,200);
  f.db.prepare('UPDATE api_integration_credentials SET revoked_at=? WHERE id=?').run('now',credentialId);
  assert.equal((await http({authorization:`Bearer ${credential}`})).status,401);
  sessionRequest(f,undefined);
  assert.equal((await http({cookie:'tg_admin=shared-session'},'?limit=0')).status,400);
  assert.equal((await http({cookie:'tg_admin=shared-session'},'?cursor=garbage')).status,400);
  const rest=await http({cookie:'tg_admin=shared-session'});assert.equal(rest.status,200);assert.deepEqual((await rest.json()).data,all);
  f.db.prepare('UPDATE production_card_overrides SET deleted_at=? WHERE card_source_id=?').run('now',source);
  assert.equal((await http({cookie:'tg_admin=shared-session'})).status,404);
});
test('comment extraction flags malformed content and never guesses IDs from text, titles or hostile URLs',async t=>{
  const f=fixture(t);f.db.prepare("INSERT INTO production_cards(id,source_id,title,column_source_id,source_json,imported_at) VALUES(?,?,?,?,'{}','now')").run('card','source','Card','ideas');
  f.db.prepare('INSERT INTO production_local_comments(id,card_source_id,body_html,body_json,author_name,created_at) VALUES(?,?,?,?,?,?)').run('malformed','source','<p>assetLooksReal is just text</p><script>https://player.mux.com/scriptOnly</script><iframe src="https://player.mux.com.evil.test/fake"></iframe><a href="https://trantergrey.com.evil.test/watch/fake">Fake</a><a href="/watch/u/a-project">Real project link</a><video src="https://stream.mux.com/unknownPlayback.m3u8?token=secret"></video>','{broken','Taylor','2026-11-22');
  const request=sessionRequest(f,undefined,'/api/internal/v1/cards/card/comments');
  const response=await readComments({request,env:f.env,params:{id:'card'}});assert.equal(response.status,200);
  const{data:[comment]}=await response.json();assert.deepEqual(comment.assetIds,[]);assert.deepEqual(comment.playbackIds,['unknownPlayback']);assert.deepEqual(comment.unresolvedPlaybackIds,['unknownPlayback']);assert.deepEqual(comment.warnings,['invalid_structured_content']);assert.deepEqual(comment.watchLinks,['https://trantergrey.com/watch/u/a-project']);assert.ok(!comment.text.includes('scriptOnly'));assert.ok(!JSON.stringify(comment).includes('?token='));
  f.db.prepare('UPDATE production_local_comments SET body_html=?,body_json=NULL').run('x'.repeat(200001));
  const large=await readComments({request,env:f.env,params:{id:'card'}});const entry=(await large.json()).data[0];assert.ok(entry.warnings.includes('comment_content_truncated'));assert.ok(entry.warnings.includes('comment_text_truncated'));assert.equal(entry.text.length,50000);
});

const eventSecret='whsec_'+Buffer.alloc(32,7).toString('base64');
const subscriptionParams=(url='https://chatgpt.com/backend-api/mcp-events/test')=>({name:'mux.asset.ready',arguments:{},delivery:{mode:'webhook',url,secret:eventSecret}});
const readyEvent=(asset='newAsset')=>({id:crypto.randomUUID(),created_at:new Date().toISOString(),data:{id:asset}});
async function eventClient(f) {
  const token=await f.token();
  const rpc=async(method,params)=>{
    const r=await f.fetch('/mcp',{method:'POST',headers:{authorization:`Bearer ${token.access}`,'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,...(params?{params}:{})})});
    return r.json();
  };
  return {rpc,token};
}
function receiver(t,handler=()=>new Response(null,{status:204})) {
  const previous=globalThis.fetch, calls=[];
  globalThis.fetch=async(url,init)=>{
    assert.ok(['chatgpt.com','connectors.api.openai.com'].includes(new URL(url).hostname));assert.equal(init.redirect,'manual');
    const body=JSON.parse(init.body);calls.push({url,init,body});
    if(body.type==='verification')return Response.json({challenge:body.challenge});
    return handler(url,init,body);
  };
  t.after(()=>{globalThis.fetch=previous;});return calls;
}
async function validEventSignature(call,secret=eventSecret) {
  const h=call.init.headers;
  const key=await crypto.subtle.importKey('raw',Buffer.from(secret.slice(6),'base64'),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  const message=`${h['webhook-id']}.${h['webhook-timestamp']}.${call.init.body}`;
  for(const signed of h['webhook-signature'].split(' ')) if(await crypto.subtle.verify('HMAC',key,Buffer.from(signed.slice(3),'base64'),new TextEncoder().encode(message)))return true;
  return false;
}
test('MCP advertises an event and authenticates discovery, subscription and unsubscribe',async t=>{
  const f=fixture(t),{rpc}=await eventClient(f),calls=receiver(t);
  const init=await rpc('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'events-test',version:'1'}});
  assert.deepEqual(init.result.capabilities.events,{});
  const list=await rpc('events/list',{});assert.equal(list.result.events[0].name,'mux.asset.ready');assert.equal(list.result.events[0].inputSchema.additionalProperties,false);
  const anonymous=await f.fetch('/mcp',{method:'POST',body:JSON.stringify({jsonrpc:'2.0',id:1,method:'events/list'})});assert.equal(anonymous.status,401);
  const first=await rpc('events/subscribe',subscriptionParams());assert.ok(first.result?.id,JSON.stringify(first));assert.equal(first.result.cursor,null);
  assert.equal(calls.length,1);assert.equal(calls[0].body.type,'verification');assert.ok(await validEventSignature(calls[0]));
  const repeated=await rpc('events/subscribe',subscriptionParams());assert.equal(repeated.result.id,first.result.id);assert.equal(calls.length,1,'Verified callbacks are briefly cached');
  assert.equal(f.auth.prepare('SELECT COUNT(*) n FROM mcp_event_subscriptions').get().n,1);
  const {secret,...delivery}=subscriptionParams().delivery;
  const stop={name:'mux.asset.ready',arguments:{},delivery};
  assert.deepEqual((await rpc('events/unsubscribe',stop)).result,{});assert.deepEqual((await rpc('events/unsubscribe',stop)).result,{});
  assert.equal(f.auth.prepare('SELECT COUNT(*) n FROM mcp_event_subscriptions').get().n,0);
});
test('event callbacks reject SSRF targets, invalid keys, filters and failed challenge responses',async t=>{
  const f=fixture(t),{rpc}=await eventClient(f),calls=receiver(t);
  for(const url of ['http://chatgpt.com/callback','https://127.0.0.1/callback','https://chatgpt.com.evil.test/callback','https://chatgpt.com@localhost/callback','https://chatgpt.com:8443/callback','https://chatgpt.com/callback#fragment'])assert.equal((await rpc('events/subscribe',subscriptionParams(url))).error.code,-32602);
  assert.equal((await rpc('events/subscribe',{...subscriptionParams(),arguments:{client:'BMW'}})).error.code,-32602);
  assert.equal((await rpc('events/subscribe',{...subscriptionParams(),cursor:'old-event'})).error.code,-32602);
  for(const secret of ['weak','whsec_YQ==','whsec_'+'a'.repeat(99)])assert.equal((await rpc('events/subscribe',{...subscriptionParams(),delivery:{...subscriptionParams().delivery,secret}})).error.code,-32602);
  assert.equal(calls.length,0);
  for(const response of [()=>Response.json({challenge:'wrong'}),()=>new Response(null,{status:302,headers:{location:'https://127.0.0.1'}}),()=>new Response('x'.repeat(5000))]) {
    globalThis.fetch=async()=>response();assert.equal((await rpc('events/subscribe',subscriptionParams())).error.code,-32015);
  }
  assert.equal(f.auth.prepare('SELECT COUNT(*) n FROM mcp_event_subscriptions').get().n,0);
  assert.ok(!JSON.stringify(f.db.prepare('SELECT * FROM integration_events').all()).includes(eventSecret));
});
test('ready-event fan-out is atomic, deduplicated per asset, future-only and immediately due',async t=>{
  const f=fixture(t),{rpc}=await eventClient(f),calls=receiver(t);
  await enqueueMuxReady(f.env,readyEvent('beforeSubscription'));
  await rpc('events/subscribe',subscriptionParams());
  const event=readyEvent();await enqueueMuxReady(f.env,event);await enqueueMuxReady(f.env,event);await enqueueMuxReady(f.env,readyEvent());
  assert.equal(f.auth.prepare('SELECT COUNT(*) n FROM mcp_event_deliveries').get().n,1);
  assert.ok(f.auth.prepare('SELECT next_attempt FROM mcp_event_deliveries').get().next_attempt<=Date.now()/1000);
  await Promise.all([deliverEvents(f.env),deliverEvents(f.env)]);
  const received=calls.filter(c=>!c.body.type);assert.equal(received.length,1);assert.ok(await validEventSignature(received[0]));
  assert.deepEqual(received[0].body.data,{assetId:'newAsset'});assert.equal(received[0].body.cursor,null);assert.equal(received[0].init.headers['webhook-id'],received[0].body.eventId);
  await enqueueMuxReady(f.env,event);await deliverEvents(f.env);assert.equal(calls.filter(c=>!c.body.type).length,1);
  f.auth.exec("CREATE TRIGGER fail_fanout BEFORE INSERT ON mcp_event_deliveries BEGIN SELECT RAISE(ABORT,'private-db-message'); END;");
  await assert.rejects(enqueueMuxReady(f.env,readyEvent('rollback')));assert.equal(f.auth.prepare("SELECT COUNT(*) n FROM mcp_mux_events WHERE asset_id='rollback'").get().n,0);
});
test('event retries preserve identity, recover leases and stop at bounded attempts or permanent rejection',async t=>{
  const f=fixture(t),{rpc}=await eventClient(f);let status=503;const calls=receiver(t,()=>new Response(null,{status}));
  await rpc('events/subscribe',subscriptionParams());await enqueueMuxReady(f.env,readyEvent());await deliverEvents(f.env);
  let row=f.auth.prepare('SELECT * FROM mcp_event_deliveries').get();assert.equal(row.state,'pending');assert.equal(row.attempts,1);assert.ok(row.next_attempt>Date.now()/1000);
  await deliverEvents(f.env);assert.equal(calls.filter(c=>!c.body.type).length,1);
  f.auth.exec('UPDATE mcp_event_deliveries SET next_attempt=0,lease_until=0');status=204;await deliverEvents(f.env);
  const delivered=calls.filter(c=>!c.body.type);assert.equal(delivered.length,2);assert.equal(delivered[0].body.eventId,delivered[1].body.eventId);assert.ok(await validEventSignature(delivered[1]));
  await enqueueMuxReady(f.env,readyEvent('exhaust'));f.auth.exec("UPDATE mcp_event_deliveries SET attempts=9,lease_until=1 WHERE state='pending'");status=503;await deliverEvents(f.env);
  assert.equal(f.auth.prepare("SELECT state FROM mcp_event_deliveries WHERE attempts=10").get().state,'failed');
  await enqueueMuxReady(f.env,readyEvent('oversized'));status=413;await deliverEvents(f.env);assert.equal(f.auth.prepare("SELECT COUNT(*) n FROM mcp_event_deliveries WHERE state='failed'").get().n,2);
  await enqueueMuxReady(f.env,readyEvent('gone'));status=410;await deliverEvents(f.env);assert.equal(f.auth.prepare('SELECT COUNT(*) n FROM mcp_event_subscriptions').get().n,0);assert.equal(f.auth.prepare('SELECT COUNT(*) n FROM mcp_event_deliveries').get().n,0);
});
test('subscription expiry, rotation and isolation survive new requests and connection revocation',async t=>{
  const f=fixture(t),a=await eventClient(f),b=await eventClient(f),calls=receiver(t);
  const sub=await a.rpc('events/subscribe',{...subscriptionParams(),ttlMs:120000});assert.ok(Date.parse(sub.result.refreshBefore)<=Date.now()+120000);
  await b.rpc('events/unsubscribe',subscriptionParams());assert.equal(f.auth.prepare('SELECT COUNT(*) n FROM mcp_event_subscriptions').get().n,1,'Other OAuth families cannot unsubscribe');
  const rotated='whsec_'+Buffer.alloc(32,9).toString('base64');
  const refresh=await a.rpc('events/subscribe',{...subscriptionParams(),ttlMs:null,delivery:{...subscriptionParams().delivery,secret:rotated}});assert.equal(refresh.result.id,sub.result.id);assert.ok(refresh.result.refreshBefore);
  await enqueueMuxReady(f.env,readyEvent());await deliverEvents(f.env);const event=calls.find(c=>!c.body.type);assert.ok(await validEventSignature(event));assert.ok(await validEventSignature(event,rotated));
  await enqueueMuxReady(f.env,readyEvent('pending'));await f.form('/revoke',{token:a.token.refresh,client_id:a.token.grant.client_id});await deliverEvents(f.env);assert.equal(calls.filter(c=>!c.body.type).length,1);
  await b.rpc('events/subscribe',subscriptionParams());await enqueueMuxReady(f.env,readyEvent('expires'));f.auth.exec('UPDATE mcp_event_subscriptions SET expires_at=0');await deliverEvents(f.env);assert.equal(calls.filter(c=>!c.body.type).length,1);
});
test('event errors are redacted and subscription quotas are enforced',async t=>{
  const f=fixture(t),{rpc}=await eventClient(f);receiver(t);
  for(let i=0;i<10;i++)assert.ok((await rpc('events/subscribe',subscriptionParams('https://chatgpt.com/callback/'+i))).result);
  assert.ok((await rpc('events/subscribe',subscriptionParams('https://chatgpt.com/callback/extra'))).error);
  f.auth.exec("CREATE TRIGGER fail_subscription BEFORE INSERT ON mcp_event_subscriptions BEGIN SELECT RAISE(ABORT,'PRIVATE DATABASE TOKEN'); END;");
  const error=await rpc('events/subscribe',subscriptionParams('https://chatgpt.com/callback/0'));assert.equal(error.error.code,-32603);assert.ok(!JSON.stringify(error).includes('PRIVATE'));
});

test('Mux webhook verifies bounded signed input and persists only ready events before acknowledgment',async t=>{
  const f=fixture(t);f.env.MUX_WEBHOOK_SIGNING_SECRET='fixture-mux-secret';
  f.db.exec('CREATE TABLE mux_library_browse_state(id TEXT,refreshed_at TEXT)');
  const tasks=[];const call=async(body,options={})=>{
    const timestamp=options.timestamp??Math.floor(Date.now()/1000);
    const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(f.env.MUX_WEBHOOK_SIGNING_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
    const sig=Buffer.from(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(`${timestamp}.${body}`))).toString('hex');
    const result=await muxWebhook({request:new Request('https://deck.test/api/webhooks/mux',{method:'POST',headers:{'mux-signature':`t=${timestamp},v1=${options.bad?'bad':sig}`},body}),env:f.env,waitUntil:p=>tasks.push(p)});
    await Promise.all(tasks.splice(0));return result;
  };
  const event={type:'video.asset.ready',...readyEvent()};
  assert.equal((await call(JSON.stringify(event),{bad:true})).status,401);
  assert.equal((await call(JSON.stringify(event),{timestamp:1})).status,401);
  assert.equal((await call('bad-json')).status,400);
  assert.equal((await call('x'.repeat(1048577))).status,413);
  assert.equal((await call(JSON.stringify({type:'video.asset.ready',data:{id:'bad id'}}))).status,400);
  assert.equal((await call(JSON.stringify({type:'video.asset.deleted',data:{id:'bad id'}}))).status,400);
  assert.equal((await call(JSON.stringify({type:'video.asset.deleted',data:{id:'deletedAsset'}}))).status,200);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM mux_asset_deletions WHERE asset_id='deletedAsset'").get().n,1);
  assert.equal((await call(JSON.stringify({type:'video.upload.created'}))).status,200);
  assert.equal(f.auth.prepare('SELECT COUNT(*) n FROM mcp_mux_events').get().n,0);
  assert.equal((await call(JSON.stringify(event))).status,200);assert.equal((await call(JSON.stringify(event))).status,200);
  assert.equal(f.auth.prepare('SELECT COUNT(*) n FROM mcp_mux_events').get().n,1);
  f.auth.exec("CREATE TRIGGER webhook_storage_failure BEFORE INSERT ON mcp_mux_events BEGIN SELECT RAISE(ABORT,'PRIVATE'); END;");
  const failure=await call(JSON.stringify({type:'video.asset.ready',...readyEvent('storageFailure')}));assert.equal(failure.status,503);assert.ok(!(await failure.text()).includes('PRIVATE'));
});
test('invitation revocation stops event delivery even while its OAuth session exists',async t=>{
  const f=fixture(t);const{rpc,token}=await eventClient(f),calls=receiver(t);
  await rpc('events/subscribe',subscriptionParams());
  const invitation='fixture-invitation';f.auth.prepare('INSERT INTO mcp_invitations(id,email,nickname,code_hash,created_at,expires_at,redeemed_at) VALUES(?,?,?,?,?,?,?)').run(invitation,'fixture@example.test','Fixture','unused','now',253402300799,'now');
  f.auth.prepare("UPDATE oauth_records SET data=json_set(data,'$.invitationId',?) WHERE kind='session'").run(invitation);
  await enqueueMuxReady(f.env,readyEvent());f.auth.prepare('UPDATE mcp_invitations SET revoked_at=? WHERE id=?').run('now',invitation);
  await deliverEvents(f.env);assert.equal(calls.filter(c=>!c.body.type).length,0);assert.equal(f.auth.prepare('SELECT COUNT(*) n FROM mcp_event_subscriptions').get().n,0);
});

const notifications=await import(pathToFileURL(join(temp,'functions/_lib/notifications.mjs')));
const {onRequest:inboxApi}=await import(pathToFileURL(join(temp,'functions/api/admin/inbox.mjs')));
const {onRequest:notificationsApi}=await import(pathToFileURL(join(temp,'functions/api/internal/v1/notifications.mjs')));
const sender={type:'integration',id:'sender',name:'Sender',email:null,scopes:new Set(['notifications:send'])};
const notificationInput=()=>({requestId:crypto.randomUUID(),recipients:['taylor@trantergrey.com'],title:'Check video',body:'Please review this match.',href:'/app/deck?card=one'});
function inboxSession(f,email='taylor@trantergrey.com') {
 const id=crypto.randomUUID();f.db.prepare('INSERT INTO admin_sessions VALUES(?,?,?,?)').run(id,'Taylor',email,new Date(Date.now()+86400000).toISOString());
 return {id,call:(body,query='',origin='https://deck.test')=>inboxApi({env:f.env,request:new Request('https://deck.test/api/admin/inbox'+query,{headers:{cookie:`tg_admin=${id}`,origin,'Content-Type':'application/json'},...(body?{method:'POST',body:JSON.stringify(body)}:{})})})};
}
async function pushKeys(f){const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);const jwk=await crypto.subtle.exportKey('jwk',pair.privateKey);f.env.PUSH_VAPID_PUBLIC_KEY=Buffer.from(await crypto.subtle.exportKey('raw',pair.publicKey)).toString('base64url');f.env.PUSH_VAPID_PRIVATE_KEY=jwk.d;
 const device=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);return {endpoint:'https://web.push.apple.com/test-'+crypto.randomUUID(),keys:{p256dh:Buffer.from(await crypto.subtle.exportKey('raw',device.publicKey)).toString('base64url'),auth:Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url')}};
}
test('notifications are atomic, deduplicated concurrently, reject changed retries and validate recipients/links',async t=>{
 const f=fixture(t),input=notificationInput();
 await Promise.all([notifications.sendNotification(f.env,sender,input),notifications.sendNotification(f.env,sender,input)]);
 assert.equal(f.db.prepare('SELECT count(*) n FROM team_notifications').get().n,1);assert.equal(f.db.prepare('SELECT count(*) n FROM notification_requests').get().n,1);
 await assert.rejects(()=>notifications.sendNotification(f.env,sender,{...input,title:'changed'}),e=>e.status===409);
 for(const href of ['https://evil.test','//evil.test','/app/../admin','/app/\\evil.test','javascript:alert(1)'])await assert.rejects(()=>notifications.sendNotification(f.env,sender,{...notificationInput(),href}));
 await assert.rejects(()=>notifications.sendNotification(f.env,sender,{...notificationInput(),recipients:['unknown@trantergrey.com']}));
 assert.equal(f.db.prepare('SELECT count(*) n FROM team_notifications').get().n,1);
 f.db.exec(`CREATE TRIGGER fail_notification BEFORE INSERT ON team_notifications BEGIN SELECT RAISE(ABORT,'fixture failure'); END;`);
 await assert.rejects(()=>notifications.sendNotification(f.env,sender,notificationInput()));assert.equal(f.db.prepare('SELECT count(*) n FROM notification_requests').get().n,1);
});
test('inbox isolates users, protects writes, paginates and preserves read status on retry',async t=>{
 const f=fixture(t),a=inboxSession(f),b=inboxSession(f,'other@trantergrey.com');f.db.prepare('INSERT INTO admin_team_directory VALUES(?,?)').run('Other','other@trantergrey.com');
 const input=notificationInput();const saved=await notifications.sendNotification(f.env,sender,input);await notifications.sendNotification(f.env,sender,notificationInput());const id=saved.notifications[0].id;
 assert.equal((await a.call({action:'read',id},'','https://evil.test')).status,403);
 await b.call({action:'read',id});assert.equal(f.db.prepare('SELECT read_at FROM team_notifications WHERE id=?').get(id).read_at,null);
 assert.equal((await (await b.call()).json()).data.items.length,0);
 const first=(await (await a.call(undefined,'?limit=1')).json()).data;assert.ok(first.nextCursor);const second=(await (await a.call(undefined,'?limit=1&cursor='+encodeURIComponent(first.nextCursor))).json()).data;assert.notEqual(first.items[0].id,second.items[0].id);
 await a.call({action:'read',id});await notifications.sendNotification(f.env,sender,input);assert.ok(f.db.prepare('SELECT read_at FROM team_notifications WHERE id=?').get(id).read_at);
 assert.equal((await (await a.call()).json()).data.unread,1);
 const unauth=await inboxApi({env:f.env,request:new Request('https://deck.test/api/admin/inbox')});assert.equal(unauth.status,401);
});
test('push subscriptions validate targets and keys, and device opt-out removes queued jobs',async t=>{
 const f=fixture(t),session=inboxSession(f),sub=await pushKeys(f);
 for(const endpoint of ['https://127.0.0.1/test','http://web.push.apple.com/test','https://web.push.apple.com.evil.test/test','https://web.push.apple.com:999/test'])assert.equal((await session.call({action:'subscribe',subscription:{...sub,endpoint}})).status,400);
 assert.equal((await session.call({action:'subscribe',subscription:{...sub,keys:{...sub.keys,p256dh:'A'.repeat(87)}}})).status,400);
 assert.equal((await session.call({action:'subscribe',subscription:sub})).status,200);
 await notifications.sendNotification(f.env,sender,notificationInput());assert.equal(f.db.prepare('SELECT count(*) n FROM notification_push_jobs').get().n,1);
 assert.equal((await session.call({action:'unsubscribe',endpoint:sub.endpoint})).status,200);assert.equal(f.db.prepare('SELECT count(*) n FROM notification_push_jobs').get().n,0);
 assert.equal(f.db.prepare('SELECT count(*) n FROM team_notifications').get().n,1);
});
test('push uses encrypted payloads, retries transient failures, removes expired subscriptions and skips logged-out devices',async t=>{
 const f=fixture(t),session=inboxSession(f),sub=await pushKeys(f);await session.call({action:'subscribe',subscription:sub});
 await notifications.sendNotification(f.env,sender,notificationInput());let calls=0;const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
 globalThis.fetch=async(url,options)=>{calls++;assert.equal(url,sub.endpoint);assert.equal(options.redirect,'manual');assert.ok(options.headers);const headers=new Headers(options.headers);assert.equal(headers.get('content-encoding'),'aes128gcm');assert.match(headers.get('authorization'),/^vapid /);assert.ok(!Buffer.from(options.body).includes(Buffer.from('Check video')));return new Response(null,{status:calls===1?503:201});};
 await notifications.deliverNotificationPush(f.env);assert.equal(f.db.prepare('SELECT status FROM notification_push_jobs').get().status,'pending');
 f.db.exec('UPDATE notification_push_jobs SET next_attempt=0');await Promise.all([notifications.deliverNotificationPush(f.env),notifications.deliverNotificationPush(f.env)]);assert.equal(calls,2);assert.equal(f.db.prepare('SELECT status FROM notification_push_jobs').get().status,'accepted');
 await notifications.sendNotification(f.env,sender,notificationInput());globalThis.fetch=async()=>new Response(null,{status:410});await notifications.deliverNotificationPush(f.env);assert.equal(f.db.prepare('SELECT count(*) n FROM push_subscriptions').get().n,0);
 await session.call({action:'subscribe',subscription:sub});await notifications.sendNotification(f.env,sender,notificationInput());f.db.prepare('DELETE FROM admin_sessions WHERE id=?').run(session.id);globalThis.fetch=async()=>{assert.fail('Revoked session must not receive push');};await notifications.deliverNotificationPush(f.env);assert.equal(f.db.prepare("SELECT count(*) n FROM notification_push_jobs WHERE status='skipped'").get().n,1);
});
test('notification tools require explicit consent and refresh retains the original scope',async t=>{
 const f=fixture(t);
 async function connect(token){const c=new Client({name:'notification-test',version:'1'});await c.connect(new StreamableHTTPClientTransport(new URL(f.env.MCP_ORIGIN+'/mcp'),{requestInit:{headers:{Authorization:`Bearer ${token.access}`}},fetch:(url,options)=>f.fetch(url,options)}));t.after(()=>c.close());return c;}
 const old=await f.token();const oldClient=await connect(old);assert.equal((await oldClient.callTool({name:'list_notification_recipients',arguments:{}})).isError,true);
 const newToken=await f.token(undefined,'tg:personal notifications:send');const c=await connect(newToken);assert.equal((await c.callTool({name:'list_notification_recipients',arguments:{}})).structuredContent.recipients.length,1);
 const input=notificationInput();assert.equal((await c.callTool({name:'send_team_notification',arguments:input})).structuredContent.saved,true);
 assert.equal((await c.callTool({name:'send_team_notification',arguments:input})).structuredContent.saved,true);
 const renewed=await f.form('/token',{grant_type:'refresh_token',refresh_token:newToken.refresh,client_id:newToken.grant.client_id,resource:f.env.MCP_ORIGIN+'/mcp'});assert.equal((await renewed.json()).scope,'tg:personal notifications:send');
 const oldRenew=await f.form('/token',{grant_type:'refresh_token',refresh_token:old.refresh,client_id:old.grant.client_id,resource:f.env.MCP_ORIGIN+'/mcp'});assert.equal((await oldRenew.json()).scope,'tg:personal');
 assert.equal(f.db.prepare('SELECT count(*) n FROM team_notifications').get().n,1);
});
test('notification REST endpoint rejects anonymous and legacy broad-token callers',async t=>{
 const f=fixture(t);f.env.PRODUCTION_API_TOKEN='legacy-token';
 const call=headers=>notificationsApi({env:f.env,request:new Request('https://deck.test/api/internal/v1/notifications',{headers})});
 assert.equal((await call({})).status,401);assert.equal((await call({authorization:'Bearer legacy-token'})).status,403);
});

test('notification REST credential scopes, payload bounds, send limits and retry exceptions',async t=>{
 const f=fixture(t),id=crypto.randomUUID(),token=`tg_${id}_${'x'.repeat(32)}`;
 const secret=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))).toString('hex');
 f.db.prepare('INSERT INTO api_integration_credentials(id,name,secret_hash,scopes_json,created_at) VALUES(?,?,?,?,?)').run(id,'Test notifier',secret,'["notifications:send"]','now');
 const call=body=>notificationsApi({env:f.env,request:new Request('https://deck.test/api/internal/v1/notifications',{method:body?'POST':'GET',headers:{authorization:`Bearer ${token}`,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})})});
 assert.equal((await call()).status,200);const input=notificationInput();assert.equal((await call(input)).status,200);
 assert.equal((await call({...notificationInput(),body:'x'.repeat(20000)})).status,413);
 for(let i=1;i<10;i++)assert.equal((await call(notificationInput())).status,200);
 assert.equal((await call(notificationInput())).status,429);assert.equal((await call(input)).status,200);
 assert.equal((await call({...input,title:'changed'})).status,409);
});

test('service worker displays notification previews and keeps navigation in the inbox',async()=>{
 const {runInNewContext}=await import('node:vm');const listeners={};let shown,opened,notified=0,pending;
 runInNewContext(await readFile('public/sw.js','utf8'),{self:{addEventListener:(name,fn)=>listeners[name]=fn,registration:{showNotification:async(title,options)=>{shown={title,options};}},clients:{matchAll:async()=>[{postMessage:()=>notified++}],openWindow:async path=>{opened=path;}}},URL});
 listeners.push({data:{json:()=>({id:'11111111-1111-4111-8111-111111111111',title:'Mux asset needs review',body:'A video is missing a client.',url:'https://evil.test'})},waitUntil:p=>{pending=p;}});await pending;
 assert.equal(shown.title,'Mux asset needs review');assert.equal(shown.options.body,'A video is missing a client.');assert.equal(notified,1);
 listeners.push({data:{json:()=>({id:'11111111-1111-4111-8111-111111111111'})},waitUntil:p=>{pending=p;}});await pending;assert.equal(shown.title,'TG Team');assert.match(shown.options.body,/New team update/);
 assert.equal(notifications.pushPreview('  A\n video   needs review  ',180),'A video needs review');
 const preview=notifications.pushPreview('🎬'.repeat(200),180);assert.equal(Array.from(preview).length,180);assert.ok(preview.endsWith('…'));
 listeners.notificationclick({notification:{close(){}},waitUntil:p=>{pending=p;}});await pending;assert.equal(opened,'/app/inbox');
});


test('push stops after a crashed final attempt and keeps the inbox',async t=>{
 const f=fixture(t),session=inboxSession(f),sub=await pushKeys(f);await session.call({action:'subscribe',subscription:sub});await notifications.sendNotification(f.env,sender,notificationInput());
 f.db.exec("UPDATE notification_push_jobs SET attempts=8,next_attempt=0,lease='crashed'");const original=globalThis.fetch;t.after(()=>globalThis.fetch=original);globalThis.fetch=async()=>assert.fail('Exhausted jobs must not send again');
 await notifications.deliverNotificationPush(f.env);assert.equal(f.db.prepare('SELECT status FROM notification_push_jobs').get().status,'failed');assert.equal(f.db.prepare('SELECT count(*) n FROM team_notifications').get().n,1);
});

test('event diagnostics report rejected stages without payloads, secrets or callback URLs',async t=>{
 const f=fixture(t),{access}=await f.token();const entries=[];const original=console.info;console.info=value=>entries.push(String(value));t.after(()=>console.info=original);
 const response=await f.fetch('/mcp',{method:'POST',headers:{authorization:`Bearer ${access}`,'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'events/subscribe',params:{name:'private-event-name',arguments:{},delivery:{mode:'webhook',url:'https://private-callback.invalid/secret-path',secret:'private-signing-secret'}}})});
 const result=await response.json();assert.equal(result.error.code,-32602);
 const logs=entries.join('\n');assert.match(logs,/transport_received/);assert.match(logs,/rejected/);assert.ok(!logs.includes('private-'));assert.ok(!logs.includes(access));
});


test('Dot connector callback host supports verified subscription, signed delivery and unsubscribe',async t=>{
 const f=fixture(t),{rpc}=await eventClient(f),calls=receiver(t);const params=subscriptionParams('https://connectors.api.openai.com/mcp-events/test');
 const sub=await rpc('events/subscribe',params);assert.ok(sub.result?.id,JSON.stringify(sub));assert.ok(await validEventSignature(calls[0]));
 await enqueueMuxReady(f.env,readyEvent('dotCallbackAsset'));await deliverEvents(f.env);assert.equal(calls[1].body.data.assetId,'dotCallbackAsset');assert.ok(await validEventSignature(calls[1]));
 const {secret,...delivery}=params.delivery;assert.deepEqual((await rpc('events/unsubscribe',{name:params.name,arguments:{},delivery})).result,{});
 for(const url of ['http://connectors.api.openai.com/test','https://connectors.api.openai.com.evil.test/test','https://connectors.api.openai.com@127.0.0.1/test','https://connectors.api.openai.com:8443/test','https://connectors.api.openai.com/test#fragment','https://other.api.openai.com/test'])assert.equal((await rpc('events/subscribe',subscriptionParams(url))).error.code,-32602);
});

test('callback failures expose only safe verification phase and HTTP status and never save subscriptions',async t=>{
 const f=fixture(t),{rpc}=await eventClient(f);const entries=[],originalLog=console.info,originalFetch=globalThis.fetch;
 console.info=value=>entries.push(JSON.parse(String(value)));
 t.after(()=>{console.info=originalLog;globalThis.fetch=originalFetch;});
 const cases=[
  {phase:'http_status',status:302,run:()=>new Response(null,{status:302,headers:{location:'https://private.invalid/secret'}})},
  {phase:'http_status',status:403,run:()=>new Response('private-response',{status:403})},
  {phase:'response_json',status:200,run:()=>new Response('private-response')},
  {phase:'challenge',status:200,run:()=>Response.json({challenge:'private-response'})},
  {phase:'request',reason:'timeout',run:()=>{throw new DOMException('private-response','TimeoutError');}},
 ];
 for(const c of cases){
  globalThis.fetch=async()=>c.run();
  const result=await rpc('events/subscribe',subscriptionParams());
  assert.equal(result.error.code,-32015);assert.equal(result.error.data.reason,c.reason||'challenge_failed');
  const entry=entries.filter(e=>e.stage==='verification_failed').at(-1);
  assert.equal(entry.phase,c.phase);assert.equal(entry.status,c.status);
 }
 assert.equal(f.auth.prepare('SELECT COUNT(*) AS n FROM mcp_event_subscriptions').get().n,0);
 const logs=JSON.stringify(entries);assert.ok(!logs.includes('private-response'));assert.ok(!logs.includes(eventSecret));assert.ok(!logs.includes('https://'));
});

test('real Workers runtime sends signed callbacks and returns redirects without following them',async t=>{
 const {Miniflare,convertV4MiniflareOptions}=await import('miniflare');
 // The bundled workerd supports dates through Nov 11. This isolated sender
 // test needs no newer compatibility flags; production keeps its own date.
 const bundled=await build({stdin:{contents:`import {signedPost} from './functions/_lib/mcp-events.ts'; export default {async fetch(request){return signedPost('https://connectors.api.openai.com/test','sub_test','${eventSecret}','evt_test',{type:'verification',challenge:new URL(request.url).pathname});}};`,resolveDir:process.cwd(),sourcefile:'event-runtime-test.ts'},bundle:true,format:'esm',platform:'browser',write:false});
 const mf=new Miniflare(convertV4MiniflareOptions({workers:[
  {name:'sender',modules:true,compatibilityDate:'2026-11-11',script:bundled.outputFiles[0].text,outboundService:'receiver'},
  {name:'receiver',modules:true,compatibilityDate:'2026-11-11',script:`export default {async fetch(request){const body=await request.json(); if(new URL(request.url).hostname!=='connectors.api.openai.com')return new Response('Redirect was followed',{status:500}); if(body.challenge==='/redirect')return new Response(null,{status:302,headers:{location:'https://private.invalid/secret'}}); return Response.json({challenge:body.challenge,signed:request.headers.get('webhook-signature')?.startsWith('v1,')});}};`},
 ]}));t.after(()=>mf.dispose());
 const ok=await mf.dispatchFetch('http://test/ok');assert.equal(ok.status,200);assert.deepEqual(await ok.json(),{challenge:'/ok',signed:true});
 const redirect=await mf.dispatchFetch('http://test/redirect',{redirect:'manual'});assert.equal(redirect.status,302);
});

test('card search exposes paginated chip data and excludes deleted updates', async t => {
  const f = fixture(t), call = await connected(f, t);
  const ids = [];
  for (const title of ['Chip card', 'Other card']) {
    const result = await call('create_deck_card', { title, columnSourceId: 'ideas', requestId: crypto.randomUUID() });
    ids.push(result.structuredContent.id);
  }
  const source = f.db.prepare('SELECT source_id FROM production_cards WHERE id=?').get(ids[0]).source_id;
  f.db.prepare('INSERT INTO production_card_signals VALUES(?,?,?,?)').run(source, 'Review script', '2026-11-27', '2026-11-20');
  const insert = f.db.prepare('INSERT INTO production_local_comments(id,card_source_id,body_html,author_name,created_at,is_question,deleted_at) VALUES(?,?,?,?,?,?,?)');
  insert.run('question',source,'<p>Ready?</p>','Taylor Jackson','2026-11-24',1,null);
  insert.run('mux',source,'<div class="production-comment-mux-asset"></div>','Taylor','2026-11-23',0,null);
  insert.run('deleted',source,'<div class="production-comment-mux-asset">Ready?</div>','Other','2026-11-25',1,'2026-11-25');
  const result = await call('search_deck_cards', { columnId: 'ideas', limit: 1 });
  assert.equal(result.isError, undefined);
  assert.equal(result.structuredContent.data.length, 1);
  assert.ok(result.structuredContent.meta.nextCursor);
  const page2 = await call('search_deck_cards', { columnId: 'ideas', limit: 1, cursor: result.structuredContent.meta.nextCursor });
  const rows = [...result.structuredContent.data, ...page2.structuredContent.data];
  const card = rows.find(row => row.id === ids[0]);
  assert.equal(card.attention, 'Review script');
  assert.equal(card.filmingOn, '2026-11-27');
  assert.equal(card.dismissedAt, '2026-11-20');
  assert.deepEqual(JSON.parse(card.openQuestion), { id: 'question', author: 'Taylor Jackson' });
  assert.equal(card.muxAddedAt, '2026-11-23');
  assert.equal(card.galleryAddedAt, null);
  assert.equal(rows.find(row => row.id === ids[1]).attention, null);
});

test('MCP denies client deletion even with historical consent and preserves renewal scope',async t=>{
 const f=fixture(t);
 f.db.exec(await readFile('migrations/0005_mux_library.sql','utf8'));
 f.db.exec(await readFile('migrations/0019_mux_library_browse_index.sql','utf8'));
 async function connect(scope){const token=await f.token(undefined,scope);const client=new Client({name:'client-delete-test',version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL(f.env.MCP_ORIGIN+'/mcp'),{requestInit:{headers:{Authorization:`Bearer ${token.access}`}},fetch:(url,options)=>f.fetch(url,options)}));t.after(()=>client.close());return {token,call:(name,args)=>client.callTool({name,arguments:args})};}
 const old=await connect('tg:personal');
 const preview=(await old.call('preview_client_deletion',{clientId:'bmw'})).structuredContent.data;
 assert.equal(preview.name,'Taylor BMW');assert.equal(preview.cards,0);assert.equal(preview.muxAssets,0);
 const input={clientId:'bmw',confirmName:preview.name,expectedVersion:preview.expectedVersion,requestId:crypto.randomUUID()};
 assert.equal((await old.call('delete_client',input)).isError,true);
 const broaden=await f.form('/token',{grant_type:'refresh_token',refresh_token:old.token.refresh,client_id:old.token.grant.client_id,resource:f.env.MCP_ORIGIN+'/mcp',scope:'tg:personal clients:delete'});
 assert.equal(broaden.status,400);
 const enabled=await connect('tg:personal clients:delete notifications:send');
 const result=await enabled.call('delete_client',input);assert.equal(result.isError,true);
 assert.equal((await enabled.call('delete_client',input)).isError,true);
 assert.equal(f.db.prepare("SELECT COUNT(*) n FROM client_directory WHERE id='bmw'").get().n,1);
 const refreshed=await f.form('/token',{grant_type:'refresh_token',refresh_token:enabled.token.refresh,client_id:enabled.token.grant.client_id,resource:f.env.MCP_ORIGIN+'/mcp'});
 assert.equal(refreshed.status,200);assert.equal((await refreshed.json()).scope,'tg:personal clients:delete notifications:send');
});

test('event sessions accept valid permission combinations and reject substring lookalikes',async t=>{
 const f=fixture(t);let index=0;
 for(const scope of ['tg:personal','tg:personal notifications:send','tg:personal clients:delete notifications:send','notifications:send tg:personal','not-tg:personal']) {
  const id='scope-'+index++;f.auth.prepare("INSERT INTO oauth_records(kind,id,data,expires_at) VALUES('session',?,?,?)").run(id,JSON.stringify({scope}),Math.floor(Date.now()/1000)+3600);
  assert.equal(Boolean(await liveSession(f.env,id)),scope!=='not-tg:personal');
 }
 await pruneSubscriptions(f.env);
});

test('primary microsite consent, shared drafts, atomic publish retries, admin parity and revocable previews',async t=>{
 const f=fixture(t);
 const connect=async(scope)=>{const tokens=await f.token(undefined,scope);const client=new Client({name:'microsite-release',version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL(f.env.MCP_ORIGIN+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+tokens.access}},fetch:(url,options)=>f.fetch(url,options)}));t.after(()=>client.close());return {client,tokens,call:async(name,args={})=>client.callTool({name,arguments:args})};};
 const old=await connect('tg:personal');
 const deniedTools=[['list_pitch_templates',{}],['get_pitch_template',{templateId:'timeline'}],['get_page_draft',{draftId:crypto.randomUUID()}],['open_page_draft',{draftId:crypto.randomUUID()}],['check_page_slug',{slug:'tg-grey-test'}],['get_design_options',{}],['list_pages',{}],['search_microsite_videos',{}],['save_page_draft',{title:'Denied',slug:'denied',files:[{path:'index.html',content:'<h1>No consent</h1>'}],requestId:crypto.randomUUID()}]];
 for(const [name,args] of deniedTools){const denied=await old.call(name,args);assert.equal(denied.isError,true);assert.match(denied.content[0].text,/Reconnect TranterGrey/);const challenge=denied._meta['mcp/www_authenticate'][0];assert.match(challenge,/error="insufficient_scope"/);assert.match(challenge,/error_description="[^"]+"/);assert.match(challenge,/scope="tg:personal microsites:manage"/);assert.ok(challenge.includes(f.env.MCP_ORIGIN+'/.well-known/oauth-protected-resource'));}
 assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_drafts').get().n,0);
 assert.equal((await old.call('list_deck_columns')).isError,undefined);
 const stored=f.auth.prepare("SELECT data FROM oauth_records WHERE kind='session'").get();assert.equal(JSON.parse(stored.data).scope,'tg:personal');
 const a=await connect('tg:personal microsites:manage');const tools=(await a.client.listTools()).tools;assert.equal(tools.length,55);for(const name of ['get_page_draft','save_page_draft']){const tool=tools.find(x=>x.name===name);assert.equal(tool._meta.ui,undefined);assert.equal(tool._meta['openai/outputTemplate'],undefined);}assert.equal(tools.find(x=>x.name==='open_page_draft')._meta.ui.resourceUri,'ui://trantergrey/draft-editor.html');assert.deepEqual(tools.find(x=>x.name==='publish_page_draft')._meta.securitySchemes[0].scopes,['tg:personal','microsites:manage']);
 for(const name of ['check_page_slug','get_design_options','publish_page','list_pages','list_page_drafts','save_page_draft']) { const description=tools.find(tool=>tool.name===name).description; for(const term of ['Pitch Pages','pitch','proposal','microsite']) assert.ok(description.includes(term),name+' exposes '+term+' terminology'); }
 for(const version of ['v2','v3','v4','v5','v6','v7','v8','v9','v10','v11','v12','v13']) {
   const resource=await a.client.readResource({uri:'ui://trantergrey/microsite-workbench-'+version+'.html'});
   const markup=resource.contents[0].text;
   assert.ok(markup.includes("setAttribute('sandbox','allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox')"),version+' retains the content origin for nested players');
   assert.ok(markup.includes("setAttribute('allow','autoplay; encrypted-media; picture-in-picture; fullscreen')"),version+' delegates media permissions');
 }
 const launcher=(await a.client.readResource({uri:'ui://trantergrey/draft-editor.html'})).contents[0];
 assert.ok(launcher._meta.ui.csp.resourceDomains.includes(f.env.MCP_ORIGIN));
 assert.ok(launcher.text.includes(f.env.MCP_ORIGIN+'/assets/draft-editor.mjs'));
 const editor=await f.fetch(f.env.MCP_ORIGIN+'/assets/draft-editor.mjs?open=test',{headers:{Origin:'https://widgets.web-sandbox.oaiusercontent.com'}});
 assert.equal(editor.status,200);assert.equal(editor.headers.get('Cache-Control'),'no-store');
 assert.equal(editor.headers.get('Access-Control-Allow-Origin'),'*');assert.match(await editor.text(),/Find a Mux video/);
 const input={title:'Release fixture',slug:'release-fixture',files:[{path:'index.html',content:'<h1>Private draft</h1><a href="https://example.com/proof">Proof</a><a href="#local">Local</a><iframe src="https://player.mux.com/publicVideo"></iframe>'}],requestId:crypto.randomUUID()};
 const saved=await a.call('save_page_draft',input);assert.ok(!saved.isError,JSON.stringify(saved));const draft=saved.structuredContent.draft;
 assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_pages').get().n,0);
 const previewEnv={MICROSITE_DATA:f.env.MICROSITE_DATA,MICROSITE_FILES:f.env.MICROSITE_FILES,MICROSITE_ORIGIN:'https://trantergrey.com',CONTENT_ORIGIN:'https://content.test',MCP_ORIGIN:f.env.MCP_ORIGIN,MICROSITE_AUTH:{fetch:request=>f.fetch(request.url,{method:request.method,headers:request.headers})}};
 const securePreview=await contentWorker.fetch(new Request(saved._meta.preview.url),previewEnv);assert.equal(securePreview.status,200);assert.match(securePreview.headers.get('Permissions-Policy'),/microphone=\(\)/);
 const previewPolicy=securePreview.headers.get('Content-Security-Policy');
 assert.match(previewPolicy,/frame-ancestors https:\/\/trantergrey\.com https:\/\/www\.trantergrey\.com https:\/\/chatgpt\.com/);
 assert.ok(previewPolicy.includes('sandbox allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox;'));assert.ok(!previewPolicy.includes('allow-top-navigation'));
 const pub={draftId:draft.id,expectedRevision:draft.revision,requestId:crypto.randomUUID(),approved:true};
 f.micro.exec("CREATE TRIGGER fail_publish BEFORE INSERT ON microsite_audit WHEN NEW.action='publish' BEGIN SELECT RAISE(ABORT,'fixture');END");
 assert.equal((await a.call('publish_page_draft',pub)).isError,true);assert.equal(f.micro.prepare('SELECT page_id FROM microsite_drafts').get().page_id,null);assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_pages').get().n,0);
 f.micro.exec('DROP TRIGGER fail_publish');const first=await a.call('publish_page_draft',pub);assert.ok(!first.isError,JSON.stringify(first));const page=JSON.parse(first.content[0].text);assert.equal(page.url,'https://trantergrey.com/p/release-fixture/');
 const retry=await a.call('publish_page_draft',pub);assert.equal(JSON.parse(retry.content[0].text).id,page.id);assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_pages').get().n,1);
 const publishedContent=await contentWorker.fetch(new Request('https://content.test/s/release-fixture/index.html'),previewEnv);
 assert.equal(publishedContent.status,200);
 const publishedHtml=await publishedContent.text();assert.match(publishedHtml, /href="https:\/\/example.com\/proof" target="_blank" rel="noopener noreferrer"/);assert.match(publishedHtml, /<a href="#local">/);
 assert.match(publishedContent.headers.get('Content-Security-Policy'),/frame-ancestors https:\/\/trantergrey\.com https:\/\/www\.trantergrey\.com$/);
 assert.ok(publishedContent.headers.get('Content-Security-Policy').includes('sandbox allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox;'));
 for(const origin of ['https://trantergrey.com','https://www.trantergrey.com']) {
   const wrapper=await publicResponse(new Request(origin+'/p/release-fixture/'),previewEnv,origin,previewEnv.CONTENT_ORIGIN);
   assert.equal(wrapper.status,200);
   assert.match(wrapper.headers.get('Content-Security-Policy'),/frame-ancestors https:\/\/trantergrey\.com https:\/\/www\.trantergrey\.com;/);
   assert.ok(!wrapper.headers.get('Content-Security-Policy').includes('*.trantergrey.com'));
   assert.match(await wrapper.text(),/sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"/);
 }
 // Origin retention must never permit generated HTML on the authenticated website.
 for(const content of ['https://trantergrey.com','https://www.trantergrey.com','data:text/html,unsafe','https://user:pass@content.test']) {
   assert.equal((await publicResponse(new Request('https://trantergrey.com/p/release-fixture/'),previewEnv,'https://trantergrey.com',content)).status,503);
   assert.equal((await contentWorker.fetch(new Request('https://trantergrey.com/draft-preview'),{...previewEnv,CONTENT_ORIGIN:content})).status,503);
 }
 const otherWrapper=await publicResponse(new Request('https://other.test/p/release-fixture/'),previewEnv,'https://other.test',previewEnv.CONTENT_ORIGIN);
 assert.match(otherWrapper.headers.get('Content-Security-Policy'),/frame-ancestors https:\/\/other\.test;/);
 assert.equal((await contentWorker.fetch(new Request('https://evil.test/s/release-fixture/index.html'),previewEnv)).status,403);
 const latest=(await a.call('get_page_draft',{draftId:draft.id})).structuredContent.draft;assert.equal(latest.page_id,page.id);
 const updated=await a.call('save_page_draft',{...input,requestId:crypto.randomUUID(),draftId:draft.id,expectedRevision:draft.revision,files:[{path:'index.html',content:'<h1>Edited draft</h1>'}]});assert.ok(!updated.isError);const next=updated.structuredContent.draft;
 assert.equal((await a.call('publish_page_draft',{...pub,requestId:crypto.randomUUID(),expectedRevision:next.revision})).isError,true);
 const final=await a.call('publish_page_draft',{...pub,requestId:crypto.randomUUID(),expectedRevision:next.revision,pageExpectedRevision:page.revision});assert.ok(!final.isError,JSON.stringify(final));assert.equal(JSON.parse(final.content[0].text).id,page.id);assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_pages').get().n,1);
 assert.equal((await a.call('publish_page_draft',{...pub,requestId:crypto.randomUUID(),expectedRevision:next.revision,pageExpectedRevision:page.revision})).isError,true);
 assert.equal((await a.call('check_page_slug',{slug:page.slug})).isError,undefined);
 const current=JSON.parse(final.content[0].text);const details=await a.call('update_page_details',{id:page.id,expectedRevision:current.revision,title:'Renamed fixture',slug:'renamed-fixture',approved:true,requestId:crypto.randomUUID()});assert.ok(!details.isError,JSON.stringify(details));const renamed=JSON.parse(details.content[0].text);assert.equal(renamed.version,current.version);assert.equal(renamed.status,'published');assert.equal((await contentWorker.fetch(new Request('https://content.test/s/release-fixture/index.html'),previewEnv)).status,404);assert.equal((await contentWorker.fetch(new Request('https://content.test/s/renamed-fixture/index.html'),previewEnv)).status,200);
 const hidden=await a.call('unpublish_page',{id:page.id,expectedRevision:renamed.revision,approved:true,requestId:crypto.randomUUID()});assert.ok(!hidden.isError);const hiddenPage=JSON.parse(hidden.content[0].text);const renameHidden=await a.call('update_page_details',{id:page.id,expectedRevision:hiddenPage.revision,title:'Still unpublished',approved:true,requestId:crypto.randomUUID()});assert.equal(JSON.parse(renameHidden.content[0].text).status,'unpublished');
 // Authorized microsite connections and admins read all active team drafts.
 f.micro.prepare('UPDATE microsite_drafts SET owner=? WHERE id=?').run('other-owner',draft.id);
 assert.equal((await a.call('get_page_draft',{draftId:draft.id})).isError,undefined);
 assert.equal((await old.call('get_page_draft',{draftId:draft.id})).isError,true);
 assert.equal((await old.call('list_page_drafts')).isError,true);
 f.db.prepare('INSERT INTO admin_sessions VALUES(?,?,?,?)').run('admin-fixture','Admin','admin@trantergrey.com','2099-01-01');
 const adminRequest=(query='',options={})=>new Request('https://trantergrey.com/api/admin/microsites'+query,{...options,headers:{cookie:'tg_admin=admin-fixture',...options.headers}});
 const all=await micrositeHttp(adminRequest('?kind=drafts'),f.env,true);assert.equal(all.status,200);assert.equal((await all.json()).data.drafts.length,1);
 const detail=await micrositeHttp(adminRequest('?draftId='+draft.id),f.env,true);assert.equal(detail.status,200);const adminPreview=(await detail.json()).data.preview.url;assert.equal((await contentWorker.fetch(new Request(adminPreview),previewEnv)).status,200);
 assert.equal((await micrositeHttp(adminRequest('',{method:'POST',headers:{origin:'https://evil.test'},body:'{}'}),f.env,true)).status,403);
 const denied=await micrositeHttp(new Request('https://trantergrey.com/api/internal/v1/microsites',{headers:{Authorization:'Bearer missing'}}),f.env);assert.equal(denied.status,401);
 await f.form('/revoke',{token:a.tokens.refresh,client_id:a.tokens.grant.client_id});assert.equal((await contentWorker.fetch(new Request(saved._meta.preview.url),previewEnv)).status,404);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM production_cards').get().n,0);
});

function createPitchVideoTables(db){
 db.exec(`CREATE TABLE mux_asset_metadata(asset_id TEXT,client TEXT,title TEXT,tags TEXT,status TEXT,thumbnail_time REAL,downloads_enabled INTEGER);
  CREATE TABLE mux_video_projects(value TEXT,updated_at TEXT);
  CREATE TABLE mux_video_collections(value TEXT,updated_at TEXT);
  CREATE TABLE archive_imports(asset_id TEXT,vimeo_id TEXT,upload_id TEXT);
  CREATE TABLE archive_videos(vimeo_id TEXT,title TEXT,created_at TEXT,client TEXT,folder TEXT);`);
}

test('microsite drafts preserve linked URLs; pagination and private Mux exclusions',async t=>{
 const f=fixture(t);const tok=await f.token(undefined,'tg:personal microsites:manage');
 const client=new Client({name:'microsite-validation',version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL(f.env.MCP_ORIGIN+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+tok.access}},fetch:(url,options)=>f.fetch(url,options)}));t.after(()=>client.close());const call=(name,args={})=>client.callTool({name,arguments:args});
 const result=await call('get_design_options');assert.equal(result.content.filter(x=>x.type==='image').length,5);const uri=(await client.listTools()).tools.find(t=>t.name==='get_design_options')._meta.ui.resourceUri;assert.match(uri,/v13/);const permissionResource=await client.readResource({uri});assert.deepEqual(permissionResource.contents[0]._meta.ui.permissions,{microphone:{}});const v4Resource=await client.readResource({uri:'ui://trantergrey/microsite-workbench-v4.html'});assert.deepEqual(v4Resource.contents[0]._meta.ui.permissions,{microphone:{}});const previous=await client.readResource({uri:'ui://trantergrey/microsite-workbench-v3.html'});assert.equal(previous.contents[0]._meta.ui.permissions,undefined);
 const resource=(await client.readResource({uri})).contents[0];assert.ok(resource._meta.ui.csp.frameDomains.includes('https://content.test'));assert.doesNotThrow(()=>new Function(resource.text.split('<script type="module">')[1].split('</script>')[0]));
 createPitchVideoTables(f.db);
 f.db.prepare('INSERT INTO mux_library_snapshot_state VALUES(?,?,?)').run('library','fixture',new Date().toISOString());
 const video=(id,policy)=>({id,title:id,status:'ready',createdAt:'2026-11-01',duration:30,playbackId:'play'+id,playbackPolicy:policy,thumbnailUrl:null,maxResolution:'1080p',staticRenditions:[]});
 for(const [id,policy] of [['publicFixture','public'],['privateFixture','signed']])f.db.prepare('INSERT INTO mux_library_assets(asset_id,refresh_id,value,refreshed_at) VALUES(?,?,?,?)').run(id,'fixture',JSON.stringify(video(id,policy)),'now');
 const videos=await call('search_microsite_videos',{limit:1});assert.ok(!videos.isError,JSON.stringify(videos));assert.equal(videos.structuredContent.enabled,true);assert.equal(videos.structuredContent.videos.length,1);assert.ok(videos.structuredContent.nextCursor);
 assert.equal((await call('get_microsite_video',{assetId:'privateFixture'})).isError,true);
 const selected=await call('get_microsite_video',{assetId:'publicFixture'});assert.ok(!selected.isError,JSON.stringify(selected));assert.equal(selected.structuredContent.video.embedUrl,'https://player.mux.com/playpublicFixture');
 const files=[{path:'index.html',content:'<h1>Source</h1>'}];
 for(let i=0;i<2;i++)assert.ok(!(await call('save_page_draft',{title:'Draft '+i,slug:'draft-'+i,files,requestId:crypto.randomUUID()})).isError);
 const one=await call('list_page_drafts',{limit:1});const listing=JSON.parse(one.content[0].text);assert.equal(listing.total,2);assert.equal(listing.nextOffset,1);
 const draft=(await call('get_page_draft',{draftId:listing.drafts[0].id})).structuredContent.draft;
 assert.equal((await call('save_page_draft',{title:'Different',slug:'changed',files,requestId:crypto.randomUUID(),draftId:draft.id,expectedRevision:crypto.randomUUID()})).isError,true);
 const changed=await call('request_page_change',{draftId:draft.id,expectedRevision:draft.revision,path:'index.html',elementId:'e999',change:'Wrong element',requestId:crypto.randomUUID()});assert.equal(changed.isError,true);
 const forbidden=await call('save_page_draft',{title:'Traversal',slug:'traversal',files:[{path:'../index.html',content:'x'}],requestId:crypto.randomUUID()});assert.equal(forbidden.isError,true);
});

test('invited teammate reauthorizes with a fresh code and explicit microsite scope',async t=>{
 const f=fixture(t),manage=management(f);
 const invite=async()=>{const response=await manage({action:'invite',email:'taylor@trantergrey.com',requestId:crypto.randomUUID()});assert.equal(response.status,201);return response.json();};
 const first=await invite(),base=await f.token(first.code);
 const client=async tokens=>{const c=new Client({name:'teammate-scope-recovery',version:'1'});await c.connect(new StreamableHTTPClientTransport(new URL(f.env.MCP_ORIGIN+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+tokens.access}},fetch:(url,options)=>f.fetch(url,options)}));t.after(()=>c.close());return c;};
 const old=await client(base),denied=await old.callTool({name:'check_page_slug',arguments:{slug:'teammate-draft'}});
 assert.equal(denied.isError,true);assert.match(denied._meta['mcp/www_authenticate'][0],/scope="tg:personal microsites:manage"/);
 const reused=await f.grant(first.code,'tg:personal microsites:manage');assert.equal((await reused.approve()).status,403);
 const next=await invite(),approved=await f.token(next.code,'tg:personal microsites:manage');
 const fresh=await client(approved),available=await fresh.callTool({name:'check_page_slug',arguments:{slug:'teammate-draft'}});assert.ok(!available.isError);assert.equal(JSON.parse(available.content[0].text).available,true);
 const rotation=await f.form('/token',{grant_type:'refresh_token',refresh_token:approved.refresh,client_id:approved.grant.client_id,resource:f.env.MCP_ORIGIN+'/mcp'});assert.equal(rotation.status,200);assert.equal((await rotation.json()).scope,'tg:personal microsites:manage');
 assert.equal((await old.callTool({name:'check_page_slug',arguments:{slug:'still-no-consent'}})).isError,true);
 assert.equal((await old.callTool({name:'list_deck_columns',arguments:{}})).isError,undefined);
 assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_pages').get().n,0);
});

test('queued microsite changes validate all elements atomically and keep one retry receipt',async t=>{
 const f=fixture(t),tokens=await f.token(undefined,'tg:personal microsites:manage');
 const client=new Client({name:'queued-changes',version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL(f.env.MCP_ORIGIN+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+tokens.access}},fetch:(url,options)=>f.fetch(url,options)}));t.after(()=>client.close());const call=(name,args={})=>client.callTool({name,arguments:args});
 const saved=await call('save_page_draft',{title:'Queue fixture',slug:'queue-fixture',files:[{path:'index.html',content:'<h1>Original headline</h1><p>Original copy</p><button>Original CTA</button>'}],requestId:crypto.randomUUID()});assert.ok(!saved.isError);const draft=saved.structuredContent.draft;
 const input={draftId:draft.id,expectedRevision:draft.revision,changes:[{path:'index.html',elementId:'e1',change:'Shorten the heading.'},{path:'index.html',elementId:'e3',change:'Make the button black.'}],requestId:crypto.randomUUID()};
 const rejected=await call('request_page_changes',{...input,changes:[input.changes[0],{...input.changes[1],elementId:'e999'}]});assert.equal(rejected.isError,true);assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_requests WHERE request_id=?').get(input.requestId).n,0);
 f.micro.exec("CREATE TRIGGER fail_change_batch BEFORE INSERT ON microsite_audit WHEN NEW.action='draft_changes' BEGIN SELECT RAISE(ABORT,'fixture');END");
 assert.equal((await call('request_page_changes',input)).isError,true);assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_requests WHERE request_id=?').get(input.requestId).n,0);assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_guards').get().n,0);f.micro.exec('DROP TRIGGER fail_change_batch');
 const accepted=await call('request_page_changes',input);assert.ok(!accepted.isError,JSON.stringify(accepted));const receipt=accepted.structuredContent.request;assert.equal(receipt.changes.length,2);assert.equal(receipt.changes[0].element.tag,'h1');assert.equal(receipt.changes[1].element.tag,'button');assert.equal(receipt.publishApproved,false);
 assert.deepEqual((await call('request_page_changes',input)).structuredContent.request,receipt);assert.equal(f.micro.prepare("SELECT COUNT(*) n FROM microsite_audit WHERE action='draft_changes'").get().n,1);
 assert.equal((await call('request_page_changes',{...input,changes:[{...input.changes[0],change:'Different input'}]})).isError,true);
 assert.equal((await call('request_page_changes',{...input,requestId:crypto.randomUUID(),expectedRevision:crypto.randomUUID()})).isError,true);
 assert.equal((await call('request_page_changes',{...input,requestId:crypto.randomUUID(),changes:Array.from({length:9},()=>({...input.changes[0],change:'x'.repeat(1000)}))})).isError,true);
 const source=(await call('get_page_draft',{draftId:draft.id,sourcePath:'index.html'})).structuredContent.draft;assert.equal(source.revision,draft.revision);assert.equal(source.source.content,'<h1>Original headline</h1><p>Original copy</p><button>Original CTA</button>');assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_pages').get().n,0);
 const conversion={...input,requestId:crypto.randomUUID(),changes:[{...input.changes[0],drop:{choice:'Convert to PDF',files:[{name:'brief.txt',content:Buffer.from('Meeting brief').toString('base64')}]}}]};
 const conversionReceipt=(await call('request_page_changes',conversion)).structuredContent.request;
 assert.deepEqual((await call('request_page_changes',conversion)).structuredContent.request,conversionReceipt);
 assert.equal(conversionReceipt.privateFiles,undefined);
 const filePath=conversionReceipt.changes[0].attachments[0].path;
 const original=(await call('get_page_draft',{draftId:draft.id,attachmentRequestId:conversion.requestId,attachmentPath:filePath})).structuredContent.attachment;
 assert.equal(Buffer.from(original.content,'base64').toString(),'Meeting brief');
 const pdfBody=process.env.TG_CONVERTED_PDF_FIXTURE?await readFile(process.env.TG_CONVERTED_PDF_FIXTURE):Buffer.from('%PDF-1.4\n% fixture\n%%EOF');
 const converted=await call('save_page_draft',{draftId:draft.id,expectedRevision:draft.revision,attachmentRequestId:conversion.requestId,title:draft.title,slug:draft.slug,edits:[{path:'index.html',content:'<a href="brief.pdf" target="_blank">Preview and print</a>'}],assetEdits:[{path:'brief.pdf',content:pdfBody.toString('base64'),encoding:'base64'}],requestId:crypto.randomUUID()});
 assert.ok(!converted.isError);assert.deepEqual(converted.structuredContent.draft.fileManifest.map(file=>file.path).sort(),['brief.pdf','index.html']);
 const previewUrl=new URL(converted._meta.preview.url);previewUrl.searchParams.set('path','brief.pdf');
 const env={MICROSITE_DATA:f.env.MICROSITE_DATA,MICROSITE_FILES:f.env.MICROSITE_FILES,MICROSITE_ORIGIN:'https://trantergrey.com',CONTENT_ORIGIN:'https://content.test',MCP_ORIGIN:f.env.MCP_ORIGIN,MICROSITE_AUTH:{fetch:request=>f.fetch(request.url,{method:request.method,headers:request.headers})}};
 const pdf=await contentWorker.fetch(new Request(previewUrl),env);assert.equal(pdf.status,200);assert.equal(pdf.headers.get('content-type'),'application/pdf');assert.match(pdf.headers.get('content-disposition'),/^inline/);assert.deepEqual(Buffer.from(await pdf.arrayBuffer()),pdfBody);
 assert.ok((await call('get_page_draft',{draftId:draft.id,attachmentRequestId:conversion.requestId,attachmentPath:filePath})).isError);
 const legacy=await client.readResource({uri:'ui://trantergrey/microsite-workbench-v2.html'});assert.equal(legacy.contents[0].mimeType,'text/html;profile=mcp-app');
});

test('admin draft Trash excludes ordinary reads, invalidates previews and restores source without touching publication',async t=>{
 const f=fixture(t),tokens=await f.token(undefined,'tg:personal microsites:manage');
 const c=new Client({name:'draft-trash',version:'1'});await c.connect(new StreamableHTTPClientTransport(new URL(f.env.MCP_ORIGIN+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+tokens.access}},fetch:(url,options)=>f.fetch(url,options)}));t.after(()=>c.close());const call=(name,args={})=>c.callTool({name,arguments:args});
 const saved=await call('save_page_draft',{title:'Draft cleanup fixture',slug:'trash-fixture',files:[{path:'index.html',content:'<h1>Keep this source</h1>'}],requestId:crypto.randomUUID()});const draft=saved.structuredContent.draft;
 const published=await call('publish_page_draft',{draftId:draft.id,expectedRevision:draft.revision,imageReview:draft.imageReview?.reviewId,requestId:crypto.randomUUID(),approved:true});assert.ok(!published.isError);const page=JSON.parse(published.content[0].text);
 f.db.prepare('INSERT INTO admin_sessions VALUES(?,?,?,?)').run('trash-admin','Admin','admin@trantergrey.com','2099-01-01');
 const http=(query='',body)=>micrositeHttp(new Request('https://trantergrey.com/api/admin/microsites'+query,{method:body?'POST':'GET',headers:{cookie:'tg_admin=trash-admin',origin:'https://trantergrey.com'},...(body?{body:JSON.stringify(body)}:{})}),f.env,true);
 const environment={MICROSITE_DATA:f.env.MICROSITE_DATA,MICROSITE_FILES:f.env.MICROSITE_FILES,MICROSITE_ORIGIN:'https://trantergrey.com',CONTENT_ORIGIN:'https://content.test',MCP_ORIGIN:f.env.MCP_ORIGIN,MICROSITE_AUTH:{fetch:request=>f.fetch(request.url,{method:request.method,headers:request.headers})}};
 assert.equal((await contentWorker.fetch(new Request(saved._meta.preview.url),environment)).status,200);
 const input={action:'trash-draft',draftId:draft.id,expectedRevision:draft.revision,requestId:crypto.randomUUID(),approved:true};
 assert.equal((await http('',{...input,approved:false})).status,400);assert.equal((await http('',{...input,expectedRevision:crypto.randomUUID()})).status,409);
 f.micro.exec("CREATE TRIGGER fail_trash BEFORE INSERT ON microsite_audit WHEN NEW.action='trash_draft' BEGIN SELECT RAISE(ABORT,'fixture');END");
 await assert.rejects(()=>http('',input));assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_draft_trash').get().n,0);assert.equal((await contentWorker.fetch(new Request(saved._meta.preview.url),environment)).status,200);f.micro.exec('DROP TRIGGER fail_trash');
 const trashed=await http('',input);assert.equal(trashed.status,200);assert.equal((await trashed.json()).data.status,'trashed');assert.equal((await http('',input)).status,200);
 assert.equal((await contentWorker.fetch(new Request(saved._meta.preview.url),environment)).status,404);assert.equal((await call('get_page_draft',{draftId:draft.id})).isError,true);assert.equal((await http('?draftId='+draft.id)).status,404);
 assert.equal(JSON.parse((await call('list_page_drafts')).content[0].text).total,0);assert.equal((await(await http('?kind=trash')).json()).data.total,1);
 assert.equal((await call('save_page_draft',{draftId:draft.id,expectedRevision:draft.revision,title:draft.title,slug:draft.slug,files:[{path:'index.html',content:'<h1>Keep this source</h1>'}],requestId:crypto.randomUUID()})).isError,true);
 assert.equal((await call('request_page_changes',{draftId:draft.id,expectedRevision:draft.revision,changes:[{path:'index.html',elementId:'e1',change:'No edit after trash'}],requestId:crypto.randomUUID()})).isError,true);
 assert.equal((await contentWorker.fetch(new Request('https://content.test/s/trash-fixture/index.html'),environment)).status,200);assert.equal(f.micro.prepare('SELECT published FROM microsite_pages WHERE id=?').get(page.id).published,1);
 const credentialId=crypto.randomUUID(),secret='test-secret-for-scoped-credential-123456789',secretHash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('tg_'+credentialId+'_'+secret))).toString('hex');
 f.db.prepare('INSERT INTO api_integration_credentials(id,name,secret_hash,scopes_json,created_at) VALUES(?,?,?,?,?)').run(credentialId,'Fixture publisher',secretHash,'["pages:read","pages:publish","pages:admin"]','now');
 const integration=new Request('https://trantergrey.com/api/internal/v1/microsites',{method:'POST',headers:{authorization:'Bearer tg_'+credentialId+'_'+secret},body:JSON.stringify({...input,action:'restore-draft',requestId:crypto.randomUUID()})});assert.equal((await micrositeHttp(integration,f.env)).status,403);
 const restored=await http('',{...input,action:'restore-draft',requestId:crypto.randomUUID()});assert.equal(restored.status,200);
 const readable=await call('get_page_draft',{draftId:draft.id,sourcePath:'index.html'});assert.ok(!readable.isError);assert.equal(readable.structuredContent.draft.source.content,'<h1>Keep this source</h1>');assert.equal((await(await http('?kind=trash')).json()).data.total,0);
 assert.equal((await contentWorker.fetch(new Request(saved._meta.preview.url),environment)).status,404);assert.equal((await contentWorker.fetch(new Request(readable._meta.preview.url),environment)).status,200);
 assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_draft_versions WHERE draft_id=?').get(draft.id).n,1);
});

test('large microsite bundles use private object snapshots across save, retry, preview and publication',async t=>{
 const f=fixture(t),tokens=await f.token(undefined,'tg:personal microsites:manage');
 const client=new Client({name:'large-site-fixture',version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL(f.env.MCP_ORIGIN+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+tokens.access}},fetch:(url,options)=>f.fetch(url,options)}));t.after(()=>client.close());
 const call=(name,args={})=>client.callTool({name,arguments:args});
 const files=[{path:'index.html',content:'<h1>Large fixture</h1><img src="image.jpg"><!--'+ ' '.repeat(30000)+'-->'},{path:'image.jpg',content:Buffer.alloc(400000,7).toString('base64'),encoding:'base64'},...Array.from({length:8},(_,i)=>({path:`photo-${i}.jpg`,content:Buffer.alloc(400000,7).toString('base64'),encoding:'base64'})),...Array.from({length:17},(_,i)=>({path:`asset-${i}.css`,content:'body{}'}))];
 const provenance={version:1,images:files.filter(file=>file.encoding==='base64').map(file=>({path:file.path,sha256:'',origin:'supplied',credit:'Isolated fixture',usage:'approved',usageNote:'Test data only',displayWidth:1,displayHeight:1}))};
 for(const image of provenance.images)image.sha256=Buffer.from(await crypto.subtle.digest('SHA-256',Buffer.from(files.find(file=>file.path===image.path).content,'base64'))).toString('hex');
 files.push({path:'pitch-images.json',content:JSON.stringify(provenance)});
 const input={title:'Large fixture',slug:'large-fixture',files,requestId:crypto.randomUUID()};
 const saved=await call('save_page_draft',input);assert.ok(!saved.isError,JSON.stringify(saved.content));const draft=saved.structuredContent.draft;
 assert.ok(f.micro.prepare('SELECT length(files_json) n FROM microsite_draft_versions WHERE draft_id=?').get(draft.id).n<200);
 assert.ok(f.micro.prepare('SELECT length(result) n FROM microsite_requests WHERE request_id=?').get(input.requestId).n<200);
 assert.equal((await call('save_page_draft',input)).structuredContent.draft.revision,draft.revision);
 const loaded=(await call('get_page_draft',{draftId:draft.id})).structuredContent.draft;assert.equal(loaded.files,undefined);assert.equal(loaded.fileManifest[1].bytes,400000);assert.ok(JSON.stringify(saved).length<15000);assert.ok(JSON.stringify(loaded).length<15000);assert.ok(!JSON.stringify(saved).includes(files[1].content.slice(0,1000)));
 let collected='',offset=0;do{const result=await call('get_page_draft',{draftId:draft.id,sourcePath:'index.html',sourceOffset:offset,sourceLimit:12000});const chunk=result.structuredContent.draft.source;assert.ok(chunk.content.length<=12000);collected+=chunk.content;offset=chunk.nextOffset;}while(offset!==null);assert.equal(collected,files[0].content);
 assert.equal((await call('get_page_draft',{draftId:draft.id,sourcePath:'image.jpg'})).isError,true);
 const editInput={draftId:draft.id,expectedRevision:draft.revision,title:draft.title,slug:draft.slug,edits:[{path:'asset-0.css',content:'body{color:red}'}],requestId:crypto.randomUUID()};const edit=await call('save_page_draft',editInput);assert.ok(!edit.isError,JSON.stringify(edit.content));const edited=edit.structuredContent.draft;assert.equal(edited.fileManifest.length,files.length);assert.equal((await call('save_page_draft',editInput)).structuredContent.draft.revision,edited.revision);
 assert.equal((await call('save_page_draft',{...editInput,requestId:crypto.randomUUID()})).isError,true);
 assert.equal((await call('save_page_draft',{...editInput,expectedRevision:edited.revision,requestId:crypto.randomUUID(),edits:[{path:'image.jpg',content:'bad'}]})).isError,true);
 f.db.prepare('INSERT INTO admin_sessions VALUES(?,?,?,?)').run('large-admin','Admin','admin@trantergrey.com','2099-01-01');
 const full=async id=>(await(await micrositeHttp(new Request('https://trantergrey.com/api/admin/microsites?draftId='+id,{headers:{cookie:'tg_admin=large-admin'}}),f.env,true)).json()).data.draft;
 const fullDraft=await full(draft.id);assert.equal(fullDraft.files.find(file=>file.path==='image.jpg').content,files[1].content);assert.equal(fullDraft.files.find(file=>file.path==='asset-0.css').content,'body{color:red}');draft.revision=edited.revision;
 const denied=await f.token();const largeBody=JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'save_page_draft',arguments:input}});
 assert.equal((await f.fetch('/mcp',{method:'POST',headers:{authorization:'Bearer '+denied.access},body:largeBody})).status,413);
 assert.equal((await f.fetch('/mcp',{method:'POST',body:largeBody})).status,413);
 const environment={...f.env,CONTENT_ORIGIN:'https://content.test',MICROSITE_ORIGIN:f.env.DECK_ORIGIN,MICROSITE_AUTH:{fetch:request=>f.fetch(new URL(request.url).pathname)}};
 const preview=await contentWorker.fetch(new Request(saved._meta.preview.url),environment);assert.equal(preview.status,200);assert.match(await preview.text(),/data:image\/jpeg;base64,/);
 const oversize=await call('save_page_draft',{...input,requestId:crypto.randomUUID(),files:[files[0],{path:'big.jpg',content:Buffer.alloc(1024*1024+1).toString('base64'),encoding:'base64'}]});assert.equal(oversize.isError,true);
 const originalPut=f.env.MICROSITE_FILES.put;f.env.MICROSITE_FILES.put=async()=>{throw Error('isolated storage failure')};
 const failed=await call('save_page_draft',{...input,slug:'failed-fixture',requestId:crypto.randomUUID()});assert.equal(failed.isError,true);assert.equal(f.micro.prepare('SELECT count(*) n FROM microsite_drafts').get().n,1);f.env.MICROSITE_FILES.put=originalPut;
 const published=await call('publish_page_draft',{draftId:draft.id,expectedRevision:draft.revision,imageReview:edited.imageReview.reviewId,requestId:crypto.randomUUID(),approved:true});assert.ok(!published.isError,JSON.stringify(published.content));
 const id=JSON.parse(published.content[0].text).id;
 const page=JSON.parse((await call('get_page',{id})).content[0].text);assert.equal(page.files,undefined);assert.ok(JSON.stringify(page).length<15000);assert.equal(page.fileManifest.find(file=>file.path==='image.jpg').bytes,400000);
 const copied=await call('save_page_draft',{pageId:id,title:page.title,slug:page.slug,requestId:crypto.randomUUID()});assert.ok(!copied.isError,JSON.stringify(copied.content));const fullCopy=await full(copied.structuredContent.draft.id);assert.equal(fullCopy.files.find(file=>file.path==='image.jpg').content,files[1].content);assert.equal(fullCopy.files.length,files.length);
 const image=await contentWorker.fetch(new Request('https://content.test/s/large-fixture/image.jpg'),environment);assert.equal(image.status,200);assert.equal((await image.arrayBuffer()).byteLength,400000);
 f.micro.prepare('INSERT INTO microsite_draft_trash VALUES(?,?,?)').run(draft.id,'now','fixture');f.micro.prepare('DELETE FROM microsite_draft_tickets WHERE draft_id=?').run(draft.id);
 assert.equal((await contentWorker.fetch(new Request(saved._meta.preview.url),environment)).status,404);
});


test('authorized teammates share imported drafts, preserve provenance and assets, reject stale edits and revoke previews independently',async t=>{
 const f=fixture(t),manage=management(f);
 const invitationResponse=await manage({action:'invite',email:'taylor@trantergrey.com',requestId:crypto.randomUUID()});assert.equal(invitationResponse.status,201);const invitation=await invitationResponse.json();
 const connect=async(code)=>{const tokens=await f.token(code,'tg:personal microsites:manage');const client=new Client({name:'shared-drafts',version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL(f.env.MCP_ORIGIN+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+tokens.access}},fetch:(url,options)=>f.fetch(url,options)}));t.after(()=>client.close());return {tokens,call:(name,args={})=>client.callTool({name,arguments:args})};};
 const owner=await connect(),teammate=await connect(invitation.code);
 const input={title:'Imported team proposal',slug:'shared-proposal',files:[{path:'index.html',content:'<h1>Original</h1>'},{path:'asset.png',encoding:'base64',content:'iVBORw0KGgo='}],requestId:crypto.randomUUID()};
 const saved=await owner.call('save_page_draft',input);assert.ok(!saved.isError,JSON.stringify(saved));const draft=saved.structuredContent.draft;
 const listing=JSON.parse((await teammate.call('list_page_drafts',{limit:1})).content[0].text);assert.equal(listing.total,1);assert.equal(listing.drafts[0].id,draft.id);
 const opened=await teammate.call('get_page_draft',{draftId:draft.id});assert.ok(!opened.isError,JSON.stringify(opened));
 const previewEnv={...f.env,MICROSITE_ORIGIN:'https://trantergrey.com',CONTENT_ORIGIN:'https://content.test',MCP_ORIGIN:f.env.MCP_ORIGIN,MICROSITE_AUTH:{fetch:request=>f.fetch(request.url,{method:request.method,headers:request.headers})}};
 assert.equal((await contentWorker.fetch(new Request(opened._meta.preview.url),previewEnv)).status,200);
 const edit={title:input.title,slug:input.slug,draftId:draft.id,expectedRevision:draft.revision,edits:[{path:'index.html',content:'<h1>Teammate revision</h1>',encoding:'utf8'}],requestId:crypto.randomUUID()};
 const changed=await teammate.call('save_page_draft',edit);assert.ok(!changed.isError,JSON.stringify(changed));const revision=changed.structuredContent.draft.revision;assert.notEqual(revision,draft.revision);
 assert.equal((await teammate.call('save_page_draft',edit)).structuredContent.draft.revision,revision);
 assert.equal((await owner.call('save_page_draft',{...edit,requestId:crypto.randomUUID()})).isError,true);
 const latest=await owner.call('get_page_draft',{draftId:draft.id});assert.equal(latest.structuredContent.draft.revision,revision);
 assert.equal(f.micro.prepare('SELECT owner FROM microsite_drafts WHERE id=?').get(draft.id).owner,'chatgpt-personal-mcp');
 const actors=f.micro.prepare("SELECT actor FROM microsite_audit WHERE action='save_draft' AND page_id=? ORDER BY rowid").all(draft.id);assert.equal(actors.length,2);assert.match(actors[1].actor,/^mcp-invitation:/);
 assert.equal(changed.structuredContent.draft.fileManifest.length,2);assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_pages').get().n,0);
 await f.form('/revoke',{token:owner.tokens.refresh,client_id:owner.tokens.grant.client_id});
 assert.equal((await contentWorker.fetch(new Request(latest._meta.preview.url),previewEnv)).status,404);
 assert.equal((await contentWorker.fetch(new Request(changed._meta.preview.url),previewEnv)).status,200);
});


test('shared draft commands enforce read/write scopes, concurrent revisions and admin-only Trash',async t=>{
 const f=fixture(t);const {saveDraft,readDraft,listDrafts,manageDraft,requestChange,requestChanges}=await import(pathToFileURL(join(temp,'functions/_lib/microsites/drafts.mjs')));
 const actor=(id,scopes)=>({id,type:'integration',scopes:new Set(scopes)}),a=actor('creator',['pages:read','pages:publish']),b=actor('teammate',['pages:read','pages:publish']),reader=actor('reader',['pages:read']),outsider=actor('outsider',[]);
 const input={title:'Shared',slug:'shared',files:[{path:'index.html',content:'<h1>Shared source</h1>'},{path:'image.png',encoding:'base64',content:'iVBORw0KGgo='}],requestId:crypto.randomUUID()};const draft=await saveDraft(f.env,a,input);
 assert.equal((await listDrafts(f.env,reader)).total,1);assert.equal((await readDraft(f.env,reader,draft.id)).id,draft.id);
 await assert.rejects(readDraft(f.env,outsider,draft.id),/Permission denied/);await assert.rejects(listDrafts(f.env,outsider),/Permission denied/);await assert.rejects(saveDraft(f.env,reader,input),/Permission denied/);
 const change={draftId:draft.id,expectedRevision:draft.revision,path:'index.html',elementId:'e1',change:'Shorten title',requestId:crypto.randomUUID()};assert.equal((await requestChange(f.env,b,change)).draftId,draft.id);assert.equal((await requestChanges(f.env,b,{draftId:draft.id,expectedRevision:draft.revision,changes:[{path:'index.html',elementId:'e1',change:'Shorten title'}],requestId:crypto.randomUUID()})).draftId,draft.id);
 const edit={title:input.title,slug:input.slug,draftId:draft.id,expectedRevision:draft.revision,edits:[{path:'index.html',content:'<h1>Changed</h1>',encoding:'utf8'}]};const concurrent=await Promise.allSettled([saveDraft(f.env,a,{...edit,requestId:crypto.randomUUID()}),saveDraft(f.env,b,{...edit,requestId:crypto.randomUUID()})]);assert.equal(concurrent.filter(x=>x.status==='fulfilled').length,1);
 const current=await readDraft(f.env,b,draft.id);assert.deepEqual(current.files.find(x=>x.path==='image.png'),{...input.files[1]});assert.equal(f.micro.prepare("SELECT COUNT(*) n FROM microsite_audit WHERE action='save_draft'").get().n,2);
 const lifecycle={draftId:draft.id,expectedRevision:current.revision,requestId:crypto.randomUUID(),approved:true};await assert.rejects(manageDraft(f.env,{...b,scopes:new Set(['pages:read','pages:publish','pages:admin'])},'trash',lifecycle),/Permission denied/);
 const admin={id:'website-admin',type:'user',scopes:new Set(['pages:read','pages:publish','pages:admin'])};await manageDraft(f.env,admin,'trash',lifecycle);assert.equal((await listDrafts(f.env,b)).total,0);await assert.rejects(readDraft(f.env,b,draft.id),/not accessible/);await assert.rejects(listDrafts(f.env,b,0,20,true),/Permission denied/);await assert.rejects(saveDraft(f.env,b,{...edit,expectedRevision:current.revision,requestId:crypto.randomUUID()}),/not accessible/);
});


test('Pitch Page templates expose exact shared prompts, inline app, read-only API and scope checks', async t => {
 const f=fixture(t), {access}=await f.token(undefined,'tg:personal microsites:manage');
 const client=new Client({name:'template-fixture',version:'1'});
 await client.connect(new StreamableHTTPClientTransport(new URL(f.env.MCP_ORIGIN+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+access}},fetch:(url,options)=>f.fetch(url,options)}));t.after(()=>client.close());
 const tools=(await client.listTools()).tools;
 const chooser=tools.find(t=>t.name==='list_pitch_templates'),getter=tools.find(t=>t.name==='get_pitch_template');
 for(const tool of [chooser,getter]) { assert.equal(tool.annotations.readOnlyHint,true);assert.equal(tool.annotations.destructiveHint,false);assert.equal(tool.annotations.idempotentHint,true);assert.deepEqual(tool._meta.securitySchemes[0].scopes,['tg:personal','microsites:manage']); }
 const list=await client.callTool({name:'list_pitch_templates',arguments:{}});assert.equal(list.isError,undefined);assert.equal(list.structuredContent.total,4);assert.deepEqual(list.structuredContent.templates.map(t=>t.id),['microsite','slides','timeline','wiki']);
 const resource=(await client.readResource({uri:chooser._meta.ui.resourceUri})).contents[0];assert.equal(resource.mimeType,'text/html;profile=mcp-app');assert.deepEqual(resource._meta.ui.csp.frameDomains,['https://trantergrey.com']);assert.match(resource.text,/role="tablist"/);assert.match(resource.text,/sendFollowUpMessage/);assert.match(resource.text,/generation/);assert.match(resource.text,/Copy this full prompt/);assert.doesNotThrow(()=>new Function(resource.text.split('<script type="module">')[1].split('</script>')[0]));
 const {pitchTemplates,pitchTemplatePrompt,pitchTemplateDesignRules}=await import(pathToFileURL(join(temp,'lib/pitch-templates.mjs')));
 const credentialId=crypto.randomUUID(),secret='template-fixture-secret-1234567890123456789',bearer='tg_'+credentialId+'_'+secret;
 const secretHash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(bearer))).toString('hex');
 f.db.prepare('INSERT INTO api_integration_credentials(id,name,secret_hash,scopes_json,created_at) VALUES(?,?,?,?,?)').run(credentialId,'Template fixture',secretHash,'["pages:read"]','now');
 const api=query=>micrositeHttp(new Request('https://trantergrey.com/api/internal/v1/microsites?kind=templates'+query,{headers:{authorization:'Bearer '+bearer}}),f.env);
 const catalog=await api('');assert.equal(catalog.status,200);assert.deepEqual((await catalog.json()).data,list.structuredContent);
 for(const template of pitchTemplates) {
  const result=await client.callTool({name:'get_pitch_template',arguments:{templateId:template.id}});assert.equal(result.isError,undefined);
  assert.equal(result.structuredContent.template.prompt,pitchTemplatePrompt(template));assert.equal(result.content[0].text,pitchTemplatePrompt(template));assert.deepEqual(result.structuredContent.template.designRules,[...pitchTemplateDesignRules]);
  const response=await api('&templateId='+template.id);assert.equal(response.status,200);assert.deepEqual((await response.json()).data,result.structuredContent);
 }
 assert.equal((await client.callTool({name:'get_pitch_template',arguments:{templateId:'unknown'}})).isError,true);
 assert.equal((await api('&templateId=unknown')).status,404);
 f.db.prepare('UPDATE api_integration_credentials SET scopes_json=? WHERE id=?').run('[]',credentialId);assert.equal((await api('')).status,403);
 assert.equal((await micrositeHttp(new Request('https://trantergrey.com/api/internal/v1/microsites?kind=templates'),f.env)).status,401);
 assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_pages').get().n,0);assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_drafts').get().n,0);
});


test('image quality reports inspect bytes, source provenance, crop targets and external references',async()=>{
 const png=Buffer.alloc(24);png.set([137,80,78,71,13,10,26,10]);png.write('IHDR',12);png.writeUInt32BE(300,16);png.writeUInt32BE(200,20);
 assert.deepEqual(imageDimensions(png),{width:300,height:200});assert.equal(imageDimensions(png.subarray(0,20)),null);
 const jpeg=Buffer.from([255,216,255,192,0,8,8,1,44,2,88,3]);assert.deepEqual(imageDimensions(jpeg),{width:600,height:300});
 const webp=Buffer.alloc(30);webp.write('RIFF',0);webp.write('WEBP',8);webp.write('VP8X',12);webp[24]=255;webp[27]=127;assert.deepEqual(imageDimensions(webp),{width:256,height:128});
 const files=[{path:'index.html',content:'<img src="assets/photo.png">'},{path:'assets/photo.png',encoding:'base64',content:png.toString('base64')}];
 let report=await reviewImages(files);assert.equal(report.images[0].width,300);assert.ok(report.images[0].blockers.length);assert.ok(!JSON.stringify(report).includes(files[1].content));
 const entry={path:'assets/photo.png',sha256:report.images[0].sha256,origin:'web',originalUrl:'https://example.com/photo-300x200.png',sourcePageUrl:'https://example.com/media/',credit:'Fixture owner',usage:'pending',usageNote:'Awaiting permission',displayWidth:1000,displayHeight:625};
 files.push({path:'pitch-images.json',content:JSON.stringify({version:1,images:[entry]})});report=await reviewImages(files);assert.match(report.images[0].warnings.join(' '),/2×.*thumbnail|thumbnail.*2×/);assert.match(report.images[0].blockers.join(' '),/pending/);
 const oldId=report.reviewId;files[0].content+='<style>.photo{background:url(https://example.com/small.jpg)}</style><picture><source srcset="https://example.com/tiny.jpg 2x"></picture>';report=await reviewImages(files);assert.notEqual(report.reviewId,oldId);assert.ok(report.blockers.length);
 files[2].content=JSON.stringify({version:1,images:[{...entry,sha256:'0'.repeat(64),usage:'approved'}]});report=await reviewImages(files);assert.match(report.images[0].blockers.join(' '),/changed since/);
 files[2].content='{broken';assert.match((await reviewImages(files)).blockers.join(' '),/invalid/);
});

test('shared image gates preserve draft edits and require current review and usage approval on every publishing path',async t=>{
 const f=fixture(t),tokens=await f.token(undefined,'tg:personal microsites:manage');
 const client=new Client({name:'image-review-fixture',version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL(f.env.MCP_ORIGIN+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+tokens.access}},fetch:(url,options)=>f.fetch(url,options)}));t.after(()=>client.close());
 const call=(name,args={})=>client.callTool({name,arguments:args});
 const image={path:'photo.png',encoding:'base64',content:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5N8AAAAASUVORK5CYII='};
 const files=[{path:'index.html',content:'<img src="photo.png" alt="Fixture">'},image,{path:'preserved.js',content:'window.fixture=true;'}];
 const input={title:'Image fixture',slug:'image-review-fixture',files,requestId:crypto.randomUUID()};
 const saved=await call('save_page_draft',input);assert.ok(!saved.isError);let draft=saved.structuredContent.draft;assert.equal(draft.imageReview.images[0].width,1);
 const publication=()=>({draftId:draft.id,expectedRevision:draft.revision,imageReview:draft.imageReview.reviewId,requestId:crypto.randomUUID(),approved:true});
 assert.equal((await call('publish_page_draft',publication())).isError,true);assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_pages').get().n,0);
 const entry={path:image.path,sha256:draft.imageReview.images[0].sha256,origin:'supplied',credit:'Fixture',usage:'pending',usageNote:'Fixture approval pending',displayWidth:800,displayHeight:500};
 const edit=(revision,entry)=>({draftId:draft.id,expectedRevision:revision,title:draft.title,slug:draft.slug,edits:[{path:'pitch-images.json',content:JSON.stringify({version:1,images:[entry]})}],requestId:crypto.randomUUID()});
 let update=await call('save_page_draft',edit(draft.revision,entry));assert.ok(!update.isError);draft=update.structuredContent.draft;assert.equal((await call('publish_page_draft',publication())).isError,true);
 entry.usage='approved';entry.usageNote='Approved in isolated fixture';const oldReview=draft.imageReview.reviewId;const editInput=edit(draft.revision,entry);update=await call('save_page_draft',editInput);assert.ok(!update.isError);draft=update.structuredContent.draft;assert.equal((await call('save_page_draft',editInput)).structuredContent.draft.revision,draft.revision);
 assert.equal((await call('publish_page_draft',{...publication(),imageReview:oldReview})).isError,true);
 const approved=publication();const published=await call('publish_page_draft',approved);assert.ok(!published.isError,JSON.stringify(published));const page=JSON.parse(published.content[0].text);assert.equal(JSON.parse((await call('publish_page_draft',approved)).content[0].text).id,page.id);
 const detail=JSON.parse((await call('get_page',{id:page.id})).content[0].text);assert.ok(detail.imageReview.images[0].warnings.length);
 assert.equal((await call('restore_page',{id:page.id,version:detail.version,expectedRevision:page.revision,approved:true,requestId:crypto.randomUUID()})).isError,true);
 const retained=JSON.parse((await call('get_page',{id:page.id,version:detail.version})).content[0].text);assert.equal(retained.reviewVersion,detail.version);assert.equal(retained.imageReview.reviewId,draft.imageReview.reviewId);
 assert.equal((await call('get_page',{id:page.id,version:crypto.randomUUID()})).isError,true);
 const retainedCopy=await call('save_page_draft',{pageId:page.id,pageVersion:detail.version,title:page.title,slug:page.slug,requestId:crypto.randomUUID()});assert.ok(!retainedCopy.isError,JSON.stringify(retainedCopy));assert.equal(retainedCopy.structuredContent.draft.imageReview.images[0].sha256,entry.sha256);
 assert.equal((await call('save_page_draft',{pageId:page.id,pageVersion:crypto.randomUUID(),title:page.title,slug:page.slug,requestId:crypto.randomUUID()})).isError,true);
 const replacement={...edit(draft.revision,entry),edits:[{path:'index.html',content:'<h1>New crop</h1><img src="photo.png">'}],assetEdits:[{...image,content:Buffer.concat([Buffer.from(image.content,'base64'),Buffer.from('new bytes')]).toString('base64')}]};
 update=await call('save_page_draft',replacement);assert.ok(!update.isError,JSON.stringify(update));const replaced=update.structuredContent.draft;assert.ok(replaced.fileManifest.some(file=>file.path==='preserved.js'));assert.match(replaced.imageReview.images[0].blockers.join(' '),/changed since/);assert.equal((await call('save_page_draft',replacement)).structuredContent.draft.revision,replaced.revision);
 assert.equal((await call('save_page_draft',{...replacement,requestId:crypto.randomUUID()})).isError,true);
 assert.equal((await call('save_page_draft',{...replacement,expectedRevision:replaced.revision,assetEdits:[{path:'script.js',encoding:'base64',content:'YQ=='}],requestId:crypto.randomUUID()})).isError,true);
 f.db.prepare('INSERT INTO admin_sessions VALUES(?,?,?,?)').run('image-admin','Admin','admin@trantergrey.com','2099-01-01');
 const http=await micrositeHttp(new Request('https://trantergrey.com/api/admin/microsites',{method:'POST',headers:{cookie:'tg_admin=image-admin',origin:'https://trantergrey.com'},body:JSON.stringify({action:'publish',title:'HTTP image fixture',slug:'http-image-fixture',files,approved:true,requestId:crypto.randomUUID()})}),f.env,true);assert.equal(http.status,400);assert.match((await http.json()).error.message,/Image review/);
});


test('full draft preview requires website login, isolates source, renews latest previews and never publishes',async t=>{
 const f=fixture(t);
 const {onRequest}=await import(pathToFileURL(join(temp,'functions/admin/pitch-preview.mjs')));
 const {saveDraft}=await import(pathToFileURL(join(temp,'functions/_lib/microsites/drafts.mjs')));
 const actor={type:'user',id:'fixture-preview',name:'Fixture',email:'fixture@trantergrey.com',scopes:new Set(['pages:read','pages:publish'])};
 const source={title:'Private <img src=x onerror=attack()>',slug:'full-preview-fixture',files:[{path:'index.html',content:'<h1 id="hello">Private source</h1><script>window.attack=true;</script>'},{path:'details.html',content:'<h1>Details</h1>'}],requestId:crypto.randomUUID()};
 let draft=await saveDraft(f.env,actor,source);
 const address='https://trantergrey.com/admin/pitch-preview?draftId='+draft.id;
 const call=(url=address,options={})=>onRequest({request:new Request(url,options),env:f.env});
 let response=await call();assert.equal(response.status,302);assert.equal(new URL('https://trantergrey.com'+response.headers.get('location')).searchParams.get('next'),'/admin/pitch-preview?draftId='+draft.id);assert.equal(response.headers.get('Cache-Control'),'private, no-store');assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_draft_tickets').get().n,0);
 f.db.prepare('INSERT INTO admin_sessions VALUES(?,?,?,?)').run('full-preview-admin','Admin','admin@trantergrey.com','2099-01-01');
 const session={headers:{cookie:'tg_admin=full-preview-admin'}};
 response=await call(address,{...session,method:'HEAD'});assert.equal(response.status,200);assert.equal(await response.text(),'');assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_draft_tickets').get().n,0);
 response=await call(address,session);assert.equal(response.status,200);assert.match(response.headers.get('Content-Security-Policy'),/frame-src https:\/\/content.test/);assert.match(response.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/);assert.match(response.headers.get('X-Robots-Tag'),/noindex/);assert.equal(response.headers.get('Referrer-Policy'),'no-referrer');
 const html=await response.text();assert.ok(html.includes('Private &lt;img'));assert.ok(!html.includes('window.attack'));assert.match(html,/sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"/);assert.ok(!html.includes('allow-top-navigation'));assert.match(html,/100dvh/);assert.match(html,/Reload latest/);assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_pages').get().n,0);assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_draft_versions').get().n,1);
 const firstTicket=f.micro.prepare('SELECT revision FROM microsite_draft_tickets').get();assert.equal(firstTicket.revision,draft.revision);
 draft=await saveDraft(f.env,actor,{title:source.title,slug:source.slug,draftId:draft.id,expectedRevision:draft.revision,edits:[{path:'index.html',content:'<h1>Updated private source</h1>'}],requestId:crypto.randomUUID()});
 response=await call(address,session);assert.equal(response.status,200);assert.equal(f.micro.prepare('SELECT COUNT(*) n FROM microsite_draft_tickets WHERE revision=?').get(draft.revision).n,1);
 response=await call(address+'&path=details.html',session);assert.equal(response.status,200);assert.match(await response.text(),/path=details.html/);
 for(const suffix of ['&path=missing.html','&path=..%2Fsecret.html','&path=https%3A%2F%2Fevil.test%2Findex.html'])assert.equal((await call(address+suffix,session)).status,404);
 assert.equal((await call('https://trantergrey.com/admin/pitch-preview?draftId=invalid',session)).status,404);assert.equal((await call(address,{...session,method:'POST'})).status,405);
 const credential='full-preview-integration-id',secret='x'.repeat(32);const digest=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('tg_'+credential+'_'+secret))).toString('hex');
 f.db.prepare('INSERT INTO api_integration_credentials(id,name,secret_hash,scopes_json,created_at) VALUES(?,?,?,?,?)').run(credential,'Preview integration',digest,JSON.stringify(['pages:read']),'now');
 assert.equal((await call(address,{headers:{authorization:'Bearer tg_'+credential+'_'+secret}})).status,403);
 f.micro.prepare('INSERT INTO microsite_draft_trash VALUES(?,?,?)').run(draft.id,'now','fixture');assert.equal((await call(address,session)).status,404);
 f.db.prepare('DELETE FROM admin_sessions WHERE id=?').run('full-preview-admin');assert.equal((await call(address,session)).status,302);
});

test('private previews preserve same-page and cross-file section anchors',async()=>{
 const {compileDraft}=await import(pathToFileURL(join(temp,'functions/_lib/microsites/preview-document.mjs')));
 const html=compileDraft([{path:'index.html',encoding:'utf8',content:'<a href="#section">Section</a><a href="details.html#more">Details</a><h1 id="section">Hello</h1>'},{path:'details.html',encoding:'utf8',content:'<h1 id="more">More</h1>'}],'index.html','fixture','https://content.test/draft-preview?ticket=fixture&path=index.html');
 assert.match(html,/href="#section"/);assert.match(html,/path=details.html#more/);
});

test('Pitch links escape embedding safely while local pages and fragments stay local', async () => {
 const {preparePitchLinks,externalPitchLink}=await import(pathToFileURL(join(temp,'functions/_lib/microsites/links.mjs')));
 const {compileDraft}=await import(pathToFileURL(join(temp,'functions/_lib/microsites/preview-document.mjs')));
 const base='https://content.test/s/zoo/index.html';
 for(const href of ['https://trantergrey.com/watch/u/example','//drive.google.com/drive/folders/example','mailto:hello@example.com','tel:+15555555555']) assert.equal(externalPitchLink(href,base),true,href);
 for(const href of ['#section','details.html#more','assets/proof.pdf','https://content.test/s/zoo/index.html#section','javascript:void(0)','data:text/html,test']) assert.equal(externalPitchLink(href,base),false,href);
 const source='<body><a href="#section">Section</a><a href="details.html#more">Details</a><a href="https://example.com" target="_self" rel="nofollow">External</a><a href="mailto:hello@example.com">Email</a></body>';
 const html=preparePitchLinks(source,base);
 assert.match(html,/<a href="#section">/);assert.match(html,/<a href="details.html#more">/);
 assert.match(html,/target="_blank" rel="nofollow noopener noreferrer"/);
 assert.match(html,/<a href="mailto:hello@example.com" target="_blank" rel="noopener noreferrer">/);
 const compiled=compileDraft([{path:'index.html',encoding:'utf8',content:source},{path:'details.html',encoding:'utf8',content:'<h1>More</h1>'}],'index.html','fixture','https://content.test/draft-preview?ticket=fixture');
 assert.match(compiled,/path=details.html#more/);assert.match(compiled,/target="_blank" rel="nofollow noopener noreferrer"/);
 // Execute the actual injected code, including the serialized classifier, to
 // catch bundling/serialization errors and exercise dynamically added links.
 const {runInNewContext}=await import('node:vm');let handler;
 runInNewContext(html.match(/<script data-tg-pitch-links(?:="")?>([\s\S]*?)<\/script>/)[1],{URL,location:{href:base},document:{addEventListener(type,fn,capture){assert.equal(type,'click');assert.equal(capture,true);handler=fn;}}});
 let rel=[];const dynamic={target:'_self',getAttribute:()=> 'https://example.com/new',relList:{add(...values){rel=values;}}};
 handler({target:{closest:()=>dynamic}});assert.equal(dynamic.target,'_blank');assert.deepEqual(rel,['noopener','noreferrer']);
 const local={target:'_self',getAttribute:()=> '#section',relList:{add(){throw Error('Must preserve local navigation');}}};handler({target:{closest:()=>local}});assert.equal(local.target,'_self');
});

test('microsite browser workflow keeps one tab through edits, globals delivery, loading failures and retries', {skip:!process.env.TG_PLAYWRIGHT_MODULE}, async t=>{
 const f=fixture(t),tokens=await f.token(undefined,'tg:personal microsites:manage');
 const client=new Client({name:'microsite-browser-qa',version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL(f.env.MCP_ORIGIN+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+tokens.access}},fetch:(url,options)=>f.fetch(url,options)}));t.after(()=>client.close());
 const call=(name,args={})=>client.callTool({name,arguments:args});const tools=(await client.listTools()).tools;
 createPitchVideoTables(f.db);
 f.db.prepare('INSERT INTO mux_library_snapshot_state VALUES(?,?,?)').run('library','browser',new Date().toISOString());
 const clip={id:'browserClip',title:'Browser clip',status:'ready',createdAt:'2026-11-01',playbackId:'playBrowser',playbackPolicy:'public',staticRenditions:[]};
 f.db.prepare('INSERT INTO mux_library_assets(asset_id,refresh_id,value,refreshed_at) VALUES(?,?,?,?)').run(clip.id,'browser',JSON.stringify(clip),'now');
 const {micrositeBrowserQA}=await import('./lib/microsite-browser-qa.mjs');
 const environment={MICROSITE_DATA:f.env.MICROSITE_DATA,MICROSITE_FILES:f.env.MICROSITE_FILES,MICROSITE_ORIGIN:'https://trantergrey.com',CONTENT_ORIGIN:'https://content.test',MCP_ORIGIN:f.env.MCP_ORIGIN,MICROSITE_AUTH:{fetch:request=>f.fetch(request.url,{method:request.method,headers:request.headers})}};
 await micrositeBrowserQA(t,{client,call,tools,editorFetch:url=>f.fetch(url,{}),contentFetch:request=>contentWorker.fetch(request,environment),pageCount:()=>f.micro.prepare('SELECT COUNT(*) n FROM microsite_pages').get().n});
});

test('private Mux review tools require new consent, retain renewal scope, and never send notifications', async t => {
  const f = fixture(t);
  const connect = async token => {
    const client = new Client({name:'review-queue-fixture',version:'1'});
    await client.connect(new StreamableHTTPClientTransport(new URL(f.env.MCP_ORIGIN+'/mcp'),{requestInit:{headers:{Authorization:`Bearer ${token.access}`}},fetch:(url,options)=>f.fetch(url,options)}));
    t.after(()=>client.close()); return client;
  };
  const old = await f.token(), oldClient = await connect(old);
  const denied = await oldClient.callTool({name:'get_mux_review_queue',arguments:{}});
  assert.equal(denied.isError,true); assert.match(denied._meta['mcp/www_authenticate'][0],/mux-review:manage/);
  assert.equal(f.db.prepare('SELECT count(*) n FROM mux_review_audit').get().n,0);
  const token = await f.token(undefined,'tg:personal mux-review:manage'), client = await connect(token);
  const tools = (await client.listTools()).tools.filter(tool=>/mux_review/.test(tool.name));
  const documented = JSON.parse(await readFile('docs/mux-review-queue-tools.json','utf8')).tools;
  assert.equal(tools.length,8);
  for(const tool of tools) {
    assert.deepEqual(tool._meta.securitySchemes[0].scopes,['tg:personal','mux-review:manage']);
    assert.equal(tool.annotations.destructiveHint,false); assert.equal(tool.annotations.idempotentHint,true);
    assert.equal(tool.inputSchema.additionalProperties,false);
    assert.deepEqual(tool.inputSchema,documented.find(item=>item.name===tool.name).inputSchema,'handoff schemas match real SDK discovery');
  }
  const get = await client.callTool({name:'get_mux_review_queue',arguments:{}});
  assert.equal(get.structuredContent.activationCutoff,null);
  assert.equal((await client.callTool({name:'list_notification_recipients',arguments:{}})).isError,true,'queue consent does not grant sending');
  const cutoff = new Date(Date.now()+60000).toISOString();
  assert.equal((await client.callTool({name:'configure_mux_review_queue',arguments:{activationCutoff:cutoff,requestId:crypto.randomUUID()}})).structuredContent.enabled,true);
  // Only this in-memory fixture moves the cutoff into the past to exercise tools
  // without a minute-long sleep. The public configure command is immutable.
  f.db.prepare('UPDATE mux_review_policy SET activation_cutoff=?').run(Date.now()-86400001);
  const event = {assetId:'fixtureReview',eventId:crypto.randomUUID(),readyAt:new Date(Date.now()-86400000).toISOString()};
  event.dueAt=new Date(Date.parse(event.readyAt)+86400000).toISOString();
  const first=await client.callTool({name:'enqueue_mux_review',arguments:event}); assert.equal(first.structuredContent.created,true);
  assert.equal((await client.callTool({name:'enqueue_mux_review',arguments:event})).structuredContent.created,false);
  assert.equal((await client.callTool({name:'list_due_mux_reviews',arguments:{limit:1}})).structuredContent.items.length,1);
  const claimed=await client.callTool({name:'claim_mux_review',arguments:{assetId:event.assetId,requestId:crypto.randomUUID()}});
  assert.ok(claimed.structuredContent.claimToken);
  const frozen=await client.callTool({name:'freeze_mux_review_notification',arguments:{assetId:event.assetId,claimToken:claimed.structuredContent.claimToken,requestId:crypto.randomUUID(),notification:{recipients:['taylor@trantergrey.com'],title:'Fixture only',body:'Not sent',href:'/app/mux'}}});
  assert.equal(frozen.structuredContent.notificationArguments.requestId,first.structuredContent.item.notificationRequestId);
  assert.equal(f.db.prepare('SELECT count(*) n FROM team_notifications').get().n,0);
  assert.equal(f.db.prepare('SELECT count(*) n FROM notification_push_jobs').get().n,0);
  const refreshed=await f.form('/token',{grant_type:'refresh_token',refresh_token:token.refresh,client_id:token.grant.client_id,resource:f.env.MCP_ORIGIN+'/mcp'});
  assert.equal((await refreshed.json()).scope,'tg:personal mux-review:manage');
  const oldRenew=await f.form('/token',{grant_type:'refresh_token',refresh_token:old.refresh,client_id:old.grant.client_id,resource:f.env.MCP_ORIGIN+'/mcp'});
  assert.equal((await oldRenew.json()).scope,'tg:personal');
});
