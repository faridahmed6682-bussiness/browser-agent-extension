import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Logic from '../src/logic.js';

const contentJs = fs.readFileSync(new URL('../src/content.js', import.meta.url), 'utf8');
const panelHtml = fs.readFileSync(new URL('../src/panel.html', import.meta.url), 'utf8');
const panelJs = fs.readFileSync(new URL('../src/panel.js', import.meta.url), 'utf8');

test('classifySafety ignores hidden background payment/captcha iframes and hidden captcha widgets', () => {
  const hiddenOnly = Logic.classifySafety({
    url: 'https://openrouter.ai/activity',
    title: 'Activity | OpenRouter',
    elements: [],
    iframes: [
      { src: 'https://js.stripe.com/v3/m-outer-123.html', title: 'Stripe', crossOrigin: true, visible: false },
      { src: 'https://challenges.cloudflare.com/turnstile', title: 'Turnstile', crossOrigin: true, visible: false }
    ],
    captchaElements: [
      { className: 'cf-turnstile', id: '', dataSitekey: true, visible: false }
    ]
  });
  assert.equal(hiddenOnly.pause, false);

  const visibleFrame = Logic.classifySafety({
    url: 'https://openrouter.ai/settings/billing',
    elements: [],
    iframes: [
      { src: 'https://js.stripe.com/v3/elements-card', title: 'Card', crossOrigin: true, visible: true }
    ]
  });
  assert.equal(visibleFrame.pause, true);
  assert.ok(visibleFrame.reasons.includes('payment-iframe'));
});

test('delete_payment policy auto-allows login, API key creation, cross-origin nav, while gating Delete and Payment', () => {
  const base = { origin: 'https://openrouter.ai', currentUrl: 'https://openrouter.ai/keys', siteModes: {} };

  assert.equal(Logic.confirmationDecision({
    ...base, confirmPolicy: 'delete_payment',
    action: { a: 'navigate', url: 'https://accounts.google.com/o/oauth2/auth' }
  }).confirm, false);

  assert.equal(Logic.confirmationDecision({
    ...base, confirmPolicy: 'delete_payment',
    action: { a: 'click', ref: 1 },
    target: { tag: 'button', type: 'submit', label: 'Create API Key' }
  }).confirm, false);

  assert.equal(Logic.confirmationDecision({
    ...base, confirmPolicy: 'delete_payment',
    action: { a: 'click', ref: 2 },
    target: { tag: 'button', label: 'Continue with Google' }
  }).confirm, false);

  const delBtn = Logic.confirmationDecision({
    ...base, confirmPolicy: 'delete_payment',
    action: { a: 'click', ref: 3 },
    target: { tag: 'button', label: 'Delete Key' }
  });
  assert.equal(delBtn.confirm, true);
  assert.equal(delBtn.reason, 'delete');

  const payBtn = Logic.confirmationDecision({
    ...base, confirmPolicy: 'delete_payment',
    action: { a: 'click', ref: 4 },
    target: { tag: 'button', label: 'Pay $10' }
  });
  assert.equal(payBtn.confirm, true);
  assert.equal(payBtn.reason, 'payment');

  const blocked = Logic.confirmationDecision({
    ...base, confirmPolicy: 'delete_payment',
    siteModes: { 'https://evil.example': 'block' },
    action: { a: 'navigate', url: 'https://evil.example' }
  });
  assert.equal(blocked.blocked, 'block-origin');
});

test('delete_only policy skips payment confirmation and confirms only Delete actions', () => {
  const base = { origin: 'https://shop.example', currentUrl: 'https://shop.example/cart', siteModes: {} };

  assert.equal(Logic.confirmationDecision({
    ...base, confirmPolicy: 'delete_only',
    action: { a: 'click', ref: 1 },
    target: { tag: 'button', label: 'Pay $50' }
  }).confirm, false);

  assert.equal(Logic.confirmationDecision({
    ...base, confirmPolicy: 'delete_only',
    action: { a: 'navigate', url: 'https://shop.example/checkout' }
  }).confirm, false);

  const delNav = Logic.confirmationDecision({
    ...base, confirmPolicy: 'delete_only',
    action: { a: 'navigate', url: 'https://shop.example/account/delete' }
  });
  assert.equal(delNav.confirm, true);
  assert.equal(delNav.reason, 'delete');

  const delBn = Logic.confirmationDecision({
    ...base, confirmPolicy: 'delete_only',
    action: { a: 'click', ref: 2 },
    target: { tag: 'button', label: 'অ্যাকাউন্ট মুছে ফেলুন' }
  });
  assert.equal(delBn.confirm, true);
  assert.equal(delBn.reason, 'delete');
});

test('panel and content wire confirmPolicy setting and captcha visibility', () => {
  assert.match(panelHtml, /id="confirmPolicy"/);
  assert.match(panelHtml, /value="delete_payment" selected/);
  assert.match(panelHtml, /value="delete_only"/);
  assert.match(panelJs, /confirmPolicy: 'delete_payment'/);
  assert.match(panelJs, /confirmPolicy: state\.confirmPolicy/);
  assert.match(contentJs, /visible: nestedVisible\(caps\[c\]\)/);
});
