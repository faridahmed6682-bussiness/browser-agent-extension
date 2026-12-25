import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const Logic = require('../src/logic.js');
const Fix = require('../src/panel.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const panel = read('src/panel.js');

/* Audit P1-2: bare secret words (no punctuation / possessive). */
test('redaction: bare pwd/passwd/passphrase/otp/pin/totp/2fa/mpin/verification/recovery/one-time/authorization/refreshToken/গোপন', () => {
  for (const w of ['pwd', 'passwd', 'passphrase', 'otp', 'pin', 'totp',
    '2fa', 'mpin', 'verification', 'recovery', 'one-time', 'one time',
    'authorization', 'refreshToken', 'refresh token', 'গোপন']) {
    const out = Logic.redactSensitiveText(w + ' hunter2x');
    assert.ok(!out.includes('hunter2x'), w + ' -> ' + out);
  }
  /* Stated forms of the new words too. */
  for (const s of ['authorization: hunter2x', 'authorization = hunter2x',
    'refreshToken: hunter2x', 'গোপন: hunter2x']) {
    assert.ok(!Logic.redactSensitiveText(s).includes('hunter2x'), s);
  }
  /* Ordinary collocations survive. */
  for (const s of ['verification email sent', 'recovery mode',
    'authorization header', 'one-time offer today', 'pin drop silence',
    'otp sent to phone', 'গোপন কথা বলো', 'password is required',
    'the password field is empty', 'token expired']) {
    assert.equal(Logic.redactSensitiveText(s), s, s);
  }
  /* Authorization Bearer: value gone, wording kept. */
  const bearer = Logic.redactSensitiveText(
    'Authorization Bearer abcdefgh12345678');
  assert.ok(!bearer.includes('abcdefgh'), bearer);
});

/* Audit P1-2: quoted "password" value, every quoting shape. */
test('redaction: quoted "password" value', () => {
  for (const s of ['"password": "hunter2x"', '"password" hunter2x',
    "'password': 'hunter2x'", "'password' hunter2x",
    '"password":"hunter2x"', 'password: "correct horse battery"']) {
    const out = Logic.redactSensitiveText(s);
    assert.ok(!out.includes('hunter2x') && !out.includes('horse'), s + ' -> ' + out);
  }
});

/* Audit P1-2: multi-word passphrase redacts to end/period. */
test('redaction: multi-word passphrase to end of sentence, guards', () => {
  assert.equal(
    Logic.redactSensitiveText('my password is correct horse battery'),
    'my password [গোপন]');
  assert.equal(
    Logic.redactSensitiveText('my passphrase is correct horse battery staple.'),
    'my passphrase [গোপন].');
  assert.equal(
    Logic.redactSensitiveText('password is correct horse battery. Next sentence'),
    'password [গোপন]. Next sentence');
  assert.equal(Logic.redactSensitiveText('password hunter2x extra words'),
    'password [গোপন]');
  assert.equal(
    Logic.redactSensitiveText('আমার পাসওয়ার্ড হলো সঠিক ঘোড়া ব্যাটারি। পরের কথা'),
    'আমার পাসওয়ার্ড [গোপন]। পরের কথা');
  /* Guards: status / ordinary sentences stay whole. */
  for (const s of ['my password is required to log in',
    'password is correct.', 'password was changed successfully',
    'password manager app', 'password field is empty',
    'পাসওয়ার্ড দিন', 'পাসওয়ার্ড দরকার']) {
    assert.equal(Logic.redactSensitiveText(s), s, s);
  }
  /* JSON neighbour after the value is not swallowed. */
  const json = Logic.redactSensitiveText('password: hunter2x, "user": "bob"');
  assert.ok(!json.includes('hunter2x') && json.includes('"bob"'), json);
});

/* Audit P1-3: goAway / normal close reconnect same key/model. */
test('live: goAway/normal-close reconnect same key/model, no budget burn, cap 3', () => {
  let state = Logic.liveFailoverPlan(['a', 'b'], ['m1', 'm2']).state;
  for (let i = 0; i < 3; i++) {
    const next = Logic.nextLiveAttempt(state, 'goAway');
    assert.equal(next.action, 'retry');
    assert.equal(next.keyIndex, 0, 'same key');
    assert.equal(next.model, 'm1', 'same model');
    assert.equal(next.attempts, 1, 'rotation budget untouched');
    assert.equal(next.goAwayReconnects, i + 1);
    assert.ok(next.delayMs > 0, 'reconnect backoff');
    state = next;
  }
  /* Past the reconnect cap it rotates instead of looping forever. */
  const rotated = Logic.nextLiveAttempt(state, 'goAway');
  assert.equal(rotated.action, 'retry');
  assert.equal(rotated.keyIndex, 1);
  assert.equal(rotated.attempts, 2);
  /* Normal close classifies as reconnect; abnormal stays other. */
  assert.equal(Logic.classifyLiveError('', 1000), 'normal-close');
  assert.equal(Logic.classifyLiveError('', 1001), 'normal-close');
  assert.equal(Logic.classifyLiveError('', 1006), 'other');
  const nc = Logic.nextLiveAttempt(
    Logic.liveFailoverPlan(['a', 'b'], ['m1']).state, 'normal-close');
  assert.equal(nc.keyIndex, 0);
  assert.equal(nc.attempts, 1);
  /* Panel wiring: goAway kind, established-only normal close,
   * backoff timer that stop cancels. */
  assert.match(panel, /liveAttemptFailed\('goAway'\)/);
  assert.match(panel, /if \(kind === 'normal-close' && !s\.setupDone\) kind = 'other';/);
  assert.match(panel, /s\.reconnectTimer = setTimeout/);
  assert.match(panel, /clearTimeout\(s\.reconnectTimer\)/);
});

/* Audit P1-3: rotation backoff + total attempt cap <= 12. */
test('live: rotation backoff grows, total attempts capped at 12', () => {
  const plan = Logic.liveFailoverPlan(
    Array.from({ length: 20 }, (_, i) => 'k' + i),
    ['m1', 'm2', 'm3', 'm4']);
  assert.ok(plan.attempts.length <= 12, 'plan capped');
  assert.equal(Logic.LIVE_MAX_TOTAL_ATTEMPTS, 12);
  assert.equal(Logic.LIVE_MAX_RECONNECTS, 3);
  let state = plan.state;
  const delays = [];
  let retries = 0;
  for (let i = 0; i < 30; i++) {
    const next = Logic.nextLiveAttempt(state, 'quota');
    if (next.action !== 'retry') {
      assert.equal(next.action, 'fallback');
      break;
    }
    retries++;
    delays.push(next.delayMs);
    assert.ok(next.totalAttempts <= 12, 'total cap');
    assert.ok(next.delayMs >= 500 && next.delayMs <= 8000, 'backoff bounds');
    state = next;
  }
  assert.ok(retries <= 11, 'initial attempt + retries <= 12, got ' + retries);
  assert.ok(delays[1] > delays[0], 'backoff grows: ' + delays.join(','));
  /* Reconnects count toward the total cap too. */
  let s2 = Logic.liveFailoverPlan(['a'], ['m1']).state;
  s2 = { ...s2, totalAttempts: 12 };
  assert.equal(Logic.nextLiveAttempt(s2, 'goAway').action, 'fallback');
  assert.equal(Logic.nextLiveAttempt(s2, 'quota').reason, 'attempt-cap');
});

/* Audit P1-4: confirmation vocabulary. */
test('vocab: trash/membership/subscription/upgrade/renew/downgrade/exit/unfriend + transliteration confirm', () => {
  const click = (label, mode) => Logic.confirmationDecision({
    mode, action: { a: 'click' },
    target: { label, tag: 'button', type: 'button' }
  });
  /* Confirm even in Allow (payment/delete tier). */
  for (const label of ['Move to trash', 'Trash', 'End membership',
    'Stop subscription', 'Upgrade', 'Renew', 'Downgrade', 'চেকআউট']) {
    assert.equal(click(label, 'ask').confirm, true, label + ' ask');
    assert.equal(click(label, 'allow').confirm, true, label + ' allow');
  }
  /* Confirm in Ask (consequential tier). */
  for (const label of ['Exit group', 'Unfriend', 'সাবমিট',
    'কনফার্ম করুন', 'ফলো করুন', 'আনফলো করুন', 'বন্ধ করে দিন']) {
    assert.equal(click(label, 'ask').confirm, true, label + ' ask');
  }
  assert.equal(click('Next', 'ask').confirm, false);
});

/* P2: providerKind exact origin; evil host/path never gets a Gemini key. */
test('providerKind: exact origin only, gemini keys never to evil origin', () => {
  assert.equal(Logic.providerKind(
    { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai' }),
    'gemini');
  for (const u of [
    'https://evil.generativelanguage.googleapis.com/v1',
    'https://generativelanguage.googleapis.com.evil.com/v1',
    'https://evil.com/generativelanguage.googleapis.com',
    'https://evil.com/?x=generativelanguage.googleapis.com',
    'http://generativelanguage.googleapis.com/v1',
    'https://generativelanguage.googleapis.com:8443/v1',
    'https://api.groq.com.evil.com/v1',
    'https://evil.com/api.groq.com',
    'https://openrouter.ai.evil.com/v1'
  ]) assert.equal(Logic.providerKind({ baseUrl: u }), 'custom', u);
  assert.equal(Logic.providerKind(
    { baseUrl: 'https://api.groq.com/openai/v1' }), 'groq');
  assert.equal(Logic.providerKind(
    { baseUrl: 'https://openrouter.ai/api/v1' }), 'openrouter');
  assert.deepEqual(Logic.geminiKeysFromLanes([{
    enabled: true, baseUrl: 'https://evil.com/generativelanguage.googleapis.com',
    keys: ['k1'], keyOrigin: 'https://evil.com'
  }]), []);
  assert.deepEqual(Logic.geminiKeysFromLanes([{
    enabled: true,
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keys: ['k1'], keyOrigin: 'https://generativelanguage.googleapis.com'
  }]), ['k1']);
});

/* P2: showCard cap <= 0 hides the card. */
test('showCard: cap <= 0 hides card, never builds it', () => {
  assert.equal(Fix.cardCapMs(60000,
    { running: true, deadline: Date.now() - 1000 }, false), 0);
  assert.ok(Fix.cardCapMs(60000,
    { running: true, deadline: Date.now() + 60000 }, false) > 0);
  assert.equal(Fix.cardCapMs(300000,
    { running: true, deadline: Date.now() - 1000 }, true), 300000);
  assert.match(panel,
    /if \(cap <= 0\) \{\s*card\.hidden = true;\s*card\.textContent = '';\s*resolve\(false\);/);
});

/* P2: saveSettings routeCache stale-clobber guard. */
test('saveSettings: routeCache re-read + merge, fresh entries survive', () => {
  const fresh = { a: { verified: true }, b: { verified: true } };
  const ours = { b: { verified: true, newer: 1 }, c: { verified: true } };
  const merged = Fix.mergeRouteCacheForSave(fresh, ours);
  assert.deepEqual(Object.keys(merged).sort(), ['a', 'b', 'c']);
  assert.equal(merged.b.newer, 1, 'ours wins on conflict');
  assert.match(panel, /Fix\.mergeRouteCacheForSave\(freshCache, state\.routeCache\)/);
  assert.match(panel, /settingsToSave\.routeCache = state\.routeCache;/);
  /* Re-read failure omits routeCache from the write entirely. */
  assert.match(panel, /no re-read, no routeCache write/);
});

/* P2: known-embed signin/login path pauses. */
test('known embed: signin/login path is not exempt, pauses', () => {
  for (const src of ['https://www.youtube.com/signin',
    'https://www.youtube.com/login?next=/embed/x',
    'https://vimeo.com/log-in',
    'https://www.google.com/maps/signin']) {
    assert.equal(Logic.isKnownEmbedFrame(src), false, src);
    const s = Logic.classifySafety({ elements: [],
      iframes: [{ src, crossOrigin: true, visible: true }] });
    assert.equal(s.pause, true, src);
  }
  /* Real embeds still exempt; signin in the QUERY is not a path. */
  assert.equal(Logic.isKnownEmbedFrame(
    'https://www.youtube.com/embed/x'), true);
  assert.equal(Logic.isKnownEmbedFrame(
    'https://www.youtube.com/watch?v=signin'), true);
  assert.equal(Logic.isKnownEmbedFrame(
    'https://www.google.com/maps/embed?pb=x'), true);
});

/* P2: voice toggle-off final transcript never auto-starts. */
test('voice: toggle-off final transcript fills but never auto-starts', () => {
  assert.equal(Fix.voiceShouldAutoStart(
    { autoStartChecked: true, toggledOff: true }), false);
  assert.equal(Fix.voiceShouldAutoStart(
    { autoStart: true, suppressAutoStart: true }), false);
  assert.equal(Fix.voiceShouldAutoStart(
    { autoStartChecked: true }), true);
  assert.equal(Fix.voiceShouldAutoStart({}), false);
  assert.match(panel, /voiceRecognition\._baToggledOff = true;/);
  assert.match(panel, /suppressAutoStart: !!rec\._baToggledOff/);
});
