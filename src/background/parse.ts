/**
 * Checks and cleans what the API returned before anything else sees it.
 * Strings are length-capped (they are rendered as text, never as HTML) and
 * links are kept only when they point at an allowed https host.
 */

import { isSolanaAddress } from '../shared/base58';
import { LINK_HOSTS } from '../shared/constants';
import { safeLink } from '../shared/format';
import { RISK_SEVERITIES, type ResultRisk, type ResultSummary, type RiskSeverity } from '../shared/types';

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function severity(value: unknown): RiskSeverity | null {
  return (RISK_SEVERITIES as readonly unknown[]).includes(value) ? (value as RiskSeverity) : null;
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** A v1 summary's `data`, cleaned; null when a field the display needs is missing or wrong. */
export function parseSummary(data: unknown): ResultSummary | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;

  const mint = typeof d.mint === 'string' && isSolanaAddress(d.mint) ? d.mint : null;
  const scannedAt = typeof d.scannedAt === 'string' && Number.isFinite(Date.parse(d.scannedAt)) ? d.scannedAt : null;
  const score = typeof d.safetyScore === 'number' && Number.isFinite(d.safetyScore) ? d.safetyScore : null;
  const verdictLabel = text(d.verdictLabel, 60);
  if (!mint || !scannedAt || score === null || !verdictLabel) return null;

  const token = d.token && typeof d.token === 'object' ? (d.token as Record<string, unknown>) : {};

  const topRisks: ResultRisk[] = [];
  if (Array.isArray(d.topRisks)) {
    for (const risk of d.topRisks.slice(0, 10)) {
      if (!risk || typeof risk !== 'object') continue;
      const r = risk as Record<string, unknown>;
      const check = text(r.check, 80);
      if (check && (r.status === 'fail' || r.status === 'warn')) topRisks.push({ check, status: r.status, severity: severity(r.severity) });
    }
  }

  const dataGaps = Array.isArray(d.dataGaps)
    ? d.dataGaps.slice(0, 10).map((gap) => text(gap, 40)).filter((gap): gap is string => gap !== null)
    : [];

  return {
    mint,
    scannedAt,
    ageSeconds: count(d.ageSeconds),
    maxAgeSeconds: count(d.maxAgeSeconds),
    tokenName: text(token.name, 48),
    tokenSymbol: text(token.symbol, 20),
    safetyScore: Math.min(100, Math.max(0, Math.round(score))),
    verdictLabel,
    rugged: d.rugged === true,
    liquidityCollapsed: d.liquidityCollapsed === true,
    riskCount: Math.max(count(d.riskCount), topRisks.length),
    topRisks,
    dataGaps,
    reportUrl: safeLink(d.reportUrl, LINK_HOSTS),
    launchUrl: safeLink(d.launchUrl, LINK_HOSTS),
  };
}

/** A pair lookup's `data`: the token mint it resolves to, or null. */
export function parsePair(data: unknown): { mint: string } | null {
  if (!data || typeof data !== 'object') return null;
  const mint = (data as Record<string, unknown>).mint;
  return typeof mint === 'string' && isSolanaAddress(mint) ? { mint } : null;
}
