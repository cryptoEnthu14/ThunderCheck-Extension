/**
 * Browser-test harness: a fresh Chromium profile per test with the unpacked
 * extension loaded, the six supported sites answered by a local fixture page
 * (request interception: no real site is contacted), and helpers that read
 * the badge's CLOSED shadow root through the DevTools protocol (page scripts
 * cannot see into it, which is the point).
 */

import { test as base, chromium, type BrowserContext, type CDPSession, type Page, type Route } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { DEV_DIST, E2E_DIR, MOCK_URL } from './paths';

export { expect } from '@playwright/test';

export const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const POOL = '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2';

export const SITE_RE = /^https:\/\/(pump\.fun|dexscreener\.com|axiom\.trade|gmgn\.ai|photon-sol\.tinyastro\.io|birdeye\.so|birdeyeterminal\.com)\//;

/** Deliberately hostile site CSS: it must not change or hide the badge. */
const FIXTURE_CSS = `
* { color: #ff00ff !important; font: 22px serif !important; }
thundercheck-badge { display: none !important; opacity: 0 !important; }
.buy { position: fixed; right: 24px; bottom: 24px; padding: 12px 24px; background: #333; }
`;

function fixtureHtml(url: string): string {
  const host = new URL(url).host;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Fixture ${host}</title>
<link rel="stylesheet" href="/__fixture.css"></head>
<body><h1>Fixture page standing in for ${host}</h1><button class="buy">Buy</button></body></html>`;
}

export async function fulfillFixture(route: Route): Promise<void> {
  const url = route.request().url();
  if (new URL(url).pathname === '/__fixture.css') {
    await route.fulfill({ status: 200, contentType: 'text/css', body: FIXTURE_CSS });
    return;
  }
  await route.fulfill({
    status: 200,
    contentType: 'text/html',
    // A strict page CSP: the badge must still render (it uses no inline style attributes or remote resources).
    headers: { 'content-security-policy': "default-src 'none'; style-src 'self'; img-src 'self'" },
    body: fixtureHtml(url),
  });
}

export const mock = {
  async reset(): Promise<void> {
    await fetch(`${MOCK_URL}/__mock/reset`, { method: 'POST' });
  },
  async set(state: Record<string, unknown>): Promise<void> {
    await fetch(`${MOCK_URL}/__mock/state`, { method: 'POST', body: JSON.stringify(state) });
  },
  async log(): Promise<Array<{ path: string; query: Record<string, string>; xClient: string | null; cookie: string | null }>> {
    return (await fetch(`${MOCK_URL}/__mock/log`)).json();
  },
};

interface DomNode {
  backendNodeId: number;
  nodeType: number;
  nodeName: string;
  localName: string;
  nodeValue: string;
  attributes?: string[];
  children?: DomNode[];
  shadowRoots?: DomNode[];
  shadowRootType?: string;
}

const sessions = new WeakMap<Page, CDPSession>();
async function cdp(page: Page): Promise<CDPSession> {
  let session = sessions.get(page);
  if (!session) {
    session = await page.context().newCDPSession(page);
    sessions.set(page, session);
  }
  return session;
}

function walk(node: DomNode, visit: (node: DomNode, parent: DomNode | null) => void, parent: DomNode | null = null): void {
  visit(node, parent);
  for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) walk(child, visit, node);
}

function attr(node: DomNode, name: string): string | null {
  const list = node.attributes ?? [];
  for (let i = 0; i < list.length; i += 2) if (list[i] === name) return list[i + 1];
  return null;
}

/** The badge's host element and shadow root, read with DOM.getDocument({ pierce: true }). */
export async function badge(page: Page): Promise<{ host: DomNode; root: DomNode } | null> {
  const { root } = (await (await cdp(page)).send('DOM.getDocument', { depth: -1, pierce: true })) as unknown as { root: DomNode };
  let host: DomNode | null = null;
  walk(root, (node) => {
    if (node.localName === 'thundercheck-badge') host = node;
  });
  const found = host as DomNode | null;
  const shadow = found?.shadowRoots?.[0];
  return found && shadow ? { host: found, root: shadow } : null;
}

/** All text inside the badge, or null when there is no badge. */
export async function badgeText(page: Page): Promise<string | null> {
  const found = await badge(page);
  if (!found) return null;
  const parts: string[] = [];
  walk(found.root, (node, parent) => {
    if (node.nodeType === 3 && parent?.localName !== 'style') parts.push(node.nodeValue);
  });
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

export async function badgeLinks(page: Page): Promise<Array<{ href: string; target: string | null; rel: string | null }>> {
  const found = await badge(page);
  const links: Array<{ href: string; target: string | null; rel: string | null }> = [];
  if (found) {
    walk(found.root, (node) => {
      if (node.localName === 'a') links.push({ href: attr(node, 'href') ?? '', target: attr(node, 'target'), rel: attr(node, 'rel') });
    });
  }
  return links;
}

async function badgeNode(page: Page, predicate: (node: DomNode) => boolean): Promise<DomNode | null> {
  const found = await badge(page);
  let match: DomNode | null = null;
  if (found) {
    walk(found.root, (node) => {
      if (!match && node.nodeType === 1 && predicate(node)) match = node;
    });
  }
  return match;
}

async function callOn(page: Page, node: DomNode, functionDeclaration: string): Promise<unknown> {
  const session = await cdp(page);
  const { object } = (await session.send('DOM.resolveNode', { backendNodeId: node.backendNodeId })) as { object: { objectId: string } };
  const { result } = (await session.send('Runtime.callFunctionOn', {
    objectId: object.objectId,
    functionDeclaration,
    returnByValue: true,
  })) as { result: { value: unknown } };
  return result.value;
}

/** Click the badge control with `data-tc-action="<action>"`. */
export async function clickBadge(page: Page, action: string): Promise<void> {
  const node = await badgeNode(page, (n) => attr(n, 'data-tc-action') === action);
  if (!node) throw new Error(`No badge control "${action}"`);
  await callOn(page, node, 'function () { this.click(); }');
}

export async function badgeHasAction(page: Page, action: string): Promise<boolean> {
  return (await badgeNode(page, (n) => attr(n, 'data-tc-action') === action)) !== null;
}

/** A computed style of the first badge element whose class list contains `className`. */
export async function badgeStyle(page: Page, className: string, property: string): Promise<string | null> {
  const node = await badgeNode(page, (n) => (attr(n, 'class') ?? '').split(/\s+/).includes(className));
  if (!node) return null;
  return (await callOn(page, node, `function () { return getComputedStyle(this).getPropertyValue(${JSON.stringify(property)}); }`)) as string;
}

/** The popup page, opened as a tab, looking at `sitePage` as the active tab. */
export async function openPopup(context: BrowserContext, extensionId: string, sitePage: Page): Promise<Page> {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await sitePage.bringToFront();
  await popup.reload();
  await popup.locator('#page').filter({ hasNotText: 'Loading…' }).waitFor();
  return popup;
}

export async function screenshot(page: Page, name: string): Promise<void> {
  const dir = path.join(E2E_DIR, 'screenshots');
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

export const test = base.extend<{ extensionPath: string; context: BrowserContext; extensionId: string }>({
  extensionPath: [DEV_DIST, { option: true }],
  context: async ({ extensionPath }, use, testInfo) => {
    const profile = path.join(E2E_DIR, 'profiles', `${testInfo.workerIndex}-${Date.now()}`);
    const context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: !process.env.HEADED,
      viewport: { width: 1280, height: 800 },
      args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
    });
    await context.route(SITE_RE, fulfillFixture);
    await use(context);
    await context.close();
    fs.rmSync(profile, { recursive: true, force: true });
  },
  extensionId: async ({ context }, use) => {
    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent('serviceworker');
    await use(new URL(worker.url()).host);
  },
});
