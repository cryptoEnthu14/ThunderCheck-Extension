/**
 * The remote config: off-switch, minimum client version, sites switched off,
 * store link and copy. Fetched at most once an hour and kept in
 * `chrome.storage.local`. When it cannot be fetched (offline, an error, a 404,
 * an unreadable answer) the last stored copy is used, however old; without
 * one, the built-in defaults (on, every site, built-in copy).
 *
 * A `451` from any call means the service is not offered in the user's region:
 * no call (config, summary or pair) is made for REGION_BLOCK_SECONDS, and the
 * API's message is shown instead.
 */

import {
  CONFIG_CACHE_SECONDS,
  CONFIG_KEY,
  CONFIG_RETRY_SECONDS,
  LINK_HOSTS,
  REGION_BLOCK_SECONDS,
  STORE_LINK_HOSTS,
} from '../shared/constants';
import { DEFAULT_DISCLAIMER, chooseDisclaimer, safeLink } from '../shared/format';
import { isSiteId } from '../shared/sites';
import type { KeyValueArea } from '../shared/storage';
import type { ExtensionConfig } from '../shared/types';
import { parseVersion } from '../shared/version';
import type { Api } from './api';

export const DEFAULT_CONFIG: ExtensionConfig = {
  enabled: true,
  minClientVersion: null,
  disabledSites: [],
  storeUrl: null,
  // The same texts as the config endpoint sends (ThunderLaunch's src/lib/thundercheck/extensionConfig.ts).
  copy: {
    disclaimer: DEFAULT_DISCLAIMER,
    pausedNotice: 'ThunderCheck scans are paused for maintenance. Please try again later.',
    updateNotice: 'This version of ThunderCheck is out of date. Update the extension to keep using it.',
  },
};

/** Shown for a 451 that carried no message of its own. */
const REGION_NOTICE = 'This service is not available in your region.';

const COPY_MAX = 300;

interface StoredConfig {
  config: ExtensionConfig | null;
  /** When `config` was fetched (ms). */
  fetchedAt: number | null;
  /** When a fetch was last tried, successful or not (ms). */
  attemptAt: number;
  /** A 451 was answered: its message, and until when (ms) no call is made. */
  region: { notice: string; until: number } | null;
}

function copyText(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed && trimmed.length <= COPY_MAX ? trimmed : fallback;
}

/** The config endpoint's `data`, cleaned; null when it is not a config (then it "cannot be fetched"). */
export function parseConfig(data: unknown): ExtensionConfig | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (typeof d.enabled !== 'boolean') return null;
  const copy = d.copy && typeof d.copy === 'object' ? (d.copy as Record<string, unknown>) : {};
  const minClientVersion = parseVersion(d.minClientVersion) ? (d.minClientVersion as string).trim() : null;
  return {
    enabled: d.enabled,
    minClientVersion,
    disabledSites: Array.isArray(d.disabledSites) ? [...new Set(d.disabledSites.filter(isSiteId))] : [],
    storeUrl: safeLink(d.storeUrl, [...LINK_HOSTS, ...STORE_LINK_HOSTS]),
    copy: {
      disclaimer: chooseDisclaimer(copyText(copy.disclaimer, DEFAULT_CONFIG.copy.disclaimer)),
      pausedNotice: copyText(copy.pausedNotice, DEFAULT_CONFIG.copy.pausedNotice),
      updateNotice: copyText(copy.updateNotice, DEFAULT_CONFIG.copy.updateNotice),
    },
  };
}

function parseStored(raw: unknown): StoredConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const attemptAt = typeof r.attemptAt === 'number' ? r.attemptAt : 0;
  const fetchedAt = typeof r.fetchedAt === 'number' ? r.fetchedAt : null;
  // Stored configs are re-checked: a copy written by an older version must not slip through.
  const config = r.config ? parseConfig(r.config) : null;
  const region = r.region && typeof r.region === 'object' ? (r.region as Record<string, unknown>) : null;
  return {
    config,
    fetchedAt: config ? fetchedAt : null,
    attemptAt,
    region:
      region && typeof region.until === 'number'
        ? { notice: copyText(region.notice, REGION_NOTICE), until: region.until }
        : null,
  };
}

export interface ConfigLoader {
  get(): Promise<ExtensionConfig>;
  /** The message of a 451 still in force, or null. */
  regionNotice(): Promise<string | null>;
  /** A call was answered 451: stop calling for REGION_BLOCK_SECONDS. */
  blockRegion(notice: string): Promise<void>;
}

export function createConfigLoader(deps: { api: Api; local: KeyValueArea; now: () => number }): ConfigLoader {
  let inFlight: Promise<ExtensionConfig> | null = null;

  async function readStored(): Promise<StoredConfig | null> {
    return parseStored((await deps.local.get(CONFIG_KEY))[CONFIG_KEY]);
  }

  const regionActive = (stored: StoredConfig | null, now: number) =>
    stored?.region && now < stored.region.until && stored.region.until - now <= REGION_BLOCK_SECONDS * 1000 ? stored.region : null;

  async function writeRegion(stored: StoredConfig | null, notice: string, now: number): Promise<void> {
    await deps.local.set({
      [CONFIG_KEY]: {
        config: stored?.config ?? null,
        fetchedAt: stored?.fetchedAt ?? null,
        attemptAt: now,
        region: { notice: copyText(notice, REGION_NOTICE), until: now + REGION_BLOCK_SECONDS * 1000 },
      },
    });
  }

  async function load(): Promise<ExtensionConfig> {
    const stored = await readStored();
    const now = deps.now();
    const fallback = stored?.config ?? DEFAULT_CONFIG;
    if (regionActive(stored, now)) return fallback;
    if (stored?.config && stored.fetchedAt !== null && now - stored.fetchedAt >= 0 && now - stored.fetchedAt < CONFIG_CACHE_SECONDS * 1000) {
      return stored.config;
    }
    if (stored && now - stored.attemptAt >= 0 && now - stored.attemptAt < CONFIG_RETRY_SECONDS * 1000) return fallback;

    const result = await deps.api.config();
    const config = result.ok ? parseConfig(result.data) : null;
    if (config) {
      await deps.local.set({ [CONFIG_KEY]: { config, fetchedAt: now, attemptAt: now, region: null } });
      return config;
    }
    if (!result.ok && result.code === 'geo_restricted') {
      await writeRegion(stored, result.message, now);
      return fallback;
    }
    await deps.local.set({ [CONFIG_KEY]: { config: stored?.config ?? null, fetchedAt: stored?.fetchedAt ?? null, attemptAt: now, region: null } });
    return fallback;
  }

  return {
    get() {
      inFlight ??= load().finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
    async regionNotice() {
      return regionActive(await readStored(), deps.now())?.notice ?? null;
    },
    async blockRegion(notice) {
      await writeRegion(await readStored(), notice, deps.now());
    },
  };
}
