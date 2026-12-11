# Whitepaper repository migration — 7.3.0

Deploy the cumulative ZIP using the existing root ZIP workflow. No DNS, Cloudflare configuration, or repository permissions are changed. Canonical host remains `spyder.ac`.

## Before retiring the former repository

1. Confirm the unpack and Cloudflare deploy actions succeed. Open the deployed `/whitepaper.html`, `/whitepaper-read.html`, `/whitepaper-summary.html`, `/whitepaper-tokenomics.html`, `/whitepaper-governance.html`, `/whitepaper-roadmap.html`, `/developers.html`, `/security.html` and `/support.html`; test the PDFs, XLSX, release notes and citation downloads. Check EN/RU/UZ and mobile Safari.
2. Open https://doi.org/10.5281/zenodo.24435471 and https://doi.org/10.5281/zenodo.24435470. Verify the correct author, version and downloadable files on Zenodo; verify the version PDF against the local original when applicable. External access was not independently verified in this update. Local reading does not depend on Zenodo.
3. Preserve Git history, branches and tags from the former repo on a trusted computer, for example:

   ```sh
   git clone --mirror https://github.com/im-ceo-bitch/spyder-network-whitepaper.git whitepaper-backup.git
   git -C whitepaper-backup.git bundle create ../whitepaper-history.bundle --all
   git -C whitepaper-backup.git bundle verify ../whitepaper-history.bundle
   ```

   Keep the mirror and bundle outside the public website. Git alone does not preserve release attachments, issues, discussions, pull requests or other hosted metadata: export/download those separately if needed. The supplied source ZIP is only a snapshot and is not a history backup.
4. Recommended: archive the old repo (Settings → General → Danger Zone → Archive this repository), keeping historical links and citation provenance available. Delete only after verifying backups, hosted metadata and all external dependencies. Existing third-party citations may still link to the old repo. Do not delete the Zenodo record.

## Implementation

Current website links use local release notes, research library and security policy. No active link depends on the old repository. The original source archive is unchanged, including historical metadata and its original publication workflow, which is not an active workflow at the website root. The published `CITATION-WEB.cff` omits the obsolete repository field; original `CITATION.cff` remains separately available. The existing support contact configuration is unmodified; no contact or reporting endpoint was invented.
