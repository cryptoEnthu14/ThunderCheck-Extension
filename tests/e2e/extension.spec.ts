import {
  BONK,
  POOL,
  USDC,
  badge,
  badgeHasAction,
  badgeLinks,
  badgeStyle,
  badgeText,
  clickBadge,
  expect,
  mock,
  openPopup,
  screenshot,
  test,
} from './fixtures';
import { VERSION } from './paths';

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const summaryCalls = async () => (await mock.log()).filter((entry) => entry.path.endsWith('/summary'));
const pairCalls = async () => (await mock.log()).filter((entry) => entry.path.includes('/pair/'));
/** Long enough for the content script to have asked and rendered, when nothing is expected to appear. */
const settle = (page: import('@playwright/test').Page) => page.waitForTimeout(2_500);

test.beforeEach(async () => {
  await mock.reset();
});

test('stored result: badge with score and label, card on click, launch link never in the page', async ({ page }) => {
  await page.goto(`https://pump.fun/coin/${BONK}`);
  await expect.poll(() => badgeText(page)).toContain('No major flags found');

  const pill = (await badgeText(page)) ?? '';
  expect(pill).toContain('ThunderCheck');
  expect(pill).toContain('78');
  expect(pill).not.toMatch(/\bSafe\b/);

  // Closed shadow root: the page cannot reach inside.
  const found = await badge(page);
  expect(found?.root.shadowRootType).toBe('closed');
  expect(await page.evaluate(() => document.querySelector('thundercheck-badge')?.shadowRoot ?? 'no-root')).toBe('no-root');
  // Hostile site CSS (display:none, colours, fonts) did not reach it.
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('thundercheck-badge')!).display)).toBe('block');
  expect(await badgeStyle(page, 'tc-pill', 'background-color')).toBe('rgb(2, 6, 23)');
  expect(await badgeStyle(page, 'tc-brand', 'color')).toBe('rgb(255, 255, 255)');
  expect(await badgeStyle(page, 'tc-score-value', 'color')).toBe('rgb(161, 243, 190)'); // brand green-250
  await screenshot(page, '01-pill');

  await clickBadge(page, 'expand');
  await expect.poll(() => badgeText(page)).toContain('Holder Concentration');
  const card = (await badgeText(page)) ?? '';
  for (const text of [
    'BONK · Bonk',
    'Safety Score',
    'No major flags found',
    'Update Authority / Mutable Metadata',
    'Could not check: Launch integrity',
    'UTC',
    'Automated on-chain scan. Not financial advice. Not an endorsement of any token.',
    'Full report',
  ]) {
    expect(card).toContain(text);
  }
  expect(card).not.toContain('$BONK');
  // The first warning is of medium severity: its dot is orange, as on the site's Risks panel.
  expect(await badgeStyle(page, 'tc-risk-dot', 'background-color')).toBe('rgb(251, 146, 60)');
  expect(card).toMatch(/Scanned [A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M UTC/);
  expect(card).not.toMatch(/\bSafe\b/);
  expect(await badgeHasAction(page, 'rescan')).toBe(false); // still inside its freshness limit: no Rescan yet
  await screenshot(page, '02-card');

  const links = await badgeLinks(page);
  expect(links).toEqual([
    expect.objectContaining({ href: expect.stringContaining(`https://thunderlaunch.fun/thundercheck/${BONK}`), target: '_blank', rel: 'noopener noreferrer' }),
  ]);
  expect(links.some((link) => link.href.includes('/launch'))).toBe(false);
  expect(card).not.toContain('Launch safely');
  expect(await page.content()).not.toContain('/launch');

  // Automatic behaviour asked for the stored result only, with the client header.
  const calls = await summaryCalls();
  expect(calls.length).toBeGreaterThan(0);
  for (const call of calls) {
    expect(call.query).toEqual({ client: 'extension', cachedOnly: 'true' });
    expect(call.xClient).toBe(`thundercheck-extension/${VERSION}`);
    expect(call.cookie).toBeNull();
  }
  for (const entry of await mock.log()) expect(entry.xClient).toBe(`thundercheck-extension/${VERSION}`);

  await clickBadge(page, 'collapse');
  await expect.poll(() => badgeText(page)).not.toContain('Holder Concentration');
});

test('not stored: quiet scan button, one click makes exactly one fresh scan', async ({ page }) => {
  await page.goto(`https://gmgn.ai/sol/token/${USDC}`);
  await expect.poll(() => badgeText(page)).toContain('Scan with ThunderCheck');
  await settle(page);
  expect((await summaryCalls()).every((call) => call.query.cachedOnly === 'true')).toBe(true);
  expect(await badgeStyle(page, 'tc-btn-secondary', 'background-color')).toBe('rgb(23, 32, 51)'); // slate-850
  await screenshot(page, '03-scan-button');

  await clickBadge(page, 'scan');
  await expect.poll(() => badgeText(page)).toContain('Scanning');
  await expect.poll(() => badgeText(page), { timeout: 10_000 }).toContain('No major flags found');
  const fresh = (await summaryCalls()).filter((call) => call.query.cachedOnly !== 'true');
  expect(fresh).toHaveLength(1);
  expect(fresh[0].query).toEqual({ client: 'extension' });
  expect(fresh[0].path).toBe(`/api/v1/thundercheck/${USDC}/summary`);
  await screenshot(page, '04-after-scan');
});

test('a result past its freshness limit offers Rescan, which makes one fresh scan', async ({ page }) => {
  await mock.set({ stored: { [BONK]: { scannedAt: minutesAgo(11) } } }); // the limit is 10 minutes
  await page.goto(`https://birdeyeterminal.com/solana/token/${BONK}`);
  await expect.poll(() => badgeText(page)).toContain('No major flags found');
  await clickBadge(page, 'expand');
  await expect.poll(() => badgeHasAction(page, 'rescan')).toBe(true);
  await clickBadge(page, 'rescan');
  await expect.poll(async () => (await summaryCalls()).filter((call) => call.query.cachedOnly !== 'true').length).toBe(1);
  await expect.poll(() => badgeHasAction(page, 'rescan'), { timeout: 10_000 }).toBe(false);
});

test('remote off-switch hides everything and makes no scan calls', async ({ page, context, extensionId }) => {
  await mock.set({ config: { enabled: false, minClientVersion: '0.1.0', disabledSites: [], storeUrl: null, copy: { pausedNotice: 'Paused for maintenance.' } } });
  await page.goto(`https://pump.fun/coin/${BONK}`);
  await settle(page);
  expect(await badge(page)).toBeNull();
  expect(await summaryCalls()).toHaveLength(0);
  expect(await pairCalls()).toHaveLength(0);

  const popup = await openPopup(context, extensionId, page);
  await expect(popup.locator('#notice')).toHaveText('Paused for maintenance.');
  await expect(popup.locator('#scan-button')).toBeDisabled();
  expect(await summaryCalls()).toHaveLength(0);
});

test('below minClientVersion: update notice, no scan calls', async ({ page, context, extensionId }) => {
  await mock.set({
    config: { enabled: true, minClientVersion: '9.0.0', disabledSites: [], storeUrl: 'https://chromewebstore.google.com/detail/thundercheck', copy: {} },
  });
  await page.goto(`https://pump.fun/coin/${BONK}`);
  await expect.poll(() => badgeText(page)).toContain('Update the extension to keep using it');
  expect((await badgeLinks(page)).map((link) => link.href)).toEqual(['https://chromewebstore.google.com/detail/thundercheck']);
  await screenshot(page, '05-update-notice');

  const popup = await openPopup(context, extensionId, page);
  await expect(popup.locator('#notice')).toContainText('This version of ThunderCheck is out of date. Update the extension to keep using it.');
  await expect(popup.locator('#notice a')).toHaveAttribute('href', 'https://chromewebstore.google.com/detail/thundercheck');
  await expect(popup.locator('#scan-button')).toBeDisabled();
  expect(await summaryCalls()).toHaveLength(0);
  expect(await pairCalls()).toHaveLength(0);
});

test('remote disabledSites hides the badge on that site only', async ({ page }) => {
  await mock.set({ config: { enabled: true, minClientVersion: '0.1.0', disabledSites: ['pumpfun'], storeUrl: null, copy: {} } });
  await page.goto(`https://pump.fun/coin/${BONK}`);
  await settle(page);
  expect(await badge(page)).toBeNull();
  await page.goto(`https://gmgn.ai/sol/token/${BONK}`);
  await expect.poll(() => badgeText(page)).toContain('No major flags found');
});

test('per-site switch in the popup hides and restores the badge', async ({ page, context, extensionId }) => {
  await page.goto(`https://birdeye.so/token/${BONK}?chain=solana`);
  await expect.poll(() => badgeText(page)).toContain('No major flags found');

  const popup = await openPopup(context, extensionId, page);
  await expect(popup.locator('#page')).toContainText('No major flags found');
  const toggle = popup.locator('#site-birdeye');
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await expect.poll(() => badge(page)).toBeNull();
  await expect(popup.locator('#page')).toContainText('You turned ThunderCheck off on Birdeye');

  await page.reload();
  await settle(page);
  expect(await badge(page)).toBeNull();

  await toggle.check();
  await expect.poll(() => badgeText(page)).toContain('No major flags found');
});

test('popup: result for the current tab with the launch link (popup only), and a scan field', async ({ page, context, extensionId }) => {
  await page.goto(`https://pump.fun/coin/${BONK}`);
  await expect.poll(() => badgeText(page)).toContain('No major flags found');

  const popup = await openPopup(context, extensionId, page);
  const current = popup.locator('#page');
  await expect(current).toContainText('BONK · Bonk');
  await expect(current).not.toContainText('$BONK');
  await expect(current).toContainText('Automated on-chain scan. Not financial advice. Not an endorsement of any token.');
  const launch = current.getByRole('link', { name: 'Launch safely here' });
  await expect(launch).toHaveAttribute('href', /^https:\/\/thunderlaunch\.fun\/launch\?/);
  await expect(launch).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(current.getByRole('link', { name: 'Full report ↗' })).toHaveAttribute('target', '_blank');
  await expect(popup.locator('#privacy-link')).toHaveAttribute('href', 'https://thunderlaunch.fun/privacy-policy');
  await expect(popup.locator('#help-link')).toHaveAttribute('href', 'https://thunderlaunch.fun/help');
  expect(await popup.locator('body').innerText()).not.toMatch(/\bSafe\b/);
  await screenshot(popup, '06-popup');

  // The badge in the page still has no launch link.
  expect((await badgeLinks(page)).some((link) => link.href.includes('/launch'))).toBe(false);

  await popup.locator('#scan-input').fill(USDC);
  await popup.locator('#scan-button').click();
  await expect(popup.locator('#scan-result')).toContainText('No major flags found', { timeout: 10_000 });
  await expect(popup.locator('#scan-result').getByRole('link', { name: 'Launch safely here' })).toBeVisible();
  const fresh = (await summaryCalls()).filter((call) => call.query.cachedOnly !== 'true');
  expect(fresh.map((call) => call.path)).toEqual([`/api/v1/thundercheck/${USDC}/summary`]);

  await popup.locator('#scan-input').fill('not an address');
  await popup.locator('#scan-button').click();
  await expect(popup.locator('#scan-result')).toContainText('Enter a Solana token address');
});

test('popup on an unsupported page says where it works', async ({ page, context, extensionId }) => {
  await page.goto('about:blank');
  const popup = await openPopup(context, extensionId, page);
  await expect(popup.locator('#page')).toContainText('Open a token page on pump.fun, DEX Screener, Axiom, GMGN, Photon, Birdeye');
});

test('pair pages: DEX Screener (lower-cased), Axiom and Photon resolve through the pair lookup', async ({ page }) => {
  const lower = POOL.toLowerCase();
  await mock.set({ pairs: { [lower]: BONK, [POOL]: BONK } });

  await page.goto(`https://dexscreener.com/solana/${lower}`);
  await expect.poll(() => badgeText(page)).toContain('No major flags found');
  await page.goto(`https://axiom.trade/meme/${POOL}?chain=sol`);
  await expect.poll(() => badgeText(page)).toContain('No major flags found');
  await page.goto(`https://photon-sol.tinyastro.io/en/lp/${POOL}?handle=abc`);
  await expect.poll(() => badgeText(page)).toContain('No major flags found');

  const pairs = (await pairCalls()).map((call) => call.path);
  expect(pairs).toContain(`/api/v1/thundercheck/pair/${lower}`);
  expect(pairs).toContain(`/api/v1/thundercheck/pair/${POOL}`);
  // Pair answers are cached in the worker: the second and third page asked once for POOL.
  expect(pairs.filter((p) => p.endsWith(POOL))).toHaveLength(1);
  expect((await summaryCalls()).every((call) => call.path === `/api/v1/thundercheck/${BONK}/summary`)).toBe(true);
});

test('an unknown pair says so quietly', async ({ page }) => {
  await page.goto(`https://dexscreener.com/solana/${POOL.toLowerCase()}`);
  await expect.poll(() => badgeText(page)).toContain('could not identify the token');
  expect(await summaryCalls()).toHaveLength(0);
});

test('single-page navigation is followed without reloads', async ({ page }) => {
  await page.goto(`https://pump.fun/coin/${BONK}`);
  await expect.poll(() => badgeText(page)).toContain('No major flags found');
  await page.evaluate((mint) => history.pushState({}, '', `/coin/${mint}`), USDC);
  await expect.poll(() => badgeText(page)).toContain('Scan with ThunderCheck');
  await page.evaluate(() => history.pushState({}, '', '/board'));
  await expect.poll(() => badge(page)).toBeNull();
  await page.evaluate((mint) => history.pushState({}, '', `/coin/${mint}`), BONK);
  await expect.poll(() => badgeText(page)).toContain('No major flags found');
  await page.goBack();
  await expect.poll(() => badge(page)).toBeNull();
});

test('dismiss hides the badge for that token in the tab (across reloads); another token or the popup brings it back', async ({ page, context, extensionId }) => {
  await page.goto(`https://pump.fun/coin/${BONK}`);
  await expect.poll(() => badgeText(page)).toContain('No major flags found');
  await clickBadge(page, 'dismiss');
  await expect.poll(() => badge(page)).toBeNull();
  await page.reload();
  await settle(page);
  expect(await badge(page)).toBeNull();

  // Opening a different token in the same tab shows the badge again...
  await page.goto(`https://pump.fun/coin/${USDC}`);
  await expect.poll(() => badgeText(page)).toContain('Scan with ThunderCheck');
  // ...and going back to the first one does too: the close applied to one visit of one token.
  await page.goto(`https://pump.fun/coin/${BONK}`);
  await expect.poll(() => badgeText(page)).toContain('No major flags found');
  await clickBadge(page, 'dismiss');
  await expect.poll(() => badge(page)).toBeNull();

  const other = await context.newPage();
  await other.goto(`https://pump.fun/coin/${BONK}`);
  await expect.poll(() => badgeText(other)).toContain('No major flags found');
  await other.close();

  const popup = await openPopup(context, extensionId, page);
  await expect(popup.locator('#page')).toContainText('The badge is hidden on this tab.');
  await popup.getByRole('button', { name: 'Show badge on this tab' }).click();
  await expect.poll(() => badgeText(page)).toContain('No major flags found');
});

test('config endpoint missing (404): built-in defaults, badge still works', async ({ page }) => {
  await mock.set({ configMode: '404' });
  await page.goto(`https://pump.fun/coin/${BONK}`);
  await expect.poll(() => badgeText(page)).toContain('No major flags found');
});

test('rate limited: the API message and a countdown before retrying', async ({ page }) => {
  await mock.set({
    stored: {},
    errors: { [USDC]: { status: 429, body: { success: false, error: 'rate_limited', message: 'Too many requests. Slow down.', retryAfterSeconds: 30 } } },
  });
  await page.goto(`https://pump.fun/coin/${USDC}`);
  await expect.poll(() => badgeText(page)).toContain('Too many requests. Slow down.');
  await expect.poll(() => badgeText(page)).toMatch(/Try again in (29|30) s/);
  expect(await summaryCalls()).toHaveLength(1);
  await screenshot(page, '07-rate-limited');
});

test('a rugged result is stated plainly, with no launch link anywhere near it', async ({ page, context, extensionId }) => {
  await mock.set({
    stored: {
      [BONK]: {
        safetyScore: 0,
        verdict: 'Danger',
        verdictLabel: 'Danger',
        rugged: true,
        riskCount: 4,
        topRisks: [
          { check: 'Mint Authority', category: 'Authorities', status: 'warn', severity: 'high' },
          { check: 'Liquidity Pulled', category: 'Liquidity', status: 'fail', severity: 'critical' },
        ],
        launchUrl: null,
      },
    },
  });
  await page.goto(`https://pump.fun/coin/${BONK}`);
  await expect.poll(() => badgeText(page)).toContain('Danger');
  expect(await badgeStyle(page, 'tc-score-value', 'color')).toBe('rgb(248, 113, 113)');
  await clickBadge(page, 'expand');
  const card = (await expect.poll(() => badgeText(page)).toContain('RUGGED'), (await badgeText(page)) ?? '');
  expect(await badgeStyle(page, 'tc-collapse-note', 'color')).toBe('rgb(248, 113, 113)');
  expect(card.indexOf('Liquidity Pulled')).toBeLessThan(card.indexOf('Mint Authority'));
  expect(card).toContain('+2 more in the full report');
  await screenshot(page, '08-rugged');

  const popup = await openPopup(context, extensionId, page);
  await expect(popup.locator('#page')).toContainText('RUGGED');
  await expect(popup.getByRole('link', { name: 'Launch safely here' })).toHaveCount(0);
});

for (const [refusal, message, wait, retryAfterSeconds] of [
  ['paused', 'Fresh scans are paused at the moment. Recent stored reports are still served.', /Try again in 10 min/, undefined],
  ['busy', 'All fresh-scan capacity is in use right now.', /Try again in [1-5] s/, undefined],
  ['quota_unavailable', 'Quota service temporarily unavailable', /Try again in (2\d|30) s/, undefined],
  ['scan_in_progress', 'A scan of this mint is already running; retry shortly.', /Try again in [1-5] s/, undefined],
  // Until the next 00:00 UTC, here a fixed 18,720 s: hours and minutes, never clamped to an hour.
  ['capacity', 'capacity resets at UTC midnight', /Try again in 5 h 1[12] min/, 18_720],
] as const) {
  test(`a scan refused as ${refusal}: the API message as is and the wait before Retry`, async ({ page }) => {
    await mock.set({ errors: { [USDC]: { refusal, retryAfterSeconds } } });
    await page.goto(`https://pump.fun/coin/${USDC}`);
    await expect.poll(() => badgeText(page)).toContain('Scan with ThunderCheck');
    await clickBadge(page, 'scan');
    await expect.poll(() => badgeText(page)).toContain(message);
    await expect.poll(() => badgeText(page)).toMatch(wait);
    expect((await summaryCalls()).filter((call) => call.query.cachedOnly !== 'true')).toHaveLength(1);
    for (const call of await summaryCalls()) expect(call.query.allowStale).toBeUndefined();
    if (refusal === 'capacity') await screenshot(page, '09-capacity');
  });
}

test('a region the service is not offered in (451): the message, no Retry, and no more calls', async ({ page, context, extensionId }) => {
  await mock.set({ geoBlocked: true });
  await page.goto(`https://pump.fun/coin/${BONK}`);
  await expect.poll(() => badgeText(page)).toContain('This service is not available in your region.');
  expect(await badgeHasAction(page, 'retry')).toBe(false);
  await screenshot(page, '10-region');
  const calls = (await mock.log()).length;

  await page.evaluate((mint) => history.pushState({}, '', `/coin/${mint}`), USDC);
  await settle(page);
  expect(await badgeText(page)).toContain('This service is not available in your region.');

  const popup = await openPopup(context, extensionId, page);
  await expect(popup.locator('#notice')).toHaveText('This service is not available in your region.');
  await expect(popup.locator('#scan-button')).toBeDisabled();
  expect((await mock.log()).length).toBe(calls);
});
