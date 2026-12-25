# Store Listing Draft — AMO + Chrome Web Store

Draft only: **not submitted**. Listing copy single source is
`docs/listing-text.md` (summaries there are ≤250 chars); this file
holds store-specific fields. Real screenshots are later
(`docs/screenshots/README.md`); signed XPI is later.

## AMO (Firefox, listed or unlisted)

- Name: Browser Agent
- Summary: from `docs/listing-text.md` §3 (English + Bengali).
- Description: `docs/listing-text.md` §4.
- Categories: Privacy & Security / Other (confirm at submission).
- Privacy policy: https://github.com/faridahmed6682-bussiness/browser-agent-extension/blob/main/docs/privacy-policy.md
- Data collection: websiteContent, browsingActivity, websiteActivity,
  searchTerms, authenticationInfo (matches current manifest +
  privacy policy). **Before submitting:** voice (Gemini Live mic
  audio to Google; Web Speech `bn-BD` audio may go to the browser
  vendor's speech service) also needs `personalCommunications` +
  `personallyIdentifyingInfo` — recommended `optional` with a
  runtime `permissions.request({ data_collection: [...] })` /
  `permissions.getAll()` gate before mic/Live, else `required`.
  Not in the manifest yet; do not submit until fixed (see
  `docs/privacy-policy.md` §3 and `docs/reviewer-notes.md`).
- Voice in listing copy: tap-to-start only, browser microphone
  permission required; Live uses the user's saved bulk Gemini keys
  (`storage.local`) over `wss://generativelanguage.googleapis.com`;
  Live model presets are editable names, availability not
  guaranteed, custom name supported.
- Reviewer notes: `docs/reviewer-notes.md` verbatim.
- Package: exact published `browser-agent-extension-firefox-unsigned-*.zip`.

## Chrome Web Store

- Name: Browser Agent — ব্রাউজার এজেন্ট
- Summary (≤132 chars): from `docs/listing-text.md` §3খ verbatim
  (single source — do not maintain a second copy here).
- Description: adapt `docs/listing-text.md` §4 English; mention side
  panel, Chrome 121+, no developer server, no telemetry.
- Category: Productivity. Language: Bengali + English.
- Single purpose: user-instructed page actions with the user's own
  model provider/API key.
- Permission justifications: `tabs` (pin/show the working tab),
  `scripting` (inject content script if absent), `storage` (settings
  + API keys on device), `sidePanel` (panel UI), host `<all_urls>`
  (agent works on the site the user chooses; Ask/Allow/Block modes,
  secret pause, confirmation cards — see reviewer notes).
- Privacy: no data sold, no telemetry; page data only to the user's
  chosen provider while a task runs. Voice disclosure (Chrome Web
  Store data-use form): microphone audio only on user tap +
  permission — Gemini Live sends it to Google, Web Speech `bn-BD`
  may send it to the browser vendor's speech service; transcript
  then acts as the typed instruction. Keys in `storage.local` only.
  No microphone permission in the manifest (browser prompt gates
  `getUserMedia`/`SpeechRecognition`); sole WebSocket host
  `generativelanguage.googleapis.com`.
- Package: `browser-agent-extension-chrome-*.zip`.

## Later (not v1)

Real screenshots/GIF, store submission itself, signed XPI attached
to the release, Edge verification, phone proof on Galaxy A07.

> **Optional server login:** entering a pairing code in Settings connects only to `https://website-builder-agent-1vp3.onrender.com` (free lane + coding/website modes); instructions/page snapshots then go to that server. Without pairing, data goes only to your chosen provider as before. Your own API keys are never sent to that server. Default confirmation policy is now **standard**.
