/**
 * The supported trading sites and how each one's URL names a token.
 *
 * Ported from the ThunderLaunch app's link parsing
 * (src/lib/telegram/mintExtract.ts, `addressFromUrl`) where the two overlap,
 * extended for Axiom and Photon, and for Birdeye's new terminal host. Only the
 * host and path are trusted; query strings are ignored except Birdeye's
 * `chain`, which says the page is not about Solana.
 *
 * Pure: no network, no DOM.
 */

import SITES_JSON from './sites.json';
import { isSolanaAddress, looksLikeAddressAnyCase } from './base58';

export type SiteId = 'pumpfun' | 'dexscreener' | 'axiom' | 'gmgn' | 'photon' | 'birdeye';

export interface SiteInfo {
  /** How the site is named in the popup. */
  name: string;
  /** Hosts the content script runs on (also the manifest's `matches`). */
  hosts: string[];
}

export const SITES: Record<SiteId, SiteInfo> = SITES_JSON;
export const SITE_IDS = Object.keys(SITES) as SiteId[];

export function isSiteId(value: unknown): value is SiteId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SITES, value);
}

/**
 * `mint`: the URL carries the token's own address.
 * `pair`: it carries a trading-pair (pool) address, or a token address the
 * site may have lower-cased; the API's pair lookup resolves it.
 */
export type AddressKind = 'mint' | 'pair';

export interface PageToken {
  site: SiteId;
  address: string;
  kind: AddressKind;
}

/** The address at the start of a path segment; anything alphanumeric glued after it rejects it. */
const LEADING_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}(?![0-9A-Za-z])/;
/** The same, for addresses a site may have lower-cased. */
const LEADING_ANY_CASE_RE = /^[1-9A-Za-z]{32,44}(?![0-9A-Za-z])/;

/** Valid addresses that are never a token page's subject (programs, burn addresses). */
const NEVER_A_MINT = new Set<string>([
  '11111111111111111111111111111111',
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  'SysvarRent111111111111111111111111111111111',
  'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s',
  'ComputeBudget111111111111111111111111111111',
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8',
  'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4',
  '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P',
  'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA',
  '1nc1nerator11111111111111111111111111111111',
  'dead111111111111111111111111111111111111111',
]);
const NEVER_A_MINT_LOWER = new Set([...NEVER_A_MINT].map((address) => address.toLowerCase()));

function strictAddress(segment: string | undefined): string | null {
  const found = segment ? LEADING_ADDRESS_RE.exec(segment)?.[0] : undefined;
  return found && isSolanaAddress(found) && !NEVER_A_MINT.has(found) ? found : null;
}

function anyCaseAddress(segment: string | undefined): string | null {
  const found = segment ? LEADING_ANY_CASE_RE.exec(segment)?.[0] : undefined;
  return found && looksLikeAddressAnyCase(found) && !NEVER_A_MINT_LOWER.has(found.toLowerCase()) ? found : null;
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** The site a host belongs to (a `www.` prefix is ignored), or null. */
export function siteForHost(hostname: string): SiteId | null {
  const host = hostname.toLowerCase().replace(/^www\./, '');
  for (const id of SITE_IDS) {
    if (SITES[id].hosts.includes(host)) return id;
  }
  return null;
}

/** The token a supported site's page URL is about, or null when it is not a Solana token page. */
export function parseTokenUrl(href: string): PageToken | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const site = siteForHost(url.hostname);
  if (!site) return null;
  const parts = url.pathname.split('/').filter(Boolean).map(decodeSegment);
  const lower = parts.map((part) => part.toLowerCase());

  const mint = (address: string | null): PageToken | null => (address ? { site, address, kind: 'mint' } : null);
  const pair = (address: string | null): PageToken | null => (address ? { site, address, kind: 'pair' } : null);

  switch (site) {
    case 'pumpfun': {
      // pump.fun/coin/<mint> (older links: pump.fun/<mint>)
      const coin = lower.indexOf('coin');
      if (coin >= 0) return mint(strictAddress(parts[coin + 1]));
      return parts.length === 1 ? mint(strictAddress(parts[0])) : null;
    }
    case 'dexscreener':
      // dexscreener.com/solana/<pair or token>, often lower-cased
      return lower[0] === 'solana' && parts.length >= 2 ? pair(anyCaseAddress(parts[1])) : null;
    case 'axiom':
      // axiom.trade/meme/<pair>
      return lower[0] === 'meme' && parts.length >= 2 ? pair(anyCaseAddress(parts[1])) : null;
    case 'gmgn': {
      // gmgn.ai/sol/token/<mint>, sometimes "<ref>_<mint>"; other chains are ignored
      if (lower[0] !== 'sol' || lower[1] !== 'token' || !parts[2]) return null;
      const segment = parts[2];
      return mint(strictAddress(segment.includes('_') ? segment.slice(segment.lastIndexOf('_') + 1) : segment));
    }
    case 'photon': {
      // photon-sol.tinyastro.io/<lang>/lp/<pair>
      const lp = lower.indexOf('lp');
      return lp >= 0 ? pair(anyCaseAddress(parts[lp + 1])) : null;
    }
    case 'birdeye': {
      // birdeye.so/token/<mint>?chain=solana | birdeye.so/solana/token/<mint>
      // (and the same paths on birdeyeterminal.com, where Birdeye's pages now live)
      const token = lower.indexOf('token');
      if (token < 0) return null;
      const chainSegment = token > 0 ? lower[token - 1] : null;
      if (chainSegment !== null && chainSegment !== 'solana') return null;
      const chainParam = url.searchParams.get('chain');
      if (chainParam !== null && chainParam.toLowerCase() !== 'solana') return null;
      return mint(strictAddress(parts[token + 1]));
    }
    default:
      return null;
  }
}

/** Same token page? (Used to ignore URL changes that only touch the query or hash.) */
export function samePageToken(a: PageToken | null, b: PageToken | null): boolean {
  if (!a || !b) return a === b;
  return a.site === b.site && a.address === b.address && a.kind === b.kind;
}
