import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { androidManifest } from '../build.mjs';
import { packCrx, parseCrx, verifyCrx } from '../scripts/pack-crx.mjs';

const Logic = createRequire(import.meta.url)('../src/logic.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const panel = read('src/panel.js');
const content = read('src/content.js');
const ci = read('.github/workflows/ci.yml');
const inp = (o) => ({ tag: 'input', type: 'text', label: 'Enter', ...o });

/* 1. Stop must not brick future runs */
test('stop reset on start; stop during permission still stops that start', () => {
  const startIdx = panel.indexOf("$('start').addEventListener");
  const resetIdx = panel.indexOf('state.stopRequested = false;', startIdx);
  const awaitIdx = panel.indexOf('await ensureHostAccess()', startIdx);
  assert.ok(resetIdx > startIdx && resetIdx < awaitIdx, 'reset before host-access await');
  assert.match(panel, /if \(state\.stopRequested\) \{ log\('থামানো হয়েছে।', 'err'\); return; \}/,
    'stop pressed after reset still honoured');
});

/* 2. Bulk merged keys binding */
test('bulk merged keys: origin change drops old, only newly pasted bind', () => {
  const prev = { id: 'l', name: 'L', baseUrl: 'https://g.example/v1', model: 'm',
    keys: ['old-key-1111', 'old-key-2222'], keyOrigin: 'https://g.example' };
  const moved = Logic.bindLaneKey(prev, { ...prev, baseUrl: 'https://q.example/v1',
    keys: ['old-key-1111', 'old-key-2222', 'new-key-3333'], freshKeys: ['new-key-3333'] });
  assert.deepEqual(moved.keys, ['new-key-3333']);
  assert.equal(moved.keyOrigin, 'https://q.example');
  const same = Logic.bindLaneKey(prev, { ...prev,
    keys: ['old-key-1111', 'old-key-2222', 'new-key-3333'], freshKeys: ['new-key-3333'] });
  assert.deepEqual(same.keys, ['old-key-1111', 'old-key-2222', 'new-key-3333']);
  assert.equal(same.keyOrigin, 'https://g.example');
  const noFresh = Logic.bindLaneKey(prev, { ...prev, baseUrl: 'https://q.example/v1',
    keys: ['old-key-1111'], freshKeys: [] });
  assert.deepEqual(noFresh.keys, [], 'origin change with nothing fresh clears');
  const legacy = Logic.bindLaneKey({ ...prev, keyOrigin: '' },
    { ...prev, keys: ['old-key-1111', 'new-key-3333'], freshKeys: ['new-key-3333'] });
  assert.deepEqual(legacy.keys, ['new-key-3333'], 'legacy unbound old keys dropped');
  assert.match(panel, /freshKeys: pasted/);
});

/* 3. Test-all keyOrigin / concurrency / stop */
test('test-all: keyOrigin check, concurrency guard, stop aborts', () => {
  assert.match(panel, /lane\.keyOrigin !== Logic\.originOf\(lane\.baseUrl\)/);
  assert.match(panel, /if \(state\.testAllRunning\) \{ log\('চাবি পরীক্ষা ইতিমধ্যে চলছে।'/);
  assert.match(panel, /state\.testAllRunning = true;/);
  assert.match(panel, /state\.testStopRequested = true;/);
  assert.match(panel, /if \(state\.testAbort\) state\.testAbort\.abort\(\);/);
  assert.match(panel, /if \(state\.testAllRunning\) \{ log\('চাবি পরীক্ষা চলছে — শেষ হলে শুরু করুন।'/);
});

/* 4. Secret PIN/API-key/token/recovery/digit split; values hidden */
test('secret: PIN variants, mpin, apiKey, access token, recovery, digit1', () => {
  for (const el of [
    inp({ label: 'Enter your PIN' }), inp({ label: 'bKash PIN' }),
    inp({ label: 'আপনার পিন' }), inp({ label: 'পিন নম্বর দিন' }),
    inp({ name: 'mpin' }), inp({ label: 'API key' }), inp({ name: 'apiKey' }),
    inp({ label: 'Access token' }), inp({ name: 'accessToken' }),
    inp({ label: 'Recovery code' }), inp({ name: 'recoveryCode' }),
    inp({ name: 'digit1' }), inp({ name: 'digit2' }),
    inp({ label: 'Value', formContext: { id: 'bkash-pin', action: '/pay' } }),
  ]) assert.equal(Logic.isSecretElement(el), true, JSON.stringify(el));
  const text = Logic.formatSnapshot({ url: 'https://x.com/', title: 'T', elements: [
    { ref: 1, role: 'textbox', tag: 'input', type: 'text', label: 'Enter your PIN', value: '4839' },
    { ref: 2, role: 'textbox', tag: 'input', type: 'text', label: 'API key', value: 'secretvalue123' },
  ] });
  assert.ok(!text.includes('4839') && !text.includes('secretvalue123'), text);
  assert.ok(text.includes('val=(hidden)'));
});

/* 5. CAPTCHA data-sitekey */
test('captcha: bare data-sitekey descriptor pauses, value never sent', () => {
  assert.equal(Logic.classifySafety({ elements: [],
    captchaElements: [{ className: '', id: '', dataSitekey: true }] }).pause, true);
  assert.match(content, /dataSitekey: !!\(n\.getAttribute && n\.getAttribute\('data-sitekey'\)\)/);
  assert.ok(!content.includes("sitekey: n.getAttribute"), 'sitekey value not in descriptor');
});

/* 6. formaction + JS Log in/Verify */
test('formaction captured and gated; JS Log in/Verify/Show-password confirm', () => {
  assert.match(content, /formActionAttr: el\.getAttribute \? \(el\.getAttribute\('formaction'\)/);
  assert.match(content, /defaultSubmitAction/);
  const base = { origin: 'https://a.com', currentUrl: 'https://a.com/page', siteModes: {} };
  const click = (target, mode = 'allow') => Logic.confirmationDecision(
    { action: { a: 'click', ref: 1 }, target, mode, ...base });
  /* /pay is a sensitive path (red): cross-origin (yellow) must
   * not mask it. */
  assert.equal(click({ tag: 'button', type: 'submit', label: 'Go',
    formActionAttr: 'https://other.com/pay', formContext: { action: '/safe' } }).reason,
    'sensitive-path');
  assert.equal(click({ tag: 'button', type: 'button', label: 'Go',
    formActionAttr: '/delete' }).reason, 'sensitive-path');
  assert.equal(click({ tag: 'button', type: 'button', label: 'Log in' }).confirm, true);
  assert.equal(click({ tag: 'button', type: 'button', label: 'Verify' }).confirm, true);
  assert.equal(click({ tag: 'button', type: 'button', label: 'Show password' }).reason, 'auth');
  assert.equal(click({ tag: 'button', type: 'button', label: 'Next' }).confirm, false);
  assert.equal(Logic.confirmationDecision({ action: { a: 'type', ref: 1, text: 'x', submit: true },
    target: inp({ label: 'Username', formContext: { id: 'login-form', action: '' } }),
    mode: 'allow', ...base }).confirm, true, 'login submit confirms in Allow');
});

/* 7. Leakage */
test('leakage: split codes, Arabic-Indic, email/key/JWT, sensitive paths', () => {
  for (const s of ['code 4.8.3.9', 'code 48/39', 'code 4 8 3 9', 'code 48-39']) {
    assert.ok(!Logic.redactSensitiveText(s).includes('4'), s);
  }
  const arabic = 'code ' + '٤٨٣٩';
  assert.ok(!Logic.redactSensitiveText(arabic).includes('٤'));
  assert.ok(!Logic.redactDigits('٤٨٣٩٢٠').includes('٤'));
  assert.ok(!Logic.redactSensitiveText('mail someone@example.com ok').includes('someone@'));
  const fakeKey = 'sk-' + 'a'.repeat(24);
  assert.ok(!Logic.redactSensitiveText('key ' + fakeKey).includes(fakeKey));
  const fakeAws = 'AKIA' + '1234567890ABCDEF';
  assert.ok(!Logic.redactSensitiveText(fakeAws).includes(fakeAws));
  const fakeJwt = 'eyJ' + 'a'.repeat(12) + '.' + 'b'.repeat(10) + '.' + 'c'.repeat(10);
  assert.ok(!Logic.redactSensitiveText('t ' + fakeJwt).includes(fakeJwt));
  const bearer = 'Bearer ' + 'x'.repeat(24);
  assert.ok(!Logic.redactSensitiveText(bearer).includes('x'.repeat(24)));
  assert.equal(Logic.redactUrl('https://x.com/reset-password/abc123'),
    'https://x.com/reset-password/[hidden]');
  assert.equal(Logic.redactUrl('https://x.com/otp-verify/4839'),
    'https://x.com/otp-verify/[hidden]');
  assert.ok(!Logic.redactUrl('https://x.com/callback/' + fakeJwt).includes('eyJ'));
  assert.equal(Logic.redactUrl('https://x.com/author/john'), 'https://x.com/author/john');
  assert.equal(Logic.redactSensitiveText('দাম 500 টাকা, 2026 সাল'), 'দাম 500 টাকা, 2026 সাল');
});

/* 8. Route cache navigate redaction / sensitive */
test('route cache: only clean navigate URLs, no sensitive goals/routes', () => {
  assert.equal(Logic.isCacheableStep({ a: 'navigate', url: 'https://x.com/products' }), true);
  assert.equal(Logic.isCacheableStep({ a: 'navigate', url: 'https://x.com/search?q=hi' }), false);
  assert.equal(Logic.isCacheableStep({ a: 'navigate', url: 'https://x.com/a#frag' }), false);
  assert.equal(Logic.isCacheableStep({ a: 'navigate', url: 'https://user:pass@x.com/a' }), false);
  assert.equal(Logic.isCacheableStep({ a: 'navigate', url: 'https://x.com/reset-password/abc' }), false);
  assert.equal(Logic.isCacheableStep({ a: 'navigate', url: 'https://x.com/callback/abc' }), false);
  const pruned = Logic.pruneRouteCache({ k: { updatedAt: Date.now(),
    steps: [{ a: 'navigate', url: 'https://x.com/a?token=zzz' }] } });
  assert.deepEqual(pruned, {}, 'old sensitive cached route dropped on load');
  assert.match(panel, /routeCacheable = !Logic\.hasSensitiveText\(goal\)/);
  assert.match(panel, /routeCacheable = false; \/\* a route through a secret step/);
});

/* 9. Fingerprint state + visibility */
test('fingerprint checked/expanded/value; visibility ancestors/clip/scaleX', () => {
  const base = { role: 'checkbox', label: 'Agree', tag: 'input', type: 'checkbox' };
  assert.notEqual(Logic.fingerprint({ ...base, checked: true }),
    Logic.fingerprint({ ...base, checked: false }));
  assert.notEqual(Logic.fingerprint({ role: 'button', label: 'More', expanded: true }),
    Logic.fingerprint({ role: 'button', label: 'More', expanded: false }));
  assert.notEqual(Logic.fingerprint({ role: 'textbox', label: 'Name', value: 'a' }),
    Logic.fingerprint({ role: 'textbox', label: 'Name', value: 'b' }));
  assert.ok(!/hops < 12/.test(content), 'no ancestor hop cap');
  assert.match(content, /function clipHides/);
  assert.match(content, /Determinant 0 = collapsed/);
  assert.match(content, /scale\[XY\]/);
});

/* 10 + minors: CI */
test('CI: ANDROID_ZIP/CRX in release, secret gate before tests, patterns', () => {
  const releaseIdx = ci.indexOf('  release:');
  assert.ok(ci.indexOf('ANDROID_ZIP=', releaseIdx) > releaseIdx, 'release defines ANDROID_ZIP');
  assert.ok(ci.indexOf('ANDROID_CRX=', releaseIdx) > releaseIdx, 'release defines ANDROID_CRX');
  assert.match(ci, /gh release create "\$TAG" "\$CHROME_ZIP" "\$FIREFOX_ZIP" "\$ANDROID_ZIP" "\$ANDROID_CRX"/);
  assert.ok(ci.indexOf('Secret-pattern gate (before tests)') < ci.indexOf('- name: Unit tests'),
    'gate before tests');
  for (const pat of ['PRIVATE KEY', 'AKIA', 'eyJ', 'Bearer ']) {
    assert.ok(ci.includes(pat), pat);
  }
  assert.match(ci, /pack-crx\.mjs/);
  assert.match(ci, /browser-agent-extension-android-lemur-v1\.0\.\$\{\{ github\.run_number \}\}\.crx/);
});

/* 11. Lemur panel-as-tab */
test('Lemur: no popup, action opens tab, panel open-tab button, docs accurate', () => {
  const m = androidManifest('1.0.0');
  assert.equal(m.action.default_popup, undefined);
  assert.match(read('src/background.js'), /openAsTab/);
  assert.match(read('src/panel.html'), /id="open-tab"/);
  assert.match(panel, /openTabBtn/);
  for (const f of ['README.md', 'docs/install-guide.md', 'docs/listing-text.md']) {
    assert.ok(!/popup প্যানেল|প্যানেল popup|popup হিসেবে আসবে/.test(read(f)), f);
  }
});

/* 12. Key deletion / preset clear persisted */
test('key clear, preset clear and lane delete persist immediately', () => {
  assert.match(panel, /Persist the deletion itself/);
  assert.match(panel, /cleared state is PERSISTED at once/);
  const clearIdx = panel.indexOf('clearBtn.addEventListener');
  assert.ok(panel.indexOf("persistSettings('clear'", clearIdx) > clearIdx);
  const delIdx = panel.indexOf('del.addEventListener');
  assert.ok(panel.indexOf("persistSettings('delete'", delIdx) > delIdx);
});

/* Minors */
test('minors: bounded scan, pageState once, java-tab-script, diff signature, wait stop, badge cleanup', () => {
  assert.match(content, /snapshotTruncated = true;/);
  assert.equal((content.match(/pageState\(\)/g) || []).length >= 1, true);
  assert.ok(!content.includes('domHash: pageState()'), 'pageState computed once per snapshot');
  assert.equal(Logic.destinationDecision('java\tscript:alert(1)',
    { origin: 'https://a.com' }).blocked, 'bad-scheme');
  assert.equal(Logic.redactUrl('java\tscript:alert(1)'), 'javascript:[hidden]');
  const snap = (v, opts) => ({ url: 'https://x.com', title: 'T', elements: [
    { ref: 1, fingerprint: 'f', value: v, options: opts }] });
  assert.notEqual(Logic.snapshotSignature(snap('a', [{ label: 'One', selected: true }])),
    Logic.snapshotSignature(snap('b', [{ label: 'One', selected: true }])), 'value in diff signature');
  assert.notEqual(Logic.snapshotSignature(snap('a', [{ label: 'One', selected: true }])),
    Logic.snapshotSignature(snap('a', [{ label: 'Two', selected: true }])), 'options in diff signature');
  assert.match(content, /while \(Date\.now\(\) < waitEnd && !stopped\(\)\)/, 'wait honours stop');
  assert.match(content, /removeEventListener\('scroll', badgeScrollHandler\)/);
  assert.match(content, /removeEventListener\('resize', badgeResizeHandler\)/);
});

/* CRX */
test('crx3: magic Cr24, structure, signature verifies, tamper fails, id a-p', () => {
  const zip = Buffer.from('PK\x03\x04 fake zip payload for structure test');
  const { crx, extensionId } = packCrx(zip);
  assert.equal(crx.toString('latin1', 0, 4), 'Cr24');
  const parsed = parseCrx(crx);
  assert.equal(parsed.version, 3);
  assert.ok(parsed.zip.equals(zip));
  assert.equal(parsed.crxId.length, 16);
  assert.match(extensionId, /^[a-p]{32}$/);
  assert.equal(verifyCrx(crx), true);
  const tampered = Buffer.from(crx);
  tampered[tampered.length - 1] ^= 1;
  assert.equal(verifyCrx(tampered), false);
  const again = packCrx(zip);
  assert.notEqual(again.extensionId, extensionId, 'ephemeral key: id changes per pack');
  const script = read('scripts/pack-crx.mjs');
  assert.match(script, /never written to disk, committed, or logged/);
  assert.ok(!/writeFileSync\([^)]*privateKey/.test(script));
});

/* Docs */
test('docs: route-cache limited v1 everywhere, tagline, changelog, listing, summaries, security', () => {
  const readme = read('README.md');
  assert.ok(!readme.includes('route cache/replay **পরে**'));
  assert.ok(readme.includes('Route cache replay | **v1 (সীমিত)**'));
  assert.ok(readme.includes('docs/install-guide.md') && readme.includes('SECURITY.md'),
    'README links docs');
  assert.ok(readme.includes('from .crx') && readme.includes('Kiwi'));
  assert.ok(readme.includes('লক্ষ্য (target — মাপা ফল নয়)'), 'speed target wording');
  const checklist = read('docs/repo-setup-checklist.md');
  assert.ok(!checklist.includes('Route cache/replay is later'));
  assert.ok(checklist.includes('Private vulnerability reporting: enable'));
  assert.ok(checklist.includes('.crx'));
  const listing = read('docs/listing-text.md');
  assert.ok(listing.includes('Lemur Android, Firefox Android ও ডেস্কটপ Chrome'),
    'Bengali listing mentions Lemur');
  assert.ok(listing.includes('bulk'), 'bulk in listing');
  assert.ok(listing.includes('phone proof still owed'), 'tagline phone qualified');
  assert.ok(listing.includes('ফোনে প্রমাণ এখনো বাকি'));
  const chromeSummary = listing.match(/## ৩খ\. Chrome Web Store Summary[^\n]*\n\n> (.+)/)[1];
  assert.ok(chromeSummary.length <= 132, chromeSummary.length);
  const store = read('docs/store-listing.md');
  assert.ok(store.includes('listing-text.md` §3খ'), 'chrome summary single source');
  assert.ok(!store.includes(chromeSummary), 'no duplicate chrome summary copy');
  const install = read('docs/install-guide.md');
  assert.ok(install.includes('bulk') && install.includes('from .crx'));
  const changelog = read('CHANGELOG.md');
  assert.ok(changelog.includes('Version reconciliation'));
  assert.ok(changelog.includes('.crx'));
  assert.ok(read('SECURITY.md').includes('Private vulnerability reporting must be enabled'));
});
