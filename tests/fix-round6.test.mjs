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
const labelFor = (labelledControl, o = {}) =>
  ({ tag: 'label', type: '', label: 'Go', labelledControl, ...o });

/* 1. Labelled control, real DOM shape: the control's OWN
 * text/value/aria (not the outer label's innocent text) captured
 * untruncated as labelFull, plus its formContext/contextText;
 * a label into an OTP/payment form is gated. */
test('content shape: labelled own labelFull + formContext/contextText', () => {
  assert.match(content, /function ownTextOf\(el\)/);
  assert.match(content, /function ownLabelOf\(el\)/);
  /* Button/submit/reset/image value is a label; text values never read. */
  assert.match(content, /button\|submit\|reset\|image/);
  assert.match(content, /tag === 'input' \|\| tag === 'textarea'\) return ''/);
  assert.match(content, /labelFull: Logic\.cleanText\(controlOwnLabel, 10000\)/);
  assert.doesNotMatch(content, /label: Logic\.cleanText\(labelOf\(control\), 120\)/);
  assert.match(content, /contextText: contextTextOf\(control\)/);
  assert.match(content, /formContext: formContextOf\(control\)/);
  /* Direct button describe also folds its own text into labelFull. */
  assert.match(content, /var ownText = ownTextOf\(el\)/);
});

test('labelled long own label + OTP/payment form label gated', () => {
  const longPay = 'Please review everything carefully '.repeat(8) + 'Pay now';
  const d = click(labelFor({ tag: 'button', type: 'button', label: 'Go', labelFull: longPay }));
  assert.equal(d.confirm, true);
  assert.equal(d.reason, 'payment-or-delete');
  /* OTP form: labelled bland input is secret and pauses. */
  const otpLabel = labelFor({ tag: 'input', type: 'text', label: 'Enter', name: 'x',
    formContext: { id: 'f', label: 'OTP', action: '/x' } });
  assert.equal(Logic.isSecretElement(otpLabel), true);
  assert.equal(Logic.classifySafety({ elements: [otpLabel] }).pause, true);
  /* OTP form contextText on the labelled control counts too. */
  assert.equal(Logic.isSecretElement(labelFor(
    { tag: 'input', type: 'text', label: 'Enter', contextText: 'Verification code' })), true);
  /* Payment form: labelled Continue button confirms in Allow. */
  for (const formContext of [
    { id: 'f', label: 'Payment', action: '/safe' },
    { id: 'paymentForm', action: '/safe' },
    { id: 'f', action: '/payment' },
  ]) {
    const pd = click(labelFor({ tag: 'button', type: 'button', label: 'Continue', formContext }));
    assert.equal(pd.confirm, true, JSON.stringify(formContext));
    assert.equal(pd.reason, 'payment-or-delete', JSON.stringify(formContext));
  }
  /* OTP/verify form: labelled Continue button is auth in Allow. */
  const ad = click(labelFor({ tag: 'button', type: 'button', label: 'Continue',
    formContext: { id: 'f', label: 'OTP', action: '/x' } }));
  assert.equal(ad.confirm, true);
  assert.equal(ad.reason, 'auth');
  /* Innocent labelled button in a safe form stays routine. */
  assert.equal(click(labelFor({ tag: 'button', type: 'button', label: 'Continue',
    formContext: { id: 'f', label: 'Profile', action: '/safe' } })).confirm, false);
  /* Labelled submit in a target=_blank form opens a new tab. */
  assert.equal(click(labelFor({ tag: 'button', type: 'submit', label: 'Go',
    formContext: { action: '/safe', target: '_blank' } })).reason, 'new-tab');
});

/* 2. Stated secret: English dash, extra colon words, is -> / > / :: */
test('stated secret dash/colon/is-punctuation forms', () => {
  for (const [s, leak] of [
    ['password - hunter2x', 'hunter2x'], ['pwd - hunter2x', 'hunter2x'],
    ['token - abc12345x', 'abc12345x'], ['otp - abc123', 'abc123'],
    ['secret - hunter2x', 'hunter2x'], ['api key - hunter2x', 'hunter2x'],
    ['api-key — hunter2x', 'hunter2x'], ['passcode - abc123', 'abc123'],
    ['passphrase – hunter2x', 'hunter2x'], ['mpin - abc123', 'abc123'],
    ['verification - abc123', 'abc123'], ['recovery - hunter2x', 'hunter2x'],
    ['password - "correct horse"', 'correct'],
    ['mpin: hunter2x', 'hunter2x'], ['verification: hunter2x', 'hunter2x'],
    ['recovery: hunter2x', 'hunter2x'], ['one-time: hunter2x', 'hunter2x'],
    ['one time code: hunter2x', 'hunter2x'], ['গোপন: hunter2x', 'hunter2x'],
    ['গোপন কোড: hunter2x', 'hunter2x'],
    ['password is -> hunter2x', 'hunter2x'],
    ['password is > hunter2x', 'hunter2x'],
    ['password is :: hunter2x', 'hunter2x'],
    ['token is -> abc12345x', 'abc12345x'],
    ['password is -> "correct horse"', 'correct'],
  ]) assert.ok(!Logic.redactSensitiveText(s).includes(leak), s);
  assert.equal(Logic.redactSensitiveText('password - required'),
    'password - required');
  assert.equal(Logic.redactSensitiveText('password-protected page'),
    'password-protected page');
  assert.equal(Logic.redactSensitiveText('token - expired'), 'token - expired');
  assert.equal(Logic.redactSensitiveText('password is required'),
    'password is required');
});

/* 3. CAPTCHA identifier + phrase forms */
test('captcha: not_robot/not-robot, verifyHuman, human phrases, Bengali না', () => {
  for (const el of [
    { tag: 'input', type: 'checkbox', label: 'Agree', id: 'not_robot' },
    { tag: 'input', type: 'checkbox', label: 'Agree', id: 'not-robot' },
    { tag: 'input', type: 'checkbox', label: 'Agree', name: 'not_robot' },
    { tag: 'input', type: 'checkbox', label: 'Agree', name: 'verifyHuman' },
    { tag: 'input', type: 'checkbox', label: 'Agree', name: 'humanVerify' },
    { tag: 'input', type: 'checkbox', label: 'Agree', className: 'verify-human' },
    { tag: 'input', type: 'checkbox', label: 'Confirm you are human' },
    { tag: 'input', type: 'checkbox', label: 'Are you human' },
    { tag: 'input', type: 'checkbox', label: 'Verify human' },
    { tag: 'input', type: 'checkbox', label: 'Not robot' },
    { tag: 'input', type: 'checkbox', label: "I'm not robot" },
    { tag: 'input', type: 'checkbox', label: 'আমি রোবট না' },
    labelFor({ tag: 'input', type: 'checkbox', id: 'not_robot' }),
    labelFor({ tag: 'input', type: 'checkbox', labelFull: 'Confirm you are human' }),
  ]) {
    const s = Logic.classifySafety({ elements: [el] });
    assert.equal(s.pause, true, JSON.stringify(el));
    assert.ok(s.reasons.includes('captcha'), JSON.stringify(el));
  }
  for (const sig of [{ id: 'not_robot' }, { name: 'verifyHuman' },
                     { className: 'human-verify' }]) {
    assert.equal(Logic.classifySafety({ elements: [],
      captchaElements: [sig] }).pause, true, JSON.stringify(sig));
  }
  assert.equal(Logic.classifySafety({ elements: [
    { tag: 'input', type: 'checkbox', label: 'Human resources' }] }).pause, false);
  /* Content selector captures the widget forms. */
  assert.match(content, /\[id\*="not-robot" i\]/);
  assert.match(content, /\[name\*="not_robot" i\]/);
  assert.match(content, /\[class\*="verifyhuman" i\]/);
  assert.match(content, /\[id\*="humanverify" i\]/);
});

/* 4. Verify your/the code; bare verify name/id/class/aria/placeholder */
test('secret: Verify your/the code, bare verify signals', () => {
  for (const el of [
    inp({ label: 'Verify your code' }), inp({ label: 'Verify the code' }),
    inp({ label: 'Verify your number' }), inp({ name: 'verifyYourCode' }),
    inp({ id: 'verify-the-code' }), inp({ className: 'verify-your-code' }),
    inp({ name: 'verify' }), inp({ id: 'verify' }),
    inp({ className: 'field verify' }), inp({ className: 'verify' }),
    inp({ ariaLabel: 'Verify' }), inp({ ariaLabel: 'Verify:' }),
    inp({ placeholder: 'Verify' }), inp({ label: 'Verify' }),
  ]) assert.equal(Logic.isSecretElement(el), true, JSON.stringify(el));
  assert.equal(Logic.isSecretElement(inp({ label: 'Coupon code' })), false);
  assert.equal(Logic.isSecretElement(inp({ label: 'Email', name: 'verifyEmail' })), false);
  assert.equal(Logic.isSecretElement(inp({ label: 'Search' })), false);
  const text = Logic.formatSnapshot({ url: 'https://x.com/', title: 'T', elements: [
    { ref: 1, role: 'textbox', tag: 'input', type: 'text', label: 'Verify your code', value: '4839' },
    { ref: 2, role: 'textbox', tag: 'input', type: 'text', label: 'Enter', name: 'verify', value: '9921' },
  ] });
  assert.ok(!text.includes('4839') && !text.includes('9921'), text);
});

/* 5. Query action=pay/delete; type=button payment form; fingerprint */
test('query action=pay/delete gates navigate + click', () => {
  for (const q of ['action=pay', 'action=delete', 'action=PAY',
    'action=pay-now', 'id=1&action=delete', 'action=delete-account']) {
    assert.equal(Logic.hasSensitiveActionQuery('/x?' + q), true, q);
    assert.equal(Logic.confirmationDecision(
      { action: { a: 'navigate', url: 'https://a.com/x?' + q },
        mode: 'allow', origin: 'https://a.com', siteModes: {} }).confirm,
      true, 'navigate ' + q);
    assert.equal(click({ tag: 'a', label: 'Next', href: '/x?' + q }).confirm,
      true, 'click ' + q);
    assert.equal(Logic.isCacheableStep(
      { a: 'navigate', url: 'https://a.com/x?' + q }), false, 'cache ' + q);
  }
  /* Form destinations with the query gate too. */
  assert.equal(click({ tag: 'button', type: 'submit', label: 'Go',
    formActionAttr: '/x?action=pay', hasFormActionAttr: true }).confirm, true);
  assert.equal(Logic.hasSensitiveActionQuery('/x?action=view'), false);
  assert.equal(Logic.hasSensitiveActionQuery('/x?next=pay'), false);
  assert.equal(click({ tag: 'a', label: 'Next', href: '/x?action=view' }).confirm, false);
  assert.equal(Logic.confirmationDecision(
    { action: { a: 'navigate', url: 'https://a.com/products' },
      mode: 'allow', origin: 'https://a.com', siteModes: {} }).confirm, false);
});

test('type=button in payment form confirms in Allow', () => {
  for (const formContext of [
    { id: 'f', action: '/payment' }, { id: 'f', action: '/checkout' },
    { id: 'f', label: 'Payment', action: '/safe' },
    { id: 'paymentForm', action: '/safe' },
  ]) {
    const d = click({ tag: 'button', type: 'button', label: 'Continue', formContext });
    assert.equal(d.confirm, true, JSON.stringify(formContext));
    assert.equal(d.reason, 'payment-or-delete', JSON.stringify(formContext));
    assert.equal(Logic.isPaymentOrDeleteElement(
      { tag: 'button', type: 'button', label: 'Continue', formContext }), true);
  }
  assert.equal(click({ tag: 'button', type: 'button', label: 'Continue',
    formContext: { id: 'f', action: '/safe' } }).confirm, false);
  /* A safe formaction still overrides a sensitive form action. */
  assert.equal(click({ tag: 'button', type: 'submit', label: 'Go',
    formActionAttr: '/safe', hasFormActionAttr: true,
    formContext: { action: '/delete-account' } }).confirm, false);
});

test('fingerprint: form target + classification class tokens', () => {
  const fp = (o) => Logic.fingerprint({ role: 'button', label: 'Go', ...o });
  assert.notEqual(fp({ formContext: { target: '_blank' } }),
    fp({ formContext: { target: '_self' } }));
  assert.notEqual(fp({ className: 'delete-btn' }), fp({ className: 'next-btn' }));
  assert.notEqual(fp({ className: 'btn verify-code' }), fp({ className: 'btn' }));
  assert.equal(fp({ className: 'a b' }), fp({ className: 'b a' }),
    'class token order is not identity');
  const lab = (o) => Logic.fingerprint(labelFor(
    { tag: 'button', type: 'button', label: 'Go', ...o }));
  assert.notEqual(lab({ className: 'delete-btn' }), lab({ className: 'next-btn' }));
  assert.notEqual(lab({ formContext: { target: '_blank' } }),
    lab({ formContext: { target: '_self' } }));
  assert.notEqual(lab({ formContext: { label: 'Payment' } }),
    lab({ formContext: { label: 'Profile' } }));
});

/* 6. Split-code separators: em/en dash ; ~ * # + = */
test('split codes: em/en dash and ; ~ * # + = separators', () => {
  for (const s of ['code 48—39', 'code 48–39', 'code 48;39', 'code 48~39',
    'code 48*39', 'code 48#39', 'code 48+39', 'code 48=39',
    'code 4—8—3—9', 'otp 48;39']) {
    const out = Logic.redactSensitiveText(s);
    assert.ok(!/[4839]/.test(out), s + ' -> ' + out);
  }
  for (const s of ['48—39', '48–39', '48;39', '48~39', '48*39',
    '48#39', '48+39', '48=39']) {
    assert.ok(!/[4839]/.test(
      Logic.redactDigits(s, { secretContext: true })), s);
  }
  /* Em/en dash join like a hyphen even without a secret context. */
  assert.ok(!Logic.redactDigits('48—39—20').includes('48'));
  assert.ok(!Logic.redactDigits('48–39–20').includes('48'));
  /* Ordinary time / price / year survive. */
  assert.equal(Logic.redactSensitiveText('time 12:30, দাম 1,000 টাকা, 2026 সাল'),
    'time 12:30, দাম 1,000 টাকা, 2026 সাল');
});
