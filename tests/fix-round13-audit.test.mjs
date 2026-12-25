import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const Logic = require('../src/logic.js');
const Fix = require('../src/panel.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const panel = read('src/panel.js');
const content = read('src/content.js');

const NOW = 1_700_000_000_000;
const keys = n => Array.from({ length: n }, (_, i) => 'secret-key-' + i);

test('round13: voiceAutoStart, liveModel, and siteModes serialize via persistSettings', () => {
  assert.match(panel, /persistSettings\('voice-auto-start', async function \(\)/);
  assert.match(panel, /persistSettings\('live-model', async function \(\)/);
  assert.match(panel, /persistSettings\('site-mode', async function \(\)/);
});

test('round13: preset/clear/delete restore in-memory state when re-read fails', () => {
  assert.match(panel, /var prevLanesPreset = JSON\.parse\(JSON\.stringify\(state\.lanes\)\);/);
  assert.match(panel, /if \(!mergedPreset\) \{\s*state\.lanes = prevLanesPreset;/);
  assert.match(panel, /var prevLanesClear = JSON\.parse\(JSON\.stringify\(state\.lanes\)\);/);
  assert.match(panel, /if \(!mergedClear\) \{\s*state\.lanes = prevLanesClear;/);
  assert.match(panel, /var prevLocallyDeleted = Object\.assign\(\{\}, state\.locallyDeletedLaneIds\);/);
  assert.match(panel, /if \(!mergedDel\) \{\s*state\.lanes = prevLanesDel;[\s\S]{0,260}state\.locallyDeletedLaneIds = prevLocallyDeleted;/);
});

test('round13: bulk paste origin tracking blocks cross-provider rebind on direct baseUrl edit', () => {
  assert.match(panel, /pendingBulkOrigins: \{\}/);
  assert.match(panel, /var pastedOrigin = state\.pendingBulkOrigins\[laneIdForBulk\] \|\| '';/);
  assert.match(panel, /if \(pastedOrigin && domOrigin && pastedOrigin !== domOrigin\) \{/);
  assert.match(panel, /clearPendingBulk\(\[laneIdForBulk\]\);/);
  assert.match(panel, /oldOrigin: state\.pendingBulkOrigins\[lane\.id\] \|\|\s*Logic\.originOf\(current\.baseUrl\)/);
});

test('round13: expanded Bengali and English stop variants always classify as stop', () => {
  const intent = t => Logic.classifyInterrupt(t, { status: 'running' }).intent;
  for (const t of [
    'থামো', 'থামাও', 'থামিয়ে দাও', 'থামিয়ে দিন', 'স্টপ',
    'স্টপ করো', 'স্টপ করুন', 'কাজ থামাও', 'কাজটা থামাও',
    'কাজ থামিয়ে দাও', 'থামো দয়া করে', 'থামো ভাই',
    'থামো থামো', 'বন্ধ করে দিন', 'stop working',
    'stop running', 'stop everything', 'stop all',
    'stop the agent', 'stop right now', 'please stop working',
    'abort', 'halt', 'cancel everything'
  ]) {
    assert.equal(intent(t), 'stop', t);
  }
  // Negations, questions, and object-specific tasks stay protected.
  assert.equal(intent('থামো না'), 'resume');
  assert.equal(intent("don't stop"), 'resume');
  assert.equal(intent('ভিডিও বন্ধ করো'), 'new-task');
  assert.equal(intent('stop the video'), 'new-task');
  assert.equal(intent('কীভাবে থামো'), 'new-task');
  assert.equal(intent('থামুন প্লিজ'), 'pause');
  // Mini mic fast-path and idle voice handler cover expanded stops.
  assert.match(content, /থামাও\|থামিয়ে দাও\|থামিয়ে দিন\|স্টপ/);
  assert.match(panel, /Logic\.classifyInterrupt\(text, \{ status: 'running' \}\)\.intent === 'stop'/);
});

test('round13: Gemini Live cursorHash never regresses when rotating to fallback models', () => {
  const ks = keys(20);
  const models = ['m1', 'm2', 'm3', 'm4'];
  const plan = Logic.liveFailoverPlan(ks, models, { now: NOW });
  const reserved = Fix.allocateLivePairs(
    models.map((model, modelIndex) =>
      Logic.liveFailoverPlan(ks, [model], { now: NOW })
        .attempts.map(a => ({ keyIndex: a.keyIndex, modelIndex, model }))),
    Logic.LIVE_MAX_TOTAL_ATTEMPTS);
  plan.attempts = reserved;
  plan.state.pairs = reserved.slice();
  plan.state.keyIndex = reserved[0].keyIndex;
  plan.state.modelIndex = reserved[0].modelIndex;
  plan.state.model = reserved[0].model;
  plan.state.triedKeys = [reserved[0].keyIndex];
  plan.state.cursorHash = Logic.liveCursorAfter(
    plan.state.keyHashes,
    plan.state.keyIndexes.indexOf(reserved[0].keyIndex));

  let s = plan.state;
  for (let i = 0; i < 20; i++) {
    const next = Logic.nextLiveAttempt(s, 'quota');
    if (next.action !== 'retry') {
      assert.equal(next.action, 'fallback');
      assert.equal(next.cursorHash, Logic.liveKeyHash(ks[8]),
        'fallback cursor stays at key 9 instead of regressing to key 2');
      break;
    }
    if (next.modelIndex > 0) {
      assert.equal(next.cursorHash, Logic.liveKeyHash(ks[8]),
        `model ${next.model} must not regress cursorHash past m1 key 8`);
    }
    s = next;
  }
});

test('round13: activateWorkTab focuses work window and showCard restores mini overlay', () => {
  const fnStart = panel.indexOf('async function activateWorkTab(tabId)');
  const fnSlice = panel.slice(fnStart, fnStart + 600);
  assert.match(fnSlice, /api\.tabs\.update\(tabId, \{ active: true \}\)/);
  assert.match(fnSlice, /api\.windows\.update\(wid, \{ focused: true \}\)/);
  const cardStart = panel.indexOf('if (answeredByUser && plan.returnToWork)');
  const cardSlice = panel.slice(cardStart, cardStart + 300);
  assert.match(cardSlice, /miniSend\('mini-show', state\.miniText, state\.miniCollapsed\)/);
});
