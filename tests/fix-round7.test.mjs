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

/* M1. Stated secret: => :> :-> :: := bare -> > punctuation, extra
 * words (cvv/cvc/totp/2fa/auth/security/backup/secret code,
 * one-time dash), Bengali ওটিপি:/গোপন নম্বর: and Bengali punctuation. */
test('stated secret punctuation + extra words + Bengali', () => {
  for (const [s, leak] of [
    ['password => hunter2x', 'hunter2x'],
    ['password :> hunter2x', 'hunter2x'],
    ['password :-> hunter2x', 'hunter2x'],
    ['password :: hunter2x', 'hunter2x'],
    ['password := hunter2x', 'hunter2x'],
    ['password -> hunter2x', 'hunter2x'],
    ['password > hunter2x', 'hunter2x'],
    ['password=>hunter2x', 'hunter2x'],
    ['password:>hunter2x', 'hunter2x'],
    ['password::hunter2x', 'hunter2x'],
    ['password:=hunter2x', 'hunter2x'],
    ['password->hunter2x', 'hunter2x'],
    ['password is => hunter2x', 'hunter2x'],
    ['token -> abc12345x', 'abc12345x'],
    ['cvv: abc9x', 'abc9x'], ['cvc - abc9x', 'abc9x'],
    ['cvv => abc9x', 'abc9x'],
    ['totp: hunter2x', 'hunter2x'], ['totp -> hunter2x', 'hunter2x'],
    ['2fa: hunter2x', 'hunter2x'], ['2fa - hunter2x', 'hunter2x'],
    ['2fa code: hunter2x', 'hunter2x'],
    ['auth code: hunter2x', 'hunter2x'],
    ['security code: hunter2x', 'hunter2x'],
    ['backup code: hunter2x', 'hunter2x'],
    ['secret code: hunter2x', 'hunter2x'],
    ['auth code -> hunter2x', 'hunter2x'],
    ['secret code :: hunter2x', 'hunter2x'],
    ['one-time - hunter2x', 'hunter2x'],
    ['one-time -> hunter2x', 'hunter2x'],
    ['otp code: hunter2x', 'hunter2x'],
    ['ওটিপি: hunter2x', 'hunter2x'],
    ['ওটিপি - hunter2x', 'hunter2x'],
    ['গোপন নম্বর: hunter2x', 'hunter2x'],
    ['গোপন নম্বর -> hunter2x', 'hunter2x'],
    ['পাসওয়ার্ড -> hunter2x', 'hunter2x'],
    ['পাসওয়ার্ড => hunter2x', 'hunter2x'],
    ['পাসওয়ার্ড > hunter2x', 'hunter2x'],
    ['পাসওয়ার্ড :> hunter2x', 'hunter2x'],
    ['পাসওয়ার্ড :: hunter2x', 'hunter2x'],
    ['পাসওয়ার্ড := hunter2x', 'hunter2x'],
    ['পাসওয়ার্ড :-> hunter2x', 'hunter2x'],
  ]) assert.ok(!Logic.redactSensitiveText(s).includes(leak), s);
  assert.equal(Logic.redactSensitiveText('password -> required'),
    'password -> required');
  assert.equal(Logic.redactSensitiveText('password-protected page'),
    'password-protected page');
  assert.equal(Logic.redactSensitiveText('token: expired'), 'token: expired');
});

/* M2. Spaced split codes, secret context only. */
test('spaced split codes: secret context only', () => {
  for (const s of ['code 48 - 39', 'code 48 ; 39', 'code 48 — 39',
    'code 48 – 39', 'otp 48 - 39', 'code 4 - 8 - 3 - 9',
    '48 - 39 code']) {
    const out = Logic.redactSensitiveText(s);
    assert.ok(!/[4839]/.test(out), s + ' -> ' + out);
  }
  for (const s of ['48 - 39', '48 ; 39', '48 — 39', '48 -39', '48- 39']) {
    assert.ok(!/[4839]/.test(
      Logic.redactDigits(s, { secretContext: true })), s);
    /* No secret context: spaced arithmetic/range survives. */
    assert.equal(Logic.redactDigits(s), s, s);
    assert.equal(Logic.redactSensitiveText(s), s, s);
  }
  assert.equal(Logic.redactSensitiveText('48 - 39 - 20'), '48 - 39 - 20');
  assert.equal(Logic.redactSensitiveText('time 12:30, দাম 1,000 টাকা'),
    'time 12:30, দাম 1,000 টাকা');
});

/* M3. Enter your code, Confirm (your) code, aria Verification;
 * coupon guard. */
test('secret: enter/confirm code, aria Verification, coupon guard', () => {
  for (const el of [
    inp({ label: 'Enter your code' }), inp({ label: 'Enter the code' }),
    inp({ label: 'Confirm code' }), inp({ label: 'Confirm your code' }),
    inp({ label: 'Confirm the code' }),
    inp({ placeholder: 'Enter your code' }),
    inp({ ariaLabel: 'Enter your code' }),
    inp({ ariaLabel: 'Confirm your code' }),
    inp({ title: 'Enter your code' }),
    inp({ name: 'enterYourCode' }), inp({ name: 'confirmCode' }),
    inp({ id: 'confirm-your-code' }), inp({ className: 'confirm-code' }),
    inp({ ariaLabel: 'Verification' }), inp({ ariaLabel: 'Verification:' }),
    inp({ placeholder: 'Verification' }), inp({ title: 'Verification' }),
    labelFor({ tag: 'input', type: 'text', label: 'Enter your code' }),
  ]) assert.equal(Logic.isSecretElement(el), true, JSON.stringify(el));
  for (const el of [
    inp({ label: 'Enter your coupon code' }),
    inp({ label: 'Confirm coupon code' }),
    inp({ label: 'Confirm your coupon code' }),
    inp({ label: 'Coupon code', name: 'confirmCode' }),
    inp({ label: 'Enter your promo code' }),
    inp({ label: 'Search' }),
  ]) assert.equal(Logic.isSecretElement(el), false, JSON.stringify(el));
  const text = Logic.formatSnapshot({ url: 'https://x.com/', title: 'T', elements: [
    { ref: 1, role: 'textbox', tag: 'input', type: 'text', label: 'Enter your code', value: '4839' },
    { ref: 2, role: 'textbox', tag: 'input', type: 'text', label: 'Enter', ariaLabel: 'Verification', value: '9921' },
  ] });
  assert.ok(!text.includes('4839') && !text.includes('9921'), text);
});

/* M4. CAPTCHA checkHuman/check-human/botCheck/bot-check/Bot check/
 * notABot/not-a-bot + content selectors (human-check etc.). */
test('captcha: checkHuman, botCheck, Bot check, notABot forms', () => {
  for (const el of [
    { tag: 'input', type: 'checkbox', label: 'Agree', id: 'checkHuman' },
    { tag: 'input', type: 'checkbox', label: 'Agree', id: 'check-human' },
    { tag: 'input', type: 'checkbox', label: 'Agree', name: 'check_human' },
    { tag: 'input', type: 'checkbox', label: 'Agree', className: 'check-human' },
    { tag: 'input', type: 'checkbox', label: 'Agree', name: 'botCheck' },
    { tag: 'input', type: 'checkbox', label: 'Agree', id: 'bot-check' },
    { tag: 'input', type: 'checkbox', label: 'Bot check' },
    { tag: 'input', type: 'checkbox', label: 'Agree', id: 'notABot' },
    { tag: 'input', type: 'checkbox', label: 'Agree', id: 'not-a-bot' },
    { tag: 'input', type: 'checkbox', label: "I'm not a bot" },
    { tag: 'input', type: 'checkbox', label: 'Agree', id: 'human-check' },
    labelFor({ tag: 'input', type: 'checkbox', id: 'checkHuman' }),
    labelFor({ tag: 'input', type: 'checkbox', labelFull: 'Bot check' }),
  ]) {
    const s = Logic.classifySafety({ elements: [el] });
    assert.equal(s.pause, true, JSON.stringify(el));
    assert.ok(s.reasons.includes('captcha'), JSON.stringify(el));
  }
  for (const sig of [{ id: 'checkHuman' }, { name: 'bot-check' },
                     { className: 'not-a-bot' }, { id: 'human-check' }]) {
    assert.equal(Logic.classifySafety({ elements: [],
      captchaElements: [sig] }).pause, true, JSON.stringify(sig));
  }
  assert.equal(Logic.classifySafety({ elements: [
    { tag: 'input', type: 'checkbox', label: 'Human resources' }] }).pause, false);
  for (const sel of ['check-human', 'checkhuman', 'bot-check', 'botcheck',
      'not-a-bot', 'notabot', 'human-check', 'humancheck']) {
    assert.match(content, new RegExp('\\[id\\*="' + sel + '" i\\]'), sel);
    assert.match(content, new RegExp('\\[name\\*="' + sel + '" i\\]'), sel);
    assert.match(content, new RegExp('\\[class\\*="' + sel + '" i\\]'), sel);
  }
});

/* M5. Title/alt/placeholder always append (own + labelled), title
 * field captured. */
test('title/alt/placeholder always append, own + labelled', () => {
  /* Content shape: no fallback-only append; title/alt fields on
   * own descriptor and labelled control. */
  assert.match(content, /function ownLabelPartsOf\(el\)/);
  assert.doesNotMatch(content, /if \(!parts\.length && el\.placeholder\)/);
  assert.doesNotMatch(content, /if \(!parts\.length && el\.title\)/);
  assert.doesNotMatch(content, /if \(!parts\.length && el\.alt\)/);
  assert.match(content, /\[el\.placeholder, el\.title, el\.alt\]/);
  assert.match(content, /title: el\.title \|\| ''/);
  assert.match(content, /alt: el\.alt \|\| ''/);
  assert.match(content, /title: control\.title \|\| ''/);
  assert.match(content, /alt: control\.alt \|\| ''/);
  /* Logic: innocent visible label, dangerous title/alt/placeholder. */
  assert.equal(click({ tag: 'button', type: 'button', label: 'Go',
    title: 'Pay now' }).reason, 'payment-or-delete');
  assert.equal(click({ tag: 'input', type: 'image', label: 'Go',
    alt: 'Delete' }).reason, 'payment-or-delete');
  assert.equal(click({ tag: 'button', type: 'button', label: 'Go',
    placeholder: 'Delete account' }).confirm, true);
  assert.equal(click({ tag: 'button', type: 'button', label: 'Go',
    title: 'Log in' }).reason, 'auth');
  assert.equal(Logic.isSecretElement(
    inp({ title: 'Verification code' })), true);
  assert.equal(Logic.isSecretElement(inp({ alt: 'OTP' })), true);
  assert.equal(Logic.isSecretElement(
    inp({ placeholder: 'Enter your code' })), true);
  /* Labelled control's title/alt/placeholder count too. */
  assert.equal(click(labelFor(
    { tag: 'button', type: 'button', label: 'Go', title: 'Pay now' })).reason,
    'payment-or-delete');
  assert.equal(Logic.isSecretElement(labelFor(
    { tag: 'input', type: 'text', label: 'Enter', title: 'Verification code' })),
    true);
  assert.equal(click({ tag: 'button', type: 'button', label: 'Go',
    title: 'More info' }).confirm, false);
});

/* M6. type=button inert formaction in a payment form confirms;
 * role=button in an OTP form is auth. */
test('inert formaction payment form + role=button OTP auth', () => {
  for (const target of [
    { tag: 'button', type: 'button', label: 'Continue',
      formActionAttr: '/safe', hasFormActionAttr: true,
      formContext: { id: 'f', action: '/payment' } },
    { tag: 'input', type: 'button', label: 'Continue',
      formActionAttr: '/safe', hasFormActionAttr: true,
      formContext: { id: 'f', action: '/checkout' } },
    { tag: 'div', role: 'button', label: 'Continue',
      formActionAttr: '/safe', hasFormActionAttr: true,
      formContext: { id: 'f', action: '/payment' } },
    labelFor({ tag: 'button', type: 'button', label: 'Continue',
      formActionAttr: '/safe', hasFormActionAttr: true,
      formContext: { id: 'f', action: '/payment' } }),
  ]) {
    const d = click(target);
    assert.equal(d.confirm, true, JSON.stringify(target));
    assert.equal(d.reason, 'payment-or-delete', JSON.stringify(target));
  }
  /* A SUBMIT control's safe formaction still overrides the form. */
  assert.equal(click({ tag: 'button', type: 'submit', label: 'Go',
    formActionAttr: '/safe', hasFormActionAttr: true,
    formContext: { action: '/delete-account' } }).confirm, false);
  /* Inert formaction to a sensitive destination still gates. */
  assert.equal(click({ tag: 'button', type: 'button', label: 'Continue',
    formActionAttr: '/payment', hasFormActionAttr: true,
    formContext: { id: 'f', action: '/safe' } }).confirm, true);
  for (const target of [
    { tag: 'div', role: 'button', label: 'Continue',
      formContext: { id: 'f', label: 'OTP', action: '/x' } },
    { tag: 'span', role: 'button', label: 'Continue',
      formContext: { id: 'f', action: '/otp-verify' } },
    labelFor({ tag: 'div', role: 'button', label: 'Continue',
      formContext: { id: 'f', label: 'OTP', action: '/x' } }),
  ]) {
    const d = click(target);
    assert.equal(d.confirm, true, JSON.stringify(target));
    assert.equal(d.reason, 'auth', JSON.stringify(target));
    assert.equal(Logic.isAuthElement(target), true, JSON.stringify(target));
  }
  assert.match(content, /role: roleOf\(control\)/);
  assert.equal(click({ tag: 'div', role: 'button', label: 'Continue',
    formContext: { id: 'f', label: 'Profile', action: '/safe' } }).confirm,
    false);
});

/* M7. ?action= camelCase values gate navigate + click + cache. */
test('query action= camelCase gates', () => {
  for (const q of ['removeItem', 'confirmPayment', 'checkoutNow',
      'buyItem', 'doPay', 'deleteAccount', 'cancelSubscription',
      'makePayment', 'payInvoice']) {
    assert.equal(Logic.hasSensitiveActionQuery('/x?action=' + q), true, q);
    assert.equal(Logic.confirmationDecision(
      { action: { a: 'navigate', url: 'https://a.com/x?action=' + q },
        mode: 'allow', origin: 'https://a.com', siteModes: {} }).confirm,
      true, 'navigate ' + q);
    assert.equal(click({ tag: 'a', label: 'Next',
      href: '/x?action=' + q }).confirm, true, 'click ' + q);
    assert.equal(Logic.isCacheableStep(
      { a: 'navigate', url: 'https://a.com/x?action=' + q }), false,
      'cache ' + q);
  }
  for (const q of ['view', 'paymentHistory', 'orderHistory', 'listItems']) {
    assert.equal(Logic.hasSensitiveActionQuery('/x?action=' + q), false, q);
  }
  assert.equal(Logic.hasSensitiveActionQuery('/x?next=removeItem'), false);
});

/* M8. Fingerprint: own form label/method/formMethodAttr, labelled
 * form method + labelled formMethodAttr. */
test('fingerprint: form label/method/formMethodAttr, labelled method', () => {
  const fp = (o) => Logic.fingerprint({ role: 'button', label: 'Go', ...o });
  assert.notEqual(fp({ formContext: { label: 'Payment' } }),
    fp({ formContext: { label: 'Profile' } }));
  assert.notEqual(fp({ formContext: { method: 'get' } }),
    fp({ formContext: { method: 'post' } }));
  assert.notEqual(fp({ formMethodAttr: 'get' }),
    fp({ formMethodAttr: 'post' }));
  assert.notEqual(fp({ title: 'Pay now' }), fp({ title: 'More info' }));
  const lab = (o) => Logic.fingerprint(labelFor(
    { tag: 'button', type: 'button', label: 'Go', ...o }));
  assert.notEqual(lab({ formContext: { method: 'get' } }),
    lab({ formContext: { method: 'post' } }));
  assert.notEqual(lab({ formMethodAttr: 'get' }),
    lab({ formMethodAttr: 'post' }));
  assert.notEqual(lab({ title: 'Pay now' }), lab({ title: 'More info' }));
  assert.match(content,
    /formMethodAttr: control\.getAttribute \? \(control\.getAttribute\('formmethod'\)/);
});
