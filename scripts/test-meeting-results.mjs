import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const temp = await mkdtemp(join(tmpdir(), 'tg-results-test-'));
after(() => rm(temp, { recursive: true, force: true }));
await build({ entryPoints: ['functions/_lib/meeting-results.ts', 'functions/api/admin/meeting-results.ts', 'lib/meeting-result-content.ts', 'lib/meeting-result-poll.ts'], bundle: true, platform: 'node', format: 'esm', outbase: '.', outdir: temp });
const lib = await import(pathToFileURL(join(temp, 'functions/_lib/meeting-results.js')));
const route = await import(pathToFileURL(join(temp, 'functions/api/admin/meeting-results.js')));
const env = { PLUGNMEET_SERVER_URL: 'https://meeting.test', PLUGNMEET_API_KEY: 'key', PLUGNMEET_API_SECRET: 'fixture-secret', PLUGNMEET_ROOM_ID: 'our-room' };
const row = (options = {}) => ({ artifact_id: 'artifact-1', room_id: '641_our-room', type: 'MEETING_SUMMARY', created: '2026-12-03T18:00:00Z', metadata: { file_info: { file_path: '/private/path.txt', file_size: 30 } }, ...options });
const withFetch = async (mock, run) => { const previous = globalThis.fetch; globalThis.fetch = mock; try { await run(); } finally { globalThis.fetch = previous; } };

test('pagination and dates reject malformed inputs and handle protobuf int64 epoch strings', () => {
  assert.equal(lib.resultOffset(null), 0);
  for (const value of ['-1', '0.5', 'NaN', '1e4', '10000000']) assert.throws(() => lib.resultOffset(value), { status: 400 });
  assert.equal(lib.resultDate('1700000000'), '2023-11-14T22:13:20.000Z');
  assert.equal(lib.resultDate('0'), null);
  assert.equal(lib.resultDate('invalid'), null);
  for (const id of ['', '../private', 'a/b', 'x'.repeat(201)]) assert.throws(() => lib.resultId(id), { status: 400 });
});

test('history authorizes session filters, preserves typed totals and strips paths/provider metadata', async () => {
  let access;
  await withFetch(async (url, init) => {
    assert.ok(init.headers['HASH-SIGNATURE']);
    const payload = JSON.parse(init.body);
    assert.deepEqual(payload.room_ids, ['our-room']);
    if (url.endsWith('/room/fetchPastRooms')) return Response.json({ status: true, result: { total_rooms: '21', rooms_list: [{ room_sid: 'RM_session', room_id: '641_our-room', created: '1700000000' }] } });
    assert.equal(payload.room_sid, 'RM_session'); assert.equal(payload.type, 2);
    return Response.json({ status: true, result: { total_artifacts: '2', artifacts_list: [row()] } });
  }, async () => {
    const history = await lib.listMeetingSessions(env, 0);
    assert.equal(history.meta.nextOffset, 1); access = history.data[0].access;
    const files = await lib.listMeetingArtifacts(env, access, 'summary', 0);
    assert.equal(files.meta.total, 2); assert.equal(files.meta.nextOffset, 1);
    assert.equal(files.data[0].ready, true);
    assert.ok(!JSON.stringify(files).includes('/private/'));
  });
  await withFetch(() => { throw new Error('Must reject before network'); }, async () => {
    for (const value of ['RM_unrelated', access.replace('RM_session', 'RM_other'), access.slice(0, -1) + (access.endsWith('a') ? 'b' : 'a')]) await assert.rejects(lib.listMeetingArtifacts(env, value, 'summary', 0), { status: 400 });
  });
});

test('artifact preview refuses unrelated rooms and usage artifacts before creating a token', async () => {
  for (const artifact of [row({ room_id: 'other-room' }), row({ room_id: 'other_our-room' }), row({ type: 'MEETING_SUMMARY_USAGE' }), row({ artifact_id: 'different-id' })]) {
    await withFetch(async url => { assert.ok(url.endsWith('/artifact/info')); return Response.json({ artifact_info: artifact }); }, async () => {
      await assert.rejects(lib.readMeetingArtifact(env, 'artifact-1'), { status: 404 });
    });
  }
});

test('one-time URLs remain server-side; plaintext and actual streaming size limits survive misleading metadata', async () => {
  let oversized = false;
  await withFetch(async (url, init) => {
    if (url.endsWith('/artifact/info')) return Response.json({ artifact_info: row() });
    if (url.endsWith('/artifact/getDownloadToken')) return Response.json({ token: 'one.time.token' });
    assert.equal(url, 'https://meeting.test/download/artifact/one.time.token'); assert.equal(init.redirect, 'manual');
    return new Response(oversized ? 'x'.repeat(lib.maxResultBytes + 1) : '<script>not markup</script>', { headers: { 'Content-Type': 'text/plain' } });
  }, async () => {
    const result = await lib.readMeetingArtifact(env, 'artifact-1');
    assert.equal(result.content, '<script>not markup</script>');
    assert.ok(!JSON.stringify(result).includes('one.time.token'));
    oversized = true;
    await assert.rejects(lib.readMeetingArtifact(env, 'artifact-1'), { status: 413 });
  });
});

test('archive requires verified website session; bearer and meeting JWT cannot authorize it', async () => {
  const db = { prepare: () => ({ bind() { return this; }, first: async () => ({ hits: 1 }), run: async () => ({}) }) };
  await withFetch(() => { throw new Error('Unauthenticated requests must not reach Cloud'); }, async () => {
    for (const authorization of ['', 'Bearer integration-token', 'Bearer meeting.jwt.token']) {
      const response = await route.onRequestGet({ request: new Request('https://tg.test/api/admin/meeting-results', { headers: { authorization } }), env: { ...env, TG_DATA: db } });
      assert.equal(response.status, 401); assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    }
  });
});


test('Cloud regional redirects work while unrelated origins and paths are refused', async () => {
  const cloud = { ...env, PLUGNMEET_SERVER_URL: 'https://edge.plugnmeet.cloud' };
  let destination = 'https://region.plugnmeet.cloud/download/artifact/one.time.token';
  await withFetch(async url => {
    if (url.endsWith('/artifact/info')) return Response.json({ artifact_info: row() });
    if (url.endsWith('/artifact/getDownloadToken')) return Response.json({ token: 'one.time.token' });
    if (url.startsWith('https://edge.')) return new Response(null, { status: 302, headers: { location: destination } });
    assert.ok(url === 'https://region.plugnmeet.cloud/download/artifact/one.time.token' || url === 'https://storage.plugnmeet.cloud/artifacts/file?signature=fixture');
    return new Response('A real summary');
  }, async () => {
    assert.equal((await lib.readMeetingArtifact(cloud, 'artifact-1')).content, 'A real summary');
    destination = 'https://storage.plugnmeet.cloud/artifacts/file?signature=fixture';
    assert.equal((await lib.readMeetingArtifact(cloud, 'artifact-1')).content, 'A real summary');
    for (const value of ['https://storage.plugnmeet.cloud.attacker.test/file', 'https://attacker.test/private', 'http://region.plugnmeet.cloud/download/artifact/one.time.token', 'https://region.plugnmeet.cloud/other-path']) {
      destination = value;
      await assert.rejects(lib.readMeetingArtifact(cloud, 'artifact-1'), { status: 502 });
    }
  });
});


test('provider HTML becomes safe readable text and VTT previews show speaker labels', async () => {
  const { meetingDisplayText } = await import(pathToFileURL(join(temp, 'lib/meeting-result-content.js')));
  const formatted = meetingDisplayText('Meeting Summary for: private-id\n\n---\n<h3>Summary</h3><p>One &amp; two.</p><ul><li>Do this</li></ul><script>bad()</script><img src="https://tracker.test/pixel">', 'summary');
  assert.equal(formatted, 'Summary\n\nOne & two.\n\n• Do this');
  const transcript = meetingDisplayText('WEBVTT\n\nNOTE Transcription for meeting: private-id\n\n1\n00:00:00.000 --> 00:00:02.000\n<v Tyler>Hello.</v>', 'transcript');
  assert.ok(transcript.includes('Tyler: Hello.')); assert.ok(transcript.includes('00:00:02.000'));
  assert.ok(!transcript.includes('private-id'));
});

test('no-artifact responses are empty results; real Cloud failures remain errors', async () => {
  let failure = { status: false, status_code: 'NOT_FOUND', msg: 'fixture not found' }, httpStatus = 200;
  await withFetch(async url => url.endsWith('/room/fetchPastRooms')
    ? Response.json({ result: { total_rooms: 1, rooms_list: [{ room_sid: 'RM_empty', room_id: 'our-room' }] } })
    : Response.json(failure, { status: httpStatus }), async () => {
    const history = await lib.listMeetingSessions(env, 0), access = history.data[0].access;
    for (const status of [200, 404]) {
      httpStatus = status;
      const result = await lib.listMeetingArtifacts(env, access, 'summary', 0);
      assert.deepEqual(result.data, []); assert.equal(result.meta.total, 0); assert.equal(result.meta.nextOffset, null);
    }
    for (const [status, code] of [[401, 'UNAUTHENTICATED'], [500, 'NOT_FOUND'], [200, 'INTERNAL_SERVER_ERROR']]) {
      httpStatus = status; failure = { status: false, status_code: code, msg: 'private upstream detail' };
      await assert.rejects(lib.listMeetingArtifacts(env, access, 'summary', 0), { status: 502 });
    }
  });
});


const { watchMeetingResults } = await import(pathToFileURL(join(temp, 'lib/meeting-result-poll.js')));
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function pollingFixture() {
  let visible = true, listener, nextId = 0;
  const timers = new Map();
  return {
    visibility: { visible: () => visible, subscribe: fn => { listener = fn; return () => { listener = undefined; }; } },
    scheduler: { schedule: (fn, delay) => { const id = ++nextId; timers.set(id, { fn, delay }); return id; }, cancel: id => timers.delete(id) },
    timers,
    async tick() { const [id, timer] = timers.entries().next().value; timers.delete(id); timer.fn(); await flush(); },
    async show(value) { visible = value; listener?.(); await flush(); },
    subscribed: () => Boolean(listener),
  };
}

test('automatic checks transition from empty to ready, open new results and stop without overlapping requests', async () => {
  const fixture = pollingFixture(), results = [];
  let reads = 0;
  const stop = watchMeetingResults({ ...fixture, repeat: true,
    read: async () => ++reads === 1 ? [] : [{ id: 'new-summary', ready: true }],
    ready: rows => rows.some(row => row.ready), onResult: rows => results.push(rows), onError: () => assert.fail('unexpected polling error'),
  });
  await flush();
  assert.equal(reads, 1); assert.deepEqual(results, [[]]);
  assert.equal([...fixture.timers.values()][0].delay, 15000);
  await fixture.tick();
  assert.equal(results[1][0].id, 'new-summary'); assert.equal(reads, 2);
  assert.equal(fixture.timers.size, 0); assert.equal(fixture.subscribed(), false);
  stop(); await fixture.show(true); assert.equal(reads, 2);
});

test('hidden tabs pause checks and discarded requests cannot update a changed or unmounted meeting', async () => {
  const fixture = pollingFixture(), pending = [], results = [];
  const stop = watchMeetingResults({ ...fixture, repeat: true,
    read: signal => new Promise(resolve => pending.push({ signal, resolve })),
    ready: () => false, onResult: result => results.push(result), onError: () => assert.fail('aborted requests must stay silent'),
  });
  assert.equal(pending.length, 1);
  await fixture.show(true); assert.equal(pending.length, 1);
  await fixture.show(false); assert.equal(pending[0].signal.aborted, true);
  pending[0].resolve('stale'); await flush(); assert.deepEqual(results, []); assert.equal(fixture.timers.size, 0);
  await fixture.show(true); assert.equal(pending.length, 2);
  stop(); assert.equal(pending[1].signal.aborted, true);
  pending[1].resolve('also stale'); await flush(); assert.deepEqual(results, []); assert.equal(fixture.timers.size, 0);
});

test('transient failures back off; expired proofs and login failures stop rather than claiming processing', async () => {
  for (const finalStatus of [400, 401, 403]) {
    const fixture = pollingFixture(), errors = [];
    let status = 503;
    watchMeetingResults({ ...fixture, repeat: true,
      read: async () => { throw Object.assign(new Error('fixture failure'), { status }); },
      ready: () => false, onResult: () => assert.fail('failed fetch is not an empty result'), onError: (error, retrying) => errors.push(retrying),
    });
    await flush(); assert.equal([...fixture.timers.values()][0].delay, 30000);
    await fixture.tick(); assert.equal([...fixture.timers.values()][0].delay, 60000);
    status = 429; await fixture.tick(); assert.equal([...fixture.timers.values()][0].delay, 60000);
    status = finalStatus; await fixture.tick(); assert.equal(errors.at(-1), false); assert.equal(fixture.timers.size, 0);
  }
});

test('paused checks load once and stay stopped even when results are still empty', async () => {
  const fixture = pollingFixture(); let reads = 0;
  watchMeetingResults({ ...fixture, repeat: false, read: async () => { reads++; return []; }, ready: () => false, onResult: () => {}, onError: () => assert.fail('unexpected error') });
  await flush(); assert.equal(reads, 1); assert.equal(fixture.timers.size, 0); assert.equal(fixture.subscribed(), false);
});
