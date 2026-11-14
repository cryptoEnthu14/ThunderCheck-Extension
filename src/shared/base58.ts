/** Base58 (Bitcoin alphabet) checks for Solana addresses, without a dependency. */

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const INDEX = new Map<string, number>([...ALPHABET].map((char, i) => [char, i]));

/** Number of bytes `value` decodes to, or null when it is not base58. */
export function base58ByteLength(value: string): number | null {
  if (value.length === 0) return null;
  const bytes: number[] = [];
  for (const char of value) {
    const digit = INDEX.get(char);
    if (digit === undefined) return null;
    let carry = digit;
    for (let i = 0; i < bytes.length; i += 1) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  let leadingZeros = 0;
  while (leadingZeros < value.length && value[leadingZeros] === '1') leadingZeros += 1;
  return leadingZeros + bytes.length;
}

/** A real 32-byte Solana address, written exactly (base58 is case-sensitive). */
export function isSolanaAddress(value: string): boolean {
  return value.length >= 32 && value.length <= 44 && base58ByteLength(value) === 32;
}

/**
 * The shape of an address that a site may have lower-cased (DEX Screener does):
 * 32-44 characters from the base58 alphabet in either case. Upper-case `I`/`O`
 * and lower-case `l` are accepted because lower-casing produces them. Only the
 * API can say what it points at.
 */
export function looksLikeAddressAnyCase(value: string): boolean {
  return /^[1-9A-Za-z]{32,44}$/.test(value);
}
