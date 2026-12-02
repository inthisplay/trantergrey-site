import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { isUnlistedPath, unlistedRobots } from '../lib/search-visibility.mjs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const meeting = spawnSync(process.execPath, [path.join(project, 'scripts/build-meeting-client.mjs')], { cwd: project, stdio: 'inherit' });
if (meeting.status !== 0) process.exit(meeting.status ?? 1);
const staging = mkdtempSync(path.join(tmpdir(), 'trantergrey-static-'));
const output = path.join(project, 'out');

function copySource(source, destination) {
  cpSync(source, destination, {
    recursive: true,
    filter: (entry) => {
      const relative = path.relative(source, entry);
      if (!relative) return true;
      const first = relative.split(path.sep)[0];
      return !['.git', '.next', 'node_modules', 'out', '.sites-checkout', '.sites-runtime'].includes(first);
    },
  });
}

try {
  copySource(project, staging);
  symlinkSync(path.join(project, 'node_modules'), path.join(staging, 'node_modules'), 'dir');

  // The public deployment contains the marketing site and work reel. Local-only
  // Vimeo curation and its Node/file-backed routes remain available in this checkout.
  rmSync(path.join(staging, 'app/api'), { recursive: true, force: true });
  // These two entry points are static shells backed by Pages Functions. Keep
  // them in the export while the Node-only management sub-pages stay local.
  rmSync(path.join(staging, 'app/admin/collections/[id]'), { recursive: true, force: true });
  rmSync(path.join(staging, 'app/admin/production/[id]'), { recursive: true, force: true });
  rmSync(path.join(staging, 'app/admin/proposals'), { recursive: true, force: true });
  rmSync(path.join(staging, 'app/[...slug]'), { recursive: true, force: true });

  const homePath = path.join(staging, 'app/page.tsx');
  const home = readFileSync(homePath, 'utf8')
    .replace("export const dynamic = 'force-dynamic';\n\n", '');
  writeFileSync(homePath, home);

  const workPath = path.join(staging, 'app/our-work/page.tsx');
  const work = readFileSync(workPath, 'utf8')
    .replace("export const dynamic = 'force-dynamic';\n\n", '');
  writeFileSync(workPath, work);

  writeFileSync(path.join(staging, 'next.config.mjs'), "export default { output: 'export', images: { unoptimized: true } };\n");
  const build = spawnSync(process.execPath, [path.join(project, 'node_modules/next/dist/bin/next'), 'build', '--webpack'], { cwd: staging, stdio: 'inherit' });
  if (build.status !== 0) process.exitCode = build.status ?? 1;
  else {
    rmSync(output, { recursive: true, force: true });
    renameSync(path.join(staging, 'out'), output);
    // Static Pages responses bypass Functions when routing is optimized. Cover
    // both HTML metadata and response headers, including .html URL aliases.
    for (const file of readdirSync(output, { recursive: true })) {
      if (typeof file !== 'string' || !file.endsWith('.html')) continue;
      const pathname = '/' + file.replaceAll(path.sep, '/').replace(/\/index\.html$/, '/').replace(/^index\.html$/, '');
      if (!isUnlistedPath(pathname)) continue;
      const filename = path.join(output, file);
      const html = readFileSync(filename, 'utf8').replace(/<meta\s+name="(?:robots|googlebot)"[^>]*>/gi, '');
      writeFileSync(filename, html.replace('</head>', `<meta name="robots" content="${unlistedRobots}"/></head>`));
    }
  }
} finally {
  rmSync(staging, { recursive: true, force: true });
}
