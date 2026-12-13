/**
 * Local mock of the three ThunderCheck endpoints the extension calls, for
 * `npm run build:dev` and the browser tests. No dependencies.
 *
 *   node mock/server.mjs [port]        (default 8787)
 *
 * Endpoints (same shapes, texts and waits as production: ThunderLaunch's
 * src/app/api/v1/thundercheck routes, src/lib/thundercheck/v1Http.ts,
 * extensionConfig.ts and src/proxy.ts):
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
      disclaimer: 'Automated on-chain scan. Not financial advice. Not an endorsement of any token.',
      pausedNotice: 'ThunderCheck scans are paused for maintenance. Please try again later.',
      updateNotice: 'This version of ThunderCheck is out of date. Update the extension to keep using it.',
    },
  },
  /** mint → summary overrides; present = a stored result exists. */
  stored: { [BONK]: {} },
  /** mint → summary overrides used when that mint is scanned. */
  scanResults: {},
  /** address (as it appears in the URL) → mint. */
  pairs: {},
  /**
   * mint → what is answered instead of a summary:
   *   { refusal: '<code>' }          one of REFUSALS below, as production sends it
   *                                  (`retryAfterSeconds` overrides its wait, e.g. a fixed long capacity wait)
   *   { status, body, headers? }     any answer (a body's retryAfterSeconds is also sent as Retry-After)
   * Either may add `delayMs` (for example 25000: a scan still running when the API has to answer).
   */
  errors: {},
  /** true: every /api path answers the site-wide 451 of a region the service is not offered in. */
  geoBlocked: false,
  scanDelayMs: 400,
};

/** Seconds until the next 00:00 UTC, as the API counts capacity's wait. */
function secondsUntilUtcMidnight() {
  const now = Date.now();
  const midnight = new Date(now);
  midnight.setUTCHours(24, 0, 0, 0);
  return Math.max(1, Math.ceil((midnight.getTime() - now) / 1000));
}

/**
 * The refusals of the summary endpoint, word for word. `scanOnly` ones come only from a fresh
 * scan (a cachedOnly call never scans); the others answer any call.
 */
const REFUSALS = {
  rate_limited: { status: 429, message: 'Too many requests. Please wait and try again.', retryAfterSeconds: () => 30 },
  scan_in_progress: { status: 503, scanOnly: true, message: 'A scan of this mint is already running; retry shortly.', retryAfterSeconds: () => 5 },
  paused: {
    status: 503,
    scanOnly: true,
    message: 'Fresh scans are paused at the moment. Recent stored reports are still served.',
    retryAfterSeconds: () => 600,
  },
  busy: {
    status: 503,
    scanOnly: true,
    message: 'All fresh-scan capacity is in use right now. Stored reports are still served; retry in a few seconds.',
    retryAfterSeconds: () => 5,
  },
  quota_unavailable: {
    status: 503,
    scanOnly: true,
    message: 'Quota service temporarily unavailable — fresh scans are paused; cached reports are still served.',
    retryAfterSeconds: () => 30,
  },
  capacity: {
    status: 503,
    scanOnly: true,
    message:
      'Fresh-scan capacity for today is exhausted for this kind of caller. Cached reports are still served; capacity resets at UTC midnight.',
    retryAfterSeconds: secondsUntilUtcMidnight,
  },
  disabled: { status: 503, message: 'ThunderCheck is temporarily unavailable.', retryAfterSeconds: () => 600 },
  emergency: {
    status: 503,
    message: 'Platform under emergency maintenance. API operations are temporarily suspended.',
    retryAfterSeconds: () => 60,
  },
  scan_failed: { status: 500, scanOnly: true, message: 'Could not complete the security scan. Please try again.', retryAfterSeconds: () => null },
  internal_error: {
    status: 500,
    message: "Something went wrong on our side. Please try again; if it keeps happening, contact support with this answer's X-Request-Id.",
    retryAfterSeconds: () => null,
  },
};

const GEO_RESTRICTED_BODY = {
  success: false,
  error: { code: 'GEO_RESTRICTED', message: 'This service is not available in your region.' },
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
    stale: false,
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
      { check: 'Holder Concentration', category: 'Holders', status: 'warn', severity: 'medium' },
      { check: 'Update Authority / Mutable Metadata', category: 'Authorities', status: 'warn', severity: 'low' },
    ],
    dataGaps: ['launchIntegrity'],
    reportUrl: `https://thunderlaunch.fun/thundercheck/${mint}?${tag}`,
    imageUrl: `https://thunderlaunch.fun/api/og/thundercheck/${mint}?t=${encodeURIComponent(scannedAt)}`,
    launchUrl: `https://thunderlaunch.fun/launch?${tag}`,
    text: {
      short:
        'BONK: No major flags found · Safety Score 78/100 · Risks: Holder Concentration, Update Authority / Mutable Metadata · Not financial advice · Not an endorsement',
      telegramHtml: '<b>BONK</b> · Bonk',
    },
    ...overrides,
    ...(overrides.scannedAt ? { ageSeconds } : {}),
  };
}

function send(res, status, body, headers = {}) {
  const isJson = typeof body !== 'string';
  res.writeHead(status, { 'content-type': isJson ? 'application/json' : 'text/html', 'cache-control': 'no-store', ...headers });
  res.end(isJson ? JSON.stringify(body) : body);
}

/** The v1 error envelope; a retryAfterSeconds is also sent as Retry-After (v1ErrorResponse). */
function sendError(res, status, body, headers = {}) {
  const wait = body && typeof body === 'object' ? body.retryAfterSeconds : undefined;
  send(res, status, body, typeof wait === 'number' && wait > 0 ? { 'retry-after': String(wait), ...headers } : headers);
}

/** Answers `state.errors[mint]` when it applies to this call; false when it does not. */
async function answerError(res, entry, cachedOnly) {
  const named = entry.refusal ? REFUSALS[entry.refusal] : null;
  if (entry.refusal && !named) throw new Error(`unknown refusal ${entry.refusal}`);
  if (named?.scanOnly && cachedOnly) return false;
  if (entry.delayMs) await new Promise((resolve) => setTimeout(resolve, entry.delayMs));
  if (named) {
    const wait = entry.retryAfterSeconds ?? named.retryAfterSeconds();
    sendError(res, named.status, {
      success: false,
      error: entry.refusal,
      message: named.message,
      ...(wait === null ? {} : { retryAfterSeconds: wait }),
    });
  } else {
    sendError(res, entry.status, entry.body, entry.headers);
  }
  return true;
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
  if (state.geoBlocked && path.startsWith('/api/')) return send(res, 451, GEO_RESTRICTED_BODY);

  if (path === '/api/v1/thundercheck/extension/config') {
    if (state.configMode === '404') return send(res, 404, '<!doctype html><title>404: This page could not be found.</title>');
    return send(res, 200, { success: true, data: state.config });
  }

  const pair = /^\/api\/v1\/thundercheck\/pair\/([^/]+)$/.exec(path);
  if (pair) {
    const address = decodeURIComponent(pair[1]);
    if (!/^[1-9A-Za-z]{32,44}$/.test(address)) {
      return send(res, 400, { success: false, error: 'invalid_address', message: 'Provide a Solana token or trading-pair address.' });
    }
    const mint = state.pairs[address];
    if (!mint) return send(res, 404, { success: false, error: 'not_found', message: 'This address is not a known trading pair or a token.' });
    return send(res, 200, { success: true, data: { address, mint, kind: 'pair' } });
  }

  const match = /^\/api\/v1\/thundercheck\/([^/]+)\/summary$/.exec(path);
  if (match) {
    const mint = decodeURIComponent(match[1]);
    if (!BASE58.test(mint)) return send(res, 400, { success: false, error: 'invalid_mint', message: 'Provide a valid base58 Solana mint address.' });
    if (url.searchParams.has('client') && url.searchParams.get('client') !== 'extension') {
      return send(res, 400, { success: false, error: 'invalid_client', message: 'client must be one of: tg_bot, x_bot, extension, web_share.' });
    }
    const cachedOnly = url.searchParams.get('cachedOnly') === 'true';
    const error = state.errors[mint];
    if (error && (await answerError(res, error, cachedOnly))) return;
    if (cachedOnly) {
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
