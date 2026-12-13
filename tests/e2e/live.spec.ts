/**
 * One check against the LIVE production API (run with `npm run test:live`).
 * The production build is loaded; only the pump.fun page itself is a local
 * fixture, every API call goes to https://thunderlaunch.fun. If no stored
 * result exists, it clicks "Scan" once (one fresh scan of BONK).
 */

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { chooseDisclaimer } from '../../src/shared/format';
import { BONK, badgeLinks, badgeText, clickBadge, expect, screenshot, test } from './fixtures';
import { PROD_DIST, ROOT, VERSION } from './paths';

test.skip(!process.env.LIVE, 'set LIVE=1 to call the production API');
test.use({ extensionPath: PROD_DIST });

test.beforeAll(() => {
  execFileSync(process.execPath, [path.join(ROOT, 'scripts/build.mjs'), '--target=production', `--outdir=${PROD_DIST}`], { stdio: 'inherit' });
});

test('production build against the live summary endpoint (BONK)', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto(`https://pump.fun/coin/${BONK}`);
  await expect.poll(() => badgeText(page), { timeout: 20_000 }).toMatch(/\/100|Scan with ThunderCheck/);

  let clickedScan = false;
  if ((await badgeText(page))?.includes('Scan with ThunderCheck')) {
    clickedScan = true;
    await clickBadge(page, 'scan');
    await expect.poll(() => badgeText(page), { timeout: 45_000 }).toContain('/100');
  } else {
    await clickBadge(page, 'expand');
  }
  // The disclaimer the card shows is the one production's config sends (when it still says both
  // required phrases), so the expected text is read from production too, not fixed here.
  const configResponse = await fetch('https://thunderlaunch.fun/api/v1/thundercheck/extension/config', {
    headers: { 'X-Client': `thundercheck-extension-e2e/${VERSION}` },
  });
  const config = (await configResponse.json()) as { success: boolean; data?: { copy?: { disclaimer?: string } } };
  expect(config.success).toBe(true);
  const disclaimer = chooseDisclaimer(config.data?.copy?.disclaimer);
  expect(disclaimer).toMatch(/not financial advice/i);
  expect(disclaimer).toMatch(/not an endorsement/i);
  await expect.poll(() => badgeText(page)).toContain(disclaimer);
  const card = (await badgeText(page)) ?? '';
  await screenshot(page, 'live-bonk');

  // The same stored result, read directly from production.
  const response = await fetch(`https://thunderlaunch.fun/api/v1/thundercheck/${BONK}/summary?client=extension&cachedOnly=true`, {
    headers: { 'X-Client': `thundercheck-extension-e2e/${VERSION}` },
  });
  const body = (await response.json()) as { success: boolean; data?: { verdictLabel: string; safetyScore: number; scannedAt: string } };
  console.log(`live: clickedScan=${clickedScan} status=${response.status} verdictLabel=${body.data?.verdictLabel} score=${body.data?.safetyScore} scannedAt=${body.data?.scannedAt}`);
  console.log(`live badge text: ${card}`);
  expect(body.success).toBe(true);
  expect(card).toContain(body.data!.verdictLabel);
  expect(card).toContain(`${body.data!.safetyScore} /100`);
  expect(card).toMatch(/Scanned .+ UTC/);
  expect(card).not.toMatch(/\bSafe\b/);
  const links = await badgeLinks(page);
  expect(links.map((link) => link.href)).toEqual([expect.stringMatching(new RegExp(`^https://thunderlaunch\\.fun/thundercheck/${BONK}\\?`))]);
});
