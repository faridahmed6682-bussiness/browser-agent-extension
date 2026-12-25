import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const Logic = require('../src/logic.js');
const Nexus = require('../src/nexus-client.js');
const GH = require('../src/github-client.js');
const Ed = require('../src/editor.js');
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('nexus pairing: fails closed without pairingId and never sends Bearer header', async () => {
  const noIdFetch = async () => ({ ok: true, status: 200, json: async () => ({ success: true }) });
  const r = await Nexus.pairWithServer(noIdFetch, '123456');
  assert.equal(r.ok, false);
  assert.equal(r.error, 'missing-pairing-id');

  const seenHeaders = [];
  const okFetch = async (url, opts) => {
    seenHeaders.push({ url, headers: opts.headers });
    return {
      ok: true, status: 200,
      json: async () => ({ ok: true }),
      text: async () => 'data: {"type":"done","fullText":"হলো"}\n\n'
    };
  };
  await Nexus.streamChat(okFetch, {
    pairingId: 'pair_abcdef1234',
    messages: [{ role: 'user', content: 'test' }]
  });
  await Nexus.cancelTurn(okFetch, 'pair_abcdef1234', 's1');
  await Nexus.answerQuestion(okFetch, 'pair_abcdef1234', 'q1', { a: ['1'] }, false);
  await Nexus.verifyBuild(okFetch, 'pair_abcdef1234', {});
  await Nexus.githubSync(okFetch, 'pair_abcdef1234', {});
  await Nexus.deployProject(okFetch, 'pair_abcdef1234', {});
  for (const call of seenHeaders) {
    assert.equal(call.headers['x-nexus-pairing'], 'pair_abcdef1234', call.url);
    assert.equal(call.headers.Authorization, undefined, call.url);
  }
  assert.equal(Nexus.maskPairingId('pair_abcdef1234'), '••••1234');
});

test('github client: allowlist, path sanitization, base64 UTF-8, PR and redacted CI logs', () => {
  assert.equal(GH.isValidRepoFullName('owner/repo-name'), true);
  assert.equal(GH.isValidRepoFullName('../bad'), false);
  assert.equal(GH.isValidBranchName('feat/fix-1'), true);
  assert.equal(GH.isValidBranchName('bad..branch'), false);
  assert.equal(GH.sanitizeFilePath('/src/app.js'), 'src/app.js');
  assert.equal(GH.sanitizeFilePath('../etc/passwd'), '');
  assert.equal(GH.isAllowedApiPath('GET', '/user/repos?per_page=50'), true);
  assert.equal(GH.isAllowedApiPath('PUT', '/repos/a/b/contents/src/app.js'), true);
  assert.equal(GH.isAllowedApiPath('POST', '/repos/a/b/pulls'), true);
  assert.equal(GH.isAllowedApiPath('DELETE', '/repos/a/b'), false);
  assert.equal(GH.isAllowedApiPath('GET', '/repos/a/../b/contents/x'), false);

  const b64 = GH.encodeUtf8Base64('বাংলা + code ✓');
  assert.equal(GH.decodeBase64Utf8(b64), 'বাংলা + code ✓');

  const commit = GH.buildCommitPayload({ path: 'src/a.js', branch: 'feat/x', content: 'hi', message: 'msg' });
  assert.equal(commit.ok, true);
  assert.equal(GH.decodeBase64Utf8(commit.payload.content), 'hi');

  assert.equal(GH.buildPrPayload({ head: 'main', base: 'main', title: 'x' }).ok, false);
  assert.equal(GH.buildPrPayload({ head: 'feat/x', base: 'main', title: 'Fix' }).ok, true);

  const dev = GH.parseDeviceCodeResponse({
    device_code: 'dev123', user_code: 'ABCD-EFGH',
    verification_uri: 'https://evil.example/phish', expires_in: 900, interval: 5
  });
  assert.equal(dev.ok, true);
  assert.equal(dev.verificationUri, GH.DEVICE_VERIFY_URL);
  assert.equal(GH.parseAccessTokenResponse({ error: 'authorization_pending' }).status, 'pending');
  assert.equal(GH.parseAccessTokenResponse({ error: 'slow_down' }).status, 'slow_down');

  const fakeGh = 'ghp_' + 'A'.repeat(24);
  const summary = GH.extractFailedLogSummary(
    `2026-01-01T00:00:00Z ok line\nError: token=${fakeGh}\nAuthorization: Bearer secretvalue1234\nx-nexus-pairing: pair_secret9999\nFAIL test 1`
  );
  assert.ok(!summary.includes(fakeGh));
  assert.ok(!summary.includes('secretvalue1234'));
  assert.ok(!summary.includes('pair_secret9999'));
  assert.match(summary, /FAIL test 1/);
});

test('editor: lang detection, safe highlighting, file tree, LCS diff, and checkpoint undo', () => {
  assert.equal(Ed.detectLang('src/panel.js'), 'js');
  assert.equal(Ed.detectLang('styles/main.css'), 'css');
  assert.equal(Ed.detectLang('index.html'), 'html');
  assert.equal(Ed.detectLang('package.json'), 'json');

  const toks = Ed.highlightCode('const x = "<script>alert(1)</script>";', 'js');
  assert.equal(toks.map((t) => t.text).join(''), 'const x = "<script>alert(1)</script>";');
  assert.ok(toks.some((t) => t.cls === 'cm-kw' && t.text === 'const'));

  const tree = Ed.buildFileTree([{ path: 'src/b.js' }, { path: 'README.md' }, { path: 'src/a.js' }]);
  assert.equal(tree[0].type, 'dir');
  assert.equal(tree[0].name, 'src');
  assert.deepEqual(tree[0].children.map((c) => c.name), ['a.js', 'b.js']);

  const diff = Ed.computeLineDiff('a\nb\nc', 'a\nB\nc\nd', 50);
  assert.equal(diff.added, 2);
  assert.equal(diff.deleted, 1);

  const cp = Ed.createCheckpointStore(3);
  cp.push({ label: 'one', filePath: 'a.js', content: '1' });
  const two = cp.push({ label: 'two', filePath: 'a.js', content: '2' });
  cp.push({ label: 'three', filePath: 'a.js', content: '3' });
  cp.push({ label: 'four', filePath: 'a.js', content: '4' });
  assert.equal(cp.list().length, 3);
  assert.equal(cp.undo().content, '4');
  assert.equal(cp.restore(two.id).content, '2');
});

test('known gaps: false থামো mentions, unbound bulk paste sentinel, and local key rollback', () => {
  const running = { status: 'running' };
  for (const phrase of [
    'প্লিজ থামো না',
    'থামো না প্লিজ',
    'থামো বলিনি',
    'আমি থামো বলি নাই',
    'থামো বাটন খুঁজো',
    'পেজে থামো লেখা আছে',
    'কখন থামো',
    'থামো শব্দের অর্থ কী'
  ]) {
    assert.notEqual(Logic.classifyInterrupt(phrase, running).intent, 'stop', phrase);
  }
  assert.equal(Logic.classifyInterrupt('থামো', running).intent, 'stop');
  assert.equal(Logic.classifyInterrupt('কাজ শেষ হয়েছে থামো', running).intent, 'stop');
  assert.equal(Logic.classifyInterrupt('stop now', running).intent, 'stop');

  const panel = read('src/panel.js');
  assert.match(panel, /__UNBOUND__/);
  assert.match(panel, /if \(!presetResult\.ok && !presetResult\.partial\)/);
  assert.match(panel, /if \(!clearResult\.partial\)/);
  assert.match(panel, /if \(!delResult\.partial\)/);
  assert.match(panel, /state\.serverPairingId/);
  assert.doesNotMatch(panel, /state\.serverToken/);
});

test('AMO docs, build targets, and background handlers stay aligned', () => {
  const bg = read('src/background.js');
  assert.match(bg, /github-device-start/);
  assert.match(bg, /github-device-poll/);
  assert.match(bg, /github-api/);
  assert.match(bg, /isAllowedApiPath/);
  assert.match(bg, /blocked-log-redirect/);
  assert.match(bg, /Never forward GitHub Authorization header/);

  const build = read('build.mjs');
  assert.match(build, /github-client\.js/);
  assert.match(build, /editor\.js/);

  for (const doc of ['docs/privacy-policy.md', 'docs/reviewer-notes.md', 'SECURITY.md', 'CHANGELOG.md']) {
    const text = read(doc);
    assert.match(text, /x-nexus-pairing/, doc);
    assert.match(text, /GitHub/, doc);
  }
});
