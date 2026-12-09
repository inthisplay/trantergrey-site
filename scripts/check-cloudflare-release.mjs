import { existsSync, readFileSync, readdirSync } from 'node:fs';

const requiredFiles = [
  'functions/admin/pitch-preview.ts',
  'out/pitch-templates/microsite/index.html',
  'out/pitch-templates/microsite/thumbnail.svg',
  'out/pitch-templates/slides/index.html',
  'out/pitch-templates/slides/slides.js',
  'out/pitch-templates/slides/slides.css',
  'out/pitch-templates/slides/thumbnail.svg',
  'out/pitch-templates/timeline/index.html',
  'out/pitch-templates/timeline/thumbnail.svg',
  'out/pitch-templates/wiki/index.html',
  'out/pitch-templates/wiki/thumbnail.svg',
  'out/login.html',
  'out/downloads.html',
  'functions/api/downloads.ts',
  'functions/d/[key].ts',
  'functions/api/admin/client-downloads.ts',
  'migrations/0068_client_download_pages.sql',
  'migrations/0069_client_download_short_links.sql',
  'out/_headers',
  'functions/api/auth/google.ts',
  'functions/api/auth/google/callback.ts',
  'functions/api/auth/config.ts',
  'functions/_middleware.ts',
  'functions/api/admin/session.ts',
  'out/admin/mux.html',
  'out/admin/production.html',
  'out/app.html',
  'out/app/mux.html',
  'out/app/deck.html',
  'out/app/clients.html',
  'out/app/rolodex.html',
  'out/admin/rolodex.html',
  'functions/api/admin/rolodex.ts',
  'migrations/0037_rolodex.sql',
  'functions/api/internal/v1/client-hq.ts',
  'out/app/watch.html',
  'out/app/videos.html',
  'out/app/kanban.html',
  'out/manifest.webmanifest',
  'out/sw.js',
  'out/mux-asset.html',
  'out/showcase.html',
  'out/watch.html',
  'functions/api/mux/library.ts',
  'functions/api/mux/playback-map.ts',
  'functions/api/admin/mux-uploads.ts',
  'functions/api/admin/mux-assets/client.ts',
  'functions/api/admin/mux-assets/delete.ts',
  'functions/api/admin/mux-assets/metadata.ts',
  'functions/api/admin/mux-assets/playback.ts',
  'functions/api/admin/mux-assets/static-rendition.ts',
  'functions/api/admin/mux-assets/thumbnail.ts',
  'functions/api/admin/video-projects.ts',
  'functions/api/admin/video-collections.ts',
  'functions/api/watch/[slug].ts',
  'functions/api/watch/collection/[slug].ts',
  'functions/api/watch/download.ts',
  'functions/api/showcase.ts',
  'functions/watch/[slug].ts',
  'functions/watch/collection/[slug].ts',
  'functions/app/watch/[slug].ts',
  'functions/app/watch/collection/[slug].ts',
  'functions/admin/mux/[id].ts',
  'migrations/0005_mux_library.sql',
  'migrations/0006_seed_mux_workspace.sql',
  'migrations/0008_production_board.sql',
  'migrations/0017_internal_api_foundation.sql',
  'functions/api/internal/v1/videos.ts',
  'functions/api/internal/v1/cards.ts',
  'functions/api/internal/v1/cards/[id]/videos.ts',
];

for (const file of requiredFiles) {
  if (!existsSync(file)) throw new Error(`Required release file is missing: ${file}`);
}

const loginPage = readFileSync('out/login.html', 'utf8');
if (!loginPage.includes('/api/auth/google')) throw new Error('The static login page does not link to Google sign-in.');

for (const page of ['out/watch.html', 'out/showcase.html', 'out/work.html']) {
  if (!readFileSync(page, 'utf8').includes('<meta name="robots" content="noindex, nofollow, noarchive, nosnippet, noimageindex"')) throw new Error(`${page} must prevent search indexing.`);
}
const staticHeaders = readFileSync('out/_headers', 'utf8');
for (const path of ['/watch*', '/showcase*', '/work*', '/app*', '/admin*', '/api/*']) {
  if (!staticHeaders.includes(`${path}\n  X-Robots-Tag: noindex, nofollow, noarchive`)) throw new Error(`${path} must send an X-Robots-Tag header.`);
}

const packageConfig = JSON.parse(readFileSync('package.json', 'utf8'));
const localDev = readFileSync('scripts/dev.mjs', 'utf8');
if (packageConfig.scripts?.dev !== 'node scripts/dev.mjs' || !localDev.includes("pathname.startsWith('/api/')") || !localDev.includes("'--port', '3102'")) {
  throw new Error('Local development must run Pages Functions in front of the Next.js hot-reload server.');
}

const callback = readFileSync('functions/api/auth/google/callback.ts', 'utf8');
if (!callback.includes("profile.hd !== 'trantergrey.com'") || !callback.includes('profile.email_verified !== true')) throw new Error('The Google callback must verify both the Workspace domain and the email.');

const gallery = readFileSync('components/VideoGallery.tsx', 'utf8');
for (const parameter of ['search', 'format', 'industry', 'client']) {
  if (!gallery.includes(`params.get('${parameter}')`) || !gallery.includes(`updateFilterUrl('${parameter}'`)) {
    throw new Error(`The public work gallery must read and write the ${parameter} URL parameter.`);
  }
}
if (!gallery.includes('window.history.replaceState')) throw new Error('The public work gallery must preserve shareable filters in the URL.');
const videoModal = readFileSync('components/VideoModal.tsx', 'utf8');
if (!gallery.includes('<VideoModal') || !videoModal.includes('<MuxVideoPlayer') || gallery.includes('vimeoPlayerUrl')) {
  throw new Error('The public work gallery must use the shared Mux player without a Vimeo playback fallback.');
}

const muxPlaybackEndpoint = readFileSync('functions/api/mux/playback-map.ts', 'utf8');
if (!muxPlaybackEndpoint.includes('getAutoApprovedMuxPlaybackMap') || !muxPlaybackEndpoint.includes("'Cache-Control': 'public")) {
  throw new Error('The Cloudflare Mux playback map endpoint must expose cached, explicitly matched public playback IDs.');
}
const muxPlayback = readFileSync('lib/mux-playback.ts', 'utf8');
if (!muxPlayback.includes("'654278945': '8A029oWR01MXttjFbExkobOa2cvLmpKCPOAtZM7bAW4X00'")) {
  throw new Error('The approved Taylor BMW Center Of Excellence Mux asset mapping is missing.');
}

const muxPublic = readFileSync('functions/_lib/mux-public.ts', 'utf8');
const showcaseHook = readFileSync('components/useMuxShowcaseVideos.ts', 'utf8');
if (!muxPublic.includes('muxSourceThumbnailUrl(asset.playbackId!') || !showcaseHook.includes('quality=source')) {
  throw new Error('The homepage showcase must request source-resolution Mux thumbnails.');
}
const showcase = readFileSync('components/ShowcaseShell.tsx', 'utf8');
if (!showcase.includes('<MuxVideoPlayer') || showcase.includes('<iframe')) {
  throw new Error('The public showcase must use the shared Mux player instead of an iframe.');
}

const header = readFileSync('components/SiteHeader.tsx', 'utf8');
if (!header.includes("fetch('/api/admin/session'") || !header.includes('showAdmin && !open && <AdminMenu />') || !/href="\/admin">[^\n]*Admin Dashboard<\/a>/.test(header)) {
  throw new Error('The site navigation must show the Admin link only for an authenticated session.');
}
if (!header.includes('header-admin-menu') || !/href="\/admin\/mux">[^\n]*Mux Library<\/a>/.test(header)) {
  throw new Error('The logo-side Admin menu must include the Mux library link.');
}

const adminHub = readFileSync('components/AdminHub.tsx', 'utf8');
const adminCss = readFileSync('app/admin.css', 'utf8');
if (!adminHub.includes('admin-hub-link-title') || !adminHub.includes("title: 'Mux library'")) {
  throw new Error('The Admin control room must render the Mux library title with the standard hub title style.');
}
if (!adminCss.includes('.admin-hub-link-title .axis-tracked-text') || !adminCss.includes('.admin-hub-link-title .axis-tracked-glyph')) {
  throw new Error('Axis glyph wrappers inside Admin hub titles must inherit the title typography.');
}

const workerFiles = requiredFiles.filter((file) => file.startsWith('functions/') && existsSync(file));
for (const file of workerFiles) {
  const source = readFileSync(file, 'utf8');
  if (/from ['"]node:|process\.env|server-only/.test(source)) throw new Error(`Cloudflare Function contains a Node-only dependency: ${file}`);
}

for (const file of [
  'functions/api/mux/library.ts',
  'functions/api/admin/mux-uploads.ts',
  'functions/api/admin/mux-assets/client.ts',
  'functions/api/admin/mux-assets/delete.ts',
  'functions/api/admin/mux-assets/metadata.ts',
  'functions/api/admin/mux-assets/playback.ts',
  'functions/api/admin/mux-assets/static-rendition.ts',
  'functions/api/admin/mux-assets/thumbnail.ts',
  'functions/api/admin/video-projects.ts',
  'functions/api/admin/video-collections.ts',
]) {
  if (!readFileSync(file, 'utf8').includes('adminResponse(')) throw new Error(`Mux admin Function is missing the session guard: ${file}`);
}

for (const file of ['functions/watch/[slug].ts', 'functions/watch/collection/[slug].ts']) {
  const source = readFileSync(file, 'utf8');
  if (!source.includes('Response.redirect(target, 302)')) throw new Error(`${file} must redirect public video URLs.`);
}
const robotsMiddleware = readFileSync('functions/_middleware.ts', 'utf8');
if (!robotsMiddleware.includes('new Headers(response.headers)') || !robotsMiddleware.includes("'X-Robots-Tag', unlistedRobots")) {
  throw new Error('Public video routes must safely add a no-index header after Cloudflare route handling.');
}

for (const legacyPath of [
  'app/admin/mux/[id]/page.tsx',
  'app/watch/[slug]/page.tsx',
  'app/watch/collection/[slug]/page.tsx',
  'app/api/mux/library/route.ts',
  'app/api/admin/mux-uploads/route.ts',
  'app/api/watch/download/route.ts',
]) {
  if (existsSync(legacyPath)) throw new Error(`Node-only Mux route must not return: ${legacyPath}`);
}

const adminEnvironment = readFileSync('functions/_lib/admin.ts', 'utf8');
if (!adminEnvironment.includes('MUX_TOKEN_ID?: string') || !adminEnvironment.includes('MUX_TOKEN_SECRET?: string')) throw new Error('Cloudflare Mux credentials are missing from the Function environment contract.');
if (/hasAdminSession[\s\S]{0,200}!env\.ADMIN_PASSWORD/.test(adminEnvironment) || /adminCookie[\s\S]{0,200}!env\.ADMIN_PASSWORD/.test(adminEnvironment)) throw new Error('Google-created admin sessions must not depend on ADMIN_PASSWORD.');

const adminLogin = readFileSync('components/AdminLogin.tsx', 'utf8');
if (!adminLogin.includes('/api/auth/google?next=') || /type="password"|action="\/api\/admin\/login"/.test(adminLogin)) throw new Error('The login page must offer Google sign-in without an owner-password form.');

const muxMigration = readFileSync('migrations/0005_mux_library.sql', 'utf8');
for (const table of ['mux_asset_metadata', 'mux_video_projects', 'mux_video_collections']) {
  if (!muxMigration.includes(`CREATE TABLE IF NOT EXISTS ${table}`)) throw new Error(`D1 migration is missing ${table}.`);
}

const internalApiMigration = readFileSync('migrations/0017_internal_api_foundation.sql', 'utf8');
for (const table of ['production_card_video_links', 'production_card_activity', 'mux_asset_ingests', 'api_integration_credentials']) {
  if (!internalApiMigration.includes(`CREATE TABLE IF NOT EXISTS ${table}`)) throw new Error(`Internal API migration is missing ${table}.`);
}
const internalApi = readFileSync('functions/_lib/internal-api.ts', 'utf8');
if (!internalApi.includes('requireApiScope') || !internalApi.includes('api_integration_credentials')) throw new Error('Internal API authentication is incomplete.');

const pdfVersion = JSON.parse(readFileSync('node_modules/pdfjs-dist/package.json', 'utf8')).version;
for (const asset of ['cmaps/Adobe-Japan1-UCS2.bcmap', 'standard_fonts/LiberationSans-Regular.ttf', 'wasm/openjpeg.wasm']) {
  if (!existsSync(`out/vendor/pdfjs/${pdfVersion}/${asset}`)) throw new Error(`PDF preview asset missing: ${asset}`);
}
if (!readdirSync('out/_next/static/media').some(name => name.startsWith('pdf.worker.min.') && name.endsWith('.mjs'))) throw new Error('PDF preview worker is missing.');

// Cover background reels and lazily opened case-study films as well as gallery playback.
const marketingPlayback = {
  'out/index.html': ['RoGRP7kyNyz1G5wpyJ98qipGxdZ36KnOwblsb8FRS2g'],
  'out/our-work.html': ['2SZMMKsLpu02vxK2Y02kTXG1RFoWXXSc4ZfeZ29PvUynM'],
  'out/case-studies/batesburg-leesville-schools.html': ['uoX6TkmHlOlJojR5MkYbP3BfdlPV8RlXtQc8V9tCoGU', 'Bf00WTkjmKIbrG3w7rFx9voXU1WezFRLLgp5wIqZq8Tw', '02cr9Ed3P01o1Bxq00nQyDrk8wubJxk1MVuF01APYHcTq00Q'],
  'out/case-studies/navy-mutual.html': ['BsqQmvs00fGeIMHpkPSJYgI8G7gUzdPczt11mtRKFV01A', 'xJWL2KcXkfIdg600fSWC9GgZEEvIien5cHmWjS4t5pwc', 'iVA3S4wk02V502cD02ofk3SPLxzU5lOiwvw2Ph6yJZckbY'],
  'out/case-studies/taylor-bmw.html': ['oImb5K26o6ADuyWIHHaOx01i02atpq013IDMrZ02MfGA7tE'],
};
for (const [file, playbackIds] of Object.entries(marketingPlayback)) {
  const html = readFileSync(file, 'utf8');
  if (/player\.vimeo\.com|i\.vimeocdn\.com/.test(html)) throw new Error(`${file} still depends on Vimeo playback or images.`);
  for (const id of playbackIds) {
    if (!html.includes(id)) throw new Error(`${file} is missing its approved Mux playback ID: ${id}`);
  }
}
for (const component of ['MuxBackgroundVideo', 'CaseStudyVideoPlayer', 'CaseStudyVideoStrip', 'HeroReelTimer', 'FixedReelVisibility']) {
  if (/player\.vimeo\.com|@vimeo\/player/.test(readFileSync(`components/${component}.tsx`, 'utf8'))) throw new Error(`${component} must not load a Vimeo player.`);
}

console.log('Cloudflare release checks passed.');
