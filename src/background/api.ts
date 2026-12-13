/**
 * The three ThunderCheck API calls the extension makes. Keyless; every call
 * carries `X-Client: thundercheck-extension/<version>` and nothing else that
 * identifies the browser (no cookies, no referrer). Redirects are refused, so
 * no request can be bounced to another host.
 */

import { CLIENT_NAME, DEFAULT_TIMEOUT_MS, SCAN_TIMEOUT_MS, SUMMARY_CLIENT } from '../shared/constants';

export interface ApiFailure {
  ok: false;
  /** HTTP status, or null when no answer arrived. */
  status: number | null;
  /** The API's `error` code (lower-cased), or `geo_restricted` (451) / `network` / `timeout` / `bad_response` / `http_<status>`. */
  code: string;
  /** Human-readable; the API's own `message` when it sent one. */
  message: string;
  retryAfterSeconds: number | null;
}

export type ApiResult = { ok: true; status: number; data: unknown } | ApiFailure;

export interface Api {
  summary(mint: string, options: { cachedOnly: boolean }): Promise<ApiResult>;
  config(): Promise<ApiResult>;
  pair(address: string): Promise<ApiResult>;
}

export interface ApiDeps {
  fetch: typeof fetch;
  apiBase: string;
  version: string;
}

const MESSAGE_MAX = 300;
/** The longest wait the API gives is `capacity`'s, until the next 00:00 UTC. */
const RETRY_AFTER_MAX = 86_400;

const DEFAULT_MESSAGES: Record<string, string> = {
  network: 'Could not reach ThunderCheck. Check your connection and try again.',
  timeout: 'ThunderCheck did not answer in time. Try again.',
  bad_response: 'ThunderCheck sent an answer the extension could not read. Try again later.',
  rate_limited: 'Too many requests right now. Try again shortly.',
  scan_in_progress: 'A scan of this token is already running. Try again shortly.',
  capacity: "Today's capacity for new scans is used up. Stored results are still shown.",
  disabled: 'ThunderCheck is temporarily switched off.',
  emergency: 'ThunderCheck is temporarily unavailable.',
  scan_failed: 'The scan failed. Try again later.',
  geo_restricted: 'This service is not available in your region.',
  not_a_mint: 'This address is not a token.',
  invalid_mint: 'This is not a valid Solana address.',
  invalid_address: 'This is not a valid Solana address.',
};

function failure(status: number | null, code: string, message?: string, retryAfterSeconds: number | null = null): ApiFailure {
  return {
    ok: false,
    status,
    code,
    message: message ?? DEFAULT_MESSAGES[code] ?? `ThunderCheck could not answer${status ? ` (HTTP ${status})` : ''}. Try again later.`,
    retryAfterSeconds,
  };
}

function retryAfter(body: Record<string, unknown>, header: string | null): number | null {
  const fromBody = body.retryAfterSeconds;
  const value = typeof fromBody === 'number' ? fromBody : header !== null && /^\d+$/.test(header.trim()) ? Number(header) : NaN;
  if (!Number.isFinite(value)) return null;
  return Math.min(RETRY_AFTER_MAX, Math.max(1, Math.ceil(value)));
}

export function createApi(deps: ApiDeps): Api {
  const headers = { 'X-Client': `${CLIENT_NAME}/${deps.version}`, Accept: 'application/json' };

  async function call(path: string, timeoutMs: number): Promise<ApiResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let response: Response;
      try {
        response = await deps.fetch(`${deps.apiBase}${path}`, {
          method: 'GET',
          headers,
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          signal: controller.signal,
        });
      } catch {
        return failure(null, controller.signal.aborted ? 'timeout' : 'network');
      }

      let text: string;
      try {
        text = await response.text();
      } catch {
        return failure(response.status, controller.signal.aborted ? 'timeout' : 'network');
      }

      const unreadable = response.status === 451 ? 'geo_restricted' : 'bad_response';
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        return failure(response.status, unreadable);
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return failure(response.status, unreadable);
      const record = body as Record<string, unknown>;

      if (response.ok) {
        return record.success === true && 'data' in record
          ? { ok: true, status: response.status, data: record.data }
          : failure(response.status, 'bad_response');
      }

      // The v1 envelope is `{ error: 'code', message }`; the site-wide region block (451) sends
      // `{ error: { code: 'GEO_RESTRICTED', message } }`.
      const nested = record.error && typeof record.error === 'object' ? (record.error as Record<string, unknown>) : null;
      const rawCode = nested ? nested.code : record.error;
      const rawMessage = nested ? nested.message : record.message;
      const code =
        response.status === 451
          ? 'geo_restricted'
          : typeof rawCode === 'string' && /^[a-z_]{1,40}$/i.test(rawCode)
            ? rawCode.toLowerCase()
            : `http_${response.status}`;
      const message = typeof rawMessage === 'string' && rawMessage.trim() ? rawMessage.trim().slice(0, MESSAGE_MAX) : undefined;
      return failure(response.status, code, message, retryAfter(record, response.headers.get('Retry-After')));
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    summary(mint, { cachedOnly }) {
      const query = `client=${SUMMARY_CLIENT}${cachedOnly ? '&cachedOnly=true' : ''}`;
      return call(`/api/v1/thundercheck/${encodeURIComponent(mint)}/summary?${query}`, cachedOnly ? DEFAULT_TIMEOUT_MS : SCAN_TIMEOUT_MS);
    },
    config() {
      return call('/api/v1/thundercheck/extension/config', DEFAULT_TIMEOUT_MS);
    },
    pair(address) {
      return call(`/api/v1/thundercheck/pair/${encodeURIComponent(address)}`, DEFAULT_TIMEOUT_MS);
    },
  };
}
