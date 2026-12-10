import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['functions/api/watch/download.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const { onRequestGet, onRequestPost } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);
const endpoint = 'https://example.test/api/watch/download';

test('download preparation respects asset resolution and reuses existing Mux MP4s', async (t) => {
  const asset = {
    id: 'fixture',
    status: 'ready',
    resolution_tier: '720p',
    max_resolution_tier: '1080p',
    playback_ids: [{ id: 'playback', policy: 'public' }],
    static_renditions: { files: [] },
  };
  const muxWrites = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (init.method === 'POST') {
      assert.equal(url, 'https://api.mux.com/video/v1/assets/fixture/static-renditions');
      muxWrites.push(JSON.parse(init.body).resolution);
      return Response.json({ data: {id:'created'+muxWrites.length,resolution:JSON.parse(init.body).resolution} }, { status: 201 });
    }
    assert.equal(url, 'https://api.mux.com/video/v1/assets/fixture');
    return Response.json({ data: asset });
  });
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec(await readFile('migrations/0072_mux_download_retention.sql','utf8'));
  db.exec(await readFile('migrations/0054_integration_health.sql','utf8'));
  db.exec(`CREATE TABLE mux_asset_metadata(asset_id TEXT,client TEXT,title TEXT,tags TEXT,status TEXT,thumbnail_time REAL,downloads_enabled INTEGER,updated_at TEXT);
    CREATE TABLE mux_asset_deletions(asset_id TEXT);CREATE TABLE mux_library_snapshot_state(id TEXT,refreshed_at TEXT);
    CREATE TABLE mux_catalog_control(id TEXT,revision INTEGER);CREATE TABLE mux_library_browse_state(id TEXT,refreshed_at TEXT);`);
  const env = {MUX_TOKEN_ID:'fixture',MUX_TOKEN_SECRET:'fixture',TG_DATA:{prepare(sql){let args=[];return {bind(...values){args=values;return this},async first(){return db.prepare(sql).get(...args)||null},async all(){return {results:db.prepare(sql).all(...args)}},async run(){return db.prepare(sql).run(...args)}}},async batch(statements){return Promise.all(statements.map(s=>s.run()))}}};
  const prepare = (quality) => onRequestPost({
    env,
    request: new Request(endpoint, { method: 'POST', body: JSON.stringify({ assetId: asset.id, quality }) }),
  });
  const check = (quality) => onRequestGet({
    env,
    request: new Request(endpoint + '?assetId=fixture&quality=' + quality),
  });

  asset.static_renditions.files = [{ id: 'mp4', name: 'highest.mp4', resolution: 'highest', status: 'ready' }];
  assert.equal((await prepare('highest')).status, 200);
  assert.match((await (await check('highest')).json()).downloadUrl, /\/highest\.mp4\?download=/);
  const fixed = await prepare('720p');
  assert.equal(fixed.status, 409);
  assert.equal((await fixed.json()).nextAvailableQuality, 'highest');
  assert.deepEqual(muxWrites, []);

  asset.static_renditions = { status: 'ready', files: [{ name: 'high.mp4' }] };
  assert.equal((await prepare('highest')).status, 200);
  assert.match((await (await check('highest')).json()).downloadUrl, /\/high\.mp4\?download=/);
  assert.deepEqual(muxWrites, []);

  asset.static_renditions = { files: [] };
  assert.equal((await prepare('1080p')).status, 409);
  assert.equal((await prepare('highest')).status, 200);
  assert.deepEqual(muxWrites, ['highest']);

  db.exec("UPDATE mux_download_renditions SET status='deleted'; DELETE FROM integration_rate_limits");
  asset.resolution_tier = '2160p';
  asset.max_resolution_tier = '2160p';
  asset.static_renditions.files = [{ id: 'hd', name: '1080p.mp4', resolution: '1080p', status: 'ready' }];
  assert.equal((await (await check('highest')).json()).status, 'missing');
  assert.equal((await prepare('highest')).status, 200);
  assert.deepEqual(muxWrites, ['highest','highest']);
  asset.static_renditions.files.push({ id: 'uhd', name: '2160p.mp4', resolution: '2160p', status: 'ready' });
  assert.equal((await prepare('2160p')).status, 200);
  assert.match((await (await check('highest')).json()).downloadUrl, /\/2160p\.mp4\?download=/);
  assert.match((await (await check('2160p')).json()).downloadUrl, /\/2160p\.mp4\?download=/);
  assert.deepEqual(muxWrites, ['highest','highest']);

  db.exec("UPDATE mux_download_renditions SET status='deleted'; DELETE FROM integration_rate_limits");
  asset.resolution_tier = '1440p';
  asset.static_renditions.files = [];
  assert.equal((await prepare('2160p')).status, 409);
  assert.equal((await prepare('highest')).status, 200);
  assert.deepEqual(muxWrites, ['highest','highest','highest']);
});
