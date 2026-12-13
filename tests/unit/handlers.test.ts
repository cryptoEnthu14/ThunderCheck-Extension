import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApi } from '../../src/background/api';
import { createCache } from '../../src/background/cache';
import { createConfigLoader } from '../../src/background/config';
import { createHandler } from '../../src/background/handlers';
import { SETTINGS_KEY } from '../../src/shared/settings';
import type { ResultResponse, StatusResponse } from '../../src/shared/types';
import { BONK, POOL, REFUSALS, USDC, geoRestricted, json, memoryArea, refusal, stubFetch, summaryData, type RefusalCode, type Route } from './helpers';

const CONFIG = { enabled: true, minClientVersion: '0.1.0', disabledSites: [], storeUrl: null, copy: {} };

/** Answers the three endpoints; `summary` decides the summary answer. */
function api(options: {
  config?: Record<string, unknown> | Response;
  summary?: (mint: string, cachedOnly: boolean) => Response;
  pair?: (address: string) => Response;
}): Route {
  return (url) => {
    const path = url.pathname;
    if (path === '/api/v1/thundercheck/extension/config') {
      return options.config instanceof Response ? options.config : json(200, { success: true, data: options.config ?? CONFIG });
    }
    const pair = /^\/api\/v1\/thundercheck\/pair\/([^/]+)$/.exec(path);
    if (pair) return options.pair ? options.pair(decodeURIComponent(pair[1])) : json(404, { success: false, error: 'not_found', message: 'This address is not a known trading pair or a token.' });
    const summary = /^\/api\/v1\/thundercheck\/([^/]+)\/summary$/.exec(path);
    if (summary && options.summary) return options.summary(decodeURIComponent(summary[1]), url.searchParams.get('cachedOnly') === 'true');
    return new Response('<!doctype html>404', { status: 404 });
  };
}

function setup(route: Route, shared?: { local: ReturnType<typeof memoryArea>; session: ReturnType<typeof memoryArea> }) {
  let now = Date.now();
  const { fetch, calls } = stubFetch(route);
  const local = shared?.local ?? memoryArea();
  const session = shared?.session ?? memoryArea();
  const apiClient = createApi({ fetch, apiBase: 'https://thunderlaunch.fun', version: '0.1.0' });
  const handle = createHandler({
    api: apiClient,
    cache: createCache(session, () => now),
    config: createConfigLoader({ api: apiClient, local, now: () => now }),
    local,
    version: '0.1.0',
  });
  const apiCalls = (kind: 'summary' | 'pair' | 'config') =>
    calls.filter((call) =>
      kind === 'summary' ? call.url.pathname.endsWith('/summary') : kind === 'pair' ? call.url.pathname.includes('/pair/') : call.url.pathname.endsWith('/config')
    );
  return {
    handle: (message: unknown, tabId: number | null = 1) => handle(message, { tabId }) as Promise<ResultResponse>,
    calls,
    apiCalls,
    local,
    session,
    advance: (ms: number) => (now += ms),
  };
}

const lookupMint = (mint: string, site = 'pumpfun') => ({ type: 'tc:lookup', site, address: mint, kind: 'mint' });
const stored = (mint: string) => json(200, { success: true, data: summaryData({ mint }) });
const notCached = () =>
  json(404, {
    success: false,
    error: 'not_cached',
    message: 'No recent scan is stored for this token. Call again without cachedOnly to scan it.',
  });
const notAMint = () => json(422, { success: false, error: 'not_a_mint', message: 'This address is not an SPL Token or Token-2022 mint.' });

afterEach(() => {
  vi.useRealTimers();
});

describe('automatic lookup', () => {
  it('asks only for the stored result, with the client tag and X-Client header', async () => {
    const t = setup(api({ summary: (mint) => stored(mint) }));
    const response = await t.handle(lookupMint(BONK));
    expect(response.status).toBe('result');
    const [call] = t.apiCalls('summary');
    expect(call.url.searchParams.get('cachedOnly')).toBe('true');
    expect(call.url.searchParams.get('client')).toBe('extension');
    for (const c of t.calls) {
      expect(c.headers['x-client']).toBe('thundercheck-extension/0.1.0');
      expect(c.init.credentials).toBe('omit');
      expect(c.init.redirect).toBe('error');
      expect(c.url.origin).toBe('https://thunderlaunch.fun');
    }
  });

  it('serves a repeat from the worker cache', async () => {
    const t = setup(api({ summary: (mint) => stored(mint) }));
    await t.handle(lookupMint(BONK));
    await t.handle(lookupMint(BONK));
    expect(t.apiCalls('summary')).toHaveLength(1);
    t.advance(61_000);
    await t.handle(lookupMint(BONK));
    expect(t.apiCalls('summary')).toHaveLength(2);
  });

  it('keeps results across a worker restart (state lives in storage)', async () => {
    const first = setup(api({ summary: (mint) => stored(mint) }));
    await first.handle(lookupMint(BONK));
    const second = setup(api({ summary: () => json(500, {}) }), { local: first.local, session: first.session });
    expect((await second.handle(lookupMint(BONK))).status).toBe('result');
    expect(second.calls).toHaveLength(0);
  });

  it('reports "not stored" without scanning, and remembers it briefly', async () => {
    const t = setup(api({ summary: () => notCached() }));
    expect(await t.handle(lookupMint(BONK))).toMatchObject({ status: 'not_cached', mint: BONK });
    await t.handle(lookupMint(BONK));
    expect(t.apiCalls('summary')).toHaveLength(1);
    expect(t.apiCalls('summary').every((c) => c.url.searchParams.get('cachedOnly') === 'true')).toBe(true);
  });

  it('collapses concurrent lookups of the same token into one call', async () => {
    const t = setup(api({ summary: (mint) => stored(mint) }));
    await Promise.all([t.handle(lookupMint(BONK)), t.handle(lookupMint(BONK)), t.handle(lookupMint(BONK))]);
    expect(t.apiCalls('summary')).toHaveLength(1);
  });

  it('resolves a pair first, then asks for the stored result of its mint; both are cached', async () => {
    const lowerPool = POOL.toLowerCase();
    const t = setup(
      api({
        pair: (address) => json(200, { success: true, data: { address, mint: BONK, kind: 'pair' } }),
        summary: (mint) => stored(mint),
      })
    );
    const response = await t.handle({ type: 'tc:lookup', site: 'dexscreener', address: lowerPool, kind: 'pair' });
    expect(response.status).toBe('result');
    expect(t.apiCalls('pair')[0].url.pathname).toBe(`/api/v1/thundercheck/pair/${lowerPool}`);
    expect(t.apiCalls('summary')[0].url.pathname).toBe(`/api/v1/thundercheck/${BONK}/summary`);
    t.advance(120_000);
    await t.handle({ type: 'tc:lookup', site: 'dexscreener', address: lowerPool, kind: 'pair' });
    expect(t.apiCalls('pair')).toHaveLength(1);
    expect(t.apiCalls('summary')).toHaveLength(2);
  });

  it('says it could not identify the token when the pair is unknown', async () => {
    const t = setup(api({ pair: () => json(404, { success: false, error: 'not_found', message: 'This address is not a known trading pair or a token.' }) }));
    const response = await t.handle({ type: 'tc:lookup', site: 'axiom', address: POOL, kind: 'pair' });
    expect(response.status).toBe('unresolved');
    await t.handle({ type: 'tc:lookup', site: 'axiom', address: POOL, kind: 'pair' });
    expect(t.apiCalls('pair')).toHaveLength(1);
    expect(t.apiCalls('summary')).toHaveLength(0);
  });

  it('treats an HTML 404 from the pair endpoint as an error, not "unknown pair"', async () => {
    const t = setup(api({ pair: () => new Response('<html>404</html>', { status: 404 }) }));
    const response = await t.handle({ type: 'tc:lookup', site: 'photon', address: POOL, kind: 'pair' });
    expect(response).toMatchObject({ status: 'error', code: 'bad_response' });
  });
});

describe('fresh scans (user click)', () => {
  it('calls without cachedOnly and caches the result for the next lookup', async () => {
    const t = setup(api({ summary: (mint, cachedOnly) => (cachedOnly ? notCached() : stored(mint)) }));
    expect((await t.handle(lookupMint(BONK))).status).toBe('not_cached');
    const scanned = await t.handle({ type: 'tc:scan', mint: BONK, site: 'pumpfun' });
    expect(scanned.status).toBe('result');
    const scanCall = t.apiCalls('summary')[1];
    expect(scanCall.url.searchParams.has('cachedOnly')).toBe(false);
    expect(scanCall.url.searchParams.get('client')).toBe('extension');
    expect((await t.handle(lookupMint(BONK))).status).toBe('result');
    expect(t.apiCalls('summary')).toHaveLength(2);
  });

  it('popup address scan: falls back to the pair lookup for a pool address', async () => {
    const t = setup(
      api({
        summary: (mint) => (mint === POOL ? notAMint() : stored(mint)),
        pair: () => json(200, { success: true, data: { address: POOL, mint: BONK, kind: 'pair' } }),
      })
    );
    const response = await t.handle({ type: 'tc:scanAddress', address: ` ${POOL} ` }, null);
    expect(response).toMatchObject({ status: 'result', summary: { mint: BONK } });
  });

  it('popup address scan: a lower-cased address goes to the pair lookup', async () => {
    const t = setup(
      api({
        summary: (mint) => stored(mint),
        pair: () => json(200, { success: true, data: { address: 'x', mint: USDC, kind: 'token' } }),
      })
    );
    const response = await t.handle({ type: 'tc:scanAddress', address: BONK.toLowerCase() }, null);
    expect(response).toMatchObject({ status: 'result', summary: { mint: USDC } });
  });

  it('popup address scan: rejects what is not an address, without a call', async () => {
    const t = setup(api({}));
    expect(await t.handle({ type: 'tc:scanAddress', address: 'hello' }, null)).toMatchObject({ status: 'error', code: 'invalid_address' });
    expect(t.apiCalls('summary')).toHaveLength(0);
  });

  it('shows the API message for an address that is not a token', async () => {
    const t = setup(api({ summary: () => notAMint() }));
    expect(await t.handle({ type: 'tc:scan', mint: USDC, site: null }, null)).toMatchObject({
      status: 'error',
      code: 'not_a_mint',
      message: 'This address is not an SPL Token or Token-2022 mint.',
    });
  });
});

describe('remote controls and settings', () => {
  it('off-switch: nothing but the config call, and the paused notice', async () => {
    const t = setup(api({ config: { ...CONFIG, enabled: false, copy: { pausedNotice: 'Paused for maintenance.' } }, summary: (m) => stored(m) }));
    expect(await t.handle(lookupMint(BONK))).toEqual({ status: 'gated', gate: { state: 'paused', notice: 'Paused for maintenance.' } });
    expect(await t.handle({ type: 'tc:scan', mint: BONK, site: null }, null)).toMatchObject({ status: 'gated' });
    expect(await t.handle({ type: 'tc:scanAddress', address: BONK }, null)).toMatchObject({ status: 'gated' });
    expect(t.apiCalls('summary')).toHaveLength(0);
    expect(t.apiCalls('pair')).toHaveLength(0);
  });

  it('minimum version: update notice and no scan calls', async () => {
    const t = setup(
      api({
        config: { ...CONFIG, minClientVersion: '0.2.0', storeUrl: 'https://chromewebstore.google.com/detail/x' },
        summary: (m) => stored(m),
      })
    );
    expect(await t.handle(lookupMint(BONK))).toEqual({
      status: 'gated',
      gate: {
        state: 'update',
        notice: 'This version of ThunderCheck is out of date. Update the extension to keep using it.',
        storeUrl: 'https://chromewebstore.google.com/detail/x',
      },
    });
    expect(await t.handle({ type: 'tc:scan', mint: BONK, site: 'pumpfun' })).toMatchObject({ status: 'gated' });
    expect(t.apiCalls('summary')).toHaveLength(0);
  });

  it('disabledSites switches off one site only', async () => {
    const t = setup(api({ config: { ...CONFIG, disabledSites: ['gmgn'] }, summary: (m) => stored(m) }));
    expect(await t.handle(lookupMint(BONK, 'gmgn'))).toEqual({ status: 'gated', gate: { state: 'site_disabled' } });
    expect((await t.handle(lookupMint(BONK, 'birdeye'))).status).toBe('result');
  });

  it("the user's per-site switch", async () => {
    const t = setup(api({ summary: (m) => stored(m) }));
    await t.local.set({ [SETTINGS_KEY]: { sites: { pumpfun: false } } });
    expect(await t.handle(lookupMint(BONK, 'pumpfun'))).toEqual({ status: 'gated', gate: { state: 'user_off' } });
    expect((await t.handle(lookupMint(BONK, 'gmgn'))).status).toBe('result');
    expect(t.apiCalls('summary')).toHaveLength(1);
  });

  it('config endpoint missing (404): built-in defaults, lookups still work', async () => {
    const t = setup(api({ config: new Response('<html>404</html>', { status: 404 }), summary: (m) => stored(m) }));
    expect((await t.handle(lookupMint(BONK))).status).toBe('result');
  });

  it('status for the popup', async () => {
    const t = setup(api({ config: { ...CONFIG, disabledSites: ['photon'] } }));
    const status = (await t.handle({ type: 'tc:status' }, null)) as unknown as StatusResponse;
    expect(status.version).toBe('0.1.0');
    expect(status.gate).toEqual({ state: 'ok' });
    expect(status.config.disabledSites).toEqual(['photon']);
  });
});

describe('failures', () => {
  it('honours retryAfterSeconds on 429 without touching the network', async () => {
    const t = setup(api({ summary: () => refusal('rate_limited') }));
    expect(await t.handle(lookupMint(BONK))).toMatchObject({
      status: 'error',
      code: 'rate_limited',
      message: REFUSALS.rate_limited.message,
      retryAfterSeconds: 20,
    });
    expect(await t.handle(lookupMint(USDC))).toMatchObject({ status: 'error', code: 'rate_limited', retryAfterSeconds: 20 });
    expect(await t.handle({ type: 'tc:scan', mint: USDC, site: null })).toMatchObject({ code: 'rate_limited' });
    expect(t.apiCalls('summary')).toHaveLength(1);
    t.advance(20_001);
    await t.handle(lookupMint(USDC));
    expect(t.apiCalls('summary')).toHaveLength(2);
  });

  it('uses the Retry-After header when the body has no retryAfterSeconds', async () => {
    const t = setup(api({ summary: () => json(429, { success: false, error: 'rate_limited' }, { 'Retry-After': '7' }) }));
    expect(await t.handle(lookupMint(BONK))).toMatchObject({ retryAfterSeconds: 7 });
  });

  it('scan_in_progress pauses that token only', async () => {
    const t = setup(
      api({
        summary: (mint, cachedOnly) =>
          mint === BONK && !cachedOnly
            ? refusal('scan_in_progress')
            : stored(mint),
      })
    );
    expect(await t.handle({ type: 'tc:scan', mint: BONK, site: null })).toMatchObject({ code: 'scan_in_progress', retryAfterSeconds: 5 });
    // Asked again during the wait: the same answer, from the worker, without a call.
    expect(await t.handle({ type: 'tc:scan', mint: BONK, site: null })).toMatchObject({
      code: 'scan_in_progress',
      message: REFUSALS.scan_in_progress.message,
      retryAfterSeconds: 5,
    });
    expect((await t.handle({ type: 'tc:scan', mint: USDC, site: null })).status).toBe('result');
    expect(t.apiCalls('summary')).toHaveLength(2);
  });

  it('shows every refusal of a scan with the API message as is and the wait it gives (never clamped)', async () => {
    const codes: RefusalCode[] = ['paused', 'busy', 'quota_unavailable', 'capacity', 'disabled', 'emergency', 'scan_failed', 'internal_error'];
    for (const code of codes) {
      const t = setup(api({ summary: (_mint, cachedOnly) => (cachedOnly ? notCached() : refusal(code)) }));
      expect(await t.handle({ type: 'tc:scan', mint: BONK, site: null })).toEqual({
        status: 'error',
        code,
        message: REFUSALS[code].message,
        retryAfterSeconds: REFUSALS[code].retryAfterSeconds,
        mint: BONK,
      });
    }
  });

  it('takes the wait from the Retry-After header when the body has none', async () => {
    const t = setup(api({ summary: () => json(503, { success: false, error: 'capacity', message: 'Full.' }, { 'Retry-After': '40000' }) }));
    expect(await t.handle({ type: 'tc:scan', mint: BONK, site: null })).toMatchObject({ code: 'capacity', retryAfterSeconds: 40_000 });
  });

  it('paused / capacity / busy / quota_unavailable hold every scan until the wait passes; stored results still load', async () => {
    for (const code of ['paused', 'capacity', 'busy', 'quota_unavailable'] as const) {
      const t = setup(api({ summary: (mint, cachedOnly) => (cachedOnly ? stored(mint) : refusal(code)) }));
      expect(await t.handle({ type: 'tc:scan', mint: BONK, site: null })).toMatchObject({ code });
      expect(await t.handle({ type: 'tc:scan', mint: USDC, site: null })).toMatchObject({
        code,
        message: REFUSALS[code].message,
        retryAfterSeconds: REFUSALS[code].retryAfterSeconds,
      });
      expect((await t.handle(lookupMint(USDC))).status).toBe('result');
      expect(t.apiCalls('summary').filter((call) => !call.url.searchParams.has('cachedOnly'))).toHaveLength(1);
      t.advance((REFUSALS[code].retryAfterSeconds ?? 0) * 1000 + 1);
      await t.handle({ type: 'tc:scan', mint: USDC, site: null });
      expect(t.apiCalls('summary').filter((call) => !call.url.searchParams.has('cachedOnly'))).toHaveLength(2);
    }
  });

  it('a paused scan does not ask for the last stored report (no allowStale), on any call', async () => {
    const t = setup(api({ summary: (_mint, cachedOnly) => (cachedOnly ? notCached() : refusal('paused')) }));
    await t.handle(lookupMint(BONK));
    await t.handle({ type: 'tc:scan', mint: BONK, site: null });
    await t.handle({ type: 'tc:scanAddress', address: USDC }, null);
    expect(t.apiCalls('summary').length).toBeGreaterThan(1);
    for (const call of t.apiCalls('summary')) expect(call.url.searchParams.has('allowStale')).toBe(false);
  });

  it('a 451 (region not served): the API message, no Retry, and no call of any kind for an hour', async () => {
    const t = setup(api({ summary: () => geoRestricted(), pair: () => geoRestricted() }));
    const region = { status: 'gated', gate: { state: 'region', notice: 'This service is not available in your region.' } };
    expect(await t.handle(lookupMint(BONK))).toEqual(region);
    const callsAfterFirst = t.calls.length;
    expect(await t.handle(lookupMint(USDC))).toEqual(region);
    expect(await t.handle({ type: 'tc:scan', mint: USDC, site: 'pumpfun' })).toEqual(region);
    expect(await t.handle({ type: 'tc:scanAddress', address: USDC }, null)).toEqual(region);
    expect(await t.handle({ type: 'tc:lookup', site: 'axiom', address: POOL, kind: 'pair' })).toEqual(region);
    expect(((await t.handle({ type: 'tc:status' }, null)) as unknown as StatusResponse).gate).toEqual(region.gate);
    expect(t.calls).toHaveLength(callsAfterFirst);
    t.advance(3_600_001);
    await t.handle(lookupMint(USDC));
    expect(t.calls.length).toBeGreaterThan(callsAfterFirst);
  });

  it('a 451 leaves sites the user or the admin switched off silent: no region message there, no call', async () => {
    const t = setup(api({ config: { ...CONFIG, disabledSites: ['gmgn'] }, summary: () => geoRestricted() }));
    expect(await t.handle(lookupMint(BONK, 'birdeye'))).toMatchObject({ status: 'gated', gate: { state: 'region' } });
    await t.local.set({ [SETTINGS_KEY]: { sites: { pumpfun: false } } });
    const calls = t.calls.length;
    expect(await t.handle(lookupMint(BONK, 'pumpfun'))).toEqual({ status: 'gated', gate: { state: 'user_off' } });
    expect(await t.handle(lookupMint(BONK, 'gmgn'))).toEqual({ status: 'gated', gate: { state: 'site_disabled' } });
    expect(t.calls).toHaveLength(calls);
  });

  it('a 451 on the config call gates before any summary call', async () => {
    const t = setup(api({ config: geoRestricted(), summary: (mint) => stored(mint) }));
    expect(await t.handle(lookupMint(BONK))).toMatchObject({ status: 'gated', gate: { state: 'region' } });
    expect(t.apiCalls('summary')).toHaveLength(0);
  });

  it('a 451 without a readable body is still the region answer', async () => {
    const t = setup(api({ summary: () => new Response('<html>Unavailable For Legal Reasons</html>', { status: 451 }) }));
    expect(await t.handle(lookupMint(BONK))).toEqual({
      status: 'gated',
      gate: { state: 'region', notice: 'This service is not available in your region.' },
    });
  });

  it('offline', async () => {
    const t = setup(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(await t.handle(lookupMint(BONK))).toMatchObject({ status: 'error', code: 'network' });
  });

  it('a 200 that is not JSON, or not the expected shape', async () => {
    let t = setup(api({ summary: () => new Response('<html>ok</html>', { status: 200 }) }));
    expect(await t.handle(lookupMint(BONK))).toMatchObject({ status: 'error', code: 'bad_response' });
    t = setup(api({ summary: () => json(200, { success: true, data: { mint: BONK } }) }));
    expect(await t.handle(lookupMint(BONK))).toMatchObject({ status: 'error', code: 'bad_response' });
    t = setup(api({ summary: () => json(200, { success: true, data: summaryData({ mint: USDC }) }) }));
    expect(await t.handle(lookupMint(BONK))).toMatchObject({ status: 'error', code: 'bad_response' });
  });

  it('times out a stored-result call after 8 s and a scan after 30 s (the API answers within 25 s)', async () => {
    vi.useFakeTimers({ now: Date.now(), toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const hang: Route = (url, init) =>
      url.pathname.endsWith('/config')
        ? json(200, { success: true, data: CONFIG })
        : new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    const t = setup(hang);

    const lookup = t.handle(lookupMint(BONK));
    await vi.advanceTimersByTimeAsync(7_999);
    let settled = false;
    void lookup.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await lookup).toMatchObject({ status: 'error', code: 'timeout' });

    const scan = t.handle({ type: 'tc:scan', mint: USDC, site: null });
    await vi.advanceTimersByTimeAsync(29_999);
    settled = false;
    void scan.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await scan).toMatchObject({ status: 'error', code: 'timeout' });
  });
});

describe('message checking and tab state', () => {
  it('ignores unknown or malformed messages without any call', async () => {
    const t = setup(api({ summary: (m) => stored(m) }));
    for (const message of [
      null,
      'tc:lookup',
      { type: 'nope' },
      { type: 'tc:lookup', site: 'evil', address: BONK, kind: 'mint' },
      { type: 'tc:lookup', site: 'pumpfun', address: 'x', kind: 'mint' },
      { type: 'tc:lookup', site: 'pumpfun', address: BONK.toLowerCase(), kind: 'mint' },
      { type: 'tc:lookup', site: 'pumpfun', address: BONK, kind: 'wallet' },
      { type: 'tc:scan', mint: 'x', site: null },
      { type: 'tc:scan', mint: BONK, site: 'evil' },
      { type: 'tc:scanAddress', address: 'x'.repeat(101) },
      { type: 'tc:setDismissed', dismissed: 'yes' },
    ]) {
      expect(await t.handle(message)).toBeUndefined();
    }
    expect(t.calls).toHaveLength(0);
  });

  it('remembers a dismissal per tab', async () => {
    const t = setup(api({}));
    expect(await t.handle({ type: 'tc:getDismissed' }, 3)).toEqual({ dismissed: false, address: null });
    await t.handle({ type: 'tc:setDismissed', dismissed: true }, 3);
    expect(await t.handle({ type: 'tc:getDismissed' }, 3)).toEqual({ dismissed: true, address: null });
    expect(await t.handle({ type: 'tc:getDismissed' }, 4)).toEqual({ dismissed: false, address: null });
    await t.handle({ type: 'tc:setDismissed', dismissed: false }, 3);
    expect(await t.handle({ type: 'tc:getDismissed' }, 3)).toEqual({ dismissed: false, address: null });
    // The token the badge was closed on is remembered with it.
    await t.handle({ type: 'tc:setDismissed', dismissed: true, address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' }, 3);
    expect(await t.handle({ type: 'tc:getDismissed' }, 3)).toEqual({
      dismissed: true,
      address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    });
  });
});
