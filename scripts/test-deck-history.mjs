import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const dir = await mkdtemp(join(tmpdir(), 'tg-history-'));
const entries = { history: 'functions/api/admin/production-board/history.ts', columns: 'functions/api/admin/production-board/columns/[id].ts', comments: 'functions/api/admin/production-board/[id]/comments.ts', questions: 'functions/api/admin/production-board/[id]/questions.ts', commands: 'functions/_lib/production-commands.ts', card: 'functions/api/admin/production-board/[id].ts', cards: 'functions/api/admin/production-board/cards.ts', media: 'functions/_lib/deck-history.ts' };
const handlers = {};
for (const [name, path] of Object.entries(entries)) {
  await build({ entryPoints: [path], bundle: true, platform: 'browser', format: 'esm', outfile: join(dir, name + '.mjs') });
  handlers[name] = await import(pathToFileURL(join(dir, name + '.mjs')));
}
after(() => rm(dir, { recursive: true, force: true }));
const migrations = await Promise.all(['0008_production_board','0009_production_card_overrides','0010_production_card_work_fields','0011_production_card_sort_order','0012_production_column_controls','0013_production_comment_blocks','0015_production_comment_authors','0017_internal_api_foundation','0023_production_column_colors','0025_production_card_deletions','0050_production_card_signals','0051_comment_questions','0059_comment_retries','0052_card_creation_requests'].map(name => readFile('migrations/' + name + '.sql', 'utf8')));
const migration = await readFile('migrations/0024_deck_history.sql', 'utf8');
function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  migrations.forEach(sql => db.exec(sql));
  db.exec(`CREATE TABLE admin_sessions(id TEXT,user_name TEXT,user_email TEXT,expires_at TEXT);
    CREATE TABLE client_directory(name TEXT PRIMARY KEY, created_at TEXT);
    CREATE TABLE admin_team_directory(nickname TEXT);
    INSERT INTO admin_sessions VALUES ('test','Test Author','test@example.com','9999-01-01');
    INSERT INTO production_columns(source_id,name,imported_at) VALUES ('edit','Edit','2026-11-17'),('done','Done','2026-11-17');
    INSERT INTO production_cards(id,source_id,column_source_id,title,created_at,source_json,imported_at) VALUES ('card','source','edit','Test card','2026-11-01T09:00:00Z','{}','2026-11-17');
    INSERT INTO production_events(source_id,card_source_id,summary,source_json,imported_at) VALUES ('undated','source','Warren moved this card to Edit.','{}','2026-11-17');
    INSERT INTO production_comments(source_id,card_source_id,body_html,author_json,created_at,source_json,imported_at) VALUES ('old-comment','source','<p>Original comment</p>','{"name":"Original Author"}','2026-11-02T09:00:00Z','{}','2026-11-17');`);
  db.exec(migration);
  const env = { GOOGLE_CLIENT_ID:'fixture',GOOGLE_CLIENT_SECRET:'fixture', TG_DATA: { prepare(sql) {
    let values = [];
    const statement = { bind(...args) { values = args; return statement; }, async first() { return db.prepare(sql).get(...values) ?? null; }, async all() { return { results: db.prepare(sql).all(...values) }; }, async run() { return db.prepare(sql).run(...values); } };
    return statement;
  }, async batch(statements) { db.exec('BEGIN'); try { const result = []; for (const statement of statements) result.push(await statement.run()); db.exec('COMMIT'); return result; } catch (e) { db.exec('ROLLBACK'); throw e; } } } };
  const request = (query = '', authenticated = true) => new Request('https://local.test/api/admin/production-board/history' + query, { headers: authenticated ? {cookie:'tg_admin=test'} : {} });
  const history = async (query = '') => { const response = await handlers.history.onRequestGet({request:request(query),env}); return {status:response.status,...await response.json()}; };
  return { db, env, request, history };
}
function comment(db, id = 'comment-12345678901234567890') { db.prepare('INSERT INTO production_local_comments(id,card_source_id,body_html,author_name,author_email,created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id,'source','<p>Private note</p>','Test Author','test@example.com','2026-11-17T15:00:00.000Z'); return id; }

test('stale card saves preserve the newer edit; transaction-time races roll back', async () => {
 const {db,env}=fixture();try {
  const body={title:'Draft',notes:'',client:'',assignedTo:'',dueOn:'',columnSourceId:'edit',archived:false,expectedUpdatedAt:'2026-11-01T09:00:00Z'};
  const save=()=>handlers.card.onRequestPatch({env,params:{id:'card'},request:new Request('https://local.test/card',{method:'PATCH',headers:{cookie:'tg_admin=test'},body:JSON.stringify(body)})});
  const batch=env.TG_DATA.batch;
  env.TG_DATA.batch=async statements=>{env.TG_DATA.batch=batch;db.exec("INSERT INTO production_card_overrides(card_source_id,title,edited_at) VALUES('source','Other person','2026-12-01T00:00:00Z')");return batch(statements);};
  assert.equal((await save()).status,409);
  assert.equal(db.prepare('SELECT title FROM production_card_overrides').get().title,'Other person');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM production_card_edit_log').get().n,0);
  assert.equal((await save()).status,409);
 } finally {db.close();}
});
test('comments and signals retry atomically and deleted cards cannot be mutated', async () => {
 const {db,env}=fixture();try {
  const actor={name:'Test Author',email:'test@example.com'},input={requestId:crypto.randomUUID(),bodyHtml:'<p>Ready?</p>',bodyJson:'[]'};
  const first=await handlers.commands.addProductionComment(env,'card',input,actor);
  assert.deepEqual(await handlers.commands.addProductionComment(env,'card',input,actor),first);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM production_local_comments').get().n,1);
  await assert.rejects(()=>handlers.commands.addProductionComment(env,'card',{...input,bodyHtml:'Changed'},actor),/different comment/);
  db.exec("INSERT INTO production_card_overrides(card_source_id,deleted_at,edited_at) VALUES('source','now','now')");
  await assert.rejects(()=>handlers.commands.addProductionComment(env,'card',{...input,requestId:crypto.randomUUID()},actor),/not found/);
  await assert.rejects(()=>handlers.commands.moveProductionCard(env,'card',{columnSourceId:'done'},actor.name),/not found/);
 } finally {db.close();}
});

test('Mux rich video comments require retry IDs and identical retries create one comment', async () => {
 const {db,env}=fixture();try {
  const body=[{type:'mux-asset',assetId:'fixtureVideo',itemKind:'video',title:'Upload fixture',client:'Fixture client',href:'/watch/fixtureVideo',media:[{id:'fixtureVideo',title:'Upload fixture',playerUrl:'https://player.mux.com/fixturePlayback'}],children:[{text:''}]}];
  const post=payload=>handlers.comments.onRequestPost({env,params:{id:'card'},request:new Request('https://local.test/api/admin/production-board/card/comments',{method:'POST',headers:{cookie:'tg_admin=test','content-type':'application/json'},body:JSON.stringify(payload)})});
  assert.equal((await post({body})).status,428,'reproduces the missing requestId failure');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM production_local_comments').get().n,0);
  const requestId=crypto.randomUUID();
  const first=await post({requestId,body});assert.equal(first.status,201);
  const saved=(await first.json()).localComment;
  assert.match(saved.bodyHtml,/Upload fixture/);assert.match(saved.bodyHtml,/player.mux.com/);
  assert.deepEqual(JSON.parse(saved.bodyJson),body);
  const retry=await post({requestId,body});assert.equal(retry.status,201);
  assert.equal((await retry.json()).localComment.id,saved.id);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM production_local_comments').get().n,1);
  assert.equal((await post({requestId,body:[{...body[0],title:'Changed'}]})).status,409);
  // Keep both browser adapters aligned with the endpoint's required retry contract.
  const upload=await readFile('components/MuxUploadDeckPicker.tsx','utf8');
  const library=await readFile('components/MuxLibraryPanel.tsx','utf8');
  assert.match(upload,/requestId: retryCommentId\(\{ cardId: selectedId, body \}\)/);
  assert.match(library,/deckSelection && <MuxUploadDeckPicker/);
  assert.match(library,/videos=\{deckSelection.videos\} group=\{deckSelection.group\}/);
 } finally {db.close();}
});

test('backfill preserves the source, normalizes dates, and keeps unknown dates unknown', async () => {
  const {db,history}=fixture();try {
    const {events}=await history();assert.equal(events.length,3);
    assert.equal(events[0].occurredAt,'2026-11-02T09:00:00.000Z');assert.equal(events.at(-1).occurredAt,null);
    assert.equal(events.at(-1).actor,'Warren');assert.equal(events[0].actor,'Original Author');
    assert.equal(db.prepare('SELECT body_html FROM production_comments').get().body_html,'<p>Original comment</p>');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM production_cards').get().n,1);
  } finally {db.close();}
});
test('keyset pages are bounded, stable for timestamp ties, and use the index', async () => {
  const {db,history,env,request}=fixture();try {
    for(let i=0;i<60;i++) comment(db,'comment-'+i);
    let cursor=null, ids=[];
    do {const result=await history('?limit=7'+(cursor?'&cursor='+cursor:''));assert(result.events.length<=7);ids.push(...result.events.map(e=>e.id));cursor=result.nextCursor;}while(cursor);
    assert.equal(ids.length,63);assert.equal(new Set(ids).size,63);
    assert.equal((await history('?filter=moves')).events.length,0);
    assert.equal((await history('?limit=999')).status,400);assert.equal((await history('?cursor=garbage')).status,400);
    assert.equal((await handlers.history.onRequestGet({env,request:request('',false)})).status,401);
    const plan=db.prepare('EXPLAIN QUERY PLAN SELECT id FROM production_deck_history WHERE (occurred_at,id)<(?,?) ORDER BY occurred_at DESC,id DESC LIMIT 26').all('2026','x');
    assert(plan.some(p=>p.detail.includes('production_deck_history_time')));
  } finally {db.close();}
});
test('comment edits are append-only and deletion redacts every earlier body', async () => {
  const {db,env,history}=fixture();try {
    const id=comment(db);
    const call=async(method,body)=>handlers.comments[method]({env,params:{id:'card'},request:new Request('https://local.test/comments',{method:'POST',headers:{cookie:'tg_admin=test'},body:JSON.stringify({requestId:crypto.randomUUID(),...body})})});
    assert.equal((await call('onRequestPatch',{commentId:id,body:[{type:'paragraph',children:[{text:'Revised private note'}]}]})).status,200);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM production_deck_history WHERE source_kind='local-comment'").get().n,2);
    assert.equal((await call('onRequestDelete',{commentId:id})).status,200);
    const events=(await history()).events.filter(e=>e.id.startsWith('local-comment')||e.id.startsWith('comment-'));
    assert.equal(events.length,3);assert(events.every(e=>!e.text&&!e.media.length));assert(events.some(e=>e.action==='comment_deleted'));
  } finally {db.close();}
});
test('desktop and shared move commands record actors and column actions', async () => {
  const {db,env,history}=fixture();try {
    const patch=body=>handlers.columns.onRequestPatch({env,params:{id:'edit'},request:new Request('https://local.test/columns/edit',{method:'PATCH',headers:{cookie:'tg_admin=test'},body:JSON.stringify({requestId:crypto.randomUUID(),...body})})});
    await patch({action:'color',color:'#edd9db'});await patch({action:'rename',name:'Editing'});await patch({action:'sort',direction:'newest'});
    await handlers.commands.moveProductionCard(env,'card',{columnSourceId:'done'},'Mobile user');
    const all=(await history()).events;
    assert(all.some(e=>e.action==='column_color_changed'&&e.actor==='Test Author'));
    assert(all.some(e=>e.action==='column_sorted'));assert(all.some(e=>e.action==='column_renamed'));
    const moves=(await history('?filter=moves')).events;assert.equal(moves.length,1);assert.equal(moves[0].actor,'Mobile user');assert.deepEqual(moves[0].changes[0],{label:'Status',before:'Editing',after:'Done'});
    await patch({action:'color',color:'#edd9db'});assert.equal((await history('?filter=management')).events.length,3);
  } finally {db.close();}
});
test('media extraction blocks unsafe URLs and retains authorized media as structured data', () => {
  const {historyMedia,historyText}=handlers.media;
  const media=historyMedia('<script>bad()</script><img src="javascript:alert(1)"><iframe src="https://evil.test/embed"></iframe><img src="/api/admin/production-board/attachments/bc-123" alt="Frame"><iframe src="https://player.mux.com/abc123"></iframe><a href="/watch/AbCd">Public link</a>');
  assert.equal(media.length,3);assert.equal(media[0].kind,'image');assert.equal(media[1].kind,'embed');assert.equal(media[2].kind,'file');
  assert.equal(historyText('<script>bad()</script><p>A &amp; B</p>'),'A & B');
});

test('card creation, rich notes, and archive changes use the signed-in actor without no-op entries', async () => {
  const {db,env,history}=fixture();try {
    const body={title:'Test card',notes:'Review this frame.',notesHtml:'<p>Review this frame.</p><img src="/api/admin/production-board/attachments/local-attachment-test">',client:'',assignedTo:'',dueOn:'',columnSourceId:'edit',archived:false};
    const patch=()=>handlers.card.onRequestPatch({env,params:{id:'card'},request:new Request('https://local.test/card',{method:'PATCH',headers:{cookie:'tg_admin=test'},body:JSON.stringify({...body,expectedUpdatedAt:db.prepare("SELECT COALESCE(o.edited_at,p.updated_at,p.created_at,'') version FROM production_cards p LEFT JOIN production_card_overrides o ON o.card_source_id=p.source_id WHERE p.id='card'").get().version})})});
    assert.equal((await patch()).status,200);
    const note=(await history()).events.find(e=>e.action==='notes_updated');assert.equal(note.actor,'Test Author');assert.equal(note.media[0].kind,'image');
    const count=db.prepare('SELECT COUNT(*) n FROM production_deck_history').get().n;await patch();assert.equal(db.prepare('SELECT COUNT(*) n FROM production_deck_history').get().n,count);
    body.archived=true;await patch();assert((await history()).events.some(e=>e.action==='card_archived'));
    const created=await handlers.cards.onRequestPost({env,request:new Request('https://local.test/cards',{method:'POST',headers:{cookie:'tg_admin=test'},body:JSON.stringify({title:'New card',columnSourceId:'edit',requestId:crypto.randomUUID()})})});assert.equal(created.status,201);
    assert((await history()).events.some(e=>e.action==='card_created'&&e.actor==='Test Author'));
  } finally {db.close();}
});

test('video associations and local uploads enter history through their source writes', async () => {
  const {db,history}=fixture();try {
    db.exec(`INSERT INTO production_card_activity(id,card_id,event_type,occurred_at,actor_type,actor_id,details_json) VALUES ('api-test','card','video_linked','2026-11-17T18:00:00Z','user','Mobile user','{"playerUrl":"https://player.mux.com/abc123","title":"Client cut"}');
      INSERT INTO production_attachments(source_id,card_source_id,filename,content_type,status,source_json,imported_at) VALUES ('local-attachment-test','source','frame.jpg','image/jpeg','stored','{"uploadedBy":"Test Author","uploadedAt":"2026-11-17T18:01:00Z"}','2026-11-17');`);
    const events=(await history()).events;assert(events.some(e=>e.action==='video_linked'&&e.media[0].kind==='embed'));assert(events.some(e=>e.action==='attachment_added'&&e.actor==='Test Author'&&e.media[0].kind==='image'));
  } finally {db.close();}
});

test('legacy comments are visible but cannot be edited, deleted or marked addressed', async () => {
  const { db, env } = fixture();
  try {
    const id = comment(db);
    db.prepare('UPDATE production_local_comments SET author_email=NULL,is_question=1 WHERE id=?').run(id);
    const invoke = (handler, method, body) => handler({ env, params:{ id:'card' }, request:new Request('https://local.test/card',{
      method,headers:{cookie:'tg_admin=test'},body:JSON.stringify({commentId:id,...body}),
    }) });
    const visible = await handlers.card.onRequestGet({ env, params:{id:'card'},request:new Request('https://local.test/card',{headers:{cookie:'tg_admin=test'}}) });
    assert.equal((await visible.json()).localComments.find(item=>item.id===id).bodyHtml,'<p>Private note</p>');
    assert.equal((await invoke(handlers.comments.onRequestPatch,'PATCH',{body:{blocks:[]}})).status,403);
    assert.equal((await invoke(handlers.comments.onRequestDelete,'DELETE',{})).status,403);
    assert.equal((await invoke(handlers.questions.onRequestPatch,'PATCH',{addressed:true})).status,403);
    assert.equal(db.prepare('SELECT question_resolved_at FROM production_local_comments WHERE id=?').get(id).question_resolved_at,null);

    db.prepare('UPDATE production_local_comments SET author_email=? WHERE id=?').run(' someone-else@example.com ',id);
    assert.equal((await invoke(handlers.comments.onRequestDelete,'DELETE',{})).status,403);
    assert.equal((await invoke(handlers.questions.onRequestPatch,'PATCH',{addressed:true})).status,200);

    db.prepare('UPDATE production_local_comments SET author_email=? WHERE id=?').run('TEST@example.com',id);
    const edited = await invoke(handlers.comments.onRequestPatch,'PATCH',{body:{blocks:[{type:'paragraph',data:{text:'Updated'}}]}});
    assert.equal(edited.status,200);
    assert.equal((await invoke(handlers.comments.onRequestDelete,'DELETE',{})).status,200);
  } finally { db.close(); }
});
