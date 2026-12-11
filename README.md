# Spyder Network — public website v7.0.0

Full visual redesign of the supplied website repository based on the approved Tripsy-style Spyder Website 2.0 prototype. The original 13 routes are replaced with the new shared interface, and Governance, Explorer and Developers are added. Existing brand assets and distribution configuration are retained. No application backend, accounts, payments or live chain data are added.

## Deploy using the existing ZIP workflow

1. Upload `spyder-web-update-v7.0.0.zip` into the repository root on `main`. Keep exactly one pending `spyder-web-update*.zip` there.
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

Open `http://localhost:8000/`. The source generator is `scripts/build_pages.py`; localized secondary content is `scripts/page_content.json`. The new shared styles are in `site/assets/styles.css`. `app.js` retains locale switching, safe download links, fee simulation and DOI copy. `motion.js` adds scroll reveal, selectable reward bars and monochrome waves that pause offscreen and respect reduced-motion settings. No external fonts or libraries are required.

## Monetary status and publications

M-01 is the approved project monetary policy, not merely a research proposal. Consensus enforcement and Internal Mainnet activation are not independently verified. The chart computes an integer-unit normalized 15-year schedule with a 0.9 annual factor and assigns rounding residue to the final year for display only. No live circulating supply or price is asserted. See `docs/PUBLICATION_AND_BRAND.md`.

The archived Whitepaper v0.2.0 links are preserved from the supplied repository. The archive did not contain a newly published 1.0 PDF/DOI; no new DOI has been fabricated. Explorer is an honest unavailable-state page until a verified endpoint is connected. Official app/support URLs remain unconfigured as in the input.

## Validation

16 pages, canonical URLs, sitemap, local links and translation-attribute checks pass; 82 existing DOM contract assertions pass. Headless Chromium in-memory rendering checked 16 pages × 4 viewport widths × 3 languages (192 cases); no horizontal overflow or JS runtime errors. Real Safari/iPhone rendering, live URL verification and Cloudflare deployment have not been performed. System Apple typography is used on Apple devices; exact Tripsy CSS font family was not established.
