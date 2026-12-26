# GitHub repo setup checklist — Browser Agent (browser-agent-extension)

Non-code checklist only. Listing copy (description, topics, AMO text) has ONE source: `docs/listing-text.md` — copy from there, do not maintain a second version here.

## 0. Existence check (2026-12-25, read-only)

Command run:

```bash
GIT_TERMINAL_PROMPT=0 git ls-remote https://github.com/faridahmed6682-bussiness/browser-agent-extension.git
```

Result: exit 128 — `fatal: could not read Username for 'https://github.com': terminal prompts disabled`.

Interpretation: the repo is **not reachable as a public repo yet**. GitHub gives this same auth prompt for both "repo does not exist" and "repo exists but is private", so this check alone cannot distinguish those two. If it was already created as private, make it public (Settings → General → Danger Zone → Change visibility) and re-run the command; a public repo answers `ls-remote` with no login (empty repo: exit 0, no refs; repo with `main`: a `refs/heads/main` line).

## 1. Create the repo

- [ ] Owner: `faridahmed6682-bussiness` (exact spelling — "bussiness", not "business")
- [ ] Repository name: `browser-agent-extension`
- [ ] Visibility: **Public**
- [ ] If the extension code is being prepared locally first (expected): create it **empty** — do NOT tick "Add a README file", ".gitignore", or "Choose a license" at creation time. An auto-initialised commit creates unrelated history that then has to be merged/force-pushed over. Push the prepared tree as the first commit instead.
- [ ] If instead starting from scratch on GitHub: tick README only, and add `.gitignore` matching the actual stack.
- [x] License: MIT, `LICENSE` in repo, copyright faridahmed6682-bussiness. Do not let GitHub's creation-time license picker override it.

## 2. About box (repo home page → ⚙ next to "About")

Description: copy the English one-liner from `docs/listing-text.md` §1 verbatim (single source).

- [ ] Website field: leave blank until there is a real landing/install page. Do not point it at a release asset URL.
- [ ] Topics (copy-paste one by one; same list as `docs/listing-text.md` §2 — set these at repo creation):

```text
browser-automation
browser-extension
ai-agent
firefox-extension
chrome-extension
webextension
manifest-v3
browser-agent
web-automation
```

## 3. Settings → General

- [ ] **Features → Issues: ON.** Needed for bug reports from public users and for tracking AMO/store review feedback.
- [ ] **Features → Wiki: OFF.** Docs belong in the repo (`README.md` + `docs/`) so they are versioned with the code and reviewed before push; a wiki drifts and is editable outside the audit-before-push flow.
- [ ] **Features → Projects: OFF** (for now). Turn on later only if a board is actually going to be maintained; an empty/stale board on a public repo reads as abandoned.
- [ ] **Features → Discussions: OFF** initially; enable only when there are enough users that Issues get noisy with questions. (Optional either way — owner's call.)
- [ ] **Features → Sponsorships: OFF** (no payout route set up for this).
- [ ] **Pull Requests:** allow squash merging (default is fine); tick **"Automatically delete head branches"**.
- [ ] **Default branch:** `main` (see §4).
- [ ] Social preview image: upload `assets/social-preview.png` (1280×640, in repo) in Settings → Social preview.

## 4. Branch: `main`

- [ ] Default (and only long-lived) branch name: `main`.
- [ ] First push creates `main`; confirm Settings → General → Default branch shows `main`.
- [ ] Branch protection / ruleset: **do not** add a ruleset that requires pull requests or blocks direct pushes by the owner at this stage — the established flow is audit-then-push directly, and a PR requirement would break that and the release workflow's tagging. If protection is wanted later, use a ruleset that blocks force-pushes and branch deletion only, with the owner as bypass actor.
- [ ] Release tags: `v1.0.<run_number>` (see §7). Tags are created by the release workflow, not by hand.

## 5. Settings → Actions → General

- [ ] **Actions permissions:** the workflow (`.github/workflows/ci.yml`) uses only `actions/*` (checkout, setup-node, upload/download-artifact) at major tag v4 — "Allow actions created by GitHub" is enough. Pinning actions to verified full SHAs is a later hardening step (noted in the workflow; never invent SHAs).
- [ ] **Workflow permissions:** leave the repo default at **"Read repository contents permission"** (read-only). Do NOT set the repo-wide default to read/write just for releases.
  - The release workflow instead declares the write grant itself, scoped to the one job that creates the tag/release:

    ```yaml
    permissions:
      contents: write   # create tag + GitHub Release + upload assets
    ```

    Everything else in the workflow (build/test jobs) stays read-only by default. This way a compromised build step in any other workflow cannot push code or publish releases.
  - Note: `contents: write` on the built-in `GITHUB_TOKEN` is sufficient for tag + release + asset upload. No personal access token is needed, and none should be added as a secret for this.
- [ ] **Fork pull request workflows:** "Require approval for all outside collaborators" (public repo — prevents drive-by PRs burning Actions minutes or probing secrets; there should be no secrets in this repo anyway, see §8).
- [ ] Artifact/log retention: default (90 days) is fine.

## 6. Release asset naming

One GitHub Release per version, assets named with browser + version, no spaces, lowercase:

```text
browser-agent-extension-chrome-v1.0.<run_number>.zip
browser-agent-extension-firefox-unsigned-v1.0.<run_number>.zip
browser-agent-extension-android-lemur-v1.0.<run_number>.zip
browser-agent-extension-android-lemur-v1.0.<run_number>.crx
SHA256SUMS.txt
```

- [ ] Chrome asset: `.zip` whose **root** contains `manifest.json` (not a zip of a folder containing the files) — required both for "Load unpacked" after extracting and for Chrome Web Store upload later.
- [ ] Firefox asset: same zip-root rule, named `-firefox-unsigned-` so nobody mistakes it for an installable XPI. This zip is the **AMO submission package** for signing (§9). It is *not* directly installable permanently in release Firefox (unsigned add-ons are refused; temporary load via `about:debugging` works for testing only). The release notes say exactly that.
- [ ] After AMO signing (§9), the signed file is attached to the **same** release as an additional asset, never replacing the unsigned zip:

  ```text
  browser-agent-extension-firefox-signed-v1.0.<run_number>.xpi
  ```

- [ ] Release title: `Browser Agent v1.0.<run_number>` (as the workflow creates it; tag is `v1.0.<run_number>`). Release notes: install steps per browser, the Firefox unsigned-zip caveat, the Android Lemur zip + packed .crx (ephemeral signing key: extension ID changes every release, no update continuity), and `SHA256SUMS.txt` checksums.
- [ ] Do not mark routine releases as "pre-release" — the newest one should show as "Latest". Reserve pre-release for genuinely experimental builds.

## 7. Version scheme: `v1.0.<run_number>`

- [ ] Tag format: `v1.0.<github.run_number>` — e.g. the 42nd run of the release workflow publishes tag `v1.0.42`.
- [ ] Extension manifest version (both browsers) = the tag without the `v`: `1.0.42`. Chrome requires 1–4 dot-separated integers, so `1.0.<run_number>` is valid; keep the manifest version generated/stamped by the workflow from the same value, never hand-edited per release, so tag, release title, asset names and in-browser version can never disagree.
- [ ] `run_number` increases per workflow run and does not repeat for re-runs of the same run (`run_attempt` changes instead) — so a re-run after a partial failure reuses the same version number; the workflow should fail loudly if the tag/release already exists rather than silently overwriting published assets.
- [ ] Known edge: if the workflow file is ever deleted and recreated, `run_number` restarts at 1 and would collide with old tags. The tag-exists check above is the guard; if it ever trips, bump the minor (`v1.1.<run_number>`) instead of deleting old tags/releases.
- [ ] Major/minor (`1.0`) only change by deliberate decision (breaking change / store-listing milestone), not automatically.

## 8. Secrets & security settings

- [ ] No API keys, tokens or passwords in this repo, ever — extension code is shipped to every user and is fully readable. Each user's own model/provider key stays in the extension's local storage (`storage.local`) on their device, entered by the user in settings; the optional pairing server never receives user keys, and no key is embedded in the extension or committed here.
- [ ] The release workflow needs **no repo secrets** (`GITHUB_TOKEN` + `contents: write`, §5). If AMO signing is automated later, AMO API credentials go in Settings → Secrets and variables → Actions at that point — not before, and never in chat/files.
- [ ] Settings → Code security: enable **Dependabot alerts** and **secret scanning + push protection** (free on public repos). Push protection is the backstop that blocks an API key being committed by accident.
- [ ] Settings → Code security → **Private vulnerability reporting: enable** — `SECURITY.md` tells reporters to use Security → Report a vulnerability, which only works when this is on. Verify the "Report a vulnerability" button is visible on the Security tab (private reporting checklist).
- [ ] `.gitignore` must cover build output (`dist/`, `*.zip`, `*.xpi`), `node_modules/` if applicable, and any local env files (`.env*`) before the first push.

## 9. AMO (Firefox) signing — manual step after each release

Signing is a **manual, after-release** step; the GitHub release does not wait for it, and the Chrome zip is usable immediately.

1. [ ] Wait for the GitHub Release `v1.0.<run_number>` to publish; download `browser-agent-extension-firefox-unsigned-v1.0.<run_number>.zip` from it (sign the exact published artifact, not a local rebuild).
2. [ ] Go to addons.mozilla.org → Developer Hub → Submit a New Add-on (first time) or the add-on's page → Upload New Version (later releases). Sign in with the owner's Mozilla account — this login is the owner's, done in the browser, credentials never in chat.
3. [ ] Choose distribution:
   - **Listed** (public on AMO): discoverable, Mozilla review queue applies, updates delivered by AMO.
   - **Unlisted / self-distribution**: signed `.xpi` returned for hosting on GitHub Releases, no public AMO listing, faster. This matches the asset plan in §6 — pick this unless a public AMO listing is explicitly wanted.
4. [ ] Upload the zip; fix any validator errors (manifest issues, missing icons, etc.) in code and cut a new release rather than hand-editing the zip.
5. [ ] If the submitted code is bundled/minified/transpiled, AMO requires the **source code** for review: submit a source zip (repo source at that tag + build instructions) when prompted. Keep build steps documented in the repo so this is a zip of the tagged tree, not archaeology.
6. [ ] After signing completes, download the signed `.xpi`, rename to `browser-agent-extension-firefox-signed-v1.0.<run_number>.xpi`, and attach it to the same GitHub Release (§6). Update the release notes: Firefox users install the signed `.xpi`.
7. [ ] Repeat per release — every Firefox version needs its own signing; a signed `.xpi` from an older version does not cover a newer zip.
8. [ ] Chrome Web Store submission, if wanted later, is a separate manual process (developer account, review) using the Chrome zip; not part of this checklist's release flow.

## 10. First-release smoke check

- [ ] `git ls-remote https://github.com/faridahmed6682-bussiness/browser-agent-extension.git` answers without login and shows `refs/heads/main`.
- [ ] Repo home shows description + topics; Issues tab present; Wiki/Projects tabs absent.
- [ ] First workflow run publishes release `v1.0.<run_number>` with both zips attached; manifest version inside each zip matches the tag.
- [ ] Chrome zip loads unpacked; Firefox zip loads temporarily via `about:debugging`; signed `.xpi` (after §9) installs permanently in release Firefox.
- [ ] Green release ≠ proven on the owner's phone/desktop browsers — install test by the owner still owed after first release. Firefox Android panel is not phone-proven; Edge is unproven.
- [ ] Privacy policy URL set wherever asked (AMO listing, repo About if wanted): https://github.com/faridahmed6682-bussiness/browser-agent-extension/blob/main/docs/privacy-policy.md

## 11. Build + audit verification checklist (every release)

Verify each item against the actual build before signing/publishing —
these are the v1 systems (see README "v1 vs later" table):

- [ ] (1) Text-DOM numbered elements: snapshot shows `[ref]` numbered
      elements; numbered badges on the page match the model's numbers.
- [ ] (2) Indexed elements + small typed action vocab + history:
      only click/type/scroll/navigate/back/wait/done/ask; history sent.
- [ ] (3) Observe → confirm: snapshot before every action;
      confirmation card on recognised consequential actions.
      Limited route cache/replay is v1: only clean navigate (no
      query/fragment/credentials/sensitive path), scroll/back/wait
      and non-consequential clicks; never type/secret/consequential
      steps or sensitive goals; replay revalidates, model self-heals.
- [ ] (4) Ask / per-site Allow-Ask-Block, ref expiry, pre-action
      visible+enabled check; payment/delete confirm even in Allow.
- [ ] (5) Role/name/ref snapshot, stale-ref error (mismatch = stale,
      no remap), post-action change verification.
- [ ] (6) Numbered badge overlay + visible smooth cursor; badges and
      cursor never block clicks and never enter the snapshot.
- [ ] (7) Redaction: phone/OTP/card digit runs, short codes in secret
      contexts, URL query/fragment stripped from page URL and hrefs.
- [ ] (8) Loop detection (3 identical), step cap 5–40, DOM truncation
      (100 refs, capped excerpt), 5-minute wall clock, Stop works
      during model calls and cards.
- [ ] (9) Multi-lane failover incl. 400/404/422 lane errors and
      bad-JSON cooldown; API key bound to its provider origin, HTTPS-only
      base URLs.
- [ ] Pinned tab: panel shows origin+title before start; guessed tab
      asks first; per-site mode follows the pinned tab's origin.
- [ ] Secret steps pause, resume proceeds, secret typing stays
      forbidden; safety scan covers fields beyond the 100-ref cap and
      outside dialogs.
- [ ] Manifest: no unused permissions (no `alarms`); data-collection
      declaration matches the privacy policy; reviewer notes
      (`docs/reviewer-notes.md`) current for `<all_urls>`.
- [ ] Voice declaration: Gemini Live mic audio (Google,
      `wss://generativelanguage.googleapis.com`) + Web Speech `bn-BD`
      (browser speech service) disclosed in privacy/listing/reviewer
      notes; `personalCommunications` + `personallyIdentifyingInfo`
      added to the manifest as `optional` with runtime
      `permissions.request`/`getAll` gate (or `required` if no gate)
      before any AMO submission — currently absent, submission
      blocked on this. Keys `storage.local` only; Live preset names
      editable, no GA/availability claim.
- [ ] CI: read-only default, release job alone has `contents: write`,
      existing release is never overwritten, secret gate covers
      `dist/` and Groq-shaped keys, asset names carry `-unsigned-`.
- [ ] Bulk keys: per-provider paste box (line/comma/space), dedupe,
      masked count+last-4 only, storage.local only, test-all sequential
      with timeout, clear per provider, 429/401 rotation across keys
      then providers, cooldown by API-key hash. User's own API keys only; no
      quota-evasion claims anywhere.
- [ ] Android Lemur variant: no sidePanel permission, NO action
      popup (a popup closes on the secret step) — action.onClicked
      opens the panel as a full tab; packed .crx + .zip assets,
      .crx signed with an ephemeral CI key (ID changes per
      release, no update continuity, key never committed/logged);
      Quetta same .crx/.zip fallback; Kiwi not recommended
      (archived Jan 2025, old Chromium). Phone proof owed.
- [ ] Not claimed anywhere: Cypress/Lightpanda, stealth evasion,
      paid cloud, Edge support, Firefox Android phone proof.
