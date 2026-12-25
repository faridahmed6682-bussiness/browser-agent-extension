# Security Policy

## Reporting

Please report vulnerabilities privately via GitHub Security
Advisories (repository → Security → Report a vulnerability) rather
than a public issue. Never include API keys, tokens, passwords, OTPs
or card numbers in a report — describe the shape, not the value.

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
