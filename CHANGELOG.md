# Changelog

All notable changes to Browser Agent are documented here.
Format follows Keep a Changelog. Versioning: releases are
`v1.0.<ci-run-number>` (semver-shaped; the patch part is the CI run
number and increases every release, so manifest version, tag and
asset names always agree).

## [Unreleased]

### Added
- Android Lemur/Quetta variant (`dist/android`, action popup, no
  sidePanel), CI asset `browser-agent-extension-android-lemur-*.zip`
  and `SHA256SUMS.txt` release checksums.
- Bulk API keys per provider: paste box (line/comma/space), dedupe,
  masked count + last-4, test-all (sequential `GET /models`), clear
  per provider, 429/401 rotation across keys then providers.
- Tier 0 local commands (open/search/scroll/back/stop, Bengali +
  English) with safety gates, no model call.
- Limited verified route-cache replay (no type/secret/consequential
  steps), unchanged-page diff snapshot, viewport-first refs,
  per-step timing receipt with p50/p95.

### Fixed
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
