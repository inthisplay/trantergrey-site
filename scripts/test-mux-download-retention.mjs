import assert from 'node:assert/strict';
import {test,after} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
const dir=await mkdtemp(join(tmpdir(),'tg-download-retention-'));
await build({entryPoints:['functions/_lib/mux-download-retention.ts','functions/api/watch/download.ts','functions/api/admin/mux-assets/static-rendition.ts'],bundle:true,platform:'node',format:'esm',outbase:'.',outdir:dir,outExtension:{'.js':'.mjs'},logLevel:'silent'});
const retention=await import(pathToFileURL(join(dir,'functions/_lib/mux-download-retention.mjs')));
const publicRoute=await import(pathToFileURL(join(dir,'functions/api/watch/download.mjs')));
const adminRoute=await import(pathToFileURL(join(dir,'functions/api/admin/mux-assets/static-rendition.mjs')));
after(()=>rm(dir,{recursive:true,force:true}));
const epoch=Date.parse('2026-12-10T12:00:00.000Z'),day=86400000;
async function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec(await readFile('migrations/0072_mux_download_retention.sql','utf8'));
 db.exec(await readFile('migrations/0054_integration_health.sql','utf8'));
 db.exec(await readFile('migrations/0067_mux_embed_rendition_requests.sql','utf8'));
 db.exec(`CREATE TABLE mux_library_snapshot_state(id TEXT,refreshed_at TEXT); CREATE TABLE mux_catalog_control(id TEXT,revision INTEGER); INSERT INTO mux_catalog_control VALUES('library',0);
 CREATE TABLE mux_library_browse_state(id TEXT,refreshed_at TEXT); CREATE TABLE mux_asset_deletions(asset_id TEXT);
 CREATE TABLE mux_asset_metadata(asset_id TEXT,client TEXT,title TEXT,tags TEXT,status TEXT,thumbnail_time REAL,downloads_enabled INTEGER,updated_at TEXT);
 CREATE TABLE admin_sessions(id TEXT,user_name TEXT,user_email TEXT,expires_at TEXT); INSERT INTO admin_sessions VALUES('fixture','Fixture','fixture@trantergrey.com','9999');`);
 db.prepare('UPDATE mux_download_policy SET enabled_at=?').run(new Date(epoch-1000).toISOString());
 const env={MUX_TOKEN_ID:'fixture',MUX_TOKEN_SECRET:'fixture',GOOGLE_CLIENT_ID:'fixture',GOOGLE_CLIENT_SECRET:'fixture',TG_DATA:{prepare(sql){let args=[];return {bind(...values){args=values;return this},async first(){return db.prepare(sql).get(...args)||null},async all(){return {results:db.prepare(sql).all(...args)}},async run(){return db.prepare(sql).run(...args)}}},async batch(statements){db.exec('BEGIN');try{const result=[];for(const stmt of statements)result.push(await stmt.run());db.exec('COMMIT');return result}catch(error){db.exec('ROLLBACK');throw error}}}};
 const asset={id:'asset',created_at:epoch/1000,status:'ready',resolution_tier:'2160p',playback_ids:[{id:'public',policy:'public'}],static_renditions:{files:[]}};
 const writes=[],deletes=[];let lost=false,failDelete=false,notFound=false;
 t.mock.method(globalThis,'fetch',async(url,init={})=>{
  const path=new URL(url).pathname;
  if(init.method==='POST'){
   const body=JSON.parse(init.body);writes.push(body);const file={id:'rendition'+writes.length,resolution:body.resolution,passthrough:body.passthrough,status:'ready',name:body.resolution+'.mp4'};
   asset.static_renditions.files.push(file);if(lost){lost=false;throw new Error('Lost acknowledgement')}return Response.json({data:file},{status:201});
  }
  if(init.method==='DELETE'){
   deletes.push(path);if(failDelete)return Response.json({error:{message:'Fixture failure'}},{status:503});
   asset.static_renditions.files=asset.static_renditions.files.filter(f=>!path.endsWith('/'+f.id));return new Response(null,{status:notFound?404:204});
  }
  return Response.json({data:path.endsWith('/assets')?[asset]:asset});
 });
 return {env,db,asset,writes,deletes,lose(){lost=true},failDelete(value){failDelete=value},missingDelete(){notFound=true},row(){return db.prepare('SELECT * FROM mux_download_renditions').get()},prepare(now=epoch){return retention.prepareRetainedMuxDownload(env,'asset','highest','fixture',now)},cleanup(now){return retention.cleanupMuxDownloads(env,now)}};
}
test('automatic preparation ignores historic assets and creates highest once across duplicate ready events',async t=>{
 const f=await fixture(t);f.asset.created_at=(epoch-2000)/1000;
 await retention.prepareAutomaticMuxDownload(f.env,'asset',epoch);assert.equal(f.writes.length,0);
 f.asset.created_at=epoch/1000;
 await Promise.all(Array.from({length:8},()=>retention.prepareAutomaticMuxDownload(f.env,'asset',epoch)));
 assert.equal(f.writes.length,1);assert.equal(f.writes[0].resolution,'highest');
 assert.equal(f.row().expires_at,new Date(epoch+180*day).toISOString());
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM mux_download_audit').get().n,2);
});
test('upload-created marked MP4 is tracked without additional preparation',async t=>{
 const f=await fixture(t);f.asset.static_renditions.files=[{id:'uploadfile',resolution:'highest',status:'preparing',passthrough:retention.automaticDownloadMarker}];
 await retention.prepareAutomaticMuxDownload(f.env,'asset',epoch);assert.equal(f.writes.length,0);assert.equal(f.row().rendition_id,'uploadfile');
});
test('unknown existing MP4s are never adopted or expired',async t=>{
 const f=await fixture(t);f.asset.static_renditions.files=[{id:'manualfile',resolution:'highest',status:'ready'}];
 await f.prepare();assert.equal(f.row(),undefined);await f.cleanup(epoch+181*day);assert.equal(f.deletes.length,0);
});
test('180-day boundary, exact ID deletion, and regeneration get a fresh lifetime',async t=>{
 const f=await fixture(t);await f.prepare();
 f.asset.static_renditions.files.push({id:'embedfile',resolution:'1080p',status:'ready'});
 await f.cleanup(epoch+180*day-1);assert.equal(f.deletes.length,0);
 await f.cleanup(epoch+180*day);assert.equal(f.row().status,'deleted');assert.equal(f.deletes[0],'/video/v1/assets/asset/static-renditions/rendition1');
 assert.ok(f.asset.static_renditions.files.some(x=>x.id==='embedfile'));assert.equal(f.writes.length,1,'daily recovery must not recreate expired downloads');
 // The real rate limiter uses wall clock, whereas this test advances retention time.
 f.db.exec('DELETE FROM integration_rate_limits');
 await f.prepare(epoch+190*day);assert.equal(f.writes.length,2);assert.equal(f.row().expires_at,new Date(epoch+370*day).toISOString());
});
test('uncertain preparation keeps its durable request and reconciles without a second POST',async t=>{
 const f=await fixture(t);f.lose();await assert.rejects(f.prepare());const id=f.row().request_id;
 await f.prepare(epoch+60000);assert.equal(f.writes.length,1);assert.equal(f.row().status,'pending');
 await f.prepare(epoch+6*60000);assert.equal(f.writes.length,1);assert.equal(f.row().request_id,id);assert.equal(f.row().status,'active');
});
test('failed expiration retries, accepts a provider 404, and records deletion once',async t=>{
 const f=await fixture(t);await f.prepare();f.failDelete(true);
 await assert.rejects(f.cleanup(epoch+181*day));assert.equal(f.row().status,'deleting');
 await assert.rejects(f.prepare(epoch+181*day));
 f.failDelete(false);f.missingDelete();await f.cleanup(epoch+182*day);
 assert.equal(f.row().status,'deleted');assert.equal(f.db.prepare("SELECT count(*) AS n FROM mux_download_audit WHERE action='deleted'").get().n,1);
});
test('explicit embed preparation pins an existing automatic MP4 before returning its URL',async t=>{
 const f=await fixture(t);await f.prepare();
 const response=await adminRoute.onRequestPost({env:f.env,request:new Request('https://fixture.test/api/admin/mux-assets/static-rendition',{method:'POST',headers:{Cookie:'tg_admin=fixture',Origin:'https://fixture.test','Content-Type':'application/json'},body:JSON.stringify({assetId:'asset',purpose:'embed'})})});
 assert.equal(response.status,200);assert.ok((await response.json()).embedLinks.mp4Url);
 assert.equal(f.db.prepare('SELECT resolution FROM mux_download_embed_pins').get().resolution,'highest');
 await f.cleanup(epoch+181*day);assert.equal(f.deletes.length,0);
});
test('deletion claim blocks a racing embed pin; private and download-disabled videos reject preparation',async t=>{
 const f=await fixture(t);await f.prepare();f.db.exec("UPDATE mux_download_renditions SET status='deleting'");
 await assert.rejects(retention.pinMuxDownloadForEmbed(f.env,'asset','highest'));
 const request=()=>new Request('https://fixture.test/api/watch/download',{method:'POST',body:JSON.stringify({assetId:'asset',quality:'highest'})});
 f.asset.playback_ids=[{id:'signed',policy:'signed'}];assert.equal((await publicRoute.onRequestPost({env:f.env,request:request()})).status,400);
 f.asset.playback_ids=[{id:'public',policy:'public'}];f.db.exec("INSERT INTO mux_asset_metadata(asset_id,downloads_enabled) VALUES('asset',0)");assert.equal((await publicRoute.onRequestPost({env:f.env,request:request()})).status,400);assert.equal(f.writes.length,1);
});
test('daily inventory recovers a missed ready webhook without reviving expired MP4s',async t=>{
 const f=await fixture(t);await f.cleanup(epoch+day);assert.equal(f.writes.length,1);assert.equal(f.row().status,'active');
});
test('old videos explicitly prepared today receive a full new window, and deleted assets are excluded',async t=>{
 const f=await fixture(t);f.asset.created_at=(epoch-400*day)/1000;
 await retention.prepareAutomaticMuxDownload(f.env,'asset',epoch);assert.equal(f.writes.length,0);
 await f.prepare();assert.equal(f.row().expires_at,new Date(epoch+180*day).toISOString());
 f.db.exec("UPDATE mux_download_renditions SET status='deleted'; INSERT INTO mux_asset_deletions VALUES('asset'); DELETE FROM integration_rate_limits");
 f.asset.static_renditions.files=[];await f.prepare(epoch+day);assert.equal(f.writes.length,1);
});
test('a preparation delayed by provider limiting gets 180 days from actual creation',async t=>{
 const f=await fixture(t);
 f.db.prepare("INSERT INTO mux_download_renditions(asset_id,resolution,request_id,requested_at,expires_at,status) VALUES('asset','highest','pendingRequest',?,?,'pending')")
  .run(new Date(epoch-10*day).toISOString(),new Date(epoch+170*day).toISOString());
 await f.prepare();assert.equal(f.row().expires_at,new Date(epoch+180*day).toISOString());
});
