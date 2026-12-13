/**
 * What the background worker does with each message. All API traffic of the
 * extension goes through here.
 *
 * - `tc:lookup` (automatic, on a token page) only ever asks for a STORED
 *   result (`cachedOnly=true`).
 * - `tc:scan` / `tc:scanAddress` start a fresh scan; they are sent only from a
 *   click (the badge's or the popup's button).
 * - Nothing is called while the remote off-switch is on, the installed
 *   version is below the minimum, or the API answered 451 (not offered in the
 *   user's region), and `retryAfterSeconds` is honoured without touching the
 *   network.
 */

import { isSolanaAddress, looksLikeAddressAnyCase } from '../shared/base58';
import { readSettings } from '../shared/settings';
import { isSiteId, type AddressKind, type SiteId } from '../shared/sites';
import type { KeyValueArea } from '../shared/storage';
import type { ExtensionConfig, Gate, ResultResponse, StatusResponse, WorkerRequest } from '../shared/types';
import type { Api, ApiFailure, ApiResult } from './api';
import type { Cache, Cooldown } from './cache';
import type { ConfigLoader } from './config';
import { evaluateGate } from './gate';
import { parsePair, parseSummary } from './parse';

export interface HandlerDeps {
  api: Api;
  cache: Cache;
  config: ConfigLoader;
  local: KeyValueArea;
  version: string;
}

export interface MessageContext {
  /** The sending tab (content scripts); null for the popup. */
  tabId: number | null;
}

/** Fallback wait after a 429 / 503 that did not say how long. */
const DEFAULT_RATE_LIMIT_SECONDS = 30;
const DEFAULT_SCAN_IN_PROGRESS_SECONDS = 10;

/** Refusals of a fresh scan that hold for every token until their wait has passed (stored results are still served). */
const SCAN_REFUSALS = new Set(['paused', 'capacity', 'busy', 'quota_unavailable']);

const UNRESOLVED_MESSAGE = 'ThunderCheck could not identify the token on this page.';

/** The message as a known request, or null. Every field is checked: nothing is trusted. */
export function parseRequest(message: unknown): WorkerRequest | null {
  if (!message || typeof message !== 'object') return null;
  const m = message as Record<string, unknown>;
  switch (m.type) {
    case 'tc:lookup': {
      const kind = m.kind === 'mint' || m.kind === 'pair' ? (m.kind as AddressKind) : null;
      if (!isSiteId(m.site) || !kind || typeof m.address !== 'string') return null;
      const valid = kind === 'mint' ? isSolanaAddress(m.address) : looksLikeAddressAnyCase(m.address);
      return valid ? { type: 'tc:lookup', site: m.site, address: m.address, kind } : null;
    }
    case 'tc:scan':
      if (typeof m.mint !== 'string' || !isSolanaAddress(m.mint)) return null;
      if (m.site !== null && !isSiteId(m.site)) return null;
      return { type: 'tc:scan', mint: m.mint, site: m.site as SiteId | null };
    case 'tc:scanAddress':
      return typeof m.address === 'string' && m.address.length <= 100 ? { type: 'tc:scanAddress', address: m.address } : null;
    case 'tc:status':
    case 'tc:getDismissed':
      return { type: m.type };
    case 'tc:setDismissed':
      if (typeof m.dismissed !== 'boolean') return null;
      return typeof m.address === 'string' && m.address.length <= 100
        ? { type: 'tc:setDismissed', dismissed: m.dismissed, address: m.address }
        : { type: 'tc:setDismissed', dismissed: m.dismissed };
    default:
      return null;
  }
}

type Resolved = { ok: true; mint: string } | { ok: false; response: ResultResponse };

export function createHandler(deps: HandlerDeps) {
  const { api, cache } = deps;
  /** One request per key at a time (a page re-rendering must not multiply calls). */
  const inFlight = new Map<string, Promise<ApiResult>>();

  function once(key: string, call: () => Promise<ApiResult>): Promise<ApiResult> {
    let pending = inFlight.get(key);
    if (!pending) {
      pending = call().finally(() => inFlight.delete(key));
      inFlight.set(key, pending);
    }
    return pending;
  }

  async function gateFor(site: SiteId | null): Promise<{ gate: Gate; config: ExtensionConfig }> {
    const config = await deps.config.get();
    const settings = await readSettings(deps.local);
    return { gate: evaluateGate(config, deps.version, site, settings, await deps.config.regionNotice()), config };
  }

  /** The longest of the waits still running in `scopes`, or null. */
  async function longestCooldown(...scopes: string[]): Promise<Cooldown | null> {
    let longest: Cooldown | null = null;
    for (const scope of scopes) {
      const cooldown = await cache.cooldown(scope);
      if (cooldown && (!longest || cooldown.seconds > longest.seconds)) longest = cooldown;
    }
    return longest;
  }

  /** The answer while a wait the API asked for is still running: its own code and message, and the time left. */
  function waiting(cooldown: Cooldown, mint: string | null): ResultResponse {
    return { status: 'error', code: cooldown.code, message: cooldown.message, retryAfterSeconds: cooldown.seconds, mint };
  }

  async function failed(result: ApiFailure, mint: string | null, scope: 'summary' | 'pair'): Promise<ResultResponse> {
    if (result.code === 'geo_restricted') {
      await deps.config.blockRegion(result.message);
      return { status: 'gated', gate: { state: 'region', notice: (await deps.config.regionNotice()) ?? result.message } };
    }
    let retryAfterSeconds = result.retryAfterSeconds;
    const reason = { code: result.code, message: result.message };
    if (result.code === 'rate_limited') {
      retryAfterSeconds ??= DEFAULT_RATE_LIMIT_SECONDS;
      await cache.setCooldown(scope, retryAfterSeconds, reason);
    } else if (result.code === 'scan_in_progress' && mint) {
      retryAfterSeconds ??= DEFAULT_SCAN_IN_PROGRESS_SECONDS;
      await cache.setCooldown(`scan:${mint}`, retryAfterSeconds, reason);
    } else if (SCAN_REFUSALS.has(result.code) && retryAfterSeconds !== null) {
      await cache.setCooldown('scan', retryAfterSeconds, reason);
    }
    return { status: 'error', code: result.code, message: result.message, retryAfterSeconds, mint };
  }

  const unreadable = (mint: string | null): ResultResponse => ({
    status: 'error',
    code: 'bad_response',
    message: 'ThunderCheck sent an answer the extension could not read. Try again later.',
    retryAfterSeconds: null,
    mint,
  });

  async function resolvePair(address: string): Promise<Resolved> {
    const known = await cache.getPair(address);
    if (known) return { ok: true, mint: known };
    if (await cache.isPairNotFound(address)) return { ok: false, response: { status: 'unresolved', message: UNRESOLVED_MESSAGE } };
    const wait = await cache.cooldown('pair');
    if (wait) return { ok: false, response: waiting(wait, null) };

    const result = await once(`pair:${address}`, () => api.pair(address));
    if (result.ok) {
      const pair = parsePair(result.data);
      if (!pair) return { ok: false, response: unreadable(null) };
      await cache.putPair(address, pair.mint);
      return { ok: true, mint: pair.mint };
    }
    if ((result.status === 404 && result.code === 'not_found') || result.code === 'invalid_address') {
      await cache.putPairNotFound(address);
      return { ok: false, response: { status: 'unresolved', message: UNRESOLVED_MESSAGE } };
    }
    return { ok: false, response: await failed(result, null, 'pair') };
  }

  /** The stored result for `mint`, never a scan. */
  async function stored(mint: string, disclaimer: string): Promise<ResultResponse> {
    const cached = await cache.getSummary(mint);
    if (cached) return { status: 'result', summary: cached, disclaimer };
    if (await cache.isNotCached(mint)) return { status: 'not_cached', mint, disclaimer };
    const wait = await cache.cooldown('summary');
    if (wait) return waiting(wait, mint);

    const result = await once(`stored:${mint}`, () => api.summary(mint, { cachedOnly: true }));
    if (result.ok) {
      const summary = parseSummary(result.data);
      if (!summary || summary.mint !== mint) return unreadable(mint);
      await cache.putSummary(summary);
      return { status: 'result', summary, disclaimer };
    }
    if (result.status === 404 && result.code === 'not_cached') {
      await cache.putNotCached(mint);
      return { status: 'not_cached', mint, disclaimer };
    }
    return failed(result, mint, 'summary');
  }

  /** A fresh scan of `mint` (the user clicked). */
  async function scan(mint: string, disclaimer: string): Promise<ResultResponse> {
    const wait = await longestCooldown('summary', 'scan', `scan:${mint}`);
    if (wait) return waiting(wait, mint);

    const result = await once(`scan:${mint}`, () => api.summary(mint, { cachedOnly: false }));
    if (result.ok) {
      const summary = parseSummary(result.data);
      if (!summary || summary.mint !== mint) return unreadable(mint);
      await cache.putSummary(summary);
      return { status: 'result', summary, disclaimer };
    }
    return failed(result, mint, 'summary');
  }

  async function lookup(site: SiteId, address: string, kind: AddressKind): Promise<ResultResponse> {
    const { gate, config } = await gateFor(site);
    if (gate.state !== 'ok') return { status: 'gated', gate };
    let mint = address;
    if (kind === 'pair') {
      const resolved = await resolvePair(address);
      if (!resolved.ok) return resolved.response;
      mint = resolved.mint;
    }
    return stored(mint, config.copy.disclaimer);
  }

  async function scanAddress(input: string): Promise<ResultResponse> {
    const { gate, config } = await gateFor(null);
    if (gate.state !== 'ok') return { status: 'gated', gate };
    const address = input.trim();
    const disclaimer = config.copy.disclaimer;

    if (isSolanaAddress(address)) {
      const response = await scan(address, disclaimer);
      if (response.status !== 'error' || response.code !== 'not_a_mint') return response;
      // A pool / pair address: ask which token it belongs to.
      const resolved = await resolvePair(address);
      if (!resolved.ok) return resolved.response.status === 'unresolved' ? response : resolved.response;
      return resolved.mint === address ? response : scan(resolved.mint, disclaimer);
    }
    if (looksLikeAddressAnyCase(address)) {
      const resolved = await resolvePair(address);
      return resolved.ok ? scan(resolved.mint, disclaimer) : resolved.response;
    }
    return {
      status: 'error',
      code: 'invalid_address',
      message: 'Enter a Solana token address (32 to 44 characters).',
      retryAfterSeconds: null,
      mint: null,
    };
  }

  return async function handle(message: unknown, context: MessageContext): Promise<unknown> {
    const request = parseRequest(message);
    if (!request) return undefined;
    switch (request.type) {
      case 'tc:lookup':
        return lookup(request.site, request.address, request.kind);
      case 'tc:scan': {
        const { gate, config } = await gateFor(request.site);
        if (gate.state !== 'ok') return { status: 'gated', gate } satisfies ResultResponse;
        return scan(request.mint, config.copy.disclaimer);
      }
      case 'tc:scanAddress':
        return scanAddress(request.address);
      case 'tc:status': {
        const config = await deps.config.get();
        const settings = await readSettings(deps.local);
        return {
          version: deps.version,
          gate: evaluateGate(config, deps.version, null, settings, await deps.config.regionNotice()),
          config,
          settings,
        } satisfies StatusResponse;
      }
      case 'tc:getDismissed':
        return {
          dismissed: context.tabId !== null && (await cache.isDismissed(context.tabId)),
          address: context.tabId !== null ? await cache.dismissedAddress(context.tabId) : null,
        };
      case 'tc:setDismissed':
        if (context.tabId !== null) await cache.setDismissed(context.tabId, request.dismissed, request.address);
        return { dismissed: request.dismissed };
    }
  };
}
