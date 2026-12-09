import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const temp = await mkdtemp(join(tmpdir(), 'tg-contact-email-'));
await build({entryPoints:['functions/api/contact.ts','workers/contact-email/index.ts'],bundle:true,platform:'node',format:'esm',outbase:'.',outdir:temp,outExtension:{'.js':'.mjs'}});
const {onRequestPost} = await import(pathToFileURL(join(temp,'functions/api/contact.mjs')));
const {default:worker,deliver,notification} = await import(pathToFileURL(join(temp,'workers/contact-email/index.mjs')));
after(()=>rm(temp,{recursive:true,force:true}));
const schema = (await Promise.all(['0001_initial','0004_contact_availability','0054_integration_health','0071_contact_email_outbox'].map(async name=>{
 // The original migration's name is resolved from the repository below.
 if(name==='0001_initial') { const {readdir}=await import('node:fs/promises');name=(await readdir('migrations')).find(x=>x.startsWith('0001_')).replace('.sql',''); }
 return readFile(`migrations/${name}.sql`,'utf8');
}))).join('\n');
function fixture() {
 const db=new DatabaseSync(':memory:'); db.exec(schema);
 const sent=[];
 const env={TG_DATA:{prepare(sql){let args=[];const s={bind(...v){args=v;return s;},async first(){return db.prepare(sql).get(...args)??null;},async all(){return {results:db.prepare(sql).all(...args)};},async run(){return db.prepare(sql).run(...args);}};return s;},async batch(ss){db.exec('BEGIN');try{for(const s of ss)await s.run();db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}}},EMAIL:{async send(message){sent.push(message);return {messageId:'provider-id'};}}};
 env.CONTACT_EMAIL={fetch:req=>worker.fetch(req,env)};
 return {db,env,sent};
}
const body={name:'Test Person',email:'reply@example.com',business:'Test Company',focus:'Campaign',timeline:'Right away',message:'Test inquiry <script>alert(1)</script>'};
const submit=(env,value=body)=>onRequestPost({env,request:new Request('https://trantergrey.com/api/contact',{method:'POST',body:JSON.stringify(value)})});
test('valid submission saves and emails once with fixed recipient, reply address and escaped content',async()=>{
 const f=fixture(); assert.equal((await submit(f.env)).status,201);
 const row=f.db.prepare('SELECT * FROM contact_email_outbox').get(); assert.ok(row.sent_at);assert.equal(row.provider_message_id,'provider-id');
 assert.equal(f.sent.length,1);assert.equal(f.sent[0].to,'hello@trantergrey.com');assert.equal(f.sent[0].replyTo,body.email);
 assert.ok(f.sent[0].text.includes(body.message));assert.ok(!f.sent[0].html.includes('<script>'));
 await deliver(f.env,row.inquiry_id);await worker.scheduled(null,f.env);assert.equal(f.sent.length,1);
});
test('invalid and honeypot submissions create neither inquiries nor emails',async()=>{
 const f=fixture();assert.equal((await submit(f.env,{...body,email:'invalid'})).status,400);
 assert.equal((await submit(f.env,{...body,website:'spam'})).status,200);
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM contact_inquiries').get().n,0);assert.equal(f.sent.length,0);
});
test('email outage preserves the inquiry, records a safe failure and cron retries successfully',async()=>{
 const f=fixture(); const real=f.env.EMAIL.send;
 f.env.EMAIL.send=async()=>{throw new Error('private provider failure');};
 assert.equal((await submit(f.env)).status,201);
 let row=f.db.prepare('SELECT * FROM contact_email_outbox').get();assert.equal(row.sent_at,null);assert.equal(row.attempts,1);assert.ok(row.retry_at>row.created_at);
 assert.equal(f.db.prepare('SELECT operation FROM integration_events').get().operation,'contact/email-delivery');
 f.env.EMAIL.send=real;f.db.exec("UPDATE contact_email_outbox SET retry_at='2000-01-01'");await worker.scheduled(null,f.env);
 row=f.db.prepare('SELECT * FROM contact_email_outbox').get();assert.ok(row.sent_at);assert.equal(row.attempts,2);assert.equal(f.sent.length,1);
});
test('missing service leaves a durable queued notification for cron',async()=>{
 const f=fixture();delete f.env.CONTACT_EMAIL;assert.equal((await submit(f.env)).status,201);
 assert.equal(f.sent.length,0);await worker.scheduled(null,f.env);assert.equal(f.sent.length,1);
});
test('queue insert failure rolls back the inquiry',async()=>{
 const f=fixture();f.db.exec('DROP TABLE contact_email_outbox');assert.equal((await submit(f.env)).status,500);
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM contact_inquiries').get().n,0);assert.equal(f.sent.length,0);
});
test('concurrent dispatch claims only one lease; abandoned leases recover',async()=>{
 const f=fixture();delete f.env.CONTACT_EMAIL;await submit(f.env);const id=f.db.prepare('SELECT inquiry_id FROM contact_email_outbox').get().inquiry_id;
 await Promise.all([deliver(f.env,id),deliver(f.env,id)]);assert.equal(f.sent.length,1);
 f.db.exec("UPDATE contact_email_outbox SET sent_at=NULL,retry_at='2000-01-01',lease_token='abandoned'");await worker.scheduled(null,f.env);assert.equal(f.sent.length,2);
});
test('untrusted header content is flattened and worker rejects unrelated requests',async()=>{
 const f=fixture();assert.equal((await worker.fetch(new Request('https://contact-email/'),f.env)).status,404);
 assert.ok(!notification({id:'test',received_at:'now',...body,name:'Header\r\nBcc: target@example.com',availability_dates:'[]',availability_time:''}).subject.includes('\n'));
});
