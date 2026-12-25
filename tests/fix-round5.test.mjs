import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const Logic = createRequire(import.meta.url)('../src/logic.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const content = read('src/content.js');
const inp = (o) => ({ tag: 'input', type: 'text', label: 'Enter', ...o });
const base = { origin: 'https://a.com', currentUrl: 'https://a.com/page', siteModes: {} };
const click = (target, mode = 'allow') => Logic.confirmationDecision(
  { action: { a: 'click', ref: 1 }, target, mode, ...base });
const labelFor = (labelledControl, o = {}) => ({ tag: 'label', type: '', label: 'Go', labelledControl, ...o });

/* 1. Labelled control: payment/delete/auth gate on the labelled
 * control's label/id/name, label->button formaction, fingerprint. */
test('labelled payment/delete/auth confirm even in Allow, innocent label', () => {
  for (const labelled of [
    { tag: 'button', type: 'button', label: 'Pay now' },
    { tag: 'button', type: 'button', label: 'Delete account' },
    { tag: 'button', type: 'button', label: 'Cancel subscription' },
    { tag: 'button', type: 'button', label: 'Send money' },
    { tag: 'button', type: 'button', label: 'Go', id: 'deleteBtn' },
    { tag: 'button', type: 'button', label: 'Go', name: 'pay_now' },
    { tag: 'button', type: 'button', label: 'Go', className: 'delete-btn' },
    { tag: 'button', type: 'button', label: 'Go', ariaLabel: 'Delete' },
  ]) {
    const d = click(labelFor(labelled));
    assert.equal(d.confirm, true, JSON.stringify(labelled));
    assert.equal(d.reason, 'payment-or-delete', JSON.stringify(labelled));
    assert.equal(Logic.isPaymentOrDeleteElement(labelFor(labelled)), true);
  }
  for (const labelled of [
    { tag: 'button', type: 'button', label: 'Log in' },
    { tag: 'button', type: 'button', label: 'Verify' },
    { tag: 'button', type: 'button', label: 'Go', id: 'loginBtn' },
    { tag: 'button', type: 'button', label: 'Go', name: 'sign_in' },
    { tag: 'button', type: 'button', label: 'লগ ইন' },
  ]) {
    const d = click(labelFor(labelled));
    assert.equal(d.confirm, true, JSON.stringify(labelled));
    assert.equal(d.reason, 'auth', JSON.stringify(labelled));
    assert.equal(Logic.isAuthElement(labelFor(labelled)), true);
  }
  /* Innocent labelled button stays routine in Allow. */
  assert.equal(click(labelFor(
    { tag: 'button', type: 'button', label: 'Next', id: 'nextBtn' })).confirm, false);
});

test('label -> button formaction gated (submit, no-type, type=button)', () => {
  for (const labelled of [
    { tag: 'button', type: 'submit', label: 'Go', formActionAttr: '/pay-now', hasFormActionAttr: true, formAction: '/safe' },
    { tag: 'button', type: '', label: 'Go', formActionAttr: '/delete-account', hasFormActionAttr: true, formAction: '/safe' },
    { tag: 'button', type: 'button', label: 'Go', formActionAttr: '/buy-now', hasFormActionAttr: true },
    { tag: 'input', type: 'button', label: 'Go', formActionAttr: 'https://other.com/x', hasFormActionAttr: true },
  ]) {
    assert.equal(Logic.clickDestination(labelFor(labelled)), labelled.formActionAttr);
    assert.equal(click(labelFor(labelled)).confirm, true, JSON.stringify(labelled));
  }
  /* Safe labelled formaction overrides a sensitive form action. */
  const safe = labelFor({ tag: 'button', type: 'submit', label: 'Go',
    formActionAttr: '/safe', hasFormActionAttr: true, formAction: '/delete-account' });
  assert.equal(Logic.clickDestination(safe), '/safe');
  assert.equal(click(safe).confirm, false, 'actual destination is safe');
  /* Labelled formtarget=_blank confirms as new-tab. */
  const blank = labelFor({ tag: 'button', type: 'submit', label: 'Go',
    formAction: '/safe', formTargetAttr: '_blank' });
  assert.equal(click(blank).reason, 'new-tab');
  assert.match(content, /formTargetAttr: control\.getAttribute/);
  assert.match(content, /ariaLabel: control\.getAttribute/);
});

test('fingerprint: labelled id/name/label + formTargetAttr', () => {
  const fp = (o) => Logic.fingerprint({ role: 'label', label: 'Go', ...o });
  const btn = (o) => ({ labelledControl: { tag: 'button', type: 'button', label: 'Go', ...o } });
  assert.notEqual(fp(btn({ id: 'a' })), fp(btn({ id: 'b' })));
  assert.notEqual(fp(btn({ name: 'a' })), fp(btn({ name: 'b' })));
  assert.notEqual(fp(btn({ label: 'Pay now' })), fp(btn({ label: 'Next' })));
  assert.notEqual(fp(btn({ ariaLabel: 'Pay' })), fp(btn({ ariaLabel: 'Next' })));
  assert.notEqual(fp(btn({ formTargetAttr: '_blank' })), fp(btn({ formTargetAttr: '_self' })));
  assert.notEqual(fp({ formTargetAttr: '_blank' }), fp({ formTargetAttr: '_self' }));
  assert.notEqual(fp({ targetAttr: '_blank' }), fp({ targetAttr: '_self' }));
});

/* 2. Stated secret punctuation / Bengali / pwd/passwd */
test('stated secret: is: / is - / পাসওয়ার্ড: / টোকেন: / pwd/passwd is', () => {
  for (const [s, leak] of [
    ['password is: hunter2x', 'hunter2x'],
    ['password is - hunter2x', 'hunter2x'],
    ['password is — hunter2x', 'hunter2x'],
    ['password is: "correct horse"', 'correct'],
    ['my pwd is hunter2x', 'hunter2x'],
    ['passwd is hunter2x', 'hunter2x'],
    ['passwd is: hunter2x', 'hunter2x'],
    ['pwd: hunter2x', 'hunter2x'],
    ['পাসওয়ার্ড: hunter2x', 'hunter2x'],
    ['পাসওয়ার্ড হলো: hunter2x', 'hunter2x'],
    ['পাসওয়ার্ড - hunter2x', 'hunter2x'],
    ['টোকেন: tokvalue99', 'tokvalue99'],
    ['টোকেন হলো tokvalue99', 'tokvalue99'],
    ['কোড: 4839', '4839'],
  ]) assert.ok(!Logic.redactSensitiveText(s).includes(leak), s);
  assert.equal(Logic.redactSensitiveText('password is required'),
    'password is required');
  assert.equal(Logic.redactSensitiveText('password is: required'),
    'password is: required');
  const msgs = Logic.buildMessages({ goal: 'পাসওয়ার্ড: hunter2x দিয়ে লগইন করো',
    snapshotText: 'Elements:' });
  assert.ok(!JSON.stringify(msgs).includes('hunter2x'));
});

/* 3. Verify code/number, verifyCode secret */
test('secret: Verify code/number, verifyCode name/id/class', () => {
  for (const el of [
    inp({ label: 'Verify code' }), inp({ label: 'Verify number' }),
    inp({ label: 'Verify no.' }), inp({ label: 'verify-code' }),
    inp({ name: 'verifyCode' }), inp({ id: 'verifyCode' }),
    inp({ name: 'verify_number' }), inp({ id: 'verify-number' }),
    inp({ className: 'verify-code' }), inp({ placeholder: 'Verify code', label: '' }),
    inp({ label: 'Enter', contextText: 'Verify code' }),
  ]) assert.equal(Logic.isSecretElement(el), true, JSON.stringify(el));
  assert.equal(Logic.isSecretElement(inp({ label: 'Coupon code' })), false);
  assert.equal(Logic.isSecretElement(inp({ label: 'Search' })), false);
  const text = Logic.formatSnapshot({ url: 'https://x.com/', title: 'T', elements: [
    { ref: 1, role: 'textbox', tag: 'input', type: 'text', label: 'Verify code', value: '4839' },
    { ref: 2, role: 'textbox', tag: 'input', type: 'text', label: 'Enter', name: 'verifyCode', value: '9921' },
  ] });
  assert.ok(!text.includes('4839') && !text.includes('9921'), text);
  assert.ok(!Logic.redactSensitiveText('verify code 4839').includes('4839'));
});

/* 4. CAPTCHA human/robot checkbox, name/id notRobot/robot-check */
test('captcha: Verify you are human / I am human / notRobot / robot-check', () => {
  for (const el of [
    { tag: 'input', type: 'checkbox', label: 'Verify you are human' },
    { tag: 'input', type: 'checkbox', label: "Verify you're human" },
    { tag: 'input', type: 'checkbox', label: 'I am human' },
    { tag: 'input', type: 'checkbox', label: "I'm human" },
    { tag: 'input', type: 'checkbox', label: '', name: 'notRobot' },
    { tag: 'input', type: 'checkbox', label: '', id: 'robot-check' },
    { tag: 'input', type: 'checkbox', label: 'Agree', id: 'robotCheck' },
    { tag: 'input', type: 'checkbox', label: 'Agree', name: 'isHuman' },
    { tag: 'input', type: 'checkbox', label: 'Agree', className: 'robot-check' },
    { tag: 'label', label: 'Agree', labelledControl: { tag: 'input', type: 'checkbox', id: 'notRobot' } },
  ]) {
    const s = Logic.classifySafety({ elements: [el] });
    assert.equal(s.pause, true, JSON.stringify(el));
    assert.ok(s.reasons.includes('captcha'), JSON.stringify(el));
  }
  /* Via captchaElements signals (content selector captures these). */
  for (const sig of [{ name: 'notRobot' }, { id: 'robot-check' },
                     { className: 'human-check' }]) {
    assert.equal(Logic.classifySafety({ elements: [],
      captchaElements: [sig] }).pause, true, JSON.stringify(sig));
  }
  assert.equal(Logic.classifySafety({ elements: [
    { tag: 'input', type: 'checkbox', label: 'I am a subscriber' }] }).pause, false);
  assert.match(content, /\[name\*="notrobot" i\]/);
  assert.match(content, /\[id\*="robot-check" i\]/);
  assert.match(content, /className: typeof el\.className/);
});

/* 5. Sensitive paths click + navigate */
test('sensitive paths: buy-now/send-money/cancel-*/orders/confirm/purchase', () => {
  for (const p of ['/buy-now', '/send-money', '/cancel-subscription',
    '/cancel-order', '/orders/confirm', '/purchase', '/confirm-purchase',
    '/subscription/cancel', '/account/cancel-subscription']) {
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
  assert.equal(Logic.isSensitiveActionPath('/send-message'), false);
  assert.equal(Logic.isSensitiveActionPath('/products'), false);
  assert.equal(click({ tag: 'a', label: 'Next', href: '/products' }).confirm, false);
});

/* Nonblocking: split codes pipe/comma/paren/NBSP/math digits */
test('split codes: pipe/comma/paren/NBSP/math digits', () => {
  for (const s of ['code 48|39', 'code 4|8|3|9', 'code 48,39',
    'code (4)(8)(3)(9)', 'code (48) (39)',
    'code 4\u00a08\u00a03\u00a09', 'code 48\u00a039',
    'code 𝟒𝟖𝟑𝟗', 'code 𝟒-𝟖-𝟑-𝟗', 'code 𝟜𝟪𝟛𝟡']) {
    const out = Logic.redactSensitiveText(s);
    assert.ok(!/[4839𝟒𝟖𝟑𝟗𝟜𝟪𝟛𝟡]/.test(out), s + ' -> ' + out);
  }
  for (const s of ['48|39', '48,39', '(4)(8)(3)(9)', '4\u00a08\u00a03\u00a09', '𝟒𝟖𝟑𝟗']) {
    assert.ok(!/[4839𝟒𝟖𝟑𝟗]/.test(
      Logic.redactDigits(s, { secretContext: true })), s);
  }
  /* 6+ digits split by NBSP/paren/math hide even without context. */
  assert.ok(!Logic.redactDigits('48\u00a039\u00a020').includes('48'));
  assert.ok(!Logic.redactDigits('(4)(8)(3)(9)(2)(0)').includes('4'));
  assert.ok(!Logic.redactDigits('𝟒𝟖𝟑𝟗𝟐𝟎').includes('𝟒'));
  /* Ordinary time / price / year survive. */
  assert.equal(Logic.redactSensitiveText('time 12:30, দাম 1,000 টাকা, 2026 সাল'),
    'time 12:30, দাম 1,000 টাকা, 2026 সাল');
});

test('route cache short token stricter', () => {
  for (const url of ['https://x.com/a/Ab3def', 'https://x.com/a/x9k2m',
    'https://x.com/a/ab-12', 'https://x.com/orders/123456',
    'https://x.com/a/9f3ka2']) {
    assert.equal(Logic.isCacheableStep({ a: 'navigate', url }), false, url);
  }
  for (const url of ['https://x.com/products', 'https://x.com/page2',
    'https://x.com/2026/news', 'https://x.com/mp3']) {
    assert.equal(Logic.isCacheableStep({ a: 'navigate', url }), true, url);
  }
});

test('select fingerprint: all-options hash past the 20 shown', () => {
  const sel = (optionsHash, optionsCount) => Logic.fingerprint(
    { role: 'combobox', tag: 'select', label: 'Size',
      options: [{ label: 'M', selected: true }], optionsHash, optionsCount });
  assert.notEqual(sel('aaa', 25), sel('bbb', 25),
    'option past the cap changed');
  assert.notEqual(sel('aaa', 25), sel('aaa', 26));
  const snap = (optionsHash) => ({ url: 'https://x.com/', title: 'T', elements: [
    { ref: 1, fingerprint: 'f', optionsHash,
      options: [{ label: 'M', selected: true }] }] });
  assert.notEqual(Logic.snapshotSignature(snap('aaa')),
    Logic.snapshotSignature(snap('bbb')));
  assert.match(content, /oi < el\.options\.length/);
  assert.match(content, /info\.optionsHash = optionsHash/);
  assert.match(content, /info\.optionsCount = el\.options\.length/);
});
