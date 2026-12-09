import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const dir = await mkdtemp(join(tmpdir(), 'mux-placements-'));
await build({ entryPoints: ['functions/_lib/mux-deck-placements.ts'], bundle: true, platform: 'node', format: 'esm', outfile: join(dir, 'placements.mjs') });
const { readMuxDeckPlacements } = await import(pathToFileURL(join(dir, 'placements.mjs')));
after(() => rm(dir, { recursive: true, force: true }));

test('placements follow exact current comments, groups and playback references; deduplicate cards and exclude deletions', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE production_cards(id TEXT,source_id TEXT,title TEXT);
    CREATE TABLE production_card_overrides(card_source_id TEXT,title TEXT,deleted_at TEXT);
    CREATE TABLE production_local_comments(card_source_id TEXT,body_html TEXT,body_json TEXT,deleted_at TEXT);
    CREATE TABLE production_comments(card_source_id TEXT,body_html TEXT);
    INSERT INTO production_cards VALUES('one','source-one','First'),('two','source-two','Second'),('deleted','source-deleted','Deleted');
    INSERT INTO production_card_overrides VALUES('source-one','Renamed',NULL),('source-deleted',NULL,'now');`);
  const rich = (assetId, itemKind = 'video', media = []) => JSON.stringify([{ type: 'mux-asset', assetId, itemKind, media, children: [{text:''}] }]);
  const insert = db.prepare('INSERT INTO production_local_comments VALUES(?,?,?,?)');
  insert.run('source-one','',rich('assetA'),null);
  insert.run('source-one','',rich('group','ratio-group',[{id:'assetA'},{id:'assetB'}]),null);
  insert.run('source-two','<iframe src="https://player.mux.com/playbackA"></iframe>',null,null);
  insert.run('source-two','<p>assetC is a title, not a placement</p>',null,null);
  insert.run('source-two','',rich('assetC'),'now');
  insert.run('source-deleted','',rich('assetC'),null);
  insert.run('source-two','',rich('assetA-extra'),null);
  insert.run('source-two','',rich('assetC','collection'),null);
  db.prepare('INSERT INTO production_comments VALUES(?,?)').run('source-two','<a href="/watch/assetB">Watch</a>');
  const env = { TG_DATA: { prepare(sql) { let args=[]; const stmt={bind(...values){args=values;return stmt;},async all(){return {results:db.prepare(sql).all(...args)};}};return stmt;} } };
  const assets = ['A','B','C'].map(letter=>({id:'asset'+letter,playbackId:'playback'+letter}));
  try {
    const results = await readMuxDeckPlacements(env,assets);
    assert.deepEqual(results.get('assetA'),[{cardId:'one',title:'Renamed'},{cardId:'two',title:'Second'}]);
    assert.deepEqual(results.get('assetB'),[{cardId:'one',title:'Renamed'},{cardId:'two',title:'Second'}]);
    assert.deepEqual(results.get('assetC'),[]);
    db.exec("UPDATE production_local_comments SET deleted_at='now' WHERE card_source_id='source-one'; DELETE FROM production_comments;");
    assert.deepEqual((await readMuxDeckPlacements(env,assets)).get('assetB'),[]);
    assert.equal((await readMuxDeckPlacements(env,[])).size,0);
  } finally { db.close(); }
});
