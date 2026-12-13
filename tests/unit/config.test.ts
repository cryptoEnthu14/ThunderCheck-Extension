import { describe, expect, it } from 'vitest';
import { createApi } from '../../src/background/api';
import { DEFAULT_CONFIG, createConfigLoader, parseConfig } from '../../src/background/config';
import { CONFIG_KEY } from '../../src/shared/constants';
import { geoRestricted, json, memoryArea, stubFetch } from './helpers';

const REMOTE = {
  enabled: true,
  minClientVersion: '0.1.0',
  disabledSites: ['axiom', 'not-a-site'],
  storeUrl: 'https://chromewebstore.google.com/detail/thundercheck/abc',
  copy: {
    disclaimer: 'Not financial advice. Not an endorsement. Always DYOR.',
    pausedNotice: 'Paused.',
    updateNotice: 'Please update.',
  },
};

function setup(route: Parameters<typeof stubFetch>[0]) {
  let now = Date.parse('2026-11-13T12:00:00Z');
  const { fetch, calls } = stubFetch(route);
  const local = memoryArea();
  const api = createApi({ fetch, apiBase: 'https://thunderlaunch.fun', version: '0.1.0' });
  const loader = createConfigLoader({ api, local, now: () => now });
  return { loader, calls, local, advance: (ms: number) => (now += ms) };
}

describe('parseConfig', () => {
  it('cleans the remote config', () => {
    expect(parseConfig(REMOTE)).toEqual({
      enabled: true,
      minClientVersion: '0.1.0',
      disabledSites: ['axiom'],
      storeUrl: 'https://chromewebstore.google.com/detail/thundercheck/abc',
      copy: { disclaimer: 'Not financial advice. Not an endorsement. Always DYOR.', pausedNotice: 'Paused.', updateNotice: 'Please update.' },
    });
  });
  it('is not a config without a boolean `enabled`', () => {
    expect(parseConfig({ ...REMOTE, enabled: 'yes' })).toBeNull();
    expect(parseConfig(null)).toBeNull();
    expect(parseConfig('enabled')).toBeNull();
  });
  it('has the config endpoint\'s notices built in', () => {
    expect(DEFAULT_CONFIG.copy).toEqual({
      disclaimer: 'Automated on-chain scan. Not financial advice. Not an endorsement of any token.',
      pausedNotice: 'ThunderCheck scans are paused for maintenance. Please try again later.',
      updateNotice: 'This version of ThunderCheck is out of date. Update the extension to keep using it.',
    });
  });
  it('falls back field by field', () => {
    const config = parseConfig({ enabled: false, minClientVersion: 'latest', disabledSites: 'all', storeUrl: 'http://evil.example', copy: { disclaimer: 'Buy now', pausedNotice: '' } });
    expect(config).toEqual({ ...DEFAULT_CONFIG, enabled: false });
  });
});

describe('config loader', () => {
  it('fetches, stores, and reuses the config for an hour', async () => {
    const { loader, calls, local, advance } = setup(() => json(200, { success: true, data: REMOTE }));
    expect((await loader.get()).disabledSites).toEqual(['axiom']);
    expect(calls).toHaveLength(1);
    expect(calls[0].url.pathname).toBe('/api/v1/thundercheck/extension/config');
    expect(calls[0].headers['x-client']).toBe('thundercheck-extension/0.1.0');
    expect(local.dump()[CONFIG_KEY]).toBeTruthy();

    advance(59 * 60_000);
    await loader.get();
    expect(calls).toHaveLength(1);
    advance(60_001);
    await loader.get();
    expect(calls).toHaveLength(2);
  });

  it('uses the last stored copy when a later fetch fails, however old', async () => {
    let up = true;
    const { loader, calls, advance } = setup(() => (up ? json(200, { success: true, data: { ...REMOTE, enabled: false } }) : json(500, { success: false, error: 'boom' })));
    expect((await loader.get()).enabled).toBe(false);
    up = false;
    advance(5 * 3_600_000);
    expect((await loader.get()).enabled).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it('uses the built-in defaults when there never was a config', async () => {
    const { loader } = setup(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(await loader.get()).toEqual(DEFAULT_CONFIG);
  });

  it('treats a 404 (endpoint not deployed: an HTML page) as "cannot be fetched"', async () => {
    const { loader } = setup(() => new Response('<!doctype html><title>404</title>', { status: 404, headers: { 'content-type': 'text/html' } }));
    expect(await loader.get()).toEqual(DEFAULT_CONFIG);
  });

  it('treats a JSON 404 and an unreadable 200 the same way', async () => {
    expect(await setup(() => json(404, { success: false, error: 'not_found' })).loader.get()).toEqual(DEFAULT_CONFIG);
    expect(await setup(() => json(200, { success: true, data: { enabled: 'maybe' } })).loader.get()).toEqual(DEFAULT_CONFIG);
    expect(await setup(() => new Response('not json', { status: 200 })).loader.get()).toEqual(DEFAULT_CONFIG);
  });

  it('waits 5 minutes after a failed fetch before trying again', async () => {
    const { loader, calls, advance } = setup(() => json(503, { success: false, error: 'disabled' }));
    await loader.get();
    await loader.get();
    expect(calls).toHaveLength(1);
    advance(5 * 60_000 + 1);
    await loader.get();
    expect(calls).toHaveLength(2);
  });

  it('a 451 (region not served): defaults, the API message, and no call for an hour', async () => {
    const { loader, calls, advance } = setup(() => geoRestricted());
    expect(await loader.get()).toEqual(DEFAULT_CONFIG);
    expect(await loader.regionNotice()).toBe('This service is not available in your region.');
    advance(59 * 60_000);
    await loader.get();
    expect(await loader.regionNotice()).not.toBeNull();
    expect(calls).toHaveLength(1);
    advance(60_001);
    expect(await loader.regionNotice()).toBeNull();
    await loader.get();
    expect(calls).toHaveLength(2);
  });

  it('a 451 from another call blocks the config fetch too, and keeps the stored config', async () => {
    const { loader, calls, advance } = setup(() => json(200, { success: true, data: { ...REMOTE, disabledSites: ['gmgn'] } }));
    await loader.get();
    await loader.blockRegion('Not here.');
    advance(2 * 3_600_000 - 1);
    expect(await loader.regionNotice()).toBeNull();
    await loader.blockRegion('Not here.');
    advance(3_600_000 - 1);
    expect((await loader.get()).disabledSites).toEqual(['gmgn']);
    expect(await loader.regionNotice()).toBe('Not here.');
    expect(calls).toHaveLength(1);
  });

  it('makes one request for concurrent callers', async () => {
    const { loader, calls } = setup(() => json(200, { success: true, data: REMOTE }));
    await Promise.all([loader.get(), loader.get(), loader.get()]);
    expect(calls).toHaveLength(1);
  });

  it('survives a worker restart (state is in storage, not memory)', async () => {
    const first = setup(() => json(200, { success: true, data: { ...REMOTE, enabled: false } }));
    await first.loader.get();
    const { fetch, calls } = stubFetch(() => json(500, {}));
    const api = createApi({ fetch, apiBase: 'https://thunderlaunch.fun', version: '0.1.0' });
    const restarted = createConfigLoader({ api, local: first.local, now: () => Date.parse('2026-11-13T12:10:00Z') });
    expect((await restarted.get()).enabled).toBe(false);
    expect(calls).toHaveLength(0);
  });
});
