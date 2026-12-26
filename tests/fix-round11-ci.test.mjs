/* Round 11 track 3: CI hardening (tag pin, concurrency, tag-reuse
 * refusal, uses:-step failure summaries, web-ext exact pin).
 * Static source checks only (no network, no gh): the real workflow
 * runs in GitHub Actions. NOTE: tests/fix-round8-ci.test.mjs still
 * asserts the old `web-ext@latest` string and must be updated to
 * 10.10.0 by whoever owns that file — this track may not edit it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const ci = read('.github/workflows/ci.yml');
const readme = read('README.md');
const changelog = read('CHANGELOG.md');

test('CI: web-ext pinned to exactly 10.10.0, never @latest', () => {
  assert.ok(ci.includes(
    'npx --yes --ignore-scripts web-ext@10.10.0 lint --source-dir firefox-build'),
    'exact pin on the lint command');
  for (const [name, text] of [['ci.yml', ci], ['README.md', readme],
                              ['CHANGELOG.md', changelog]]) {
    assert.ok(!text.includes('web-ext@latest'),
      name + ' has no @latest web-ext');
    assert.ok(!/web-ext@\^|web-ext@~|web-ext@10(?!\.10\.0)/.test(text),
      name + ' has no loose web-ext range');
    assert.ok(text.includes('web-ext@10.10.0'),
      name + ' documents the 10.10.0 pin');
  }
});

test('CI: concurrency serialises per ref, cancels only PR runs', () => {
  assert.match(ci,
    /^concurrency:\n {2}group: ci-\$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}$/m,
    'per-ref group, cancel-in-progress only for pull_request');
  assert.ok(!ci.includes('cancel-in-progress: true'),
    'main pushes/releases are never cancelled mid-flight');
});

test('CI: release tag pinned to the built commit via --target', () => {
  assert.match(ci,
    /gh release create "\$TAG" "\$CHROME_ZIP" "\$FIREFOX_ZIP" "\$ANDROID_ZIP" "\$ANDROID_CRX" SHA256SUMS\.txt \\\n\s+--target "\$GITHUB_SHA" \\/,
    'gh release create --target "$GITHUB_SHA"');
});

test('CI: existing release OR bare tag refused, unverified state fails', () => {
  /* Release check: exists -> refuse; non-"not found" error -> fail. */
  assert.match(ci, /if RELEASE_OUT="\$\(gh release view "\$TAG" 2>&1\)"; then/);
  assert.match(ci, /already exists — refusing to overwrite published assets/);
  assert.match(ci, /grep -qi 'release not found'/);
  assert.match(ci, /could not verify release \$TAG does not exist/);
  /* Bare-tag check via the git ref API: exists -> refuse reuse;
   * only an HTTP 404 lets the release proceed. */
  assert.ok(ci.includes(
    'gh api "repos/$GH_REPO/git/ref/tags/$TAG"'),
    'tag existence checked via git/ref/tags API');
  assert.match(ci, /tag \$TAG already exists — refusing to reuse an existing tag/);
  assert.match(ci, /grep -q 'HTTP 404'/);
  assert.match(ci, /could not verify tag \$TAG is unused/);
  assert.ok(!ci.includes('--clobber'), 'no clobber');
  /* Both refusals run BEFORE the create that would reuse them. */
  const createAt = ci.indexOf('gh release create "$TAG"');
  assert.ok(createAt > 0, 'release create present');
  assert.ok(ci.indexOf('refusing to overwrite') < createAt,
    'release refusal precedes create');
  assert.ok(ci.indexOf('refusing to reuse an existing tag') < createAt,
    'tag refusal precedes create');
});

test('CI: uses: steps have ids and outcomes in failure summaries', () => {
  for (const id of ['checkout', 'setup-node', 'upload-artifact',
                    'download-artifact', 'create-release']) {
    assert.ok(ci.includes('id: ' + id), 'step id ' + id);
    assert.ok(ci.includes('${{ steps.' + id + '.outcome }}'),
      'failure summary names ' + id + ' outcome');
  }
  /* test-build summary: checkout/setup-node/upload-artifact;
   * release summary: download-artifact. */
  const testSummary = ci.split('Failure summary (exact failing lines)')[1]
    .split('release:')[0];
  for (const id of ['checkout', 'setup-node', 'upload-artifact']) {
    assert.ok(testSummary.includes('steps.' + id + '.outcome'),
      'test-build summary covers ' + id);
  }
  const relSummary = ci.split(
    'Release failure summary (exact failing lines)')[1];
  assert.ok(relSummary.includes('steps.download-artifact.outcome'),
    'release summary covers download-artifact');
  /* Honest limit: uses: output cannot be tee-captured. */
  assert.ok(ci.includes("exact lines in that step's log above"),
    'summary says where uses: exact lines live');
});

test('CI: upload-artifact fails on missing files, not a warning', () => {
  const upload = ci.split('uses: actions/upload-artifact@')[1]
    .split('- name:')[0];
  assert.ok(upload.includes('if-no-files-found: error'),
    'if-no-files-found: error on upload-artifact');
});

test('docs: pin, concurrency, target and tag refusal documented', () => {
  for (const w of ['web-ext@10.10.0', 'concurrency group',
                   'if-no-files-found: error', '--target "$GITHUB_SHA"']) {
    assert.ok(readme.includes(w), 'README mentions ' + w);
    assert.ok(changelog.includes(w), 'CHANGELOG mentions ' + w);
  }
  assert.ok(changelog.includes('refused even when no release exists'),
    'CHANGELOG documents bare-tag refusal');
  assert.ok(readme.includes('reuse না করে fail করে'),
    'README documents tag-reuse refusal');
});
