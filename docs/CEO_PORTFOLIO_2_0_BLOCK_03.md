# Spyder CEO — Portfolio Upgrade 2.0 / Block 03: Technical Case Studies

## Delivered in the working tree
- Replaced eight shallow architecture strips with technical studies: the engineering problem, three connected diagram stages, three engineering decisions, evidence, verification boundaries, transferable business value and source/related-case links.
- Added an accessible `#technical` anchor on every case, a link in each case hero, and an eight-case engineering index at the top of Expertise (`#technical-cases`). All new copy is provided in EN/RU/UZ.
- The diagrams use semantic ordered lists, static HTML and responsive CSS, adapting to vertical flow on small screens. No JavaScript dependency or artificial dashboard screenshots.
- Existing product experience captures, demos, project statuses, forms, encrypted proposals, navigation and M-01 monetary rules are preserved.
- Four cases now use inspected source snapshots; public concepts and prototypes remain explicitly labeled. This is evidence of code/design review, not a release, security audit, real payment or performance claim.

## Internal evidence ledger (18 Dec 2026)
Only summarized nonconfidential engineering findings are published on the case pages. Source archives, customer data and credentials are **not** part of the website or overlay.

| Case | Reviewed evidence | What can be stated |
|---|---|---|
| iumrah | `kepler-ios-main(20261218-054947).zip` (SHA-256: 52f9a52bb5c33a42f1b9d6fd6c0c7710fe026e919ec5babbbfeb754a1c148757); Sources/Core/BookingDraftBuilder.swift, Sources/Services/PackageQuoteService.swift, Sources/Services/RemotePackageEngineClient.swift, Sources/State/BookingStore.swift | Draft includes selected flight/hotel snapshots and quote proof; local-only quote throws; booking creation requires quote proof. Public configurator and listing observed in Block 02. Not a native runtime test. |
| iumrah Business | `lattice-mobile-main(20261218-052707).zip` (SHA-256: f2e62d711f679c68c5a0a070f47f47263ee228aed731853f9c1620e37fecd7a3); Sources/Views/BookingsView.swift, BookingDetailView.swift, Sources/Networking/APIClient+Offers.swift | Status filters, component detail cards, UI stage gates and offer methods are present in source. No production account or native execution reviewed. |
| Kepler Engine | `kepler-backend-update-rust-parity-03-continuation.zip` (SHA-256: b9568b358cbb8f2c9f102387425185c0da76a934a46da70867091c816b429773); crates/package/src/itinerary.rs, crates/pricing/src/booking_quote.rs, src/quote_gateway_http.rs, tests/fixtures/quote-contract-parity.json | Itinerary and quote verification are separate; quote assertions reject mismatches, sandbox quote is not bookable, and parity fixtures/tests are present. Source is an update overlay, not a complete Rust checkout; tests not executed. Block 02 browser sandbox 8/8 is simulated. |
| Kelvin | Public Playground and Trust page reviewed in Block 02 | Fictional account retrieval with protected value hidden, published local-first trust design. Native Vault or cryptography not inspected. |
| Spyder Chain | Public policy and economy, repository monetary-policy.json and validation | Exact 15-year reward values and supply invariants checked; activation disabled. Not live issuance, validator or consensus audit. |
| Spyder Messenger | Published network concept page and founder-described planned delivery architecture | Intended identity/transport/delivery-state separation, not tested messenger, relay, cryptography or operational availability. |
| Auto Sale Umar | `auto-sale-umar-web-main 2(2).zip` (SHA-256: a8d1859be04b1fea5fe5e810e0a34dfa6bf6c6c2069fbbe98374d6f4389c6ce8); app/display/page.tsx, functions/api/catalog.ts, functions/api/visits.ts | Catalogue cache, periodic refresh, signature comparison, URL/QR creation, public visit POST and staff check on management handlers exist in the reviewed snapshot. Public storefront & visit UI observed in Block 02; TV, current deployment, and real visit not tested. |
| Spector | Existing original prototype and recording | Simulated temperature, lighting, mode. Hardware adapter and command feedback are target architecture; no physical vehicle integration verified. |

## Validation
- Existing 10 CEO pages, 573 local links/assets, 15 exact M-01 annual values, 7 comparisons, 6 competencies, 8 services and related invariants pass.
- New `scripts/validate_ceo_technical.py` is called by the existing CEO validator. Checks all eight sections, 24 diagram stages, 24 engineering decisions, 8 verification boundaries, 8 index links, maturity labels, 223 translation leaves and leaf safety.
- Experience checks: 12 source capture hashes, 8 routes, lightbox navigation, localization, keyboard and focus pass.
- 27 localized reference/invalid-route checks and 11 proposal encryption/validation tests pass.
- Site-wide validation: 22 HTML pages and 100 network DOM assertions pass.
- Current local website could not be visually rendered in the available browser environment. Device/Safari acceptance and production deployment have not occurred. Project-specific native/backend tests were not executed during this portfolio review.

## Handoff
Keep this work in the cumulative tree; the user asked for a single deploy overlay after Block 04, based on original `kepler-sp-web-main.zip`. No separate Block 03 delivery. Internal working checkpoint contains only modified/new project files, not reviewed private source archives.
