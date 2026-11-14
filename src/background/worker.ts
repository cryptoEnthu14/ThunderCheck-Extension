/**
 * Background service worker (MV3). It holds no state of its own between
 * events: everything it must remember lives in chrome.storage (see cache.ts
 * and config.ts), because the browser stops idle workers.
 */

import { API_BASE } from '../shared/constants';
import { chromeArea } from '../shared/storage';
import type { ResultResponse } from '../shared/types';
import { createApi } from './api';
import { createCache } from './cache';
import { createConfigLoader } from './config';
import { createHandler } from './handlers';

const version = chrome.runtime.getManifest().version;
const local = chromeArea(chrome.storage.local);
const session = chromeArea(chrome.storage.session);
const now = () => Date.now();

const api = createApi({ fetch: (input, init) => fetch(input, init), apiBase: API_BASE, version });
const cache = createCache(session, now);
const handle = createHandler({ api, cache, config: createConfigLoader({ api, local, now }), local, version });

const INTERNAL_ERROR: ResultResponse = {
  status: 'error',
  code: 'internal',
  message: 'Something went wrong in ThunderCheck. Try again.',
  retryAfterSeconds: null,
  mint: null,
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Only this extension's own pages and content scripts (no externally_connectable is declared).
  if (sender.id !== chrome.runtime.id) return false;
  handle(message, { tabId: sender.tab?.id ?? null }).then(sendResponse, () => sendResponse(INTERNAL_ERROR));
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void cache.forgetTab(tabId);
});
