# Spyder CEO — Portfolio Upgrade 2.0 / Block 01

## Scope
- Seven owned-product cards plus the existing automotive business case (eight directly accessible cases).
- Three standalone pages: iumrah Business, Kepler Engine and Spyder Messenger.
- Need-based directory (MVP, CRM, backend, iOS/AI, messaging, blockchain, business websites, UI/UX).
- Renamed the displayed Kelvin and Spyder Chain case labels; retained old URLs and tab anchors.
- Evidence section shortcuts on existing cases; related-case navigation and evidence limits on new cases.
- Auto Sale Umar public website reference. Existing showroom demo stays illustrative; commissioned-work attribution, private assets and outcomes are not asserted without client approval.
- Research tab retains comparisons and the existing anchors; no claims of parity.
- All existing demos, public links, localized content, forms and proposal crypto preserved. Added the eight portfolio references to the brief and proposal builder/validator/rendering.

## Evidence boundaries
New cases describe founder-reported development scope and architecture; the supplied website archive does not establish the native app/Rust repositories' current build, operating status, security or commercial results. No fabricated native captures, client testimonials, performance statistics or production claims. The next block requires genuine screenshots or screen recordings (with permission for client assets).

## Validation
Run from repository root:
- `python3 scripts/validate_ceo.py` — 10 CEO HTML pages, 510 local links/assets, 3-language attributes, JS syntax and unchanged M-01 values.
- `node scripts/test_ceo_portfolio.cjs` — 27 localized brief-context/invalid-route checks and 8 proposal builder references.
- `node scripts/test_ceo_proposals.cjs` — 11 tests, including the updated case allowlist and existing encryption/error handling.
- `python3 scripts/validate_site.py` — 22 total public HTML pages.
- `node scripts/test_interactions.cjs` — 100 existing network site DOM assertions.

Local Chromium launch was unavailable (no executable in this environment); visual/mobile/Safari acceptance and actual Cloudflare deployment have not been verified.

## Deploy
Upload only `spyder-web-update-ceo-portfolio-2.0-block-01.zip` to the repository root on main (remove prior update ZIPs if present). The existing `spyder-web-unpack.yml` overlays these changes, commits them and removes the ZIP. Use the existing deployment workflow `spyder-cloudflare-pages.yml` as configured in the repository. No workflow or Wrangler changes are included. If automatic deployment does not run after the unpack, launch the existing deployment workflow manually and inspect the live custom domain. Verify the 3 new case URLs and the #products / #contact sections on a real phone.
