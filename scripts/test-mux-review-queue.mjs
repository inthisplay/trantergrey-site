import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = await mkdtemp(join(tmpdir(), 'tg-mux-review-'));
await build({ entryPoints: ['functions/_lib/mux-review-queue.ts', 'functions/_lib/notifications.ts', 'functions/api/internal/v1/mux-review-queue.ts'], bundle: true, platform: 'node', format: 'esm', outbase: '.', outdir: dir });
const queue = await import(pathToFileURL(join(dir, 'functions/_lib/mux-review-queue.js')));
const notifications = await import(pathToFileURL(join(dir, 'functions/_lib/notifications.js')));
const { onRequest } = await import(pathToFileURL(join(dir, 'functions/api/internal/v1/mux-review-queue.js')));
const schemas = await Promise.all(['0017_internal_api_foundation', '0054_integration_health', '0055_notifications', '0074_mux_review_queue'].map(name => readFile(`migrations/${name}.sql`, 'utf8')));
after(() => rm(dir, { recursive: true, force: true }));
const owner = { type: 'integration', id: 'dot', name: 'Dot', email: null, scopes: new Set(['mux-review:configure', 'mux-review:read', 'mux-review:write', 'notifications:send']) };
const other = { ...owner, id: 'another-identity' };
const uid = () => crypto.randomUUID();
const iso = value => new Date(value).toISOString();
function fixture(t) {
  const db = new DatabaseSync(':memory:'); schemas.forEach(schema => db.exec(schema));
  db.exec(`CREATE TABLE admin_team_directory(email TEXT,nickname TEXT); INSERT INTO admin_team_directory VALUES('fixture@trantergrey.com','Fixture');
    CREATE TABLE admin_sessions(id TEXT,user_name TEXT,user_email TEXT,expires_at TEXT);
    INSERT INTO admin_sessions VALUES('fixture','Fixture','fixture@trantergrey.com','9999');
    CREATE TABLE production_cards(id TEXT,title TEXT); INSERT INTO production_cards VALUES('unchanged','Untouched');`);
  t.after(() => db.close());
  let clock = Date.now(), tail = Promise.resolve(), failAudit = false, ambiguous = false, beforeBatch = null, fetches = 0;
  t.mock.method(Date, 'now', () => clock);
  // Mirror the SQL server clock without sleeping for leases or 24-hour due times.
  db.function('strftime', (format, _modifier) => format === '%s' ? String(Math.floor(clock / 1000)) : iso(clock).slice(17, 23));
  t.mock.method(globalThis, 'fetch', async () => { fetches++; throw new Error('Network disabled in review-queue fixtures'); });
  const binding = {
    prepare(sql) {
      let values = [];
      const run = () => { if (failAudit && sql.startsWith('INSERT') && sql.includes('mux_review_audit')) throw new Error('Fixture audit failure'); return db.prepare(sql); };
      return { bind(...args) { assert.ok(args.length <= 100); values = args; return this; },
        async first() { return run().get(...values) ?? null; }, async all() { return { results: run().all(...values) }; }, async run() { return run().run(...values); }, execute() { return run().all(...values); } };
    },
    async batch(statements) {
      const previous = tail; let release; tail = new Promise(resolve => { release = resolve; }); await previous;
      try {
        if (beforeBatch) { const callback = beforeBatch; beforeBatch = null; callback(); }
        db.exec('BEGIN'); let result;
        try { result = statements.map(statement => statement.execute()); db.exec('COMMIT'); }
        catch (error) { db.exec('ROLLBACK'); throw error; }
        if (ambiguous) { ambiguous = false; throw new Error('Fixture lost response after commit'); }
        return result;
      } finally { release(); }
    },
  };
  const env = { TG_DATA: binding, PRODUCTION_API_TOKEN: 'legacy-fixture', GOOGLE_CLIENT_ID: 'fixture', GOOGLE_CLIENT_SECRET: 'fixture' };
  const call = (operation, input, actor = owner) => queue.muxReviewCommand(env, actor, operation, input);
  const event = (assetId = 'assetA', ready = clock) => ({ assetId, eventId: uid(), readyAt: iso(ready), dueAt: iso(ready + 86400000) });
  async function activate() { const cutoff = clock + 1000; await call('configure', { activationCutoff: iso(cutoff), requestId: uid() }); clock = cutoff + 1; return cutoff; }
  async function due(assetId = 'assetA') { await activate(); const input = event(assetId); await call('enqueue', input); clock = Date.parse(input.dueAt); return input; }
  async function claim(assetId = 'assetA') { const input = { assetId, requestId: uid(), leaseSeconds: 30 }; return { input, ...await call('claim', input) }; }
  const frozenInput = (c, notification = { recipients: ['fixture@trantergrey.com'], title: 'Fixture review', body: 'Fixture only', href: '/app/mux' }) => ({ assetId: c.input.assetId, claimToken: c.claimToken, requestId: uid(), notification });
  return { db, env, call, event, activate, due, claim, frozenInput, get now() { return clock; }, set now(value) { clock = value; },
    failAudit(value) { failAudit = value; }, ambiguous() { ambiguous = true; }, beforeBatch(callback) { beforeBatch = callback; }, fetches: () => fetches };
}
const rejects = (promise, code) => assert.rejects(promise, error => error instanceof queue.MuxReviewError && error.code === code);

test('starts disabled; explicit cutoff rejects pre-cutoff/future events and never backfills', async t => {
  const f = fixture(t), before = f.event();
  assert.equal((await f.call('get', {})).activationCutoff, null);
  await rejects(f.call('enqueue', before), 'event_not_activated');
  await rejects(f.call('configure', { activationCutoff: iso(f.now - 1), requestId: uid() }), 'cutoff_conflict');
  const cutoff = await f.activate();
  await rejects(f.call('enqueue', { ...before, readyAt: iso(cutoff - 1), dueAt: iso(cutoff - 1 + 86400000) }), 'event_not_activated');
  await rejects(f.call('enqueue', f.event('future', f.now + 1)), 'event_not_activated');
  await rejects(f.call('configure', { activationCutoff: iso(f.now + 5000), requestId: uid() }), 'cutoff_conflict');
  assert.equal((await f.call('configure', { activationCutoff: iso(cutoff), requestId: uid() })).activationCutoff, iso(cutoff));
  assert.equal(f.db.prepare('SELECT count(*) n FROM mux_review_queue').get().n, 0);
  const valid = f.event(); assert.equal((await f.call('enqueue', valid)).created, true);
  await rejects(f.call('enqueue', { ...valid, assetId: 'bad', dueAt: iso(Date.parse(valid.dueAt) - 1) }), 'invalid_due_time');
  assert.equal(f.fetches(), 0);
});

test('late old events and pre-cutoff records cannot create catch-up notifications', async t => {
  const f=fixture(t),cutoff=await f.activate();
  f.now+=86400000;
  await rejects(f.call('enqueue',f.event('oldEvent',cutoff-1)),'event_not_activated');
  // Defense in depth: even a mistakenly imported historical row is not due work.
  f.db.prepare(`INSERT INTO mux_review_queue(asset_id,event_id,ready_at,due_at,next_attempt_at,notification_id,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?)`).run('oldRecord',uid(),cutoff-86400000-1,cutoff-1,cutoff-1,uid(),cutoff,cutoff);
  assert.equal((await f.call('list',{})).items.length,0);
  await rejects(f.call('claim',{assetId:'oldRecord',requestId:uid()}),'claim_unavailable');
  assert.equal(f.db.prepare('SELECT count(*) n FROM team_notifications').get().n,0);
});

test('duplicate/concurrent events retain exact original event, due time and notification UUID, including completed IDs', async t => {
  const f = fixture(t); await f.activate(); const event = f.event();
  const results = await Promise.all(Array.from({ length: 20 }, () => f.call('enqueue', { ...event, eventId: uid() })));
  assert.equal(results.filter(result => result.created).length, 1);
  assert.equal(new Set(results.map(result => result.item.notificationRequestId)).size, 1);
  assert.equal(f.db.prepare("SELECT count(*) n FROM mux_review_audit WHERE operation='enqueue'").get().n, 1);
  f.now = Date.parse(event.dueAt); const c = await f.claim();
  const input = { assetId: event.assetId, claimToken: c.claimToken, requestId: uid(), outcome: 'no_notification' };
  const completed = await f.call('complete', input); assert.equal(completed.completed, true);
  assert.deepEqual(await f.call('complete', input), completed, 'lost completion response replays its durable receipt');
  const duplicate = await f.call('enqueue', f.event(event.assetId));
  assert.equal(duplicate.created, false); assert.equal(duplicate.item.state, 'completed');
  assert.equal(duplicate.item.dueAt, event.dueAt); assert.equal(duplicate.item.notificationRequestId, results[0].item.notificationRequestId);
  assert.equal((await f.call('enqueue', f.event('asseta'))).created, true, 'case-sensitive exact IDs are distinct');
  assert.equal(f.db.prepare('SELECT title FROM production_cards').get().title, 'Untouched');
  assert.equal(f.db.prepare('SELECT count(*) n FROM team_notifications').get().n, 0);
  assert.equal(f.fetches(), 0);
});

test('claims enforce exact server due time and have only one concurrent winner', async t => {
  const f = fixture(t), event = await f.due(); f.now--;
  await rejects(f.call('claim', { assetId: event.assetId, requestId: uid() }), 'claim_unavailable');
  assert.equal((await f.call('list', {})).items.length, 0);
  f.now++;
  const requests = Array.from({ length: 15 }, () => ({ assetId: event.assetId, requestId: uid(), leaseSeconds: 30 }));
  const responses = await Promise.allSettled(requests.map(input => f.call('claim', input)));
  const winner = responses.findIndex(result => result.status === 'fulfilled');
  assert.equal(responses.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal((await f.call('claim', requests[winner])).claimToken, responses[winner].value.claimToken);
  assert.equal(f.db.prepare('SELECT attempts FROM mux_review_queue').get().attempts, 1);
  assert.equal((await f.call('list', {})).items.length, 0);
  assert.ok(!('claimToken' in (await f.call('get', { assetId: event.assetId })).item));
});

test('expired claims cannot write, old request IDs cannot acquire new leases, and a new run can recover', async t => {
  const f = fixture(t); await f.due(); const first = await f.claim(); f.now += 30000;
  await rejects(f.call('claim', first.input), 'claim_unavailable');
  const stale = { assetId: 'assetA', claimToken: first.claimToken, requestId: uid() };
  await rejects(f.call('freeze', { ...stale, notification: f.frozenInput(first).notification }), 'stale_claim');
  await rejects(f.call('retry', { ...stale, retryAt: iso(f.now + 100), reason: 'interrupted' }), 'stale_claim');
  await rejects(f.call('complete', { ...stale, outcome: 'no_notification' }), 'stale_claim');
  const second = await f.claim(); assert.notEqual(second.claimToken, first.claimToken);
  await rejects(f.call('complete', { ...stale, outcome: 'no_notification' }), 'stale_claim');
  const before = f.db.prepare('SELECT count(*) n FROM mux_review_requests').get().n;
  f.beforeBatch(() => { f.now += 30000; });
  await rejects(f.call('complete', { assetId: 'assetA', claimToken: second.claimToken, requestId: uid(), outcome: 'no_notification' }), 'stale_claim');
  assert.equal(f.db.prepare('SELECT count(*) n FROM mux_review_requests').get().n, before, 'lease is checked inside the write, after waiting');
});

test('freeze is immutable and sender-bound across leases; concurrent conflicting plans cannot both win', async t => {
  const f = fixture(t); await f.due(); const c = await f.claim(), input = f.frozenInput(c);
  const results = await Promise.allSettled([f.call('freeze', input), f.call('freeze', { ...input, requestId: uid(), notification: { ...input.notification, body: 'Changed' } })]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  const plan = (await f.call('get', { assetId: 'assetA' })).item.notificationArguments;
  assert.equal(plan.body, input.notification.body);
  assert.deepEqual((await f.call('freeze', input)).notificationArguments, plan);
  await rejects(f.call('freeze', { ...input, notification: { ...input.notification, title: 'Changed' } }), 'retry_conflict');
  await rejects(f.call('freeze', { ...input, requestId: uid(), notification: { ...input.notification, title: 'Changed' } }), 'plan_frozen');
  await rejects(f.call('complete', { assetId: 'assetA', claimToken: c.claimToken, requestId: uid(), outcome: 'notification_saved' }), 'notification_not_saved');
  await rejects(f.call('complete', { assetId: 'assetA', claimToken: c.claimToken, requestId: uid(), outcome: 'no_notification' }), 'plan_frozen');
  f.now += 30000;
  await rejects(f.call('claim', { assetId: 'assetA', requestId: uid() }, other), 'claim_unavailable');
  const recovered = await f.claim(); assert.deepEqual(recovered.item.notificationArguments, plan);
  assert.equal(recovered.item.notificationSender, 'integration:dot'); assert.equal(f.fetches(), 0);
});

test('ambiguous send retries reuse identical UUID/arguments and distinguish inbox, queued and accepted push', async t => {
  const f = fixture(t); await f.due(); const c = await f.claim();
  const frozen = await f.call('freeze', f.frozenInput(c)); const arguments_ = frozen.notificationArguments;
  f.db.prepare('INSERT INTO push_subscriptions VALUES(?,?,?,?,?,?,?,?)').run('fixture-sub', 'fixture@trantergrey.com', 'fixture', 'https://web.push.apple.com/fixture', 'fixture', 'fixture', 'now', 'now');
  f.ambiguous(); await assert.rejects(notifications.sendNotification(f.env, owner, arguments_), /lost response/);
  const retry = { assetId: 'assetA', claimToken: c.claimToken, requestId: uid(), retryAt: iso(f.now + 1000), reason: 'send_ambiguous' };
  const receipt = await f.call('retry', retry); assert.deepEqual(await f.call('retry', retry), receipt);
  assert.equal((await f.call('list', {})).items.length, 0); f.now += 1000;
  const resumed = await f.claim(); assert.deepEqual(resumed.item.notificationArguments, arguments_);
  await notifications.sendNotification(f.env, owner, resumed.item.notificationArguments);
  assert.equal(f.db.prepare('SELECT count(*) n FROM team_notifications').get().n, 1);
  assert.equal(f.db.prepare('SELECT count(*) n FROM notification_push_jobs').get().n, 1);
  let status = (await f.call('get', { assetId: 'assetA' })).notificationStatus;
  assert.equal(status.inboxSaved, true); assert.equal(status.notifications[0].pushQueued, 1); assert.equal(status.notifications[0].pushAccepted, 0);
  f.db.exec("UPDATE notification_push_jobs SET status='accepted'");
  status = (await f.call('get', { assetId: 'assetA' })).notificationStatus;
  assert.equal(status.notifications[0].pushAccepted, 1); assert.equal(status.deviceDelivery, 'unknown');
  const complete = await f.call('complete', { assetId: 'assetA', claimToken: resumed.claimToken, requestId: uid(), outcome: 'notification_saved' });
  assert.equal(complete.notificationReceipt.inboxSaved, true); assert.equal(complete.notificationReceipt.notifications[0].pushAccepted, 1);
  assert.equal((await f.call('enqueue', f.event())).item.state, 'completed');
  assert.equal(f.fetches(), 0, 'no real alert, push request, provider read or autonomous decision');
});

test('lost queue responses replay durable receipts; audit failures roll back all mutations', async t => {
  const f = fixture(t); await f.activate(); const event = f.event();
  f.failAudit(true); await assert.rejects(f.call('enqueue', event), /audit failure/);
  assert.equal(f.db.prepare('SELECT count(*) n FROM mux_review_queue').get().n, 0);
  f.failAudit(false); await f.call('enqueue', event); f.now = Date.parse(event.dueAt);
  const input = { assetId: 'assetA', requestId: uid(), leaseSeconds: 30 };
  f.ambiguous(); await assert.rejects(f.call('claim', input), /lost response/);
  const c = { input, ...await f.call('claim', input) };
  const frozen = f.frozenInput(c); f.ambiguous(); await assert.rejects(f.call('freeze', frozen), /lost response/);
  const result = await f.call('freeze', frozen); assert.ok(result.notificationArguments.requestId);
  f.failAudit(true); await assert.rejects(f.call('retry', { assetId: 'assetA', claimToken: c.claimToken, requestId: uid(), retryAt: iso(f.now + 1000), reason: 'interrupted' }), /audit failure/);
  assert.equal((await f.call('get', { assetId: 'assetA' })).item.state, 'claimed');
});

test('keyset pagination visits more than 100 due items without omissions during claims and binds cursors to identity', async t => {
  const f = fixture(t); await f.activate();
  for (let i = 0; i < 237; i++) await f.call('enqueue', f.event(`asset${String(i).padStart(3, '0')}`));
  f.now += 86400000;
  const seen = []; let cursor, first = true;
  do {
    const result = await f.call('list', { limit: 40, ...(cursor ? { cursor } : {}) });
    if (first) { assert.equal(result.total, 237); await f.claim(result.items[0].assetId); await rejects(f.call('list', { cursor: result.nextCursor }, other), 'invalid_cursor'); first = false; }
    seen.push(...result.items.map(item => item.assetId)); cursor = result.nextCursor;
  } while (cursor);
  assert.equal(seen.length, 237); assert.equal(new Set(seen).size, 237);
  await rejects(f.call('list', { limit: 101 }), 'invalid_input');
  await rejects(f.call('list', { cursor: 'garbage' }), 'invalid_cursor');
});

test('scope checks apply to shared commands and private HTTP; broad legacy/session access cannot configure the queue', async t => {
  const f = fixture(t), reader = { ...owner, scopes: new Set(['mux-review:read']) };
  assert.equal((await f.call('get', {}, reader)).activationCutoff, null);
  await rejects(f.call('enqueue', f.event(), reader), 'forbidden');
  const call = (options = {}) => onRequest({ env: f.env, request: new Request('https://fixture.test/api/internal/v1/mux-review-queue', options) });
  assert.equal((await call()).status, 401);
  assert.equal((await call({ headers: { authorization: 'Bearer legacy-fixture' } })).status, 403);
  assert.equal((await call({ headers: { Cookie: 'tg_admin=fixture' } })).status, 403);
  assert.equal((await call({ method: 'POST', body: JSON.stringify({ action: 'configure', activationCutoff: iso(f.now + 1000), requestId: uid() }) })).status, 401);
  assert.equal(f.db.prepare('SELECT count(*) n FROM mux_review_audit').get().n, 0);
});

test('private REST credentials have exact read/write/configure permissions and revocation', async t => {
  const f=fixture(t);
  const credential=async scopes=>{
    const id=uid(),token=`tg_${id}_${'x'.repeat(32)}`;
    const hash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))).toString('hex');
    f.db.prepare('INSERT INTO api_integration_credentials(id,name,secret_hash,scopes_json,created_at) VALUES(?,?,?,?,?)').run(id,'Fixture',hash,JSON.stringify(scopes),'now');
    return {id,headers:{authorization:`Bearer ${token}`}};
  };
  const reader=await credential(['mux-review:read']),writer=await credential(['mux-review:write']),config=await credential(['mux-review:configure']);
  const request=(headers,body)=>onRequest({env:f.env,request:new Request('https://fixture.test/api/internal/v1/mux-review-queue',{headers,...(body?{method:'POST',body:JSON.stringify(body)}:{})})});
  const read=await request(reader.headers);assert.equal(read.status,200);assert.equal(read.headers.get('cache-control'),'private, no-store');
  const activation={action:'configure',activationCutoff:iso(f.now+1000),requestId:uid()};
  assert.equal((await request(reader.headers,activation)).status,403);
  assert.equal((await request(writer.headers,activation)).status,403);
  assert.equal((await request(config.headers,activation)).status,200);
  assert.equal((await request(config.headers)).status,403);
  f.now+=1001;
  assert.equal((await request(writer.headers,{action:'enqueue',...f.event()})).status,200);
  assert.equal((await request(writer.headers,{action:'enqueue',...f.event(),actor:{scopes:['mux-review:configure']}})).status,400,'HTTP cannot inject an actor');
  f.db.prepare('UPDATE api_integration_credentials SET revoked_at=? WHERE id=?').run('now',reader.id);
  assert.equal((await request(reader.headers)).status,401);
});

test('concurrent freeze and no-notification completion never discard an established send plan', async t => {
  const f=fixture(t);await f.due();const c=await f.claim();
  await Promise.allSettled([
    f.call('freeze',f.frozenInput(c)),
    f.call('complete',{assetId:'assetA',claimToken:c.claimToken,requestId:uid(),outcome:'no_notification'}),
  ]);
  const row=(await f.call('get',{assetId:'assetA'})).item;
  assert.ok(row.state!=='completed'||row.notificationArguments===null);
  assert.equal(f.db.prepare('SELECT count(*) n FROM team_notifications').get().n,0);
});

test('actual D1 runtime honors the queue clock, atomic competing claims and stale-token checks',async t=>{
  const {Miniflare,convertV4MiniflareOptions}=await import('miniflare');
  const bundled=await build({stdin:{resolveDir:process.cwd(),contents:`import {muxReviewCommand,MuxReviewError} from './functions/_lib/mux-review-queue';
    const actor={type:'integration',id:'fixture',name:'Fixture',email:null,scopes:new Set(['mux-review:configure','mux-review:write','mux-review:read'])};
    export default {async fetch(request,env){const {operation,input}=await request.json();try{return Response.json(await muxReviewCommand(env,actor,operation,input));}catch(e){if(e instanceof MuxReviewError)return Response.json({code:e.code},{status:e.status});throw e;}}};`},bundle:true,write:false,platform:'browser',format:'esm'});
  const mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:'fixture',modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-11-11',d1Databases:['TG_DATA'],outboundService:'blocked'},{name:'blocked',modules:true,script:'export default {fetch(){throw new Error("Network disabled in queue fixture")}}'}]}));
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('TG_DATA');
  const migration=await readFile('migrations/0074_mux_review_queue.sql','utf8');
  for(const statement of migration.replace(/^--.*$/gm,'').split(';').filter(sql=>sql.trim()))await db.prepare(statement).run();
  const call=(operation,input)=>mf.dispatchFetch('https://fixture.test/',{method:'POST',body:JSON.stringify({operation,input})});
  assert.equal((await call('configure',{activationCutoff:iso(Date.now()+60000),requestId:uid()})).status,200);
  await db.prepare('UPDATE mux_review_policy SET activation_cutoff=0').run();
  const futureReady=Date.now()-86400000+60000;
  assert.equal((await call('enqueue',{assetId:'notYet',eventId:uid(),readyAt:iso(futureReady),dueAt:iso(futureReady+86400000)})).status,200);
  assert.equal((await call('claim',{assetId:'notYet',requestId:uid()})).status,409);
  const ready=Date.now()-86400000-10;
  assert.equal((await call('enqueue',{assetId:'due',eventId:uid(),readyAt:iso(ready),dueAt:iso(ready+86400000)})).status,200);
  const claims=await Promise.all([call('claim',{assetId:'due',requestId:uid()}),call('claim',{assetId:'due',requestId:uid()})]);
  assert.deepEqual(claims.map(response=>response.status).sort(),[200,409]);
  const first=await claims.find(response=>response.status===200).json();
  await db.prepare("UPDATE mux_review_queue SET lease_until=0 WHERE asset_id='due'").run();
  const second=await (await call('claim',{assetId:'due',requestId:uid()})).json();
  assert.notEqual(second.claimToken,first.claimToken);
  assert.equal((await call('complete',{assetId:'due',claimToken:first.claimToken,requestId:uid(),outcome:'no_notification'})).status,409);
  assert.equal((await call('complete',{assetId:'due',claimToken:second.claimToken,requestId:uid(),outcome:'no_notification'})).status,200);
});
