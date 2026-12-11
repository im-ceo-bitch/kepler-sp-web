# Spyder Network — public website v7.4.0

Full visual redesign of the supplied website repository based on the approved Tripsy-style Spyder Website 2.0 prototype. The original 13 routes are replaced with the new shared interface, and Governance, Explorer and Developers are added. Existing brand assets and distribution configuration are retained. No application backend, accounts, payments or live chain data are added.

## Deploy using the existing ZIP workflow

1. Upload `spyder-web-update-v7.4.0.zip` into the repository root on `main`. Keep exactly one pending `spyder-web-update*.zip` there.
2. The existing **SPYDER Web — Unpack** action overlays root-relative files and removes the ZIP. No manual extraction or deletion is needed for this supplied repository snapshot.
3. The existing deployment action validates the site and publishes to Cloudflare Worker `spider-ac`, if its secrets and domain configuration are valid.
4. Check the GitHub Actions results and hard-refresh the website.

The archive intentionally does not include `.github/`: workflows, Worker name and Cloudflare secrets are unchanged. The provided repository identifies `https://spyder.ac/` as the deployed canonical URL. It does not configure `spyderchain.org`; that domain needs a deliberate Cloudflare route and canonical/sitemap change if it becomes the primary host.

## Source and local preview

```sh
python3 scripts/build_pages.py
python3 scripts/validate_site.py
node scripts/test_interactions.cjs
python3 -m http.server 8000 --directory site
```

Open `http://localhost:8000/`. The source generator is `scripts/build_pages.py`; localized secondary content is `scripts/page_content.json`. The new shared styles are in `site/assets/styles.css`. `app.js` retains locale switching, safe download links, fee simulation and DOI copy. `motion.js` adds scroll reveal, selectable reward bars and Spyder Red waves that pause offscreen and respect reduced-motion settings. No external fonts or libraries are required.

## Monetary status and publications

M-01 is the approved project monetary policy, not merely a research proposal. Consensus enforcement and Internal Mainnet activation are not independently verified. The chart reads the exact 15-year budgets from the approved source JSON, verified against cumulative-floor integer arithmetic. All amounts are planned, not live issuance. No live circulating supply or price is asserted. See `docs/PUBLICATION_AND_BRAND.md`.

The archived Whitepaper v0.2.0 links are preserved from the supplied repository. The archive did not contain a newly published 1.0 PDF/DOI; no new DOI has been fabricated. Explorer is an honest unavailable-state page until a verified endpoint is connected. Official app/support URLs remain unconfigured as in the input.

## Validation

The v7.0 baseline: 16 pages, canonical URLs, sitemap, local links and translation-attribute checks pass; 82 existing DOM contract assertions pass. Headless Chromium in-memory rendering checked 16 pages × 4 viewport widths × 3 languages (192 cases); no horizontal overflow or JS runtime errors. Real Safari/iPhone rendering, live URL verification and Cloudflare deployment have not been performed. System Apple typography is used on Apple devices; exact Tripsy CSS font family was not established.

## Whitepaper library — v7.1.0

Upload only `spyder-web-update-v7.4.0.zip` to the repository root. This cumulative archive includes v7.0 design and all v7.1 changes. The complete supplied research repository is preserved byte-for-byte under `Spider Blockchain Whitepaper/`, including its nested historical workflow (not active at the web repository root). `site/Spider Blockchain Whitepaper/` contains the 22 public source files and a fresh web-copy SHA-256 manifest; the nested workflow is not served. Six browser reading routes and a localized library are linked from the home page and navigation. The research text remains in its original language; site controls are EN/RU/UZ.

The original v0.2.0 is historical. Current approved policy is on Economy and the separate Monetary Protocol 1.0 reader, not a rewritten historical Whitepaper. Source manifest mismatches for README.md and RIGHTS_AND_BRAND.md are inherited, documented and not silently corrected. The main PDF/Markdown and English summary hashes match the original manifest. DOI and attribution are carried from supplied metadata, not externally reverified.

To refresh the library after intentionally updating its source: install `mistune==3.2.1`, run `python3 scripts/prepare_whitepaper.py`, then `python3 scripts/build_pages.py`, `python3 scripts/validate_site.py`, `python3 scripts/validate_whitepaper.py`, and `node scripts/test_interactions.cjs`. Normal builds need no new dependency because reader fragments are checked in.

Validation v7.1: 21 static pages, 97 JS DOM assertions, 84 in-memory Chromium layout/locale cases (7 routes × 4 widths × 3 languages), 19 identical public source files, 5 reader fragments. Browser network navigation was blocked by the environment; local link/anchor checks and in-memory rendering were used instead. Live Cloudflare publishing and Safari device testing remain pending.

## Whitepaper independence — v7.3.0

Current site navigation, release notes, developer research, security and support no longer require the former Whitepaper GitHub repository. Original research and historical citation metadata are retained unchanged. `CITATION-WEB.cff` is the current citation view. Read `docs/WHITEPAPER_MIGRATION.md` before archiving or deleting the former repository.

## Monetary Protocol integration — v7.4.0

The three supplied policy-update files are preserved under `Spider Blockchain Whitepaper/` and published in the existing local library. The independent Protocol Kit duplicates them and both archived PDFs, so its alternate index/design is not installed. The exact JSON SHA-256 is pinned by `scripts/monetary_policy.py`. `scripts/build_pages.py` uses its validated reward budgets and fund allocations; the chart only displays planned amounts, never live chain state. The Russian original policy reader has a separate version/status, no new DOI is claimed. EN/RU/UZ navigation and summaries remain available; original policy text is Russian.

Run `python3 scripts/validate_monetary_policy.py` after the normal site and Whitepaper validation. No changes to the deployment workflows, DNS, mainnet code or wave animation.
