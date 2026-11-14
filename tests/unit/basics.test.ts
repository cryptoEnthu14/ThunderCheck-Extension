import { describe, expect, it } from 'vitest';
import { base58ByteLength, isSolanaAddress, looksLikeAddressAnyCase } from '../../src/shared/base58';
import {
  DEFAULT_DISCLAIMER,
  chooseDisclaimer,
  collapseNote,
  dataGapLabel,
  formatScanTime,
  orderedRisks,
  resultAgeSeconds,
  safeLink,
  scoreBand,
  tokenTitle,
} from '../../src/shared/format';
import { compareVersions, isBelowMinimum, parseVersion } from '../../src/shared/version';
import { BONK } from './helpers';

describe('base58', () => {
  it('measures decoded length', () => {
    expect(base58ByteLength('11111111111111111111111111111111')).toBe(32);
    expect(base58ByteLength(BONK)).toBe(32);
    expect(base58ByteLength('2g')).toBe(1);
    expect(base58ByteLength('0OIl')).toBeNull();
    expect(base58ByteLength('')).toBeNull();
  });
  it('accepts only 32-byte addresses', () => {
    expect(isSolanaAddress(BONK)).toBe(true);
    expect(isSolanaAddress(BONK.slice(0, 32))).toBe(false);
    expect(isSolanaAddress('z'.repeat(44))).toBe(false);
    expect(isSolanaAddress(`${BONK}2`)).toBe(false);
    expect(isSolanaAddress(BONK.replace('D', '0'))).toBe(false);
  });
  it('has a loose any-case shape check for lower-cased addresses', () => {
    expect(looksLikeAddressAnyCase(BONK.toLowerCase())).toBe(true);
    expect(looksLikeAddressAnyCase('page-2')).toBe(false);
    expect(looksLikeAddressAnyCase('0'.repeat(40))).toBe(false);
  });
});

describe('versions', () => {
  it('parses dotted numeric versions only', () => {
    expect(parseVersion('0.1.0')).toEqual([0, 1, 0]);
    expect(parseVersion(' 1.2 ')).toEqual([1, 2]);
    expect(parseVersion('1.2.3.4')).toEqual([1, 2, 3, 4]);
    expect(parseVersion('1.2.3.4.5')).toBeNull();
    expect(parseVersion('v1.0')).toBeNull();
    expect(parseVersion('1.0.0-beta')).toBeNull();
    expect(parseVersion(1)).toBeNull();
  });
  it('compares numerically, missing parts as zero', () => {
    expect(compareVersions('0.1.0', '0.1.0')).toBe(0);
    expect(compareVersions('0.1.0', '0.2.0')).toBe(-1);
    expect(compareVersions('0.10.0', '0.9.9')).toBe(1);
    expect(compareVersions('1', '1.0.0')).toBe(0);
    expect(compareVersions('1.0.0.1', '1.0.0')).toBe(1);
    expect(compareVersions('x', '1.0')).toBeNull();
  });
  it('isBelowMinimum is false when there is no readable minimum', () => {
    expect(isBelowMinimum('0.1.0', '0.1.1')).toBe(true);
    expect(isBelowMinimum('0.1.0', '0.1.0')).toBe(false);
    expect(isBelowMinimum('0.2.0', '0.1.9')).toBe(false);
    expect(isBelowMinimum('0.1.0', null)).toBe(false);
    expect(isBelowMinimum('0.1.0', 'soon')).toBe(false);
  });
});

describe('format', () => {
  it('bands scores at 25 / 50 / 75', () => {
    expect([0, 25, 26, 50, 51, 75, 76, 100].map(scoreBand)).toEqual([
      'red',
      'red',
      'orange',
      'orange',
      'yellow',
      'yellow',
      'green',
      'green',
    ]);
  });
  it('formats the scan time in UTC', () => {
    expect(formatScanTime('2026-11-12T18:04:11.201Z')).toBe('Nov 12, 2026, 6:04 PM UTC');
    expect(formatScanTime('2026-11-12T23:59:00-05:00')).toBe('Nov 13, 2026, 4:59 AM UTC');
    expect(formatScanTime('garbage')).toBeNull();
  });
  it('computes age from scannedAt', () => {
    const now = Date.parse('2026-11-12T18:05:11.201Z');
    expect(resultAgeSeconds({ scannedAt: '2026-11-12T18:04:11.201Z' }, now)).toBe(60);
    expect(resultAgeSeconds({ scannedAt: '2026-11-12T18:06:11.201Z' }, now)).toBe(0);
  });
  it('orders risks fail before warn, keeps API order otherwise, max 3', () => {
    const risks = [
      { check: 'A', status: 'warn' as const },
      { check: 'B', status: 'fail' as const },
      { check: 'C', status: 'warn' as const },
      { check: 'D', status: 'fail' as const },
    ];
    expect(orderedRisks(risks).map((risk) => risk.check)).toEqual(['B', 'D', 'A']);
  });
  it('labels data gaps', () => {
    expect(dataGapLabel('launchIntegrity')).toBe('Launch integrity');
    expect(dataGapLabel('sellSimulation')).toBe('Sell simulation');
    expect(dataGapLabel('someNewSection')).toBe('Some new section');
  });
  it('titles a token', () => {
    expect(tokenTitle({ tokenName: 'Bonk', tokenSymbol: 'BONK', mint: BONK })).toBe('$BONK · Bonk');
    expect(tokenTitle({ tokenName: null, tokenSymbol: 'BONK', mint: BONK })).toBe('$BONK');
    expect(tokenTitle({ tokenName: null, tokenSymbol: null, mint: BONK })).toBe('DezX…B263');
  });
  it('notes rugged and collapsed results', () => {
    expect(collapseNote({ rugged: true, liquidityCollapsed: true })).toBe('Rugged');
    expect(collapseNote({ rugged: false, liquidityCollapsed: true })).toBe('Liquidity collapsed');
    expect(collapseNote({ rugged: false, liquidityCollapsed: false })).toBeNull();
  });
  it('keeps the disclaimer unless the server text still says both things', () => {
    expect(chooseDisclaimer(undefined)).toBe(DEFAULT_DISCLAIMER);
    expect(chooseDisclaimer('  ')).toBe(DEFAULT_DISCLAIMER);
    expect(chooseDisclaimer('Trade at will!')).toBe(DEFAULT_DISCLAIMER);
    expect(chooseDisclaimer('Not financial advice. Not an endorsement. DYOR.')).toBe('Not financial advice. Not an endorsement. DYOR.');
  });
  it('renders only https links on allowed hosts', () => {
    const hosts = ['thunderlaunch.fun'];
    expect(safeLink('https://thunderlaunch.fun/thundercheck/x', hosts)).toBe('https://thunderlaunch.fun/thundercheck/x');
    expect(safeLink('http://thunderlaunch.fun/x', hosts)).toBeNull();
    expect(safeLink('javascript:alert(1)', hosts)).toBeNull();
    expect(safeLink('https://evil.example/x', hosts)).toBeNull();
    expect(safeLink('https://thunderlaunch.fun.evil.example/x', hosts)).toBeNull();
    expect(safeLink('https://user:pw@thunderlaunch.fun/x', hosts)).toBeNull();
    expect(safeLink(null, hosts)).toBeNull();
  });
});
