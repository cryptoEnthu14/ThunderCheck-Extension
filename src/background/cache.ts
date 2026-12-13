/**
 * The worker's short-lived memory, in `chrome.storage.session`: it survives
 * the worker being stopped and restarted, is never written to disk, and is
 * gone when the browser closes (so no record of viewed tokens is kept).
 */

import {
  NOT_CACHED_CACHE_SECONDS,
  PAIR_NOT_FOUND_CACHE_SECONDS,
  SUMMARY_CACHE_MAX_SECONDS,
} from '../shared/constants';
import { resultAgeSeconds } from '../shared/format';
import type { KeyValueArea } from '../shared/storage';
import type { ResultSummary } from '../shared/types';
import { parseSummary } from './parse';

/** Entries kept per kind before the oldest are dropped. */
const MAX_ENTRIES = 200;

const KEY = {
  summary: (mint: string) => `sum:${mint}`,
  notCached: (mint: string) => `nc:${mint}`,
  pair: (address: string) => `pair:${address}`,
  pairNotFound: (address: string) => `pnf:${address}`,
  cooldown: (scope: string) => `cd:${scope}`,
  dismissed: (tabId: number) => `dismissed:${tabId}`,
};

/**
 * How long the worker may keep a result: what is left of its freshness limit
 * (by the API's `ageSeconds` and by the scan time, whichever is older), never
 * more than 60 s.
 */
export function summaryTtlSeconds(summary: ResultSummary, nowMs: number): number {
  const age = Math.max(summary.ageSeconds, resultAgeSeconds(summary, nowMs));
  return Math.max(0, Math.min(SUMMARY_CACHE_MAX_SECONDS, Math.floor(summary.maxAgeSeconds - age)));
}

/** A wait the API asked for: no call in its scope until it has passed. */
export interface Cooldown {
  /** Seconds left (at least 1). */
  seconds: number;
  /** The API's code and message for the answer that started it. */
  code: string;
  message: string;
}

const COOLDOWN_FALLBACK = { code: 'rate_limited', message: 'Too many requests right now. Try again shortly.' };

export interface Cache {
  getSummary(mint: string): Promise<ResultSummary | null>;
  putSummary(summary: ResultSummary): Promise<void>;
  isNotCached(mint: string): Promise<boolean>;
  putNotCached(mint: string): Promise<void>;
  getPair(address: string): Promise<string | null>;
  putPair(address: string, mint: string): Promise<void>;
  isPairNotFound(address: string): Promise<boolean>;
  putPairNotFound(address: string): Promise<void>;
  /** The wait still running in `scope`, or null when calls may be made. */
  cooldown(scope: string): Promise<Cooldown | null>;
  setCooldown(scope: string, seconds: number, reason: { code: string; message: string }): Promise<void>;
  isDismissed(tabId: number): Promise<boolean>;
  /** The token the badge was closed on in this tab, or null (not closed, or closed with no token named). */
  dismissedAddress(tabId: number): Promise<string | null>;
  setDismissed(tabId: number, dismissed: boolean, address?: string): Promise<void>;
  forgetTab(tabId: number): Promise<void>;
}

export function createCache(session: KeyValueArea, now: () => number): Cache {
  async function read(key: string): Promise<Record<string, unknown> | null> {
    const value = (await session.get(key))[key];
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  }

  /** An entry with `expiresAt` that has not passed; expired entries are removed. */
  async function readLive(key: string): Promise<Record<string, unknown> | null> {
    const entry = await read(key);
    if (!entry) return null;
    if (typeof entry.expiresAt !== 'number' || entry.expiresAt <= now()) {
      await session.remove(key);
      return null;
    }
    return entry;
  }

  async function prune(prefix: string): Promise<void> {
    const all = await session.get(null);
    const keys = Object.keys(all).filter((key) => key.startsWith(prefix));
    if (keys.length <= MAX_ENTRIES) return;
    const stamp = (key: string) => {
      const entry = all[key] as { storedAt?: unknown } | undefined;
      return typeof entry?.storedAt === 'number' ? entry.storedAt : 0;
    };
    const oldest = keys.sort((a, b) => stamp(a) - stamp(b)).slice(0, keys.length - MAX_ENTRIES);
    await session.remove(oldest);
  }

  async function putExpiring(key: string, seconds: number, extra: Record<string, unknown> = {}): Promise<void> {
    const storedAt = now();
    await session.set({ [key]: { ...extra, storedAt, expiresAt: storedAt + seconds * 1000 } });
  }

  return {
    async getSummary(mint) {
      const entry = await readLive(KEY.summary(mint));
      const summary = entry ? parseSummary(entry.summary) : null;
      return summary && summary.mint === mint ? summary : null;
    },
    async putSummary(summary) {
      await session.remove(KEY.notCached(summary.mint));
      const ttl = summaryTtlSeconds(summary, now());
      if (ttl <= 0) {
        await session.remove(KEY.summary(summary.mint));
        return;
      }
      await putExpiring(KEY.summary(summary.mint), ttl, { summary });
      await prune('sum:');
    },
    async isNotCached(mint) {
      return (await readLive(KEY.notCached(mint))) !== null;
    },
    async putNotCached(mint) {
      await putExpiring(KEY.notCached(mint), NOT_CACHED_CACHE_SECONDS);
      await prune('nc:');
    },
    async getPair(address) {
      const entry = await read(KEY.pair(address));
      return typeof entry?.mint === 'string' ? entry.mint : null;
    },
    async putPair(address, mint) {
      await session.remove(KEY.pairNotFound(address));
      await session.set({ [KEY.pair(address)]: { mint, storedAt: now() } });
      await prune('pair:');
    },
    async isPairNotFound(address) {
      return (await readLive(KEY.pairNotFound(address))) !== null;
    },
    async putPairNotFound(address) {
      await putExpiring(KEY.pairNotFound(address), PAIR_NOT_FOUND_CACHE_SECONDS);
      await prune('pnf:');
    },
    async cooldown(scope) {
      const entry = await readLive(KEY.cooldown(scope));
      if (!entry) return null;
      const valid = typeof entry.code === 'string' && typeof entry.message === 'string';
      return {
        seconds: Math.max(1, Math.ceil(((entry.expiresAt as number) - now()) / 1000)),
        code: valid ? (entry.code as string) : COOLDOWN_FALLBACK.code,
        message: valid ? (entry.message as string) : COOLDOWN_FALLBACK.message,
      };
    },
    async setCooldown(scope, seconds, reason) {
      await putExpiring(KEY.cooldown(scope), seconds, { code: reason.code, message: reason.message });
      await prune('cd:');
    },
    async isDismissed(tabId) {
      return (await read(KEY.dismissed(tabId))) !== null;
    },
    async dismissedAddress(tabId) {
      const address = (await read(KEY.dismissed(tabId)))?.address;
      return typeof address === 'string' ? address : null;
    },
    async setDismissed(tabId, dismissed, address) {
      if (dismissed) await session.set({ [KEY.dismissed(tabId)]: { storedAt: now(), ...(address ? { address } : {}) } });
      else await session.remove(KEY.dismissed(tabId));
    },
    async forgetTab(tabId) {
      await session.remove(KEY.dismissed(tabId));
    },
  };
}
