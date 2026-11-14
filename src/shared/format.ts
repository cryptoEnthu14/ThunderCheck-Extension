/** Display helpers shared by the badge and the popup. Pure. */

import type { ResultRisk, ResultSummary } from './types';

export const SCORE_COLORS = {
  green: '#86efac',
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

/** "$BONK · Bonk", "$BONK", "Bonk", or the short mint. */
export function tokenTitle(summary: Pick<ResultSummary, 'tokenName' | 'tokenSymbol' | 'mint'>): string {
  const symbol = summary.tokenSymbol ? `$${summary.tokenSymbol}` : null;
  const name = summary.tokenName && summary.tokenName !== summary.tokenSymbol ? summary.tokenName : null;
  if (symbol && name) return `${symbol} · ${name}`;
  return symbol ?? name ?? shortAddress(summary.mint);
}

/** "Rugged" / "Liquidity collapsed" next to the result label, as the API's own text puts it. */
export function collapseNote(summary: Pick<ResultSummary, 'rugged' | 'liquidityCollapsed'>): string | null {
  if (summary.rugged) return 'Rugged';
  if (summary.liquidityCollapsed) return 'Liquidity collapsed';
  return null;
}

export const DEFAULT_DISCLAIMER = 'Not financial advice. Not an endorsement.';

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
