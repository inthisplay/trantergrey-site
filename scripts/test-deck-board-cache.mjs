import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const dir = await mkdtemp(join(tmpdir(), 'tg-deck-cache-'));
const modules = {};
for (const [name, entry] of Object.entries({ board: 'functions/api/admin/production-board.ts', card: 'functions/api/admin/production-board/[id].ts', reader: 'lib/deck-board-reader.ts', commands: 'functions/_lib/production-commands.ts', columns: 'functions/api/internal/v1/boards/production.ts', team: 'lib/team-deck-reader.ts' })) {
  await build({ entryPoints: [entry], bundle: true, platform: 'browser', format: 'esm', outfile: join(dir, name + '.mjs') });
  modules[name] = await import(pathToFileURL(join(dir, name + '.mjs')));
}
after(() => rm(dir, { recursive: true, force: true }));
const migrations = await Promise.all(['0008_production_board','0009_production_card_overrides','0010_production_card_work_fields','0011_production_card_sort_order','0012_production_column_controls','0013_production_comment_blocks','0015_production_comment_authors','0017_internal_api_foundation','0023_production_column_colors','0025_production_card_deletions','0035_card_media_gallery','0050_production_card_signals','0051_comment_questions','0024_deck_history','0059_comment_retries'].map(name => readFile('migrations/' + name + '.sql', 'utf8')));
const bylineMigration = await readFile('migrations/0066_deck_byline_revision.sql', 'utf8');
const revisionMigration = await readFile('migrations/0065_deck_board_revision.sql', 'utf8');
function fixture(t) {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  db.exec('PRAGMA foreign_keys=ON');
  migrations.forEach(sql => db.exec(sql));
  db.exec(`CREATE TABLE admin_sessions(id TEXT,user_name TEXT,user_email TEXT,expires_at TEXT);
    CREATE TABLE client_directory(name TEXT PRIMARY KEY,created_at TEXT);
    CREATE TABLE admin_team_directory(nickname TEXT);
    INSERT INTO admin_sessions VALUES('fixture','Fixture','fixture@trantergrey.com','9999');
    INSERT INTO production_columns(source_id,name,imported_at) VALUES('edit','Edit','now'),('done','Done','now');
    INSERT INTO production_cards(id,source_id,column_source_id,title,created_at,source_json,imported_at) VALUES('card','source','edit','Initial title','2026-11-30T12:00:00Z','{}','now');`);
  db.exec(revisionMigration); db.exec(bylineMigration);
  const queries = []; let hook = () => {};
  const env = { GOOGLE_CLIENT_ID: 'fixture', GOOGLE_CLIENT_SECRET: 'fixture', TG_DATA: {
    prepare(sql) {
      let values = [];
      const execute = () => { queries.push(sql); hook(sql); return db.prepare(sql).all(...values); };
      return { bind(...args) { values = args; return this; }, async first() { return execute()[0] ?? null; }, async all() { return { results: execute() }; }, async run() { execute(); } };
    },
    async batch(statements) {
      db.exec('BEGIN');
      try { for (const statement of statements) await statement.run(); db.exec('COMMIT'); }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
  }};
  const read = (etag, authenticated = true) => modules.board.onRequestGet({ env, request: new Request('https://fixture.test/api/admin/production-board', { headers: { ...(authenticated ? { cookie: 'tg_admin=fixture' } : {}), ...(etag ? { 'If-None-Match': etag } : {}) } }) });
  return { db, env, read, queries, hook(fn) { hook = fn; } };
}
test('unchanged authenticated reads skip every full board query and reject expired sessions', async t => {
  const f = fixture(t); const first = await f.read();
  assert.equal(first.status, 200);
  assert.equal((await first.json()).cards[0].title, 'Initial title');
  const etag = first.headers.get('ETag'); assert.ok(etag);
  f.queries.length = 0;
  const unchanged = await f.read(`"other", W/${etag}`);
  assert.equal(unchanged.status, 304); assert.equal(await unchanged.text(), '');
  assert.equal(f.queries.length, 2, 'only authentication and revision queries');
  assert.ok(f.queries.every(sql => !sql.includes('JOIN')));
  assert.match(unchanged.headers.get('Cache-Control'), /private.*no-store/);
  assert.equal((await f.read(etag, false)).status, 401);
  f.db.exec('DELETE FROM admin_sessions');
  assert.equal((await f.read(etag)).status, 401);
});
test('every board input invalidates the validator for inserts, edits and deletions', async t => {
  const f = fixture(t);
  const writes = [
    ["INSERT INTO production_column_overrides(column_source_id,name,edited_at) VALUES('edit','Editing','now')", "UPDATE production_column_overrides SET name='Changed'", 'DELETE FROM production_column_overrides'],
    ["INSERT INTO production_card_overrides(card_source_id,title,edited_at) VALUES('source','Saved','now')", "UPDATE production_card_overrides SET title='Changed'", 'DELETE FROM production_card_overrides'],
    ["INSERT INTO production_card_signals(card_source_id,attention) VALUES('source','Review')", "UPDATE production_card_signals SET attention='Changed'", 'DELETE FROM production_card_signals'],
    ["INSERT INTO production_comments(source_id,card_source_id,body_html,source_json,imported_at) VALUES('comment','source','Body','{}','now')", "UPDATE production_comments SET body_html='Changed'", 'DELETE FROM production_comments'],
    ["INSERT INTO production_local_comments(id,card_source_id,body_html,author_name,created_at) VALUES('local','source','Body','Fixture','now')", "UPDATE production_local_comments SET is_question=1", 'DELETE FROM production_local_comments'],
    ["INSERT INTO production_gallery(id,card_source_id,filename,content_type,byte_size,r2_key,title,uploaded_by,created_at,updated_at) VALUES('media','source','image.png','image/png',1,'key','Image','Fixture','now','now')", "UPDATE production_gallery SET deleted_at='now'", 'DELETE FROM production_gallery'],
    ["INSERT INTO client_directory VALUES('Client','now')", "UPDATE client_directory SET name='Changed'", 'DELETE FROM client_directory'],
    ["INSERT INTO admin_team_directory VALUES('Fixture')", "UPDATE admin_team_directory SET nickname='Changed'", 'DELETE FROM admin_team_directory'],
    ["INSERT INTO production_cards(id,source_id,column_source_id,title,source_json,imported_at) VALUES('second','second','edit','Second','{}','now')", "UPDATE production_cards SET title='Changed' WHERE id='second'", "DELETE FROM production_cards WHERE id='second'"],
    ["INSERT INTO production_columns(source_id,name,imported_at) VALUES('new','New','now')", "UPDATE production_columns SET name='Changed' WHERE source_id='new'", "DELETE FROM production_columns WHERE source_id='new'"],
  ];
  for (const sql of writes.flat()) {
    const before = (await f.read()).headers.get('ETag');
    f.db.exec(sql);
    const after = await f.read(before);
    assert.equal(after.status, 200, sql);
    assert.notEqual(after.headers.get('ETag'), before, sql);
  }
});
test('a write during board queries is retried before a new ETag is returned', async t => {
  const f = fixture(t); let changed = false;
  f.hook(sql => {
    if (!changed && sql.includes('FROM production_cards p LEFT JOIN')) {
      changed = true;
      f.db.exec("INSERT INTO production_card_overrides(card_source_id,title,edited_at,column_source_id) VALUES('source','Newest title','now','done')");
    }
  });
  const response = await f.read(); const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.cards[0].title, 'Newest title');
  assert.equal(body.columns.find(column => column.sourceId === 'done').cardsCount, 1);
  assert.equal((await f.read(response.headers.get('ETag'))).status, 304);
});
test('rolled-back writes preserve the validator and stale card saves still return conflict', async t => {
  const f = fixture(t); const before = (await f.read()).headers.get('ETag');
  f.db.exec("BEGIN; INSERT INTO production_card_overrides(card_source_id,title,edited_at) VALUES('source','Rolled back','later'); ROLLBACK;");
  assert.equal((await f.read(before)).status, 304);
  f.db.exec("INSERT INTO production_card_overrides(card_source_id,title,edited_at) VALUES('source','Other person','2026-11-30T13:00:00Z')");
  const current = await f.read(before); assert.equal(current.status, 200);
  const response = await modules.card.onRequestPatch({ env: f.env, params: { id: 'card' }, request: new Request('https://fixture.test/card', { method: 'PATCH', headers: { cookie: 'tg_admin=fixture' }, body: JSON.stringify({ expectedUpdatedAt: '2026-11-30T12:00:00Z', title: 'My stale draft', notes: '', client: '', assignedTo: '', dueOn: '', columnSourceId: 'edit', archived: false }) }) });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /draft is preserved/);
  assert.equal(f.db.prepare('SELECT title FROM production_card_overrides').get().title, 'Other person');
  assert.equal((await f.read(current.headers.get('ETag'))).status, 304);
});

test('browser revalidates without parsing 304 and retains the exact accepted board', async t => {
  const reader = modules.reader.createDeckBoardReader(); let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    assert.equal(init.cache, 'no-store');
    if (++calls === 1) { assert.equal(init.headers['If-None-Match'], undefined); return Response.json({ cards: ['original'] }, { headers: { ETag: '"one"' } }); }
    assert.equal(init.headers['If-None-Match'], '"one"');
    return new Response(null, { status: 304 });
  });
  const board = await reader();
  assert.deepEqual(board, { cards: ['original'] });
  assert.equal(await reader(), board);
  assert.equal(await reader(), board);
});
test('aborted and out-of-order browser responses cannot advance the accepted validator', async t => {
  const reader = modules.reader.createDeckBoardReader();
  const waiting = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => new Promise(resolve => waiting.push({ init, resolve })));
  const initial = reader();
  waiting.shift().resolve(Response.json({ value: 'initial' }, { headers: { ETag: '"one"' } }));
  assert.deepEqual(await initial, { value: 'initial' });
  const abort = new AbortController(); const cancelled = reader(abort.signal); const pending = waiting.shift();
  abort.abort(); pending.resolve(Response.json({ value: 'cancelled' }, { headers: { ETag: '"ignored"' } }));
  assert.equal(await cancelled, null);
  const older = reader(); const old = waiting.shift();
  assert.equal(old.init.headers['If-None-Match'], '"one"');
  const newer = reader(); const latest = waiting.shift();
  latest.resolve(Response.json({ value: 'latest' }, { headers: { ETag: '"two"' } }));
  assert.deepEqual(await newer, { value: 'latest' });
  old.resolve(Response.json({ value: 'old' }, { headers: { ETag: '"old"' } }));
  assert.equal(await older, null);
  const unchanged = reader(); const next = waiting.shift();
  assert.equal(next.init.headers['If-None-Match'], '"two"');
  next.resolve(new Response(null, { status: 304 }));
  assert.deepEqual(await unchanged, { value: 'latest' });
});
test('failed reads retain the validator and sign-out clears cached private data', async t => {
  const reader = modules.reader.createDeckBoardReader(); let calls = 0; let redirected = '';
  const previousLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { replace: url => { redirected = url; } } });
  t.after(() => { if (previousLocation) Object.defineProperty(globalThis, 'location', previousLocation); else delete globalThis.location; });
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    calls++;
    if (calls === 1) return Response.json({ value: 'private' }, { headers: { ETag: '"one"' } });
    if (calls === 2) return Response.json({ error: 'Unavailable' }, { status: 503, headers: { ETag: '"bad"' } });
    if (calls === 3) { assert.equal(init.headers['If-None-Match'], '"one"'); return Response.json({}, { status: 401 }); }
    assert.equal(init.headers['If-None-Match'], undefined);
    return Response.json({ value: 'new session' }, { headers: { ETag: '"two"' } });
  });
  await reader(); await assert.rejects(reader(), /Unavailable/);
  assert.equal(await reader(), null); assert.match(redirected, /login/);
  assert.deepEqual(await reader(), { value: 'new session' });
});

test('expired desktop board sessions return to the website or PWA entry point', async t => {
  let redirected = '';
  const previousLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { replace: url => { redirected = url; } } });
  t.after(() => { if (previousLocation) Object.defineProperty(globalThis, 'location', previousLocation); else delete globalThis.location; });
  t.mock.method(globalThis, 'fetch', async () => Response.json({}, { status: 401 }));
  for (const destination of ['/admin/production', '/app/deck']) {
    const reader = destination === '/admin/production' ? modules.reader.createDeckBoardReader() : modules.reader.createDeckBoardReader(destination);
    assert.equal(await reader(), null);
    assert.equal(new URL(redirected, 'https://fixture.test').searchParams.get('next'), destination);
  }
});

test('shared API and MCP move/comment commands invalidate the website board', async t => {
  const f = fixture(t); const before = (await f.read()).headers.get('ETag');
  await modules.commands.moveProductionCard(f.env, 'card', { columnSourceId: 'done', expectedUpdatedAt: '2026-11-30T12:00:00Z' }, 'Fixture');
  const moved = await f.read(before); assert.equal(moved.status, 200);
  assert.equal((await moved.json()).cards[0].columnSourceId, 'done');
  await modules.commands.addProductionComment(f.env, 'card', { requestId: crypto.randomUUID(), bodyHtml: '<p>Review?</p>', bodyJson: '[]' }, { name: 'Fixture', email: 'fixture@trantergrey.com' });
  const commented = await f.read(moved.headers.get('ETag')); assert.equal(commented.status, 200);
  assert.equal((await commented.json()).cards[0].commentsCount, 1);
});
test('continuous writes yield a retryable response without caching a mixed board', async t => {
  const f = fixture(t); let changes = 0;
  f.hook(sql => { if (sql.includes('FROM production_cards p LEFT JOIN')) { changes++; f.db.exec("UPDATE production_cards SET title='Changing' WHERE id='card'"); } });
  const response = await f.read();
  assert.equal(response.status, 503); assert.equal(response.headers.get('ETag'), null);
  assert.equal(changes, 3);
});

function tabStorage(t, initial) {
  const values = new Map(initial ? [['tg-deck-board-v2', initial]] : []);
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  }});
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous); else delete globalThis.sessionStorage; });
  return values;
}
test('page reload revalidates its per-tab snapshot before returning any saved board', async t => {
  tabStorage(t);
  const body = { cards: [{ title: 'Saved board' }], columns: [], clients: [], assignees: [] };
  let calls = 0; let release;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    if (++calls === 1) return Response.json(body, { headers: { ETag: 'W/"deck-board-v2-9"' } });
    assert.equal(init.headers['If-None-Match'], 'W/"deck-board-v2-9"');
    return new Promise(resolve => { release = resolve; });
  });
  await modules.reader.createDeckBoardReader()();
  const reloaded = modules.reader.createDeckBoardReader(); let displayed = false;
  const reading = reloaded().then(board => { displayed = true; return board; });
  await Promise.resolve(); assert.equal(displayed, false);
  release(new Response(null, { status: 304 }));
  assert.deepEqual(await reading, body);
});
test('changed revisions replace the saved per-tab board and invalid storage triggers a full read', async t => {
  const storage = tabStorage(t, JSON.stringify({ etag: '"deck-board-v2-1"', board: { cards: ['old'], columns: [], clients: [], assignees: [] } }));
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    assert.equal(init.headers['If-None-Match'], '"deck-board-v2-1"');
    return Response.json({ cards: ['new'], columns: [], clients: [], assignees: [] }, { headers: { ETag: '"deck-board-v2-2"' } });
  });
  const body = await modules.reader.createDeckBoardReader()();
  assert.deepEqual(body.cards, ['new']);
  assert.equal(JSON.parse(storage.get('tg-deck-board-v2')).etag, '"deck-board-v2-2"');
  storage.set('tg-deck-board-v2', '{malformed');
  t.mock.method(globalThis, 'fetch', async (_url, init) => { assert.equal(init.headers['If-None-Match'], undefined); return Response.json({ cards: [] }); });
  assert.deepEqual(await modules.reader.createDeckBoardReader()(), { cards: [] });
  assert.equal(storage.has('tg-deck-board-v2'), false);
});

test('PWA and MCP column reads authenticate before revision checks and invalidate on card edits', async t => {
  const f = fixture(t);
  const read = (etag, auth = true) => modules.columns.onRequestGet({ env: f.env, request: new Request('https://fixture.test/api/internal/v1/boards/production', { headers: { ...(auth ? { cookie: 'tg_admin=fixture' } : {}), ...(etag ? { 'If-None-Match': etag } : {}) } }) });
  const first = await read(); assert.equal(first.status, 200);
  const etag = first.headers.get('ETag'); f.queries.length = 0;
  assert.equal((await read(etag)).status, 304); assert.equal(f.queries.length, 2);
  assert.equal((await read(etag, false)).status, 401);
  f.db.exec("UPDATE production_cards SET title='Changed' WHERE id='card'");
  assert.equal((await read(etag)).status, 200);
});
test('PWA reload and idle polls revalidate the complete saved view without repeating card queries', async t => {
  tabStorage(t); let pages = 0; let revision = 1;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.includes('/boards/')) {
      if (init.headers?.['If-None-Match'] === `W/"deck-columns-v1-${revision}"`) return new Response(null, { status: 304 });
      return Response.json({ data: { columns: [{ id: 'edit', name: 'Edit', cardCount: 1 }] } }, { headers: { ETag: `W/"deck-columns-v1-${revision}"` } });
    }
    pages++; return Response.json({ data: [{ id: 'card', title: `Title ${revision}` }], meta: { nextCursor: null } });
  });
  const reader = modules.team.createTeamDeckReader(); const first = await reader.read({});
  assert.equal(first.cardsByColumn.edit.items[0].title, 'Title 1');
  assert.equal(await reader.read(first.cardsByColumn), first);
  const reloaded = await modules.team.createTeamDeckReader().read({});
  assert.equal(reloaded.cardsByColumn.edit.items[0].title, 'Title 1'); assert.equal(pages, 1);
  revision = 2;
  assert.equal((await reader.read(first.cardsByColumn)).cardsByColumn.edit.items[0].title, 'Title 2');
  assert.equal(pages, 2);
});
test('PWA changes during pagination restart the read and preserve loaded depth', async t => {
  let revision = 1; let pages = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.includes('/boards/')) {
      if (init.headers?.['If-None-Match'] === `"deck-columns-v1-${revision}"`) return new Response(null, { status: 304 });
      return Response.json({ data: { columns: [{ id: 'edit', name: 'Edit', cardCount: 75 }] } }, { headers: { ETag: `"deck-columns-v1-${revision}"` } });
    }
    pages++; if (pages === 1) revision = 2;
    const offset = Number(new URL(url, 'https://fixture.test').searchParams.get('cursor')) || 0;
    return Response.json({ data: Array.from({ length: 30 }, (_, index) => ({ id: String(index + offset), title: `Revision ${revision}` })), meta: { nextCursor: String(offset + 30) } });
  });
  const view = await modules.team.createTeamDeckReader().read({ edit: { items: Array(60).fill({}), nextCursor: '60' } });
  assert.equal(pages, 4); assert.equal(view.cardsByColumn.edit.items.length, 60);
  assert.equal(new Set(view.cardsByColumn.edit.items.map(card => card.id)).size, 60);
  assert.equal(view.cardsByColumn.edit.nextCursor, '60');
});
test('PWA aborted reads and writes cannot publish a background snapshot', async t => {
  let release;
  t.mock.method(globalThis, 'fetch', async () => new Promise(resolve => { release = resolve; }));
  const reader = modules.team.createTeamDeckReader();
  const pending = reader.read({}); reader.invalidate(); release(new Response(null, { status: 304 }));
  assert.equal(await pending, null);
  const controller = new AbortController(); const aborted = reader.read({}, controller.signal);
  controller.abort(); release(new Response(null, { status: 304 }));
  assert.equal(await aborted, null);
});

test('card bylines track content authors and ignore moves, deleted content and unknown identities', async t => {
  const f = fixture(t);
  const byline = async () => (await (await f.read()).json()).cards[0].byline;
  f.db.exec(`UPDATE production_cards SET source_json='{"createdBy":"Creator"}' WHERE id='card'`);
  assert.deepEqual(await byline(), { author: 'Creator', kind: 'created' });
  f.db.exec(`INSERT INTO production_local_comments(id,card_source_id,body_html,author_name,created_at) VALUES('byline-comment','source','Video or comment','Commenter','2026-12-01T12:00:00Z')`);
  assert.deepEqual(await byline(), { author: 'Commenter', kind: 'content' });
  f.db.exec(`INSERT INTO production_gallery(id,card_source_id,filename,content_type,byte_size,r2_key,title,uploaded_by,created_at,updated_at) VALUES('casting','source','image.png','image/png',1,'key','Casting','Uploader','2026-12-02T12:00:00Z','2026-12-02T12:00:00Z')`);
  assert.deepEqual(await byline(), { author: 'Uploader', kind: 'content' });
  f.db.exec(`UPDATE production_gallery SET deleted_at='2026-12-03' WHERE id='casting'`);
  assert.equal((await byline()).author, 'Commenter');
  f.db.exec(`INSERT INTO production_card_edit_log VALUES('move-byline','source','2026-12-04T12:00:00Z','Mover','{"columnSourceId":"edit"}','{"columnSourceId":"done"}')`);
  assert.equal((await byline()).author, 'Commenter');
  f.db.exec(`INSERT INTO production_card_edit_log VALUES('notes-byline','source','2026-12-05T12:00:00Z','Writer','{"notes":"Old notes"}','{"notes":"New notes"}')`);
  assert.equal((await byline()).author, 'Writer');
  const tag = (await f.read()).headers.get('ETag');
  f.db.exec(`INSERT INTO production_attachments(source_id,card_source_id,filename,status,source_json,imported_at) VALUES('local-attachment-byline','source','file.pdf','stored','{"uploadedAt":"2026-12-06T12:00:00Z","uploadedBy":"File uploader"}','now')`);
  assert.equal((await f.read(tag)).status, 200);
  assert.equal((await byline()).author, 'File uploader');
  f.db.exec(`INSERT INTO production_local_comments(id,card_source_id,body_html,author_name,created_at) VALUES('unknown','source','Content','Unknown author','2026-12-07T12:00:00Z')`);
  assert.deepEqual(await byline(), { author: null, kind: 'content' }, 'never credit an earlier author for newer unattributed content');
  f.db.exec(`UPDATE production_local_comments SET deleted_at='now' WHERE id='unknown'`);
  assert.equal((await byline()).author, 'File uploader');
});
