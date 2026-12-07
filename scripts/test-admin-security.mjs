import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = await mkdtemp(join(tmpdir(), 'tg-admin-security-'));
const handlers = {};
for (const [name, path] of Object.entries({
  team: 'functions/api/admin/team-members.ts', safety: 'functions/_lib/request-safety.ts', auth: 'functions/_lib/admin.ts', logout: 'functions/api/admin/logout.ts',
  login: 'functions/api/admin/login.ts', config: 'functions/api/auth/config.ts',
  html: 'lib/production-html.ts', import: 'functions/_lib/production-board.ts',
  card: 'functions/api/admin/production-board/[id].ts',
})) {
  const outfile = join(dir, name + '.mjs');
  await build({ entryPoints: [path], bundle: true, platform: 'browser', format: 'esm', outfile });
  handlers[name] = await import(pathToFileURL(outfile));
}
after(() => rm(dir, { recursive: true, force: true }));
const awaitArchiveSchema = await readFile('migrations/0070_team_directory_archive.sql','utf8');
const clean = handlers.html.sanitizeProductionHtml;
function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE admin_sessions (id TEXT PRIMARY KEY, expires_at TEXT, user_name TEXT, user_email TEXT)');
  db.exec("CREATE TABLE team_access(email TEXT PRIMARY KEY,active INTEGER,updated_at TEXT); INSERT INTO team_access VALUES('team@trantergrey.com',1,'now'),('other@trantergrey.com',1,'now'),('tyler@trantergrey.com',1,'now'); CREATE TABLE admin_team_directory(email TEXT PRIMARY KEY,nickname TEXT,created_at TEXT,updated_at TEXT); INSERT INTO admin_team_directory VALUES('team@trantergrey.com','Team','now','now'); CREATE TABLE mcp_invitations(id TEXT,email TEXT,revoked_at TEXT); INSERT INTO mcp_invitations VALUES('invite','team@trantergrey.com',NULL); CREATE TABLE oauth_records(kind TEXT,id TEXT,data TEXT); INSERT INTO oauth_records VALUES('session','connection','{\"invitationId\":\"invite\"}');");
  db.exec(awaitArchiveSchema);
  const env = { ADMIN_PASSWORD: 'old-secret', GOOGLE_CLIENT_ID: 'google', GOOGLE_CLIENT_SECRET: 'secret', TG_DATA: {
    prepare(sql) { let values = []; return {
      bind(...args) { values = args; return this; },
      async first() { return db.prepare(sql).get(...values) || null; },
      async run() { return db.prepare(sql).run(...values); },
      async all() { return {results:db.prepare(sql).all(...values)}; },
    }; },
  } };
  env.TG_DATA.batch=async statements=>{db.exec('BEGIN');try{for(const statement of statements)await statement.run();db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}};
  env.MCP_AUTH=env.TG_DATA;
  const request = (cookie = '', origin = 'https://app.test') => new Request('https://app.test/api/admin/logout', { method: 'POST', headers: { cookie, origin } });
  return { db, env, request };
}

test('logout revokes precisely the current session, prevents replay, and is idempotent', async () => {
  const { db, env, request } = fixture();
  try {
    const first = await handlers.auth.adminCookie(env, { name: 'Team', email: 'team@trantergrey.com' });
    const second = await handlers.auth.adminCookie(env, { name: 'Other', email: 'other@trantergrey.com' });
    const req = request(first.split(';')[0]);
    assert.ok(await handlers.auth.adminSession(req, env));
    assert.equal((await handlers.logout.onRequestPost({ request: request(first.split(';')[0], 'https://evil.test'), env })).status, 403);
    assert.ok(await handlers.auth.adminSession(req, env));
    const response = await handlers.logout.onRequestPost({ request: req, env });
    assert.equal(response.status, 303);
    assert.match(response.headers.get('set-cookie'), /Max-Age=0/);
    assert.equal(await handlers.auth.adminSession(req, env), null);
    assert.ok(await handlers.auth.adminSession(request(second.split(';')[0]), env));
    assert.equal((await handlers.logout.onRequestPost({ request: req, env })).status, 303);
    assert.equal((await handlers.logout.onRequestPost({ request: request(), env })).status, 303);
  } finally { db.close(); }
});

test('failed revocation never reports successful logout', async () => {
  const { db, env, request } = fixture(); db.close();
  await assert.rejects(handlers.logout.onRequestPost({ request: request('tg_admin=existing'), env }));
});

test('owner offboarding blocks login, revokes website and MCP sessions, and cannot disable the owner', async () => {
 const {db,env}=fixture();try {
  const owner=(await handlers.auth.adminCookie(env,{name:'Owner',email:'tyler@trantergrey.com'})).split(';')[0];
  const member=(await handlers.auth.adminCookie(env,{name:'Team',email:'team@trantergrey.com'})).split(';')[0];
  const change=(cookie,email,active)=>handlers.team.onRequestPatch({env,request:new Request('https://app.test/api/admin/team-members',{method:'PATCH',headers:{cookie,origin:'https://app.test'},body:JSON.stringify({email,active})})});
  assert.equal((await change(member,'team@trantergrey.com',false)).status,403);
  assert.equal((await change(owner,'tyler@trantergrey.com',false)).status,400);
  assert.equal((await change(owner,'team@trantergrey.com',false)).status,200);
  assert.equal(await handlers.auth.adminSession(new Request('https://app.test',{headers:{cookie:member}}),env),null);
  await assert.rejects(()=>handlers.auth.adminCookie(env,{name:'Team',email:'team@trantergrey.com'}));
  await assert.rejects(()=>handlers.auth.adminCookie(env,{name:'Unknown',email:'unknown@trantergrey.com'}));
  assert.ok(db.prepare('SELECT revoked_at FROM mcp_invitations').get().revoked_at);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM oauth_records').get().n,0);
  assert.equal((await change(owner,'team@trantergrey.com',true)).status,200);
  assert.ok(await handlers.auth.adminCookie(env,{name:'Team',email:'team@trantergrey.com'}));
  assert.ok(db.prepare('SELECT revoked_at FROM mcp_invitations').get().revoked_at);
 } finally {db.close();}
});

test('owner member lifecycle archives atomically, restores disabled, preserves history and rejects stale/reused requests',async()=>{
 const {db,env}=fixture();try {
  db.exec("CREATE TABLE historic_work(author TEXT,body TEXT); INSERT INTO historic_work VALUES('Team','Preserve');");
  const owner=(await handlers.auth.adminCookie(env,{name:'Owner',email:'tyler@trantergrey.com'})).split(';')[0];
  const teammate=(await handlers.auth.adminCookie(env,{name:'Team',email:'team@trantergrey.com'})).split(';')[0];
  const call=(body,cookie=owner,origin='https://app.test')=>handlers.team.onRequestPatch({env,request:new Request('https://app.test/api/admin/team-members',{method:'PATCH',headers:{cookie,origin},body:JSON.stringify(body)})});
  const command={email:'team@trantergrey.com',action:'archive',requestId:crypto.randomUUID(),expectedUpdatedAt:'now'};
  assert.equal((await call(command,teammate)).status,403);
  assert.equal((await call(command,owner,'https://evil.test')).status,403);
  assert.equal((await call({...command,email:'tyler@trantergrey.com'})).status,400);
  assert.equal((await call({...command,expectedUpdatedAt:'stale'})).status,409);
  assert.equal(db.prepare('SELECT active FROM team_access WHERE email=?').get(command.email).active,1);
  assert.equal((await call(command)).status,200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM admin_team_directory').get().n,0);
  assert.equal(db.prepare('SELECT nickname FROM admin_team_directory_archive').get().nickname,'Team');
  assert.equal(db.prepare('SELECT active FROM team_access WHERE email=?').get(command.email).active,0);
  assert.equal(await handlers.auth.adminSession(new Request('https://app.test',{headers:{cookie:teammate}}),env),null);
  assert.ok(db.prepare('SELECT revoked_at FROM mcp_invitations').get().revoked_at);
  assert.equal((await call(command)).status,200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM team_directory_commands').get().n,1);
  assert.equal((await call({...command,action:'delete'})).status,409);
  let revision=db.prepare('SELECT updated_at FROM admin_team_directory_archive').get().updated_at;
  assert.equal((await call({email:command.email,action:'restore',requestId:crypto.randomUUID(),expectedUpdatedAt:revision})).status,200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM admin_team_directory_archive').get().n,0);
  assert.equal(db.prepare('SELECT active FROM team_access WHERE email=?').get(command.email).active,0);
  assert.ok(db.prepare('SELECT revoked_at FROM mcp_invitations').get().revoked_at);
  revision=db.prepare('SELECT updated_at FROM admin_team_directory').get().updated_at;
  assert.equal((await call({email:command.email,action:'delete',requestId:crypto.randomUUID(),expectedUpdatedAt:revision})).status,200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM admin_team_directory').get().n,0);
  assert.equal(db.prepare('SELECT active FROM team_access WHERE email=?').get(command.email).active,0);
  assert.equal(db.prepare('SELECT body FROM historic_work').get().body,'Preserve');
 }finally{db.close();}
});

test('archived deletion, sign-out without MCP revocation, and failed archive storage remain safe',async()=>{
 const {db,env}=fixture();try {
  const owner=(await handlers.auth.adminCookie(env,{name:'Owner',email:'tyler@trantergrey.com'})).split(';')[0];
  const call=body=>handlers.team.onRequestPatch({env,request:new Request('https://app.test/api/admin/team-members',{method:'PATCH',headers:{cookie:owner,origin:'https://app.test'},body:JSON.stringify(body)})});
  assert.equal((await call({email:'team@trantergrey.com',action:'sign-out',expectedUpdatedAt:'now',requestId:crypto.randomUUID()})).status,200);
  assert.equal(db.prepare('SELECT revoked_at FROM mcp_invitations').get().revoked_at,null);
  assert.equal(db.prepare('SELECT active FROM team_access WHERE email=?').get('team@trantergrey.com').active,1);
  let revision=db.prepare('SELECT updated_at FROM admin_team_directory').get().updated_at;
  const command={email:'team@trantergrey.com',action:'archive',expectedUpdatedAt:revision,requestId:crypto.randomUUID()};
  const auth=env.MCP_AUTH;delete env.MCP_AUTH;
  assert.equal((await call(command)).status,503); env.MCP_AUTH=auth;
  db.exec("CREATE TRIGGER fail_archive BEFORE INSERT ON admin_team_directory_archive BEGIN SELECT RAISE(ABORT,'fixture'); END;");
  await assert.rejects(call(command));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM admin_team_directory').get().n,1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM team_directory_commands WHERE action=?').get('archive').n,0);
  db.exec('DROP TRIGGER fail_archive');
  assert.equal((await call(command)).status,200);
  revision=db.prepare('SELECT updated_at FROM admin_team_directory_archive').get().updated_at;
  assert.equal((await call({email:command.email,action:'delete',expectedUpdatedAt:revision,requestId:crypto.randomUUID()})).status,200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM admin_team_directory_archive').get().n,0);
 }finally{db.close();}
});

test('team directory reads include archived members and nickname edits reject stale revisions',async()=>{
 const {db,env}=fixture();try{
  const cookie=(await handlers.auth.adminCookie(env,{name:'Owner',email:'tyler@trantergrey.com'})).split(';')[0];
  const post=body=>handlers.team.onRequestPost({env,request:new Request('https://app.test/api/admin/team-members',{method:'POST',headers:{cookie,origin:'https://app.test'},body:JSON.stringify(body)})});
  assert.equal((await post({email:'team@trantergrey.com',nickname:'New',expectedUpdatedAt:'stale'})).status,409);
  assert.equal(db.prepare('SELECT nickname FROM admin_team_directory').get().nickname,'Team');
  assert.equal((await post({email:'team@trantergrey.com',nickname:'New',expectedUpdatedAt:'now'})).status,200);
  db.prepare('INSERT INTO admin_team_directory_archive VALUES(?,?,?,?)').run('former@trantergrey.com','Former','now','now');
  assert.equal((await post({email:'former@trantergrey.com',nickname:'Duplicate'})).status,409);
  const result=await handlers.team.onRequestGet({env,request:new Request('https://app.test/api/admin/team-members',{headers:{cookie}})});
  const body=await result.json();assert.equal(body.members.length,1);assert.equal(body.archivedMembers.length,1);
  assert.equal(body.members[0].nickname,'New');
  for(let i=0;i<101;i++)db.prepare('INSERT INTO admin_team_directory_archive VALUES(?,?,?,?)').run(`former-${i}@trantergrey.com`,`Former ${i}`,'now','now');
  const get=offset=>handlers.team.onRequestGet({env,request:new Request('https://app.test/api/admin/team-members?archivedOffset='+offset,{headers:{cookie}})});
  const first=await(await get(0)).json(),last=await(await get(first.nextArchivedOffset)).json();
  assert.equal(first.archivedTotal,102);assert.equal(first.archivedMembers.length,100);assert.equal(last.archivedMembers.length,2);assert.equal(last.nextArchivedOffset,null);
  assert.equal((await get(-1)).status,400);
 }finally{db.close();}
});

test('request guards bound streamed JSON, reject cross-site cookie writes and share public rate limits', async () => {
 const {db,env}=fixture();try {
  db.exec(await readFile('migrations/0054_integration_health.sql','utf8'));
  const guard=(path,options)=>handlers.safety.requestSafety(new Request('https://app.test'+path,options),env);
  assert.equal((await guard('/api/admin/production-board/cards',{method:'POST',headers:{cookie:'tg_admin=x',origin:'https://evil.test'}})).status,403);
  assert.equal((await guard('/api/contact',{method:'POST',headers:{'content-type':'text/plain'},body:'{}'})).status,415);
  const stream=new ReadableStream({start(controller){controller.enqueue(new Uint8Array(1024*1024+1));controller.close();}});
  assert.equal((await guard('/api/contact',{method:'POST',headers:{'content-type':'application/json'},body:stream,duplex:'half'})).status,413);
  for(let i=0;i<6;i++)assert.equal(await guard('/api/contact',{method:'POST',headers:{'content-type':'application/json','CF-Connecting-IP':'192.0.2.1'},body:'{}'}),null);
  assert.equal((await guard('/api/contact',{method:'POST',headers:{'content-type':'application/json','CF-Connecting-IP':'192.0.2.1'},body:'{}'})).status,429);
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM integration_rate_limits').all()).includes('192.0.2.1'));
 } finally {db.close();}
});

test('password authentication and legacy sessions fail closed even with the old secret configured', async () => {
  const { db, env, request } = fixture();
  try {
    db.prepare('INSERT INTO admin_sessions VALUES(?,?,?,?)').run('old', '9999', 'Admin', null);
    assert.equal(await handlers.auth.adminSession(request('tg_admin=old'), env), null);
    const response = await handlers.login.onRequestPost({ env, request: new Request('https://app.test/api/admin/login', { method: 'POST', body: new URLSearchParams({ password: 'old-secret' }) }) });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('set-cookie'), null);
    assert.deepEqual(await (await handlers.config.onRequestGet({ env })).json(), { google: true, password: false });
    assert.equal(handlers.auth.configured({ ADMIN_PASSWORD: 'old-secret' }), false);
    await assert.rejects(handlers.auth.adminCookie(env, { name: 'Admin' }));
    await assert.rejects(handlers.auth.adminCookie(env, { name: 'Outsider', email: 'outsider@example.com' }));
  } finally { db.close(); }
});

test('sanitizer preserves Basecamp formatting, colors, mentions, checklists, attachments and app controls', () => {
  const html = '<h1>Title</h1><div><strong>Bold</strong><em>Italic</em><del>Old</del><br><span style="color:rgb(207, 0, 0);background-color:rgb(242, 237, 255)">Color</span></div><ol start="3"><li value="4">Item</li></ol><bc-mention class="mentionable-person">Team</bc-mention><bc-attachment content-type="image/png"><figure class="production-imported-attachment production-imported-attachment--image"><img src="/api/admin/production-board/attachments/file" width="640" alt="Photo"><figcaption>Caption</figcaption></figure></bc-attachment><ul class="production-note-checklist"><li><input type="checkbox" checked>Task</li></ul><iframe src="https://player.mux.com/abcdef" allowfullscreen></iframe><button type="button" data-copy-public-link="/watch/demo">Copy public link</button>';
  const result = clean(html);
  for (const expected of ['<h1>Title</h1>', '<strong>Bold</strong>', '<em>Italic</em>', '<del>Old</del>', 'color:rgb(207, 0, 0)', 'background-color:rgb(242, 237, 255)', 'start="3"', 'value="4"', 'mentionable-person', 'production-imported-attachment--image', 'width="640"', '<figcaption>Caption</figcaption>', 'type="checkbox"', 'checked', 'https://player.mux.com/abcdef', 'data-copy-public-link="/watch/demo"']) assert.ok(result.includes(expected), expected);
  assert.equal(clean(result), result);
});

test('sanitizer removes executable HTML, encoded URL attacks, dangerous CSS and embedded documents', () => {
  const payloads = [
    '<img src="/photo" onerror="alert(1)"><script>alert(1)</script>',
    '<a href="java&#x73;cript:alert(1)">link</a>',
    '<a href="java&#10;script:alert(1)">link</a>',
    '<iframe src="https://evil.test" srcdoc="<script>alert(1)</script>"></iframe>',
    '<svg onload="alert(1)"><foreignObject><img src=x onerror=alert(1)></foreignObject><animate attributeName="href" values="javascript:alert(1)" /></svg>',
    '<math><mtext><img src=x onerror=alert(1)></mtext></math>',
    '<span style="position:fixed;background-image:url(https://evil.test);color:expression(alert(1))">text</span>',
    '<form action="https://evil.test"><input name="secret" type="password"></form>',
    '<img src="data:image/svg+xml,<svg onload=alert(1)>">',
  ];
  for (const payload of payloads) {
    const result = clean(payload);
    assert.doesNotMatch(result, /<script|onerror|onload|javascript:|srcdoc|<foreignobject|<animate|<math|position:|background-image|expression\(|<form|type="password"|data:image/i);
    assert.doesNotMatch(result, /src="https:\/\/evil.test/);
  }
});

test('future imports sanitize display HTML while retaining source JSON', async () => {
  const calls = [];
  const env = { TG_DATA: {
    prepare(sql) { return { bind(...args) { calls.push({ sql, args }); return this; }, async run() {} }; },
    async batch() {},
  } };
  const description = '<h2>Keep heading</h2><img src="/photo" onerror="alert(1)">';
  await handlers.import.importProductionSnapshot(env, { sourceBoardId: 'board', columns: [{ id: 'column', title: 'Column', cards: [{ id: 'card', title: 'Card', description }] }] });
  const insert = calls.find(c => c.sql.startsWith('INSERT INTO production_cards'));
  assert.equal(insert.args[5], clean(description));
  assert.equal(JSON.parse(insert.args[13]).description, description);
});

test('existing records are sanitized at the card API boundary without database writes', async () => {
  const dirty = '<h2>Existing</h2><img src="/photo" onerror="alert(1)">';
  const env = { TG_DATA: { prepare(sql) { return {
    bind() { return this; },
    async first() {
      if (sql.includes('FROM admin_sessions')) return { name: 'Team', email: 'team@trantergrey.com' };
      if (sql.includes('SELECT p.*')) return { source_id: 'source', notes_html: dirty, source_notes_html: dirty, description_html: dirty };
      throw new Error(sql);
    },
    async all() {
      if (sql.includes('FROM production_comments')) return { results: [{ body_html: dirty }] };
      if (sql.includes('FROM production_local_comments')) return { results: [{ bodyHtml: dirty }] };
      return { results: [] };
    },
    async run() { throw new Error('Read must not write'); },
  }; } } };
  const response = await handlers.card.onRequestGet({ env, params: { id: 'card' }, request: new Request('https://app.test/api/admin/production-board/card', { headers: { cookie: 'tg_admin=test' } }) });
  assert.equal(response.status, 200);
  const data = await response.json();
  for (const html of [data.card.notes_html, data.card.description_html, data.card.source_notes_html, data.comments[0].body_html, data.localComments[0].bodyHtml]) assert.equal(html, clean(dirty));
});

test('HTML sanitization runs in the actual Workers runtime, including color styles', async () => {
  const { Miniflare, convertV4MiniflareOptions } = await import('miniflare');
  const bundle = await build({
    stdin: { contents: `import { sanitizeProductionHtml } from './lib/production-html';
      export default { async fetch(request) { return new Response(sanitizeProductionHtml(await request.text())); } };`, resolveDir: process.cwd() },
    bundle: true, format: 'esm', platform: 'browser', write: false,
  });
  const mf = new Miniflare(convertV4MiniflareOptions({ workers: [{ name: 'sanitizer', compatibilityDate: '2026-10-20', modules: true, script: bundle.outputFiles[0].text }] }));
  try {
    const response = await mf.dispatchFetch('https://sanitizer.test/', { method: 'POST', body: '<h2 style="color:rgb(207, 0, 0)" onclick="alert(1)">Title</h2><script>alert(1)</script>' });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), '<h2 style="color:rgb(207, 0, 0)">Title</h2>');
  } finally { await mf.dispose(); }
});
