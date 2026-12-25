# Contributing

Thanks for helping with Browser Agent.

## Setup

No dependencies and no `npm install`:

```sh
node --test 'tests/*.test.mjs'   # unit tests (Node 20+)
node build.mjs                   # dist/chrome + dist/firefox + dist/android
```

`web-ext lint` is optional and only run in CI if already available;
CI deliberately has no network dependencies (no `npx` downloads).
If you have web-ext locally: `web-ext lint --source-dir dist/firefox`.

## Rules

- Never commit API keys, tokens or `.env` files. Keys belong in the
  extension's `storage.local` on your own device.
- Safety gates are not optional: secret fields, consequential
  confirmation, Block origins and redaction need regression tests
  for any change.
- Pure logic goes in `src/logic.js` with unit tests; DOM code stays
  in `src/content.js`; the agent loop stays in `src/panel.js`.
- Bengali-first UI text. Keep docs truthful: no phone-proof,
  store-approval or quota claims that are not proven.
- One action at a time from the model (batch actions are a later,
  separately audited change).

## Pull requests

Describe what changed, which tests cover it, and any safety impact.
CI must be green (tests, build, secret gate).
