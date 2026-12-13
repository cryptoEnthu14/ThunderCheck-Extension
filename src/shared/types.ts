/** Shapes shared by the worker, the content script and the popup. */

import type { AddressKind, PageToken, SiteId } from './sites';

export const RISK_SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const;
export type RiskSeverity = (typeof RISK_SEVERITIES)[number];

export interface ResultRisk {
  check: string;
  status: 'fail' | 'warn';
  /** The API's severity of the finding; null when it sent none or an unknown one. */
  severity: RiskSeverity | null;
}

/**
 * A summary as the extension keeps it: only the fields it shows, checked and
 * cleaned by the worker (src/background/parse.ts). The API's raw `verdict` is
 * deliberately not kept, so it cannot be displayed by mistake.
 */
export interface ResultSummary {
  mint: string;
  /** ISO time of the scan (UTC). */
  scannedAt: string;
  ageSeconds: number;
  maxAgeSeconds: number;
  tokenName: string | null;
  tokenSymbol: string | null;
  /** 0-100. */
  safetyScore: number;
  /** The API's wording for the result, shown as is. */
  verdictLabel: string;
  rugged: boolean;
  liquidityCollapsed: boolean;
  riskCount: number;
  topRisks: ResultRisk[];
  dataGaps: string[];
  /** Null when the API sent a link the extension does not render (wrong host or scheme). */
  reportUrl: string | null;
  /** Popup only: never rendered into a third-party page. */
  launchUrl: string | null;
}

export interface ExtensionCopy {
  disclaimer: string;
  pausedNotice: string;
  updateNotice: string;
}

export interface ExtensionConfig {
  enabled: boolean;
  /** Null when the server sent none or an unreadable one. */
  minClientVersion: string | null;
  disabledSites: SiteId[];
  storeUrl: string | null;
  copy: ExtensionCopy;
}

/** Whether the extension may work at all (and on a given site), and why not. */
export type Gate =
  | { state: 'ok' }
  /** The API answered 451: the service is not offered in the user's region. */
  | { state: 'region'; notice: string }
  | { state: 'paused'; notice: string }
  | { state: 'update'; notice: string; storeUrl: string | null }
  | { state: 'site_disabled' }
  | { state: 'user_off' };

export interface UserSettings {
  /** Per-site switch from the popup; a missing site is on. */
  sites: Partial<Record<SiteId, boolean>>;
}

export type ResultResponse =
  | { status: 'gated'; gate: Gate }
  | { status: 'result'; summary: ResultSummary; disclaimer: string }
  | { status: 'not_cached'; mint: string; disclaimer: string }
  | { status: 'unresolved'; message: string }
  | { status: 'error'; code: string; message: string; retryAfterSeconds: number | null; mint: string | null };

export interface StatusResponse {
  version: string;
  gate: Gate;
  config: ExtensionConfig;
  settings: UserSettings;
}

/** Messages to the background worker. */
export type WorkerRequest =
  | { type: 'tc:lookup'; site: SiteId; address: string; kind: AddressKind }
  | { type: 'tc:scan'; mint: string; site: SiteId | null }
  | { type: 'tc:scanAddress'; address: string }
  | { type: 'tc:status' }
  | { type: 'tc:getDismissed' }
  | { type: 'tc:setDismissed'; dismissed: boolean; /** The token the badge was closed on. */ address?: string };

/** Messages from the popup to a tab's content script. */
export type PageRequest = { type: 'tc:pageState' } | { type: 'tc:showBadge' } | { type: 'tc:refresh' };

export interface PageState {
  token: PageToken | null;
  response: ResultResponse | null;
  dismissed: boolean;
}
