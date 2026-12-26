import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { androidManifest } from '../build.mjs';

const Logic = createRequire(import.meta.url)('../src/logic.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const panel = read('src/panel.js');
const content = read('src/content.js');
const background = read('src/background.js');
const css = read('src/panel.css');
const html = read('src/panel.html');
const ci = read('.github/workflows/ci.yml');
const inp = (o) => ({ tag: 'input', type: 'text', label: 'Enter', ...o });

/* P0 stop/concurrency */
test('stop flag in execute, glide always resolves, double-start, timeouts, sticky stop', () => {
  assert.match(content, /function stopRequested\(runId, deadline\)/);
  assert.ok((content.match(/if \(stopped\(\)\)/g) || []).length >= 6);
  assert.match(content, /state\.stoppedRunId = msg\.runId/);
  assert.match(content, /var settled = false;/, 'glide promise always resolves');
  assert.match(content, /else done\(false\);/);
  const startIdx = panel.indexOf("$('start').addEventListener");
  const guardIdx = panel.indexOf('state.running = true;', startIdx);
  const awaitIdx = panel.indexOf('await ensureHostAccess()', startIdx);
  assert.ok(guardIdx > startIdx && guardIdx < awaitIdx, 'running set before awaits');
  assert.match(panel, /function withTimeout\(/);
  assert.match(panel, /tabOp\(api\.tabs\.query/);
  assert.match(panel, /cap = Math\.min\(cap, Math\.max\(0, state\.deadline/);
  assert.match(content, /safetyTruncated = true;/, 'safety scan bounded');
  assert.match(css, /\.row\.actions \{[^}]*position: sticky/s);
  assert.match(css, /#stop\.danger \{ position: sticky/);
});

/* P0 secret expansion */
test('secret detection: pass/passphrase/codes/Bengali/split-OTP/card/expiry/otp-form', () => {
  for (const el of [
    inp({ name: 'pass' }), inp({ label: 'Passphrase' }),
    inp({ name: 'authCode' }), inp({ name: 'securityCode' }), inp({ name: 'tfaCode' }),
    inp({ label: 'Enter the 6-digit code' }),
    inp({ label: 'কোড দিন' }), inp({ label: 'পিন দিন' }),
    inp({ label: 'গোপন নম্বর' }), inp({ label: 'কার্ডের নম্বর' }),
    inp({ name: 'code1', formContext: { id: 'otp-form', action: '/verify' } }),
    inp({ name: 'pin1', formContext: { action: '/otp' } }),
    inp({ name: 'd1', formContext: { id: 'otp' } }),
    inp({ name: 'password1' }), inp({ name: 'cvv2' }),
    inp({ name: 'ccnum' }), inp({ name: 'cardnumber' }),
    inp({ label: 'Expiry' }), inp({ label: 'Expiration date' }),
    inp({ label: 'Value', formContext: { id: 'otp-form', action: '/x' } }),
    inp({ label: 'Value', formContext: { action: '/verify-otp' } }),
    inp({ label: 'Verification' }),
    inp({ label: 'Value', contextText: 'Enter the code from SMS' }),
    inp({ label: 'Value', contextText: 'Card details' , formContext: { id: 'payment' } }),
  ]) assert.equal(Logic.isSecretElement(el), true, JSON.stringify(el));
  assert.equal(Logic.isSecretElement(inp({ label: 'Search' })), false);
  assert.equal(Logic.isSecretElement(inp({ label: 'Coupon code' })), false);
  assert.match(content, /aria-describedby/);
  assert.match(content, /closest\('fieldset'\)/);
  assert.match(content, /labelFull: Logic\.cleanText\(fullLabel, 10000\)/);
  assert.match(content, /\[contenteditable=""\]/);
});

test('captcha divs and card/OTP iframes pause; pause ack re-pauses on new field', () => {
  assert.equal(Logic.classifySafety({ elements: [],
    captchaElements: [{ className: 'g-recaptcha', id: '' }] }).pause, true);
  assert.equal(Logic.classifySafety({ elements: [],
    captchaElements: [{ className: 'cf-turnstile' }] }).reasons.includes('captcha'), true);
  assert.equal(Logic.classifySafety({ elements: [],
    iframes: [{ src: 'https://js.stripe.com/card', title: '' }] }).reasons.includes('payment-iframe'), true);
  assert.equal(Logic.classifySafety({ elements: [],
    iframes: [{ src: 'https://x.com/otp-frame', title: 'OTP' }] }).reasons.includes('secret-iframe'), true);
  const snap1 = { url: 'https://x.com/login', safetyElements: [inp({ type: 'password', id: 'a', fingerprint: 'fp1' })] };
  const snap2 = { url: 'https://x.com/login', safetyElements: [inp({ type: 'password', id: 'b', fingerprint: 'fp2' })] };
  assert.notEqual(Logic.safetyAckKey(snap1, 'https://x.com'),
    Logic.safetyAckKey(snap2, 'https://x.com'), 'new secret step same path re-pauses');
  assert.equal(Logic.safetyAckKey(snap1, 'https://x.com'),
    Logic.safetyAckKey(snap1, 'https://x.com'));
  assert.match(content, /g-recaptcha, \.h-captcha, \.cf-turnstile/);
  assert.match(panel, /Logic\.safetyAckKey\(snapshot, origin\)/);
});

/* P0 consequential */
test('consequential labels/hrefs/icon-only ids', () => {
  for (const s of ['Payment', 'অর্ডার', 'পাঠিয়ে দিন', 'জমা দিন', 'Book', 'Reserve',
    'Donate', 'Approve', 'Authorize', 'Allow', 'Save', 'Withdraw']) {
    assert.equal(Logic.isConsequentialLabel(s), true, s);
  }
  for (const href of ['/payment', '/order/confirm', '/subscribe', '/transfer']) {
    assert.equal(Logic.isConsequentialElement({ tag: 'a', label: 'Next', href }), true, href);
  }
  assert.equal(Logic.isConsequentialElement({ tag: 'button', id: 'deleteBtn', label: '' }), true);
  assert.equal(Logic.isConsequentialElement({ tag: 'button', name: 'pay_now', label: '' }), true);
  assert.equal(Logic.isPaymentOrDeleteElement({ tag: 'button', id: 'deleteBtn', label: '' }), true);
});

test('click destination gate, navigate sensitive path, js chat submit, strict types', () => {
  const base = { origin: 'https://a.com', currentUrl: 'https://a.com/page', siteModes: {} };
  const click = (target, extra = {}) => Logic.confirmationDecision(
    { action: { a: 'click', ref: 1 }, target, mode: 'allow', ...base, ...extra });
  assert.equal(click({ tag: 'a', label: 'Next', href: 'https://other.com/x' }).reason, 'cross-origin');
  assert.equal(click({ tag: 'a', label: 'Next', href: 'https://blocked.com/x' },
    { siteModes: { 'https://blocked.com': 'block' } }).blocked, 'block-origin');
  assert.equal(click({ tag: 'a', label: 'Next', href: 'javascript:void(0)' }).blocked, 'bad-scheme');
  assert.equal(click({ tag: 'a', label: 'Call', href: 'tel:+8801000000000' }).reason, 'external-scheme');
  assert.equal(click({ tag: 'a', label: 'Mail', href: 'mailto:a@b.com' }).reason, 'external-scheme');
  assert.equal(click({ tag: 'a', label: 'Next', href: '/x', targetAttr: '_blank' }).reason, 'new-tab');
  /* GET submit to /submit is get-destructive (red): cross-origin
   * (yellow) must not mask it. */
  assert.equal(click({ tag: 'button', type: 'submit', label: 'Go',
    formContext: { action: 'https://other.com/submit' } }).reason, 'get-destructive');
  assert.equal(click({ tag: 'a', label: 'Next', href: '/delete' }).reason, 'sensitive-path');
  assert.equal(Logic.confirmationDecision({ action: { a: 'navigate', url: 'https://a.com/checkout' },
    origin: 'https://a.com', siteModes: {} }).reason, 'sensitive-path');
  const typeSubmit = (target) => Logic.confirmationDecision(
    { action: { a: 'type', ref: 1, text: 'hi', submit: true }, target, mode: 'ask', ...base });
  assert.equal(typeSubmit(inp({ label: 'Message', formContext: { id: 'chat', action: '' } })).confirm, true);
  assert.equal(typeSubmit({ tag: 'input', type: 'search', label: 'Search',
    formContext: { id: 'search', action: '' } }).confirm, false);
  assert.equal(Logic.validateAction({ a: 'click', ref: '3' }).ok, false);
  assert.equal(Logic.validateAction({ a: 'type', ref: 1, text: 'x', submit: 'true' }).ok, false);
  assert.equal(Logic.validateAction({ a: 'type', ref: 1, text: 'x', submit: true }).ok, true);
  assert.match(content, /Enter XOR requestSubmit/);
  assert.match(panel, /destination: destRaw \? Logic\.redactDestination/);
  assert.match(panel, /পেছনে যাওয়া যায়নি/, 'honest goBack');
  assert.match(panel, /Block করা সাইটে পৌঁছেছে/, 'back landing Block check');
});

/* P0 leakage */
test('leakage: Bengali digits, dotted card, split code, URL paths, schemes, file, username', () => {
  assert.ok(!Logic.redactDigits('কোড ৪৮৩৯২০').includes('৪৮৩৯২০'));
  assert.ok(!Logic.redactSensitiveText('কোড ৪৮৩৯').includes('৪৮৩৯'));
  assert.ok(!Logic.redactDigits('card 4242.4242.4242.4242').includes('4242'));
  assert.ok(!Logic.redactSensitiveText('code 48-39').includes('48-39'));
  assert.ok(!Logic.redactDigits('48-39', { secretContext: true }).includes('48'));
  assert.equal(Logic.redactUrl('https://x.com/otp/4839'), 'https://x.com/otp/[hidden]');
  assert.equal(Logic.redactUrl('https://x.com/reset/abc123token'), 'https://x.com/reset/[hidden]');
  assert.ok(!Logic.redactUrl('https://x.com/users/someone@example.com').includes('someone'));
  assert.equal(Logic.redactUrl('mailto:someone@example.com'), 'mailto:[hidden]');
  assert.equal(Logic.redactUrl('javascript:alert(1)'), 'javascript:[hidden]');
  assert.ok(Logic.redactUrl('data:text/html;base64,AAAA').startsWith('data:[hidden]'));
  const text = Logic.formatSnapshot({
    url: 'https://x.com/', title: 'Your code 4839',
    elements: [
      { ref: 1, role: 'textbox', tag: 'input', type: 'file', label: 'Upload', value: 'C:\\secret.pdf' },
      { ref: 2, role: 'textbox', tag: 'input', type: 'text', label: 'Username',
        value: 'farid123', formContext: { id: 'login-form', action: '/login' } },
      { ref: 3, role: 'textbox', tag: 'input', type: 'text', label: 'Code 4839', value: '4839' },
    ],
    iframes: [{ src: 'https://x.com/otp', title: 'OTP 4839', crossOrigin: true }],
  });
  for (const leak of ['secret.pdf', 'farid123', '4839']) assert.ok(!text.includes(leak), leak + ' in ' + text);
  assert.equal(Logic.redactDestination('https://x.com/pay?token=abc&id=9', 'https://a.com/'),
    'https://x.com/pay?token=[hidden]&id=[hidden]');
});

/* P1 fingerprint/visibility/badges/domHash */
test('fingerprint form-action identity + row context; visibility; badges; domHash', () => {
  const a = Logic.fingerprint({ role: 'button', label: 'Delete', formContext: { action: '/x?t=1' } });
  const b = Logic.fingerprint({ role: 'button', label: 'Delete', formContext: { action: '/x?t=2' } });
  assert.notEqual(a, b, 'unredacted form action identity hash');
  assert.notEqual(
    Logic.fingerprint({ role: 'button', label: 'Delete', ancestorContext: 'Row A' }),
    Logic.fingerprint({ role: 'button', label: 'Delete', ancestorContext: 'Row B' }));
  for (const pat of [/node\.inert/, /pointerEvents === 'none'/, /clipPath/, /scale/]) {
    assert.match(content, pat);
  }
  assert.match(content, /Final gates after the press effect/);
  assert.match(content, /Focus, then revalidate/);
  assert.match(content, /Revalidate the scroll target after the glide/);
  assert.match(content, /white-space:nowrap/);
  assert.match(content, /Fresh rects at draw time/);
  assert.match(content, /function sampledHash/);
  assert.deepEqual(Logic.badgePositions(
    [{ ref: 1, rect: { left: 395, top: 10, width: 5, height: 5 } }],
    { width: 400, height: 800 }), [], 'badge hidden rather than wrapped at edge');
});

/* P1 lanes/host/CI/failover */
test('redirect error, legacy binding, captured expiry/reuse, host access, CI gate', () => {
  assert.match(panel, /redirect: 'error'/);
  const legacyCustom = Logic.migrateLegacyLane(
    { id: 'custom', baseUrl: 'https://api.example.com/v1', model: 'm', key: 'key12345' });
  assert.equal(legacyCustom.keyOrigin, undefined);
  assert.equal(Logic.laneUsable({ ...legacyCustom }, Date.now()), false);
  const legacyPreset = Logic.migrateLegacyLane(
    { id: 'groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'm', key: 'key12345' });
  assert.equal(legacyPreset.keyOrigin, 'https://api.groq.com');
  const tabs = [{ id: 1, url: 'https://a.com/', title: 'A' }, { id: 2, url: 'https://b.com/', title: 'B' }];
  assert.notEqual(Logic.choosePinnedTab({
    captured: { id: 1, url: 'https://a.com/', at: 0 }, tabs, now: 16 * 60 * 1000
  }).source, 'captured', 'expired capture rejected');
  assert.notEqual(Logic.choosePinnedTab({
    captured: { id: 1, url: 'https://old.com/', at: Date.now() }, tabs
  }).source, 'captured', 'tab reuse origin mismatch rejected');
  assert.match(panel, /\.catch\(function \(\) \{ return false; \}\)/, 'ensureHostAccess catch false');
  assert.ok(!ci.includes('grep -RIn'), 'CI secret gate never prints matched lines');
  assert.match(ci, /grep -Rq/);
  assert.match(ci, /pinned to full commit SHAs/, 'action pinning note');
  assert.match(panel, /res\.deadline \|\| Date\.now\(\) >= deadline\) return \{ ok: false, error: 'deadline' \}/,
    'deadline abort before cooldown');
  assert.match(panel, /clearKeyCooldown\(state\.cooldowns, bound, k\)/, 'key fix clears cooldown');
  assert.match(panel, /reason: 'no-receiver'/);
  assert.match(background, /Expired captures are dropped/);
});

/* Bulk keys */
test('bulk keys parse/dedupe/mask/rotation/cooldown identity', () => {
  assert.deepEqual(Logic.parseBulkKeys('key-one-123, key-two-456\nkey-one-123; key-three-789'),
    ['key-one-123', 'key-two-456', 'key-three-789']);
  assert.deepEqual(Logic.parseBulkKeys('short, also-short'), ['also-short']);
  assert.deepEqual(Logic.maskKeys(['abcdefgh1234']), ['••••1234']);
  const laneA = { id: 'gemini', name: 'Gemini', baseUrl: 'https://g.example/v1', model: 'm',
    keys: ['key-a-1111', 'key-a-2222'], keyOrigin: 'https://g.example' };
  const laneB = { id: 'groq', name: 'Groq', baseUrl: 'https://q.example/v1', model: 'm',
    keys: ['key-b-3333'], keyOrigin: 'https://q.example' };
  let order = Logic.laneKeyOrder([laneA, laneB], 1000, {});
  assert.deepEqual(order.map(e => e.key), ['key-a-1111', 'key-a-2222', 'key-b-3333']);
  const cooldowns = {};
  Logic.applyKeyCooldown(cooldowns, laneA, 'key-a-1111', 429, 1000);
  order = Logic.laneKeyOrder([laneA, laneB], 2000, cooldowns);
  assert.deepEqual(order.map(e => e.key), ['key-a-2222', 'key-b-3333'],
    '429 cools one key, next key then provider');
  assert.ok(!Object.keys(cooldowns).join(' ').includes('key-a-1111'),
    'cooldown identity is a hash, not the value');
  assert.match(panel, /সব চাবি পরীক্ষা করুন/);
  assert.match(panel, /\/models'/);
  assert.match(panel, /চাবি মুছুন/);
  assert.ok(!panel.includes("field('API চাবি', 'key', 'password'"), 'no prefilled key field');
});

/* Speed/accuracy */
test('tier0 local commands, diff snapshot, viewport-first, route cache, timing', () => {
  assert.deepEqual(Logic.parseLocalCommand('নিচে স্ক্রল করো'), { a: 'scroll', dir: 'down', local: true });
  assert.equal(Logic.parseLocalCommand('scroll up').dir, 'up');
  assert.equal(Logic.parseLocalCommand('পেছনে যাও').a, 'back');
  assert.equal(Logic.parseLocalCommand('থামুন').a, 'stop');
  assert.equal(Logic.parseLocalCommand('open example.com').url, 'https://example.com');
  assert.equal(Logic.parseLocalCommand('youtube খোলো').url, 'https://www.youtube.com');
  assert.ok(Logic.parseLocalCommand('search ঢাকা').url.includes('google.com/search?q='));
  assert.equal(Logic.parseLocalCommand('দামটা খুঁজে বলো আর তুলনা করো'), null);
  const snap = { url: 'https://x.com', title: 'T', excerpt: 'long text',
    elements: [{ ref: 1, role: 'button', label: 'OK', href: '/a' }] };
  const diff = Logic.formatSnapshot(snap, { unchanged: true });
  assert.ok(diff.includes('unchanged') && !diff.includes('long text'));
  assert.deepEqual(Logic.viewportFirst([
    { ref: 1, fold: 'below' }, { ref: 2, fold: 'in' }, { ref: 3, fold: 'above' }
  ]).map(e => e.ref), [2, 1, 3]);
  assert.equal(Logic.isCacheableStep({ a: 'type', text: 'x' }), false);
  assert.equal(Logic.isCacheableStep({ a: 'click', fingerprint: 'f', consequential: true }), false);
  assert.equal(Logic.isCacheableStep({ a: 'click', fingerprint: 'f' }), true);
  assert.equal(Logic.findRouteTarget([{ ref: 1, fingerprint: 'f' }, { ref: 2, fingerprint: 'f' }], 'f'), null);
  assert.equal(Logic.percentile([100, 200, 300, 400], 50), 200);
  assert.deepEqual(Logic.timingSummary([100, 200]), { count: 2, p50: 100, p95: 200 });
  assert.match(panel, /সময়ের হিসাব: ধাপ p50/);
});

/* Lemur Android variant */
test('android manifest: panel-as-tab (no popup), no sidePanel, guarded calls, CI asset', () => {
  const m = androidManifest('1.0.0');
  assert.equal(m.action.default_popup, undefined, 'no popup: action opens panel as tab');
  assert.ok(!m.permissions.includes('sidePanel'));
  assert.equal(m.side_panel, undefined);
  assert.deepEqual(m.permissions, ['tabs', 'scripting', 'storage', 'alarms']);
  assert.deepEqual(m.host_permissions, ['<all_urls>']);
  assert.match(background, /api\.sidePanel && typeof api\.sidePanel\.open === 'function'/);
  assert.match(ci, /browser-agent-extension-android-lemur-v1\.0\./);
  assert.match(ci, /SHA256SUMS\.txt/);
  const readme = read('README.md');
  for (const w of ['Lemur', 'Quetta', 'Kiwi', 'Developer mode', 'phone proof owed']) {
    assert.ok(readme.includes(w), w);
  }
});

/* Docs/professional */
test('docs: summaries, license, checklist, privacy, professional files', () => {
  const listing = read('docs/listing-text.md');
  const summaries = [...listing.matchAll(/^> (.+)$/gm)].map(m => m[1])
    .filter(x => x.startsWith('AI browser') || x.startsWith('AI ব্রাউজার'));
  assert.equal(summaries.length, 2);
  for (const s of summaries) assert.ok(s.length <= 250, s.length + ' ' + s);
  assert.match(read('LICENSE'), /Copyright \(c\) 2026 faridahmed6682-bussiness/);
  const checklist = read('docs/repo-setup-checklist.md');
  assert.match(checklist, /License: MIT/);
  assert.match(checklist, /Release title: `Browser Agent v1\.0\./);
  assert.match(checklist, /Bulk keys:/);
  const privacy = read('docs/privacy-policy.md');
  for (const w of ['below-fold', 'select/dropdown', 'iframe', 'tab capture persistence', 'telemetry']) {
    assert.ok(privacy.includes(w), w);
  }
  const readme = read('README.md');
  for (const w of ['img.shields.io', 'সব চাবি পরীক্ষা করুন', 'Submit সতর্কতা',
    '০.২–০.৫', 'গ্যারান্টি নেই', 'telemetry']) {
    assert.ok(readme.includes(w), w);
  }
  for (const f of ['CHANGELOG.md', 'CONTRIBUTING.md', 'SECURITY.md',
    '.github/ISSUE_TEMPLATE/bug_report.md', '.github/ISSUE_TEMPLATE/feature_request.md',
    '.github/PULL_REQUEST_TEMPLATE.md', 'docs/screenshots/README.md', 'docs/store-listing.md']) {
    assert.ok(existsSync(new URL('../' + f, import.meta.url)), f);
  }
  assert.match(read('docs/screenshots/README.md'), /no fake screenshots/);
  assert.match(html, /aria-label="কাজ থামুন"/);
  assert.match(css, /prefers-color-scheme: dark/);
  assert.match(read('docs/reviewer-notes.md'), /reads nothing/);
  assert.match(read('docs/amo-signing-prep.md'), /exact published zip/);
  assert.match(read('docs/install-guide.md'), /আগে পেজ, তারপর এক্সটেনশন/);
});
