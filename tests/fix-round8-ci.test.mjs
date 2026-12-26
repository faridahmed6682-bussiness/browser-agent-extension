/* Round 8 track C: CI summary / web-ext lint / release assets / docs.
 * Static checks only (no network): the real web-ext lint runs in CI. */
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

test('CI: web-ext lint really runs on the firefox build and can fail', () => {
  assert.ok(ci.includes(
    'npx --yes --ignore-scripts web-ext@10.10.0 lint --source-dir firefox-build'),
    'npx web-ext lint on the firefox build');
  assert.ok(!ci.includes('web-ext not available; skipping'),
    'no silent-skip lint step');
  assert.ok(!ci.includes('command -v web-ext'),
    'lint is not gated on a preinstalled binary');
  /* pipefail + tee: lint errors fail the step, lines captured. */
  assert.match(ci, /lint --source-dir firefox-build 2>&1 \| tee lint\.log/);
});

test('CI: failure summary shows exact failing lines from every log', () => {
  assert.match(ci, /Failure summary \(exact failing lines\)\n\s+if: failure\(\)/);
  for (const log of ['secret.log', 'test.log', 'build.log', 'lint.log',
                     'zip.log', 'crx.log', 'sha256.log']) {
    assert.ok(ci.includes(log), log + ' captured and summarised');
  }
  assert.ok(ci.includes('GITHUB_STEP_SUMMARY'), 'writes job summary');
  assert.match(ci, /grep -inE 'fail\|error\|not ok/, 'exact error lines');
  assert.match(ci, /tail -n 80/, 'log tail in summary');
  /* Every producing step captures output (no uncaptured failure). */
  assert.match(ci, /node --test tests\/\*\.test\.mjs 2>&1 \| tee test\.log/);
  assert.match(ci, /tee -a build\.log/, 'manifest check captured');
  assert.match(ci, /tee -a zip\.log/, 'zip steps captured');
  assert.match(ci, /pack-crx\.mjs "\$ANDROID_ZIP" "\$ANDROID_CRX" 2>&1 \| tee crx\.log/);
  /* Second (dist) secret gate appends instead of overwriting. */
  assert.ok(ci.includes('secret gate ok (dist)" | tee -a secret.log'));
  /* Release job has its own exact-lines failure summary. */
  assert.match(ci, /Release failure summary \(exact failing lines\)\n\s+if: failure\(\)/);
  assert.ok(ci.includes('release.log'), 'release output captured');
});

test('CI: version story and release assets verified before publish', () => {
  /* Manifest version must equal 1.0.<run_number> in all three builds. */
  assert.ok(ci.includes("const want='1.0.${{ github.run_number }}'"),
    'manifest version asserted against run number');
  for (const asset of [
    'browser-agent-extension-chrome-v1.0.${{ github.run_number }}.zip',
    'browser-agent-extension-firefox-unsigned-v1.0.${{ github.run_number }}.zip',
    'browser-agent-extension-android-lemur-v1.0.${{ github.run_number }}.zip',
    'browser-agent-extension-android-lemur-v1.0.${{ github.run_number }}.crx',
    'SHA256SUMS.txt']) {
    assert.ok(ci.includes(asset), asset);
  }
  /* Checksums verified in both jobs; assets must be non-empty. */
  assert.equal((ci.match(/sha256sum -c SHA256SUMS\.txt/g) || []).length, 2,
    'sha256sum -c in test-build and release');
  assert.match(ci, /asset missing or empty/);
  assert.match(ci, /release asset missing or empty/);
  /* Existing release is never overwritten (re-run = same version). */
  assert.match(ci, /already exists — refusing to overwrite/);
  assert.ok(!ci.includes('--clobber'), 'no clobber');
});

test('README (Bengali): ancestor-link, shadow/iframe, lease, bulk, cache', () => {
  for (const w of ['ancestor-link', 'Shadow DOM', 'iframe নিরাপত্তা',
                   'run lease', 'bulk truncation', 'সতর্কবার্তা',
                   'verified', 'web-ext lint', 'exact failing lines',
                   'sha256sum -c']) {
    assert.ok(readme.includes(w), 'README mentions ' + w);
  }
});

test('CHANGELOG Unreleased: behaviour + CI entries', () => {
  const unreleased = changelog.split('## [1.0.0]')[0];
  for (const w of ['ancestor link', 'Shadow DOM', 'Run lease',
                   'truncated', 'verified-only', 'web-ext lint',
                   'exact\n  failing error lines', 'sha256sum -c']) {
    assert.ok(unreleased.includes(w), 'CHANGELOG mentions ' + w);
  }
});

test('closed shadow roots: undetectable limit, no pause claim', () => {
  /* CHANGELOG: detected-incomplete pauses; closed roots do not. */
  assert.ok(changelog.includes('Closed shadow roots are\n  undetectable'),
    'CHANGELOG says closed shadow roots are undetectable');
  assert.ok(changelog.includes('documented limit'),
    'CHANGELOG calls it a documented limit');
  assert.ok(changelog.includes('no pause can be promised'),
    'CHANGELOG makes no pause promise for closed roots');
  assert.ok(!changelog.includes(
    'cannot reach (closed shadow roots, iframe internals) is treated'),
    'old closed-shadow pause overclaim removed');
  /* README (Bengali) says the same. */
  assert.ok(readme.includes('শনাক্তই করা যায় না'),
    'README says closed shadow root cannot be detected');
  assert.ok(readme.includes('undetectable — documented limit'),
    'README calls it a documented limit');
  assert.ok(readme.includes('এজেন্ট থামবে এমন নিশ্চয়তা নেই'),
    'README makes no pause promise for closed roots');
  assert.ok(!readme.includes(
    '(বন্ধ/closed shadow root ও iframe-এর ভেতরে ঢোকা যায় না)। এমন অসম্পূর্ণ'),
    'old README closed-shadow pause overclaim removed');
});
