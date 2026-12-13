/**
 * The toolbar popup: the current tab's result (asked from the tab's content
 * script; works without the `tabs` permission), a field to scan any token,
 * the per-site switches, and links. The "Launch safely here" link appears
 * here only, never in a third-party page.
 */

import { HELP_URL, PRIVACY_POLICY_URL } from '../shared/constants';
import { canRescan, el, externalLink, logoMark, resultBody } from '../shared/render';
import { readSettings, siteEnabled, writeSiteEnabled } from '../shared/settings';
import { SITES, SITE_IDS, type SiteId } from '../shared/sites';
import { chromeArea } from '../shared/storage';
import type { Gate, PageRequest, PageState, ResultResponse, StatusResponse, WorkerRequest } from '../shared/types';

const local = chromeArea(chrome.storage.local);

let status: StatusResponse | null = null;
let tabId: number | null = null;
let page: PageState | null = null;
let pageBusy = false;

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing #${id}`);
  return node as T;
}

async function toWorker<T>(request: WorkerRequest): Promise<T | null> {
  try {
    return ((await chrome.runtime.sendMessage(request)) as T | undefined) ?? null;
  } catch {
    return null;
  }
}

/** Ask the current tab's content script; null when the tab is not a supported site. */
async function toPage(request: PageRequest): Promise<PageState | null> {
  if (tabId === null) return null;
  try {
    return ((await chrome.tabs.sendMessage(tabId, request)) as PageState | undefined) ?? null;
  } catch {
    return null;
  }
}

async function findActiveTab(): Promise<number | null> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.id ?? null;
  } catch {
    return null;
  }
}

const SITE_LIST = SITE_IDS.map((id) => SITES[id].name).join(', ');

function paragraph(text: string, className = 'text'): HTMLParagraphElement {
  return el(document, 'p', className, text);
}

function button(text: string, variant: 'primary' | 'secondary', onClick: () => void): HTMLButtonElement {
  const node = el(document, 'button', `btn btn-${variant}`, text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function busyButton(text: string): HTMLButtonElement {
  const node = el(document, 'button', 'btn btn-secondary');
  node.type = 'button';
  node.disabled = true;
  node.append(el(document, 'span', 'spinner'), document.createTextNode(text));
  return node;
}

/** What to show for an answer from the worker. `onScan` is offered for a token with no stored result. */
function responseBlock(response: ResultResponse, actions: { onScan?: () => void; onRescan?: () => void; busy?: boolean }): HTMLElement {
  const block = el(document, 'div');
  switch (response.status) {
    case 'result': {
      block.appendChild(resultBody(document, response.summary, response.disclaimer));
      const row = el(document, 'div', 'actions');
      if (response.summary.reportUrl) row.appendChild(externalLink(document, response.summary.reportUrl, 'Full report ↗', 'link'));
      if (response.summary.launchUrl) row.appendChild(externalLink(document, response.summary.launchUrl, 'Launch safely here', 'link'));
      if (actions.busy) row.appendChild(busyButton('Scanning…'));
      else if (actions.onRescan && canRescan(response.summary, Date.now())) row.appendChild(button('Rescan', 'secondary', actions.onRescan));
      if (row.childElementCount > 0) block.appendChild(row);
      break;
    }
    case 'not_cached':
      block.appendChild(paragraph('No stored ThunderCheck result for this token yet.'));
      if (actions.busy) block.appendChild(busyButton('Scanning…'));
      else if (actions.onScan) block.appendChild(button('Scan with ThunderCheck', 'primary', actions.onScan));
      break;
    case 'unresolved':
      block.appendChild(paragraph(response.message));
      break;
    case 'error':
      block.appendChild(paragraph(response.message, 'error'));
      break;
    case 'gated':
      block.appendChild(paragraph(gateText(response.gate)));
      break;
  }
  return block;
}

function siteName(id: SiteId | undefined): string {
  return id ? SITES[id].name : 'this site';
}

function gateText(gate: Gate): string {
  switch (gate.state) {
    case 'region':
    case 'paused':
    case 'update':
      return gate.notice;
    case 'site_disabled':
      return `ThunderCheck is switched off on ${siteName(page?.token?.site)} for now.`;
    case 'user_off':
      return `You turned ThunderCheck off on ${siteName(page?.token?.site)}. Switch it back on below.`;
    case 'ok':
      return '';
  }
}

/** The gates that stop every lookup (not only one site's): the popup shows their notice at the top. */
function blocksEverything(gate: Gate): boolean {
  return gate.state === 'region' || gate.state === 'paused' || gate.state === 'update';
}

function renderNotice(): void {
  const notice = byId<HTMLDivElement>('notice');
  const gate = status?.gate;
  if (!gate || !blocksEverything(gate)) {
    notice.hidden = true;
    notice.replaceChildren();
    return;
  }
  notice.hidden = false;
  notice.replaceChildren(el(document, 'div', undefined, gateText(gate)));
  if (gate.state === 'update' && gate.storeUrl) notice.appendChild(externalLink(document, gate.storeUrl, 'Get the update', 'link'));
}

function renderPage(): void {
  const container = byId<HTMLDivElement>('page');
  const gate = status?.gate;
  if (gate && blocksEverything(gate)) {
    // The notice above says why; nothing is looked up meanwhile.
    container.replaceChildren(paragraph('Results are not available right now.', 'muted'));
    return;
  }
  if (!page) {
    container.replaceChildren(paragraph(`Open a token page on ${SITE_LIST} to see its result here.`, 'muted'));
    return;
  }
  if (!page.token) {
    container.replaceChildren(paragraph('This page is not a token page.', 'muted'));
    return;
  }
  const parts: HTMLElement[] = [];
  if (!page.response) {
    parts.push(paragraph('Checking…', 'muted'));
  } else {
    const response = page.response;
    const mint =
      response.status === 'result' ? response.summary.mint : response.status === 'not_cached' || response.status === 'error' ? response.mint : null;
    parts.push(
      responseBlock(response, {
        busy: pageBusy,
        onScan: mint ? () => void scanPageToken(mint) : undefined,
        onRescan: mint ? () => void scanPageToken(mint) : undefined,
      })
    );
  }
  if (page.dismissed) {
    const row = el(document, 'div', 'actions');
    row.appendChild(paragraph('The badge is hidden on this tab.', 'muted'));
    row.appendChild(button('Show badge on this tab', 'secondary', () => void showBadge()));
    parts.push(row);
  }
  container.replaceChildren(...parts);
}

async function scanPageToken(mint: string): Promise<void> {
  if (!page || pageBusy) return;
  pageBusy = true;
  renderPage();
  const response = await toWorker<ResultResponse>({ type: 'tc:scan', mint, site: page.token?.site ?? null });
  pageBusy = false;
  // The worker now holds the fresh result: let the badge pick it up, then show what the tab has.
  const refreshed = await toPage({ type: 'tc:refresh' });
  if (refreshed) page = refreshed;
  if (response && page && (response.status !== 'result' || page.response?.status !== 'result')) page = { ...page, response };
  renderPage();
}

async function showBadge(): Promise<void> {
  const state = await toPage({ type: 'tc:showBadge' });
  if (state) page = state;
  renderPage();
}

async function renderSites(): Promise<void> {
  const list = byId<HTMLUListElement>('sites');
  const settings = await readSettings(local);
  const remoteOff = new Set(status?.config.disabledSites ?? []);
  list.replaceChildren(
    ...SITE_IDS.map((id) => {
      const item = el(document, 'li', 'site');
      const box = el(document, 'input');
      box.type = 'checkbox';
      box.id = `site-${id}`;
      box.checked = siteEnabled(settings, id);
      box.disabled = remoteOff.has(id);
      box.addEventListener('change', () => void toggleSite(id, box.checked));
      const label = el(document, 'label', undefined, SITES[id].name);
      label.htmlFor = box.id;
      item.append(box, label);
      if (remoteOff.has(id)) item.appendChild(el(document, 'span', 'site-note', 'Paused by ThunderCheck'));
      return item;
    })
  );
}

async function toggleSite(id: SiteId, enabled: boolean): Promise<void> {
  await writeSiteEnabled(local, id, enabled);
  if (page?.token?.site === id) {
    const refreshed = await toPage({ type: 'tc:refresh' });
    if (refreshed) page = refreshed;
    renderPage();
  }
}

function setupScanForm(): void {
  const form = byId<HTMLFormElement>('scan-form');
  const input = byId<HTMLInputElement>('scan-input');
  const submit = byId<HTMLButtonElement>('scan-button');
  const result = byId<HTMLDivElement>('scan-result');

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void (async () => {
      const address = input.value.trim();
      if (!address) {
        result.replaceChildren(paragraph('Enter a Solana token address.', 'error'));
        return;
      }
      submit.disabled = true;
      submit.replaceChildren(el(document, 'span', 'spinner'), document.createTextNode('Scanning…'));
      result.replaceChildren();
      const response = (await toWorker<ResultResponse>({ type: 'tc:scanAddress', address })) ?? {
        status: 'error' as const,
        code: 'no_answer',
        message: 'ThunderCheck did not answer. Try again.',
        retryAfterSeconds: null,
        mint: null,
      };
      submit.disabled = false;
      submit.textContent = 'Scan';
      result.replaceChildren(responseBlock(response, {}));
      // If it was this tab's token, let the badge show the new result too.
      if (response.status === 'result' && page?.token) {
        const refreshed = await toPage({ type: 'tc:refresh' });
        if (refreshed) {
          page = refreshed;
          renderPage();
        }
      }
    })();
  });
}

async function init(): Promise<void> {
  byId<HTMLSpanElement>('logo').appendChild(logoMark(document, 22));
  byId<HTMLSpanElement>('version').textContent = `v${chrome.runtime.getManifest().version}`;
  byId<HTMLAnchorElement>('privacy-link').href = PRIVACY_POLICY_URL;
  byId<HTMLAnchorElement>('help-link').href = HELP_URL;
  setupScanForm();

  status = await toWorker<StatusResponse>({ type: 'tc:status' });
  renderNotice();
  await renderSites();
  const scanInput = byId<HTMLInputElement>('scan-input');
  const scanButton = byId<HTMLButtonElement>('scan-button');
  const blocked = status ? blocksEverything(status.gate) : false;
  scanInput.disabled = blocked;
  scanButton.disabled = blocked;

  tabId = await findActiveTab();
  page = await toPage({ type: 'tc:pageState' });
  renderPage();
}

void init();
