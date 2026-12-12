# Spyder CEO 1.3.0 — Business Conversion

Cumulative CEO-only patch, Blocks 01–04. Install at repository root as the only `spyder-web-update*.zip` using the existing unpack workflow. No CRM, no analytics or new backend. Preserve existing main website and monetary policy.

## Acceptance

- Eight services, each with business goal, proposed deliverables, acceptance and related case, with real CTA to preselect the service in the wizard.
- Five selectable industry scenarios, each with four solution opportunities, proposed measurement criteria (not guaranteed increases), case link and CTA that preselects both industry and service. All five remain readable without JavaScript.
- Seven trust principles: written agreement, milestones, source and IP, confidentiality, payments, support, quality. Actual legal obligations require a signed agreement. No invented reviews or outcomes. Public research and portfolio links.
- Four collaboration phases, five FAQs, four-step brief (project, scope, contact, review). All contact fields optional for local export; invalid non-http(s) product URL rejected, inputs rendered as text, no submission via form. Copy and download supported with explicit action; clipboard failure selects preview for manual copy. Existing case and comparison query context retained. Language selection applies to entire wizard and exported text. No storage of brief, no tracking, no network submission. Draft is reset on pagehide (including bfcache); a downloaded file is controlled by visitor.
- English, Russian, Uzbek. Spyder Red Edition, existing navigation and wave preserved. Internal anchors within a workspace no longer reset to products.

## Enable contact delivery

Set `businessEmail` in `site/ceo/assets/conversion-config.js` to an approved public business email address and redeploy. No credential belongs in this file. Only then will the email button appear. It creates a mailto draft using the visitor's own mail app, requires a reply channel, refuses overlong URLs and does not report that the request was sent. Until then, the visitor may copy/download and share via the existing channel. This is not server-side form delivery. No verified business contact supplied; no fabricated email address. For independent web intake a verified recipient/backend, spam controls, privacy notice and live end-to-end test are required. CRM remains deferred.

## Verification and limits

`python scripts/validate_ceo.py` checks 6 routes, 180 local links/assets, JS syntax, translation triples, previous comparison data and monetary-policy invariants, new block counts. Chromium in-memory render: 96 checks (4 widths × 3 languages × [5 industry selections + 3 wizard transitions]); verifies service/industry preselection, reference context, invalid URL rejection, plain-text preview, simulated download Blob and copy feedback, no JS errors. Browser URL/history and download simulated in test harness, no real email delivery, Safari or production deployment verified. Photos, verified client testimonials and public business contact still pending. The new offerings are proposed scope/acceptance terms, not guarantees.
