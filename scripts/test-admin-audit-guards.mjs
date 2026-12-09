import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = await mkdtemp(join(tmpdir(),'tg-admin-audit-'));
after(() => rm(dir,{recursive:true,force:true}));
await build({entryPoints:['functions/_lib/client-hq.ts','functions/_lib/request-safety.ts','functions/_lib/microsites/source-storage.ts'],bundle:true,platform:'node',format:'esm',outbase:'functions/_lib',outdir:dir});
const { clientHQResponse } = await import(pathToFileURL(join(dir,'client-hq.js')));
const { requestSafety } = await import(pathToFileURL(join(dir,'request-safety.js')));
const { readMicrositeBody, MICROSITE_BODY_LIMIT } = await import(pathToFileURL(join(dir,'microsites/source-storage.js')));

test('Client HQ excludes deleted assets from both metadata and synchronized rows',async t=>{
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE client_directory(id TEXT,name TEXT);
    CREATE TABLE production_cards(id TEXT,source_id TEXT,title TEXT);
    CREATE TABLE production_card_overrides(card_source_id TEXT,title TEXT,client TEXT,deleted_at TEXT);
    CREATE TABLE mux_asset_metadata(asset_id TEXT,title TEXT,client TEXT);
    CREATE TABLE mux_library_browse_assets(asset_id TEXT,title TEXT,client TEXT,refresh_id TEXT);
    CREATE TABLE mux_library_browse_state(id TEXT,refresh_id TEXT);
    CREATE TABLE mux_asset_deletions(asset_id TEXT);
    INSERT INTO client_directory VALUES('c1','Client');
    INSERT INTO mux_asset_metadata VALUES('goneMetadata','Gone','Client'), ('liveMetadata','Live','Client');
    INSERT INTO mux_library_browse_assets VALUES('goneBrowse','Gone','Client','active'), ('liveBrowse','Live','Client','active');
    INSERT INTO mux_library_browse_state VALUES('library','active');
    INSERT INTO mux_asset_deletions VALUES('goneMetadata'),('goneBrowse');`);
  const env = {TG_DATA:{prepare(sql){let args=[];return {bind(...params){args=params;return this;},
    async first(){return db.prepare(sql).get(...args) ?? null;},
    async all(){return {results:db.prepare(sql).all(...args)};}
  };}}};
  const response = await clientHQResponse({env,request:new Request('https://fixture.test/api/admin/client-hq?id=c1&related=1')});
  assert.equal(response.status,200);
  const {videos,videosNext} = await response.json();
  assert.deepEqual(videos.map(v=>v.id),['liveBrowse','liveMetadata']);
  assert.equal(videosNext,false);
});

const jsonPost = (path,body,headers={}) => new Request(new URL(path,'https://fixture.test'),{method:'POST',headers:{'Content-Type':'application/json',...headers},body,duplex:'half'});
test('only Pitch POST routes defer large JSON to their authenticated reader',async()=>{
  const large = JSON.stringify({source:'x'.repeat(1024*1024)});
  for(const url of ['/api/admin/microsites','/api/internal/v1/microsites']){
    const request = jsonPost(url,large);
    assert.equal(await requestSafety(request,{}),null);
    assert.equal(request.bodyUsed,false);
    assert.equal(await readMicrositeBody(request),large);
  }
  assert.equal((await requestSafety(jsonPost('/api/admin/mux-assets/metadata',large),{})).status,413);
  assert.equal((await requestSafety(jsonPost('/api/admin/microsites',large,{Cookie:'tg_admin=fixture',Origin:'https://unrelated.test'}),{})).status,403);
  assert.equal((await requestSafety(jsonPost('/api/admin/microsites',large,{'Content-Type':'text/plain'}),{})).status,415);
});

test('Pitch rejects declared and streamed bodies above the same limit',async()=>{
  const url='/api/admin/microsites';
  assert.equal((await requestSafety(jsonPost(url,'{}',{'Content-Length':String(MICROSITE_BODY_LIMIT+1)}),{})).status,413);
  let cancelled = false;
  const body = new ReadableStream({start(controller){controller.enqueue(new Uint8Array(MICROSITE_BODY_LIMIT));controller.enqueue(new Uint8Array(1));},cancel(){cancelled = true;}});
  const request = jsonPost(url,body);
  assert.equal(await requestSafety(request,{}),null);
  assert.equal(await readMicrositeBody(request),null);
  assert.equal(cancelled,true);
});
