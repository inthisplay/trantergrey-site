// Run after check:cloudflare-release. Uses isolated API/media fixtures only.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const out = path.resolve('out');
const variant = (id, ratio = '16:9') => ({ assetId: id, label: id, aspectRatio: ratio, playbackId: 'fixture-playback', thumbnailUrl: '/assets/case-studies/bmw-lifestyle.jpg', duration: 60, downloadsEnabled: false, maxResolution: '1080p' });
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/mux/library') {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({
      assets: [{ id: 'single', title: 'Fixture film', client: 'Fixture client', status: 'ready', playbackPolicy: 'public',
        ...variant('single'), createdAt: '2026-12-01T12:00:00Z', localTags: [], libraryStatus: 'unreviewed',
        staticRenditions: [], vimeoMatch: null, vimeoSuggestion: null }],
      projects: [], collections: [], pageAssetIds: ['single'], total: 1, nextCursor: null,
      facets: { clients: ['All', 'Fixture client'], years: [2026], statusCounts: { all: 1, visible: 1, published: 0, unreviewed: 1, hidden: 0 }, thumbnailCounts: { needsThumbnail: 1, customThumbnail: 0 } },
    }));
    return;
  }
  if (url.pathname === '/api/admin/session') {
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ name: 'Fixture teammate' })); return;
  }
  if (url.pathname.startsWith('/api/watch/')) {
    const grouped = url.pathname.includes('group');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ video: { title: 'Fixture film', client: 'Fixture client', clientLogoUrl: url.pathname.includes('logo') ? '/assets/clients/taylor-bmw.png' : null, unbrandedPublicPage: true, variants: grouped ? [variant('landscape'), variant('portrait', '9:16')] : [variant('single')], collections: [] } }));
    return;
  }
  try {
    const file = path.join(out, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(out + path.sep)) throw Error('Invalid path');
    const bytes = await readFile(file);
    res.setHeader('content-type', ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2' })[path.extname(file)] || 'application/octet-stream');
    res.end(bytes);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
  await page.addInitScript(() => {
    window.mediaCalls = [];
    HTMLMediaElement.prototype.play = function () {
      window.mediaCalls.push('play');
      Object.defineProperty(this, 'paused', { configurable: true, value: false });
      this.dispatchEvent(new Event('play'));
      return window.pendingPlay ? new Promise(() => {}) : Promise.resolve();
    };
    HTMLMediaElement.prototype.pause = function () {
      Object.defineProperty(this, 'paused', { configurable: true, value: true });
      this.dispatchEvent(new Event('pause'));
    };
  });
  const open = async (shell = 'watch', slug = 'single', query = '') => {
    await page.goto(`${origin}/${shell}.html?slug=${slug}${query}`);
    await page.locator('.solo-video-stage video').first().waitFor();
    await page.waitForFunction(() => document.querySelector('.solo-video-stage')?.getBoundingClientRect().width > 0);
    await page.evaluate(() => document.fonts.ready);
  };
  // Exercise the actual library quick action, whose modal has its own legacy CSS.
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport);
    for (const shell of ['admin/mux', 'app/mux']) for (const theme of ['light', 'dark']) {
      await page.goto(`${origin}/${shell}.html`);
      await page.getByRole('button', { name: 'Open quick actions for Fixture film', exact: true }).waitFor();
      const workspace = page.locator('.mux-theme-workspace');
      if (await workspace.getAttribute('data-theme') !== theme) await page.getByRole('switch', { name: /Switch to/ }).click();
      await page.getByRole('button', { name: 'Open quick actions for Fixture film', exact: true }).click();
      await page.getByRole('group', { name: 'Actions for Fixture film', exact: true }).getByRole('button', { name: /^(Play|View)$/i }).click();
      const modal = page.getByRole('dialog', { name: 'Preview Fixture film', exact: true });
      const group = modal.getByRole('group', { name: 'Play Fixture film', exact: true });
      await group.waitFor();
      const buttons = group.getByRole('button');
      const left = await buttons.first().boundingBox(), right = await buttons.last().boundingBox();
      const bounds = await modal.locator('.solo-videojs-player').boundingBox();
      assert(left.x + left.width <= right.x + 1, `Separate modal controls (${shell}, ${theme}, ${viewport.width})`);
      assert(Math.abs(left.y - right.y) < 1 && Math.abs(left.height - right.height) < 1);
      assert(Math.abs((left.x + right.x + right.width) / 2 - bounds.x - bounds.width / 2) < 1);
      for (const button of await buttons.all()) {
        assert.equal(await button.evaluate(el => getComputedStyle(el).gridColumnStart), 'auto');
        assert.equal(await button.evaluate(el => getComputedStyle(el).borderBottomWidth), '0px');
      }
      if (viewport.width <= 620) {
        assert(Math.abs(left.width - bounds.width / 2) < 1);
        assert(Math.abs(left.height - bounds.height) < 1);
      }
      assert(Math.abs(bounds.width / bounds.height - 16 / 9) < .01);
      await buttons.first().click();
      await group.waitFor({ state: 'detached' });
      const playingBounds = await modal.locator('.solo-videojs-player').boundingBox();
      assert(Math.abs(playingBounds.width - bounds.width) < 1 && Math.abs(playingBounds.height - bounds.height) < 1);
      await modal.getByRole('button', { name: 'Close preview', exact: true }).click();
      await modal.waitFor({ state: 'detached' });
    }
  }
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport);
    for (const shell of ['watch', 'watch-u']) for (const slug of ['single', 'single-logo']) {
      await open(shell, slug);
      const group = page.getByRole('group', { name: 'Play Fixture film — Horiz', exact: true });
      await group.waitFor();
      const bounds = await page.locator('.solo-videojs-player').boundingBox();
      const control = await group.boundingBox();
      const buttons = group.getByRole('button');
      assert.equal(await buttons.count(), 2);
      assert.equal(await page.evaluate(() => window.mediaCalls.length), 0, 'Wait for viewer choice');
      for (const button of await buttons.all()) assert.equal(await button.evaluate(el => getComputedStyle(el).borderRadius), '0px');
      if (viewport.width <= 620) {
        assert(Math.abs(control.width - bounds.width) < 1);
        assert(Math.abs(control.height - bounds.height) < 1);
        assert(Math.abs((await buttons.first().boundingBox()).width - bounds.width / 2) < 1);
      } else {
        assert(control.width <= 272.1 && control.height <= 112.1);
        assert(Math.abs(control.x + control.width / 2 - bounds.x - bounds.width / 2) < 1);
      }
      assert(Math.abs(bounds.width / bounds.height - 16 / 9) < .01);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      // Read document coordinates atomically: a click may scroll the viewport
      // to the control, including during the site's smooth-scroll animation.
      const heading = page.locator('.solo-video-heading').last();
      const beforeTop = await heading.evaluate(el => el.getBoundingClientRect().top + scrollY);
      await buttons.first().click();
      await group.waitFor({ state: 'detached' });
      assert.equal(await page.evaluate(() => Boolean(document.fullscreenElement)), false);
      const afterTop = await heading.evaluate(el => el.getBoundingClientRect().top + scrollY);
      assert(Math.abs(beforeTop - afterTop) < 1, `Playback control must not shift page content (${shell}, ${slug}, ${viewport.width}: ${beforeTop} → ${afterTop})`);
      const afterBounds = await page.locator('.solo-videojs-player').boundingBox();
      assert(Math.abs(bounds.width - afterBounds.width) < 1 && Math.abs(bounds.height - afterBounds.height) < 1);
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open();
  await page.evaluate(() => {
    window.pendingPlay = true;
    const player = document.querySelector('.solo-videojs-player');
    const original = player.requestFullscreen.bind(player);
    player.requestFullscreen = () => { window.mediaCalls.push('fullscreen'); return original(); };
  });
  await page.getByRole('button', { name: 'Play Fixture film — Horiz in fullscreen', exact: true }).click();
  await page.waitForFunction(() => Boolean(document.fullscreenElement));
  assert.deepEqual(await page.evaluate(() => window.mediaCalls), ['play', 'fullscreen'], 'Fullscreen cannot await the playback promise');
  await page.evaluate(() => document.exitFullscreen());
  await open();
  await page.evaluate(() => {
    document.querySelector('.solo-videojs-player').requestFullscreen = () => Promise.reject(new Error('Unavailable'));
  });
  await page.getByRole('button', { name: /in fullscreen/ }).click();
  await page.getByRole('button', { name: 'Pause Fixture film — Horiz', exact: true }).waitFor();
  await open();
  await page.evaluate(() => {
    document.querySelector('.solo-videojs-player').requestFullscreen = undefined;
    document.querySelector('.solo-videojs-player').webkitRequestFullscreen = undefined;
    document.querySelector('video').webkitEnterFullscreen = () => window.mediaCalls.push('native-fullscreen');
  });
  await page.getByRole('button', { name: /in fullscreen/ }).click();
  assert.deepEqual(await page.evaluate(() => window.mediaCalls), ['play', 'native-fullscreen']);
  await open('watch', 'group');
  assert.equal(await page.getByRole('button', { name: /in fullscreen/ }).count(), 0);
  await page.getByRole('button', { name: 'Horiz', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: /in fullscreen/ }).count(), 0);
  await page.getByRole('button', { name: 'All', exact: true }).click();
  assert.equal(await page.locator('.ratio-group-tile').count(), 2);
  assert.deepEqual(errors, []);
  console.log('PASS: library quick-action modals in admin/PWA and both themes; desktop/phone/short-landscape branded and unbranded pages, client logos, separate square controls, full mobile hit areas, stable media/page geometry, inline play, fullscreen before play resolves, fullscreen rejection, native iOS method fallback, and unchanged ratio groups.');
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
