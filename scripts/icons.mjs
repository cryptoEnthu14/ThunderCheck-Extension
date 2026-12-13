/**
 * Renders icons/icon-{16,32,48,128}.png (toolbar, extensions page and store
 * icon) from ThunderLaunch's logo, public/logo-icon.svg: the white shield and
 * the brand-green bolt on the logo's dark background. Each size is drawn from
 * the vector logo in Chromium (the Playwright browser the tests use). The PNGs
 * are checked in, so building does not need this script.
 *
 *   node scripts/icons.mjs [path to logo-icon.svg]   (default ../ThunderLaunch/public/logo-icon.svg)
 */

import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.resolve(process.argv[2] ?? path.join(root, '../ThunderLaunch/public/logo-icon.svg'));
const outDir = path.join(root, 'icons');
const SIZES = [16, 32, 48, 128];
/** The logo's background (its `.st0` fill), drawn behind the whole square. */
const BACKGROUND = '#030712';

if (!fs.existsSync(source)) {
  console.error(`icons: ${source} not found (pass the path to ThunderLaunch's public/logo-icon.svg)`);
  process.exit(1);
}
const svg = fs.readFileSync(source, 'utf8');
if (!/<svg[\s>]/.test(svg) || !/viewBox="0 0 500 500"/.test(svg)) {
  console.error(`icons: ${source} is not the 500x500 logo this script expects`);
  process.exit(1);
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  fs.mkdirSync(outDir, { recursive: true });
  for (const size of SIZES) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<!doctype html><html><head><style>
        html, body { margin: 0; padding: 0; background: ${BACKGROUND}; }
        .icon { width: ${size}px; height: ${size}px; display: block; }
        .icon svg { width: ${size}px; height: ${size}px; display: block; }
      </style></head><body><div class="icon">${svg.replace(/<\?xml[^>]*\?>/, '')}</div></body></html>`
    );
    await page.locator('.icon').screenshot({ path: path.join(outDir, `icon-${size}.png`), omitBackground: false });
  }
} finally {
  await browser.close();
}
console.log(`Icons written to ${path.relative(process.cwd(), outDir) || outDir} from ${source}`);
