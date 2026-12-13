# ThunderCheck extension: privacy

The ThunderCheck extension has no accounts, no analytics, no telemetry, no
advertising and no tracking of any kind. It does not read wallets, forms,
cookies or the content of the pages you visit.

ThunderLaunch's full privacy policy: https://thunderlaunch.fun/privacy-policy

## What leaves your browser

The extension contacts one server only: the ThunderCheck API at
`https://thunderlaunch.fun`. Each request carries exactly this:

1. **The token address of the page you are looking at**, taken from the page's
   URL on a supported site (pump.fun, DEX Screener, Axiom, GMGN, Photon,
   Birdeye). On DEX Screener, Axiom and Photon this is the trading-pair
   address in the URL, which the API resolves to the token. If you type an
   address into the popup's scan field, that address. Nothing else from the
   URL or the page is sent (no full URL, no page title, no query string).
2. **The client name and version**, in the header
   `X-Client: thundercheck-extension/<version>`, plus the fixed query values
   `client=extension` and, for automatic lookups, `cachedOnly=true`.
3. **Your IP address**, which is part of any internet request. The API uses it
   for per-IP rate limiting.

Requests are sent without cookies and without a referrer. They contain no
identifier for you, your browser or your installation, and no browsing
history.

The extension also fetches its settings from
`https://thunderlaunch.fun/api/v1/thundercheck/extension/config` at most once
an hour. That request carries only the client header and your IP address.

## When requests happen

- When you open a token page on a supported site: one request for the stored
  result (it never starts a scan). On DEX Screener, Axiom and Photon pages one
  more request first resolves the pair address to the token.
- When you click Scan or Rescan, or use the popup's scan field: one request
  that may start a fresh scan.
- On other pages of those sites, and on every other website, the extension
  makes no requests.

## What is stored on your device

- In `chrome.storage.local` (kept until you remove the extension): the
  extension's settings from the server, and your per-site on/off switches.
- In `chrome.storage.session` (memory only, cleared when the browser closes):
  recent results for up to a minute, which pair addresses belong to which
  token, which tabs you hid the badge on, and rate-limit waits.

None of this is sent anywhere. There is no list of tokens or pages you viewed
kept on disk.

## Questions

See https://thunderlaunch.fun/help or the privacy policy linked above.

Contact: support@thunderlaunch.fun
