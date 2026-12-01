import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
const dir = await mkdtemp(join(tmpdir(), 'tg-card-meta-'));
const output = join(dir, 'render.cjs');
await build({ stdin: { contents: `import {createElement} from 'react'; import {renderToStaticMarkup} from 'react-dom/server'; import {DeckCardMeta} from './components/DeckCardMeta'; export const render = props => renderToStaticMarkup(createElement(DeckCardMeta,props));`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, platform: 'node', format: 'cjs', outfile: output });
const { render } = createRequire(import.meta.url)(output);
after(() => rm(dir, { recursive: true, force: true }));
test('compact date uses the later update with an accessible full date and hover label', () => {
  const html = render({ createdAt: '2026-11-01T15:00:00Z', updatedAt: '2026-11-25T15:00:00Z', dateTone: ' is-recent' });
  assert.match(html, /aria-label="Updated Nov 25, 2026"/);
  assert.match(html, /production-card-date-label[^>]*>Updated<\/span>Nov 25<\/time>/);
  assert.match(html, /production-card-updated is-recent/);
  assert.ok(!html.includes('Created Nov'));
});
test('new cards and calendar-date imports show Created without shifting the day', () => {
  const html = render({ createdAt: '2026-11-25', updatedAt: '2026-11-25' });
  assert.match(html, /aria-label="Created Nov 25, 2026"/);
  assert.match(html, />Created<\/span>Nov 25<\/time>/);
});
test('comment, video and casting indicators are independent and reflect existing fields', () => {
  const html = render({ commentsCount: 4, muxAddedAt: '2026-01-01', galleryAddedAt: '2026-11-25' });
  assert.match(html, /aria-label="4 comments"/);
  assert.match(html, /aria-label="Mux video added"/);
  assert.match(html, /aria-label="Casting options added"/);
  assert.equal((html.match(/<svg /g) || []).length, 3);
  assert.ok(!render({ commentsCount: 0 }).includes('comment'));
  assert.equal(render({}), '');
});
test('missing or invalid legacy timestamps do not crash cards or hide their indicators', () => {
  assert.equal(render({ createdAt: 'invalid', updatedAt: 'invalid' }), '');
  assert.match(render({ createdAt: 'invalid', updatedAt: '2026-11-25T15:00:00Z' }), /Updated Nov 25, 2026/);
  const html = render({ createdAt: 'invalid', galleryAddedAt: '2026-11-25' });
  assert.match(html, /Casting options added/);
  assert.ok(!html.includes('<time'));
});
