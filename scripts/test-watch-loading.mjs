import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const dir=await mkdtemp(join(tmpdir(),'tg-watch-loading-'));
await build({entryPoints:['functions/_lib/mux.ts','functions/_lib/mux-public.ts','functions/_lib/watch-preview.ts'],bundle:true,platform:'node',format:'esm',outbase:'functions/_lib',outdir:dir,logLevel:'silent'});
const mux=await import(pathToFileURL(join(dir,'mux.js')));
const {publicWatchData,publicCollectionData}=await import(pathToFileURL(join(dir,'mux-public.js')));
const {watchPreview}=await import(pathToFileURL(join(dir,'watch-preview.js')));
after(()=>rm(dir,{recursive:true,force:true}));
const migrations=await Promise.all(['0018_mux_library_snapshot','0019_mux_library_browse_index','0058_media_safety','0064_mux_catalog_consistency'].map(n=>readFile(`migrations/${n}.sql`,'utf8')));
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec(`CREATE TABLE mux_asset_metadata(asset_id TEXT PRIMARY KEY,client TEXT,title TEXT,tags TEXT,status TEXT,thumbnail_time REAL,downloads_enabled INTEGER,updated_at TEXT);
 CREATE TABLE mux_video_projects(id TEXT PRIMARY KEY,slug TEXT,value TEXT,created_at TEXT,updated_at TEXT);
 CREATE TABLE mux_video_collections(id TEXT PRIMARY KEY,slug TEXT,value TEXT,created_at TEXT,updated_at TEXT);
 CREATE TABLE client_directory(name TEXT PRIMARY KEY,logo_key TEXT);
 CREATE TABLE archive_imports(asset_id TEXT,vimeo_id TEXT,upload_id TEXT);
 CREATE TABLE archive_videos(vimeo_id TEXT,title TEXT,created_at TEXT,client TEXT,folder TEXT);`);
 migrations.forEach(sql=>db.exec(sql));
 const env={MUX_TOKEN_ID:'fixture',MUX_TOKEN_SECRET:'fixture',TG_DATA:{prepare(sql){let args=[];return {bind(...v){args=v;return this;},async first(){return db.prepare(sql).get(...args)??null;},async all(){return {results:db.prepare(sql).all(...args)};},async run(){return db.prepare(sql).run(...args);},execute(){return db.prepare(sql).all(...args);}};},async batch(statements){db.exec('BEGIN');try{const r=statements.map(s=>s.execute());db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}}};
 const asset={id:'asset',status:'ready',title:'Original',playbackId:'publicPlayback',playbackPolicy:'public',aspectRatio:'16:9',duration:30,thumbnailUrl:'https://image.mux.com/publicPlayback/thumbnail.jpg',maxResolution:'1080p'};
 db.prepare('INSERT INTO mux_library_snapshot_state VALUES(?,?,?)').run('library','generation',new Date().toISOString());
 const saveAsset=(a)=>db.prepare('INSERT OR REPLACE INTO mux_library_assets VALUES(?,?,?,?)').run(a.id,'generation',JSON.stringify(a),new Date().toISOString());saveAsset(asset);
 const project={id:'project',slug:'film',title:'Film',client:'Client',variants:[{assetId:'asset',label:'Horiz'}],collectionIds:['set']};
 const saveProject=()=>db.prepare('INSERT OR REPLACE INTO mux_video_projects VALUES(?,?,?,?,?)').run(project.id,project.slug,JSON.stringify(project),'now','now');saveProject();
 db.prepare('INSERT INTO mux_video_collections VALUES(?,?,?,?,?)').run('set','set',JSON.stringify({id:'set',slug:'set',name:'Set'}),'now','now');
 let calls=0;let onFetch=()=>{};let remote={id:'asset',status:'ready',duration:30,playback_ids:[{id:'publicPlayback',policy:'public'}]};
 t.mock.method(globalThis,'fetch',async(url,init={})=>{calls++;onFetch(url,init);if(init.method==='DELETE')return new Response(null,{status:204});return Response.json({data:remote});});
 return {env,db,asset,saveAsset,project,saveProject,calls:()=>calls,setRemote:r=>{remote=r;},onFetch:fn=>{onFetch=fn;}};
}
test('first watch, link preview and collection reads use the ready catalog with zero provider calls',async t=>{
 const f=fixture(t);
 assert.equal((await publicWatchData(f.env,'film')).variants[0].playbackId,'publicPlayback');
 assert.equal((await watchPreview(f.env,new URL('https://example.com/watch?slug=film'))).title,'Film');
 assert.equal((await publicCollectionData(f.env,'set')).projects.length,1);
 assert.equal(f.calls(),0);
 await mux.getMuxLibraryAsset(f.env,'asset');assert.equal(f.calls(),1,'admin reads must remain live');
});
test('all solo watch links expose the actual upload timestamp, independent of page creation or renames',async t=>{
 const f=fixture(t), uploaded='2026-12-17T01:15:00.000Z';
 f.saveAsset({...f.asset,createdAt:uploaded});f.project.createdAt='2026-12-20T12:00:00.000Z';f.project.legacySlugs=['old-film'];f.saveProject();
 f.db.prepare('INSERT INTO mux_asset_metadata(asset_id,title) VALUES(?,?)').run('asset','Renamed video');
 for(const slug of ['film','old-film','asset']) assert.equal((await publicWatchData(f.env,slug)).uploadedAt,uploaded);
 assert.equal(f.calls(),0,'date reads use the existing snapshot');
});
test('ratio groups use the earliest valid public upload date and never expose private variant dates',async t=>{
 const f=fixture(t);
 f.saveAsset({...f.asset,createdAt:'2026-12-16T15:00:00Z'});
 f.saveAsset({...f.asset,id:'tall',createdAt:'2026-12-15T22:00:00Z'});
 f.saveAsset({...f.asset,id:'private',createdAt:'2026-01-01T00:00:00Z',playbackPolicy:'signed'});
 f.project.variants=[{assetId:'private'},{assetId:'asset'},{assetId:'tall'}];f.saveProject();
 assert.equal((await publicWatchData(f.env,'film')).uploadedAt,'2026-12-15T22:00:00.000Z');
 f.saveAsset({...f.asset,id:'tall',createdAt:'invalid'});f.saveAsset({...f.asset,createdAt:null});
 assert.equal((await publicWatchData(f.env,'film')).uploadedAt,null,'unknown dates must not be invented');
 assert.equal(await publicWatchData(f.env,'private'),null);
});
test('Drive imports show the original Vimeo date by exact asset mapping even after a rename',async t=>{
 const f=fixture(t),original='2019-06-10T14:16:51+00:00',uploaded='2026-12-16T22:00:12.000Z';
 f.saveAsset({...f.asset,title:'Renamed campaign',createdAt:uploaded});f.project.legacySlugs=['old-name'];f.saveProject();
 f.db.prepare('INSERT INTO archive_imports(asset_id,vimeo_id) VALUES(?,?)').run('asset','341348464');
 f.db.prepare('INSERT INTO archive_videos(vimeo_id,title,created_at) VALUES(?,?,?)').run('341348464','Original filename',original);
 for(const slug of ['film','old-name','asset']) {
  const video=await publicWatchData(f.env,slug);
  assert.equal(video.originalCreatedAt,'2019-06-10T14:16:51.000Z');assert.equal(video.uploadedAt,uploaded,'Mux upload field retains its meaning');
 }
 assert.equal(f.calls(),0,'date lookup does not fetch Mux or Vimeo');
});
test('exact embedded Vimeo IDs resolve archive dates and bundled legacy dates without title guesses',async t=>{
 const f=fixture(t),source=JSON.parse(await readFile('lib/published-vimeo-library.json','utf8')).videos.find(v=>v.createdAt);
 f.saveAsset({...f.asset,title:'Different filename',vimeoId:source.id,createdAt:'2026-12-16T20:00:00Z'});
 assert.equal((await publicWatchData(f.env,'film')).originalCreatedAt,new Date(source.createdAt).toISOString());
 f.db.prepare('INSERT INTO archive_videos(vimeo_id,title,created_at) VALUES(?,?,?)').run(source.id,'Original filename','2015-01-02T12:00:00Z');
 assert.equal((await publicWatchData(f.env,'film')).originalCreatedAt,'2015-01-02T12:00:00.000Z','stored archive date takes precedence');
 f.saveAsset({...f.asset,title:'Original filename',createdAt:'2026-12-16T20:00:00Z'});
 assert.equal((await publicWatchData(f.env,'film')).originalCreatedAt,null,'matching titles alone do not establish provenance');
});
test('group original dates exclude private variants and invalid dates retain the upload fallback',async t=>{
 const f=fixture(t),uploaded='2026-12-16T20:00:00.000Z';
 f.saveAsset({...f.asset,createdAt:uploaded,vimeoId:'10001'});f.saveAsset({...f.asset,id:'private',vimeoId:'10002',playbackPolicy:'signed'});
 f.db.exec("INSERT INTO archive_videos(vimeo_id,created_at) VALUES('10001','2019-06-10T14:16:51Z'),('10002','2000-01-01T00:00:00Z')");
 f.project.variants=[{assetId:'private'},{assetId:'asset'}];f.saveProject();
 assert.equal((await publicWatchData(f.env,'film')).originalCreatedAt,'2019-06-10T14:16:51.000Z');
 f.db.exec("UPDATE archive_videos SET created_at='invalid' WHERE vimeo_id='10001'");
 const video=await publicWatchData(f.env,'film');assert.equal(video.originalCreatedAt,null);assert.equal(video.uploadedAt,uploaded);
});
test('replacements use the completed swap date and preserve the original Vimeo date through multiple revisions',async t=>{
 const f=fixture(t);
 f.saveAsset({...f.asset,id:'original',createdAt:'2020-01-01T00:00:00Z',vimeoId:'10001'});
 f.saveAsset({...f.asset,id:'middle',createdAt:'2022-01-01T00:00:00Z'});
 f.saveAsset({...f.asset,createdAt:'2026-12-15T20:00:00Z',vimeoId:'10002'});
 f.db.exec("INSERT INTO archive_videos(vimeo_id,created_at) VALUES('10001','2019-06-10T14:16:51Z'),('10002','2021-01-01T00:00:00Z'); INSERT INTO mux_asset_replacements VALUES('original','middle','{}','fixture','2022-01-02T20:00:00Z'),('middle','asset','{}','fixture','2026-12-16T23:00:00Z')");
 for(const slug of ['film','asset']) {
  const video=await publicWatchData(f.env,slug);
  assert.equal(video.replacedAt,'2026-12-16T23:00:00.000Z');
  assert.equal(video.replacementOriginalDate,'2019-06-10T14:16:51.000Z');
  assert.equal(video.originalCreatedAt,'2021-01-01T00:00:00.000Z','current Vimeo metadata remains separate from the replacement date');
  assert.equal(video.uploadedAt,'2026-12-15T20:00:00.000Z');
 }
 assert.equal(f.calls(),0,'retained originals use the existing snapshot');
});
test('replacement tooltip falls back to the original Mux upload and excludes private/deleted originals',async t=>{
 const f=fixture(t),date='2020-05-01T12:00:00.000Z';
 f.saveAsset({...f.asset,id:'original',createdAt:date});
 f.db.exec("INSERT INTO mux_asset_replacements VALUES('original','asset','{}','fixture','2026-12-16T23:00:00Z')");
 assert.equal((await publicWatchData(f.env,'film')).replacementOriginalDate,date);
 f.saveAsset({...f.asset,id:'original',createdAt:date,playbackPolicy:'signed'});
 assert.equal((await publicWatchData(f.env,'film')).replacementOriginalDate,null);
 f.saveAsset({...f.asset,id:'original',createdAt:date});f.db.exec("INSERT INTO mux_asset_deletions VALUES('original','now')");
 const video=await publicWatchData(f.env,'film');assert.equal(video.replacementOriginalDate,null);assert.equal(video.replacedAt,'2026-12-16T23:00:00.000Z');
});
test('groups show the latest public replacement date while retained originals and unreplaced videos keep their own dates',async t=>{
 const f=fixture(t);
 f.saveAsset({...f.asset,id:'original',createdAt:'2020-05-01T12:00:00Z'});f.saveAsset({...f.asset,id:'tall',createdAt:'2026-12-01T12:00:00Z'});f.saveAsset({...f.asset,id:'private',playbackPolicy:'signed'});
 f.db.exec("INSERT INTO mux_asset_replacements VALUES('original','asset','{}','fixture','2026-12-15T23:00:00Z'),('other','tall','{}','fixture','2026-12-16T23:00:00Z'),('secret','private','{}','fixture','2026-12-20T23:00:00Z')");
 f.project.variants=[{assetId:'asset'},{assetId:'tall'},{assetId:'private'}];f.saveProject();
 assert.equal((await publicWatchData(f.env,'film')).replacedAt,'2026-12-16T23:00:00.000Z');
 assert.equal((await publicWatchData(f.env,'original')).replacedAt,null);
 f.db.exec('DELETE FROM mux_asset_replacements');assert.equal((await publicWatchData(f.env,'film')).replacedAt,null);
});
test('a malformed replacement cycle cannot loop or invent an original date',async t=>{
 const f=fixture(t);
 f.db.exec("INSERT INTO mux_asset_replacements VALUES('other','asset','{}','fixture','2026-12-16T23:00:00Z'),('asset','other','{}','fixture','2026-12-15T23:00:00Z')");
 assert.equal((await publicWatchData(f.env,'film')).replacementOriginalDate,null);
});
test('saved policy and replacement edits are read immediately without caching project responses',async t=>{
 const f=fixture(t);await publicWatchData(f.env,'film');
 f.db.prepare('INSERT INTO mux_asset_metadata(asset_id,downloads_enabled) VALUES(?,?)').run('asset',0);
 assert.equal((await publicWatchData(f.env,'film')).variants[0].downloadsEnabled,false);
 f.saveAsset({...f.asset,id:'replacement',playbackId:'newPlayback'});f.project.variants=[{assetId:'replacement',label:'Horiz'}];f.project.title='Replacement';f.saveProject();
 const updated=await publicWatchData(f.env,'film');assert.equal(updated.title,'Replacement');assert.equal(updated.variants[0].playbackId,'newPlayback');assert.equal(f.calls(),0);
});
test('unbranded project, collection and direct-asset previews use their saved names and unbranded URLs',async t=>{
 const f=fixture(t);
 f.project.title='Client film & review';f.project.legacySlugs=['old-film'];f.saveProject();
 for(const path of ['/watch-u?slug=film','/watch-u.html?slug=old-film']) {
  const preview=await watchPreview(f.env,new URL('https://example.com'+path));
  assert.equal(preview.title,'Client film & review');assert.equal(preview.documentTitle,preview.title);
  assert.equal(preview.siteName,null);assert.equal(preview.url,'https://example.com/watch/u/film');
  assert.equal(preview.image,f.asset.thumbnailUrl);assert.equal(preview.description,'Watch this video.');
 }
 const collection=await watchPreview(f.env,new URL('https://example.com/watch-u?collection=set'));
 assert.equal(collection.title,'Set');assert.equal(collection.documentTitle,'Set');assert.equal(collection.url,'https://example.com/watch/u/collection/set');
 f.db.prepare('INSERT INTO mux_asset_metadata(asset_id,title) VALUES(?,?)').run('asset','Saved asset name');
 assert.equal((await watchPreview(f.env,new URL('https://example.com/watch-u?slug=asset'))).title,'Saved asset name');
 const branded=await watchPreview(f.env,new URL('https://example.com/watch?slug=film'));
 assert.equal(branded.documentTitle,'Saved asset name — TranterGrey');assert.equal(branded.siteName,'TranterGrey');
 assert.equal(f.calls(),0);
});
test('a private first variant cannot mask public group previews or leak an entirely private collection title',async t=>{
 const f=fixture(t);
 f.saveAsset({...f.asset,id:'private',playbackId:'signedPlayback',playbackPolicy:'signed'});
 f.project.variants=[{assetId:'private',label:'Private'},{assetId:'asset',label:'Public'}];f.saveProject();
 assert.equal((await watchPreview(f.env,new URL('https://example.com/watch-u?slug=film'))).image,f.asset.thumbnailUrl);
 assert.equal((await watchPreview(f.env,new URL('https://example.com/watch-u?collection=set'))).title,'Set');
 f.project.variants=[{assetId:'private',label:'Private'}];f.saveProject();
 assert.equal(await watchPreview(f.env,new URL('https://example.com/watch-u?slug=film')),null);
 assert.equal(await watchPreview(f.env,new URL('https://example.com/watch-u?collection=set')),null);
});
test('share previews use the library 16:9 cover preference, its saved frame, and a public fallback',async t=>{
 const f=fixture(t);
 const portrait={...f.asset,id:'portrait',aspectRatio:'9:16',playbackId:'portraitPlayback',thumbnailUrl:'https://image.mux.com/portraitPlayback/thumbnail.jpg'};
 f.saveAsset(portrait);f.project.variants=[{assetId:'portrait',label:'Vertical'},{assetId:'asset',label:'Wide'}];f.saveProject();
 f.db.prepare('INSERT INTO mux_asset_metadata(asset_id,thumbnail_time) VALUES(?,?)').run('asset',4.5);
 for(const route of ['/watch?slug=film','/watch-u?slug=film','/watch-u?collection=set']) {
  const preview=await watchPreview(f.env,new URL('https://example.com'+route));
  assert.match(preview.image,/publicPlayback/);assert.match(preview.image,/time=4\.5/);
 }
 f.saveAsset({...f.asset,playbackPolicy:'signed'});
 assert.equal((await watchPreview(f.env,new URL('https://example.com/watch-u?slug=film'))).image,portrait.thumbnailUrl,'private 16:9 must not displace a public portrait');
 f.project.variants=[{assetId:'portrait',label:'Vertical'}];f.saveProject();
 assert.equal((await watchPreview(f.env,new URL('https://example.com/watch-u?collection=set'))).image,portrait.thumbnailUrl,'groups without a landscape use their first public asset');
 assert.equal((await watchPreview(f.env,new URL('https://example.com/watch-u?slug=portrait'))).image,portrait.thumbnailUrl,'exact-asset links keep the exact asset');
 assert.equal(f.calls(),0);
});
test('signed and deleted assets never escape through cached public pages or previews',async t=>{
 const f=fixture(t);f.saveAsset({...f.asset,playbackPolicy:'signed'});
 assert.equal(await publicWatchData(f.env,'film'),null);assert.equal(await watchPreview(f.env,new URL('https://example.com/watch?slug=film')),null);
 f.saveAsset(f.asset);await mux.deleteMuxAssets(f.env,['asset']);const calls=f.calls();
 assert.equal(await publicWatchData(f.env,'film'),null);assert.equal(f.calls(),calls,'deletion tombstone must block even a live read');
});
test('invalidated, missing, corrupt and processing snapshots fall back to live status',async t=>{
 const f=fixture(t);await mux.invalidateMuxLibraryCache(f.env);await publicWatchData(f.env,'film');assert.equal(f.calls(),1);
 f.db.prepare("UPDATE mux_library_snapshot_state SET refreshed_at=?").run(new Date().toISOString());
 f.saveAsset({...f.asset,status:'preparing'});await publicWatchData(f.env,'film');assert.equal(f.calls(),2);
 f.db.prepare("UPDATE mux_library_assets SET value='invalid json'").run();await publicWatchData(f.env,'film');assert.equal(f.calls(),3);
 f.db.prepare('DELETE FROM mux_library_assets').run();await publicWatchData(f.env,'film');assert.equal(f.calls(),4);
});
test('playback revocation invalidates before the provider mutation and again after a racing refresh',async t=>{
 const f=fixture(t);const revision=f.db.prepare("SELECT revision FROM mux_catalog_control WHERE id='library'").get().revision;
 f.onFetch((url,init)=>{if(init.method==='DELETE'){
  assert.equal(f.db.prepare("SELECT refreshed_at FROM mux_library_snapshot_state").get().refreshed_at,'1970-01-01T00:00:00.000Z');
  f.db.prepare('UPDATE mux_library_snapshot_state SET refreshed_at=?').run(new Date().toISOString());
 }});
 await mux.deleteMuxPlaybackId(f.env,'asset','publicPlayback');
 assert.equal(f.db.prepare('SELECT revision FROM mux_catalog_control').get().revision,revision+3);
 f.setRemote({id:'asset',status:'ready',playback_ids:[{id:'signed',policy:'signed'}]});
 assert.equal(await publicWatchData(f.env,'film'),null);
});
test('enabling public playback invalidates a previously signed snapshot',async t=>{
 const f=fixture(t);f.saveAsset({...f.asset,playbackPolicy:'signed'});
 await mux.createMuxPublicPlaybackId(f.env,'asset');
 assert.equal((await publicWatchData(f.env,'film')).variants[0].playbackId,'publicPlayback');
});
