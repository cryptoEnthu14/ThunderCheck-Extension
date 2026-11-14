/**
 * Builds the extension into an unpacked folder (default `dist/`).
 *
 *   node scripts/build.mjs --target=production            API https://thunderlaunch.fun
 *   node scripts/build.mjs --target=staging               API https://staging-thunderlaunch.vercel.app
 *   THUNDERCHECK_API_BASE=http://127.0.0.1:8787 \
 *   node scripts/build.mjs --target=dev                   API from the environment (a local mock)
 *   --outdir=<dir>                                        write somewhere other than dist/
 *
 * The API origin is compiled in and is also the only host permission.
 */

import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyDist } from './verify-dist.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, ...rest] = arg.replace(/^--/, '').split('=');
    return [key, rest.join('=')];
  })
);

const TARGETS = {
  production: { apiBase: 'https://thunderlaunch.fun', nameSuffix: '' },
  staging: { apiBase: 'https://staging-thunderlaunch.vercel.app', nameSuffix: ' (staging)' },
  dev: { apiBase: process.env.THUNDERCHECK_API_BASE ?? '', nameSuffix: ' (dev)' },
};

function fail(message) {
  console.error(`build: ${message}`);
  process.exit(1);
}

const target = args.target || 'production';
if (!(target in TARGETS)) fail(`unknown --target=${target} (production | staging | dev)`);
const { apiBase: rawBase, nameSuffix } = TARGETS[target];
if (!rawBase) fail('--target=dev needs THUNDERCHECK_API_BASE (for example http://127.0.0.1:8787)');

let apiUrl;
try {
  apiUrl = new URL(rawBase);
} catch {
  fail(`not a URL: ${rawBase}`);
}
const isLocal = apiUrl.hostname === '127.0.0.1' || apiUrl.hostname === 'localhost';
if (apiUrl.protocol !== 'https:' && !(target === 'dev' && apiUrl.protocol === 'http:' && isLocal)) {
  fail('the API base must be https (plain http is allowed only for a local mock in a dev build)');
}
if (apiUrl.pathname !== '/' || apiUrl.search || apiUrl.hash || apiUrl.username || apiUrl.password) {
  fail('the API base must be an origin only, like https://thunderlaunch.fun');
}
const apiBase = apiUrl.origin;
// Match patterns without a port match every port of the host.
const hostPermission = `${apiUrl.protocol}//${apiUrl.hostname}/*`;

const outdir = path.resolve(root, args.outdir || 'dist');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const sites = JSON.parse(fs.readFileSync(path.join(root, 'src/shared/sites.json'), 'utf8'));

fs.rmSync(outdir, { recursive: true, force: true });
fs.mkdirSync(path.join(outdir, 'icons'), { recursive: true });

await build({
  entryPoints: {
    background: path.join(root, 'src/background/worker.ts'),
    content: path.join(root, 'src/content/content.ts'),
    popup: path.join(root, 'src/popup/popup.ts'),
  },
  outdir,
  bundle: true,
  format: 'iife',
  target: 'chrome116',
  platform: 'browser',
  minify: false,
  sourcemap: false,
  legalComments: 'none',
  charset: 'utf8',
  define: { __API_BASE__: JSON.stringify(apiBase) },
  logLevel: 'warning',
});

for (const file of ['popup.html', 'popup.css']) {
  fs.copyFileSync(path.join(root, 'src/popup', file), path.join(outdir, file));
}
for (const size of [16, 32, 48, 128]) {
  fs.copyFileSync(path.join(root, 'icons', `icon-${size}.png`), path.join(outdir, 'icons', `icon-${size}.png`));
}

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'src/manifest.json'), 'utf8'));
manifest.version = pkg.version;
manifest.name = `ThunderCheck${nameSuffix}`;
manifest.action.default_title = manifest.name;
manifest.host_permissions = [hostPermission];
manifest.content_scripts[0].matches = Object.values(sites).flatMap((site) => site.hosts.map((host) => `https://${host}/*`));
fs.writeFileSync(path.join(outdir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

const problems = verifyDist(outdir, { apiBase, hostPermission });
if (problems.length > 0) {
  for (const problem of problems) console.error(`verify: ${problem}`);
  fail(`${problems.length} problem(s) in ${path.relative(root, outdir) || outdir}`);
}
console.log(`Built ThunderCheck ${pkg.version} (${target}, API ${apiBase}) into ${path.relative(root, outdir) || outdir}`);
