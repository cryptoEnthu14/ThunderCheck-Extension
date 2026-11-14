import { describe, expect, it } from 'vitest';
import { isSolanaAddress } from '../../src/shared/base58';
import { parseTokenUrl, samePageToken, siteForHost } from '../../src/shared/sites';
import { BONK, POOL, PUMP_MINT, USDC } from './helpers';

const lower = (value: string) => value.toLowerCase();

describe('test addresses', () => {
  it('are real 32-byte addresses', () => {
    for (const address of [BONK, POOL, PUMP_MINT, USDC]) expect(isSolanaAddress(address)).toBe(true);
  });
});

describe('pump.fun', () => {
  it('reads /coin/<mint>', () => {
    expect(parseTokenUrl(`https://pump.fun/coin/${PUMP_MINT}`)).toEqual({ site: 'pumpfun', address: PUMP_MINT, kind: 'mint' });
  });
  it('reads the older /<mint>', () => {
    expect(parseTokenUrl(`https://pump.fun/${PUMP_MINT}`)).toEqual({ site: 'pumpfun', address: PUMP_MINT, kind: 'mint' });
  });
  it('ignores query, hash and a trailing slash', () => {
    expect(parseTokenUrl(`https://pump.fun/coin/${PUMP_MINT}/?include-nsfw=true#trades`)?.address).toBe(PUMP_MINT);
  });
  it('tolerates a prefix before /coin/', () => {
    expect(parseTokenUrl(`https://pump.fun/advanced/coin/${PUMP_MINT}`)?.address).toBe(PUMP_MINT);
  });
  it('accepts www.', () => {
    expect(parseTokenUrl(`https://www.pump.fun/coin/${PUMP_MINT}`)?.site).toBe('pumpfun');
  });
  it('rejects pages that are not a token', () => {
    expect(parseTokenUrl('https://pump.fun/')).toBeNull();
    expect(parseTokenUrl('https://pump.fun/board')).toBeNull();
    expect(parseTokenUrl(`https://pump.fun/profile/${BONK}`)).toBeNull();
    expect(parseTokenUrl('https://pump.fun/coin/')).toBeNull();
    expect(parseTokenUrl('https://pump.fun/coin/not-an-address')).toBeNull();
  });
  it('rejects a lower-cased mint (base58 is case-sensitive)', () => {
    expect(parseTokenUrl(`https://pump.fun/coin/${lower(PUMP_MINT)}`)).toBeNull();
  });
  it('rejects program and system addresses', () => {
    expect(parseTokenUrl('https://pump.fun/coin/11111111111111111111111111111111')).toBeNull();
    expect(parseTokenUrl('https://pump.fun/coin/6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P')).toBeNull();
  });
  it('rejects an address with more alphanumerics glued on', () => {
    expect(parseTokenUrl(`https://pump.fun/coin/${PUMP_MINT}abc`)).toBeNull();
  });
  it('rejects plain http', () => {
    expect(parseTokenUrl(`http://pump.fun/coin/${PUMP_MINT}`)).toBeNull();
  });
});

describe('DEX Screener', () => {
  it('sends a lower-cased pair address to the pair lookup as it appears', () => {
    expect(parseTokenUrl(`https://dexscreener.com/solana/${lower(POOL)}`)).toEqual({
      site: 'dexscreener',
      address: lower(POOL),
      kind: 'pair',
    });
  });
  it('accepts mixed case too (still a pair lookup: it may be a pair or a token)', () => {
    expect(parseTokenUrl(`https://dexscreener.com/solana/${BONK}`)).toEqual({ site: 'dexscreener', address: BONK, kind: 'pair' });
  });
  it('ignores query strings', () => {
    expect(parseTokenUrl(`https://dexscreener.com/solana/${lower(POOL)}?maker=abc`)?.address).toBe(lower(POOL));
  });
  it('rejects list pages and other chains', () => {
    expect(parseTokenUrl('https://dexscreener.com/solana')).toBeNull();
    expect(parseTokenUrl('https://dexscreener.com/solana/page-2')).toBeNull();
    expect(parseTokenUrl('https://dexscreener.com/new-pairs/solana')).toBeNull();
    expect(parseTokenUrl('https://dexscreener.com/base/0xab07de353e15b80fa3b4224d5c8fdf3ac9f50670')).toBeNull();
    expect(parseTokenUrl(`https://dexscreener.com/ethereum/${lower(POOL)}`)).toBeNull();
  });
  it('rejects strings of the wrong length or alphabet', () => {
    expect(parseTokenUrl('https://dexscreener.com/solana/abc')).toBeNull();
    expect(parseTokenUrl(`https://dexscreener.com/solana/0${lower(POOL).slice(1)}`)).toBeNull();
    expect(parseTokenUrl(`https://dexscreener.com/solana/${'a'.repeat(45)}`)).toBeNull();
  });
});

describe('Axiom', () => {
  it('reads /meme/<pair>', () => {
    expect(parseTokenUrl(`https://axiom.trade/meme/${POOL}`)).toEqual({ site: 'axiom', address: POOL, kind: 'pair' });
    expect(parseTokenUrl(`https://axiom.trade/meme/${POOL}?chain=sol`)?.address).toBe(POOL);
  });
  it('rejects other pages', () => {
    expect(parseTokenUrl('https://axiom.trade/discover')).toBeNull();
    expect(parseTokenUrl('https://axiom.trade/@someone')).toBeNull();
    expect(parseTokenUrl('https://axiom.trade/meme/')).toBeNull();
  });
});

describe('GMGN', () => {
  it('reads /sol/token/<mint>', () => {
    expect(parseTokenUrl(`https://gmgn.ai/sol/token/${BONK}`)).toEqual({ site: 'gmgn', address: BONK, kind: 'mint' });
  });
  it('reads /sol/token/<ref>_<mint>', () => {
    expect(parseTokenUrl(`https://gmgn.ai/sol/token/AbCd1234_${BONK}`)?.address).toBe(BONK);
    expect(parseTokenUrl(`https://gmgn.ai/sol/token/a_b_${BONK}?tab=holders`)?.address).toBe(BONK);
  });
  it('ignores other chains and non-token pages', () => {
    expect(parseTokenUrl('https://gmgn.ai/eth/token/0xdac17f958d2ee523a2206206994597c13d831ec7')).toBeNull();
    expect(parseTokenUrl(`https://gmgn.ai/bsc/token/${BONK}`)).toBeNull();
    expect(parseTokenUrl(`https://gmgn.ai/sol/address/${BONK}`)).toBeNull();
    expect(parseTokenUrl('https://gmgn.ai/?chain=sol')).toBeNull();
  });
});

describe('Photon', () => {
  it('reads /<lang>/lp/<pair> with or without the language', () => {
    expect(parseTokenUrl(`https://photon-sol.tinyastro.io/en/lp/${POOL}?handle=624436cec00f61bab343e`)).toEqual({
      site: 'photon',
      address: POOL,
      kind: 'pair',
    });
    expect(parseTokenUrl(`https://photon-sol.tinyastro.io/lp/${POOL}`)?.address).toBe(POOL);
    expect(parseTokenUrl(`https://photon-sol.tinyastro.io/zh/lp/${POOL}`)?.address).toBe(POOL);
  });
  it('rejects other pages and other Photon chains', () => {
    expect(parseTokenUrl('https://photon-sol.tinyastro.io/en/discover')).toBeNull();
    expect(parseTokenUrl('https://photon-sol.tinyastro.io/@someone')).toBeNull();
    expect(parseTokenUrl(`https://photon-base.tinyastro.io/en/lp/${POOL}`)).toBeNull();
  });
});

describe('Birdeye', () => {
  it('reads /token/<mint>?chain=solana and /solana/token/<mint>', () => {
    expect(parseTokenUrl(`https://birdeye.so/token/${BONK}?chain=solana`)).toEqual({ site: 'birdeye', address: BONK, kind: 'mint' });
    expect(parseTokenUrl(`https://birdeye.so/solana/token/${BONK}`)).toEqual({ site: 'birdeye', address: BONK, kind: 'mint' });
  });
  it('reads the same paths on birdeyeterminal.com', () => {
    expect(parseTokenUrl(`https://birdeyeterminal.com/solana/token/${BONK}`)?.site).toBe('birdeye');
    expect(parseTokenUrl(`https://birdeyeterminal.com/token/${BONK}?chain=solana`)?.address).toBe(BONK);
  });
  it('treats a /token/ page without a chain as Solana', () => {
    expect(parseTokenUrl(`https://birdeye.so/token/${BONK}`)?.address).toBe(BONK);
  });
  it('ignores non-Solana chains', () => {
    expect(parseTokenUrl(`https://birdeye.so/token/${BONK}?chain=ethereum`)).toBeNull();
    expect(parseTokenUrl('https://birdeye.so/ethereum/token/0xdac17f958d2ee523a2206206994597c13d831ec7')).toBeNull();
    expect(parseTokenUrl(`https://birdeye.so/bsc/token/${BONK}`)).toBeNull();
    expect(parseTokenUrl(`https://birdeye.so/solana/token/${BONK}?chain=base`)).toBeNull();
  });
  it('rejects other pages', () => {
    expect(parseTokenUrl('https://birdeye.so/find-gems?chain=solana')).toBeNull();
    expect(parseTokenUrl(`https://birdeye.so/profile/${BONK}?chain=solana`)).toBeNull();
  });
});

describe('hosts', () => {
  it('only exact supported hosts (www. allowed)', () => {
    expect(siteForHost('pump.fun')).toBe('pumpfun');
    expect(siteForHost('WWW.DEXSCREENER.COM')).toBe('dexscreener');
    expect(siteForHost('evilpump.fun')).toBeNull();
    expect(siteForHost('pump.fun.evil.example')).toBeNull();
    expect(siteForHost('sub.gmgn.ai')).toBeNull();
    expect(parseTokenUrl(`https://pump.fun.evil.example/coin/${PUMP_MINT}`)).toBeNull();
  });
  it('rejects junk', () => {
    expect(parseTokenUrl('')).toBeNull();
    expect(parseTokenUrl('not a url')).toBeNull();
    expect(parseTokenUrl(`https://pump.fun/coin/%E0%A4%A`)).toBeNull();
  });
  it('decodes percent-encoded segments', () => {
    expect(parseTokenUrl(`https://pump.fun/coin/${encodeURIComponent(PUMP_MINT)}`)?.address).toBe(PUMP_MINT);
  });
});

describe('samePageToken', () => {
  it('compares site, address and kind', () => {
    const a = parseTokenUrl(`https://pump.fun/coin/${PUMP_MINT}`);
    const b = parseTokenUrl(`https://pump.fun/coin/${PUMP_MINT}?tab=trades`);
    const c = parseTokenUrl(`https://gmgn.ai/sol/token/${PUMP_MINT}`);
    expect(samePageToken(a, b)).toBe(true);
    expect(samePageToken(a, c)).toBe(false);
    expect(samePageToken(null, null)).toBe(true);
    expect(samePageToken(a, null)).toBe(false);
  });
});
