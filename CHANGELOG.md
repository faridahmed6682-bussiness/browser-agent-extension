# Changelog

All notable changes to Browser Agent are documented here.
Format follows Keep a Changelog. Versioning: releases are
`v1.0.<ci-run-number>` (semver-shaped; the patch part is the CI run
number and increases every release, so manifest version, tag and
asset names always agree).

## [Unreleased]

### Added — handover auto-resume
- Manual steps (CAPTCHA, login, OTP, payment, upload, manual form)
  now auto-resume: a baseline is taken before handover, then the
  page is watched via MutationObserver + URL/input events + 1s
  snapshot polling. Confidence >= 0.85 (payment >= 0.95, only with
  a fresh success message AND a transaction/order reference)
  continues by itself after a 0.9s stability re-check and a fresh
  re-snapshot/goal guard; mid confidence surfaces the Bengali
  "আমি শেষ করেছি" Done button (verified on press, uncertain
  payment warns and needs a second press); low confidence stays
  paused with a Bengali reason. Timeout never auto-continues.
  Login->OTP style chains re-baseline inside one handover;
  auto-resumes are capped per origin+kind (loop break). Model
  asks that are manual steps and file-input clicks become
  handovers instead of ending/opening a picker. CAPTCHA token,
  OTP, transaction id and file name/path are never read — only
  filled/present/selected booleans and counts. The agent still
  never types into secret fields and never submits a payment.

### Security / audit round 36 (2026-12-26)
- Restored safety logic deleted by the 22f16a3 refactor (21 failing
  tests back to green) while keeping the dark-mode/chat UI commits.
- Privacy truth: optional developer pairing server disclosed
  everywhere (no more "no developer server"); open-tab titles/URLs,
  optional screenshot fallback (never to the developer server) and
  optional fast-research search (DuckDuckGo/HN/Wikipedia/GitHub,
  redacted query) disclosed; fast research is now opt-in (default
  OFF). Personal screenshots with EXIF removed from the repo.
- Gates: per-site Block covers click/type/switch_tab; relaxed
  confirm policies still confirm hard-red destinations; type/select
  autosave in consequential contexts confirms; empty form action
  gates the current URL; confirm revalidation hashes hidden/sibling
  form fields; mini overlay cannot blind-approve red-tier actions;
  random card IDs; content execute mutex + idempotency keys.
- Hybrid ZIP: CRC32 verification, local/central name match, ext_
  secret scan, diff preview and atomic single-commit push
  (blobs/tree/commit/ref). GitHub proxy: timeout, body cap, stricter
  path validation, PAT scope/expiry warning. Gemini grounding
  requires key-origin binding. Workflow export rejects token paths.
- CI: actions pinned to SHAs, job timeouts, web-ext lint isolated
  in its own read-only job; optional stable Lemur .crx signing key
  via CRX_SIGNING_KEY secret. Preview server binds loopback and
  keeps shim storage in memory only. Long-run worker: https-only,
  DNS private-address check, redirect landing check.

### Added
- Pairing-code redemption to the website-builder server (fixed origin):
  6-digit code redeemed via `/api/auth/pair` for a `pairingId`, sent in
  `x-nexus-pairing` header (never `Bearer`), masked in UI; server free lane
  first with bulk-key fallback; coding/website tabs streaming
  `/api/gemini/chat` SSE with live step ticks, question cards, diff card,
  session + stop/cancel, Bengali Muse-style UI with dark/light toggle,
  big mic, always-visible sticky Stop and a first-run guide.
- Direct GitHub integration (`src/github-client.js` + panel-only
  allowlisted handlers in `src/background.js`): OAuth Device Flow login
  (public `client_id`, no `client_secret`) or fine-grained token, repo &
  branch picker, new branch creation, file reader, PR creator, and bounded
  Actions CI failure-log reader/fix loop (secrets redacted, redirect strips
  `Authorization`, commits always gated by diff approval).
- Lightweight local CodeMirror-style editor (`src/editor.js`, zero deps,
  zero `eval`, zero CDN, lazy-loaded on Coding/Website tabs): line numbers,
  safe `textContent`-based syntax highlighting, Tab/undo/redo, collapsible
  file tree with search, LCS unified diff approval card, and local
  checkpoint/undo stack (capped at 15).
- Live browsing UI (browser mode): preview card (capture image +
  redacted URL/title/favicon of the work tab, shown locally only),
  Working pulse, step timeline ticks, "ব্রাউজার খুলুন" takeover
  button (pauses, then activates the work tab), pause/resume
  button in the panel and the mini overlay, and a persisted
  Bengali task-history list (capped, sensitive goals never stored).
### Fixed
- 360px panel layout: header actions, composer controls and GitHub device-code card now wrap into grids instead of overlapping. Device Flow shows Bengali authorize steps, remaining time, check/retry/cancel, background-owned polling (panel-tab timer throttling no longer hides Authorize), single-send runtime messages, slow-down +5s, alarms wake-up, token stored by background, and resume after panel discard.
- Pairing client now redeems `pairingId` and sends `x-nexus-pairing`
  (clearing legacy raw `baServerToken` values).
- Unbound bulk paste: keys pasted while `baseUrl` is empty/invalid are
  tracked with an explicit `__UNBOUND__` marker and are never silently
  bound when a URL is typed later.
- Local key rollback: failed clean writes (non-partial) in preset, clear,
  and delete actions now restore previous in-memory lane/cooldown/pending
  state instead of displaying unsaved mutations.
- False "থামো" detection: tightened `Logic.classifyInterrupt` for polite
  negations ("প্লিজ থামো না", "থামো বলিনি"), UI/text mentions
  ("থামো বাটন খুঁজো", "থামো লেখা আছে"), and questions ("কখন থামো").
- Default confirmation policy is now `standard`; red/unknown tiers
  are never session-approvable and yellow session approval is scoped
  to origin+action+reason+destination; untrusted-data delimiter
  injection escaped; `fetch_page` validates every redirect hop
  (SSRF) and mapped/link-local/multicast hosts are private; mini-mic
  waits for panel voice-data consent; docs no longer claim there is
  no server (pairing is optional and disclosed).
- Safety port completed: red reasons (payment/delete/auth/private/
  credential/sensitive/http/external-scheme/close-tab) can no
  longer be masked as yellow session-approvable by a cross-origin
  or new-tab destination; session approval keys on the destination
  origin for navigate/new_tab/fetch_page; prompt delimiter escaped
  in goal/notice/history/tab text too; SSRF host checks cover
  NAT64, single-label and trailing-dot hosts, documentation and
  reserved ranges, and redirects never downgrade https to http;
  mini-mic consent is verified live via the background and fails
  closed (panel mic/Live likewise on Firefox); voice-category
  docs now match the manifest (optional + runtime gate).


> Version reconciliation: `package.json` carries the base version
> `1.0.0`; published releases are `v1.0.<ci-run-number>` and the
> manifest/asset versions always match the tag. The `[1.0.0]` entry
> below is that base, not a separate published release — everything
> under Unreleased ships in the next `v1.0.<run>` release.

### Changed
- Safety behaviour: a control inside an ancestor link is judged by
  the link's real destination (confirmation card / stop for
  consequential, cross-origin or Blocked destinations), not by the
  control's own label alone. Shadow DOM / iframe content the scan
  detects but cannot fully read (open shadow content, iframe
  internals, truncated scans) is treated as an incomplete scan —
  the agent pauses/asks instead of guessing past a possibly
  hidden secret/consequential step. Closed shadow roots are
  undetectable from outside the page (a documented limit): their
  content is invisible to the scan, so no pause can be promised
  for a step hidden inside one — do such a step by hand.
- Run lease: only one run at a time — starting from another
  panel/tab while a run holds the lease is refused with a notice;
  the lease is released when the run finishes or Stop is pressed.
- Bulk keys: if pasted keys exceed the count/length limit, the
  truncated remainder is reported with a warning (how many were
  taken, how many dropped) instead of being silently dropped.
- Route cache is verified-only: only a route that completed with
  every step verified is cached; partial/failed routes are never
  saved, and a replay mismatch discards the cached route and falls
  back to the model.
- CI: `web-ext lint` now really runs on the Firefox build
  (`npx --yes web-ext@10.10.0 lint --source-dir dist/firefox`, free,
  no key; lint errors fail CI instead of the old silent skip when
  web-ext was absent from the runner). Every CI step captures its
  output to a log and the failure job summary shows the exact
  failing error lines plus each log's tail (test/build/secret/lint/
  zip/crx/sha256, and release.log in the release job). Build asserts
  every manifest version equals `1.0.<run_number>`; packaging and
  the release job verify all assets (chrome zip, firefox-unsigned
  zip, android-lemur zip + .crx, `SHA256SUMS.txt`) exist, are
  non-empty and match `sha256sum -c` before publishing. A re-run
  keeps the same run number/version, so it refuses to overwrite the
  existing release — a new push bumps the version.
- CI hardening: `web-ext` is pinned to exactly `10.10.0` (verified
  locally 2026-12-25, 0 errors/0 warnings) instead of `@latest`, so
  lint rules cannot change under an unrelated push. Runs are
  serialised per ref by a concurrency group (`main` pushes queue,
  never cancel mid-release; superseded PR runs cancel). The release
  tag is pinned to the built commit (`--target "$GITHUB_SHA"`) and
  an already-existing tag is refused even when no release exists,
  so a leftover tag can never be silently reused; a tag/release
  existence check that fails for any reason other than "not found"
  also fails the step. Failure summaries now name the outcome of
  every `uses:` step (checkout/setup-node/upload-artifact in
  test-build, download-artifact in release — their exact lines stay
  in that step's own log), and upload-artifact uses
  `if-no-files-found: error` instead of the default warning.

### Added
- Mid-run interrupt: voice/text during a run (panel task box +
  **পাঠান**/Enter, panel mic, Gemini Live transcript, mini-overlay
  mic/stop) routes to a Bengali intent classifier
  (`Logic.classifyInterrupt`) + pure state machine
  (`Logic.interruptTransition`) instead of starting a duplicate
  run — থামো/বন্ধ safe-stops at the next step boundary (queued
  during click/type or a confirmation/payment gate, never
  mid-action), থামুন/অপেক্ষা pauses, আবার শুরু/চালাও resumes,
  না/ভুল/বরং corrections replan the next step (goal+history
  appended, route cache for the task cleared), কতদূর answers
  progress, and a new task asks one card — আগেরটা থামিয়ে নতুনটা /
  আগেরটা শেষ করে নতুনটা (queued, auto-starts after the run,
  single lease re-acquired) / বাতিল. The mini overlay is now
  driven by the panel for the whole run (`mini-show` + live
  `mini-step` updates, collapsed bubble after) so its mic is
  always available; panel **থামুন** remains the emergency stop
  and also cancels the queue.
- Gemini Live voice lane (panel **🔴 Live বলুন**): WebSocket
  `BidiGenerateContent` client using only the saved bulk Gemini
  lane keys re-read from `storage.local` (key in the wss query to
  Google only, never logged/shown; server error text is classified,
  not echoed). Mic streams 16 kHz PCM16, model audio plays at
  24 kHz, input transcription fills the task box through the same
  voice-command path (`#voiceAutoStart` honoured, থামো stops run +
  Live). Model presets in failover order `gemini-4-live` →
  `gemini-3.8-live` → `gemini-live-1` →
  `gemini-live-2.5-flash-native-audio`, plus an editable custom
  model id in settings (choice persisted in `storage.local`).
  Presets are editable names only — no GA/availability guarantee
  for any preset name; an unavailable name rotates onward.
  Rotation: quota/session error → next key ("quota শেষ, পরের key
  ধরছি"), keys exhausted → next model, auth → key dead for all
  models, model error → next model same key; everything exhausted
  → Web Speech `bn-BD` fallback with a Bengali notice. Models that
  reject transcription fields are retried once without them (task
  box then stays manual, said in the panel). Pure helpers
  (`liveFailoverPlan`, `nextLiveAttempt`, `classifyLiveError`, PCM,
  message shapes) unit-tested with mocks, no real socket. Not yet
  phone-proven (Lemur/Firefox Android mic + AudioContext untested).
- Restricted-page handling: on a browser store/system (restricted)
  tab the agent explains in Bengali without injecting or calling a
  model; a local open command such as "ফেসবুক চালাও" from such a
  tab (or with no web tab open) opens the destination in a NEW
  active tab, which becomes the pinned work tab — the restricted
  page is never scripted or replaced, and destination safety gates
  (cross-origin/private/Block) still apply.
- Work-tab auto-switch: starting a run (and navigating) brings the
  pinned work tab to the front so the work is visible.
- Voice mic (Bengali, `bn-BD`) in the panel and the overlay:
  interim speech fills the task box, auto-start is optional in the
  panel, an overlay voice command starts at once, and saying
  "থামো" (or "থামুন"/"বন্ধ করো") stops the run locally with no
  model call. Unsupported browsers / denied mic permission are
  explained in Bengali; transcripts never reach page scripts.
- Floating mini overlay on the work page: collapsible bubble
  (bottom-right) expanding to the live step text with Stop / mic /
  expand controls, draggable by the bubble or panel header
  (pointer events, touch included; a drag does not trigger the
  expand click). It never blocks page clicks outside its own
  controls and is excluded from the snapshot/safety scan.
- Phone proof owed: restricted-page new-tab flow, `bn-BD` voice,
  mini overlay bubble/Stop/drag, work-tab auto-switch and Gemini
  Live are not yet verified on a phone (Galaxy A07 Lemur/Firefox).
- Docs/AMO honesty: privacy policy, listing, install guide and
  reviewer notes now disclose voice data flows (Gemini Live mic
  audio to Google over `wss://generativelanguage.googleapis.com`;
  Web Speech `bn-BD` audio may go to the browser vendor's speech
  service; keys in `storage.local`; page content to the chosen
  provider). The Firefox manifest still declares only the five
  required categories — `personalCommunications` +
  `personallyIdentifyingInfo` for voice are not yet declared;
  recommended `optional` with a runtime
  `permissions.request({ data_collection: [...] })` /
  `permissions.getAll()` gate before mic/Live, else `required`.
  Manifest change needed before AMO submission.
- Android Lemur/Quetta variant (`dist/android`, no sidePanel, panel
  opens as a full tab — no action popup, so secret-step
  pause/resume survives tapping the page), CI assets
  `browser-agent-extension-android-lemur-*.zip` and packed
  `browser-agent-extension-android-lemur-*.crx` (CRX3, ephemeral CI
  signing key: extension ID changes every release, no update
  continuity) and `SHA256SUMS.txt` release checksums.
- Bulk API keys per provider: paste box (line/comma/space), dedupe,
  masked count + last-4, test-all (sequential `GET /models`), clear
  per provider, 429/401 rotation across keys then providers.
- Tier 0 local commands (open/search/scroll/back/stop, Bengali +
  English) with safety gates, no model call.
- Limited verified route-cache replay (no type/secret/consequential
  steps), unchanged-page diff snapshot, viewport-first refs,
  per-step timing receipt with p50/p95.

### Fixed
- Cards/mini/Live (round 10): choice/confirmation/pause cards and
  mini-expand bring the panel to the front (panel tab activated +
  window focused, or side panel/sidebar re-opened) instead of
  timing out unseen behind the work tab. The mini overlay is
  re-sent after navigation/new tab and on load-complete
  (content injected when there is no receiver, never into
  restricted pages), preserving collapse/expand/hidden state.
  Ancestor-link confirmation cards show ALL destinations (own +
  ancestor) with a Bengali warning. Live: transcription-retry
  counts toward the 12-attempt cap with backoff, goAway budget
  resets on `setupComplete`, 10s connect/setup timeout fails
  over, Live and Web Speech stop each other. "বললেই শুরু"
  defaults ON unless stored off; mini-mic falls back to panel
  recognition/Live; previous-task history joins correction/replan
  context; the run lease is persisted before the background
  answers; mini stop is labelled **বন্ধ** (hard stop, not থামুন
  pause).
- Stated secrets redact with `=>`, `:>`, `:->`, `::`, `:=` and bare
  `->` / `>` punctuation (English and Bengali), for cvv/cvc/totp/2fa,
  auth/security/backup/secret code, one-time dash forms, "ওটিপি:" and
  "গোপন নম্বর:". Spaced split codes ("48 - 39", "48 ; 39", "48 — 39")
  redact in a secret context only. "Enter your code" / "Confirm
  (your) code" / bare aria "Verification" fields are secret (coupon
  codes are not). CAPTCHA `checkHuman`/`check-human`/`botCheck`/
  `bot-check`/"Bot check"/`notABot`/`not-a-bot` pause, with matching
  content selectors. Title/alt/placeholder always append to own and
  labelled-control labels (title/alt fields captured). A type=button
  inert `formaction` no longer clears a payment form; role=button in
  an OTP form confirms as auth. `?action=` camelCase values
  (removeItem, confirmPayment, checkoutNow, buyItem, doPay) gate
  click/navigate. Fingerprints carry own form label/method,
  `formMethodAttr`, and labelled form method/`formMethodAttr`.
- Labelled controls capture the control's own text/value/aria
  untruncated (`labelFull`) plus its form/context, so an innocent
  label into an OTP/payment form is gated. Stated secrets with a
  dash ("password - X", "api key - X", "verification - X"), extra
  colon forms ("mpin:", "recovery:", "one-time:", "গোপন:") and
  "password is -> / > / :: X" are redacted. CAPTCHA phrases/ids
  (`not_robot`, `verifyHuman`, "Confirm you are human", "আমি রোবট
  না") pause; "Verify your/the code" and bare `verify`
  name/id/class/aria/placeholder fields are secret.
  `?action=pay`/`?action=delete` confirm on click and navigate;
  a type=button control in a payment form confirms in Allow mode;
  fingerprints carry form target and class tokens. Split codes
  with em/en dash and `; ~ * # + =` separators are redacted.
- Labelled controls gate on the labelled control itself: an
  innocent label for a Pay/Delete/Cancel-subscription/Log-in
  button confirms even in Allow mode, label→button `formaction`
  (submit, no-type and type=button) is destination-gated, and
  the fingerprint carries labelled id/name/label plus
  `formtarget`. Stated secrets with punctuation/Bengali forms
  ("password is: X", "password is - X", "পাসওয়ার্ড: X",
  "টোকেন: X", "pwd/passwd is X") are redacted; Verify
  code/number and `verifyCode` fields are secret. "Verify you
  are human" / "I am human" checkboxes and `notRobot` /
  `robot-check` name/id/class pause as CAPTCHA. Sensitive paths
  /buy-now, /send-money, /cancel-subscription, /cancel-order,
  /orders/confirm, /purchase and /confirm-purchase confirm on
  click and navigate. Split codes with pipe/comma/parentheses/
  NBSP and mathematical digits are redacted; the route cache
  refuses shorter token-like segments; select fingerprints hash
  all options, not just the 20 shown.
- Destination gates judge the actual destination: click uses the
  control's own `formaction` || form action (label[for] uses its
  labelled submit's), type+Enter uses the default submitter's
  `formaction` || form action via `requestSubmit(defaultSubmitter)`.
  Bare Token/api_token/Verification-number fields are secret;
  password/PIN stated in words and split codes (48_39, 48:39,
  [4][8][3][9], zero-width, fullwidth/Devanagari digits) are
  redacted. "I'm not a robot" checkboxes, challenges.cloudflare.com
  iframes and truncated iframe/CAPTCHA scans pause. Hyphenated
  sensitive paths (/order-confirm, /pay-now, /transfer-money,
  /delete-account) confirm on click and navigate. Route cache
  refuses private-IP and short-token URLs; lane ids are unique;
  storage failures surface; opening the panel as a tab never
  closes a possibly-running panel.
- Stop no longer bricks the next run (reset on start); test-all
  keys checks the key-origin binding, refuses concurrent runs, and
  Stop aborts it. Bulk-key origin change drops old keys — only
  newly pasted keys bind to the new origin. Key clear / preset
  clear / lane delete persist to storage immediately.
- Secret detection: PIN (Enter your PIN, bKash PIN, আপনার পিন,
  পিন নম্বর দিন), mpin, API key/apiKey, access token, recovery
  code, split digit1 boxes; values hidden. CAPTCHA `[data-sitekey]`
  widgets pause. `formaction` is captured and destination-gated;
  JS Log in/Verify and Show-password confirm even in Allow mode.
- Leakage: split codes (4.8.3.9, 48/39, 4 8 3 9), Arabic-Indic
  digits, emails and key-shaped strings/JWTs redacted; URL paths
  like reset-password/otp-verify/callback/<JWT> hidden. Route
  cache stores only clean navigate URLs (no query/credentials/
  sensitive path) and never sensitive goals or secret-step routes.
- Fingerprint includes checked/expanded/pressed/value state;
  visibility walks all ancestors (clip-path, scaleX(0) collapse);
  bounded snapshot scan, interruptible wait, badge listener
  cleanup, `java\tscript:` destinations blocked.
- CI: release job defines the Android zip/.crx assets; secret gate
  runs before tests with private-key/AKIA/JWT/Bearer patterns.
- Stop/deadline honoured inside execute (no click/type after stop),
  double-start guard, tab/card timeouts, bounded safety scan.
- Expanded secret/consequential detection and leakage redaction
  (Bengali digits, split/dotted codes, sensitive URL paths,
  mailto/javascript/data hrefs, file/username values).
- Click destination gate (cross-origin, Block, bad scheme,
  target=_blank, form action), honest goBack, strict action types.
- Fetch redirect error, legacy key binding, captured-tab expiry,
  CI secret gate never prints matched lines.

## [1.0.0] - 2026-12-25

### Added
- First release: Chrome side panel + Firefox sidebar/Android tab,
  Bengali UI, numbered badges, visible cursor, safety pause-resume,
  confirmation cards, per-site Allow/Ask/Block, multi-lane failover.

## Hybrid website builder
- Website mode: Bengali request -> builder prompt (AI Studio/Bolt/Lovable/v0), user submits in own account, official ZIP import with safety checks, push to selected GitHub repo/branch, then own coding agent for fixes.
