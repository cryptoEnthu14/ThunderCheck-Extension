/** May the extension work right now (and on this site)? Pure. */

import { siteEnabled } from '../shared/settings';
import type { SiteId } from '../shared/sites';
import type { ExtensionConfig, Gate, UserSettings } from '../shared/types';
import { isBelowMinimum } from '../shared/version';

export function evaluateGate(
  config: ExtensionConfig,
  version: string,
  site: SiteId | null,
  settings: UserSettings,
  regionNotice: string | null
): Gate {
  if (!config.enabled) return { state: 'paused', notice: config.copy.pausedNotice };
  if (isBelowMinimum(version, config.minClientVersion)) {
    return { state: 'update', notice: config.copy.updateNotice, storeUrl: config.storeUrl };
  }
  if (site !== null && config.disabledSites.includes(site)) return { state: 'site_disabled' };
  if (site !== null && !siteEnabled(settings, site)) return { state: 'user_off' };
  if (regionNotice !== null) return { state: 'region', notice: regionNotice };
  return { state: 'ok' };
}
