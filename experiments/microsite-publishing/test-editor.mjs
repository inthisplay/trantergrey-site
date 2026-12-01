import assert from 'node:assert/strict';
import { Script } from 'node:vm';
import { parseDocument, DomUtils } from 'htmlparser2';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { startProof, sampleFiles } from './harness.mjs';

test('private editable drafts: retries, source round trip, selected-element requests, stale changes, preview tickets and no publication', async () => {
  const f = await startProof();
  const call = async (name, args) => { const r = await f.client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return r; };
  try {
    const input = { title: 'Editable fixture', slug: 'editable-fixture', files: sampleFiles, requestId: crypto.randomUUID() };
    const first = await call('save_page_draft', input); const draft = first.structuredContent.draft;
    assert.equal(draft.status, 'draft'); assert.equal(draft.published, false);
    assert.equal((await call('save_page_draft', input)).structuredContent.draft.id, draft.id);
    assert.equal((await f.env.POC_DB.prepare('SELECT COUNT(*) AS n FROM poc_drafts').first()).n, 1);
    assert.equal((await f.env.POC_DB.prepare('SELECT COUNT(*) AS n FROM poc_pages').first()).n, 0);
    assert.equal((await fetch(f.wrapperOrigin + '/p/editable-fixture/')).status, 404);
    const preview = await fetch(first._meta.preview.url); assert.equal(preview.status, 200);
    assert.match(preview.headers.get('content-security-policy'), /sandbox allow-scripts/);
    assert.doesNotMatch(preview.headers.get('content-security-policy'), /allow-same-origin/);
    const html = await preview.text(); assert.match(html, /data-tg-element="e[0-9]+"/); assert.match(html, /tg-element-selected/);
    for(const script of DomUtils.findAll(n=>n.name==='script',parseDocument(html).children)) new Script(DomUtils.textContent(script));
    assert.match(html, /An idea, made live/); assert.doesNotMatch(html, /src="app.js"|href="style.css"/);
    const missing = new URL(first._meta.preview.url); missing.searchParams.delete('ticket'); assert.equal((await fetch(missing)).status, 404);
    const traverse = new URL(first._meta.preview.url); traverse.searchParams.set('path', '../other.html'); assert.equal((await fetch(traverse)).status, 422);
    const current = await call('get_page_draft', { draftId: draft.id }); assert.equal(current.structuredContent.draft.files[0].content, sampleFiles[0].content);
    const h1Id = html.match(/<h1 data-tg-element="(e[0-9]+)"/)[1];
    const change = { draftId: draft.id, expectedRevision: draft.revision, path: 'index.html', elementId: h1Id, change: 'Change the headline to Ready to launch.', requestId: crypto.randomUUID() };
    const request = await call('request_page_change', change);
    assert.equal(request.structuredContent.request.element.tag, 'h1'); assert.equal(request.structuredContent.request.publishApproved, false);
    assert.deepEqual((await call('request_page_change', change)).structuredContent, request.structuredContent);
    const forged = await f.client.callTool({ name: 'request_page_change', arguments: { ...change, elementId: 'e99999', requestId: crypto.randomUUID() } }); assert.equal(forged.isError, true);
    const changedFiles = sampleFiles.map(file => ({ ...file, content: file.path === 'index.html' ? file.content.replace('An idea, made live.', 'Ready to launch.') : file.content }));
    const changed = await call('save_page_draft', { ...input, files: changedFiles, draftId: draft.id, expectedRevision: draft.revision, requestId: crypto.randomUUID() });
    assert.notEqual(changed.structuredContent.draft.revision, draft.revision);
    assert.match(await (await fetch(changed._meta.preview.url)).text(), /Ready to launch/);
    assert.equal((await f.client.callTool({ name: 'request_page_change', arguments: { ...change, requestId: crypto.randomUUID() } })).isError, true);
    assert.equal((await f.client.callTool({ name: 'save_page_draft', arguments: { ...input, draftId: draft.id, expectedRevision: draft.revision, requestId: crypto.randomUUID() } })).isError, true);
    const allSources = await f.env.POC_DB.prepare('SELECT COUNT(*) AS n FROM poc_draft_versions').first(); assert.equal(allSources.n, 2);
    const auditFailure = "CREATE TRIGGER reject_draft_audit BEFORE INSERT ON poc_audit BEGIN SELECT RAISE(ABORT,'fixture'); END";
    await f.env.POC_DB.prepare(auditFailure).run();
    const deniedSave = await f.client.callTool({ name: 'save_page_draft', arguments: { ...input, slug: 'rollback', requestId: crypto.randomUUID() } }); assert.equal(deniedSave.isError, true);
    await f.env.POC_DB.prepare('DROP TRIGGER reject_draft_audit').run();
    assert.equal((await f.env.POC_DB.prepare('SELECT COUNT(*) AS n FROM poc_drafts').first()).n, 1);
    await f.env.POC_DB.prepare('UPDATE poc_draft_tickets SET expires_at=0').run(); assert.equal((await fetch(changed._meta.preview.url)).status, 404);
    const resource = await f.client.readResource({ uri: 'ui://trantergrey/microsite-workbench-v1.html' });
    for(const script of DomUtils.findAll(n=>n.name==='script',parseDocument(resource.contents[0].text).children)) new Script(DomUtils.textContent(script));
    assert.match(resource.contents[0].text, /event.source===frame.contentWindow/); assert.match(resource.contents[0].text, /Send change to ChatGPT/);
    assert.equal((await call('search_microsite_videos', {})).structuredContent.enabled, false);
    assert.equal((await f.env.POC_DB.prepare('SELECT COUNT(*) AS n FROM poc_pages').first()).n, 0);
  } finally { await f.close(); }
});

test('draft ownership and Mux picker rejects unauthorized, private, unready and mismatched assets', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'tg-editor-security-')); const f = await startProof();
  try {
    await build({ entryPoints: ['experiments/microsite-publishing/drafts.ts', 'experiments/microsite-publishing/mux-picker.ts'], bundle: true, platform: 'node', format: 'esm', outdir: temp, outExtension: { '.js': '.mjs' } });
    const { saveDraft, readDraft } = await import(pathToFileURL(join(temp, 'drafts.mjs')));
    const { findMuxVideos, chooseMuxVideo, createMuxLibraryProvider } = await import(pathToFileURL(join(temp, 'mux-picker.mjs')));
    const actor = { id: 'one', type: 'integration', name: 'one', email: null, scopes: new Set(['pages:read', 'pages:publish', 'videos:read']) };
    const draft = await saveDraft(f.env, actor, { title: 'Owned', slug: 'owned', files: sampleFiles, requestId: crypto.randomUUID() });
    await assert.rejects(() => readDraft(f.env, { ...actor, id: 'two' }, draft.id), /not accessible/);
    let queries = []; let mode = 'public';
    const provider = {
      async search(input) { queries.push(input); return { data: [{ id: 'asset1', title: 'Fixture', client: 'Test client', playbackId: 'public123', playbackPolicy: 'public', thumbnailUrl: 'https://bad.example/a' }, { id: 'private1', title: 'Private', playbackId: 'secret123', playbackPolicy: 'signed' }], meta: { nextCursor: 'next-page' } }; },
      async get(id) { return { id: mode === 'mismatch' ? 'different' : id, title: 'Fixture', status: mode === 'unready' ? 'preparing' : 'ready', playbackId: 'public123', playbackPolicy: mode === 'private' ? 'signed' : 'public', embedLinks: { iframeUrl: mode === 'malicious' ? 'https://bad.example/' : 'https://player.mux.com/public123' } }; }
    };
    const found = await findMuxVideos(provider, actor, { query: 'fixture', client: 'Test', limit: 5, cursor: 'after' });
    assert.equal(found.nextCursor, 'next-page'); assert.equal(queries[0].cursor, 'after'); assert.match(found.videos[0].thumbnailUrl, /^https:\/\/image.mux.com\/public123\//);
    assert.equal(found.videos[1].thumbnailUrl, null); assert.equal(found.videos[1].selectable, false);
    assert.equal((await chooseMuxVideo(provider, actor, 'asset1')).embedUrl, 'https://player.mux.com/public123');
    for (const value of ['private', 'unready', 'malicious', 'mismatch']) { mode = value; await assert.rejects(() => chooseMuxVideo(provider, actor, 'asset1')); }
    await assert.rejects(() => findMuxVideos(provider, { ...actor, scopes: new Set() }, { limit: 5 }), /Video access/);
    await assert.rejects(() => chooseMuxVideo(undefined, actor, 'asset1'), /unavailable/);
    let writes = 0;
    const deniedEnv = { TG_DATA: { prepare() { writes++; throw new Error('must not query'); } } };
    const deniedProvider = createMuxLibraryProvider(deniedEnv, { ...actor, scopes: new Set() }, 'https://tg.test');
    await assert.rejects(() => deniedProvider.search({ limit: 5 }), /Video access/); assert.equal(writes, 0);
  } finally { await f.close(); await rm(temp, { recursive: true, force: true }); }
});
