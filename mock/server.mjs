/**
 * Local mock of the three ThunderCheck endpoints the extension calls, for
 * `npm run build:dev` and the browser tests. No dependencies.
 *
 *   node mock/server.mjs [port]        (default 8787)
 *
 * Endpoints (same shapes as production):
 *   GET /api/v1/thundercheck/extension/config
 *   GET /api/v1/thundercheck/pair/{address}
 *   GET /api/v1/thundercheck/{mint}/summary?client=extension[&cachedOnly=true]
 *
 * Test controls:
 *   POST /__mock/state   JSON merged into the state (see DEFAULT_STATE)
 *   POST /__mock/reset   back to DEFAULT_STATE, log cleared
 *   GET  /__mock/log     every API request received: { path, query, xClient }
 */

import http from 'node:http';

export const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';

const DEFAULT_STATE = {
  /** 'ok' answers `config`; '404' answers an HTML 404 (endpoint not deployed). */
  configMode: 'ok',
  config: {
    enabled: true,
    minClientVersion: '0.1.0',
    disabledSites: [],
    storeUrl: null,
    copy: {
      disclaimer: 'Not financial advice. Not an endorsement.',
      pausedNotice: 'ThunderCheck is paused for now. Please check back later.',
      updateNotice: 'Update ThunderCheck to keep using it.',
    },
  },
  /** mint → summary overrides; present = a stored result exists. */
  stored: { [BONK]: {} },
  /** mint → summary overrides used when that mint is scanned. */
  scanResults: {},
  /** address (as it appears in the URL) → mint. */
  pairs: {},
  /** mint → { status, body } answered instead of a summary. */
  errors: {},
  scanDelayMs: 400,
};

let state = structuredClone(DEFAULT_STATE);
let log = [];

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function summary(mint, overrides = {}) {
  const tag = `utm_source=extension&utm_medium=scan&utm_campaign=verify_before_you_ape&utm_content=${mint}`;
  const scannedAt = overrides.scannedAt ?? new Date(Date.now() - 30_000).toISOString();
  const ageSeconds = Math.max(0, Math.floor((Date.now() - Date.parse(scannedAt)) / 1000));
  return {
    apiVersion: 'v1',
    mint,
    scannedAt,
    ageSeconds,
    maxAgeSeconds: 600,
    token: { name: 'Bonk', symbol: 'BONK' },
    safetyScore: 78,
    riskScore: 22,
    riskLevel: 'low',
    verdict: 'Safe',
    verdictLabel: 'No major flags found',
    rugged: false,
    liquidityCollapsed: false,
    flags: [],
    riskCount: 2,
    topRisks: [
      { check: 'Top-10 Concentration', category: 'Holders', status: 'warn', severity: 'medium' },
      { check: 'Mutable Metadata', category: 'Authorities', status: 'warn', severity: 'low' },
    ],
    dataGaps: ['launchIntegrity'],
    reportUrl: `https://thunderlaunch.fun/thundercheck/${mint}?${tag}`,
    imageUrl: `https://thunderlaunch.fun/api/og/thundercheck/${mint}?t=${encodeURIComponent(scannedAt)}`,
    launchUrl: `https://thunderlaunch.fun/launch?${tag}`,
    text: { short: '$BONK: No major flags found', telegramHtml: '<b>$BONK</b>' },
    ...overrides,
    ...(overrides.scannedAt ? { ageSeconds } : {}),
  };
}

function send(res, status, body, headers = {}) {
  const isJson = typeof body !== 'string';
  res.writeHead(status, { 'content-type': isJson ? 'application/json' : 'text/html', 'cache-control': 'no-store', ...headers });
  res.end(isJson ? JSON.stringify(body) : body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => (data += chunk));
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        resolve({});
      }
    });
  });
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://mock.local');
  const path = url.pathname;

  if (path.startsWith('/__mock/')) {
    if (path === '/__mock/reset' && req.method === 'POST') {
      state = structuredClone(DEFAULT_STATE);
      log = [];
      return send(res, 200, { ok: true });
    }
    if (path === '/__mock/state' && req.method === 'POST') {
      state = { ...state, ...(await readBody(req)) };
      return send(res, 200, { ok: true, state });
    }
    if (path === '/__mock/log') return send(res, 200, log);
    return send(res, 404, { ok: false });
  }

  if (req.method !== 'GET') return send(res, 405, { success: false, error: 'method_not_allowed' });
  log.push({ path, query: Object.fromEntries(url.searchParams), xClient: req.headers['x-client'] ?? null, cookie: req.headers.cookie ?? null });

  if (path === '/api/v1/thundercheck/extension/config') {
    if (state.configMode === '404') return send(res, 404, '<!doctype html><title>404: This page could not be found.</title>');
    return send(res, 200, { success: true, data: state.config });
  }

  const pair = /^\/api\/v1\/thundercheck\/pair\/([^/]+)$/.exec(path);
  if (pair) {
    const address = decodeURIComponent(pair[1]);
    if (!/^[1-9A-Za-z]{32,44}$/.test(address)) return send(res, 400, { success: false, error: 'invalid_address', message: 'Not an address.' });
    const mint = state.pairs[address];
    if (!mint) return send(res, 404, { success: false, error: 'not_found', message: 'No token found for this address.' });
    return send(res, 200, { success: true, data: { address, mint, kind: 'pair' } });
  }

  const match = /^\/api\/v1\/thundercheck\/([^/]+)\/summary$/.exec(path);
  if (match) {
    const mint = decodeURIComponent(match[1]);
    if (!BASE58.test(mint)) return send(res, 400, { success: false, error: 'invalid_mint', message: 'Not a valid Solana address.' });
    if (url.searchParams.has('client') && url.searchParams.get('client') !== 'extension') {
      return send(res, 400, { success: false, error: 'invalid_client', message: 'Unknown client.' });
    }
    const error = state.errors[mint];
    if (error) return send(res, error.status, error.body);
    if (url.searchParams.get('cachedOnly') === 'true') {
      if (!(mint in state.stored)) {
        return send(res, 404, { success: false, error: 'not_cached', message: 'No recent scan is stored for this token. Call again without cachedOnly to scan it.' });
      }
      return send(res, 200, { success: true, data: summary(mint, state.stored[mint]) });
    }
    await new Promise((resolve) => setTimeout(resolve, state.scanDelayMs));
    state.stored[mint] = { ...(state.scanResults[mint] ?? {}), scannedAt: new Date().toISOString() };
    return send(res, 200, { success: true, data: summary(mint, state.stored[mint]) });
  }

  return send(res, 404, '<!doctype html><title>404</title>');
}

export function startMockServer(port) {
  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => send(res, 500, { success: false, error: 'mock_error' }));
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2] ?? process.env.PORT ?? 8787);
  await startMockServer(port);
  console.log(`ThunderCheck mock API on http://127.0.0.1:${port}`);
}
