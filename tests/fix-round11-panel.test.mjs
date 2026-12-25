import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const Fix = require('../src/panel.js');
const Lease = require('../src/background.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const panel = read('src/panel.js');
const background = read('src/background.js');

/* Round 11 safety track 1: panel keys/lease. */

const lane = (keys, extra = {}) => ({
  id: 'gemini', name: 'Gemini',
  baseUrl: 'https://generativelanguage.googleapis.com/v1',
  model: 'm', keys, key: keys[0] || '',
  keyOrigin: 'https://generativelanguage.googleapis.com',
  enabled: true, ...extra
});
const settings = (lanes, extra = {}) => ({
  lanes, maxSteps: 20, siteModes: {}, cooldowns: {},
  liveModel: 'x', liveModelCustom: '', voiceAutoStart: true,
  version: 1, ...extra
});

/* P0: stale duplicate panel overwrites keys. */
test('P0 onChanged refresh: dirty fields preserved, fresh lanes in', () => {
  const ours = settings([lane(['k1-aaaa'])], { maxSteps: 30 });
  const fresh = settings(
    [lane(['k2-bbbb']),
     { ...lane(['k9-zzzz']), id: 'groq', name: 'Groq' }],
    { maxSteps: 40, version: 2 });
  const merged = Fix.mergeRemoteSettings({
    ours, fresh,
    dirtyLaneIds: { gemini: true },
    dirtyFields: { maxSteps: true }
  });
  /* Dirty lane + dirty scalar keep the user's edits; the lane
   * another panel added appears. */
  assert.deepEqual(merged.lanes[0].keys, ['k1-aaaa']);
  assert.equal(merged.lanes[1].id, 'groq');
  assert.equal(merged.maxSteps, 30);
  assert.deepEqual(merged.preservedDirtyLaneIds, ['gemini']);
  /* Not dirty: fresh wins outright. */
  const clean = Fix.mergeRemoteSettings(
    { ours, fresh, dirtyLaneIds: {}, dirtyFields: {} });
  assert.deepEqual(clean.lanes[0].keys, ['k2-bbbb']);
  assert.equal(clean.maxSteps, 40);
  /* Remote-deleted lane drops unless being edited here. */
  const deleted = Fix.mergeRemoteSettings({
    ours, fresh: settings([], { version: 2 }),
    dirtyLaneIds: {}, dirtyFields: {}
  });
  assert.equal(deleted.lanes.length, 0);
  assert.deepEqual(deleted.remoteDeletedLaneIds, ['gemini']);
  const deletedDirty = Fix.mergeRemoteSettings({
    ours, fresh: settings([], { version: 2 }),
    dirtyLaneIds: { gemini: true }, dirtyFields: {}
  });
  assert.equal(deletedDirty.lanes.length, 1);
  /* Locally-deleted (persist in flight) is not re-added. */
  const localDel = Fix.mergeRemoteSettings({
    ours: settings([]), fresh,
    dirtyLaneIds: {}, dirtyFields: {},
    locallyDeletedLaneIds: { gemini: true }
  });
  assert.deepEqual(localDel.lanes.map(l => l.id), ['groq']);
  /* Wiring: storage.onChanged listener, dirty delegate, focused
   * lane DOM is not rebuilt under the cursor. */
  assert.match(panel,
    /api\.storage\.onChanged\.addListener\(handleRemoteSettingsChange\)/);
  assert.match(panel, /function handleRemoteSettingsChange\(changes, area\)/);
  assert.match(panel, /state\.dirtyLaneIds\[box\.dataset\.laneId\] = true;/);
  assert.match(panel, /state\.remoteRenderPending = true;/);
  assert.match(panel, /অন্য প্যানেলে সেটিংস বদলেছে/);
  assert.match(panel, /pendingRemoteDuringLoad/);
});

/* P0: Save TOCTOU resurrects deleted keys. */
test('P0 save merge: deleted keys stay deleted, fresh additions survive', () => {
  const base = settings([lane(['k1-aaaa', 'k2-bbbb'])]);
  /* Other panel deleted k1 and added k3; this stale panel
   * pasted k4 and still holds k1. */
  const fresh = settings([lane(['k2-bbbb', 'k3-cccc'])],
    { version: 2 });
  const ours = settings([lane(['k1-aaaa', 'k2-bbbb', 'k4-dddd'])]);
  const tombstones = [{
    id: Fix.tombstoneId('gemini', 'k1-aaaa'),
    laneId: 'gemini', at: 5
  }];
  const merged = Fix.mergeSettingsForSave({
    base, ours, fresh, tombstones,
    explicitKeys: { gemini: ['k4-dddd'] }, now: 10
  });
  assert.deepEqual(merged.lanes[0].keys,
    ['k2-bbbb', 'k3-cccc', 'k4-dddd'],
    'k1 deleted elsewhere never resurrects');
  assert.equal(merged.version, 3, 'version bumps past fresh');
  assert.ok(merged.tombstones.some(
    t => t.id === Fix.tombstoneId('gemini', 'k1-aaaa')));
  assert.ok(!JSON.stringify(merged.tombstones).includes('k1-aaaa'),
    'tombstone stores a hash, never the key value');
  /* Intentional re-paste of the same key overrides its tombstone. */
  const readded = Fix.mergeSettingsForSave({
    base, fresh, tombstones,
    ours: settings([lane(['k2-bbbb', 'k1-aaaa'])]),
    explicitKeys: { gemini: ['k1-aaaa'] }, now: 11
  });
  assert.ok(readded.lanes[0].keys.includes('k1-aaaa'));
  assert.ok(!readded.tombstones.some(
    t => t.id === Fix.tombstoneId('gemini', 'k1-aaaa')));
  /* Our own clear tombstones the removed keys. */
  const cleared = Fix.mergeSettingsForSave({
    base, fresh: base,
    ours: settings([lane([])]), now: 12
  });
  assert.deepEqual(cleared.lanes[0].keys, []);
  assert.equal(cleared.tombstones.length, 2);
  /* Fresh key added after our base survives our stale clear. */
  const clearVsFresh = Fix.mergeSettingsForSave({
    base, fresh, ours: settings([lane([])]), now: 13
  });
  assert.deepEqual(clearVsFresh.lanes[0].keys, ['k3-cccc']);
  assert.ok(clearVsFresh.warnings.some(
    w => w.code === 'fresh-keys-kept-after-clear'));
  /* Lane deleted elsewhere stays deleted (shell only for a
   * key pasted here just now, old keys never return). */
  const laneGone = Fix.mergeSettingsForSave({
    base, ours, fresh: settings([], { version: 2 }),
    explicitKeys: { gemini: ['k4-dddd'] }, now: 14
  });
  assert.deepEqual(laneGone.lanes[0].keys, ['k4-dddd']);
  const laneGoneStale = Fix.mergeSettingsForSave({
    base, ours: base, fresh: settings([], { version: 2 }), now: 15
  });
  assert.equal(laneGoneStale.lanes.length, 0);
  /* Our stale lane deletion does not wipe a lane another panel
   * changed meanwhile; unchanged lane deletion stands. */
  const delVsFresh = Fix.mergeSettingsForSave({
    base, fresh, ours: settings([]), now: 16
  });
  assert.equal(delVsFresh.lanes.length, 1);
  const delClean = Fix.mergeSettingsForSave({
    base, fresh: base, ours: settings([]), now: 17
  });
  assert.equal(delClean.lanes.length, 0);
  assert.equal(delClean.tombstones.length, 2);
  /* Origin change: old-origin keys never ride to the new one. */
  const moved = Fix.mergeSettingsForSave({
    base, fresh: base,
    ours: settings([lane(['k1-aaaa', 'k2-bbbb'], {
      baseUrl: 'https://api.groq.com/v1', keys: [],
      keyOrigin: ''
    })]),
    now: 18
  });
  assert.deepEqual(moved.lanes[0].keys, []);
  /* Scalars/siteModes/cooldowns three-way. */
  const scalars = Fix.mergeSettingsForSave({
    base: settings([], {
      maxSteps: 20, siteModes: { a: 'ask', b: 'ask' },
      cooldowns: { x: 100, y: 100 }
    }),
    ours: settings([], {
      maxSteps: 20, siteModes: { a: 'allow', b: 'ask' },
      cooldowns: { y: 100 }
    }),
    fresh: settings([], {
      maxSteps: 40, siteModes: { a: 'ask', b: 'block' },
      cooldowns: { x: 100, y: 500 }, version: 7
    }),
    now: 50
  });
  assert.equal(scalars.maxSteps, 40, 'untouched scalar takes fresh');
  assert.deepEqual(scalars.siteModes, { a: 'allow', b: 'block' });
  assert.deepEqual(scalars.cooldowns, { y: 500 },
    'our cooldown removal stands, fresh later expiry wins');
  /* Wiring: save re-reads + merges, persists version/tombstones,
   * a remote write during our write is re-merged. */
  assert.match(panel, /var merged = await mergeWithFreshSettings\(\);/);
  assert.match(panel, /baSettingsVersion: merged\.version/);
  assert.match(panel, /baKeyTombstones: merged\.tombstones/);
  assert.match(panel, /state\.remoteDuringWrite/);
  assert.match(panel, /mergeWithFreshSettings\(\)/);
  assert.ok((panel.match(/await mergeWithFreshSettings\(\)/g) || [])
    .length >= 5, 'save/preset/clear/delete/test all merge');
});

/* P1: setup pause/correction wipe. */
test('P1 setup pause/correction survive run adoption', () => {
  const kept = Fix.preserveSetupInterrupt({
    status: 'paused', goal: 'ফেসবুক খোলো\nসংশোধন: প্রোফাইলে যাও',
    corrections: ['প্রোফাইলে যাও'],
    pendingQueue: [{ intent: 'pause', text: 'থামুন' }],
    pendingIntent: { intent: 'pause', text: 'থামুন' }
  }, 'ফেসবুক খোলো');
  assert.equal(kept.status, 'paused');
  assert.deepEqual(kept.corrections, ['প্রোফাইলে যাও']);
  assert.equal(kept.pendingQueue.length, 1);
  /* A stale correction for another goal does not leak in. */
  const stale = Fix.preserveSetupInterrupt({
    status: 'running', goal: 'অন্য কাজ',
    corrections: ['ভুল সংশোধন'], pendingQueue: []
  }, 'নতুন কাজ');
  assert.deepEqual(stale.corrections, []);
  assert.equal(stale.goal, 'নতুন কাজ');
  assert.match(panel, /Fix\.preserveSetupInterrupt\(state\.interrupt, goal\)/);
  assert.match(panel,
    /state\.interrupt\.corrections = setupInterrupt\.corrections;/);
  assert.doesNotMatch(panel,
    /state\.interrupt\.history = history;\n    state\.interrupt\.corrections = \[\];/);
});

/* P1: gate card থামো dismisses the card safely. */
test('P1 gate থামো dismisses card with its safe value', () => {
  assert.equal(Fix.gateStopDismissal(
    { cardOpen: true, interruptCardOpen: false }), false);
  assert.equal(Fix.gateStopDismissal(
    { cardOpen: true, interruptCardOpen: true }), 'cancel');
  assert.equal(Fix.gateStopDismissal(
    { cardOpen: false, interruptCardOpen: false }), null);
  assert.match(panel, /var dismissal = Fix\.gateStopDismissal\(\{/);
  assert.match(panel, /state\.cardResolve\(dismissal\);/);
  assert.match(panel, /নিশ্চিতকরণের কার্ডটা নিরাপদভাবে বন্ধ/);
});

/* P1: mic toggle transcript never auto-starts. */
test('P1 mic toggle-off transcript fills only, stale final ignored', () => {
  assert.equal(Fix.voiceShouldAutoStart(
    { autoStart: true, autoStartChecked: true, toggledOff: true }),
    false);
  assert.equal(Fix.voiceShouldAutoStart(
    { autoStartChecked: true, suppressAutoStart: true }), false);
  assert.match(panel,
    /opts\.toggledOff \|\| opts\.suppressAutoStart/);
  assert.match(panel, /কখনো|never auto-starts|must not auto-start/);
  /* Generation guard: a stale recognition cannot clobber the
   * new one or deliver its final. */
  assert.match(panel, /generation !== voiceGeneration/);
  assert.match(panel, /_baSuppressTranscript/);
  /* Ending (toggled-off) recognition is not toggled again. */
  assert.match(panel,
    /voiceRecognition && !voiceRecognition\._baToggledOff/);
});

/* P1: panel mic + Live mutual, including in-flight Live start. */
test('P1 panel mic and Live never listen together', () => {
  assert.match(panel, /liveStartGeneration \+= 1;\n    liveStarting = false;\n    if \(live\) stopLiveVoice/);
  assert.match(panel, /if \(liveStarting\) \{/);
  assert.match(panel, /startSuperseded\(\)/);
  assert.match(panel,
    /Mutual stop: Web Speech must not listen alongside Live\. \*\/\n    stopVoiceRecognition\(\);/);
  assert.match(panel, /stopVoiceRecognition\(\);/);
  /* Superseded Live stream tracks are stopped. */
  assert.match(panel,
    /if \(live \|\| startSuperseded\(\)\) \{[\s\S]{0,300}t\.stop\(\)/);
  /* Mini-mic fallback does not toggle off a listening panel mic. */
  assert.match(panel,
    /else if \(voiceRecognition && !voiceRecognition\._baToggledOff\)/);
});

/* P1: queued task overwrite guard. */
test('P1 queued/awaiting tasks append, never overwrite', () => {
  let list = [];
  list = Fix.enqueueTaskList(list, 'কাজ এক').list;
  list = Fix.enqueueTaskList(list, 'কাজ দুই').list;
  assert.deepEqual(list, ['কাজ এক', 'কাজ দুই']);
  const dup = Fix.enqueueTaskList(list, 'কাজ এক');
  assert.equal(dup.duplicate, true);
  assert.equal(dup.list.length, 2);
  assert.equal(Fix.enqueueTaskList(list, '  ').added, false);
  assert.match(panel, /var existingQueued = state\.interrupt\.queuedTask;/);
  assert.match(panel, /Fix\.enqueueTaskList\(state\.taskQueue, taskText\)/);
  assert.match(panel, /Fix\.enqueueTaskList\(state\.pendingNewTasks, text\)/);
  assert.match(panel, /state\.taskQueue\.shift\(\)/);
  assert.match(panel, /state\.pendingNewTasks\.shift\(\)/);
  assert.match(panel, /কোনোটাই মুছে যাবে না/);
  assert.doesNotMatch(panel, /নতুন সিদ্ধান্ত সেটা বদলে দেবে/);
});

/* P1: transient error burns no key/lane cooldown. */
test('P1 transient failures persist no cooldown', () => {
  for (const s of [0, 408, 425, 500, 502, 503]) {
    const d = Fix.failoverDecision(
      { status: s, kind: 'http', attempts: 1, laneKeyAttempts: 1 });
    assert.equal(d.transient, true, String(s));
    assert.equal(d.action, 'next-lane', String(s));
    assert.equal(Fix.isTransientStatus(s), true, String(s));
    assert.equal(Fix.shouldCooldownKey(s), false, String(s));
  }
  for (const s of [401, 402, 403, 429]) {
    assert.equal(Fix.shouldCooldownKey(s), true, String(s));
    assert.equal(Fix.failoverDecision(
      { status: s, kind: 'http', attempts: 1, laneKeyAttempts: 1 })
      .transient, false, String(s));
  }
  assert.equal(Fix.failoverDecision(
    { status: 422, kind: 'bad-json', attempts: 1, laneKeyAttempts: 1 })
    .cooldown, 'lane', 'bad JSON cools the lane, not the key');
  assert.match(panel, /if \(decision\.transient\) \{/);
  assert.match(panel,
    /decision\.cooldown !== 'none' && !decision\.transient/);
  assert.match(panel, /Fix\.shouldCooldownKey\(res2\.status\)/);
  assert.match(panel, /Fix\.shouldCooldownKey\(res\.status\)/);
  assert.match(panel, /সাময়িক সমস্যা/);
});

/* P1: test-all lease + persist before release. */
test('P1 test-all holds lease, persists before releasing it', () => {
  const at = panel.indexOf('async function testAllKeys');
  assert.ok(at > 0);
  const slice = panel.slice(at, at + 6500);
  const acquireAt = slice.indexOf('await acquireRunLease()');
  const readAt = slice.search(/\n\s+readLanesFromDom\(\);/);
  const persistAt = slice.indexOf('await mergeWithFreshSettings()');
  const releaseAt = slice.lastIndexOf('await releaseRunLease()');
  assert.ok(acquireAt > 0 && acquireAt < readAt,
    'lease before reading pasted keys');
  assert.ok(persistAt > readAt && persistAt < releaseAt,
    'merged persist before lease release');
  assert.match(slice, /if \(state\.leaseHeld && !state\.testLeaseLost\) \{/);
  assert.match(slice, /কাজের লক হারানোয় চাবি পরীক্ষার ফল সেভ করা হলো না/);
  /* Lane matched by id, not stale render index. */
  assert.match(panel, /testAllKeys\(lane\.id, keyStatus\)/);
  assert.match(slice, /state\.lanes\.find\(function \(l\) \{ return l\.id === idx; \}\)/);
});

/* P1: Start save-failure abort in Bengali. */
test('P1 Start aborts on save failure, queue kept', () => {
  assert.match(panel,
    /var savedOk = await saveSettings\(\)\.catch\(function \(\) \{ return false; \}\);/);
  assert.match(panel, /if \(!savedOk\) \{/);
  assert.match(panel, /সেটিংস সেভ ব্যর্থ হয়েছে বলে কাজ শুরু করা হলো না/);
  assert.match(panel, /বসানো চাবি ঘরেই আছে/);
  /* No drain loop into the same setup failure. */
  assert.match(panel, /if \(runBegan\) \{\n        drainQueuedTask/);
});

/* P1: mid-run clear warning + setup edit block. */
test('P1 mid-run clear/delete/preset warn, setup edits blocked', () => {
  assert.match(panel, /function warnMidRunSettingsChange\(whatBn\)/);
  assert.match(panel, /চলমান কাজ শুরুর সেটিংস\/চাবি দিয়েই চলবে/);
  for (const what of ['চাবি মোছা', 'লেন মোছা', 'প্রিসেট বদল', 'নতুন লেন']) {
    assert.match(panel,
      new RegExp(`warnMidRunSettingsChange\\('${what}'\\)`), what);
  }
  assert.ok((panel.match(/settingsEditBlockedDuringSetup\(\)/g) || [])
    .length >= 5);
  assert.match(panel, /কাজ শুরুর প্রস্তুতি চলছে/);
});

/* P1: lease heartbeat/acquire timeout handling. */
test('P1 lease heartbeat/acquire timeout fail-closed', () => {
  const now = 100000;
  assert.equal(Fix.leaseHeartbeatDecision(
    { ok: true, granted: true }, now, now).action, 'ok');
  assert.equal(Fix.leaseHeartbeatDecision(
    { ok: true, active: true, mine: false, granted: false },
    now, now).reason, 'taken');
  assert.equal(Fix.leaseHeartbeatDecision(
    { ok: true, active: false, granted: false }, now, now).reason,
    'gone');
  /* Malformed/error replies retry inside the TTL window only. */
  assert.equal(Fix.leaseHeartbeatDecision(
    {}, now, now + 1000).action, 'retry');
  assert.equal(Fix.leaseHeartbeatDecision(
    { ok: false }, now, now + 1000).action, 'lost',
    'background cannot confirm/persist lease: fail closed');
  assert.equal(Fix.leaseHeartbeatDecision(
    null, now, now + 41000).action, 'lost');
  /* Background: heartbeat alone never grants (no resurrection
   * after release/expiry); owner heartbeat extends. */
  assert.equal(Lease.leaseDecision(null,
    { action: 'heartbeat', owner: 'panel-a' }, now).granted, false);
  assert.equal(Lease.leaseDecision(
    { owner: 'panel-a', acquiredAt: 1, expiresAt: now - 1 },
    { action: 'heartbeat', owner: 'panel-a' }, now).granted, false);
  const mine = Lease.leaseDecision(
    { owner: 'panel-a', acquiredAt: 1, expiresAt: now + 1000 },
    { action: 'heartbeat', owner: 'panel-a', tabId: 3 }, now);
  assert.equal(mine.granted, true);
  assert.equal(mine.lease.acquiredAt, 1);
  /* Acquire timeout releases a possibly-landed grant; heartbeat
   * generation guard; persist failure is not answered granted;
   * restore failure fails closed. */
  assert.match(panel,
    /catch \(e\) \{[\s\S]{0,400}leaseMessage\('run-lease-release'\)/);
  assert.match(panel, /generation !== state\.leaseGeneration/);
  assert.match(panel, /heartbeatInFlight/);
  assert.match(background, /persistOk === false && decision\.granted/);
  assert.match(background, /leaseRestoreFailed/);
  assert.match(background, /leasePersistChain/);
});

/* P1: restoreRunState fail-open -> fail-closed. */
test('P1 restoreRunState unknown lease is not interrupted', () => {
  const saved = { status: 'running', owner: 'panel-a', goal: 'x' };
  assert.equal(Fix.classifyRestoredRun(saved, 0,
    { owner: 'panel-b', leaseActive: false, leaseUnknown: true }).kind,
    'unknown-active');
  assert.equal(Fix.classifyRestoredRun(saved, 0,
    { owner: 'panel-b', leaseActive: false }).kind, 'interrupted');
  assert.match(panel, /leaseUnknown = true;/);
  assert.match(panel, /unknown-active/);
  assert.doesNotMatch(panel,
    /background unreachable: treat as no live lease/);
  /* Interrupted marking re-reads and compares identity first. */
  assert.match(panel, /freshSaved\.updatedAt === saved\.updatedAt/);
});

/* P1: bulk box clears only after persist success. */
test('P1 bulk paste box clears only after successful persist', () => {
  const pending = { gemini: 'k1\nk2', groq: 'k3' };
  assert.deepEqual(
    Fix.bulkPendingAfterPersist(pending, ['gemini'], false),
    pending, 'failure keeps every paste');
  assert.deepEqual(
    Fix.bulkPendingAfterPersist(pending, ['gemini'], true),
    { groq: 'k3' }, 'success clears only landed lanes');
  /* readLanesFromDom no longer clears the box. */
  assert.doesNotMatch(panel, /bulkEl\.value = '';/);
  assert.match(panel, /state\.pendingBulk\[laneIdForBulk\] = bulkEl\.value;/);
  assert.match(panel, /bulk\.value = state\.pendingBulk\[lane\.id\];/);
  /* Save clears after the write lands; failure re-renders with
   * the paste restored. */
  const saveAt = panel.indexOf('async function saveSettings');
  const saveSlice = panel.slice(saveAt, saveAt + 7000);
  assert.ok(saveSlice.indexOf('await storageSet(settingsToSave)') <
    saveSlice.indexOf('clearPendingBulk(landedLaneIds)'));
  assert.match(saveSlice, /if \(!saved\) \{ renderLanes\(\); return false; \}/);
});
