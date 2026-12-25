import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const Logic = createRequire(import.meta.url)('../src/logic.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const panel = read('src/panel.js');
const content = read('src/content.js');
const background = read('src/background.js');
const inp = (o) => ({ tag: 'input', type: 'text', label: 'Enter', ...o });
const base = { origin: 'https://a.com', currentUrl: 'https://a.com/page', siteModes: {} };
const click = (target, mode = 'allow') => Logic.confirmationDecision(
  { action: { a: 'click', ref: 1 }, target, mode, ...base });
const typeSubmit = (target, mode = 'allow') => Logic.confirmationDecision(
  { action: { a: 'type', ref: 1, text: 'x', submit: true }, target, mode, ...base });

/* 1. Formaction: gate the ACTUAL destination */
test('click: own formaction || form action, never default submitter', () => {
  const form = { action: '/safe', defaultSubmitAction: 'https://other.com/pay',
    defaultSubmitHasFormAction: true };
  /* Non-default submit, no own formaction: goes to form action. */
  const nonDefault = { tag: 'button', type: 'submit', label: 'Go', formContext: form };
  assert.equal(Logic.clickDestination(nonDefault), '/safe');
  assert.notEqual(click(nonDefault).reason, 'cross-origin');
  /* Own formaction wins over a sensitive form action. */
  const ownSafe = { tag: 'button', type: 'submit', label: 'Go',
    formActionAttr: '/safe', hasFormActionAttr: true,
    formContext: { action: '/delete-account' } };
  assert.equal(Logic.clickDestination(ownSafe), '/safe');
  assert.equal(click(ownSafe).confirm, false, 'actual destination is safe');
  /* Own formaction to a sensitive path confirms even in Allow. */
  const ownBad = { ...ownSafe, formActionAttr: '/delete-account',
    formContext: { action: '/safe' } };
  assert.equal(click(ownBad).reason, 'sensitive-path');
  /* Empty formaction attribute submits to the page URL, not form action. */
  assert.equal(Logic.clickDestination({ tag: 'button', type: 'submit', label: 'Go',
    formActionAttr: '', hasFormActionAttr: true,
    formContext: { action: 'https://other.com/x' } }), '');
  /* <button> with no type is a submit button. */
  assert.equal(Logic.clickDestination({ tag: 'button', label: 'Go',
    formContext: { action: '/form-action' } }), '/form-action');
});

test('label[for] non-default submit gated on labelled destination', () => {
  const label = { tag: 'label', type: '', label: 'Go',
    labelledControl: { tag: 'button', type: 'submit',
      formActionAttr: '/pay-now', hasFormActionAttr: true, formAction: '/safe' } };
  assert.equal(Logic.clickDestination(label), '/pay-now');
  assert.equal(click(label).reason, 'sensitive-path');
  const labelForm = { tag: 'label', type: '', label: 'Go',
    labelledControl: { tag: 'input', type: 'submit', formAction: '/transfer-money' } };
  assert.equal(click(labelForm).reason, 'sensitive-path');
  const labelSafe = { tag: 'label', type: '', label: 'Go',
    labelledControl: { tag: 'button', type: 'submit', formAction: '/safe' } };
  assert.equal(click(labelSafe).confirm, false);
  /* Label for a secret field is gated as secret. */
  assert.equal(Logic.isSecretElement({ tag: 'label', label: 'Password',
    labelledControl: { tag: 'input', type: 'password', label: 'Password' } }), true);
  assert.match(content, /info\.labelledControl = \{/);
  assert.match(content, /el\.control \|\|/);
  assert.match(content, /hasFormActionAttr/);
  /* Fingerprint tracks labelled + default-submitter destinations. */
  const fp = (o) => Logic.fingerprint({ role: 'label', label: 'Go', ...o });
  assert.notEqual(
    fp({ labelledControl: { tag: 'button', type: 'submit', formActionAttr: '/a', hasFormActionAttr: true } }),
    fp({ labelledControl: { tag: 'button', type: 'submit', formActionAttr: '/b', hasFormActionAttr: true } }));
  assert.notEqual(
    Logic.fingerprint({ role: 'textbox', label: 'Q', formContext: { action: '/s', defaultSubmitAction: '/a', defaultSubmitHasFormAction: true } }),
    Logic.fingerprint({ role: 'textbox', label: 'Q', formContext: { action: '/s', defaultSubmitAction: '/b', defaultSubmitHasFormAction: true } }));
});

test('type-submit: form action or requestSubmit(defaultSubmitter), gated same', () => {
  const withDefault = inp({ label: 'Q', formContext: { action: '/safe',
    defaultSubmitAction: 'https://other.com/submit', defaultSubmitHasFormAction: true } });
  assert.equal(Logic.submitDestination(withDefault), 'https://other.com/submit');
  /* GET submit to /submit is get-destructive (red), not masked
   * as cross-origin (yellow). */
  assert.equal(typeSubmit(withDefault).reason, 'get-destructive');
  /* Default submitter same-origin: form action elsewhere is irrelevant. */
  const safeDefault = inp({ label: 'Q', formContext: {
    action: 'https://other.com/submit',
    defaultSubmitAction: '/safe', defaultSubmitHasFormAction: true } });
  assert.equal(Logic.submitDestination(safeDefault), '/safe');
  assert.notEqual(typeSubmit(safeDefault).reason, 'cross-origin');
  /* Disabled default submitter: plain requestSubmit -> form action. */
  const disabled = inp({ label: 'Q', formContext: { action: '/form-action',
    defaultSubmitAction: 'https://other.com/x', defaultSubmitHasFormAction: true,
    defaultSubmitDisabled: true } });
  assert.equal(Logic.submitDestination(disabled), '/form-action');
  /* No default submitter: form action. */
  assert.equal(Logic.submitDestination(inp({ label: 'Q',
    formContext: { action: '/only' } })), '/only');
  assert.equal(Logic.actualDestination({ a: 'type', submit: true }, withDefault),
    'https://other.com/submit');
  assert.match(content, /form\.requestSubmit\(defaultSubmitter\)/);
  assert.match(content, /defaultSubmitHasFormAction/);
  assert.match(content, /defaultSubmitDisabled/);
  assert.match(panel, /Logic\.actualDestination\(action, target\)/,
    'confirm card shows the actual destination');
});

/* 2. Secret: bare Token / api_token / Verification number */
test('secret: bare Token, token, api_token, Verification number', () => {
  for (const el of [
    inp({ label: 'Token' }), inp({ label: 'token' }),
    inp({ name: 'token', label: 'Enter' }), inp({ id: 'token', label: 'Enter' }),
    inp({ name: 'api_token', label: 'Enter' }), inp({ name: 'apiToken', label: 'Enter' }),
    inp({ label: 'API token' }), inp({ placeholder: 'Token', label: '' }),
    inp({ label: 'Verification number' }), inp({ label: 'Verification no.' }),
    inp({ name: 'verificationNumber', label: 'Enter' }),
    inp({ label: 'টোকেন' }),
  ]) assert.equal(Logic.isSecretElement(el), true, JSON.stringify(el));
  assert.equal(Logic.isSecretElement(inp({ label: 'Search' })), false);
  assert.equal(Logic.isSecretElement(inp({ label: 'Coupon code' })), false);
  const text = Logic.formatSnapshot({ url: 'https://x.com/', title: 'T', elements: [
    { ref: 1, role: 'textbox', tag: 'input', type: 'text', label: 'Token', value: 'tokvalue99' },
    { ref: 2, role: 'textbox', tag: 'input', type: 'text', label: 'Verification number', value: '4839' },
  ] });
  assert.ok(!text.includes('tokvalue99') && !text.includes('4839'), text);
});

/* 3. Leakage: stated in words + split/fullwidth/Devanagari codes */
test('leakage: password/PIN stated in words', () => {
  for (const [s, leak] of [
    ['my password is hunter2x', 'hunter2x'],
    ['PIN is abcd', 'abcd'],
    ['the token is tokvalue99', 'tokvalue99'],
    ['my password is "correct horse"', 'correct'],
    ['পাসওয়ার্ড হলো gopon123', 'gopon123'],
    ['api_token=tokvalue99', 'tokvalue99'],
    ['Token: tokvalue99', 'tokvalue99'],
  ]) assert.ok(!Logic.redactSensitiveText(s).includes(leak), s);
  /* Ordinary sentences keep their last word. */
  assert.equal(Logic.redactSensitiveText('password is required'),
    'password is required');
  assert.equal(Logic.redactSensitiveText('PIN is incorrect'), 'PIN is incorrect');
  const msgs = Logic.buildMessages({ goal: 'my password is hunter2x, log in',
    snapshotText: 'Elements:' });
  assert.ok(!JSON.stringify(msgs).includes('hunter2x'));
});

test('leakage: split 48_39 48:39 [4][8][3][9] zero-width fullwidth Devanagari', () => {
  for (const s of ['code 48_39', 'code 48:39', 'code [4][8][3][9]',
    'code 4\u200b8\u200b3\u200b9', 'code 4\u200c8\u200d3\ufeff9',
    'code ４８３９', 'code ४८३९', 'code ４８-３９']) {
    const out = Logic.redactSensitiveText(s);
    assert.ok(!/[4839４８３９४८३९]/.test(out), s + ' -> ' + out);
  }
  for (const s of ['48_39', '48:39', '[4][8][3][9]', '４８３９', '४८३९']) {
    assert.ok(!/[4839４８３９४८३९]/.test(
      Logic.redactDigits(s, { secretContext: true })), s);
  }
  assert.ok(!Logic.redactDigits('４８３９２０').includes('４'));
  assert.ok(!Logic.redactDigits('४८३९२०').includes('४'));
  /* Ordinary time / price / year survive without secret context. */
  assert.equal(Logic.redactSensitiveText('time 12:30, দাম 500 টাকা, 2026 সাল'),
    'time 12:30, দাম 500 টাকা, 2026 সাল');
});

/* 4. CAPTCHA robot checkbox, cloudflare iframe, scan truncation */
test('captcha: robot checkbox, challenges.cloudflare.com, truncation pauses', () => {
  assert.equal(Logic.classifySafety({ elements: [
    { tag: 'input', type: 'checkbox', label: "I'm not a robot" }] }).pause, true);
  assert.equal(Logic.classifySafety({ elements: [], safetyElements: [
    { tag: 'input', type: 'checkbox', label: 'আমি রোবট নই' }] }).pause, true);
  assert.equal(Logic.classifySafety({ elements: [], iframes: [
    { src: 'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/x',
      title: '' }] }).reasons.includes('captcha'), true);
  const trunc = Logic.classifySafety({ elements: [], iframes: [], iframesTruncated: true });
  assert.equal(trunc.pause, true);
  assert.ok(trunc.reasons.includes('iframe-scan-truncated'));
  assert.equal(Logic.classifySafety({ elements: [],
    captchaTruncated: true }).pause, true);
  assert.equal(Logic.classifySafety({ elements: [
    { tag: 'input', type: 'checkbox', label: 'Subscribe to newsletter' }] }).pause, false);
  assert.match(content, /iframesTruncated = allIframes\.length > 10/);
  assert.match(content, /captchaTruncated = allCaptcha\.length > 10/);
  assert.match(content, /\[role="checkbox"\]/);
});

/* 5. Sensitive hyphen paths, click + navigate */
test('sensitive hyphen paths confirm on click and navigate, even Allow', () => {
  for (const p of ['/order-confirm', '/pay-now', '/transfer-money', '/delete-account',
    '/close-account', '/place-order', '/account/delete-account']) {
    assert.equal(Logic.isSensitiveActionPath(p), true, p);
    assert.equal(click({ tag: 'a', label: 'Next', href: p }).reason,
      'sensitive-path', 'click ' + p);
    assert.equal(Logic.confirmationDecision(
      { action: { a: 'navigate', url: 'https://a.com' + p },
        mode: 'allow', origin: 'https://a.com', siteModes: {} }).reason,
      'sensitive-path', 'navigate ' + p);
    assert.equal(Logic.isCacheableStep({ a: 'navigate', url: 'https://a.com' + p }),
      false, 'route cache ' + p);
  }
  assert.equal(Logic.isSensitiveActionPath('/repay-guide'), false);
  assert.equal(Logic.isSensitiveActionPath('/order-history'), false);
  assert.equal(click({ tag: 'a', label: 'Next', href: '/products' }).confirm, false);
});

/* Minors */
test('minor: Log-in / লগ ইন / পাসওয়ার্ড দেখুন auth confirm', () => {
  for (const label of ['Log-in', 'Sign-in', 'লগ ইন', 'লগ-ইন', 'পাসওয়ার্ড দেখুন']) {
    const d = click({ tag: 'button', type: 'button', label });
    assert.equal(d.confirm, true, label);
    assert.equal(d.reason, 'auth', label);
  }
});

test('minor: select options in fingerprint', () => {
  const sel = (options) => Logic.fingerprint(
    { role: 'combobox', tag: 'select', label: 'Size', options });
  assert.notEqual(sel([{ label: 'M', selected: true }]),
    sel([{ label: 'L', selected: true }]));
  assert.notEqual(sel([{ label: 'M', selected: true, valueHash: 'aaa' }]),
    sel([{ label: 'M', selected: true, valueHash: 'bbb' }]),
    'option value change, same text');
  assert.notEqual(sel([{ label: 'M', selected: true }]),
    sel([{ label: 'M', selected: false }]));
  assert.match(content, /valueHash: Logic\.hashString\(o\.value/);
});

test('minor: post-scroll viewport check', () => {
  const expected = { ref: 1, fingerprint: 'f', snapshotId: 1 };
  assert.deepEqual(Logic.decideRevalidation(expected,
    { snapshotId: 1, connected: true, fingerprint: 'f', visible: true,
      inViewport: false }),
    { decision: 'stale', reason: 'not-in-viewport' });
  assert.equal(Logic.decideRevalidation(expected,
    { snapshotId: 1, connected: true, fingerprint: 'f', visible: true }).decision,
    'ok', 'pre-scroll revalidation does not judge viewport');
  assert.ok((content.match(/requireViewport: true/g) || []).length >= 3);
});

test('minor: route cache no private IP / short token', () => {
  for (const url of ['https://192.168.1.1/admin', 'http://10.0.0.5/a',
    'https://172.16.0.9/a', 'http://localhost:8080/a',
    'https://x.com/a/Ab3dEf7', 'https://x.com/x/9f3ka2',
    'https://x.com/invite/abc123']) {
    assert.equal(Logic.isCacheableStep({ a: 'navigate', url }), false, url);
  }
  assert.equal(Logic.isCacheableStep(
    { a: 'navigate', url: 'https://x.com/products' }), true);
  assert.equal(Logic.isCacheableStep(
    { a: 'navigate', url: 'https://x.com/page2' }), true);
});

test('minor: test-all blocks save/add lane; storageSet failure surfaces', () => {
  assert.match(panel, /চাবি পরীক্ষা চলছে — শেষ হলে সেভ করুন/);
  assert.match(panel, /চাবি পরীক্ষা চলছে — শেষ হলে নতুন লেন যোগ করুন/);
  assert.match(panel, /সেভ করা যায়নি/);
  assert.match(panel, /runtime\.lastError/);
  assert.match(panel, /if \(!saved\) \{ renderLanes\(\); return false; \}/);
});

test('minor: lane ID unique; openAsTab never closes a panel', () => {
  const lanes = Logic.dedupeLaneIds([
    { id: 'lane-1', name: 'A', keys: ['k1'] },
    { id: 'lane-1', name: 'B', keys: ['k2'] },
    { name: 'C', keys: [] },
  ]);
  const ids = lanes.map(l => l.id);
  assert.equal(new Set(ids).size, 3);
  assert.equal(lanes[0].id, 'lane-1', 'first keeps its id');
  assert.deepEqual(lanes[1].keys, ['k2'], 'renamed lane keeps its own keys');
  assert.ok(!ids.includes(Logic.uniqueLaneId(lanes)));
  assert.match(panel, /Logic\.dedupeLaneIds\(state\.lanes\.map/);
  assert.match(panel, /id: Logic\.uniqueLaneId\(state\.lanes\)/);
  assert.ok(!background.includes('tabs.remove'),
    'openAsTab must not close a possibly-running panel');
  assert.match(panel, /কাজ চলছে — শেষ হলে ট্যাবে খুলুন/);
});
