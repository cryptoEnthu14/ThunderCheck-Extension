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
    reportUrl: `https://thunderlaunch.fun/thundercheck/${BONK}?utm_source=extension`,
    imageUrl: `https://thunderlaunch.fun/api/og/thundercheck/${BONK}`,
    launchUrl: 'https://thunderlaunch.fun/launch?utm_source=extension',
    text: { short: '$BONK: No major flags found', telegramHtml: '<b>$BONK</b>' },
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
