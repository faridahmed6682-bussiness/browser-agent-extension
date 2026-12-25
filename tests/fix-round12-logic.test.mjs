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

/* ---------- (1) stop classifier ---------- */

test('classify: সব বন্ধ করে দাও / থামো একটু / stop it now / থামো এখনই-প্লিজ / এখনই বন্ধ করো', () => {
  for (const t of [
    'সব বন্ধ করে দাও', 'থামো একটু', 'stop it now', 'থামো এখনই',
    'থামো প্লিজ', 'এখনই বন্ধ করো',
    'সব কাজ বন্ধ করে দাও', 'কাজ বন্ধ করে দাও', 'সবকিছু বন্ধ করে দাও',
    'থামো একটু প্লিজ', 'এখনই সব বন্ধ করো', 'সব বন্ধ করো',
    'একটু থামো', 'প্লিজ থামো', 'please stop it now', 'stop this now',
    'কাজ শেষ হয়েছে, সব বন্ধ করে দাও',
    'সব বন্ধ করে দাও, তারপর নতুন কাজ', 'এখনই বন্ধ করো, শুনো',
    'stop it now, listen'
  ]) assert.equal(intent(t), 'stop', t);
  for (const t of [
    'সব বন্ধ করে দাও', 'থামো একটু', 'stop it now', 'থামো এখনই',
    'থামো প্লিজ', 'এখনই বন্ধ করো'
  ]) assert.equal(Logic.parseLocalCommand(t).a, 'stop', t);
});

test('classify: don\'t / do not / never stop is not a stop', () => {
  for (const t of [
    "don't stop", 'do not stop', 'never stop', "don't stop now",
    'do not stop please', 'never stop working', "please don't stop",
    "don't stop it", 'do not stop it now', 'don’t stop'
  ]) assert.equal(intent(t), 'resume', t);
  assert.equal(Logic.parseLocalCommand("don't stop"), null);
});

test('classify: stop false positives stay new tasks', () => {
  for (const t of [
    'ভিডিও বন্ধ করে দাও', 'সব ভিডিও বন্ধ করে দাও',
    'এখনই ভিডিও বন্ধ করো', 'ভিডিও বন্ধ করো এখনই',
    'গানটা বন্ধ করে দাও প্লিজ', 'বন্ধ করে দাও ভিডিওটা',
    'stop the video', 'stop this video now', 'stop video now',
    'how to stop', 'why stop now', 'কীভাবে থামো একটু',
    'থামো বললে কী হবে', 'সে বলল থামো একটু',
    "don't stop the video", 'never stop learning',
    'stopwatch', 'stopping by the shop'
  ]) assert.equal(intent(t), 'new-task', t);
  assert.equal(intent('থামুন প্লিজ'), 'pause');
  assert.equal(intent('থামো না'), 'resume');
});

/* ---------- (2) bid / streaming / দান labels: payment tier ---------- */

test('confirm: bid/streaming/দান labels confirm in ask AND allow', () => {
  for (const label of [
    'Place your bid', 'Make a bid', 'Bid', 'Submit bid',
    'Start streaming', 'দান', 'বিড দিন',
    'Place a bid', 'Make your bid', 'Submit your bid', 'Bid $50',
    'Bid 500', 'Start stream', 'বিড', 'বিড করো', 'দান করুন'
  ]) for (const mode of ['ask', 'allow']) {
    const d = click(label, mode);
    assert.equal(d.confirm, true, label + ' ' + mode);
    assert.equal(d.reason, 'payment-or-delete', label + ' ' + mode);
  }
});

test('confirm: bid/donate/stream view labels stay routine', () => {
  for (const label of [
    'Bid history', 'View bid', 'Highest bid', 'Watch live',
    'Streaming now', 'দান দেখুন', 'প্রদান করুন', 'বিড দিনের ইতিহাস',
    'দানব', 'Banana', 'Kickoff'
  ]) assert.equal(click(label, 'ask').confirm, false, label);
  /* Ban/Kick labels are consequential (ask), like Block. */
  for (const label of ['Ban user', 'Kick member', 'Archive', 'Report']) {
    assert.equal(click(label, 'ask').confirm, true, label);
  }
});

/* ---------- (3) destinations confirm ---------- */

test('destination paths: bid-now/make-bid/start-live/live/start/donation/archive/report/ban/kick/clear-all/change-password', () => {
  for (const p of [
    '/bid-now', '/make-bid', '/start-live', '/live/start',
    '/donation', '/archive', '/report', '/ban', '/kick',
    '/clear-all', '/change-password',
    '/submit-bid', '/start-streaming', '/user/5/ban',
    '/user/5/kick', '/chat/clear-all', '/account/change-password',
    '/report-user', '/archive-item', '/makeBid', '/startLive',
    '/clearAll', '/changePassword'
  ]) {
    assert.equal(Logic.isSensitiveActionPath(p), true, p);
    /* Click + navigate confirm even in Allow mode. */
    assert.equal(Logic.confirmationDecision({
      mode: 'allow', action: { a: 'click' },
      target: { tag: 'a', label: 'Go', href: 'https://x.test' + p },
      origin: 'https://x.test', currentUrl: 'https://x.test/home'
    }).confirm, true, 'click ' + p);
    assert.equal(Logic.confirmationDecision({
      mode: 'allow', origin: 'https://x.test',
      action: { a: 'navigate', url: 'https://x.test' + p }
    }).confirm, true, 'navigate ' + p);
  }
});

test('destination paths: lists/views/letter-runs stay routine', () => {
  for (const p of [
    '/bid-history', '/live', '/stream', '/reports', '/donations',
    '/archives', '/archived', '/banned', '/kickoff', '/banana',
    '/report-history', '/donation-history', '/all-clear',
    '/clear-cache', '/password', '/change'
  ]) assert.equal(Logic.isSensitiveActionPath(p), false, p);
});

test('destination query + hidden action carry the same vocab', () => {
  for (const q of [
    'bidNow', 'makeBid', 'submitBid', 'startLive', 'startStreaming',
    'donation', 'archive', 'report', 'ban', 'kick', 'clearAll',
    'changePassword', 'archiveItem', 'reportUser', 'banUser', 'kickUser'
  ]) {
    assert.equal(Logic.hasSensitiveActionQuery(
      'https://x.test/items?action=' + q), true, 'action=' + q);
    assert.equal(Logic.hiddenDestructiveAction({
      formContext: { hiddenAction: q }
    }), true, 'hiddenAction=' + q);
  }
  for (const q of ['reports', 'donations', 'reportHistory', 'view', 'list']) {
    assert.equal(Logic.hasSensitiveActionQuery(
      'https://x.test/items?action=' + q), false, 'action=' + q);
    assert.equal(Logic.hiddenDestructiveAction({
      formContext: { hiddenAction: q }
    }), false, 'hiddenAction=' + q);
  }
  /* Innocent label, ancestor link / form action to the destination. */
  for (const href of [
    'https://x.test/bid-now', 'https://x.test/start-live',
    'https://x.test/archive', 'https://x.test/clear-all',
    'https://x.test/change-password'
  ]) {
    const el = { label: 'Go', tag: 'span', ancestorHref: href };
    assert.equal(Logic.confirmationDecision({
      mode: 'allow', action: { a: 'click' }, target: el,
      origin: 'https://x.test', currentUrl: 'https://x.test/home'
    }).confirm, true, href);
  }
});

/* ---------- (4) redaction variants ---------- */

test('redact: pass-word / pass_word variants', () => {
  for (const raw of [
    'pass-word: hunter2x', 'pass_word: hunter2x',
    'pass-word hunter2x', 'pass_word hunter2x',
    'my pass-word is hunter2x', 'pass-word=hunter2x',
    '{"pass-word":"hunter2x"}', '{"pass_word":"hunter2x"}',
    'pass_word is correct horse battery'
  ]) {
    const out = Logic.redactSensitiveText(raw);
    assert.ok(!out.includes('hunter2x') && !out.includes('correct horse'),
      raw + ' -> ' + out);
    assert.match(out, /গোপন/, raw);
  }
  for (const raw of [
    'pass-word is required', 'pass_word field',
    'pass-word manager', 'pass-word-protected page'
  ]) assert.equal(Logic.redactSensitiveText(raw), raw, raw);
});

test('redact: smart-quote variants „password“ / ‹password›', () => {
  for (const raw of [
    '„password“ hunter2x', '‹password› hunter2x',
    '„password“: hunter2x', '‹password›: hunter2x',
    '„pass-word“ hunter2x', '‹pass_word› hunter2x',
    'password: „correct horse“', 'password: ‹correct horse›',
    '„password“ is correct horse battery',
    '‚password‘ hunter2x', '›password‹ hunter2x'
  ]) {
    const out = Logic.redactSensitiveText(raw);
    assert.ok(!out.includes('hunter2x') && !out.includes('correct horse'),
      raw + ' -> ' + out);
    assert.match(out, /গোপন/, raw);
  }
  for (const raw of [
    '„password“ field', '‹password› is required',
    '„password“ means গোপন শব্দ'
  ]) assert.equal(Logic.redactSensitiveText(raw), raw, raw);
});

test('redact: card: / cc: colon value', () => {
  for (const raw of [
    'card: hunter2x', 'cc: hunter2x', 'card:4111', 'cc:4111',
    'card: 4111_1111', 'cc: 4111|1111', 'card : hunter2x',
    'card: "correct horse"', 'gift card: ABCD1234'
  ]) {
    const out = Logic.redactSensitiveText(raw);
    assert.ok(!out.includes('hunter2x') && !out.includes('4111') &&
      !out.includes('correct horse') && !out.includes('ABCD1234'),
      raw + ' -> ' + out);
    assert.match(out, /গোপন/, raw);
  }
  for (const raw of [
    'gift card 5000', 'card 2024', 'gift card: 5000',
    'card: required', 'card: Visa', 'cc: expired',
    'report card: A', 'card number is required'
  ]) assert.equal(Logic.redactSensitiveText(raw), raw, raw);
});

/* ---------- (5) restricted: Edge add-ons ---------- */

test('restricted: microsoftedge.microsoft.com/addons only', () => {
  for (const url of [
    'https://microsoftedge.microsoft.com/addons',
    'https://microsoftedge.microsoft.com/addons/detail/x/abc',
    'https://microsoftedge.microsoft.com./addons/x',
    'https://microsoftedge.microsoft.com/addons?hl=bn'
  ]) assert.equal(Logic.isRestrictedTabUrl(url), true, url);
  for (const url of [
    'https://microsoftedge.microsoft.com/other',
    'https://microsoftedge.microsoft.com/',
    'https://microsoftedge.microsoft.com.evil.com/addons',
    'https://example.com/addons'
  ]) assert.equal(Logic.isRestrictedTabUrl(url), false, url);
  assert.equal(Logic.injectionFailureKind(
    'Cannot access contents of url ' +
    '"https://microsoftedge.microsoft.com/addons/detail/x". ' +
    'Extension manifest must request permission to access this host.'),
    'restricted');
});

/* ---------- (6) modal stack order + transformed dialog coords ---------- */

test('content: modal stack order, not DOM order', () => {
  assert.match(content, /var topLayerStack = \[\]/);
  assert.match(content, /function noteTopLayer\(el\)/);
  assert.match(content, /function forgetTopLayer\(el\)/);
  assert.match(content, /function isTopLayerCandidate\(c\)/);
  /* overlayParent returns the stack top and prunes closed. */
  assert.match(content,
    /topLayerStack = topLayerStack\.filter/);
  assert.match(content,
    /topLayerStack\[topLayerStack\.length - 1\]/);
  /* toggle/close/fullscreen record opening order. */
  assert.match(content,
    /function syncTopLayer\(el\) \{\s*if \(isTopLayerCandidate\(el\)\) noteTopLayer\(el\);\s*else forgetTopLayer\(el\);/);
  assert.match(content,
    /addEventListener\('toggle', function \(ev\) \{\s*syncTopLayer\(ev\.target\);/);
  assert.match(content,
    /addEventListener\('close', function \(ev\) \{\s*forgetTopLayer\(ev\.target\);/);
  assert.match(content, /noteTopLayer\(document\.fullscreenElement\)/);
  /* Snapshot picks the topmost dialog, not the first in DOM. */
  assert.match(content, /var stackIdx = topLayerStack\.indexOf\(dialogs\[d\]\)/);
  assert.match(content, /score > dialogScore/);
  assert.ok(!/if \(isVisible\(dialogs\[d\]\)\) \{ dialog = dialogs\[d\]; break; \}/
    .test(content), 'first-DOM-dialog snapshot is gone');
});

test('content: transformed dialog coords for cursor/mini/ring/ripple/badges', () => {
  assert.match(content, /function overlayLocalPoint\(host, x, y\)/);
  assert.match(content, /host\.getBoundingClientRect\(\)/);
  assert.match(content, /r\.width \/ w/);
  assert.match(content, /\(x - r\.left\) \/ sx/);
  /* Every drawn overlay converts viewport -> host-local and
   * counter-scales: cursor, mini, badges, ring, ripple. */
  assert.match(content,
    /var local = overlayLocalPoint\(cursor\.host, p\.x, p\.y\)/);
  assert.match(content,
    /var local = overlayLocalPoint\(mini\.host, x, y\)/);
  assert.match(content, /overlayLocalPoint\(cursor\.host, b\.x, b\.y\)/);
  assert.match(content,
    /overlayLocalPoint\(cursor\.host, r\.left - pad, r\.top - pad\)/);
  assert.match(content, /var local = overlayLocalPoint\(cursor\.host, x, y\)/);
  assert.ok((content.match(/1 \/ (?:local|bl)\.scaleX/g) || []).length >= 3,
    'counter-scale applied');
  /* Reattach re-places both hosts in the new parent's coords. */
  assert.match(content, /if \(cursor\.host && cursor\.el && cursor\.pos\) placeCursor\(cursor\.pos\)/);
  assert.match(content, /if \(mini\.pos\) placeMini\(mini\.pos\.x, mini\.pos\.y\)/);
});

test('content: hidden-action capture + mini voice stop wording', () => {
  assert.match(content, /'placebid', 'makebid', 'submitbid', 'bidnow'/);
  assert.match(content, /'startlive', 'startstreaming', 'clearall'/);
  assert.match(content, /'archive', 'report', 'ban', 'kick',\s*'donation'/);
  /* Voice stop is decided by the classifier alone, so
   * সব বন্ধ করে দাও / stop it now fast-path like থামো. */
  assert.match(content,
    /বন্ধ করে দাও\|বন্ধ করো\|বন্ধ করুন\|\\bstop\\b/);
  assert.match(content,
    /Logic\.classifyInterrupt\(text, \{ status: 'running' \}\)\.intent === 'stop'/);
});
