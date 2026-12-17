import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = await mkdtemp(join(tmpdir(), 'tg-short-urls-'));
after(() => rm(dir, { recursive: true, force: true }));
await build({ entryPoints: ['functions/_lib/mux-state.ts', 'functions/_lib/mux-public.ts', 'functions/_lib/watch-preview.ts', 'functions/api/admin/mux-assets/metadata.ts', 'functions/api/admin/video-projects/short-urls.ts', 'functions/api/watch/[slug].ts', 'lib/mux-share-url.ts'], bundle: true, platform: 'node', format: 'esm', outdir: dir, outbase: '.' });
const load = path => import(pathToFileURL(join(dir, path)));
const { assignShortVideoUrls } = await load('functions/_lib/mux-state.js');
const repair = await load('functions/api/admin/video-projects/short-urls.js');
const watch = await load('functions/api/watch/[slug].js');
const metadataRoute = await load('functions/api/admin/mux-assets/metadata.js');
const { publicCollectionData, publicShowcaseData } = await load('functions/_lib/mux-public.js');
const { watchPreview } = await load('functions/_lib/watch-preview.js');
const { copyMuxShareUrl, muxShareUrl } = await load('lib/mux-share-url.js');
const migrations = await Promise.all(['0005_mux_library', '0018_mux_library_snapshot', '0019_mux_library_browse_index', '0058_media_safety', '0064_mux_catalog_consistency', '0073_mux_short_url_assignments'].map(name => readFile(`migrations/${name}.sql`, 'utf8')));

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE client_directory(name TEXT); CREATE TABLE admin_sessions(id TEXT,user_name TEXT,user_email TEXT,expires_at TEXT);
    CREATE TABLE archive_imports(asset_id TEXT,vimeo_id TEXT); CREATE TABLE archive_videos(vimeo_id TEXT,created_at TEXT);
    INSERT INTO admin_sessions VALUES('session','Tester','test@trantergrey.com','9999');`);
  migrations.forEach(sql => db.exec(sql));
  let beforeBatch = () => {};
  const env = { GOOGLE_CLIENT_ID: 'fixture', GOOGLE_CLIENT_SECRET: 'fixture', MUX_TOKEN_ID: 'fixture', MUX_TOKEN_SECRET: 'fixture', TG_DATA: {
    prepare(sql) {
      let values = [];
      return { bind(...args) { values = args; return this; },
        async first() { return db.prepare(sql).get(...values) ?? null; },
        async all() { return { results: db.prepare(sql).all(...values) }; },
        async run() { return db.prepare(sql).run(...values); },
        execute() { const result = db.prepare(sql).run(...values); return { meta: { changes: result.changes } }; },
      };
    },
    async batch(statements) {
      beforeBatch(); db.exec('BEGIN');
      try { const results = statements.map(s => s.execute()); db.exec('COMMIT'); return results; }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
  } };
  const asset = (id = 'driveVideo', patch = {}) => ({ id, title: 'Mabra - At The Park', status: 'ready', playbackId: 'play'+id, playbackPolicy: 'public', aspectRatio: '16:9', createdAt: new Date().toISOString(), ...patch });
  const projects = () => db.prepare('SELECT value FROM mux_video_projects').all().map(row => JSON.parse(row.value));
  const seed = (id, slug, ids, legacySlugs = []) => {
    const value = { id, slug, title: 'Saved title', legacySlugs, variants: ids.map(assetId => ({assetId,label:'16:9'})), collectionIds: [], updatedAt: 'now', createdAt: 'now' };
    db.prepare('INSERT INTO mux_video_projects VALUES(?,?,?,?,?)').run(id,slug,JSON.stringify(value),'now','now');
    return value;
  };
  const post = (body, authenticated = true) => repair.onRequestPost({ env, request: new Request('https://fixture.test/api/admin/video-projects/short-urls', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(authenticated ? { Cookie: 'tg_admin=session' } : {}) }, body: JSON.stringify(body),
  }) });
  return { db, env, asset, projects, seed, post, beforeBatch(fn) { beforeBatch = fn; } };
}

test('a fresh Drive import gets a stable four-character link without publication or playback changes', async t => {
  const f = fixture(t), asset = f.asset();
  f.db.prepare("INSERT INTO mux_asset_metadata(asset_id,title,status,updated_at) VALUES(?,?,'unreviewed','now')").run(asset.id,'Saved import title');
  assert.equal((await assignShortVideoUrls(f.env,[asset])).updated,0, 'background repair retains the upload grace period');
  assert.equal((await assignShortVideoUrls(f.env,[asset],{includeRecent:true,actor:'system:drive-import'})).updated,1);
  const [project] = f.projects();
  assert.match(project.slug,/^[A-Za-z0-9]{4}$/);
  assert.equal(project.title,'Saved import title');
  assert.deepEqual(project.collectionIds,[]);
  assert.equal(f.db.prepare('SELECT status FROM mux_asset_metadata').get().status,'unreviewed');
  assert.equal(asset.playbackPolicy,'public');
  assert.equal((await assignShortVideoUrls(f.env,[asset],{includeRecent:true})).updated,0);
  assert.deepEqual(f.projects(),[project]);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM mux_short_url_assignments').get().n,1);
});

test('private, processing, deleted and replaced videos are never assigned', async t => {
  const f = fixture(t);
  f.db.exec("INSERT INTO mux_asset_deletions VALUES('deleted','now'); INSERT INTO mux_asset_replacements VALUES('replaced','replacement','{}','request','now');");
  const assets = [f.asset('private',{playbackPolicy:'signed'}), f.asset('processing',{status:'preparing'}), f.asset('deleted'), f.asset('replaced')];
  assert.equal((await assignShortVideoUrls(f.env,assets,{includeRecent:true})).updated,0);
  assert.deepEqual(f.projects(),[]);
});

test('Manage renames reach existing solo short links, aliases, collections, showcases and both HTML previews', async t => {
  const f = fixture(t), asset = f.asset();
  const project = f.seed('drive-page','Ab12',[asset.id],['original-file-name']);
  project.collectionIds = ['set'];
  f.db.prepare('UPDATE mux_video_projects SET value=? WHERE id=?').run(JSON.stringify(project),project.id);
  f.db.prepare('INSERT INTO mux_video_collections VALUES(?,?,?,?,?)').run('set','set',JSON.stringify({id:'set',slug:'set',name:'Collection'}),'now','now');
  // The provider and the persisted share-page title deliberately retain the old name.
  t.mock.method(globalThis,'fetch',async url => {
    const data = {id:asset.id,status:'ready',meta:{title:asset.title},playback_ids:[{id:asset.playbackId,policy:'public'}]};
    return Response.json({data:String(url).includes('assets?')?[data]:data});
  });
  async function assertTitle(title) {
    for (const slug of ['Ab12','original-file-name',asset.id]) {
      const response = await watch.onRequestGet({env:f.env,params:{slug}});
      assert.equal(response.status,200);
      const {video} = await response.json();
      assert.equal(video.title,title);
      assert.equal(video.shareSlug,'Ab12');
      assert.equal(video.variants[0].assetId,asset.id);
    }
    for (const path of ['/watch','/watch-u']) {
      const preview = await watchPreview(f.env,new URL(`https://fixture.test${path}?slug=Ab12`));
      assert.equal(preview.title,title);
      assert.equal(preview.documentTitle,path === '/watch' ? `${title} — TranterGrey` : title);
    }
    assert.equal((await publicCollectionData(f.env,'set')).projects[0].title,title);
    assert.equal((await publicShowcaseData(f.env,['Ab12']))[0].title,title);
  }
  // Also repairs titles saved before this release, without rewriting project rows.
  f.db.prepare('INSERT INTO mux_asset_metadata(asset_id,title,status,updated_at) VALUES(?,?,?,?)').run(asset.id,'Previously saved title','unreviewed','now');
  await assertTitle('Previously saved title');
  const response = await metadataRoute.onRequestPost({env:f.env,request:new Request('https://fixture.test/api/admin/mux-assets/metadata',{
    method:'POST',headers:{Cookie:'tg_admin=session','Content-Type':'application/json'},body:JSON.stringify({assetId:asset.id,title:'New campaign title'}),
  })});
  assert.equal(response.status,200);
  await assertTitle('New campaign title');
  assert.deepEqual(f.projects(),[project]);
  assert.equal(f.db.prepare('SELECT status FROM mux_asset_metadata').get().status,'unreviewed');
});

test('solo pages without a saved title retain their page title; multi-ratio groups keep their own title', async t => {
  const f = fixture(t);
  f.seed('solo','Solo',['wide']);
  f.seed('group','Grp1',['wide','private']);
  t.mock.method(globalThis,'fetch',async url => {const id=String(url).split('/').at(-1);return Response.json({data:{id,status:'ready',meta:{title:'Provider filename'},playback_ids:[{id:'play'+id,policy:id==='private'?'signed':'public'}]}});});
  assert.equal((await (await watch.onRequestGet({env:f.env,params:{slug:'Solo'}})).json()).video.title,'Saved title');
  f.db.prepare('INSERT INTO mux_asset_metadata(asset_id,title,updated_at) VALUES(?,?,?)').run('wide','Individual variant title','now');
  const group = (await (await watch.onRequestGet({env:f.env,params:{slug:'Grp1'}})).json()).video;
  assert.equal(group.variants.length,1);
  assert.equal(group.title,'Saved title','a group with only one public variant still owns its group title');
  assert.equal((await watchPreview(f.env,new URL('https://fixture.test/watch-u?slug=Grp1'))).title,'Saved title');
  assert.equal((await watch.onRequestGet({env:f.env,params:{slug:'private'}})).status,404);
});

test('short links and group ownership survive retries; old named URLs remain aliases', async t => {
  const f = fixture(t);
  const existing = f.seed('group','Ab12',['wide','tall']);
  f.seed('named','old-client-video',['namedAsset'],['older-alias']);
  await assignShortVideoUrls(f.env,[f.asset('wide'),f.asset('tall'),f.asset('namedAsset')],{includeRecent:true});
  assert.deepEqual(f.projects().find(p=>p.id==='group'),existing);
  const named = f.projects().find(p=>p.id==='named');
  assert.match(named.slug,/^[A-Za-z0-9]{4}$/);
  assert.deepEqual(named.legacySlugs,['older-alias','old-client-video']);
  assert.equal(f.projects().length,2);
});

test('a concurrent page assignment wins without duplicate ownership', async t => {
  const f = fixture(t);
  let raced = false;
  f.beforeBatch(() => { if (!raced) { raced = true; f.seed('concurrent','Race',['driveVideo']); } });
  await assignShortVideoUrls(f.env,[f.asset()],{includeRecent:true});
  assert.equal(f.projects().length,1);
  assert.equal(f.projects()[0].slug,'Race');
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM mux_short_url_assignments').get().n,0);
});

test('legacy and previously issued slugs cannot be recycled', async t => {
  const f = fixture(t);
  f.seed('legacy','Keep',['other'],['0000']);
  f.db.exec("INSERT INTO mux_short_url_assignments VALUES('removed',NULL,'1111',NULL,'fixture','now')");
  let byte = 0;
  t.mock.method(crypto,'getRandomValues',array => array.fill(byte++));
  await assignShortVideoUrls(f.env,[f.asset()],{includeRecent:true});
  assert.equal(f.projects().find(p=>p.id!=='legacy').slug,'2222');
});

test('failed preparation never silently returns a long asset-ID URL', async t => {
  t.mock.method(globalThis,'fetch',async () => Response.json({error:'Retry preparation'},{status:503}));
  await assert.rejects(muxShareUrl('driveVideo',null,true),/Retry preparation/);
  await assert.rejects(muxShareUrl('driveVideo','old-named-page',false),/Retry preparation/);
});

test('an audit failure rolls back the page, and concurrent edits are preserved', async t => {
  const f = fixture(t);
  f.db.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON mux_short_url_assignments BEGIN SELECT RAISE(ABORT,'fixture'); END;");
  await assert.rejects(assignShortVideoUrls(f.env,[f.asset()],{includeRecent:true}));
  assert.deepEqual(f.projects(),[]);
  f.db.exec('DROP TRIGGER fail_audit');
  f.seed('named','old-name',['driveVideo']);
  f.beforeBatch(() => f.db.exec("UPDATE mux_video_projects SET value=json_set(value,'$.title','Concurrent title') WHERE id='named'"));
  await assignShortVideoUrls(f.env,[f.asset()],{includeRecent:true});
  assert.equal(f.projects()[0].title,'Concurrent title');
  assert.equal(f.projects()[0].slug,'old-name');
});

test('the session repair and public watch API resolve the same asset without viewer authentication', async t => {
  const f = fixture(t), asset = f.asset();
  const calls = [];
  t.mock.method(globalThis,'fetch',async (url,options) => {
    calls.push(options?.method || 'GET');
    return Response.json({data:{id:asset.id,status:'ready',created_at:Math.floor(Date.now()/1000),meta:{title:asset.title},playback_ids:[{id:asset.playbackId,policy:'public'}]}});
  });
  assert.equal((await f.post({assetId:asset.id},false)).status,401);
  assert.equal(calls.length,0);
  assert.equal((await f.post({assetId:'invalid/id'})).status,400);
  const response = await f.post({assetId:asset.id});
  assert.equal(response.status,200);
  const {slug} = await response.json();
  assert.match(slug,/^[A-Za-z0-9]{4}$/);
  for (const key of [slug,asset.id]) {
    const view = await watch.onRequestGet({env:f.env,params:{slug:key}});
    assert.equal(view.status,200);
    const {video} = await view.json();
    assert.equal(video.variants[0].assetId,asset.id);
    assert.equal(video.shareSlug,slug);
  }
  assert.ok(calls.every(method=>method==='GET'),'Mux receives no visibility mutation');
});

test('iPhone clipboard write starts in the tap before the short-link request finishes', async t => {
  let resolve;
  const response = new Promise(r=>{resolve=r;});
  t.mock.method(globalThis,'fetch',() => response);
  const originals = ['window','ClipboardItem','navigator'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]);
  t.after(()=>{ for(const [key,descriptor] of originals) { if(descriptor) Object.defineProperty(globalThis,key,descriptor); else delete globalThis[key]; } });
  Object.defineProperty(globalThis,'window',{configurable:true,value:{location:{origin:'https://trantergrey.com'}}});
  let pending, wrote = false;
  Object.defineProperty(globalThis,'ClipboardItem',{configurable:true,value:class { constructor(values) { pending = values['text/plain']; } }});
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{clipboard:{async write() { wrote = true; await pending; }}}});
  const result = copyMuxShareUrl('driveVideo',null,true);
  assert.equal(wrote,true);
  resolve(Response.json({slug:'Ab12'}));
  assert.equal(await result,'https://trantergrey.com/watch/u/Ab12');
  assert.equal(await (await pending).text(),'https://trantergrey.com/watch/u/Ab12');
});
