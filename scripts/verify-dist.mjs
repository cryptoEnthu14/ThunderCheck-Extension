/**
 * Static checks on a built extension, run after every build. They hold the
 * package to the product rules: `storage` as the only permission, the API
 * origin as the only host permission, no remote or dynamic code, no HTML
 * parsing of strings, network calls only from the background worker, and the
 * launch link never in the content script.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const FORBIDDEN_CODE = [
  [/\beval\s*\(/, 'eval('],
  [/\bnew\s+Function\s*\(/, 'new Function('],
  [/\.innerHTML\b/, 'innerHTML'],
  [/\.outerHTML\b/, 'outerHTML'],
  [/insertAdjacentHTML/, 'insertAdjacentHTML'],
  [/document\.write/, 'document.write'],
  [/\bimportScripts\s*\(/, 'importScripts('],
  [/\bimport\s*\(/, 'dynamic import('],
  [/set(?:Timeout|Interval)\(\s*['"`]/, 'string timer'],
  [/createContextualFragment|DOMParser/, 'HTML parsing'],
];

export function verifyDist(outdir, { apiBase, hostPermission }) {
  const problems = [];
  const read = (file) => fs.readFileSync(path.join(outdir, file), 'utf8');
  const manifest = JSON.parse(read('manifest.json'));
  const sites = JSON.parse(fs.readFileSync(path.join(root, 'src/shared/sites.json'), 'utf8'));
  const siteMatches = new Set(Object.values(sites).flatMap((site) => site.hosts.map((host) => `https://${host}/*`)));

  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (manifest.manifest_version !== 3) problems.push('manifest_version must be 3');
  if (!same(manifest.permissions, ['storage'])) problems.push(`permissions must be exactly ["storage"], got ${JSON.stringify(manifest.permissions)}`);
  if (!same(manifest.host_permissions, [hostPermission])) {
    problems.push(`host_permissions must be exactly ["${hostPermission}"], got ${JSON.stringify(manifest.host_permissions)}`);
  }
  for (const key of ['optional_permissions', 'optional_host_permissions', 'externally_connectable', 'web_accessible_resources']) {
    if (key in manifest) problems.push(`manifest must not declare ${key}`);
  }
  const scripts = manifest.content_scripts ?? [];
  if (scripts.length !== 1) problems.push('exactly one content_scripts entry expected');
  for (const match of scripts.flatMap((entry) => entry.matches ?? [])) {
    if (!siteMatches.has(match)) problems.push(`content script match not in sites.json: ${match}`);
  }
  if (scripts.some((entry) => entry.all_frames)) problems.push('content scripts must run in the top frame only');
  const csp = manifest.content_security_policy?.extension_pages ?? '';
  if (/unsafe-eval|unsafe-inline|https?:/.test(csp)) problems.push(`extension_pages CSP is too loose: ${csp}`);

  const jsFiles = fs.readdirSync(outdir).filter((file) => file.endsWith('.js'));
  const allowedUrlPrefixes = [apiBase, 'https://thunderlaunch.fun/', 'http://www.w3.org/2000/svg'];
  for (const file of jsFiles) {
    const code = read(file);
    for (const [pattern, name] of FORBIDDEN_CODE) {
      if (pattern.test(code)) problems.push(`${file} contains ${name}`);
    }
    if (file !== 'background.js' && /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/.test(code)) {
      problems.push(`${file} makes network calls (only background.js may)`);
    }
    for (const url of code.match(/https?:\/\/[^\s'"`)\\]+/g) ?? []) {
      if (!allowedUrlPrefixes.some((prefix) => url === prefix || url.startsWith(prefix))) problems.push(`${file} references ${url}`);
    }
  }
  const content = read('content.js');
  if (/launchUrl|Launch safely/.test(content)) problems.push('content.js must not reference the launch link');
  const ui = read('popup.js') + content;
  if (/\.verdict\b|\[\s*['"]verdict['"]\s*\]/.test(ui)) problems.push('UI code must not read the raw `verdict` field');
  if (/\bSafe\b/.test(ui)) problems.push('UI code must not contain the word "Safe"');

  const html = read('popup.html');
  if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) problems.push('popup.html has an inline script');
  if (/(?:src|href)\s*=\s*["']?(?:https?:)?\/\//i.test(html)) problems.push('popup.html loads a remote resource');
  return problems;
}
