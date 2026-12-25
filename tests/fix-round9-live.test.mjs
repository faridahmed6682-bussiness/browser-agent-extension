import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const Logic = require('../src/logic.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const panel = read('src/panel.js');

/* Live failure: "ফেসবুক চালাও" on a store tab was not Tier0, the
 * snapshot injection into the restricted page threw a raw English
 * error, and the command never happened. */

/* 1. Tier0 navigate verbs, both orders, locative included. */
test('tier0: চালাও/চালান/ওপেন করো/খুলে দাও/ঢোকো/লোকেটিভ যাও', () => {
  const fb = 'https://www.facebook.com';
  for (const goal of [
    'ফেসবুক চালাও', 'ফেসবুক চালান', 'চালাও ফেসবুক', 'চালান ফেসবুক',
    'ফেসবুক ওপেন করো', 'ওপেন করো ফেসবুক',
    'ফেসবুক খুলে দাও', 'খুলে দাও ফেসবুক',
    'ফেসবুকে যাও', 'যাও ফেসবুকে', 'ফেসবুকে ঢোকো', 'ঢোকো ফেসবুকে',
    'facebook চালাও', 'ফেসবুক চালাও।'
  ]) {
    assert.deepEqual(Logic.parseLocalCommand(goal),
      { a: 'navigate', local: true, url: fb }, goal);
  }
  assert.equal(Logic.parseLocalCommand('ইউটিউবে যাও').url,
    'https://www.youtube.com');
  assert.equal(Logic.parseLocalCommand('গুগলে যাও').url,
    'https://www.google.com');
  assert.equal(Logic.parseLocalCommand('উইকিপিডিয়ায় যাও').url,
    'https://www.wikipedia.org');
  assert.equal(Logic.parseLocalCommand('example.com চালাও').url,
    'https://example.com');
  assert.equal(Logic.parseLocalCommand('example.com-এ যাও').url,
    'https://example.com');
  assert.equal(Logic.parseLocalCommand('https://example.com/x খুলে দাও').url,
    'https://example.com/x');
  /* Existing Tier0 commands unchanged. */
  assert.equal(Logic.parseLocalCommand('নিচে যাও').a, 'scroll');
  assert.equal(Logic.parseLocalCommand('পেছনে যাও').a, 'back');
  assert.equal(Logic.parseLocalCommand('থামো').a, 'stop');
});

test('tier0: false positives stay null (go to the model)', () => {
  for (const goal of [
    'গান চালাও', 'দরজা খুলে দাও', 'বাজারে যাও', 'ঢাকায় যাও',
    'ফেসবুক চালাও আর মেসেজ দেখো', 'ফেসবুকে যাওয়ার উপায় বলো',
    'ফেসবুকের খবর বলো', 'ফেসবুক বন্ধ করো', 'চালাও', 'ওপেন করো',
    'খুলে দাও', 'ফেসবুক চালানো শেখাও', 'এই পেজে দামটা খুঁজে বলো'
  ]) {
    assert.equal(Logic.parseLocalCommand(goal), null, goal);
  }
});

/* 2. Restricted tabs. */
test('isRestrictedTabUrl: stores/system/extension pages only', () => {
  for (const url of [
    'https://chromewebstore.google.com/detail/abc',
    'https://chrome.google.com/webstore/detail/abc',
    'https://chrome.google.com/webstore',
    'https://addons.mozilla.org/en-US/firefox/addon/x/',
    'https://accounts.firefox.com/settings',
    'https://support.mozilla.org/en-US/kb/x',
    'chrome://extensions', 'chrome://settings',
    'about:config', 'about:addons',
    'moz-extension://abc/panel.html',
    'chrome-extension://abc/panel.html',
    ''
  ]) {
    assert.equal(Logic.isRestrictedTabUrl(url), true, url);
  }
  for (const url of [
    'https://www.facebook.com/', 'https://www.youtube.com/',
    'https://chrome.google.com/other',
    'https://addons.mozilla.org.evil.com/',
    'https://evil.example/addons.mozilla.org',
    'https://example.com/webstore'
  ]) {
    assert.equal(Logic.isRestrictedTabUrl(url), false, url);
  }
});

/* 3. Bengali friendly errors; mapped raw English never shown. */
test('friendlyErrorBn maps browser errors to Bengali', () => {
  const cases = [
    ['Cannot access contents of url "https://chromewebstore.google.com/". ' +
     'Extension manifest must request permission to access this host.',
     /স্টোর\/সিস্টেম পেজ/, 'Cannot access'],
    ['The extensions gallery cannot be scripted.',
     /স্টোর\/সিস্টেম পেজ/, 'gallery'],
    ['Receiving end does not exist.', /যোগাযোগ হয়নি/, 'Receiving end'],
    ['Could not establish connection. Receiving end does not exist.',
     /যোগাযোগ হয়নি/, 'Could not'],
    ['No tab with id: 42.', /ট্যাবটা আর নেই/, 'No tab'],
    ['timeout:snapshot', /সময় শেষ/, 'timeout'],
    ['Missing host permission for the tab', /অনুমতি/, 'host permission'],
    ['block-origin', /Block/, null]
  ];
  for (const [raw, want, rawLeak] of cases) {
    const out = Logic.friendlyErrorBn(new Error(raw));
    assert.match(out, want, raw);
    assert.match(out, /[\u0980-\u09FF]/, 'Bengali: ' + raw);
    if (rawLeak) assert.ok(!out.includes(rawLeak), 'no raw leak: ' + raw);
  }
  /* Unknown errors keep the original for debugging; empty is safe. */
  assert.match(Logic.friendlyErrorBn('weird failure 7'), /weird failure 7/);
  assert.match(Logic.friendlyErrorBn(null), /কিছু একটা ভুল হয়েছে/);
  assert.match(Logic.friendlyErrorBn(''), /কিছু একটা ভুল হয়েছে/);
});

/* 4. Source order: local navigate/back runs BEFORE any snapshot,
 *    with the destination confirmation gate in between. */
test('panel: pre-snapshot local navigate/back, gates kept', () => {
  const localIdx = panel.indexOf('Pre-snapshot Tier0 navigate/back');
  const snapIdx = panel.indexOf("sendToTab(tab.id, { type: 'snapshot' })");
  assert.ok(localIdx > 0 && snapIdx > localIdx,
    'local navigate/back before snapshot');
  const block = panel.slice(localIdx, snapIdx);
  const decisionIdx = block.indexOf('Logic.confirmationDecision({');
  const navIdx = block.indexOf('navigateWorkTab(cand.tab, localAction.url)');
  assert.ok(decisionIdx > 0 && navIdx > decisionIdx,
    'destination confirmation gate before navigating');
  assert.match(block, /localDecision\.blocked/);
  assert.match(block, /confirmCard\(\{/);
  assert.match(block, /api\.tabs\.goBack\(cand\.tab\.id\)/);
  /* No pinned tab still runs a Tier0 navigate (tab is created). */
  assert.match(panel,
    /if \(!cand\.tab && !\(localAction && localAction\.a === 'navigate'\)\)/);
});

/* 5. Restricted handling: new active tab + repin, explanation
 *    without injection/model for other goals, sendToTab contract. */
test('panel: restricted tab navigate creates+repins, else explains', () => {
  assert.match(panel, /Logic\.isRestrictedTabUrl\(tab\.url\)/);
  assert.match(panel,
    /api\.tabs\.create\(\{ url: url, active: true \}\)/);
  assert.match(panel, /state\.pinnedTabId = newTab\.id;/);
  assert.match(panel,
    /api\.tabs\.update\(tab\.id, \{ url: url, active: true \}\)/);
  const explainIdx = panel.indexOf(
    'if (cand.tab && Logic.isRestrictedTabUrl(cand.tab.url))');
  const snapIdx = panel.indexOf("sendToTab(tab.id, { type: 'snapshot' })");
  assert.ok(explainIdx > 0 && explainIdx < snapIdx,
    'restricted explanation before any snapshot');
  assert.match(panel, /log\(RESTRICTED_TAB_BN, 'err'\);/);
  /* executeScript rejection -> {ok:false, restricted:true}. */
  assert.match(panel, /return \{ ok: false, restricted: true,/);
  const injectIdx = panel.indexOf('api.scripting.executeScript');
  const restrictedIdx = panel.indexOf('restricted: true', injectIdx);
  assert.ok(injectIdx > 0 && restrictedIdx > injectIdx);
});

/* 6. Raw error logs are gone; friendlyErrorBn is applied. */
test('panel: no raw error-message logs', () => {
  assert.ok(!/log\([^\n]*\b(?:e|err|error)\.message/.test(panel),
    'no raw error.message in any log call');
  assert.ok(!panel.includes('String(err && err.message || err)'),
    'no raw err.message log');
  const uses = panel.match(/Logic\.friendlyErrorBn\(/g) || [];
  assert.ok(uses.length >= 6, 'friendlyErrorBn applied: ' + uses.length);
});

/* 7. Host access: contains() fallback on request rejection and a
 *    one-tap Allow card when not granted. */
test('panel: ensureHostAccess fallback + permission card', () => {
  const fnIdx = panel.indexOf('function ensureHostAccess()');
  const fn = panel.slice(fnIdx, panel.indexOf('function permissionCard()'));
  assert.match(fn, /api\.permissions\.request\(\{ origins: \['<all_urls>'\] \}\)/);
  assert.match(fn, /\.catch\(function \(\) \{ return containsFallback\(\); \}\)/,
    'request rejection falls back to contains()');
  assert.match(fn, /api\.permissions\.contains\(\{ origins: \['<all_urls>'\] \}\)/);
  assert.match(panel, /function permissionCard\(\)/);
  assert.match(panel, /yes\.textContent = 'অনুমতি দিন';/);
  assert.match(panel, /hasAccess = await permissionCard\(\);/);
  /* Stale deadline cleared so the card is not instantly timed out. */
  assert.match(panel, /state\.deadline = 0;/);
});

/* 8. After Start the work tab comes to the front. */
test('panel: auto-switch to work tab after start', () => {
  assert.match(panel,
    /api\.tabs\.update\(tabId, \{ active: true \}\)/);
  const switchIdx = panel.indexOf('await activateWorkTab(state.pinnedTabId);');
  const snapIdx = panel.indexOf("sendToTab(tab.id, { type: 'snapshot' })");
  assert.ok(switchIdx > 0 && switchIdx < snapIdx,
    'work tab activated before the run loop snapshot');
});

/* 9. Voice wiring: overlay message, guarded mic, bn-BD, interim
 *    fill, checkbox auto-start, stop words, unsupported message. */
test('panel: voice-command + micBtn wiring, all guarded', () => {
  assert.match(panel, /msg\.type === 'voice-command'/);
  assert.match(panel, /api\.runtime\.onMessage\.addListener/);
  assert.match(panel, /var micBtnEl = \$\('micBtn'\);\n  if \(micBtnEl\)/);
  assert.match(panel, /globalThis\.SpeechRecognition \|\|\n      globalThis\.webkitSpeechRecognition/);
  assert.match(panel, /rec\.lang = 'bn-BD';/);
  assert.match(panel, /rec\.interimResults = true;/);
  assert.match(panel, /\$\('voiceAutoStart'\)/);
  assert.match(panel, /autoEl\.checked/);
  assert.match(panel, /থামো\|থামুন\|বন্ধ করো\|বন্ধ করুন/);
  assert.match(panel, /এই ব্রাউজারে ভয়েস শোনার সুবিধা নেই/);
  assert.match(panel, /function stopRun\(\)/);
  assert.match(panel, /\$\('stop'\)\.addEventListener\('click', stopRun\);/);
});
