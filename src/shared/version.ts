/** Dotted numeric versions, as Chrome extension manifests use them (1 to 4 parts). */

const VERSION_RE = /^\d{1,9}(\.\d{1,9}){0,3}$/;

export function parseVersion(value: unknown): number[] | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return VERSION_RE.test(trimmed) ? trimmed.split('.').map(Number) : null;
}

/** -1 when a < b, 0 when equal, 1 when a > b; missing parts count as 0. Null if either is not a version. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 | null {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

/** True only when both are versions and `installed` is lower than `minimum`. */
export function isBelowMinimum(installed: string, minimum: string | null): boolean {
  if (minimum === null) return false;
  return compareVersions(installed, minimum) === -1;
}
