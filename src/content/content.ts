/**
 * Content script for the supported trading sites. It reads the token from the
 * page URL, asks the background worker for the STORED result (it never calls
 * the API itself), and shows the badge. A fresh scan happens only when the
 * user clicks.
 *
 * These sites are single-page apps: URL changes are picked up from the
 * Navigation API where the browser has it, from popstate, and from a cheap
 * once-a-second comparison of `location.href` (no history patching, no
 * `tabs` permission).
 */

import { CONFIG_KEY } from '../shared/constants';
import { SETTINGS_KEY } from '../shared/settings';
import { parseTokenUrl, samePageToken, type PageToken } from '../shared/sites';
import type { PageRequest, PageState, ResultResponse, ResultSummary } from '../shared/types';
import { Badge, type BadgeView } from './badge';

const POLL_MS = 1000;

let token: PageToken | null = null;
let response: ResultResponse | null = null;
let lastHref = '';
let generation = 0;
/**
 * The badge was closed in this tab. Closing it hides it for the token it was
 * closed on (`dismissedAddress`), across reloads; opening another token brings
 * it back. Switching the badge off for good is the per-site switch in the popup.
 */
let dismissed = false;
let dismissedAddress: string | null = null;
let expanded = false;
let scanning = false;
let rescanning = false;
let rescanError: string | null = null;
let retryAt: number | null = null;
/** What the retry button repeats: the stored lookup, or the user's scan. */
let lastAction: 'lookup' | 'scan' = 'lookup';
let pollTimer: number | null = null;
let alive = true;

const badge = new Badge(document, {
  scan: () => void runScan(false),
  rescan: () => void runScan(true),
  retry: () => void (lastAction === 'scan' ? runScan(false) : evaluate(true)),
  dismiss: () => void setDismissed(true),
  toggle: (open) => {
    expanded = open;
    render();
  },
});

/** The extension was reloaded or removed: this script's connection is gone for good. */
function teardown(): void {
  alive = false;
  badge.destroy();
  if (pollTimer !== null) window.clearInterval(pollTimer);
}

async function send<T>(message: unknown): Promise<T | null> {
  if (!alive) return null;
  try {
    return ((await chrome.runtime.sendMessage(message)) as T | undefined) ?? null;
  } catch {
    if (!chrome.runtime?.id) teardown();
    return null;
  }
}

const NO_ANSWER: ResultResponse = {
  status: 'error',
  code: 'no_answer',
  message: 'ThunderCheck did not answer. Try again.',
  retryAfterSeconds: null,
  mint: null,
};

function mintOf(current: ResultResponse | null): string | null {
  if (!current) return null;
  if (current.status === 'result') return current.summary.mint;
  if (current.status === 'not_cached' || current.status === 'error') return current.mint;
  return null;
}

function setResponse(next: ResultResponse): void {
  response = next;
  retryAt = next.status === 'error' && next.retryAfterSeconds ? Date.now() + next.retryAfterSeconds * 1000 : null;
}

function resultView(summary: ResultSummary, disclaimer: string): BadgeView {
  return { kind: 'result', summary, disclaimer, expanded, rescanning, rescanError };
}

function view(): BadgeView {
  if (!alive || dismissed || !token || !response) return { kind: 'hidden' };
  switch (response.status) {
    case 'result':
      return resultView(response.summary, response.disclaimer);
    case 'not_cached':
      return { kind: 'scan', scanning };
    case 'unresolved':
      return { kind: 'message', text: response.message, action: null, link: null };
    case 'error':
      return {
        kind: 'message',
        text: response.message,
        action: response.code === 'not_a_mint' || response.code === 'invalid_mint' ? null : { label: 'Retry', retryAt },
        link: null,
      };
    case 'gated':
      // Not offered in this region: the API's message, with nothing to retry.
      if (response.gate.state === 'region') return { kind: 'message', text: response.gate.notice, action: null, link: null };
      if (response.gate.state !== 'update') return { kind: 'hidden' };
      return {
        kind: 'message',
        text: response.gate.notice,
        action: null,
        link: response.gate.storeUrl ? { href: response.gate.storeUrl, text: 'Get the update' } : null,
      };
  }
}

function render(): void {
  badge.render(view());
}

/** Re-read the URL; `force` re-asks even when the token did not change (settings or config changed). */
async function evaluate(force = false): Promise<void> {
  if (!alive) return;
  const href = location.href;
  if (!force && href === lastHref) return;
  lastHref = href;
  const next = parseTokenUrl(href);
  if (!force && samePageToken(next, token)) return;

  const sameToken = samePageToken(next, token);
  token = next;
  // A different token than the one the badge was closed on: show it again.
  if (dismissed && next && dismissedAddress !== null && next.address !== dismissedAddress) {
    dismissed = false;
    dismissedAddress = null;
    void send({ type: 'tc:setDismissed', dismissed: false });
  }
  const run = ++generation;
  if (!sameToken) {
    response = null;
    expanded = false;
    rescanError = null;
  }
  scanning = false;
  rescanning = false;
  lastAction = 'lookup';
  if (!next) {
    render();
    return;
  }
  render();
  const answer = await send<ResultResponse>({ type: 'tc:lookup', site: next.site, address: next.address, kind: next.kind });
  if (run !== generation) return;
  setResponse(answer ?? NO_ANSWER);
  render();
}

/** The user clicked "Scan with ThunderCheck" (or "Rescan"): one fresh scan. */
async function runScan(isRescan: boolean): Promise<void> {
  const mint = mintOf(response);
  if (!token || !mint || scanning || rescanning) return;
  const run = generation;
  lastAction = 'scan';
  if (isRescan) {
    rescanning = true;
    rescanError = null;
  } else {
    scanning = true;
  }
  render();
  const answer = (await send<ResultResponse>({ type: 'tc:scan', mint, site: token.site })) ?? NO_ANSWER;
  if (run !== generation) return;
  scanning = false;
  rescanning = false;
  if (isRescan && answer.status === 'error' && response?.status === 'result') {
    // Keep showing the result the user already has; say why the rescan did not work.
    rescanError = answer.message;
  } else {
    setResponse(answer);
    if (answer.status === 'result') expanded = true;
  }
  render();
}

async function setDismissed(value: boolean): Promise<void> {
  dismissed = value;
  dismissedAddress = value ? (token?.address ?? null) : null;
  render();
  await send({ type: 'tc:setDismissed', dismissed: value, ...(dismissedAddress ? { address: dismissedAddress } : {}) });
}

function pageState(): PageState {
  return { token, response, dismissed };
}

chrome.runtime.onMessage.addListener((message: PageRequest, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !message || typeof message !== 'object') return false;
  switch (message.type) {
    case 'tc:pageState':
      sendResponse(pageState());
      return false;
    case 'tc:showBadge':
      void setDismissed(false).then(() => sendResponse(pageState()));
      return true;
    case 'tc:refresh':
      void evaluate(true).then(() => sendResponse(pageState()));
      return true;
    default:
      return false;
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  const settingsChanged = SETTINGS_KEY in changes;
  const config = changes[CONFIG_KEY];
  // Only a change of the config itself matters, not a new "last tried" time.
  const configChanged =
    config !== undefined &&
    JSON.stringify((config.oldValue as { config?: unknown } | undefined)?.config ?? null) !==
      JSON.stringify((config.newValue as { config?: unknown } | undefined)?.config ?? null);
  if (settingsChanged || configChanged) void evaluate(true);
});

const check = () => void evaluate();
window.addEventListener('popstate', check);
document.addEventListener('visibilitychange', check);
const navigationApi = (window as unknown as { navigation?: EventTarget }).navigation;
navigationApi?.addEventListener?.('currententrychange', check);
pollTimer = window.setInterval(() => {
  // After the extension is updated or removed, this copy of the script is orphaned: take the badge down.
  if (!chrome.runtime?.id) {
    teardown();
    return;
  }
  if (!document.hidden) check();
}, POLL_MS);

void (async () => {
  const state = await send<{ dismissed: boolean; address: string | null }>({ type: 'tc:getDismissed' });
  dismissed = state?.dismissed === true;
  dismissedAddress = dismissed ? (state?.address ?? null) : null;
  await evaluate();
})();
