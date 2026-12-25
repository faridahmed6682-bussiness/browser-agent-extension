import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const Logic = require('../src/logic.js');
const content = readFileSync(new URL('../src/content.js', import.meta.url), 'utf8');

const click = (label, mode = 'allow') => Logic.confirmationDecision({
  mode, action: { a: 'click' },
  target: { tag: 'button', type: 'button', label }
});
const intent = t => Logic.classifyInterrupt(t, { status: 'running' }).intent;

/* ---------- (1) card redaction: _ : | separators ---------- */

test('card redaction: card_number/card number/cc with _ : | separators', () => {
  for (const raw of [
    'card_number: 4111_1111_1111_1111',
    'card_number=4111_1111',
    'card number: 4111:1111:1111:1111',
    'card number: 4111|1111|1111|1111',
    'card number 4111_1111',
    'card-number 4111|1111',
    'cc_number: 4111_1111_1111_1111',
    'credit card: 4111_1111_1111_1111',
    'কার্ড নম্বর: 4111_1111_1111_1111',
    'কার্ডের নম্বর 4111|1111'
  ]) {
    const out = Logic.redactSensitiveText(raw);
    assert.ok(!out.includes('4111'), raw + ' -> ' + out);
    assert.match(out, /গোপন/, raw);
  }
});

test('card redaction: bare card-length _ : | runs, short splits survive', () => {
  for (const raw of [
    '4111_1111_1111_1111', '4111:1111:1111:1111',
    '4111|1111|1111|1111', '3782_822463_10005'
  ]) assert.ok(!Logic.redactSensitiveText(raw).includes('4111') &&
    !Logic.redactSensitiveText(raw).includes('3782'), raw);
  /* Not card context / not card length: ordinary text survives. */
  for (const raw of [
    'gift card 5000', 'card 2024', 'time 12:30', 'order 123_456',
    'card number is required', 'card number field',
    'credit card offers'
  ]) assert.equal(Logic.redactSensitiveText(raw), raw, raw);
});

/* ---------- (2) confirm: Place bid / Go live / দান করুন ---------- */

test('confirm: Place bid / Go live / দান করুন in ask AND allow', () => {
  for (const label of [
    'Place bid', 'Bid now', 'Go live', 'Start live',
    'দান করুন', 'অনুদান করুন', 'বিড করুন', 'লাইভে যান'
  ]) for (const mode of ['ask', 'allow']) {
    assert.equal(click(label, mode).confirm, true, label + ' ' + mode);
  }
  /* প্রদান করুন = "provide", not donate; watching/history are views. */
  for (const label of ['প্রদান করুন', 'Watch live', 'Bid history']) {
    assert.equal(click(label, 'ask').confirm, false, label);
  }
});

test('confirm: bid/go-live destinations, query and hidden action', () => {
  for (const p of ['/place-bid', '/bid/place', '/go-live', '/live/go', '/bid']) {
    assert.equal(Logic.isSensitiveActionPath(p), true, p);
  }
  for (const p of ['/bid-history', '/live']) {
    assert.equal(Logic.isSensitiveActionPath(p), false, p);
  }
  assert.equal(Logic.hasSensitiveActionQuery('/x?action=placeBid'), true);
  assert.equal(Logic.hasSensitiveActionQuery('/x?action=goLive'), true);
  assert.equal(Logic.hiddenDestructiveAction({
    formContext: { hiddenAction: 'placeBid' }
  }), true);
  assert.equal(Logic.hiddenDestructiveAction({
    formContext: { hiddenAction: 'goLive' }
  }), true);
});

/* ---------- (3) classifier false positives ---------- */

test('classify: ভিডিও বন্ধ করো is a new task, not a stop', () => {
  for (const t of [
    'ভিডিও বন্ধ করো', 'গানটা বন্ধ করো', 'এই ট্যাব বন্ধ করো',
    'ইউটিউবের ভিডিওটা বন্ধ করো', 'ভিডিওটা বন্ধ করুন'
  ]) assert.equal(intent(t), 'new-task', t);
  for (const t of [
    'বন্ধ করো', 'কাজ বন্ধ করো', 'এটা বন্ধ করো', 'এখন বন্ধ করো',
    'সব বন্ধ করো', 'কাজ শেষ হয়েছে, বন্ধ করো',
    'কাজ শেষ হয়েছে বন্ধ করো', 'ভুল হচ্ছে, বন্ধ করো'
  ]) assert.equal(intent(t), 'stop', t);
});

test('classify: থামো কতদূর হয়েছে is stop-first, bare question progress', () => {
  assert.equal(intent('থামো কতদূর হয়েছে'), 'stop');
  assert.equal(intent('থামো, কতদূর হয়েছে'), 'stop');
  assert.equal(intent('কতদূর, থামো'), 'stop');
  assert.equal(intent('কতদূর হয়েছে'), 'progress');
  assert.equal(intent('থামো না'), 'resume');
  assert.equal(intent('থামো বললে কী হবে'), 'new-task');
});

/* ---------- (4) trailing-dot restricted host ---------- */

test('restricted: trailing-dot FQDN does not bypass the store check', () => {
  for (const url of [
    'https://chromewebstore.google.com./detail/x',
    'https://chromewebstore.google.com../x',
    'https://sub.addons.mozilla.org./x',
    'https://accounts.firefox.com./x',
    'https://chrome.google.com./webstore/x'
  ]) assert.equal(Logic.isRestrictedTabUrl(url), true, url);
  assert.equal(Logic.isRestrictedTabUrl('https://example.com./x'), false);
  assert.equal(
    Logic.isRestrictedTabUrl('https://chromewebstore.google.com.evil.com/x'),
    false);
});

/* ---------- (5) injection failure: accurate Bengali label ---------- */

test('injection failure kind: restricted vs permission vs unknown', () => {
  const kind = Logic.injectionFailureKind;
  assert.equal(kind(
    'Cannot access contents of url "https://chromewebstore.google.com/". ' +
    'Extension manifest must request permission to access this host.'),
    'restricted');
  assert.equal(kind(
    'Cannot access contents of url "https://chromewebstore.google.com./". ' +
    'Extension manifest must request permission to access this host.'),
    'restricted');
  /* Same wording on an ordinary site is a permission problem,
   * NOT a store/system page. */
  assert.equal(kind(
    'Cannot access contents of url "https://example.com/page". ' +
    'Extension manifest must request permission to access this host.'),
    'permission');
  assert.equal(kind('Cannot access contents of the page.'), 'access-unknown');
  assert.equal(kind('The extensions gallery cannot be scripted.'), 'restricted');
  assert.equal(kind('Cannot access a chrome:// URL'), 'restricted');
  assert.equal(kind('Frame with ID 0 was removed.'), 'tab-gone');
  assert.equal(kind('weird failure 7'), 'unknown');
});

test('friendlyErrorBn: permission failure is not labelled store/system', () => {
  const perm = Logic.friendlyErrorBn(
    'Cannot access contents of url "https://example.com/page". ' +
    'Extension manifest must request permission to access this host.');
  assert.match(perm, /অনুমতি/);
  assert.ok(!perm.includes('স্টোর/সিস্টেম পেজ'), perm);
  const unknown = Logic.friendlyErrorBn('Cannot access contents of the page.');
  assert.match(unknown, /হতে পারে/); /* honest either/or, no false claim */
  const store = Logic.friendlyErrorBn(
    'Cannot access contents of url "https://chromewebstore.google.com/". ' +
    'Extension manifest must request permission to access this host.');
  assert.match(store, /স্টোর\/সিস্টেম পেজ/);
});

/* ---------- (6) modal/fullscreen cursor + Stop coverage ---------- */

test('content: overlays reattach into modal/fullscreen top layer', () => {
  assert.match(content, /function overlayParent\(\)/);
  assert.match(content, /function reattachOverlays\(\)/);
  assert.match(content, /document\.fullscreenElement/);
  assert.match(content, /addEventListener\('fullscreenchange'/);
  assert.match(content, /addEventListener\('toggle',[\s\S]{0,120}reattachOverlays\(\)/);
  assert.match(content, /addEventListener\('close',[\s\S]{0,80}reattachOverlays\(\)/);
  assert.match(content, /matches\(':modal'\)/);
  assert.match(content, /matches\(':popover-open'\)/);
  /* Both hosts move, and ensure* re-checks on every call. */
  assert.match(content, /\[cursor\.host, mini\.host\]\.forEach/);
  assert.ok((content.match(/reattachOverlays\(\); \/\* modal\/fullscreen/g) || []).length >= 2);
  /* Guards watch the open attribute (showModal without toggle). */
  assert.match(content, /attributeFilter: \['open'\]/);
});

/* ---------- (7) type: async verify, readonly/checkbox ---------- */

test('content: typeInto waits and rechecks before submit', () => {
  assert.match(content, /async function typeInto\(el, text, submit, stoppedFn\)/);
  assert.match(content, /var waits = \[90, 150\]/);
  const recheck = content.indexOf('landed = readBack();',
    content.indexOf('var waits'));
  const submit = content.indexOf('form.requestSubmit(defaultSubmitter)');
  assert.ok(recheck > 0 && submit > recheck,
    'async recheck runs before requestSubmit');
  assert.match(content, /if \(!landed\) return false;/);
  assert.match(content, /typed = await typed;/);
});

test('content: readonly/checkbox/radio/file type is never success', () => {
  assert.match(content, /function isTypable\(el\)/);
  assert.match(content, /if \(el\.readOnly\) return false;/);
  assert.match(content, /aria-readonly/);
  /* Allowlist of text-like types: checkbox/radio/file/button/
   * submit/reset/image/hidden/range/color are excluded. */
  const allow = content.match(/return \/\^\(text\|[^)]+\)\$\//);
  assert.ok(allow, 'text-like type allowlist present');
  for (const bad of ['checkbox', 'radio', 'file', 'button', 'hidden']) {
    assert.ok(!allow[0].includes(bad), bad + ' not typable');
  }
  assert.match(content, /if \(!isTypable\(el\)\) return false;/);
});

/* ---------- (8) focus/active class false-stale ---------- */

test('fingerprint: focus/active state classes are not identity', () => {
  const base = { tag: 'button', type: 'button', label: 'Next',
    className: 'btn primary' };
  for (const cls of [
    'btn primary focus', 'btn primary focused', 'btn primary is-focused',
    'btn primary has-focus', 'btn primary focus-visible',
    'btn primary active', 'btn primary is-active',
    'btn primary focus active'
  ]) {
    assert.equal(Logic.fingerprint({ ...base, className: cls }),
      Logic.fingerprint(base), cls);
  }
  /* Labelled-control class state is ignored the same way. */
  const labelled = { tag: 'label', label: 'Go',
    labelledControl: { tag: 'button', type: 'button', label: 'Go',
      className: 'btn' } };
  const labelledFocus = { ...labelled,
    labelledControl: { ...labelled.labelledControl,
      className: 'btn focused active' } };
  assert.equal(Logic.fingerprint(labelledFocus),
    Logic.fingerprint(labelled));
  /* Classification classes remain identity. */
  assert.notEqual(
    Logic.fingerprint({ ...base, className: 'btn primary delete-btn' }),
    Logic.fingerprint(base));
});
