# Notes for Reviewer — Browser Agent

## What this add-on does

Browser Agent is a bring-your-own-API-key AI browser agent. The user opens
the panel on a web page, writes an instruction (Bengali-first UI), and
the add-on reads the pinned tab's page (visible text, element labels,
non-secret field values, link hrefs with query/fragment stripped),
sends it to the AI model provider **the user chose** with **the user's
own API key**, and performs the model's step-by-step actions
(click/type/scroll/navigate) in that tab. By default no developer
server is contacted; optional pairing connects to the fixed origin
`https://website-builder-agent-1vp3.onrender.com` via `x-nexus-pairing`,
and optional GitHub integration connects strictly to `github.com` /
allowlisted `api.github.com` paths from the background worker.

Voice is optional and tap-to-start only. The panel mic and the
floating mini overlay's mic button use the browser's Web Speech
`SpeechRecognition` with `bn-BD`; depending on the browser, that
audio may go to the browser vendor's speech service (e.g. Google's
in Chrome/Chromium; Firefox support is limited) and the extension
receives only the transcript. The **🔴 Live বলুন** button starts a
Gemini Live session: microphone audio streams over a WebSocket to
Google (`wss://generativelanguage.googleapis.com`,
`BidiGenerateContent`) using the user's saved bulk Gemini keys from
`storage.local`, and the input transcription fills the task box
through the same path as a typed instruction. During a run a
floating mini overlay bubble stays on the work page (live step
text, Stop / mic / expand, draggable); tapping its mic mid-run is
an interrupt (e.g. "থামো" safe-stops at the next step boundary),
and if page-context recognition is unavailable the tap falls back
to the panel's recognition/Live.

## Why `<all_urls>` host permission

The user can ask the agent to work on any site they visit, so the
content script must be able to read and act on arbitrary pages the
user explicitly starts a task on — the same reason other browser
agents request broad host access. Mitigations:

- The content script is injected at document_idle but reads nothing
  and acts on nothing until the user presses Start; the background
  only records which tab opened the panel / tab activation order
  (session/local storage, expires). No page data is read or sent
  before Start. The panel shows the pinned tab's origin and title
  before starting, and one tab is pinned per run.
- Per-site modes: Ask (default, confirmation card on recognised
  consequential actions), Allow (payment/delete still confirm),
  Block (agent never runs or navigates there).
- Password/OTP/payment-card fields are detected heuristically
  (type/autocomplete/name/id/placeholder/label/form context, scanned
  across the whole document); the agent pauses for the user to do
  that step by hand and never types into secret fields. Secret
  values, URL query/fragment, and long digit runs are redacted
  before anything is sent to the provider.
- No iframe content is read or entered (`all_frames: false`).
- Open-tab titles/URLs (query/fragment stripped, max 10) are sent to
  the model for tab switching. Screenshot fallback and fast-research
  search (DuckDuckGo/HN/Wikipedia/GitHub, redacted query) are opt-in
  settings, OFF by default; screenshots go only to the user's chosen
  provider, never to the optional pairing server.
- The API key is stored in `storage.local`, bound to the provider
  origin it was entered for (changing provider clears it), sent only
  to that provider over HTTPS (base URL must be https; the sole http
  exception is a user-configured localhost dev endpoint), and never
  logged. Bulk API keys per provider are stored the same way, shown
  masked (count + last 4), tested via GET /models sequentially;
  changing the provider origin drops old API keys (only newly pasted
  ones bind to the new origin).
- Limited route cache (v1, on-device `storage.local` only): a
  successful route may be replayed with per-step revalidation, but
  only clean navigate steps (no query/fragment/credentials/
  sensitive path), scroll/back/wait and non-consequential clicks
  are stored — never typed text, secret/consequential steps, or
  sensitive goals. Any mismatch falls back to the model.
- If host access is missing/revoked, the panel explains in Bengali
  and requests it from the Start click; without it the agent does
  not run.
- No remote code, no eval, no CDN, no telemetry/tracking/analytics/ads SDKs.
  All JS is in the package, unminified plain JavaScript — including the
  lightweight local CodeMirror-style editor (`src/editor.js`), file tree,
  LCS diff approval card, and checkpoint/undo stack.
- Optional Nexus pairing (`src/nexus-client.js`): redeems a 6-digit pairing
  code at `POST /api/auth/pair` for a server-issued `pairingId`, stored in
  `storage.local` (`baServerPairingId`), masked in UI, and sent ONLY in the
  `x-nexus-pairing` header (not `Authorization: Bearer`) to the fixed origin
  `https://website-builder-agent-1vp3.onrender.com`. Legacy raw `baServerToken`
  values are cleared and never reused.
- Optional direct GitHub integration (`src/github-client.js` + `src/background.js`):
  runs OAuth Device Flow (user-supplied public `client_id`, never a
  `client_secret`) or user-pasted fine-grained token inside the background
  worker (sender-checked, panel-only). Only strictly allowlisted
  `api.github.com` paths are accepted; tokens stay in `storage.local`
  (`baGithubToken`), masked in UI, never logged. Actions job-log redirects
  only allow `*.actions.githubusercontent.com` / `*.blob.core.windows.net`
  and strip the `Authorization` header. Commits require explicit user
  approval in the diff card and save a local undo checkpoint first.
- Microphone: there is no microphone permission in the manifest.
  The mic is requested only from an explicit user tap (panel mic,
  **🔴 Live বলুন**, or the mini overlay mic) via
  `getUserMedia`/`SpeechRecognition`, so the browser's own
  microphone permission prompt gates it; denying it leaves typed
  instructions fully working. Live and Web Speech stop each other
  so they never listen at once, and stopping Live closes the mic
  stream and the socket. The only WebSocket host is
  `generativelanguage.googleapis.com` (Google Gemini Live,
  `BidiGenerateContent`); the user's Gemini key travels in that
  wss URL query to Google only and is never logged or shown, and
  server error text is classified, not echoed. No page content is
  sent over the Live socket — only mic audio, the model name and
  the key; the transcript then behaves like a typed instruction.
  Live model presets in settings are editable preset names with a
  custom-name field; availability/GA status of any preset name is
  Google's to change and is not guaranteed — a failing preset
  rotates to the next key/model and finally falls back to Web
  Speech `bn-BD` with a Bengali notice.

## Data collection declaration

Declared in the manifest (`build.mjs`): `websiteContent`,
`browsingActivity`, `websiteActivity`, `searchTerms`,
`authenticationInfo` (required), plus `personalCommunications`
and `personallyIdentifyingInfo` (**optional**, voice only) —
transmitted only to the user's chosen provider, only while a
user-started task runs, as described in the privacy policy:
https://github.com/faridahmed6682-bussiness/browser-agent-extension/blob/main/docs/privacy-policy.md

Voice is opt-in (tap + browser mic permission) and the extension
works fully by typing, so the voice categories are optional
rather than required. A runtime gate enforces them: before the
panel mic or Gemini Live starts, the panel checks
`permissions.getAll()` and calls
`permissions.request({ data_collection: ["personalCommunications", "personallyIdentifyingInfo"] })`
if needed, re-reading the grant afterwards; the mini-overlay mic
checks consent via the background before starting recognition.
Missing/unverifiable consent fails closed — voice does not start
and typing still works. Users can revoke the optional consent in
`about:addons` → Permissions and data.

## How to test

1. Load the add-on (temporary add-on on desktop Firefox, or the
   signed XPI on Firefox Android).
2. Open any web page, open Browser Agent from the toolbar/Add-ons.
3. In Settings, pick a preset (Gemini/Groq/OpenRouter) or a custom
   OpenAI-compatible endpoint and enter **your own** API key (free
   tiers exist at each preset provider). The developer cannot supply
   an API key.
4. Give a simple instruction, e.g. "find the price on this page".
   Watch the numbered badges/cursor, the step log, and try Stop.
   During the run, expand the floating mini bubble (bottom-right
   of the page): it shows the live step with Stop / mic / expand.
5. Voice (Web Speech, `bn-BD`): tap the panel mic (🎤 বলুন) — the
   browser asks for microphone permission; allow it and speak a
   Bengali instruction, or deny it and confirm the Bengali notice
   and that typing still works. Repeat from the mini overlay mic
   during a run and say "থামো" (stop). Note: recognition is the
   browser's `SpeechRecognition`; on Firefox it may be unavailable,
   in which case the tap falls back to the panel/Live with a notice.
6. Gemini Live: in Settings, paste one or more of **your own**
   Gemini API keys into the Gemini lane (bulk, one per line), Save,
   then "test all keys". Tap **🔴 Live বলুন**, allow the microphone,
   and speak Bengali: status shows Live listening, the transcript
   fills the task box (and starts the task if "বললেই শুরু" is on),
   and the model answers in audio. Tap Live again (or say "থামো")
   to stop; mic stream and WebSocket close. With no saved Gemini
   key, Live must say so in Bengali and fall back to Web Speech
   `bn-BD`. The Live model selector holds editable preset names
   plus a custom-name field — if a preset name is unavailable on
   your key, rotation moves to the next key/model; that is
   expected behaviour, not a hang (10s connect/setup timeout).
7. Open a login page and start a task: the agent must pause on the
   password step instead of typing.

## Source code and build

Plain JavaScript, no bundler/minification, no dependencies. The
submitted package is `dist/firefox/` produced by:

```sh
node build.mjs --version 1.0.<run>   # Node 20+, no npm install needed
```

`src/` files are copied verbatim into `dist/firefox/`; only
`manifest.json` is generated by `build.mjs`. Source ZIP = the tagged
repository tree. Tests: `node --test tests/*.test.mjs`.
