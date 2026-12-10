import assert from 'node:assert/strict';
import {test,after} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';

const directory=await mkdtemp(join(tmpdir(),'tg-embed-links-'));
await build({entryPoints:['functions/api/admin/mux-assets/static-rendition.ts'],bundle:true,platform:'node',format:'esm',outfile:join(directory,'route.mjs'),logLevel:'silent'});
const route=await import(pathToFileURL(join(directory,'route.mjs')));
after(()=>rm(directory,{recursive:true,force:true}));
async function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec("CREATE TABLE admin_sessions(id TEXT,user_name TEXT,user_email TEXT,expires_at TEXT); INSERT INTO admin_sessions VALUES('fixture','Fixture','fixture@trantergrey.com','9999'); CREATE TABLE mux_asset_deletions(asset_id TEXT);");
  db.exec(await readFile('migrations/0054_integration_health.sql','utf8'));
  db.exec('CREATE TABLE mux_library_snapshot_state(id TEXT,refreshed_at TEXT); CREATE TABLE mux_catalog_control(id TEXT,revision INTEGER); CREATE TABLE mux_library_browse_state(id TEXT,refreshed_at TEXT);');
  db.exec(await readFile('migrations/0072_mux_download_retention.sql','utf8'));
  db.exec(await readFile('migrations/0067_mux_embed_rendition_requests.sql','utf8'));
  const env={GOOGLE_CLIENT_ID:'fixture',GOOGLE_CLIENT_SECRET:'fixture',MUX_TOKEN_ID:'fixture',MUX_TOKEN_SECRET:'fixture',TG_DATA:{prepare(sql){let values=[];return {bind(...params){values=params;return this;},async first(){return db.prepare(sql).get(...values)||null;},async all(){return {results:db.prepare(sql).all(...values)};},async run(){return db.prepare(sql).run(...values);}};},async batch(statements){return Promise.all(statements.map(s=>s.run()));}}};
  const asset={id:'asset',status:'ready',resolution_tier:'2160p',playback_ids:[{id:'public',policy:'public'}],static_renditions:{files:[]}};
  const writes=[];let uncertain=false;
  t.mock.method(globalThis,'fetch',async(url,init={})=>{
    if(init.method==='POST'){
      writes.push(JSON.parse(init.body));
      if(uncertain)throw new Error('Fixture lost response');
      return Response.json({data:{id:'rendition',status:'preparing'}},{status:201});
    }
    return Response.json({data:asset});
  });
  const request=(method='POST',options={})=>new Request('https://fixture.test/api/admin/mux-assets/static-rendition'+(method==='GET'?'?assetId=asset&purpose=embed':''),{
    method,headers:{...(options.auth===false?{}:{Cookie:'tg_admin=fixture'}),Origin:options.origin||'https://fixture.test','Content-Type':'application/json'},
    ...(method==='POST'?{body:JSON.stringify({assetId:'asset',purpose:'embed',...options.body})}:{}),
  });
  const post=options=>route.onRequestPost({env,request:request('POST',options)});
  const get=()=>route.onRequestGet({env,request:request('GET')});
  return {db,asset,writes,post,get,request,env,loseResponse(){uncertain=true;}};
}
test('embed preparation requires a website session and same-origin request',async t=>{
  const f=await fixture(t);
  assert.equal((await f.post({auth:false})).status,401);
  assert.equal((await f.post({origin:'https://outside.test'})).status,403);
  assert.equal((await f.post({body:{assetId:'bad/id'}})).status,400);
  assert.equal(f.writes.length,0);
});
test('ready MP4s retain plain URLs and public player links without new writes',async t=>{
  const f=await fixture(t);
  f.asset.static_renditions.files=[{id:'ready',name:'1080p.mp4',resolution:'1080p',status:'ready',width:1920,height:896}];
  const response=await f.post();assert.equal(response.status,200);
  const {embedLinks}=await response.json();
  assert.equal(embedLinks.mp4Url,'https://stream.mux.com/public/1080p.mp4');
  assert.equal(embedLinks.iframeUrl,'https://player.mux.com/public');
  assert.equal(embedLinks.height,896);
  assert.equal(f.writes.length,0);
});
test('simultaneous and repeated preparation requests share a durable intent and actor audit',async t=>{
  const f=await fixture(t);
  const responses=await Promise.all(Array.from({length:6},()=>f.post()));
  assert.ok(responses.every(response=>response.status===200));
  assert.equal(f.writes.length,1);assert.equal(f.writes[0].resolution,'1080p');
  const record=f.db.prepare('SELECT * FROM mux_embed_rendition_requests').get();
  assert.equal(record.requested_by,'fixture@trantergrey.com');
  assert.equal(record.request_id,f.writes[0].passthrough);
  assert.equal((await (await f.get()).json()).embedLinks.mp4Status,'preparing');
  await f.post();assert.equal(f.writes.length,1);
});
test('an unacknowledged request reconciles ready provider state without duplicate creation',async t=>{
  const f=await fixture(t);f.loseResponse();
  assert.equal((await f.post()).status,502);
  assert.equal(f.db.prepare('SELECT status FROM mux_embed_rendition_requests').get().status,'uncertain');
  assert.equal((await f.post()).status,200);assert.equal(f.writes.length,1);
  f.asset.static_renditions.files=[{id:'created',name:'1080p.mp4',resolution:'1080p',status:'ready'}];
  assert.equal((await (await f.get()).json()).embedLinks.mp4Status,'ready');
  assert.equal(f.writes.length,1);
});
test('lower-resolution assets and skipped renditions choose an available MP4',async t=>{
  const f=await fixture(t);
  f.asset.resolution_tier='480p';
  await f.post();assert.equal(f.writes[0].resolution,'480p');
  f.asset.resolution_tier='1080p';
  f.asset.static_renditions.files=[{name:'1080p.mp4',resolution:'1080p',status:'skipped'},{name:'720p.mp4',resolution:'720p',status:'ready'}];
  const links=(await (await f.get()).json()).embedLinks;
  assert.equal(links.mp4Url,'https://stream.mux.com/public/720p.mp4');
  assert.match(links.notice,/720p/);
});
test('legacy and standard MP4 families remain usable',async t=>{
  const f=await fixture(t);
  for(const name of ['high.mp4','highest.mp4']){
    f.asset.static_renditions={status:'ready',files:[{name}]};
    const links=(await (await f.post()).json()).embedLinks;
    assert.equal(links.mp4Url,`https://stream.mux.com/public/${name}`);
  }
  assert.equal(f.writes.length,0);
});
test('signed-only and processing assets do not create renditions or public links',async t=>{
  const f=await fixture(t);
  f.asset.playback_ids=[{id:'private',policy:'signed'}];
  const links=(await (await f.post()).json()).embedLinks;
  assert.equal(links.mp4Url,null);assert.equal(links.iframeUrl,null);assert.equal(links.mp4Status,'unavailable');
  f.asset.playback_ids=[{id:'public',policy:'public'}];f.asset.status='preparing';
  assert.equal((await (await f.post()).json()).embedLinks.mp4Status,'processing');
  assert.equal(f.writes.length,0);
});
test('errored renditions stay unresolved and old uncertain intents require review',async t=>{
  const f=await fixture(t);
  f.asset.static_renditions.files=[{name:'1080p.mp4',resolution:'1080p',status:'errored'}];
  assert.equal((await (await f.post()).json()).embedLinks.mp4Status,'errored');assert.equal(f.writes.length,0);
  f.asset.static_renditions.files=[];await f.post();
  f.db.exec("UPDATE mux_embed_rendition_requests SET requested_at='2000-01-01T00:00:00Z'");
  assert.match((await (await f.get()).json()).embedLinks.notice,/needs review/);
  await f.post();assert.equal(f.writes.length,1);
});
test('the existing Download operation still requests highest available quality',async t=>{
  const f=await fixture(t);
  assert.equal((await f.post({body:{purpose:undefined}})).status,200);
  assert.equal(f.writes[0].resolution,'highest');
});
