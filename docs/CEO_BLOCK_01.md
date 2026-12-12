# Spyder CEO — Block 01 / Personal Brand

Additive update. `site/ceo/` is self-contained, with the original Spyder symbol and Wave renderer copied from website 7.4.0. No existing main-site pages, scripts, whitepaper or workflows are overwritten.

## Deployment

1. Apply `spyder-web-update-ceo-1.0.0.zip` at repository root with the existing unpack workflow. It adds the CEO section at `https://spyder.ac/ceo/` once the existing site is redeployed (check the actual URL). The main site navigation is not changed by this patch.
2. For `https://ceo.spyder.ac/` as the root of a separate site, deploy the included `wrangler.ceo.json` configuration from repository root using `npx wrangler@4 deploy --config wrangler.ceo.json` with authorized Cloudflare credentials. In Cloudflare Workers & Pages → spyder-ceo → Settings → Domains & Routes, attach the custom domain `ceo.spyder.ac`. Do not attach it to the existing asset-only `spider-ac` Worker, which would serve the network homepage. Do not replace the existing workflow. The new deployment is manual; no Cloudflare changes were made by this patch.
3. Verify both URLs in a browser and check DNS/TLS, correct domain routing and no unexpected indexing. Consider setting one canonical URL after choosing the final deployment route.

## Content and approvals

- English default, Russian and Uzbek translations. Language preference is stored locally; project draft contents are not stored or transmitted by the page. The downloadable brief is local only, not a submitted inquiry. Do not add analytics or lead collection until the privacy/contact workflow is agreed.
- Name `Aziz Kodirov` taken from the existing Whitepaper citation metadata; confirm preferred public spelling and professional identity. The typographic AK monogram is intentional: no portrait was provided. Supply approved portrait, public professional contact and client case materials before promoting the page to prospects.
- Own project introductions and category-level market references are previews. No client results, release status guarantees, feature superiority, testimonials or credentials are invented. No fake form submissions.
- Future blocks: 02 Product Showcase; 03 Product Intelligence; 04 Business Conversion; 05 Personal Proposals. CRM and sales automation deferred.

## Block 01 revision 1.0.1 — acceptance criteria

- A true six-panel workspace: exactly one selected section when JavaScript runs, keyboard navigation (arrows/Home/End), linkable section hashes, browser history, and a readable document without JavaScript. Top-level calls to action open the relevant workspace. Language switching supports EN/RU/UZ and an explicit `?lang=` parameter. English is the fallback; the previously selected language may persist locally.
- Founder introduction appears in the hero; profile has mission, working principles, product-development context, and links to original public research and monetary protocol. The monogram remains until an approved portrait is supplied. Name spelling is sourced from the Whitepaper, not independently verified.
- The primary project cards distinguish development, research/Devnet and concept stages. These are introductions, not full case studies (Block 02). References to competitor products are not feature comparisons (Block 03).
- The initial brief collects project type, stage, indicative budget and challenge and downloads a text file; it is not a sent lead. A confirmed direct contact, contact delivery, contracts and customer evidence are not invented. Full conversion workflow is Block 04. Individual proposals are Block 05. CRM remains out of scope.
- Retains the original Spyder Wave implementation, red/black/white palette, Capsule navigation and responsive layout. Assets remain local. No tracking or network requests initiated by the brief.
- Tests: static links/IDs/translations and JS syntax; Chromium in-memory page loading (external/file navigation blocked in this environment), 72 panel/language/width combinations, keyboard navigation, hash history, downloadable brief. URL query replacement was stubbed in the in-memory harness; actual query persistence, live deployment, Safari and DNS are not verified. External project and DOI links are supplied references, not verified online.

Replace 1.0.0 with `spyder-web-update-ceo-1.0.1.zip` at repo root; do not leave both update ZIPs in the root. This patch contains the full CEO section and its standalone deployment configuration, not the main website.
