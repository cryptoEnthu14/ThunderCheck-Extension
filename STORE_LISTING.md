# Chrome Web Store listing (draft)

Draft text for the store submission. Factual only: no claim that any token is
safe, no guarantees. Review before submitting.

## Name

ThunderCheck

## Publisher

ThunderWorks Corp (the developer account and the name shown as the publisher).

## Support email

Contact: support@thunderlaunch.fun

## Short description (124 of 132 characters)

Shows a Solana token's ThunderCheck scan result as a small badge on pump.fun, DEX Screener, Axiom, GMGN, Photon and Birdeye.

## Category

Tools

## Long description

ThunderCheck is the Solana token scanner run by ThunderLaunch. This extension
shows a token's ThunderCheck result while you are already looking at that token
on a trading site, so you do not have to copy the address into another tab.

On a token page of pump.fun, DEX Screener, Axiom, GMGN, Photon or Birdeye, a
small ThunderCheck badge appears in the bottom-right corner with the token's
Safety Score (0-100) and the result label. Click it to see:

- the token's name and symbol
- the score and the result label
- up to three of the risks the scan found, by name
- the parts of the scan that could not be completed ("Could not check: …")
- when the scan ran (UTC)
- a link to the full report on thunderlaunch.fun

If no result is stored for a token yet, the badge offers a "Scan with
ThunderCheck" button. A scan only ever starts when you click; the extension
never scans on its own.

The toolbar popup shows the current page's result, lets you scan any Solana
token address, and lets you switch the badge off on any of the supported sites.
You can also hide the badge on a tab with its close button.

What the result means: ThunderCheck is an automated analysis of on-chain data
(authorities, liquidity, holders, sell simulation and more). A score with no
major flags is not a guarantee that a token is safe, and a flagged token is not
proof of bad intent. Results are not financial advice and not an endorsement of
any token. Always do your own research.

What the extension does not do: it has no access to your wallet, cannot sign
or send transactions, does not trade, and does not read the content of the
pages you visit. It contains no analytics or tracking.

Privacy: the only information sent is the token address of the page you are
viewing (or the one you type into the popup), the extension's name and version,
and your IP address as part of the request. Details:
https://thunderlaunch.fun/privacy-policy

Contact: support@thunderlaunch.fun

## Single purpose

Show the ThunderCheck scan result for the Solana token the user is viewing on a
supported trading site, and let the user scan a token address on request.

## Permission justifications

**storage**
Stores the user's per-site on/off switches and the extension's settings
fetched from the ThunderCheck API (refreshed at most hourly), and keeps recent
scan results in session storage for up to a minute so the same token is not
requested repeatedly. Nothing stored is sent anywhere.

**Host permission: https://thunderlaunch.fun/\***
The background service worker requests scan results from the ThunderCheck API
on this origin. It is the only server the extension contacts.

**Content scripts on pump.fun, dexscreener.com, axiom.trade, gmgn.ai,
photon-sol.tinyastro.io, birdeye.so and birdeyeterminal.com**
On these sites the content script reads the token (or trading-pair) address
from the page URL and displays the result badge. It does not read the page's
content, forms, cookies or wallet, and it does not run on any other site.

**Remote code**
No. All code is in the package. The extension receives only data (JSON) from
the API and renders every string as text.

## Data use disclosures (Privacy practices tab)

Suggested answers; confirm against the final form.

What user data is collected:

- **Website content**: yes, limited to the token or trading-pair address in
  the URL of a supported site's token page (or an address the user types into
  the popup). Sent to the ThunderCheck API to look up the result. Nothing else
  from the page.
- Personally identifiable information, health, financial and payment
  information, authentication information, personal communications,
  location, web history, user activity: **no**.

Note: the API necessarily sees the requester's IP address (used for rate
limiting). Whether reviewers treat "token addresses of pages viewed on
supported sites" as **web history** rather than website content is a judgement
call; if in doubt, also tick web history and describe the same limited use.

Certifications (all true for this extension):

- User data is not sold or transferred to third parties, outside of the
  approved use cases.
- User data is not used or transferred for purposes unrelated to the item's
  single purpose.
- User data is not used or transferred to determine creditworthiness or for
  lending purposes.

Privacy policy URL: https://thunderlaunch.fun/privacy-policy

## Assets to prepare

- Icon 128×128: `icons/icon-128.png`.
- Screenshots (1280×800): the badge on a token page, the expanded card, the
  popup. The browser tests save reference screenshots to `.e2e/screenshots/`,
  but those use a blank fixture page: take store screenshots on the real sites.
- Small promo tile 440×280 (optional).
