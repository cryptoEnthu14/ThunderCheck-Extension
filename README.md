# ThunderCheck browser extension

A Chrome extension (Manifest V3) that shows a Solana token's
[ThunderCheck](https://thunderlaunch.fun/thundercheck) result as a small
floating badge while you look at that token on a trading site. ThunderCheck is
the token scanner run by ThunderLaunch.

It is read-only: it has no wallet access, cannot trade, and sends no telemetry.

## What it does

- On a token page of a supported site, the badge shows the **stored**
  ThunderCheck result: Safety Score (0-100) and the result label exactly as the
  API words it (a clean result reads "No major flags found").
- If no result is stored, it shows a quiet **Scan with ThunderCheck** button.
  One click starts one fresh scan. Nothing scans automatically.
- Clicking the badge opens a small card: token (its symbol without a "$" and
  its name), score, result label (with **RUGGED** or **LIQUIDITY COLLAPSED** in
  red when the API says so), up to 3 top risks (failures before warnings; a
  warning's dot is coloured by its severity, as on the site), what could not be
  checked, the scan time in UTC, the disclaimer from the remote config
  ("Automated on-chain scan. Not financial advice. Not an endorsement of any
  token."), a **Full report** link, and **Rescan** once the result has passed
  the server's freshness limit (before that the server would only return the
  same stored scan).
- The badge sits in the bottom-right corner inside a closed Shadow DOM (site
  CSS cannot touch it, it cannot touch the site). It can be hidden for the tab
  (×), and switched off per site in the popup.
- The toolbar popup shows the current tab's result, a field to scan any token
  address, per-site switches, and links to the privacy policy and help. The
  "Launch safely here" link (when the API returns one) appears **only in the
  popup**, never inside a third-party page.

## Supported sites

| Site | Token page URL | How the token is found |
|---|---|---|
| pump.fun | `https://pump.fun/coin/<mint>` (older: `https://pump.fun/<mint>`) | mint |
| DEX Screener | `https://dexscreener.com/solana/<pair or token>` (often lower-cased) | pair lookup |
| Axiom | `https://axiom.trade/meme/<pair>` | pair lookup |
| GMGN | `https://gmgn.ai/sol/token/<mint>` (or `<ref>_<mint>`) | mint |
| Photon | `https://photon-sol.tinyastro.io/<lang>/lp/<pair>` | pair lookup |
| Birdeye | `https://birdeye.so/token/<mint>?chain=solana`, `https://birdeye.so/solana/token/<mint>`, and the same paths on `birdeyeterminal.com` | mint (other chains ignored) |

Parsing lives in `src/shared/sites.ts` (unit-tested in
`tests/unit/sites.test.ts`); the rules that overlap with the ThunderLaunch
app's link parser (`src/lib/telegram/mintExtract.ts`) are ported from it.
Birdeye's token pages now redirect from `birdeye.so/solana/token/<mint>` to
`birdeyeterminal.com/solana/token/<mint>`, so both hosts are matched.

Verification status of these patterns (November 2026): GMGN and Birdeye were
checked against the live sites' responses; pump.fun `/coin/`, DEX Screener and
Photon `/en/lp/` against published links; **Axiom `/meme/<pair>` could not be
verified** (the site blocks automated access and no published example was
found). All six sites serve a bot challenge to headless browsers, so none of
the token pages could be loaded in an automated browser.

## Permissions and why

| Manifest entry | Why |
|---|---|
| `permissions: ["storage"]` | Keeps the remote config (1 hour), the per-site switches, and a short-lived cache of results in `chrome.storage`. |
| `host_permissions: ["https://thunderlaunch.fun/*"]` | The background worker calls the ThunderCheck API there. This is the only origin the extension contacts. |
| `content_scripts.matches` (pump.fun, dexscreener.com, axiom.trade, gmgn.ai, photon-sol.tinyastro.io, birdeye.so, birdeyeterminal.com) | Reads the token address from the page URL and draws the badge. Chrome shows these as "read and change your data on …" at install. The script does not read page content, cookies, forms or wallets. |

Not requested: `tabs`, `activeTab`, `scripting`, `<all_urls>`, `webRequest`,
`cookies`, or any optional permission. The popup finds the current tab's
result with `chrome.tabs.query({ active: true, currentWindow: true })` and
`chrome.tabs.sendMessage`. Neither needs a permission: without `tabs` the
query returns the tab's id with its URL and title left out, and
`sendMessage` can only reach this extension's own content script (on any
other page it fails, and the popup says which sites it works on). This is
exercised by the browser tests (the popup page is opened as a tab there; the
APIs behave the same in the toolbar popup).

## Network calls

Only the background service worker calls the network; the content script and
popup ask it by message (a post-build check fails the build if `fetch` appears
anywhere else). All calls are keyless `GET`s to the API origin with the
header `X-Client: thundercheck-extension/<version>`, `credentials: "omit"` (no
cookies), no referrer, and redirects refused.

| Call | When | Timeout |
|---|---|---|
| `GET /api/v1/thundercheck/{mint}/summary?client=extension&cachedOnly=true` | Automatically, on a token page: stored result only, never a scan | 8 s |
| `GET /api/v1/thundercheck/{mint}/summary?client=extension` | Only after a click (Scan / Rescan / popup Scan): may start a fresh scan | 30 s (the API answers within 25 s: the report, or `503 scan_in_progress`) |
| `GET /api/v1/thundercheck/pair/{address}` | On DEX Screener, Axiom and Photon pages (and for a popup address that is not a mint) | 8 s |
| `GET /api/v1/thundercheck/extension/config` | At most once an hour (5 minutes after a failure) | 8 s |

Caching in the worker (`chrome.storage.session`: in memory, survives the
worker being stopped, cleared when the browser closes):

- a result: for what is left of its freshness limit (`maxAgeSeconds` minus its
  age), never more than 60 s;
- "not stored" (`404 not_cached`): 10 s;
- pair answers: until the browser closes; an unknown pair: 5 minutes;
- `429` / `503 scan_in_progress`: no call until `retryAfterSeconds` has passed
  (30 s / 10 s when the API gives no wait);
- `503 paused` / `capacity` / `busy` / `quota_unavailable` (refusals of a fresh
  scan): no fresh scan of any token until `retryAfterSeconds` has passed
  (stored results still load). `capacity`'s wait runs to the next 00:00 UTC.
  The extension never sends `allowStale`.

The wait comes from `retryAfterSeconds` (or the `Retry-After` header), up to a
day. Offline, timeouts, non-JSON answers, unexpected shapes and refusals are
shown as a short message with a Retry button; the API's own `message` is shown
when it sends one. While a wait runs, the button reads "Try again in …" (in
seconds up to 90 s, then minutes, then hours and minutes). Every server string
is rendered with `textContent`, and links are only rendered when they are
`https` on `thunderlaunch.fun` (or the Chrome Web Store for the update link).

A `451` (the site answers it to every API call from a region where the service
is not offered: `{ "error": { "code": "GEO_RESTRICTED", "message": … } }`) works
like the off-switch: the badge and the popup show the API's message ("This
service is not available in your region.") with no Retry button, and no call of
any kind (config, summary, pair) is made for an hour.

## Remote controls (the off-switch)

`GET /api/v1/thundercheck/extension/config` returns
`{ enabled, minClientVersion, disabledSites, storeUrl, copy }`:

- `enabled: false`: the extension shows nothing on any page and makes no
  summary or pair calls; the popup shows `copy.pausedNotice`.
- `minClientVersion` higher than the installed version: no summary or pair
  calls; the badge shows `copy.updateNotice` (with a link to `storeUrl` when
  given) and so does the popup.
- `disabledSites` (site ids `pumpfun`, `dexscreener`, `axiom`, `gmgn`,
  `photon`, `birdeye`): nothing is shown or called on those sites.
- `copy.disclaimer` replaces the built-in one only when it still contains both
  "not financial advice" and "not an endorsement".

The built-in copy (`DEFAULT_CONFIG` in `src/background/config.ts`) is the same
text the endpoint sends (ThunderLaunch's `src/lib/thundercheck/extensionConfig.ts`);
change both together.

The config is kept in `chrome.storage.local` for 1 hour. If it cannot be
fetched (offline, an error, a 404 while the endpoint is not deployed, an
unreadable answer), the last stored copy is used however old; if there never
was one, the built-in defaults apply (enabled, no sites disabled, built-in
copy). So a switch takes effect within about an hour on browsers that already
have a config, and on the next lookup for new installs. For an immediate stop
the API can also answer the summary with `503 disabled`, whose message the
badge shows.

## Build

Requires Node 20+.

```bash
npm install
npm run build            # production: API https://thunderlaunch.fun -> dist/
npm run build:staging    # API https://staging-thunderlaunch.vercel.app -> dist/
THUNDERCHECK_API_BASE=http://127.0.0.1:8787 npm run build:dev   # local mock -> dist/
npm run zip              # production build + release/thundercheck-extension-<version>.zip
```

The API origin is compiled in and is also the only host permission (a dev
build against `http://127.0.0.1:<port>` gets `http://127.0.0.1/*`). Every build
runs `scripts/verify-dist.mjs`, which fails the build if the manifest asks for
more than `storage` + the API origin, if any bundle contains `eval`,
`new Function`, `innerHTML`, dynamic `import()` or a URL outside the allowed
ones, if anything but the background worker makes network calls, if the
content script references the launch link, or if UI code reads the raw
`verdict` field or contains the word "Safe".

## Load it in Chrome

1. `npm run build` (or `build:staging` / `build:dev`).
2. Open `chrome://extensions`, switch on **Developer mode**.
3. **Load unpacked** and choose the `dist/` folder.

For a local mock: `npm run mock` (serves the three endpoints on port 8787;
`node mock/server.mjs <port>` for another port), then
`THUNDERCHECK_API_BASE=http://127.0.0.1:8787 npm run build:dev` and load `dist/`.
The mock answers with production's shapes, texts and waits; `POST /__mock/state`
can make it refuse a scan as production does (`{ "errors": { "<mint>": { "refusal":
"paused" } } }`, also `busy`, `capacity`, `quota_unavailable`, `scan_in_progress`,
`rate_limited`, `disabled`, `emergency`, `scan_failed`, `internal_error`; add
`delayMs` to answer late) or answer every call with the region `451`
(`{ "geoBlocked": true }`). See the top of `mock/server.mjs`.

## Test

```bash
npm test           # typecheck + unit tests (vitest)
npm run test:e2e   # browser tests (Playwright + Chromium, headless)
npm run test:live  # one check against the production API (see below)
```

- **Unit tests** (`tests/unit/`): URL parsers for every site with edge cases,
  base58 checks, version comparison, display helpers, response parsing, cache
  expiry, config fetch/fallback/backoff, and the worker's message handling
  with a stubbed `fetch` (cached-only lookups, scans, pair resolution, gates,
  every 429/503/500 refusal with production's message and wait, the region
  `451`, timeouts, offline, non-JSON, worker restart, malformed messages).
- **Browser tests** (`tests/e2e/extension.spec.ts`): build the extension
  against `mock/server.mjs` (started automatically on port 18787, override
  with `E2E_MOCK_PORT`), load it unpacked into Chromium with a fresh profile
  per test, and serve the six sites' pages from a local fixture through
  Playwright request interception (no real site is contacted). The fixture
  page has a strict CSP and hostile CSS. The closed shadow root is read
  through the DevTools protocol. Covered: stored result → badge and card;
  not stored → scan button, one click = one fresh scan; Rescan; off-switch;
  update notice; remote `disabledSites`; per-site switch in the popup; popup
  result, launch link (popup only) and scan field; pair sites; SPA
  navigation; per-tab dismissal; config 404 defaults; rate-limit countdown;
  a rugged result; each refusal of a scan (paused, busy, quota_unavailable,
  scan_in_progress, capacity) with its wait; a blocked region (451).
- **Live check** (`tests/e2e/live.spec.ts`, only with `LIVE=1`): the
  production build against the real `https://thunderlaunch.fun` summary
  endpoint for BONK (`DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263`). The
  pump.fun page is a local fixture; the API is real. If no result is stored it
  clicks Scan once (one fresh scan from the anonymous daily budget). It reads
  production's config too and expects the disclaimer that config sends.

Playwright uses the Chromium build in `~/Library/Caches/ms-playwright` (run
`npx playwright install chromium` if it is missing). Screenshots land in
`.e2e/screenshots/`. `HEADED=1` runs with a visible browser.

## Release checklist

1. Check production's config
   (`https://thunderlaunch.fun/api/v1/thundercheck/extension/config`): it
   answers `enabled: true`, and its `minClientVersion` is at or below the
   version being released (a higher one would show the update notice at once).
2. Bump `version` in `package.json` for every package that changes (it becomes
   the manifest version and the `X-Client` version).
3. `npm test`, `npm run test:e2e`, `npm run test:live`.
4. `npm run zip` and upload `release/thundercheck-extension-<version>.zip`.
   A zip in `release/` is only as current as the code it was built from:
   build it again right before uploading (`npm run zip` does). Store text:
   `STORE_LISTING.md`. Privacy: `PRIVACY.md`.
5. After the store approves it, set `NEXT_PUBLIC_THUNDERCHECK_EXTENSION_URL`
   on the site to the store page, as ThunderLaunch's
   `docs/THUNDERCHECK_EXTENSION.md` ("Publishing") describes.

## Layout

```
src/manifest.json          manifest template (version, host permission and matches are filled in by the build)
src/background/            service worker: API client, config, cache, message handlers
src/content/               content script: URL watching, badge (closed shadow root), styles
src/popup/                 toolbar popup
src/shared/                site parsers, base58, versions, formatting, DOM rendering, settings, types
scripts/                   build, post-build checks, zip, icon generation
mock/server.mjs            local mock of the three endpoints
tests/unit/, tests/e2e/    vitest and Playwright tests
icons/                     16/32/48/128 px icons (rendered from ThunderLaunch's public/logo-icon.svg by `npm run icons`)
```

## License

Apache License 2.0. See [LICENSE](LICENSE).
