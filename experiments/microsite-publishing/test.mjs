import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startProof, sampleFiles } from './harness.mjs';

test('MCP → local R2/D1 → isolated URL: lifecycle, retries, atomicity and access checks', async () => {
  const f = await startProof();
  const call = async (name, args) => { const r = await f.client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return JSON.parse(r.content[0].text); };
  const denied = async (name, args) => { const r = await f.client.callTool({ name, arguments: args }); assert.equal(r.isError, true); };
  try {
    const tools = (await f.client.listTools()).tools;
    for (const name of ['publish_page', 'get_page', 'list_pages', 'update_page', 'unpublish_page', 'restore_page']) assert.ok(tools.some(t => t.name === name));
    assert.equal(tools.length, 40, '27 existing + 13 local experimental tools');
    assert.equal((await fetch(`${f.wrapperOrigin}/mcp`, { method: 'POST', body: '{}' })).status, 401);
    const input = { title: 'Publishing proof', slug: 'proof', files: sampleFiles, requestId: randomUUID(), approved: true };
    await denied('publish_page', { ...input, approved: false });
    for (const path of ['../index.html', '/admin/index.html', 'a/../index.html', '%2e%2e/index.html', 'a\\b.html', 'a//b.html', '.env', 'server.ts']) await denied('publish_page', { ...input, files: [{ path, content: 'bad' }], requestId: randomUUID() });
    await denied('publish_page', { ...input, files: [{ path: 'index.html', content: 'x'.repeat(17000) }], requestId: randomUUID() });
    await denied('publish_page', { ...input, files: [...sampleFiles, sampleFiles[0]], requestId: randomUUID() });
    await denied('publish_page', { ...input, files: [...sampleFiles, { path: 'bad.png', content: 'bad!', encoding: 'base64' }], requestId: randomUUID() });
    const first = await call('publish_page', input);
    assert.deepEqual(await call('publish_page', input), first);
    await denied('publish_page', { ...input, title: 'Different input' });
    const wrapper = await fetch(first.url);
    assert.match(await wrapper.text(), /sandbox="allow-scripts"/);
    assert.match(wrapper.headers.get('content-security-policy'), /frame-src http:\/\/127.0.0.1:/);
    assert.match(wrapper.headers.get('x-robots-tag'), /noindex/);
    const source = await fetch(`${f.contentOrigin}/s/proof/index.html`);
    assert.match(source.headers.get('content-security-policy'), /connect-src 'none'/);
    assert.match(source.headers.get('content-security-policy'), /sandbox allow-scripts;/);
    assert.doesNotMatch(source.headers.get('content-security-policy'), /allow-same-origin/);
    assert.match(await source.text(), /app.js/);
    assert.equal((await fetch(`${f.contentOrigin}/s/proof/app.js`)).status, 200);
    assert.equal((await fetch(`${f.contentOrigin}/s/proof/about.html`)).status, 200);
    for (const path of ['/s/proof/%252e%252e/admin', '/s/proof/.env', `/s/proof/${first.version}/index.html`, '/admin', '/api/internal/v1/cards']) assert.equal((await fetch(f.contentOrigin + path)).status, 404);
    const stored = await call('get_page', { id: first.id });
    assert.equal(stored.files[0].content, sampleFiles[0].content);
    const next = { title: 'Revision two', files: [{ path: 'index.html', content: '<h1>Version two</h1>' }, { path: 'other.css', content: 'body{color:red}' }], id: first.id, expectedRevision: first.revision, approved: true, requestId: randomUUID() };
    // Failed object upload must never advance the live pointer.
    const put = f.env.POC_FILES.put.bind(f.env.POC_FILES);
    let writes = 0;
    f.env.POC_FILES.put = async (...args) => { if (++writes === 2) throw new Error('fixture storage failure'); return put(...args); };
    await denied('update_page', next);
    f.env.POC_FILES.put = put;
    assert.equal((await call('get_page', { id: first.id })).revision, first.revision);
    await f.env.POC_DB.prepare("CREATE TRIGGER poc_fail_audit BEFORE INSERT ON poc_audit BEGIN SELECT RAISE(ABORT,'fixture'); END").run();
    await denied('update_page', next);
    const rolledBack = await call('get_page', { id: first.id });
    assert.equal(rolledBack.revision, first.revision); assert.equal(rolledBack.versionsTotal, 1);
    await f.env.POC_DB.prepare('DROP TRIGGER poc_fail_audit').run();
    const second = await call('update_page', next);
    assert.equal(second.url, first.url); assert.notEqual(second.version, first.version);
    await denied('update_page', { ...next, requestId: randomUUID() });
    assert.match(await (await fetch(`${f.contentOrigin}/s/proof/index.html`)).text(), /Version two/);
    const race = await Promise.all([1, 2].map(i => f.client.callTool({ name: 'update_page', arguments: { ...next, title: `Race ${i}`, expectedRevision: second.revision, requestId: randomUUID() } })));
    assert.equal(race.filter(r => !r.isError).length, 1, 'one CAS winner');
    const live = await call('get_page', { id: first.id });
    const hidden = await call('unpublish_page', { id: first.id, expectedRevision: live.revision, requestId: randomUUID(), approved: true });
    assert.equal(hidden.status, 'unpublished');
    assert.equal((await call('check_page_slug', { slug: 'proof' })).available, false, 'unpublished pages still occupy their URLs');

    assert.equal((await fetch(first.url)).status, 404);
    for (const file of ['index.html', 'app.js', 'about.html']) assert.equal((await fetch(`${f.contentOrigin}/s/proof/${file}`)).status, 404);
    const restored = await call('restore_page', { id: first.id, version: first.version, expectedRevision: hidden.revision, requestId: randomUUID(), approved: true });
    assert.equal(restored.status, 'published');
    assert.equal(await (await fetch(`${f.contentOrigin}/s/proof/app.js`)).text(), sampleFiles[2].content);
    const listing = await call('list_pages', { limit: 1 }); assert.equal(listing.total, 1); assert.equal(listing.nextOffset, null);
    const audits = await f.env.POC_DB.prepare('SELECT COUNT(*) AS n FROM poc_audit').first(); assert.equal(audits.n, 5);
    const binary = await call('publish_page', { ...input, slug: 'binary', requestId: randomUUID(), files: [...sampleFiles, { path: 'pixel.png', content: 'iVBORw0KGgo=', encoding: 'base64' }] });
    const binarySource = await call('get_page', { id: binary.id }); assert.equal(binarySource.files.at(-1).content, 'iVBORw0KGgo=');
    const paginated = await call('list_pages', { limit: 1 }); assert.equal(paginated.total, 2); assert.equal(paginated.nextOffset, 1);
    assert.equal((await call('list_pages', { limit: 1, offset: 1 })).pages.length, 1);
    await f.env.POC_DB.prepare('UPDATE integration_rate_limits SET hits=300').run();
    await denied('list_pages', {});
    const events = await f.env.POC_DB.prepare('SELECT * FROM integration_events').all();
    assert.ok(events.results.some(e => e.category === 'rate_limited'));
    assert.ok(events.results.every(e => !JSON.stringify(e).includes('Version two')));
  } finally { await f.close(); }
});

test('published files and metadata survive a new local session', async () => {
  const path = await mkdtemp(join(tmpdir(), 'tg-poc-persistence-')); let f;
  try {
    f = await startProof({ persist: { path } });
    const r = await f.client.callTool({ name: 'publish_page', arguments: { title: 'Persistent', slug: 'persistent', files: sampleFiles, requestId: randomUUID(), approved: true } });
    assert.ok(!r.isError); const p = JSON.parse(r.content[0].text);
    await f.close(); f = undefined;
    f = await startProof({ persist: { path } });
    const source = await f.client.callTool({ name: 'get_page', arguments: { id: p.id } });
    assert.ok(!source.isError); assert.equal(JSON.parse(source.content[0].text).files[0].content, sampleFiles[0].content);
    assert.equal((await fetch(`${f.contentOrigin}/s/persistent/index.html`)).status, 200);
  } finally { if (f) await f.close(); await rm(path, { recursive: true, force: true }); }
});

test('existing identities do not silently receive page permissions', async () => {
  const f = await startProof({ scopes: [] });
  try {
    for (const [name, args] of [['list_pages', {}], ['check_page_slug', { slug: 'denied' }], ['get_design_options', {}], ['publish_page', { title: 'Denied', slug: 'denied', files: sampleFiles, approved: true, requestId: randomUUID() }]]) {
      const r = await f.client.callTool({ name, arguments: args }); assert.equal(r.isError, true); assert.match(r.content[0].text, /Permission denied/);
    }
  } finally { await f.close(); }
});
