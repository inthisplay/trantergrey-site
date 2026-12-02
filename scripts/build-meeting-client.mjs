import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Pin the upstream client: a server update must not silently change our extension.
export const revision = '748001e0038689aee980374ad1abd7dd2c4ddcfa';
const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cache = path.join(tmpdir(), `tg-plugnmeet-client-${revision}`);
const output = path.join(project, 'public/vendor/plugnmeet');
const overlay = readFileSync(path.join(project, 'scripts/meeting-client/TgMuxLibrary.tsx'), 'utf8');
const digest = createHash('sha256').update(overlay).update(readFileSync(fileURLToPath(import.meta.url))).digest('hex');
const manifestPath = path.join(output, 'manifest.json');
let previous;
try { previous = JSON.parse(readFileSync(manifestPath, 'utf8')); } catch {}
if (previous?.digest === digest && previous.js.every(file => existsSync(path.join(project, 'public', file)))) process.exit(0);

function run(command, args, cwd = project) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', env: { ...process.env, NODE_ENV: 'production', HUSKY: '0' } });
  if (result.status !== 0) throw new Error(`Meeting client build failed: ${command}`);
}
if (!existsSync(path.join(cache, '.git'))) {
  run('git', ['clone', '--no-checkout', 'https://github.com/mynaparrot/plugNmeet-client.git', cache]);
}
run('git', ['checkout', '--force', revision], cache);
if (!existsSync(path.join(cache, 'node_modules/.modules.yaml'))) {
  // Installation scripts are unnecessary for this browser-only build.
  run('npx', ['--yes', 'pnpm@11.25.0', 'install', '--frozen-lockfile', '--ignore-scripts', '--prod=false'], cache);
}
const modal = path.join(cache, 'src/components/external-media-player/modal');
const sourcePath = path.join(modal, 'index.tsx');
let source = readFileSync(sourcePath, 'utf8');
function replaceOnce(before, after) {
  if (source.split(before).length !== 2) throw new Error('The upstream meeting modal changed. Review the extension before building.');
  source = source.replace(before, after);
}
replaceOnce("import DirectLink from './directLink';", "import DirectLink from './directLink';\nimport TgMuxLibrary from './TgMuxLibrary';");
replaceOnce('const items = [', "const items = [\n    { id: 'tg-mux', title: 'Mux library', content: <TgMuxLibrary selectedUrl={selectedUrl} setSelectedUrl={setSelectedUrl} /> },");
replaceOnce('uniqueKey="externalMediaPlayerModal"', 'uniqueKey="tgExternalMediaPlayerModal"');
replaceOnce('customClass="min-h-[30rem]"', 'customClass="min-h-[30rem]" maxWidth="max-w-3xl"');
replaceOnce("    if (!res.status) {\n      setErrorMsg(t(res.msg));\n    }\n\n    setIsLoading(false);", "    setIsLoading(false);\n    if (!res.status) {\n      setErrorMsg(t(res.msg));\n      return;\n    }");
writeFileSync(sourcePath, source);
writeFileSync(path.join(modal, 'TgMuxLibrary.tsx'), overlay);
run('npx', ['--yes', 'pnpm@11.25.0', 'exec', 'tsc', '--noEmit'], cache);
run('npx', ['--yes', 'pnpm@11.25.0', 'exec', 'vite', 'build'], cache);
rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
cpSync(path.join(cache, 'dist/assets'), path.join(output, 'assets'), { recursive: true });
cpSync(path.join(cache, 'LICENSE'), path.join(output, 'LICENSE'));
const directory = '/vendor/plugnmeet/assets';
const manifest = {
  revision, digest, staticAssetsPath: directory,
  css: readdirSync(path.join(output, 'assets/css')).filter(file => file.endsWith('.css')).map(file => `${directory}/css/${file}`),
  js: readdirSync(path.join(output, 'assets/js')).filter(file => /^main-module\..+\.js$/.test(file)).map(file => `${directory}/js/${file}`),
};
if (!manifest.css.length || manifest.js.length !== 1) throw new Error('Incomplete meeting client build.');
writeFileSync(manifestPath, JSON.stringify(manifest));
console.log('TG meeting client built with the Mux library picker.');
