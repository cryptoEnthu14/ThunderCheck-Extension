import type { KeyValueArea } from '../../src/shared/storage';

/** In-memory stand-in for a chrome.storage area (values are copied, as Chrome does). */
export function memoryArea(): KeyValueArea & { dump(): Record<string, unknown> } {
  const data = new Map<string, unknown>();
  const copy = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T));
  return {
    async get(keys) {
      const list = keys === null ? [...data.keys()] : Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const key of list) if (data.has(key)) out[key] = copy(data.get(key));
      return out;
    },
    async set(items) {
      for (const [key, value] of Object.entries(items)) data.set(key, copy(value));
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) data.delete(key);
    },
    dump() {
      return Object.fromEntries(data);
    },
  };
}

export const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const PUMP_MINT = '8ha2CTTh7qr74o8jLbsniEdNMxnRpMttsWLwarEmpump';
/** A Raydium pool address (valid base58, 32 bytes). */
export const POOL = '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2';

export function summaryData(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    apiVersion: 'v1',
    mint: BONK,
    scannedAt: new Date(Date.now() - 30_000).toISOString(),
    ageSeconds: 30,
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
    reportUrl: `https://thunderlaunch.fun/thundercheck/${BONK}?utm_source=extension`,
    imageUrl: `https://thunderlaunch.fun/api/og/thundercheck/${BONK}`,
    launchUrl: 'https://thunderlaunch.fun/launch?utm_source=extension',
    text: {
      short:
        'BONK: No major flags found · Safety Score 78/100 · Risks: Holder Concentration, Update Authority / Mutable Metadata · Not financial advice · Not an endorsement',
      telegramHtml: '<b>BONK</b> · Bonk',
    },
    ...overrides,
  };
}

export interface RecordedCall {
  url: URL;
  headers: Record<string, string>;
  init: RequestInit;
}

export type Route = (url: URL, init: RequestInit) => Response | Promise<Response>;

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

/**
 * The API's refusals as it sends them (ThunderLaunch's src/lib/thundercheck/v1Http.ts,
 * v1Route.ts, emergency.ts and the summary route): status, message and the wait it gives.
 */
export const REFUSALS = {
  rate_limited: { status: 429, message: 'Too many requests. Please wait and try again.', retryAfterSeconds: 20 },
  scan_in_progress: { status: 503, message: 'A scan of this mint is already running; retry shortly.', retryAfterSeconds: 5 },
  paused: {
    status: 503,
    message: 'Fresh scans are paused at the moment. Recent stored reports are still served.',
    retryAfterSeconds: 600,
  },
  busy: {
    status: 503,
    message: 'All fresh-scan capacity is in use right now. Stored reports are still served; retry in a few seconds.',
    retryAfterSeconds: 5,
  },
  quota_unavailable: {
    status: 503,
    message: 'Quota service temporarily unavailable — fresh scans are paused; cached reports are still served.',
    retryAfterSeconds: 30,
  },
  capacity: {
    status: 503,
    message:
      'Fresh-scan capacity for today is exhausted for this kind of caller. Cached reports are still served; capacity resets at UTC midnight.',
    // Seconds until the next 00:00 UTC: here, 5 h 12 min.
    retryAfterSeconds: 18_720,
  },
  disabled: { status: 503, message: 'ThunderCheck is temporarily unavailable.', retryAfterSeconds: 600 },
  emergency: {
    status: 503,
    message: 'Platform under emergency maintenance. API operations are temporarily suspended.',
    retryAfterSeconds: 60,
  },
  scan_failed: { status: 500, message: 'Could not complete the security scan. Please try again.', retryAfterSeconds: null },
  internal_error: {
    status: 500,
    message: "Something went wrong on our side. Please try again; if it keeps happening, contact support with this answer's X-Request-Id.",
    retryAfterSeconds: null,
  },
} as const;

export type RefusalCode = keyof typeof REFUSALS;

/** A refusal as the API answers it: the v1 envelope, with the wait also sent as Retry-After. */
export function refusal(code: RefusalCode): Response {
  const { status, message, retryAfterSeconds } = REFUSALS[code];
  return retryAfterSeconds === null
    ? json(status, { success: false, error: code, message })
    : json(status, { success: false, error: code, message, retryAfterSeconds }, { 'Retry-After': String(retryAfterSeconds) });
}

/** The site-wide answer to a region where the service is not offered (ThunderLaunch's src/proxy.ts). */
export function geoRestricted(): Response {
  return json(451, { success: false, error: { code: 'GEO_RESTRICTED', message: 'This service is not available in your region.' } });
}

/** A fetch stub that records every call and answers through `route`. */
export function stubFetch(route: Route): { fetch: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchStub = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    calls.push({ url, headers, init });
    return route(url, init);
  }) as typeof fetch;
  return { fetch: fetchStub, calls };
}
