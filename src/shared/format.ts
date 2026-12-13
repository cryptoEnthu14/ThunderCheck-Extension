/** Display helpers shared by the badge and the popup. Pure. */

import type { ResultRisk, ResultSummary } from './types';

/** The site's result colours (ThunderLaunch's src/lib/thundercheck/verdictPalette.ts). */
export const SCORE_COLORS = {
  green: '#a1f3be',
  yellow: '#fde047',
  orange: '#fb923c',
  red: '#f87171',
} as const;

export type ScoreBand = keyof typeof SCORE_COLORS;

/** 76-100 green, 51-75 yellow, 26-50 orange, 0-25 red. */
export function scoreBand(score: number): ScoreBand {
  if (score >= 76) return 'green';
  if (score >= 51) return 'yellow';
  if (score >= 26) return 'orange';
  return 'red';
}

/** "Nov 12, 2026, 6:04 PM UTC" (same wording as the ThunderLaunch site and bots), or null. */
export function formatScanTime(iso: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const text = new Date(ms).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
  return `${text} UTC`;
}

/** Seconds since the scan, from `scannedAt` (the API's authoritative time). */
export function resultAgeSeconds(summary: Pick<ResultSummary, 'scannedAt'>, nowMs: number): number {
  const ms = Date.parse(summary.scannedAt);
  return Number.isFinite(ms) ? Math.max(0, Math.floor((nowMs - ms) / 1000)) : 0;
}

/** Up to `limit` risks, failures before warnings, otherwise in the API's order. */
export function orderedRisks(risks: readonly ResultRisk[], limit = 3): ResultRisk[] {
  const rank = (risk: ResultRisk) => (risk.status === 'fail' ? 0 : 1);
  return risks
    .map((risk, index) => ({ risk, index }))
    .sort((a, b) => rank(a.risk) - rank(b.risk) || a.index - b.index)
    .slice(0, limit)
    .map(({ risk }) => risk);
}

const DATA_GAP_LABELS: Record<string, string> = {
  market: 'Market',
  holders: 'Holders',
  launchIntegrity: 'Launch integrity',
  creator: 'Creator',
  manipulation: 'Manipulation',
  sellSimulation: 'Sell simulation',
};

/** A readable name for a `dataGaps` entry; unknown keys are split from camelCase. */
export function dataGapLabel(key: string): string {
  if (DATA_GAP_LABELS[key]) return DATA_GAP_LABELS[key];
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : key;
}

/** "abcd…wxyz". */
export function shortAddress(address: string): string {
  return address.length > 10 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address;
}

/** "BONK · Bonk", "BONK", "Bonk", or the short mint. Never a cash tag: a "$" the symbol itself starts with is dropped. */
export function tokenTitle(summary: Pick<ResultSummary, 'tokenName' | 'tokenSymbol' | 'mint'>): string {
  const symbol = summary.tokenSymbol?.replace(/^[$\s]+/, '') || null;
  const name = summary.tokenName && summary.tokenName !== symbol ? summary.tokenName : null;
  if (symbol && name) return `${symbol} · ${name}`;
  return symbol ?? name ?? shortAddress(summary.mint);
}

/** "RUGGED" / "LIQUIDITY COLLAPSED" next to the result label, in capitals as the site shows them. */
export function collapseNote(summary: Pick<ResultSummary, 'rugged' | 'liquidityCollapsed'>): string | null {
  if (summary.rugged) return 'RUGGED';
  if (summary.liquidityCollapsed) return 'LIQUIDITY COLLAPSED';
  return null;
}

/** "45 s", "10 min", "5 h 12 min": a wait the API asked for (over 90 seconds in minutes, over 90 minutes in hours). */
export function formatWait(seconds: number): string {
  const total = Math.max(1, Math.ceil(seconds));
  if (total <= 90) return `${total} s`;
  const minutes = Math.ceil(total / 60);
  if (minutes <= 90) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours} h ${rest} min` : `${hours} h`;
}

/** The config endpoint's disclaimer (ThunderLaunch's src/lib/thundercheck/extensionConfig.ts). */
export const DEFAULT_DISCLAIMER = 'Automated on-chain scan. Not financial advice. Not an endorsement of any token.';

/**
 * The disclaimer to show. The server may reword it, but only a text that still
 * says both "not financial advice" and "not an endorsement" replaces the
 * built-in one.
 */
export function chooseDisclaimer(serverText: string | null | undefined): string {
  const text = serverText?.trim();
  if (!text) return DEFAULT_DISCLAIMER;
  const lower = text.toLowerCase();
  return lower.includes('not financial advice') && lower.includes('not an endorsement') ? text : DEFAULT_DISCLAIMER;
}

/** `value` when it is an https URL on one of `hosts`, else null. */
export function safeLink(value: unknown, hosts: readonly string[]): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return hosts.includes(url.hostname.toLowerCase()) ? url.toString() : null;
  } catch {
    return null;
  }
}
