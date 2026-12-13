/**
 * Build-time and fixed constants. `__API_BASE__` is replaced by esbuild
 * (scripts/build.mjs) and by vitest (vitest.config.ts); nothing here is read
 * from the network.
 */

declare const __API_BASE__: string;

/** Origin of the ThunderCheck API, without a trailing slash. */
export const API_BASE: string = __API_BASE__;

/** Sent as `X-Client: thundercheck-extension/<version>`. */
export const CLIENT_NAME = 'thundercheck-extension';
/** The `client` query value the summary endpoint expects from this extension. */
export const SUMMARY_CLIENT = 'extension';

/**
 * A fresh scan. The API answers within 25 s of the request arriving (the report, or
 * `503 scan_in_progress` when the scan is still running then), plus network time.
 */
export const SCAN_TIMEOUT_MS = 30_000;
/** Every other call: stored results, config, pair lookups. */
export const DEFAULT_TIMEOUT_MS = 8_000;

/** Upper bound on how long the worker keeps a result, whatever the API says. */
export const SUMMARY_CACHE_MAX_SECONDS = 60;
/** A `not_cached` answer is remembered this long (the API's own CDN keeps it 10 s). */
export const NOT_CACHED_CACHE_SECONDS = 10;
/** A pair the API could not resolve is asked about again after this long. */
export const PAIR_NOT_FOUND_CACHE_SECONDS = 300;

/** `chrome.storage.local` key of the stored remote config (see background/config.ts). */
export const CONFIG_KEY = 'tc.config';
/** The config is fetched at most once an hour. */
export const CONFIG_CACHE_SECONDS = 3_600;
/** After a failed config fetch, the next attempt waits this long. */
export const CONFIG_RETRY_SECONDS = 300;
/** After a `451` (the service is not offered in the user's region), no call is made for this long. */
export const REGION_BLOCK_SECONDS = 3_600;

/** Fixed public pages, linked from the popup. */
export const PRIVACY_POLICY_URL = 'https://thunderlaunch.fun/privacy-policy';
export const HELP_URL = 'https://thunderlaunch.fun/help';

/** Hosts whose links the extension will render (server-supplied URLs are checked against this). */
export const LINK_HOSTS: readonly string[] = ['thunderlaunch.fun', 'www.thunderlaunch.fun', new URL(API_BASE).hostname];
/** Extra hosts allowed for the config's `storeUrl`. */
export const STORE_LINK_HOSTS: readonly string[] = ['chromewebstore.google.com', 'chrome.google.com'];
