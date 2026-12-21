# SPYDER: one Worker — website handoff, review only

The provided web repository contains BOTH current sites: network (site/) and CEO
(site/ceo/). No separate CEO repository is needed. Original pages, media, documents,
portfolio, proposal routes, styles, links, and Web Worker workflows are unchanged.

## Local preparation

Run the existing repo validation tools, then:

    node --test scripts/unified-hosting/router.test.mjs
    node scripts/unified-hosting/stage.mjs site /path/to/new-review-output

The output includes assets/ with namespaced network and CEO files, a manifest of
their SHA256 hashes and exact route maps, and site-manifest.mjs. The root site's
existing /ceo paths remain available; CEO content is stored once. Source _headers
rules are explicitly reproduced for the network host and verified by staging.
Do not install these headers globally on the backend API. Reconcile actual deployed
headers and redirects with the reviewed source (current legacy workflow excludes
Pages control files); do not silently change canonical redirects. The asset binding
requires run_worker_first=true and explicit html_handling=none for internal paths.
The handler preserves native requests (including upgrades) after basic path checks,
locks website routes against API calls, and blocks public access to the asset namespace.
Backend receives its own full env, and website asset requests strip authentication.

## Backend required before deployment

Obtain the actual current kepler-spider backend repository and inspect production
entrypoints, named Durable Object class exports, migrations and bindings.
The existing Worker has CHAT_HUB, MESSAGE_ROOMS, WALLET_PUSH_HUB Durable Object
bindings and APNS-related secrets. Never simply deploy a differently named Worker
with fresh namespaces. Preserve existing DO identities, historic data, native
workers.dev URLs, WebSocket upgrades, API paths, and all secret identities.
Final name spyder-backend is not authorization to migrate/recreate storage. A
verified migration strategy and old-client URL compatibility are required; until
then the backend stays kepler-spider. No production config or fake backend is provided.

The new composition module is an adapter; real backend entrypoint, named DO exports,
scheduled/queue handlers if present and bindings still need to be integrated and
tested against the actual repo. The existing production website workflow still
targets spider-ac and spyder-ceo. Uploading a matching update ZIP may trigger that
legacy workflow only. Stop legacy deployment pipelines after the new production
version and domains are verified; do not delete Workers before rollback and
dependency checks.

Tests: 7 existing Python validators and 5 existing JS test suites passed. Four
new tests pass using real assets, synthetic native backend and mock asset binding.
123 distinct files, 157 network routes, 74 CEO routes in this snapshot. No deployed
version or real asset binding was tested. No live changes made.
