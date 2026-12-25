# Changelog

All notable changes to Browser Agent are documented here.
Format follows Keep a Changelog. Versioning: releases are
`v1.0.<ci-run-number>` (semver-shaped; the patch part is the CI run
number and increases every release, so manifest version, tag and
asset names always agree).

## [Unreleased]

> Version reconciliation: `package.json` carries the base version
> `1.0.0`; published releases are `v1.0.<ci-run-number>` and the
> manifest/asset versions always match the tag. The `[1.0.0]` entry
> below is that base, not a separate published release — everything
> under Unreleased ships in the next `v1.0.<run>` release.

### Added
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
