/**
 * The remote config: off-switch, minimum client version, sites switched off,
 * store link and copy. Fetched at most once an hour and kept in
 * `chrome.storage.local`. When it cannot be fetched (offline, an error, a 404,
 * an unreadable answer) the last stored copy is used, however old; without
 * one, the built-in defaults (on, every site, built-in copy).
 */

import { CONFIG_CACHE_SECONDS, CONFIG_KEY, CONFIG_RETRY_SECONDS, LINK_HOSTS, STORE_LINK_HOSTS } from '../shared/constants';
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
  copy: {
    disclaimer: DEFAULT_DISCLAIMER,
    pausedNotice: 'ThunderCheck is paused for now. Please check back later.',
    updateNotice: 'Update ThunderCheck to keep using it.',
  },
};

const COPY_MAX = 300;

interface StoredConfig {
  config: ExtensionConfig | null;
  /** When `config` was fetched (ms). */
  fetchedAt: number | null;
  /** When a fetch was last tried, successful or not (ms). */
  attemptAt: number;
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
  return { config, fetchedAt: config ? fetchedAt : null, attemptAt };
}

export interface ConfigLoader {
  get(): Promise<ExtensionConfig>;
}

export function createConfigLoader(deps: { api: Api; local: KeyValueArea; now: () => number }): ConfigLoader {
  let inFlight: Promise<ExtensionConfig> | null = null;

  async function load(): Promise<ExtensionConfig> {
    const stored = parseStored((await deps.local.get(CONFIG_KEY))[CONFIG_KEY]);
    const now = deps.now();
    if (stored?.config && stored.fetchedAt !== null && now - stored.fetchedAt >= 0 && now - stored.fetchedAt < CONFIG_CACHE_SECONDS * 1000) {
      return stored.config;
    }
    const fallback = stored?.config ?? DEFAULT_CONFIG;
    if (stored && now - stored.attemptAt >= 0 && now - stored.attemptAt < CONFIG_RETRY_SECONDS * 1000) return fallback;

    const result = await deps.api.config();
    const config = result.ok ? parseConfig(result.data) : null;
    if (config) {
      await deps.local.set({ [CONFIG_KEY]: { config, fetchedAt: now, attemptAt: now } });
      return config;
    }
    await deps.local.set({ [CONFIG_KEY]: { config: stored?.config ?? null, fetchedAt: stored?.fetchedAt ?? null, attemptAt: now } });
    return fallback;
  }

  return {
    get() {
      inFlight ??= load().finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
  };
}
