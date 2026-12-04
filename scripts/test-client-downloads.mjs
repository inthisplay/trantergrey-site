import assert from 'node:assert/strict';
import {test,after} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {ZipReader,BlobReader,TextWriter} from '@zip.js/zip.js';
const dir=await mkdtemp(join(tmpdir(),'tg-delivery-'));
const modules={};
for(const [name,path] of Object.entries({admin:'functions/api/admin/client-downloads.ts',public:'functions/api/downloads.ts',lib:'functions/_lib/client-downloads.ts',short:'functions/d/[key].ts',oauth:'functions/_lib/client-drive-oauth.ts',zip:'functions/_lib/client-download-zip.ts'})){
 await build({entryPoints:[path],bundle:true,platform:'node',format:'esm',outfile:join(dir,`${name}.mjs`)});modules[name]=await import(pathToFileURL(join(dir,`${name}.mjs`)));
}
after(()=>rm(dir,{recursive:true,force:true}));
const migration=await readFile('migrations/0068_client_download_pages.sql','utf8') + await readFile('migrations/0069_client_download_short_links.sql','utf8');
async function fixture(){
 const db=new DatabaseSync(':memory:');db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE client_directory(id TEXT PRIMARY KEY,name TEXT,logo_key TEXT,drive_folder_id TEXT);
 INSERT INTO client_directory VALUES('client','Example Client',NULL,'primary'),('other','Other Client',NULL,'otherroot');
 CREATE TABLE client_drive_extra_folders(client_id TEXT,folder_id TEXT);
 INSERT INTO client_drive_extra_folders VALUES('client','extra');
 CREATE TABLE admin_sessions(id TEXT,user_name TEXT,user_email TEXT,expires_at TEXT);
 INSERT INTO admin_sessions VALUES('test','Tester','test@trantergrey.com','9999-01-01');
 CREATE TABLE client_activity(id TEXT PRIMARY KEY,client_id TEXT,occurred_at TEXT,actor TEXT,action TEXT,category TEXT,summary TEXT);
 CREATE TABLE client_drive_connection(id TEXT PRIMARY KEY,refresh_cipher TEXT,account_email TEXT,drive_id TEXT,connected_at TEXT,needs_reconnect INTEGER);
 CREATE TABLE drive_access_cache(id TEXT PRIMARY KEY,connection_key TEXT,access_cipher TEXT,expires_at INTEGER DEFAULT 0,lease_owner TEXT,lease_until INTEGER DEFAULT 0);
 CREATE TABLE integration_events(id TEXT,occurred_at TEXT,surface TEXT,operation TEXT,category TEXT,status INTEGER);
 `);db.exec(migration);
 const env={GOOGLE_CLIENT_ID:'fixture',GOOGLE_CLIENT_SECRET:'fixture',GOOGLE_DRIVE_ID:'shared',GOOGLE_DRIVE_ENCRYPTION_KEY:'12'.repeat(32),TG_DATA:{prepare(sql){let values=[];const s={bind(...v){values=v;return s;},async first(){return db.prepare(sql).get(...values)||null;},async all(){return {results:db.prepare(sql).all(...values)};},async run(){return db.prepare(sql).run(...values);}};return s;},async batch(ss){db.exec('BEGIN');try{const r=[];for(const s of ss)r.push(await s.run());db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}}};
 const encrypted=await modules.oauth.encryptDriveSecret(env,'fake-refresh');db.prepare('INSERT INTO client_drive_connection VALUES(?,?,?,?,?,0)').run('organization',encrypted,'test@trantergrey.com','shared','now');
 const folder=(id,parents=[])=>({id,name:id,mimeType:'application/vnd.google-apps.folder',parents,driveId:'shared'});
 const file=(id,parent,name='asset.txt')=>({id,name,mimeType:'text/plain',size:'5',parents:[parent],driveId:'shared',capabilities:{canDownload:true},thumbnailLink:'https://lh3.googleusercontent.com/thumb'});
 const drive=new Map([['shared',folder('shared')],['primary',folder('primary',['shared'])],['extra',folder('extra',['shared'])],['otherroot',folder('otherroot',['shared'])],['a',file('a','primary')],['b',file('b','extra')],['private',file('private','otherroot')]]),calls=[];
 const original=globalThis.fetch;
 globalThis.fetch=async(input,init={})=>{const url=new URL(input);calls.push(url.pathname+url.search);if(url.pathname==='/token')return Response.json({access_token:'fake-access',expires_in:3600});if(url.hostname==='lh3.googleusercontent.com')return new Response('thumb',{headers:{'Content-Type':'image/jpeg'}});const id=url.pathname.split('/').at(-1),entry=drive.get(id);if(!entry)return new Response(null,{status:404});if(url.searchParams.get('alt')==='media'){if(init.signal?.aborted)throw new Error('abort');if(init.headers.Range)return new Response('ell',{status:206,headers:{'Content-Range':'bytes 1-3/5','Accept-Ranges':'bytes'}});return new Response('hello',{headers:{'Content-Length':'5'}});}return Response.json(entry);};
 const admin=(body,auth=true,origin='https://test.local')=>modules.admin.onRequest({env,request:new Request('https://test.local/api/admin/client-downloads?client=client',{method:body?'POST':'GET',headers:{...(auth?{cookie:'tg_admin=test'}:{}),...(body?{'Content-Type':'application/json',Origin:origin}:{})},...(body?{body:JSON.stringify(body)}:{})})});
 const jobs=[];
 const pub=(token,query='',headers={})=>modules.public.onRequest({env,waitUntil:p=>jobs.push(p),request:new Request(`https://test.local/api/downloads?share=${token}${query}`,{headers})});
 const create=(overrides={})=>({action:'create',clientId:'client',title:'Campaign assets',message:'Ready for you',expiresAt:null,files:[{id:'a',rootId:'primary'},{id:'b',rootId:'extra'}],requestId:crypto.randomUUID(),...overrides});
 return {env,db,drive,calls,admin,pub,jobs,create,close(){db.close();globalThis.fetch=original;}};
}
test('admin authentication, explicit origin and exact client/root/file boundaries',async()=>{const f=await fixture();try{
 assert.equal((await f.admin(undefined,false)).status,401);
 assert.equal((await f.admin(f.create(),true,'https://evil.local')).status,403);
 for(const files of [[{id:'private',rootId:'otherroot'}],[{id:'private',rootId:'primary'}],[{id:'primary',rootId:'primary'}],[{id:'a',rootId:'primary'},{id:'a',rootId:'primary'}]])assert.notEqual((await f.admin(f.create({files}))).status,200);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM client_download_pages').get().n,0);
 }finally{f.close();}});
test('creation retries, concurrent retries and audit writes are atomic; payload reuse rejected',async()=>{const f=await fixture();try{
 const body=f.create(),responses=await Promise.all([f.admin(body),f.admin(body)]);for(const r of responses)assert.equal(r.status,200);
 const page=(await responses[0].json()).page;
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM client_download_pages').get().n,1);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM client_activity').get().n,1);
 assert.equal((await f.admin({...body,title:'Changed'})).status,409);
 assert.equal((await f.admin(body)).status,200);
 assert.equal((await f.admin(f.create({files:[]}))).status,400);
 assert.match(page.url,/^\/d\/[A-Za-z0-9]{12}$/);
 }finally{f.close();}});
test('short-link migration retains legacy access, retries once, and preserves page details',async()=>{const f=await fixture();try{
 const original=(await (await f.admin(f.create())).json()).page,legacy='a'.repeat(64);
 f.db.prepare('UPDATE client_download_pages SET share_token=? WHERE id=?').run(legacy,original.id);
 const actor={id:'fixture-migration',name:'Migration fixture'},input={id:original.id,clientId:'client',expectedVersion:original.version,requestId:crypto.randomUUID()};
 const before=f.db.prepare('SELECT * FROM client_download_pages WHERE id=?').get(original.id);
 assert.equal((await f.pub(legacy)).status,200);
 const page=await modules.lib.shortenDeliveryLink(f.env,actor,input),again=await modules.lib.shortenDeliveryLink(f.env,actor,input);
 assert.match(page.share_token,/^[A-Za-z0-9]{12}$/);assert.equal(page.legacy_share_token,legacy);assert.equal(again.version,page.version);
 for(const field of ['title','message','files_json','expires_at','disabled','created_at'])assert.equal(page[field],before[field]);
 assert.deepEqual(await (await f.pub(legacy)).json(),await (await f.pub(page.share_token)).json());
 const summary=modules.lib.deliverySummary(page);assert.match(summary.url,/^\/d\/[A-Za-z0-9]{12}$/);assert.equal('legacy_share_token' in summary,false);assert.equal(JSON.stringify(summary).includes(legacy),false);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM client_activity').get().n,2);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM client_download_requests').get().n,2);
 await assert.rejects(()=>modules.lib.shortenDeliveryLink(f.env,actor,{...input,id:'other-page'}),{status:409});
 const edit={action:'edit',id:page.id,clientId:'client',expectedVersion:page.version,requestId:crypto.randomUUID(),message:'Edited after shortening'};
 const edited=(await(await f.admin(edit)).json()).page;assert.equal(edited.url,summary.url);assert.equal((await f.pub(legacy)).status,200);
 assert.equal((await f.admin({action:'disable',id:page.id,clientId:'client',expectedVersion:edited.version,requestId:crypto.randomUUID()})).status,200);
 assert.equal((await f.pub(legacy)).status,404);assert.equal((await f.pub(page.share_token)).status,404);
 }finally{f.close();}});
test('shortening rejects stale revisions and rolls back aliases, receipts and audit together',async()=>{const f=await fixture();try{
 const original=(await(await f.admin(f.create())).json()).page,legacy='b'.repeat(64);
 f.db.prepare('UPDATE client_download_pages SET share_token=? WHERE id=?').run(legacy,original.id);
 const actor={id:'fixture-migration',name:'Migration fixture'},input={id:original.id,clientId:'client',expectedVersion:original.version,requestId:crypto.randomUUID()};
 await assert.rejects(()=>modules.lib.shortenDeliveryLink(f.env,actor,{...input,expectedVersion:'stale'}),{status:409});
 f.db.exec("CREATE TRIGGER fail_short_audit BEFORE INSERT ON client_activity WHEN NEW.action='download_page_shorten' BEGIN SELECT RAISE(ABORT,'fixture');END");
 await assert.rejects(()=>modules.lib.shortenDeliveryLink(f.env,actor,input));
 const row=f.db.prepare('SELECT * FROM client_download_pages').get();assert.equal(row.share_token,legacy);assert.equal(row.legacy_share_token,null);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM client_download_requests').get().n,1);
 f.db.exec('DROP TRIGGER fail_short_audit');const changed=await modules.lib.shortenDeliveryLink(f.env,actor,input);assert.match(changed.share_token,/^[A-Za-z0-9]{12}$/);
 f.db.prepare("UPDATE client_download_pages SET expires_at='2000-01-01T00:00:00.000Z'").run();assert.equal((await f.pub(legacy)).status,404);assert.equal((await f.pub(changed.share_token)).status,404);
 }finally{f.close();}});
test('short key allocation retries a collision without duplicating pages or audit',async()=>{const f=await fixture();const originalRandom=crypto.getRandomValues;try{
 const first=(await(await f.admin(f.create())).json()).page;f.db.prepare('UPDATE client_download_pages SET share_token=? WHERE id=?').run('A'.repeat(12),first.id);
 let candidates=0;crypto.getRandomValues=function(bytes){if(bytes.length===24){bytes.fill(candidates++===0?0:1);return bytes;}return originalRandom.call(crypto,bytes);};
 const result=await f.admin(f.create());assert.equal(result.status,200);const page=(await result.json()).page;
 assert.equal(page.url,'/d/'+'B'.repeat(12));assert.equal(candidates,2);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM client_download_pages').get().n,2);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM client_activity').get().n,2);
 }finally{crypto.getRandomValues=originalRandom;f.close();}});
test('short page paths serve only the private static shell and validate key shape',async()=>{const f=await fixture();try{
 const calls=[],env={...f.env,ASSETS:{fetch:async request=>{calls.push(new URL(request.url).pathname);return new Response(request.method==='HEAD'?null:'<html>Download shell</html>',{headers:{'Content-Type':'text/html'}});}}};
 const context=(key,method='GET')=>({env,params:{key},request:new Request('https://test.local/d/'+key,{method})});
 const response=await modules.short.onRequest(context('AbCdEf123456'));assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('referrer-policy'),'no-referrer');assert.match(response.headers.get('x-robots-tag'),/noindex/);assert.equal(await response.text(),'<html>Download shell</html>');assert.deepEqual(calls,['/downloads']);
 assert.equal((await modules.short.onRequest(context('AbCdEf123456','HEAD'))).status,200);
 assert.equal((await modules.short.onRequest(context('too-short'))).status,404);assert.equal((await modules.short.onRequest(context('a'.repeat(64)))).status,200);assert.equal((await modules.short.onRequest(context('AbCdEf123456','POST'))).status,405);
 }finally{f.close();}});
test('partial edits retain omitted fields; version conflicts, expiration and disable block all public modes',async()=>{const f=await fixture();try{
 const page=(await (await f.admin(f.create())).json()).page,token=new URL('https://test.local'+page.url).pathname.split('/').at(-1);
 const edit={action:'edit',id:page.id,clientId:'client',expectedVersion:page.version,requestId:crypto.randomUUID(),message:'New message'};
 const updated=(await (await f.admin(edit)).json()).page;assert.equal(updated.title,page.title);assert.equal(updated.files.length,2);assert.equal(updated.message,'New message');
 assert.equal((await f.admin({...edit,requestId:crypto.randomUUID()})).status,409);
 const disable={action:'disable',clientId:'client',id:page.id,expectedVersion:updated.version,requestId:crypto.randomUUID()};
 assert.equal((await f.admin(disable)).status,200);assert.equal((await f.admin(disable)).status,200);
 for(const query of ['','&mode=file&file=0','&mode=thumbnail&file=0','&mode=zip','&mode=logo'])assert.equal((await f.pub(token,query)).status,404);
 f.db.prepare("UPDATE client_download_pages SET disabled=0,expires_at='2000-01-01T00:00:00.000Z'").run();assert.equal((await f.pub(token)).status,404);
 assert.equal((await f.admin(f.create({expiresAt:'2000-01-01'}))).status,400);
 }finally{f.close();}});
test('existing delivery files can be removed and added without changing its share link or losing details',async()=>{const f=await fixture();try{
 const original=(await (await f.admin(f.create())).json()).page,token=new URL('https://test.local'+original.url).pathname.split('/').at(-1);
 f.drive.set('c',{...f.drive.get('a'),id:'c',name:'added.txt'});
 const change=(version,files)=>({action:'edit',clientId:'client',id:original.id,expectedVersion:version,requestId:crypto.randomUUID(),files});
 const removed=(await (await f.admin(change(original.version,[{id:'a',rootId:'primary'}]))).json()).page;
 assert.equal(removed.url,original.url);assert.equal(removed.title,original.title);assert.equal(removed.message,original.message);assert.deepEqual(removed.files.map(file=>file.id),['a']);
 assert.equal((await (await f.pub(token)).json()).files.length,1);
 assert.equal((await f.pub(token,'&mode=file&file=1')).status,404);
 const add=change(removed.version,[{id:'a',rootId:'primary'},{id:'c',rootId:'primary'}]);
 assert.equal((await f.admin({...add,expectedVersion:original.version,requestId:crypto.randomUUID()})).status,409);
 const added=(await (await f.admin(add)).json()).page;
 assert.equal(added.id,original.id);assert.equal(added.url,original.url);assert.deepEqual(added.files.map(file=>file.id),['a','c']);
 assert.equal((await (await f.admin(add)).json()).page.version,added.version);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM client_activity').get().n,3);
 assert.equal((await f.admin(change(added.version,[]))).status,400);
 assert.notEqual((await f.admin(change(added.version,[{id:'private',rootId:'primary'}]))).status,200);
 const current=(await (await f.admin()).json()).pages[0];assert.equal(current.version,added.version);assert.deepEqual(current.files.map(file=>file.id),['a','c']);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM client_activity').get().n,3);
 assert.deepEqual((await (await f.pub(token)).json()).files.map(file=>file.name),['asset.txt','added.txt']);
 }finally{f.close();}});
test('manifest never contacts Drive or exposes credentials; file, thumbnail and range proxy stay private',async()=>{const f=await fixture();try{
 const page=(await (await f.admin(f.create())).json()).page,token=new URL('https://test.local'+page.url).pathname.split('/').at(-1);f.calls.length=0;
 const manifest=await f.pub(token),data=await manifest.json();assert.equal(data.client,'Example Client');assert.equal(f.calls.length,0);assert.equal(JSON.stringify(data).includes('fake-access'),false);assert.equal(JSON.stringify(data).includes('rootId'),false);
 assert.equal((await f.pub('invalid')).status,404);assert.equal((await f.pub(token,'&mode=file&file=2')).status,404);
 const download=await f.pub(token,'&mode=file&file=0&download=1');assert.equal(await download.text(),'hello');assert.match(download.headers.get('content-disposition'),/^attachment/);assert.equal(download.headers.get('cache-control'),'private, no-store');
 const range=await f.pub(token,'&mode=file&file=0',{Range:'bytes=1-3'});assert.equal(range.status,206);assert.equal(await range.text(),'ell');
 assert.equal((await f.pub(token,'&mode=file&file=0',{Range:'bytes=1-3,4-5'})).status,416);
 assert.equal(await (await f.pub(token,'&mode=thumbnail&file=0')).text(),'thumb');
 f.drive.get('a').parents=['otherroot'];assert.notEqual((await f.pub(token,'&mode=file&file=0')).status,200);
 f.drive.get('a').parents=['primary'];f.drive.get('a').trashed=true;assert.notEqual((await f.pub(token,'&mode=thumbnail&file=0')).status,200);
 }finally{f.close();}});
test('ZIP contains selected files across roots, valid content and disambiguated safe names',async()=>{const f=await fixture();try{
 const page=(await (await f.admin(f.create())).json()).page,token=new URL('https://test.local'+page.url).pathname.split('/').at(-1);
 const result=await f.pub(token,'&mode=zip');assert.equal(result.status,200);assert.equal(result.headers.get('content-type'),'application/zip');
 const zip=new ZipReader(new BlobReader(await result.blob()),{useWebWorkers:false}),entries=await zip.getEntries();assert.deepEqual(entries.map(e=>e.filename),['asset.txt','asset (2).txt']);for(const entry of entries)assert.equal(await entry.getData(new TextWriter()),'hello');await zip.close();await Promise.all(f.jobs);
 const one=await f.pub(token,'&mode=zip&files=1');const reader=new ZipReader(new BlobReader(await one.blob()),{useWebWorkers:false});assert.equal((await reader.getEntries()).length,1);await reader.close();await Promise.all(f.jobs);
 assert.equal((await f.pub(token,'&mode=zip&files=0,0')).status,400);assert.equal((await f.pub(token,'&mode=zip&files=2')).status,400);
 assert.deepEqual(modules.zip.zipEntryNames([{name:'../escape.txt',mimeType:'text/plain'},{name:'a/b.txt',mimeType:'text/plain'}]),['__escape.txt','a_b.txt']);
 }finally{f.close();}});
test('unlinking roots and download restrictions prevent subsequent access; deleting client removes pages but keeps audit',async()=>{const f=await fixture();try{
 const page=(await (await f.admin(f.create())).json()).page,token=new URL('https://test.local'+page.url).pathname.split('/').at(-1);
 f.drive.get('a').capabilities.canDownload=false;assert.equal((await f.pub(token,'&mode=file&file=0')).status,400);
 f.db.prepare('DELETE FROM client_drive_extra_folders').run();assert.equal((await f.pub(token,'&mode=file&file=1')).status,403);
 f.db.prepare("DELETE FROM client_directory WHERE id='client'").run();assert.equal((await f.pub(token)).status,404);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM client_download_requests').get().n,1);
 }finally{f.close();}});
test('ZIP upstream errors fail the stream instead of producing a successful partial archive',async()=>{
 let reported=0;
 const old=globalThis.fetch;globalThis.fetch=async()=>new Response('denied',{status:403});
 try{const zip=modules.zip.deliveryZip(new Request('https://test.local'), 'fake-token',[{id:'a',name:'a.txt',mimeType:'text/plain',size:'10'}],'Files',async()=>{reported++;});await assert.rejects(()=>zip.response.arrayBuffer());await zip.completion;assert.equal(reported,1);}finally{globalThis.fetch=old;}
});
test('cancelling a ZIP aborts its upstream read and settles the producer',async()=>{
 let cancelled=false;const old=globalThis.fetch;
 globalThis.fetch=async()=>new Response(new ReadableStream({pull(c){c.enqueue(new Uint8Array(65536));},cancel(){cancelled=true;}}));
 try{const zip=modules.zip.deliveryZip(new Request('https://test.local'),'fake-token',[{id:'a',name:'a.txt',mimeType:'text/plain',size:'100000000'}],'Files',async()=>{}),reader=zip.response.body.getReader();await reader.read();await reader.cancel();await zip.completion;assert.equal(cancelled,true);}finally{globalThis.fetch=old;}
});
test('failed audit rolls back page and retry ledger together, permitting a safe retry',async()=>{const f=await fixture();try{
 f.db.exec("CREATE TRIGGER fail_delivery_audit BEFORE INSERT ON client_activity BEGIN SELECT RAISE(ABORT,'fixture audit failure'); END;");
 const body=f.create();assert.equal((await f.admin(body)).status,503);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM client_download_pages').get().n,0);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM client_download_requests').get().n,0);
 f.db.exec('DROP TRIGGER fail_delivery_audit');assert.equal((await f.admin(body)).status,200);
 }finally{f.close();}});
test('expired pages can still be disabled and management lists paginate without dropping rows',async()=>{const f=await fixture();try{
 const page=(await (await f.admin(f.create())).json()).page;
 f.db.prepare("UPDATE client_download_pages SET expires_at='2000-01-01T00:00:00.000Z'").run();
 assert.equal((await f.admin({action:'disable',clientId:'client',id:page.id,expectedVersion:page.version,requestId:crypto.randomUUID()})).status,200);
 for(let i=0;i<20;i++)assert.equal((await f.admin(f.create({title:`Delivery ${i}`}))).status,200);
 const first=await (await f.admin()).json();assert.equal(first.pages.length,20);assert.equal(first.nextOffset,20);
 const second=await modules.admin.onRequest({env:f.env,request:new Request('https://test.local/api/admin/client-downloads?client=client&offset=20',{headers:{cookie:'tg_admin=test'}})}),last=await second.json();assert.equal(last.pages.length,1);assert.equal(last.nextOffset,null);assert.equal(new Set([...first.pages,...last.pages].map(p=>p.id)).size,21);
 }finally{f.close();}});
