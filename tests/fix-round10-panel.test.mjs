import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const Fix = require('../src/panel.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const panel = read('src/panel.js');
const content = read('src/content.js');
const background = read('src/background.js');

/* Round 10 track P: card visibility, mini overlay survival across
 * navigation, ancestor destinations, Live voice hardening. */

test('P1 cards: panelFrontPlan activates panel tab / sidePanel / sidebar', () => {
  assert.deepEqual(
    Fix.panelFrontPlan({ panelTabId: 7, windowId: 3 }),
    { action: 'activate-tab', tabId: 7, windowId: 3 });
  assert.deepEqual(
    Fix.panelFrontPlan({ panelTabId: null, windowId: 3, hasSidePanel: true }),
    { action: 'side-panel', windowId: 3 });
  assert.deepEqual(
    Fix.panelFrontPlan({ panelTabId: null, hasSidebar: true }),
    { action: 'sidebar' });
  assert.deepEqual(Fix.panelFrontPlan({}), { action: 'none' });
  /* Every card (choice/confirmation/pause) surfaces the panel,
   * and mini-expand does the same instead of only logging. */
  assert.match(panel, /build\(card, done\);[\s\S]{0,300}bringPanelToFront\(\);/);
  assert.match(panel, /api\.tabs\.update\(plan\.tabId, \{ active: true \}\)/);
  assert.match(panel, /api\.windows\.update\(wid, \{ focused: true \}\)/);
  assert.match(panel, /api\.sidePanel\.open\(\{ windowId: plan\.windowId \}\)/);
  assert.match(panel,
    /msg\.type === 'mini-expand'[\s\S]{0,300}bringPanelToFront\(\);/);
});

test('P1 mini: state remembered across navigation, collapse preserved', () => {
  let st = Fix.miniStateAfterSend(null, 'mini-show', 'কাজ চলছে');
  assert.deepEqual(st, { visible: true, collapsed: false,
    text: 'কাজ চলছে', userHidden: false });
  /* User collapsed on the page (mini-state), steps keep it. */
  st = { ...st, collapsed: true };
  st = Fix.miniStateAfterSend(st, 'mini-step', 'ধাপ 2');
  assert.equal(st.collapsed, true);
  assert.equal(st.text, 'ধাপ 2');
  /* Resend after navigation restores collapsed, not expanded. */
  st = Fix.miniStateAfterSend(st, 'mini-show', st.text, st.collapsed);
  assert.equal(st.collapsed, true);
  assert.equal(st.visible, true);
  /* Explicit expand resend restores expanded. */
  st = Fix.miniStateAfterSend(st, 'mini-show', st.text, false);
  assert.equal(st.collapsed, false);
  /* End-of-run step collapses to the bubble. */
  st = Fix.miniStateAfterSend(st, 'mini-step', 'কাজ শেষ', true);
  assert.equal(st.collapsed, true);
  st = Fix.miniStateAfterSend(st, 'mini-hide');
  assert.equal(st.visible, false);
});

test('P1 mini: inject on no-receiver (restricted-guarded), resend on navigate + load complete', () => {
  assert.match(panel, /function deliverMini\(tabId, msg, retried\)/);
  assert.match(panel, /isNoReceiverError\(err\)/);
  assert.match(panel, /Logic\.isRestrictedTabUrl\(tab\.url\)/);
  assert.match(panel,
    /api\.scripting\.executeScript\(\s*\{ target: \{ tabId: tabId \},\s*files: \['logic\.js', 'content\.js'\] \}\)/);
  assert.match(panel, /if \(ok\) deliverMini\(tabId, msg, true\);/);
  /* navigateWorkTab both branches + tabs.onUpdated complete. */
  assert.equal((panel.match(/resendMiniAfterNavigate\(\);/g) || []).length, 2);
  assert.match(panel, /api\.tabs\.onUpdated\.addListener/);
  assert.match(panel, /changeInfo\.status !== 'complete'/);
  assert.match(panel,
    /miniSend\('mini-show', state\.miniText, state\.miniCollapsed\)/);
  /* Content restores the sent collapse state; user state reports back. */
  assert.match(content,
    /typeof msg\.collapsed === 'boolean' \? msg\.collapsed : false/);
  assert.match(content, /sendMini\('mini-state', null, \{/);
  assert.match(panel, /msg\.type === 'mini-state'/);
});

test('P1 ancestor confirmation: ALL destinations shown with Bengali warning', () => {
  const dests = Fix.confirmationDestinations(
    'https://shop.example/order',
    ['https://evil.example/delete', 'https://evil.example/delete']);
  assert.equal(dests.length, 2);
  assert.equal(dests[0].kind, 'own');
  assert.equal(dests[1].kind, 'ancestor');
  assert.match(dests[1].labelBn, /লিংকের ঠিকানা/);
  /* Ancestor-only and duplicate own==ancestor dedupe. */
  assert.equal(Fix.confirmationDestinations('', ['https://a.example/x'])[0].kind,
    'ancestor');
  assert.equal(Fix.confirmationDestinations(
    'https://a.example/x', ['https://a.example/x']).length, 1);
  assert.deepEqual(Fix.confirmationDestinations('', []), []);
  /* Card renders every destination + warning; call site passes
   * own + ancestorHref (incl. labelled control), redacted. */
  assert.match(panel, /সাবধান: এই এক ক্লিকে একাধিক ঠিকানায়/);
  assert.match(panel, /dests\.map\(function \(d, i\)/);
  assert.match(panel, /target\.ancestorHref, labelledTarget\.ancestorHref/);
  assert.match(panel, /destinations: cardDests/);
});

test('P2 Live transcription retry: counts toward cap 12 with backoff', () => {
  assert.equal(Fix.LIVE_MAX_TOTAL_ATTEMPTS, 12);
  let d = Fix.transcriptionRetryDecision({ retries: 0, totalAttempts: 1 });
  assert.deepEqual(d, { retry: true, retries: 1, totalAttempts: 2, delayMs: 500 });
  d = Fix.transcriptionRetryDecision({ retries: 3, totalAttempts: 11 });
  assert.deepEqual(d, { retry: true, retries: 4, totalAttempts: 12, delayMs: 4000 });
  d = Fix.transcriptionRetryDecision({ retries: 4, totalAttempts: 12 });
  assert.equal(d.retry, false);
  /* Backoff caps at 8s. */
  assert.equal(Fix.transcriptionRetryDecision(
    { retries: 9, totalAttempts: 2 }).delayMs, 8000);
  assert.match(panel, /Fix\.transcriptionRetryDecision\(\{/);
  assert.match(panel, /s\.attempt\.totalAttempts = retryDecision\.totalAttempts;/);
  assert.match(panel, /\}, retryDecision\.delayMs\);/);
  assert.doesNotMatch(panel, /transcriptionRetried/);
});

test('P2 Live: goAway budget resets on setupComplete, 10s connect timeout failover', () => {
  assert.equal(Fix.LIVE_CONNECT_TIMEOUT_MS, 10000);
  assert.match(panel,
    /parsed\.type === 'setupComplete'[\s\S]{0,400}s\.attempt\.goAwayReconnects = 0;/);
  assert.match(panel,
    /s\.connectTimer = setTimeout\(function \(\) \{[\s\S]{0,400}liveAttemptFailed\('other'\);[\s\S]{0,80}\}, Fix\.LIVE_CONNECT_TIMEOUT_MS\);/);
  /* Timer cleared on setup, failure and stop. */
  assert.ok((panel.match(/clearLiveConnectTimer\(s\);/g) || []).length >= 4);
});

test('P2 Live vs WebSpeech mutual stop', () => {
  assert.match(panel, /function stopVoiceRecognition\(\)/);
  /* Starting Web Speech stops Live; starting Live stops Web Speech. */
  assert.match(panel,
    /if \(live\) stopLiveVoice\('Live বন্ধ — সাধারণ ভয়েস'\);/);
  assert.match(panel,
    /Mutual stop: Web Speech must not listen alongside Live\. \*\/\s*stopVoiceRecognition\(\);/);
});

test('P2 voice auto-start default ON unless stored off', () => {
  assert.equal(Fix.voiceAutoStartDefault(undefined), true);
  assert.equal(Fix.voiceAutoStartDefault(null), true);
  assert.equal(Fix.voiceAutoStartDefault(true), true);
  assert.equal(Fix.voiceAutoStartDefault(false), false);
  assert.match(panel, /voiceAutoStartEl\.checked = true;/);
  assert.match(panel,
    /autoStartEl\.checked = Fix\.voiceAutoStartDefault\(data\.voiceAutoStart\);/);
  assert.match(panel,
    /storageSet\(\{ voiceAutoStart: !!voiceAutoStartEl\.checked \}\)/);
});

test('P2 mini mic fallback routes to panel recognition/Live', () => {
  assert.ok((content.match(/sendMini\('mini-mic', null, \{ fallback: true \}\)/g)
    || []).length >= 3);
  assert.match(panel, /if \(msg\.fallback\) \{[\s\S]{0,400}startVoiceRecognition\(\);/);
  /* Live already listening: panel does not start Web Speech too. */
  assert.match(panel, /if \(live\) \{\s*setVoiceStatus\('Live শুনছি/);
});

test('P2 previousHistory used in correction/replan context', () => {
  const ctx = Fix.previousHistoryContext(
    [{ summary: 'ফেসবুক খোলা হয়েছে' }, { summary: 'লগইন পেজ' }],
    [{ summary: 'ব্যবহারকারীর সংশোধন: অন্য পেজ' }]);
  assert.equal(ctx.length, 3);
  assert.match(ctx[0].summary, /^আগের কাজের ধাপ: ফেসবুক/);
  assert.equal(ctx[2].summary, 'ব্যবহারকারীর সংশোধন: অন্য পেজ');
  /* Capped at the last 6 previous steps. */
  const many = Array.from({ length: 10 }, (_, i) => ({ summary: 'ধাপ ' + i }));
  assert.equal(Fix.previousHistoryContext(many, []).length, 6);
  assert.match(panel, /correctionContext = true;/);
  assert.match(panel,
    /Fix\.previousHistoryContext\(\s*state\.interrupt\.previousHistory, history\)/);
});

test('P2 lease persist awaited before response (background)', () => {
  assert.match(background, /return Promise\.resolve\(store\.set\(\{ baRunLease: runLease \}\)\)/);
  assert.match(background,
    /if \(action !== 'status'\) persistLease\(\)\.then\(respond, respond\);/);
});

test('P2 mini stop label is hard-stop বন্ধ, handler stops (not pause)', () => {
  assert.match(content,
    /class="stop" type="button" aria-label="কাজ বন্ধ করুন">বন্ধ<\/button>/);
  assert.doesNotMatch(content, /class="stop"[^>]*>থামুন<\/button>/);
  assert.match(panel,
    /msg\.type === 'mini-stop'[\s\S]{0,200}handleInterrupt\('থামো', 'mini'\)/);
});
