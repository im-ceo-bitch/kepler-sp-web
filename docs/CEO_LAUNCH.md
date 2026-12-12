# Spyder CEO 1.5 — launch

1. Upload `spyder-web-update-ceo-1.5.0.zip` at repository root; wait for the existing unpack workflow to succeed. The main site's existing deployment remains independent.
2. Retain the existing two GitHub Actions. The revised `spyder-cloudflare-pages.yml` must already deploy both `spider-ac` and `spyder-ceo`; replace that existing workflow with the previously supplied revision if necessary. Never install a third workflow.
3. Run the existing deploy workflow if automatic deployment has not occurred after unpack. Existing `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets must authorize both Workers and the CEO custom domain.
4. The configuration declares `ceo.spyder.ac` as a Cloudflare Custom Domain. The zone must already be active in that account. If a conflicting DNS record or domain assignment exists, inspect it and resolve only the `ceo` hostname conflict manually. Do not remove or move `spyder.ac` or `spider-ac`. Cloudflare provisions DNS and TLS for the custom domain. See https://developers.cloudflare.com/workers/configuration/routing/custom-domains/ .
5. Check https://ceo.spyder.ac/ and its /proposal/ page, test the mobile contact buttons and a sample brief, and verify the main website still works. The fallback is https://spyder.ac/ceo/.

Public portrait and business contacts provided by owner. No email or CRM configured. WhatsApp opens a prefilled draft after user action; visitor sends it themselves. Telegram copies the brief and opens the conversation; paste/send manually. Nothing is reported as submitted. Long briefs can be copied or downloaded instead. The deployment has not been run on GitHub or Cloudflare in this environment.
