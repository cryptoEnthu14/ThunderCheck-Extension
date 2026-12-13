import { describe, expect, it } from 'vitest';
import { createCache, summaryTtlSeconds } from '../../src/background/cache';
import { parsePair, parseSummary } from '../../src/background/parse';
import type { ResultSummary } from '../../src/shared/types';
import { BONK, USDC, memoryArea, summaryData } from './helpers';

describe('parseSummary', () => {
  it('keeps the fields the display needs and drops the raw verdict', () => {
    const summary = parseSummary(summaryData());
    expect(summary).not.toBeNull();
    expect(summary).not.toHaveProperty('verdict');
    expect(summary?.verdictLabel).toBe('No major flags found');
    expect(summary?.topRisks).toEqual([
      { check: 'Holder Concentration', status: 'warn', severity: 'medium' },
      { check: 'Update Authority / Mutable Metadata', status: 'warn', severity: 'low' },
    ]);
    expect(summary?.launchUrl).toBe('https://thunderlaunch.fun/launch?utm_source=extension');
  });
  it('rejects answers missing what must be shown', () => {
    expect(parseSummary(null)).toBeNull();
    expect(parseSummary(summaryData({ verdictLabel: '' }))).toBeNull();
    expect(parseSummary(summaryData({ verdictLabel: undefined }))).toBeNull();
    expect(parseSummary(summaryData({ safetyScore: 'high' }))).toBeNull();
    expect(parseSummary(summaryData({ scannedAt: 'yesterday' }))).toBeNull();
    expect(parseSummary(summaryData({ mint: 'nope' }))).toBeNull();
  });
  it('clamps the score and caps strings', () => {
    const summary = parseSummary(summaryData({ safetyScore: 140.6, token: { name: 'x'.repeat(500), symbol: null } }));
    expect(summary?.safetyScore).toBe(100);
    expect(summary?.tokenName).toHaveLength(48);
    expect(summary?.tokenSymbol).toBeNull();
  });
  it('drops links that are not https on an allowed host', () => {
    const summary = parseSummary(
      summaryData({ reportUrl: 'javascript:alert(1)', launchUrl: 'https://evil.example/launch' })
    );
    expect(summary?.reportUrl).toBeNull();
    expect(summary?.launchUrl).toBeNull();
    expect(parseSummary(summaryData({ launchUrl: null }))?.launchUrl).toBeNull();
  });
  it('filters malformed risks and gaps', () => {
    const summary = parseSummary(
      summaryData({
        topRisks: [
          { check: 'A', status: 'fail' },
          { check: 'C', status: 'warn', severity: 'catastrophic' },
          { check: 'D', status: 'warn', severity: 'critical' },
          { check: '', status: 'warn' },
          { check: 'B', status: 'pass' },
          'x',
          null,
        ],
        dataGaps: ['market', 3, null, 'holders'],
        riskCount: 0,
      })
    );
    // A missing or unknown severity is kept as null (the dot then shows a plain warning).
    expect(summary?.topRisks).toEqual([
      { check: 'A', status: 'fail', severity: null },
      { check: 'C', status: 'warn', severity: null },
      { check: 'D', status: 'warn', severity: 'critical' },
    ]);
    expect(summary?.dataGaps).toEqual(['market', 'holders']);
    expect(summary?.riskCount).toBe(3);
  });
});

describe('parsePair', () => {
  it('needs a real mint', () => {
    expect(parsePair({ address: 'x', mint: BONK, kind: 'pair' })).toEqual({ mint: BONK });
    expect(parsePair({ mint: 'nope' })).toBeNull();
    expect(parsePair(null)).toBeNull();
  });
});

function summaryAt(nowMs: number, ageSeconds: number, maxAgeSeconds: number, mint = BONK): ResultSummary {
  const summary = parseSummary(
    summaryData({ mint, ageSeconds, maxAgeSeconds, scannedAt: new Date(nowMs - ageSeconds * 1000).toISOString() })
  );
  if (!summary) throw new Error('fixture');
  return summary;
}

describe('summaryTtlSeconds', () => {
  const now = Date.parse('2026-11-13T12:00:00Z');
  it('is what is left of the freshness limit, at most 60 s', () => {
    expect(summaryTtlSeconds(summaryAt(now, 212, 600), now)).toBe(60);
    expect(summaryTtlSeconds(summaryAt(now, 50, 60), now)).toBe(10);
    expect(summaryTtlSeconds(summaryAt(now, 590, 600), now)).toBe(10);
    expect(summaryTtlSeconds(summaryAt(now, 60, 60), now)).toBe(0);
    expect(summaryTtlSeconds(summaryAt(now, 700, 600), now)).toBe(0);
  });
  it('uses the older of ageSeconds and the scan time (a CDN may have held the answer)', () => {
    const summary = { ...summaryAt(now, 40, 60), ageSeconds: 10 };
    expect(summaryTtlSeconds(summary, now)).toBe(20);
  });
});

describe('cache', () => {
  it('serves a result until its time is up, then forgets it', async () => {
    let now = Date.parse('2026-11-13T12:00:00Z');
    const session = memoryArea();
    const cache = createCache(session, () => now);
    await cache.putSummary(summaryAt(now, 50, 60));
    expect((await cache.getSummary(BONK))?.mint).toBe(BONK);
    now += 9_000;
    expect(await cache.getSummary(BONK)).not.toBeNull();
    now += 1_001;
    expect(await cache.getSummary(BONK)).toBeNull();
    expect(session.dump()).toEqual({});
  });
  it('does not store a result that is already past its limit', async () => {
    const now = Date.parse('2026-11-13T12:00:00Z');
    const cache = createCache(memoryArea(), () => now);
    await cache.putSummary(summaryAt(now, 60, 60));
    expect(await cache.getSummary(BONK)).toBeNull();
  });
  it('remembers "not stored" for 10 s, and a result replaces it', async () => {
    let now = 1_000_000;
    const cache = createCache(memoryArea(), () => now);
    await cache.putNotCached(BONK);
    expect(await cache.isNotCached(BONK)).toBe(true);
    now += 10_001;
    expect(await cache.isNotCached(BONK)).toBe(false);
    await cache.putNotCached(BONK);
    await cache.putSummary(summaryAt(now, 0, 600));
    expect(await cache.isNotCached(BONK)).toBe(false);
  });
  it('keeps pair answers and remembers unknown pairs for 5 minutes', async () => {
    let now = 1_000_000;
    const cache = createCache(memoryArea(), () => now);
    await cache.putPair('abc', BONK);
    expect(await cache.getPair('abc')).toBe(BONK);
    expect(await cache.getPair('ABC')).toBeNull();
    await cache.putPairNotFound('zzz');
    now += 299_000;
    expect(await cache.isPairNotFound('zzz')).toBe(true);
    now += 2_000;
    expect(await cache.isPairNotFound('zzz')).toBe(false);
  });
  it('counts cooldowns down, with the code and message that started them', async () => {
    let now = 1_000_000;
    const cache = createCache(memoryArea(), () => now);
    expect(await cache.cooldown('summary')).toBeNull();
    await cache.setCooldown('summary', 20, { code: 'rate_limited', message: 'Slow down.' });
    expect(await cache.cooldown('summary')).toEqual({ seconds: 20, code: 'rate_limited', message: 'Slow down.' });
    now += 15_500;
    expect((await cache.cooldown('summary'))?.seconds).toBe(5);
    now += 5_000;
    expect(await cache.cooldown('summary')).toBeNull();
  });
  it('keeps at most 200 entries per kind, dropping the oldest', async () => {
    let now = 1_000_000;
    const session = memoryArea();
    const cache = createCache(session, () => now);
    for (let i = 0; i < 205; i += 1) {
      now += 1;
      await cache.putPair(`pair${i}`, USDC);
    }
    const keys = Object.keys(session.dump());
    expect(keys).toHaveLength(200);
    expect(keys).not.toContain('pair:pair0');
    expect(keys).toContain('pair:pair204');
  });
  it('tracks the per-tab dismissal', async () => {
    const cache = createCache(memoryArea(), () => 0);
    expect(await cache.isDismissed(7)).toBe(false);
    await cache.setDismissed(7, true);
    expect(await cache.isDismissed(7)).toBe(true);
    expect(await cache.isDismissed(8)).toBe(false);
    await cache.forgetTab(7);
    expect(await cache.isDismissed(7)).toBe(false);
  });
});
