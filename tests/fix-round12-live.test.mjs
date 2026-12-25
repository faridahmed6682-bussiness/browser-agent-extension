/* Round 12 Live fix: model-fallback reserve within the
 * 12-attempt cap, transient same-pair retry, post-setupComplete
 * idle/activity timeout, serialized persistLiveState.
 * Pure helpers + mocked queue + static panel wiring only —
 * no socket, no real key, no network. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const Logic = require('../src/logic.js');
const Fix = require('../src/panel.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const panel = read('src/panel.js');

const NOW = 1_700_000_000_000;
const keys = n => Array.from({ length: n }, (_, i) => 'secret-key-' + i);
const pairs = (modelIndex, n) => Array.from({ length: n }, (_, i) => ({
  keyIndex: i, modelIndex, model: 'm' + (modelIndex + 1)
}));
const counts = list => list.reduce((acc, p) => {
  acc[p.modelIndex] = (acc[p.modelIndex] || 0) + 1;
  return acc;
}, {});

test('reserve: >=12 keys cannot starve the next model (8+4 / 8+2+1+1)', () => {
  assert.equal(Fix.LIVE_MODEL_RESERVE, 4);
  /* Two models, 20 keys each: exact 8+4 split. */
  let alloc = Fix.allocateLivePairs([pairs(0, 20), pairs(1, 20)], 12);
  assert.equal(alloc.length, 12);
  assert.deepEqual(counts(alloc), { 0: 8, 1: 4 });
  assert.equal(alloc[8].model, 'm2', 'next model reached in-session');
  /* Four models (the preset list), 20 keys: every model gets a
   * slot, the spare reserve goes to the second model. */
  alloc = Fix.allocateLivePairs(
    [pairs(0, 20), pairs(1, 20), pairs(2, 20), pairs(3, 20)], 12);
  assert.equal(alloc.length, 12);
  assert.deepEqual(counts(alloc), { 0: 8, 1: 2, 2: 1, 3: 1 });
  /* Custom + 4 presets = 5 models: still all reachable. */
  alloc = Fix.allocateLivePairs(
    [0, 1, 2, 3, 4].map(i => pairs(i, 20)), 12);
  assert.deepEqual(counts(alloc), { 0: 8, 1: 1, 2: 1, 3: 1, 4: 1 });
  /* Exactly 12 keys was the starvation boundary. */
  alloc = Fix.allocateLivePairs([pairs(0, 12), pairs(1, 12)], 12);
  assert.deepEqual(counts(alloc), { 0: 8, 1: 4 });
});

test('reserve: unused slots flow on, small pools keep model-major order', () => {
  /* 3 keys x 4 models: the full old plan, unchanged order. */
  let alloc = Fix.allocateLivePairs(
    [pairs(0, 3), pairs(1, 3), pairs(2, 3), pairs(3, 3)], 12);
  assert.equal(alloc.length, 12);
  assert.deepEqual(counts(alloc), { 0: 3, 1: 3, 2: 3, 3: 3 });
  assert.deepEqual(alloc.map(p => p.modelIndex),
    [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3]);
  /* 5 keys: m4 was unreachable model-major (5+5+2), now reserved. */
  alloc = Fix.allocateLivePairs(
    [pairs(0, 5), pairs(1, 5), pairs(2, 5), pairs(3, 5)], 12);
  assert.deepEqual(counts(alloc), { 0: 5, 1: 5, 2: 1, 3: 1 });
  /* Cooled/short first model: its unused slots flow to m2,
   * later models still guaranteed theirs. */
  alloc = Fix.allocateLivePairs(
    [pairs(0, 2), pairs(1, 20), pairs(2, 20), pairs(3, 20)], 12);
  assert.deepEqual(counts(alloc), { 0: 2, 1: 8, 2: 1, 3: 1 });
  /* First model fully cooled: m2 takes the bulk, m3/m4 reserved. */
  alloc = Fix.allocateLivePairs(
    [[], pairs(1, 20), pairs(2, 20), pairs(3, 20)], 12);
  assert.deepEqual(counts(alloc), { 1: 10, 2: 1, 3: 1 });
  /* Single model / empty inputs. */
  assert.equal(Fix.allocateLivePairs([pairs(0, 20)], 12).length, 12);
  assert.deepEqual(Fix.allocateLivePairs([], 12), []);
  assert.deepEqual(Fix.allocateLivePairs([[], []], 12), []);
  assert.deepEqual(Fix.allocateLivePairs(null, 12), []);
});

/* Build a plan exactly as the panel does: full Logic plan for
 * state, per-model Logic plans re-allocated with the reserve. */
function reservedPlan(ks, models, opts = {}) {
  const plan = Logic.liveFailoverPlan(ks, models,
    { now: NOW, ...opts });
  const reserved = Fix.allocateLivePairs(
    models.map((model, modelIndex) =>
      Logic.liveFailoverPlan(ks, [model], { now: NOW, ...opts })
        .attempts.map(a => ({
          keyIndex: a.keyIndex, modelIndex, model }))),
    Logic.LIVE_MAX_TOTAL_ATTEMPTS);
  if (reserved.length) {
    plan.attempts = reserved;
    plan.state.pairs = reserved.slice();
    plan.state.keyIndex = reserved[0].keyIndex;
    plan.state.modelIndex = reserved[0].modelIndex;
    plan.state.model = reserved[0].model;
    plan.state.triedKeys = [reserved[0].keyIndex];
    plan.state.cursorHash = Logic.liveCursorAfter(
      plan.state.keyHashes,
      plan.state.keyIndexes.indexOf(reserved[0].keyIndex));
  }
  return plan;
}

test('reserve in-session: quota through 20 keys reaches model 2', () => {
  const ks = keys(20);
  const plan = reservedPlan(ks, ['m1', 'm2', 'm3', 'm4']);
  assert.equal(plan.attempts.length, 12);
  assert.deepEqual(counts(plan.attempts), { 0: 8, 1: 2, 2: 1, 3: 1 });
  assert.ok(!JSON.stringify(plan).includes('secret-key-'),
    'reserved plan carries indexes/hashes only');
  /* Walk quota failures: m2 is attempted in the same session,
   * total never exceeds the cap, then fallback. */
  let state = plan.state;
  const triedModels = [state.model];
  for (let i = 0; i < 20; i++) {
    const next = Logic.nextLiveAttempt(state, 'quota');
    if (next.action !== 'retry') {
      assert.equal(next.action, 'fallback');
      break;
    }
    assert.ok(next.totalAttempts <= 12, 'cap respected');
    triedModels.push(next.model);
    state = next;
  }
  assert.deepEqual(triedModels,
    ['m1', 'm1', 'm1', 'm1', 'm1', 'm1', 'm1', 'm1',
     'm2', 'm2', 'm3', 'm4']);
});

test('reserve in-session: model error on m1 falls to m2, not fallback', () => {
  const plan = reservedPlan(keys(20), ['m1', 'm2', 'm3', 'm4']);
  const next = Logic.nextLiveAttempt(plan.state, 'model');
  assert.equal(next.action, 'retry');
  assert.equal(next.model, 'm2');
  /* And m2 dead too: m3 is still there. */
  const next2 = Logic.nextLiveAttempt(next, 'model');
  assert.equal(next2.action, 'retry');
  assert.equal(next2.model, 'm3');
  /* Cooled m1 pairs are filtered before allocation, as before. */
  const ks = keys(20);
  const cooldowns = { 'm:m1': NOW + 600_000 };
  const cooled = reservedPlan(ks, ['m1', 'm2'], { cooldowns });
  assert.ok(cooled.attempts.every(a => a.model === 'm2'));
  assert.equal(cooled.attempts.length, 12);
  assert.equal(cooled.state.model, 'm2');
  assert.equal(cooled.state.cursorHash, Logic.liveKeyHash(ks[1]));
});

test('panel wiring: reserve allocation over per-model Logic plans', () => {
  assert.match(panel, /var reservedPairs = Fix\.allocateLivePairs\(/);
  assert.match(panel,
    /Logic\.liveFailoverPlan\(keys, \[model\], \{/);
  assert.match(panel, /plan\.attempts = reservedPairs;/);
  assert.match(panel, /plan\.state\.pairs = reservedPairs\.slice\(\);/);
  assert.match(panel, /plan\.state\.cursorHash = Logic\.liveCursorAfter\(/);
  /* Full plan still built first (state/cooldowns/cursor source). */
  assert.match(panel,
    /var plan = Logic\.liveFailoverPlan\(keys, models, \{/);
});

test('transient: same pair retries once, other kinds never', () => {
  const d = Fix.liveTransientRetryDecision(
    { kind: 'other', alreadyRetried: false });
  assert.equal(d.retry, true);
  assert.ok(d.delayMs > 0, 'backoff, not an instant reconnect');
  assert.equal(Fix.liveTransientRetryDecision(
    { kind: 'other', alreadyRetried: true }).retry, false,
    'once per pair only');
  for (const kind of ['quota', 'auth', 'model', 'goAway',
                      'normal-close', 'reconnect', undefined]) {
    assert.equal(Fix.liveTransientRetryDecision(
      { kind, alreadyRetried: false }).retry, false, String(kind));
  }
});

test('panel wiring: transient retry burns no budget, no cooldown', () => {
  const start = panel.indexOf('function liveAttemptFailed(kind)');
  const end = panel.indexOf('function handleLiveMessage', start);
  const body = panel.slice(start, end);
  const branchAt = body.indexOf('Fix.liveTransientRetryDecision({');
  assert.ok(branchAt !== -1);
  /* The retry branch runs BEFORE rotation/cooldown/persist. */
  assert.ok(branchAt < body.indexOf('Logic.nextLiveAttempt'));
  assert.ok(branchAt < body.indexOf('Logic.applyLiveCooldown'));
  assert.ok(branchAt < body.indexOf('persistLiveState({'));
  const branch = body.slice(branchAt,
    body.indexOf('var next = Logic.nextLiveAttempt'));
  assert.match(branch, /s\.transientRetried\[transientId\] = true;/);
  assert.match(branch, /connectLiveAttempt\(\)/);
  assert.ok(!/applyLiveCooldown|persistLiveState|nextLiveAttempt|totalAttempts/.test(branch),
    'no cooldown, no persist, no budget burn in the retry branch');
  assert.match(panel, /transientRetried: \{\}/);
});

test('idle timeout: only speaking into a long server silence fails', () => {
  const idle = Fix.LIVE_IDLE_TIMEOUT_MS;
  assert.ok(idle >= 30_000, 'not a hair trigger');
  /* Server silent past the timeout + user speaking into it. */
  assert.equal(Fix.liveIdleDecision({
    now: NOW + idle + 20_000, lastServerAt: NOW,
    firstSpeechAt: NOW + idle + 1_000 }).action, 'fail');
  /* Server silent, user silent too: never churn the session. */
  assert.equal(Fix.liveIdleDecision({
    now: NOW + idle + 600_000, lastServerAt: NOW,
    firstSpeechAt: 0 }).action, 'wait');
  /* Speech only just started: give the server its chance. */
  assert.equal(Fix.liveIdleDecision({
    now: NOW + idle + 5_000, lastServerAt: NOW,
    firstSpeechAt: NOW + idle + 1_000 }).action, 'wait');
  /* Recent server message: alive, whatever the mic does. */
  assert.equal(Fix.liveIdleDecision({
    now: NOW + 20_000, lastServerAt: NOW,
    firstSpeechAt: NOW + 1_000 }).action, 'wait');
  /* Speech from before the last server message was answered. */
  assert.equal(Fix.liveIdleDecision({
    now: NOW + idle + 60_000, lastServerAt: NOW + 30_000,
    firstSpeechAt: NOW + 1_000 }).action, 'wait');
  /* No session yet / wait carries a recheck delay. */
  const wait = Fix.liveIdleDecision({ now: NOW });
  assert.equal(wait.action, 'wait');
  assert.ok(wait.recheckMs > 0);
});

test('mic RMS: silence is 0, speech-level signal clears threshold', () => {
  assert.equal(Fix.liveMicRms(new Float32Array(4096)), 0);
  assert.equal(Fix.liveMicRms([]), 0);
  assert.equal(Fix.liveMicRms(null), 0);
  const loud = new Float32Array(4096).fill(0.1);
  assert.ok(Math.abs(Fix.liveMicRms(loud) - 0.1) < 1e-6);
  assert.ok(Fix.liveMicRms(loud) >= Fix.LIVE_MIC_SPEECH_RMS);
  const quiet = new Float32Array(4096).fill(0.001);
  assert.ok(Fix.liveMicRms(quiet) < Fix.LIVE_MIC_SPEECH_RMS);
});

test('panel wiring: idle timer armed on activity, cleared on teardown', () => {
  assert.match(panel, /function armLiveIdleTimer\(s, delayMs\)/);
  assert.match(panel, /Fix\.liveIdleDecision\(\{/);
  assert.match(panel, /armLiveIdleTimer\(s, decision\.recheckMs\)/);
  /* Idle failure is 'other': same-pair transient retry first. */
  const arm = panel.slice(panel.indexOf('function armLiveIdleTimer'),
    panel.indexOf('function noteLiveServerActivity'));
  assert.match(arm, /liveAttemptFailed\('other'\);/);
  assert.match(arm, /!s\.setupDone/);
  /* setupComplete arms it; every server message resets it. */
  assert.match(panel,
    /if \(s\.setupDone\) noteLiveServerActivity\(s\);/);
  assert.match(panel, /noteLiveServerActivity\(s\); \/\* arm the idle timeout \*\//);
  /* Mic speech starts the speech clock. */
  assert.match(panel,
    /Fix\.liveMicRms\(samples\) >= Fix\.LIVE_MIC_SPEECH_RMS/);
  assert.match(panel, /s\.firstSpeechAt = Date\.now\(\);/);
  /* Cleared on stop, failure, transcription retry, reconnect. */
  assert.ok((panel.match(/clearLiveIdleTimer\(s\);/g) || []).length >= 4);
  assert.match(panel, /idleTimer: null/);
});

test('serial queue: tasks run in order, rejection breaks nothing', async () => {
  const enqueue = Fix.createSerialQueue();
  const order = [];
  let releaseFirst;
  const first = enqueue(() => new Promise(resolve => {
    order.push('first-start');
    releaseFirst = () => { order.push('first-end'); resolve('a'); };
  }));
  const second = enqueue(() => {
    order.push('second');
    return 'b';
  });
  /* Second task must not start while the first is pending —
   * this is the persistLiveState read-modify-write race. */
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(order, ['first-start']);
  releaseFirst();
  assert.equal(await first, 'a');
  assert.equal(await second, 'b');
  assert.deepEqual(order, ['first-start', 'first-end', 'second']);
  /* A rejected task rejects only itself; the chain continues. */
  const bad = enqueue(() => Promise.reject(new Error('boom')));
  const after = enqueue(() => 'c');
  await assert.rejects(bad, /boom/);
  assert.equal(await after, 'c');
  /* Sync throw inside a task is a rejection, not a broken queue. */
  const thrown = enqueue(() => { throw new Error('sync'); });
  const last = enqueue(() => 'd');
  await assert.rejects(thrown, /sync/);
  assert.equal(await last, 'd');
});

test('panel wiring: persistLiveState read-modify-write is serialized', () => {
  assert.match(panel, /var livePersistQueue = Fix\.createSerialQueue\(\);/);
  const start = panel.indexOf('function persistLiveState(change)');
  const body = panel.slice(start, panel.indexOf('function liveAttemptPair', start));
  /* The storage read happens INSIDE the queued task. */
  assert.ok(body.indexOf('livePersistQueue(function ()') !== -1);
  assert.ok(body.indexOf('livePersistQueue(function ()') <
    body.indexOf("storageGet(['liveCooldowns'])"));
  assert.match(body, /var obj = \{ liveCooldowns: map \};/);
  assert.match(body, /obj\.liveKeyCursor = cursorHash;/);
  assert.match(body, /return storageSet\(obj\);/);
});
