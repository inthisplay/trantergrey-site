import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const dir = await mkdtemp(join(tmpdir(), 'mux-deck-search-'));
await build({ entryPoints: ['lib/mux-deck-cards.ts'], bundle: true, platform: 'node', format: 'esm', outfile: join(dir, 'search.mjs') });
const { loadMuxDeckCards } = await import(pathToFileURL(join(dir, 'search.mjs')));
after(() => rm(dir, { recursive: true, force: true }));

test('VGA searches the whole Deck despite a different upload client, including unassigned cards and later pages', async t => {
  const requests = [];
  const signal = new AbortController().signal;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const params = new URL(url, 'https://test').searchParams;
    requests.push(params);
    assert.equal(params.get('query'), 'VGA');
    assert.equal(params.has('client'), false);
    assert.equal(options.signal, signal);
    return Response.json(params.has('cursor')
      ? { data: [{ id: 'legacy-vga', title: 'VGA Liberty Cup', client: '' }], meta: { nextCursor: null } }
      : { data: [{ id: 'vga', title: 'Onnvitational VGA', client: 'VGA' }], meta: { nextCursor: '100' } });
  });
  const cards = await loadMuxDeckCards('Kenneth Shuler', ' VGA ', signal);
  assert.deepEqual(cards.map(card => card.id), ['vga', 'legacy-vga']);
  assert.equal(requests[1].get('cursor'), '100');
});

test('empty search retains exact client suggestions; no client lists the whole Deck', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(new URL(url, 'https://test').searchParams);
    return Response.json({ data: [{ id: 'vga', title: 'Fixture', client: 'VGA' }, { id: 'similar', title: 'Other', client: 'VGA Other' }], meta: { nextCursor: null } });
  });
  assert.deepEqual((await loadMuxDeckCards(' VGA ', '  ', new AbortController().signal)).map(card => card.id), ['vga']);
  assert.equal(requests[0].get('client'), 'VGA');
  assert.equal(requests[0].has('query'), false);
  assert.equal((await loadMuxDeckCards('', '', new AbortController().signal)).length, 2);
  assert.equal(requests[1].has('client'), false);
});

test('search failures and cancellation do not become an empty successful result', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: { message: 'Sign in again.' } }, { status: 401 }));
  await assert.rejects(loadMuxDeckCards('', 'VGA', new AbortController().signal), /Sign in again/);
  t.mock.method(globalThis, 'fetch', async (_, { signal }) => { signal.throwIfAborted(); });
  const controller = new AbortController(); controller.abort();
  await assert.rejects(loadMuxDeckCards('', 'VGA', controller.signal), { name: 'AbortError' });
});
