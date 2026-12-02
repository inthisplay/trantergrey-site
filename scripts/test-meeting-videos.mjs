import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const temp = await mkdtemp(join(tmpdir(), 'tg-meeting-test-'));
after(() => rm(temp, { recursive: true, force: true }));
await build({ entryPoints: ['functions/_lib/meeting-videos.ts'], bundle: true, platform: 'node', format: 'esm', outdir: temp });
const { requireMeetingHost, meetingVideos } = await import(pathToFileURL(join(temp, 'meeting-videos.js')));
const env = { PLUGNMEET_SERVER_URL: 'https://meeting.test', PLUGNMEET_API_KEY: 'our-issuer', PLUGNMEET_ROOM_ID: 'our-room' };
const token = (claims = {}) => `header.${Buffer.from(JSON.stringify({ iss: 'our-issuer', is_admin: true, room_id: '641_our-room', sub: 'host', ...claims })).toString('base64url')}.signature`;
const request = (value, origin) => new Request('https://tg.test/api/meet/videos', { headers: { ...(value ? { Authorization: `Bearer ${value}` } : {}), ...(origin ? { Origin: origin } : {}) } });

test('meeting library rejects missing, malformed, guest, wrong tenant/room and cross-origin credentials', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('Rejected identities must never reach the verifier'); };
  try {
    for (const value of [undefined, 'broken', token({ is_admin: false }), token({ iss: 'another-tenant' }), token({ room_id: 'other-room' }), token({ room_id: 'unrelated_our-room' }), token({ room_id: '641_other_our-room' })]) {
      await assert.rejects(requireMeetingHost(request(value), env));
    }
    await assert.rejects(requireMeetingHost(request(token(), 'https://elsewhere.test'), env), { status: 403 });
  } finally { globalThis.fetch = original; }
});

test('decoded host claims never authorize without upstream signature/expiry/room validation', async () => {
  const original = globalThis.fetch;
  try {
    for (const response of [new Response('', { status: 401 }), Response.json({ status: false }), new Response('not JSON')]) {
      globalThis.fetch = async () => response;
      await assert.rejects(requireMeetingHost(request(token()), env));
    }
    globalThis.fetch = async () => { throw new Error('offline'); };
    await assert.rejects(requireMeetingHost(request(token()), env), { status: 503 });
    globalThis.fetch = async (url, options) => {
      assert.equal(url, 'https://meeting.test/api/getClientFiles');
      assert.equal(options.headers.Authorization, token());
      assert.equal(options.redirect, 'error');
      return Response.json({ status: true });
    };
    assert.equal(await requireMeetingHost(request(token()), env), 'our-issuer:host');
  } finally { globalThis.fetch = original; }
});

const asset = (id, options = {}) => ({ id, title: `Video ${id}`, status: 'ready', playbackPolicy: 'public', playbackId: `play${id}`, thumbnailUrl: null, duration: 30, createdAt: '2026-12-01', client: 'TG', localTags: ['review'], ...options });
test('public-ready filtering, title/client/tag search and stable pagination never reveal signed or deleted snapshots', () => {
  const assets = [asset('b'), asset('a'), asset('private', { playbackPolicy: 'signed' }), asset('preparing', { status: 'preparing' }), asset('missing', { playbackId: null }), asset('invalid', { playbackId: 'bad/id' })];
  const page = params => meetingVideos(assets, new Request(`https://tg.test/api/meet/videos?${params}`));
  const first = page('query=review&limit=1');
  assert.equal(first.meta.total, 2); assert.equal(first.data[0].id, 'a'); assert.equal(first.meta.nextCursor, 'a');
  assert.equal(first.data[0].url, 'https://stream.mux.com/playa.m3u8');
  const next = page('query=review&limit=1&cursor=a');
  assert.equal(next.data[0].id, 'b'); assert.equal(next.meta.nextCursor, null);
  assert.equal(page('query=video%20a').data.length, 1);
  assert.equal(page('query=tg').meta.total, 2);
  assert.equal(page('query=missing').meta.total, 0);
  assert.throws(() => page('cursor=removed'), { status: 409 });
  for (const limit of ['NaN', '0', '49', '1.5']) assert.throws(() => page(`limit=${limit}`), { status: 400 });
  assert.throws(() => page(`query=${'x'.repeat(161)}`), { status: 400 });
});
