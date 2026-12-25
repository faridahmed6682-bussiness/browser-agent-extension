# Security Policy

## Reporting

Please report vulnerabilities privately via GitHub Security
Advisories (repository → Security → Report a vulnerability) rather
than a public issue. Private vulnerability reporting must be enabled
in the repository settings for that button to exist (see
`docs/repo-setup-checklist.md` §8); if it is missing, open a public
issue saying only that private reporting appears disabled — no
vulnerability details in public. Never include API keys, tokens,
passwords, OTPs or card numbers in a report — describe the shape,
not the value. A minimal page shape / steps to reproduce (with fake
values) helps most. No response-time guarantee is made.

## Scope notes

- API keys are stored only in the browser's `storage.local`, bound to
  the provider origin they were entered for, sent only to that
  provider (HTTPS; sole http exception is a user-configured
  localhost dev endpoint), never logged, never in a model prompt.
- No developer server, no telemetry/analytics/ads SDKs, no remote
  code, no eval.
- Secret-field detection and consequential confirmation are
  heuristic; reports of bypasses (with a minimal page shape) are
  especially welcome.
- The CI secret-pattern gate never prints matched lines.

> **Optional server login:** entering a pairing code in Settings connects only to `https://website-builder-agent-1vp3.onrender.com` (free lane + coding/website modes); instructions/page snapshots then go to that server. Without pairing, data goes only to your chosen provider as before. Your own API keys are never sent to that server. Default confirmation policy is now **standard**.
