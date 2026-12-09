import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const directory = await mkdtemp(join(tmpdir(), 'tg-mux-project-test-'));
after(() => rm(directory, { recursive: true, force: true }));
const bundle = join(directory, 'route.mjs');
await build({ entryPoints: ['functions/api/admin/video-projects.ts'], bundle: true, platform: 'node', format: 'esm', outfile: bundle });
const { onRequestPost } = await import(pathToFileURL(bundle));
const migrations = await Promise.all(['0005_mux_library', '0018_mux_library_snapshot', '0019_mux_library_browse_index', '0058_media_safety', '0064_mux_catalog_consistency'].map(n => readFile(`migrations/${n}.sql`, 'utf8')));

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE admin_sessions(id TEXT,user_name TEXT,user_email TEXT,expires_at TEXT);
    INSERT INTO admin_sessions VALUES('session','Tester','test@trantergrey.com','9999');
    CREATE TABLE archive_imports(asset_id TEXT,vimeo_id TEXT,upload_id TEXT);
    CREATE TABLE archive_videos(vimeo_id TEXT,title TEXT,created_at TEXT,client TEXT,folder TEXT);
    CREATE TABLE client_directory(name TEXT PRIMARY KEY,created_at TEXT);`);
  migrations.forEach(sql => db.exec(sql));
  const asset = (id, policy = 'public') => ({ id, playbackId: id + 'Playback', playbackPolicy: policy, status: 'ready', aspectRatio: id === 'wide' ? '16:9' : '9:16' });
  const now = new Date().toISOString();
  const saveAsset = (value) => db.prepare('INSERT OR REPLACE INTO mux_library_assets VALUES(?,?,?,?)').run(value.id,'fixture',JSON.stringify(value),now);
  db.prepare('INSERT INTO mux_library_snapshot_state VALUES(?,?,?)').run('library','fixture',now);
  saveAsset(asset('wide')); saveAsset(asset('tall'));
  const seed = (id, slug, variants) => db.prepare('INSERT INTO mux_video_projects VALUES(?,?,?,?,?)')
    .run(id, slug, JSON.stringify({ id, slug, variants: variants.map(assetId => ({assetId})), updatedAt: now, collectionIds: [] }), now, now);
  seed('wide-page','old-wide',['wide']); seed('tall-page','old-tall',['tall']);
  const projects = () => db.prepare('SELECT * FROM mux_video_projects ORDER BY slug').all();
  let beforeBatch = () => {};
  const env = { GOOGLE_CLIENT_ID: 'fixture', GOOGLE_CLIENT_SECRET: 'fixture', TG_DATA: {
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async first() { return db.prepare(sql).get(...values) ?? null; },
        async all() { return { results: db.prepare(sql).all(...values) }; },
        async run() { return db.prepare(sql).run(...values); },
        execute() { return /^SELECT\b/i.test(sql) ? db.prepare(sql).all(...values) : db.prepare(sql).run(...values); },
      };
    },
    async batch(statements) {
      beforeBatch(); db.exec('BEGIN');
      try { const results = statements.map(s => s.execute()); db.exec('COMMIT'); return results; }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
  } };
  const post = (overrides = {}) => onRequestPost({ env, request: new Request('https://fixture.test/api/admin/video-projects', {
    method: 'POST', headers: { Cookie: 'tg_admin=session', 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'New Group', slug: 'new-group', mergeExisting: true, variants: [{ assetId: 'wide' }, { assetId: 'tall' }], ...overrides }),
  }) });
  return { db, asset, saveAsset, seed, projects, post, setBeforeBatch: (fn) => { beforeBatch = fn; } };
}

test('invalid playback leaves the existing pages and their exact URLs intact', async t => {
  const f = fixture(t);
  f.saveAsset(f.asset('tall', 'signed'));
  const before = f.projects();
  const result = await f.post();
  assert.equal(result.status, 400);
  assert.match((await result.json()).error, /public Mux playback/);
  assert.deepEqual(f.projects(), before);
});

test('an insert failure rolls back both original deletes', async t => {
  const f = fixture(t);
  f.db.exec("CREATE TRIGGER fail_insert BEFORE INSERT ON mux_video_projects WHEN NEW.slug='new-group' BEGIN SELECT RAISE(ABORT,'fixture insert failure'); END;");
  const before = f.projects();
  const result = await f.post();
  assert.equal(result.status, 400);
  assert.match((await result.json()).error, /Could not save the video group/);
  assert.deepEqual(f.projects(), before);
});

test('a changed source aborts regrouping without overwriting the concurrent edit', async t => {
  const f = fixture(t);
  f.setBeforeBatch(() => f.db.exec("UPDATE mux_video_projects SET updated_at='edited' WHERE id='wide-page';"));
  assert.equal((await f.post()).status, 400);
  assert.deepEqual(f.projects().map(row => row.slug), ['old-tall', 'old-wide']);
  assert.equal(f.projects()[1].updated_at, 'edited');
});

test('a newly overlapping project aborts regrouping without deleting existing pages', async t => {
  const f = fixture(t);
  f.setBeforeBatch(() => f.seed('new-page', 'concurrent', ['wide']));
  assert.equal((await f.post()).status, 400);
  assert.deepEqual(f.projects().map(row => row.slug), ['concurrent', 'old-tall', 'old-wide']);
});

test('a successful group retains the existing URL and variant ordering rules', async t => {
  const f = fixture(t);
  const response = await f.post();
  assert.equal(response.status, 201);
  const { project } = await response.json();
  assert.equal(project.slug, 'new-group');
  assert.deepEqual(project.variants.map(v => [v.assetId,v.order]), [['wide',0],['tall',1]]);
  assert.deepEqual(f.projects().map(row => row.slug), ['new-group']);
});

test('failed client registration also rolls back a merge', async t => {
  const f = fixture(t);
  f.db.exec("CREATE TRIGGER fail_client BEFORE INSERT ON client_directory BEGIN SELECT RAISE(ABORT,'fixture registration failure'); END;");
  const before = f.projects();
  assert.equal((await f.post({client:'New Client'})).status, 400);
  assert.deepEqual(f.projects(), before);
});

test('successful merge registers the client and invalidates the browse index', async t => {
  const f = fixture(t);
  f.db.exec("INSERT INTO mux_library_browse_state (id,refresh_id,refreshed_at,asset_count,revision) VALUES('library','old','2026-01-01',2,0)");
  assert.equal((await f.post({client:'New Client'})).status, 201);
  assert.equal(f.db.prepare("SELECT name FROM client_directory").get().name, 'New Client');
  assert.equal(f.db.prepare("SELECT refreshed_at FROM mux_library_browse_state WHERE id='library'").get().refreshed_at, null);
});
