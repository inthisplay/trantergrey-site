import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const dir = await mkdtemp(join(tmpdir(), 'tg-catalog-'));
await build({ entryPoints: ['functions/_lib/mux.ts', 'functions/_lib/mux-library.ts', 'functions/_lib/mux-state.ts', 'functions/api/mux/library.ts'], bundle: true, platform: 'node', format: 'esm', outbase: 'functions', outdir: dir });
const mux = await import(pathToFileURL(join(dir, '_lib/mux.js')));
const library = await import(pathToFileURL(join(dir, '_lib/mux-library.js')));
const route = await import(pathToFileURL(join(dir, 'api/mux/library.js')));
const state = await import(pathToFileURL(join(dir, '_lib/mux-state.js')));
after(() => rm(dir, { recursive: true, force: true }));
const migrations = await Promise.all(['0018_mux_library_snapshot', '0019_mux_library_browse_index', '0058_media_safety', '0064_mux_catalog_consistency', '0073_mux_short_url_assignments'].map(name => readFile(`migrations/${name}.sql`, 'utf8')));
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE mux_asset_metadata(asset_id TEXT PRIMARY KEY,client TEXT,title TEXT,tags TEXT,status TEXT,thumbnail_time REAL,downloads_enabled INTEGER,updated_at TEXT);
    CREATE TABLE mux_video_projects(id TEXT PRIMARY KEY,slug TEXT,value TEXT,created_at TEXT,updated_at TEXT);
    CREATE TABLE mux_video_collections(id TEXT PRIMARY KEY,slug TEXT,value TEXT,created_at TEXT,updated_at TEXT);
    CREATE TABLE client_directory(name TEXT PRIMARY KEY);
    CREATE TABLE production_cards(id TEXT,source_id TEXT,title TEXT);
    CREATE TABLE production_card_overrides(card_source_id TEXT,title TEXT,deleted_at TEXT);
    CREATE TABLE production_local_comments(card_source_id TEXT,body_html TEXT,body_json TEXT,deleted_at TEXT);
    CREATE TABLE production_comments(card_source_id TEXT,body_html TEXT);
    CREATE TABLE archive_imports(asset_id TEXT,vimeo_id TEXT,upload_id TEXT);
    CREATE TABLE archive_videos(vimeo_id TEXT,title TEXT,created_at TEXT,client TEXT,folder TEXT);`);
  migrations.forEach(sql => db.exec(sql));
  let hook = () => {};
  const env = { MUX_TOKEN_ID: 'fixture', MUX_TOKEN_SECRET: 'fixture', TG_DATA: {
    prepare(sql) {
      let values = [];
      return { bind(...args) { if (args.length > 100) throw new Error('D1 supports at most 100 bound parameters'); values = args; return this; },
        async first() { hook(sql); return db.prepare(sql).get(...values) ?? null; },
        async all() { hook(sql); return { results: db.prepare(sql).all(...values) }; },
        async run() { hook(sql); return db.prepare(sql).run(...values); },
        execute() { return db.prepare(sql).all(...values); },
      };
    },
    async batch(statements) {
      db.exec('BEGIN');
      try { const results = statements.map(statement => statement.execute()); db.exec('COMMIT'); return results; }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
  }};
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    calls++;
    if (!String(url).includes('assets?')) return Response.json({data:{id:String(url).split('/').at(-1),status:'ready',created_at:1,meta:{name:'Original'},playback_ids:[{id:'play',policy:'public'}]}});
    return Response.json({ data: [{ id: 'asset', status: 'ready', created_at: 1, meta: { name: 'Original' }, playback_ids: [{ id: 'play', policy: 'public' }] }] });
  });
  return { env, db, hook(fn) { hook = fn; }, calls: () => calls };
}
test('saved metadata and collection/group edits survive an older index publication and reload', async t => {
  const f = fixture(t);
  await mux.getMuxLibraryAssets(f.env);
  await library.readMuxLibraryBrowsePage(f.env, {});
  await state.patchMuxMetadata(f.env, 'asset', { title: 'Saved title', tags: ['saved'], status: 'published' });
  let raced = false;
  f.hook(sql => {
    if (!raced && sql.startsWith('INSERT INTO mux_library_browse_state')) {
      raced = true;
      f.db.prepare("UPDATE mux_asset_metadata SET title='Newest title' WHERE asset_id='asset'").run();
      f.db.prepare('INSERT INTO mux_video_collections VALUES(?,?,?,?,?)').run('collection','collection',JSON.stringify({id:'collection',name:'New collection',slug:'collection',tags:['new']}),'now','now');
      f.db.prepare('INSERT INTO mux_video_projects VALUES(?,?,?,?,?)').run('group','group',JSON.stringify({id:'group',slug:'group',title:'New group',variants:[{assetId:'asset'},{assetId:'otherRatio'}],collectionIds:['collection']}),'now','now');
    }
  });
  const page = await library.readMuxLibraryBrowsePage(f.env, {});
  assert.equal(raced, true);
  assert.equal(page.assets[0].title, 'Newest title');
  assert.equal(page.assets[0].libraryStatus, 'published');
  assert.equal((await library.readMuxLibraryBrowsePage(f.env, { query: 'New group' })).total, 1);
  assert.equal((await library.readMuxLibraryBrowsePage(f.env, {})).assets[0].title, 'Newest title');
  assert.equal(f.calls(), 1, 'edits and reloads use the local snapshot');
});
test('library and API/MCP project reads follow solo asset renames without changing group titles', async t => {
  const f = fixture(t);
  f.db.exec(`CREATE TABLE admin_sessions(id TEXT,user_name TEXT,user_email TEXT,expires_at TEXT);
    INSERT INTO admin_sessions VALUES('session','Tester','test@trantergrey.com','9999');`);
  f.db.prepare('INSERT INTO mux_video_projects VALUES(?,?,?,?,?)').run('solo','Solo',JSON.stringify({id:'solo',slug:'Solo',title:'Original Drive filename',variants:[{assetId:'asset'}],collectionIds:[]}),'now','now');
  await state.patchMuxMetadata(f.env,'asset',{title:'Saved campaign title'});
  assert.equal((await library.readEnrichedMuxLibrary(f.env)).projects[0].title,'Saved campaign title');
  const response = await route.onRequestGet({env:f.env,request:new Request('https://fixture.test/api/mux/library?id=asset',{headers:{Cookie:'tg_admin=session'}}),waitUntil(){}});
  assert.equal(response.status,200);
  assert.equal((await response.json()).projects[0].title,'Saved campaign title');
  const raw = JSON.parse(f.db.prepare('SELECT value FROM mux_video_projects').get().value);
  assert.equal(raw.title,'Original Drive filename','reads do not rewrite persisted pages');
  raw.variants.push({assetId:'otherRatio'});
  f.db.prepare('UPDATE mux_video_projects SET value=?').run(JSON.stringify(raw));
  assert.equal((await library.readEnrichedMuxLibrary(f.env)).projects[0].title,'Original Drive filename');
});
test('confirmed deletion survives stale Mux listings, concurrent refreshes, and a fresh reader', async t => {
  const f = fixture(t);
  await mux.getMuxLibraryAssets(f.env);
  await library.readMuxLibraryBrowsePage(f.env, {});
  await mux.deleteMuxAssets(f.env, ['asset']);
  assert.deepEqual(await mux.getMuxLibraryAssets(f.env, { forceRefresh: true }), []);
  assert.equal((await library.readMuxLibraryBrowsePage(f.env, {})).total, 0);
  await assert.rejects(mux.getMuxLibraryAsset(f.env, 'asset'), /not found/);
  const calls = f.calls();
  await mux.deleteMuxAssets(f.env, ['asset']);
  assert.equal(f.calls(), calls, 'retry skips confirmed deletion');
});
test('a snapshot started before an edit cannot publish over the newer revision', async t => {
  const f = fixture(t);
  await mux.getMuxLibraryAssets(f.env);
  const before = f.db.prepare('SELECT refresh_id FROM mux_library_snapshot_state').get().refresh_id;
  let raced = false;
  f.hook(sql => {
    if (!raced && sql.startsWith('INSERT INTO mux_library_snapshot_state')) {
      raced = true;
      f.db.exec("INSERT INTO mux_asset_metadata(asset_id,title) VALUES('asset','Saved during refresh')");
    }
  });
  await mux.getMuxLibraryAssets(f.env, { forceRefresh: true });
  assert.equal(f.db.prepare('SELECT refresh_id FROM mux_library_snapshot_state').get().refresh_id, before);
  assert.equal((await library.readMuxLibraryBrowsePage(f.env, {})).assets[0].title, 'Saved during refresh');
});
test('server lease prevents duplicate full refreshes and always releases on failure', async t => {
  const f = fixture(t);
  await mux.getMuxLibraryAssets(f.env);
  await library.readMuxLibraryBrowsePage(f.env, {});
  f.db.prepare("UPDATE mux_catalog_control SET refresh_until=?").run(Date.now() + 60000);
  assert.equal((await library.refreshMuxLibraryCatalog(f.env)).refreshing, true);
  assert.equal(f.calls(), 1);
  f.db.exec('UPDATE mux_catalog_control SET refresh_until=0');
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('network failure'); });
  await assert.rejects(library.refreshMuxLibraryCatalog(f.env));
  assert.equal(f.db.prepare('SELECT refresh_until FROM mux_catalog_control').get().refresh_until, 0);
  assert.equal((await library.readMuxLibraryBrowsePage(f.env, {})).total, 1);
});

test('warm authenticated page reads finish while background Mux reconciliation is still waiting', async t => {
  const f = fixture(t);
  await mux.getMuxLibraryAssets(f.env);
  await library.readMuxLibraryBrowsePage(f.env, {});
  f.db.exec("CREATE TABLE admin_sessions(id TEXT,user_name TEXT,user_email TEXT,expires_at TEXT); INSERT INTO admin_sessions VALUES('fixture','Fixture','fixture@trantergrey.com','9999');");
  f.env.GOOGLE_CLIENT_ID = 'fixture'; f.env.GOOGLE_CLIENT_SECRET = 'fixture';
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  t.mock.method(globalThis, 'fetch', async () => { await waiting; throw new Error('fixture background failure'); });
  const tasks = [];
  const response = await route.onRequestGet({ env: f.env, request: new Request('https://fixture.test/api/mux/library', { headers: { cookie: 'tg_admin=fixture' } }), waitUntil: task => tasks.push(task) });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).assets[0].id, 'asset');
  assert.equal(tasks.length, 1);
  release(); await Promise.allSettled(tasks);
  const denied = await route.onRequestGet({ env: f.env, request: new Request('https://fixture.test/api/mux/library'), waitUntil() { throw new Error('unauthenticated background work'); } });
  assert.equal(denied.status, 401);
});
test('upload observations immediately update the saved grid without another catalog scan', async t => {
  const f = fixture(t);
  const [asset] = await mux.getMuxLibraryAssets(f.env);
  await library.readMuxLibraryBrowsePage(f.env, {});
  await mux.rememberMuxLibraryAsset(f.env, { ...asset, id: 'newUpload', status: 'ready' });
  assert.equal((await library.readMuxLibraryBrowsePage(f.env, {})).total, 2);
  assert.equal(f.calls(), 1);
  const revision = f.db.prepare('SELECT revision FROM mux_catalog_control').get().revision;
  await mux.rememberMuxLibraryAsset(f.env, { ...asset, id: 'newUpload', status: 'ready' });
  assert.equal(f.db.prepare('SELECT revision FROM mux_catalog_control').get().revision, revision);
  await mux.getMuxLibraryAssets(f.env, { forceRefresh: true });
  assert.equal((await library.readMuxLibraryBrowsePage(f.env, {})).total, 2, 'a lagging Mux listing cannot hide an observed upload');

});
test('reconciliation detects a missed deletion webhook for a pending upload', async t => {
  const f = fixture(t);
  const [asset] = await mux.getMuxLibraryAssets(f.env);
  await mux.rememberMuxLibraryAsset(f.env, { ...asset, id: 'removedUpload' });
  t.mock.method(globalThis, 'fetch', async url => String(url).includes('assets?')
    ? Response.json({ data: [] })
    : Response.json({ error: { message: 'Not found' } }, { status: 404 }));
  await library.refreshMuxLibraryCatalog(f.env);
  assert.equal((await library.readMuxLibraryBrowsePage(f.env, {})).total, 0);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM mux_asset_deletions WHERE asset_id='removedUpload'").get().n, 1);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM mux_asset_observations').get().n, 0);
});
test('a refresh retries when a save invalidates its input revision', async t => {
  const f = fixture(t);
  await mux.getMuxLibraryAssets(f.env);
  let raced = false;
  f.hook(sql => {
    if (!raced && sql.startsWith('INSERT INTO mux_library_snapshot_state')) {
      raced = true;
      f.db.exec("INSERT INTO mux_asset_metadata(asset_id,title) VALUES('asset','Saved while refreshing')");
    }
  });
  const result = await library.refreshMuxLibraryCatalog(f.env);
  assert.equal(result.refreshing, false);
  const repaired = f.db.prepare('SELECT slug FROM mux_video_projects').get().slug;
  assert.match(repaired, /^[A-Za-z0-9]{4}$/);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM mux_short_url_assignments').get().n, 1);
  assert.equal(f.calls(), 3, 'one initial scan and two attempts for the racing refresh');
  assert.equal((await library.readMuxLibraryBrowsePage(f.env, {})).assets[0].title, 'Saved while refreshing');
});

test('Visible excludes hidden assets while browsing and appends them for search/client filters across pagination', async t => {
 const f=fixture(t);
 t.mock.method(globalThis,'fetch',async()=>Response.json({data:['pub','draft','secret'].map((id,index)=>({id,status:'ready',created_at:1700000000+index,meta:{name:'Campaign example'},playback_ids:[{id:'play'+id,policy:'public'}]}))}));
 f.db.exec(`INSERT INTO mux_asset_metadata VALUES('pub','Client','Campaign example','[]','published',NULL,1,'now'),('draft','Client','Campaign example','[]','unreviewed',NULL,1,'now'),('secret','Client','Campaign example','[]','hidden',NULL,1,'now')`);
 const first=await library.readMuxLibraryBrowsePage(f.env,{status:'visible',limit:1});
 assert.equal(first.total,2);assert.equal(first.nextCursor,1);
 assert.deepEqual(first.facets.statusCounts,{all:3,visible:2,published:1,unreviewed:1,hidden:1});
 const next=await library.readMuxLibraryBrowsePage(f.env,{status:'visible',limit:1,cursor:first.nextCursor});
 assert.equal(next.nextCursor,null);
 assert.deepEqual([...first.assets,...next.assets].map(asset=>asset.id).sort(),['draft','pub']);
 assert.equal((await library.readMuxLibraryBrowsePage(f.env,{status:'all'})).total,3);
 assert.deepEqual((await library.readMuxLibraryBrowsePage(f.env,{status:'hidden'})).assets.map(asset=>asset.id),['secret']);
 assert.equal((await library.readMuxLibraryBrowsePage(f.env,{status:'visible',query:'Campain'})).total,3);
 const searched=[];
 for (let cursor=0;cursor<3;cursor++) {
   const page=await library.readMuxLibraryBrowsePage(f.env,{status:'visible',query:'Campaign',limit:1,cursor});
   assert.equal(page.total,3);assert.equal(page.nextCursor,cursor<2?cursor+1:null);
   searched.push(page.assets[0].id);
 }
 assert.deepEqual(searched,['draft','pub','secret'],'the newest hidden asset is still after all visible matches');
 assert.deepEqual((await library.readMuxLibraryBrowsePage(f.env,{status:'visible',client:'Client'})).assets.map(a=>a.id),['draft','pub','secret']);
 assert.equal((await library.readMuxLibraryBrowsePage(f.env,{status:'published',query:'Campaign'})).total,1);
 assert.equal((await library.readMuxLibraryBrowsePage(f.env,{status:'visible',dateStart:'2020-01-01'})).total,2,'a date filter alone does not include hidden assets');
 await state.patchMuxMetadata(f.env,'draft',{status:'hidden'});
 const after=await library.readMuxLibraryBrowsePage(f.env,{status:'visible'});
 assert.deepEqual(after.assets.map(asset=>asset.id),['pub']);assert.equal(after.facets.statusCounts.visible,1);
 await state.patchMuxMetadata(f.env,'secret',{title:'Information only'});
 const hiddenOnly=await library.readMuxLibraryBrowsePage(f.env,{status:'visible',query:'info'});
 assert.deepEqual(hiddenOnly.assets.map(a=>a.id),['secret'],'hidden-only matches are discoverable without changing status tabs');
});

test('replacement originals disappear from cached listings, pagination, facets and fuzzy searches but remain readable by ID', async t => {
 const f=fixture(t);
 t.mock.method(globalThis,'fetch',async()=>Response.json({data:['asset','new','unrelated'].map((id,index)=>({id,status:'ready',created_at:1700000000+index,meta:{name:'Matching title'},playback_ids:[{id:'play'+id,policy:'public'}]}))}));
 f.db.exec(`INSERT INTO mux_asset_metadata VALUES('asset','Retired client','Retired original','[]','published',3,1,'now'),('new','Current client','Matching title','[]','published',NULL,1,'now'),('unrelated','Current client','Matching title','[]','unreviewed',NULL,1,'now')`);
 const before=await library.readMuxLibraryBrowsePage(f.env,{});assert.equal(before.total,3);
 const generation=f.db.prepare("SELECT refresh_id FROM mux_library_browse_state WHERE id='library'").get().refresh_id;
 // The ledger has no index trigger: simulate a published pre-fix index.
 f.db.prepare('INSERT INTO mux_asset_replacements VALUES(?,?,?,?,?)').run('asset','new','{}','fixture','now');
 const page=await library.readMuxLibraryBrowsePage(f.env,{limit:1});
 assert.equal(f.db.prepare("SELECT refresh_id FROM mux_library_browse_state WHERE id='library'").get().refresh_id,generation);
 assert.equal(page.total,2);assert.equal(page.nextCursor,1);
 assert.equal(page.facets.statusCounts.all,2);assert.equal(page.facets.statusCounts.published,1);assert.equal(page.facets.statusCounts.unreviewed,1);
 assert.deepEqual(page.facets.clients,['All','Current client']);
 assert.deepEqual(page.facets.thumbnailCounts,{needsThumbnail:2,customThumbnail:0});
 const next=await library.readMuxLibraryBrowsePage(f.env,{limit:1,cursor:page.nextCursor});
 assert.equal(next.assets.length,1);assert.equal(next.nextCursor,null);assert.notEqual(next.assets[0].id,page.assets[0].id);
 assert.equal((await library.readMuxLibraryBrowsePage(f.env,{query:'Retired original'})).total,0);
 assert.ok((await mux.getMuxLibraryAssets(f.env)).some(asset=>asset.id==='asset'),'raw recovery media stays in the snapshot');
 const active=await library.readEnrichedMuxLibrary(f.env);
 assert.equal(active.assets.find(asset=>asset.id==='new').replacesAssetId,'asset');
 assert.deepEqual(active.assets.map(asset=>asset.id).sort(),['new','unrelated'],'equal titles must not deduplicate unrelated assets');
 const exact=await library.readMuxBrowseAssetsById(f.env,['asset']);assert.equal(exact[0].replacedByAssetId,'new');
 const all=await library.readEnrichedMuxLibrary(f.env,{includeReplaced:true});assert.equal(all.assets.find(asset=>asset.id==='asset').replacedByAssetId,'new');
 await library.invalidateMuxBrowseIndex(f.env);
 assert.equal((await library.readMuxLibraryBrowsePage(f.env,{})).total,2);
 assert.equal((await library.readMuxBrowseAssetsById(f.env,['asset']))[0].replacedByAssetId,'new','a rebuild must keep exact recovery access');
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM mux_asset_deletions').get().n,0,'replacement filtering never deletes or tombstones media');
});

test('replacement chains retain only the final version in ordinary reads',async t=>{
 const f=fixture(t);
 t.mock.method(globalThis,'fetch',async()=>Response.json({data:['asset','new','latest'].map(id=>({id,status:'ready',created_at:1,playback_ids:[{id:'play'+id,policy:'public'}]}))}));
 f.db.prepare('INSERT INTO mux_asset_replacements VALUES(?,?,?,?,?)').run('asset','new','{}','fixture','now');
 f.db.prepare('INSERT INTO mux_asset_replacements VALUES(?,?,?,?,?)').run('new','latest','{}','fixture','now');
 assert.deepEqual((await library.readEnrichedMuxLibrary(f.env)).assets.map(asset=>asset.id),['latest']);
 assert.equal((await library.readMuxLibraryBrowsePage(f.env,{})).facets.statusCounts.all,1);
 const originals=await library.readMuxBrowseAssetsById(f.env,['asset','new']);
 assert.equal(originals.find(asset=>asset.id==='asset').replacedByAssetId,'new');
 assert.equal(originals.find(asset=>asset.id==='new').replacedByAssetId,'latest');
});

test('continuations skip five facet reads and keep the same linked assets and cursor', async t => {
  const f = fixture(t);
  const [asset] = await mux.getMuxLibraryAssets(f.env);
  await mux.rememberMuxLibraryAsset(f.env, {...asset, id:'second'});
  await library.readMuxLibraryBrowsePage(f.env, {});
  f.db.exec("CREATE TABLE admin_sessions(id TEXT,user_name TEXT,user_email TEXT,expires_at TEXT); INSERT INTO admin_sessions VALUES('fixture','Fixture','fixture@trantergrey.com','9999');");
  const queries = [];
  const request = async suffix => {
    queries.length = 0;
    f.hook(sql => queries.push(sql));
    const tasks = [];
    const response = await route.onRequestGet({env:f.env,request:new Request('https://fixture.test/api/mux/library?limit=1&cursor=1'+suffix,{headers:{Cookie:'tg_admin=fixture'}}),waitUntil:task=>tasks.push(task)});
    assert.equal(response.status,200);
    const data = await response.json();
    await Promise.allSettled(tasks);
    return {data, sql:[...queries]};
  };
  const full = await request('');
  const compact = await request('&continuation=1');
  assert.ok(full.data.facets);
  assert.ok(full.data.projects);
  const rest = { ...full.data };
  for (const key of ["facets", "projects", "collections"]) delete rest[key];
  assert.deepEqual(compact.data, rest);
  const isFacet = sql => /SELECT (client, COUNT|name FROM client_directory|library_status, COUNT|SUM\(CASE|DISTINCT CAST)/.test(sql);
  assert.equal(full.sql.filter(isFacet).length, 5);
  assert.equal(compact.sql.filter(isFacet).length, 0);
});

test('admin video count avoids materializing the ready snapshot and respects deletion markers', async t => {
  const f = fixture(t);
  await mux.getMuxLibraryAssets(f.env);
  f.db.exec(`INSERT INTO mux_library_assets SELECT 'malformed', refresh_id, 'invalid json', refreshed_at FROM mux_library_snapshot_state;
    INSERT INTO mux_library_assets SELECT 'missingId', refresh_id, '{}', refreshed_at FROM mux_library_snapshot_state;`);
  const queries = [];
  f.hook(sql => queries.push(sql));
  assert.equal(await mux.countMuxLibraryAssets(f.env), 1);
  assert.equal(queries.length, 1);
  assert.equal(f.calls(), 1);
  f.db.exec("INSERT INTO mux_asset_deletions (asset_id,deleted_at) VALUES ('asset','now')");
  assert.equal(await mux.countMuxLibraryAssets(f.env), 0);
  assert.equal(f.calls(), 1);
  await mux.invalidateMuxLibraryCache(f.env);
  assert.equal(await mux.countMuxLibraryAssets(f.env), 0);
  assert.equal(f.calls(), 2, 'invalidated snapshots still use the previous live refresh behavior');
});

test('timeline index counts displayed collections/groups across every page and hydrates months independently', async t => {
  const f = fixture(t);
  f.env.GOOGLE_CLIENT_ID='fixture'; f.env.GOOGLE_CLIENT_SECRET='fixture';
  t.mock.method(globalThis, 'fetch', async () => Response.json({data:Array.from({length:104},(_,i)=>({id:`film${i}`,status:'ready',created_at:Date.parse(i<2?'2026-12-10T12:00:00Z':i<4?'2026-09-10T12:00:00Z':'2020-01-10T12:00:00Z')/1000,meta:{name:`Film ${i}`},playback_ids:[{id:`play-${i}`,policy:'public'}]}))}));
  f.db.exec("CREATE TABLE admin_sessions(id TEXT,user_name TEXT,user_email TEXT,expires_at TEXT); INSERT INTO admin_sessions VALUES('fixture','Fixture','fixture@trantergrey.com','9999');");
  for (const [id,variants,collectionIds] of [['collection-part',['film0','film1'],['collection']],['ratios',['film2','film3'],[]]]) {
    f.db.prepare('INSERT INTO mux_video_projects VALUES(?,?,?,?,?)').run(id,id,JSON.stringify({id,slug:id,title:id,variants:variants.map((assetId,order)=>({assetId,order})),collectionIds}),'now','now');
  }
  f.db.prepare('INSERT INTO mux_video_collections VALUES(?,?,?,?,?)').run('collection','collection',JSON.stringify({id:'collection',slug:'collection',name:'Collection',tags:[]}),'now','now');
  const tasks=[];
  const request=async params=> {
    const response=await route.onRequestGet({env:f.env,request:new Request(`https://fixture.test/api/mux/library?status=visible&${params}`,{headers:{Cookie:'tg_admin=fixture'}}),waitUntil:task=>tasks.push(task)});
    assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store');return response.json();
  };
  await library.refreshMuxLibraryCatalog(f.env);
  const initialQueries=[]; f.hook(sql=>initialQueries.push(sql));
  const [index, concurrent]=await Promise.all([request('timelineIndex=1&timeZone=UTC'),request('timelineIndex=1&timeZone=UTC')]);
  assert.deepEqual(concurrent,index);
  assert.equal(initialQueries.filter(sql=>sql.includes('SELECT b.asset_id, b.value')).length,1,'concurrent reads share one calculation');
  assert.deepEqual(index.timelineIndex.map(m=>[m.key,m.count]),[['2026-12',1],['2026-09',1],['2020-01',100]]);
  assert.deepEqual(index.timelineIndex[0].slots,[{key:'collection:collection',kind:'collection'}]);
  assert.deepEqual(index.timelineIndex[1].slots,[{key:'project:ratios',kind:'project'}]);
  assert.equal('assets' in index,false,'the index sends no thumbnail/title payloads');
  assert.equal((await library.readMuxLibraryBrowsePage(f.env,{limit:999})).assets.length,96,'ordinary pagination stays capped');
  const queries=[];f.hook(sql=>queries.push(sql));
  const month=await request('timelineMonth=2020-01&timeZone=UTC');
  assert.equal(month.assets.length,100,'a target month is independently available beyond the first page');
  assert.equal(month.pageAssetIds.length,100);
  assert.ok(!queries.some(sql=>sql.includes('SELECT b.asset_id, b.value')),'month reuses the revision-checked snapshot');
  const collection=await request('timelineMonth=2026-12&timeZone=UTC');
  assert.deepEqual(collection.assets.map(a=>a.id).sort(),['film0','film1']);
  await state.patchMuxMetadata(f.env,'film4',{status:'hidden'});
  const changed=await request('timelineIndex=1&timeZone=UTC');
  assert.equal(changed.timelineIndex.find(m=>m.key==='2020-01').count,99,'a metadata write invalidates the count cache');
  const search=await request('timelineIndex=1&timeZone=UTC&query=Film');
  assert.equal(search.timelineIndex.at(-1).key,'hidden-search-matches');
  assert.equal(search.timelineIndex.at(-1).count,1);
  f.db.exec("INSERT INTO mux_asset_deletions VALUES('film5','now')");
  assert.equal((await request('timelineIndex=1&timeZone=UTC')).timelineIndex.find(m=>m.key==='2020-01').count,98,'deletion invalidates the cache');
  f.db.prepare('INSERT INTO mux_asset_replacements VALUES(?,?,?,?,?)').run('film6','film7','{}','fixture','now');
  assert.equal((await request('timelineIndex=1&timeZone=UTC')).timelineIndex.find(m=>m.key==='2020-01').count,97,'replacement ledger changes invalidate even without a catalog trigger');
  const denied=await route.onRequestGet({env:f.env,request:new Request('https://fixture.test/api/mux/library?timelineIndex=1'),waitUntil(){throw Error('unauthenticated reconciliation');}});
  assert.equal(denied.status,401,'cache hits remain session protected');
  for (const params of ['timelineIndex=1&timeZone=Invalid/Zone','timelineMonth=2026-13','timelineMonth=invalid']) {
    const response=await route.onRequestGet({env:f.env,request:new Request(`https://fixture.test/api/mux/library?${params}`,{headers:{Cookie:'tg_admin=fixture'}}),waitUntil:task=>tasks.push(task)});
    assert.equal(response.status,400);
  }
  await Promise.allSettled(tasks);
});

test('timeline month boundaries use the supplied local timezone and keep original date-only values literal', async t => {
  const f=fixture(t);
  t.mock.method(globalThis,'fetch',async()=>Response.json({data:[{id:'boundary',status:'ready',created_at:Date.parse('2026-12-01T00:30:00Z')/1000,meta:{name:'Boundary'},playback_ids:[{id:'play',policy:'public'}]}]}));
  f.db.exec("CREATE TABLE admin_sessions(id TEXT,user_name TEXT,user_email TEXT,expires_at TEXT); INSERT INTO admin_sessions VALUES('fixture','Fixture','fixture@trantergrey.com','9999');");
  const index=async zone=>{
    const tasks=[];
    const response=await route.onRequestGet({env:f.env,request:new Request('https://fixture.test/api/mux/library?timelineIndex=1&timeZone='+zone,{headers:{Cookie:'tg_admin=fixture'}}),waitUntil:task=>tasks.push(task)});
    assert.equal(response.status,200);const data=await response.json();await Promise.allSettled(tasks);return data.timelineIndex;
  };
  assert.equal((await index('UTC'))[0].key,'2026-12');
  assert.equal((await index('America/New_York'))[0].key,'2026-11');
  f.db.exec("INSERT INTO archive_imports VALUES('boundary','date-only',NULL); INSERT INTO archive_videos VALUES('date-only','Boundary','2019-06-01',NULL,NULL)");
  await library.invalidateMuxBrowseIndex(f.env);
  assert.equal((await index('America/Los_Angeles'))[0].key,'2019-06');
});
