/** The user's per-site switches, kept in `chrome.storage.local` (never sent anywhere). */

import { isSiteId, type SiteId } from './sites';
import type { KeyValueArea } from './storage';
import type { UserSettings } from './types';

export const SETTINGS_KEY = 'tc.settings';

export function parseSettings(raw: unknown): UserSettings {
  const sites: UserSettings['sites'] = {};
  const value = raw && typeof raw === 'object' ? (raw as { sites?: unknown }).sites : undefined;
  if (value && typeof value === 'object') {
    for (const [site, enabled] of Object.entries(value)) {
      if (isSiteId(site) && typeof enabled === 'boolean') sites[site] = enabled;
    }
  }
  return { sites };
}

export async function readSettings(area: KeyValueArea): Promise<UserSettings> {
  const stored = await area.get(SETTINGS_KEY);
  return parseSettings(stored[SETTINGS_KEY]);
}

export async function writeSiteEnabled(area: KeyValueArea, site: SiteId, enabled: boolean): Promise<UserSettings> {
  const settings = await readSettings(area);
  settings.sites[site] = enabled;
  await area.set({ [SETTINGS_KEY]: settings });
  return settings;
}

export function siteEnabled(settings: UserSettings, site: SiteId): boolean {
  return settings.sites[site] !== false;
}
