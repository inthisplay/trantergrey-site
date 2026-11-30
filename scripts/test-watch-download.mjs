import assert from 'node:assert/strict';
import { test } from 'node:test';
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
      return Response.json({ data: {} }, { status: 201 });
    }
    assert.equal(url, 'https://api.mux.com/video/v1/assets/fixture');
    return Response.json({ data: asset });
  });
  const env = {
    MUX_TOKEN_ID: 'fixture',
    MUX_TOKEN_SECRET: 'fixture',
    TG_DATA: {
      prepare: () => ({
        all: async () => ({ results: [] }),
        bind: () => ({ first: async () => ({ hits: 1 }) }),
      }),
    },
  };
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
  assert.deepEqual(muxWrites, ['720p']);

  asset.resolution_tier = '2160p';
  asset.max_resolution_tier = '2160p';
  asset.static_renditions.files = [{ id: 'hd', name: '1080p.mp4', resolution: '1080p', status: 'ready' }];
  assert.equal((await (await check('highest')).json()).status, 'missing');
  assert.equal((await prepare('highest')).status, 200);
  assert.deepEqual(muxWrites, ['720p', '2160p']);
  asset.static_renditions.files.push({ id: 'uhd', name: '2160p.mp4', resolution: '2160p', status: 'ready' });
  assert.equal((await prepare('2160p')).status, 200);
  assert.match((await (await check('highest')).json()).downloadUrl, /\/2160p\.mp4\?download=/);
  assert.match((await (await check('2160p')).json()).downloadUrl, /\/2160p\.mp4\?download=/);
  assert.deepEqual(muxWrites, ['720p', '2160p']);

  asset.resolution_tier = '1440p';
  asset.static_renditions.files = [];
  assert.equal((await prepare('2160p')).status, 409);
  assert.equal((await prepare('highest')).status, 200);
  assert.deepEqual(muxWrites, ['720p', '2160p', '1440p']);
});
