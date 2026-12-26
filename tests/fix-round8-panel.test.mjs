import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const Fix = require('../src/panel.js');
const Lease = require('../src/background.js');
const Logic = require('../src/logic.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const panel = read('src/panel.js');
const background = read('src/background.js');
const html = read('src/panel.html');

/* 1. Save-before-load must not wipe keys. */
test('settings gate blocks save/start until loaded', () => {
  assert.equal(Fix.settingsGate(false).ok, false);
  assert.match(Fix.settingsGate(false).message, /সেটিংস এখনো পড়া শেষ হয়নি/);
  assert.equal(Fix.settingsGate(true).ok, true);
  /* Buttons start disabled in HTML, enabled only after load. */
  for (const id of ['start', 'save', 'add-lane']) {
    assert.match(html, new RegExp(`id="${id}"[^>]*disabled`),
      id + ' disabled before load');
  }
  assert.match(panel, /state\.settingsLoaded = true;/);
  assert.match(panel, /\['start', 'save', 'add-lane'\]/);
  /* Every mutating entry point is gated, incl. DOM re-read and the
   * site-mode write that would wipe saved modes. */
  assert.match(panel, /async function saveSettings\(\) \{\n    var gate = Fix\.settingsGate\(state\.settingsLoaded\);/);
  assert.match(panel, /function readLanesFromDom\(\) \{[\s\S]{0,200}if \(!state\.settingsLoaded\) return;/);
  assert.match(panel, /var startGate = Fix\.settingsGate\(state\.settingsLoaded\);/);
  assert.match(panel, /var modeGate = Fix\.settingsGate\(state\.settingsLoaded\);/);
  assert.match(panel, /var addGate = Fix\.settingsGate\(state\.settingsLoaded\);/);
});

/* 2. Duplicate panels: single background run lease with owner+expiry. */
test('run lease: one owner, expiry takeover, owner-only release', () => {
  const t0 = 1_000_000;
  const a = Lease.leaseDecision(null,
    { action: 'acquire', owner: 'panel-a', tabId: 7 }, t0);
  assert.equal(a.granted, true);
  assert.equal(a.lease.owner, 'panel-a');
  assert.equal(a.lease.tabId, 7);
  assert.equal(a.lease.expiresAt, t0 + Lease.LEASE_TTL_MS);
  /* Second panel while active: busy, lease unchanged. */
  const b = Lease.leaseDecision(a.lease,
    { action: 'acquire', owner: 'panel-b', tabId: 9 }, t0 + 1000);
  assert.equal(b.granted, false);
  assert.equal(b.lease.owner, 'panel-a');
  assert.match(Fix.leaseBusyMessage(b.lease, t0 + 1000),
    /আরেকটি প্যানেলে ইতিমধ্যে কাজ চলছে/);
  /* Heartbeat by owner extends; by others does not. */
  const hb = Lease.leaseDecision(a.lease,
    { action: 'heartbeat', owner: 'panel-a', tabId: 7 }, t0 + 20000);
  assert.equal(hb.granted, true);
  assert.equal(hb.lease.expiresAt, t0 + 20000 + Lease.LEASE_TTL_MS);
  assert.equal(hb.lease.acquiredAt, t0);
  assert.equal(Lease.leaseDecision(a.lease,
    { action: 'heartbeat', owner: 'panel-b' }, t0 + 20000).granted, false);
  /* Release only by owner. */
  assert.equal(Lease.leaseDecision(a.lease,
    { action: 'release', owner: 'panel-b' }, t0 + 1000).released, false);
  const rel = Lease.leaseDecision(a.lease,
    { action: 'release', owner: 'panel-a' }, t0 + 1000);
  assert.equal(rel.released, true);
  assert.equal(rel.lease, null);
  /* After expiry another panel takes over; expired lease pruned. */
  const later = t0 + Lease.LEASE_TTL_MS + 1;
  assert.equal(Lease.pruneLease(a.lease, later), null);
  const c = Lease.leaseDecision(a.lease,
    { action: 'acquire', owner: 'panel-b' }, later);
  assert.equal(c.granted, true);
  assert.equal(c.lease.owner, 'panel-b');
  /* Status + ownerless acquire never grants. */
  assert.equal(Lease.leaseDecision(a.lease,
    { action: 'status', owner: 'panel-b' }, t0).active, true);
  assert.equal(Lease.leaseDecision(null,
    { action: 'acquire', owner: '' }, t0).granted, false);
  /* Wiring: background owns it, panel acquires before run/test and
   * heartbeats; busy panel does not start. */
  assert.match(background, /'run-lease-acquire': 'acquire'/);
  assert.match(background, /initialRestore\.then\(function \(\) \{[\s\S]{0,300}leaseDecision\(runLease/);
  assert.match(background, /baRunLease/);
  assert.match(panel, /await acquireRunLease\(\)/);
  assert.match(panel, /run-lease-heartbeat/);
  assert.match(panel, /await releaseRunLease\(\)/);
});

/* 3. Pause-for-secret extends the run deadline (capped in total). */
test('pause extends deadline, total extension capped', () => {
  const deadline = 1_000_000;
  const one = Fix.extendDeadline(deadline, 4 * 60 * 1000, 0);
  assert.equal(one.deadline, deadline + 4 * 60 * 1000);
  assert.equal(one.capped, false);
  const capped = Fix.extendDeadline(deadline, 10 * 60 * 1000,
    Fix.MAX_PAUSE_EXTENSION_MS - 60 * 1000);
  assert.equal(capped.extendedMs, 60 * 1000);
  assert.equal(capped.capped, true);
  assert.equal(Fix.extendDeadline(deadline, -5, 0).extendedMs, 0);
  /* Pause card is not capped by the deadline; other cards still are. */
  assert.match(panel, /if \(!extendDeadline && state\.running && state\.deadline\)/);
  assert.match(panel, /state\.pauseExtendsDeadline = true;/);
  assert.match(panel, /Fix\.extendDeadline\(state\.deadline, Date\.now\(\) - shownAt/);
  assert.match(panel, /deadline = state\.deadline; \/\* paused time extended it \*\//);
});

/* 4. Failover must not burn the key pool. */
test('failover budget: caps, lane skip on non-auth, key only on auth', () => {
  const d = (status, extra = {}) => Fix.failoverDecision(
    { status, kind: 'http', attempts: 1, laneKeyAttempts: 1, ...extra });
  for (const s of [401, 403]) {
    assert.equal(d(s).action, 'next-key', String(s));
    assert.equal(d(s).cooldown, 'key', String(s));
  }
  /* 429 = per-project quota: cool the key, skip the lane. */
  assert.equal(d(429).action, 'next-lane');
  assert.equal(d(429).cooldown, 'key');
  for (const s of [0, 400, 404, 408, 422, 500, 503]) {
    assert.equal(d(s).action, 'next-lane', String(s));
    assert.equal(d(s).cooldown, 'lane', String(s));
  }
  /* Bad JSON skips the lane, never the next key of the same lane. */
  assert.equal(Fix.failoverDecision(
    { status: 422, kind: 'bad-json', attempts: 2, laneKeyAttempts: 1 }).action,
    'next-lane');
  /* Per-lane key cap and total attempt cap. */
  assert.equal(d(401, { laneKeyAttempts: Fix.MAX_KEYS_PER_LANE_PER_ASK }).action,
    'next-lane');
  assert.equal(d(401, { attempts: Fix.MAX_MODEL_ATTEMPTS }).action, 'stop');
  assert.equal(d(500, { attempts: Fix.MAX_MODEL_ATTEMPTS }).reason,
    'attempt-limit');
  /* 402/409/413 stop (not next key/lane) but MUST cool down, or
   * the same dead key/lane retries first on every ask. */
  assert.deepEqual(
    (({ action, cooldown, cooldownMs }) => ({ action, cooldown, cooldownMs }))(d(402)),
    { action: 'stop', cooldown: 'key', cooldownMs: 10 * 60 * 1000 });
  assert.deepEqual(
    (({ action, cooldown, cooldownMs }) => ({ action, cooldown, cooldownMs }))(d(409)),
    { action: 'stop', cooldown: 'lane', cooldownMs: 60 * 1000 });
  assert.deepEqual(
    (({ action, cooldown, cooldownMs }) => ({ action, cooldown, cooldownMs }))(d(413)),
    { action: 'stop', cooldown: 'lane', cooldownMs: 5 * 60 * 1000 });
  /* Even at the attempt limit these keep their cooldown. */
  assert.equal(d(402, { attempts: Fix.MAX_MODEL_ATTEMPTS }).cooldown, 'key');
  assert.equal(d(413, { attempts: Fix.MAX_MODEL_ATTEMPTS }).cooldownMs,
    5 * 60 * 1000);
  /* Other non-failover statuses still stop without cooldown. */
  assert.deepEqual(
    (({ action, cooldown, cooldownMs }) => ({ action, cooldown, cooldownMs }))(d(418)),
    { action: 'stop', cooldown: 'none', cooldownMs: 0 });
  /* Wiring: the cooldownMs floor is persisted (key + lane), so
   * laneKeyOrder skips the dead key/lane on the next ask. */
  assert.match(panel, /state\.cooldowns\[keyId\] = Math\.max\(state\.cooldowns\[keyId\]/);
  assert.match(panel, /state\.cooldowns\[laneId\] = Math\.max\(state\.cooldowns\[laneId\]/);
  assert.match(panel, /decision\.cooldownMs/);
  assert.ok(Fix.MAX_MODEL_ATTEMPTS <= 8);
  assert.ok(Fix.MAX_KEYS_PER_LANE_PER_ASK <= 3);
  /* Wiring: budget enforced in askModel, backoff between attempts,
   * bad-JSON lane cooldown + skip. */
  assert.match(panel, /attempts >= Fix\.MAX_MODEL_ATTEMPTS/);
  assert.match(panel, /laneKeyAttempts\[laneId\] \|\| 0\) >= Fix\.MAX_KEYS_PER_LANE_PER_ASK/);
  assert.match(panel, /Fix\.failoverDecision\(\{/);
  assert.match(panel, /sleepInterruptible\(250, deadline\)/);
});

/* 5. Only verified done enters / replays from the route cache. */
test('route cache: verified done only, replay verified at the end', () => {
  const base = {
    routeCacheable: true, steps: [{ a: 'click' }], changes: ['changed'],
    startSignature: 'aaa', finalSignature: 'bbb',
    replay: false, local: false, sensitive: false
  };
  assert.equal(Fix.shouldCacheRoute(base), true);
  /* Bare done with no observed change: not cached. */
  assert.equal(Fix.shouldCacheRoute({ ...base, finalSignature: 'aaa' }), false);
  assert.equal(Fix.shouldCacheRoute({ ...base, changes: ['no_change'] }), false);
  assert.equal(Fix.shouldCacheRoute({ ...base, changes: ['error'] }), false);
  assert.equal(Fix.shouldCacheRoute({ ...base, steps: [], changes: [] }), false);
  assert.equal(Fix.shouldCacheRoute({ ...base, replay: true }), false);
  assert.equal(Fix.shouldCacheRoute({ ...base, sensitive: true }), false);
  /* Navigation is itself observed progress. */
  assert.equal(Fix.shouldCacheRoute(
    { ...base, changes: ['navigated'], finalSignature: 'aaa' }), true);
  const entry = { steps: [{ a: 'click' }], verified: true, finalSignature: 'bbb' };
  assert.equal(Fix.isVerifiedCacheEntry(entry), true);
  assert.equal(Fix.isVerifiedCacheEntry(
    { steps: [{ a: 'click' }], updatedAt: 1 }), false,
    'legacy unverified entry rejected');
  assert.equal(Fix.replayVerified(entry, 'bbb'), true);
  assert.equal(Fix.replayVerified(entry, 'zzz'), false);
  assert.equal(Fix.replayVerified(entry, ''), false);
  /* Wiring: unverified entries dropped on load, replay end verified
   * against a fresh snapshot before claiming done. */
  assert.match(panel, /Fix\.verifiedRouteCache\(Logic\.pruneRouteCache\(rawRouteCache\)\)/);
  assert.match(panel, /verified: true, finalSignature: finalSignature/);
  assert.match(panel, /Fix\.replayVerified\(replayEntry, replayFinal\)/);
  assert.match(panel, /শেষ অবস্থা মিলল না — মডেল দিয়ে যাচাই করছি/);
});

/* 6. Settings snapshot at run start + persisted run state restore. */
test('settings snapshot isolates the run from mid-run edits', () => {
  const settings = {
    lanes: [{ id: 'l1', baseUrl: 'https://a.example/v1', keys: ['key-one-123'] }],
    maxSteps: 20, siteModes: { 'https://a.example': 'ask' }
  };
  const snap = Fix.snapshotSettings(settings);
  settings.lanes[0].baseUrl = 'https://evil.example/v1';
  settings.lanes[0].keys.push('key-two-456');
  settings.maxSteps = 40;
  settings.siteModes['https://a.example'] = 'allow';
  assert.equal(snap.lanes[0].baseUrl, 'https://a.example/v1');
  assert.deepEqual(snap.lanes[0].keys, ['key-one-123']);
  assert.equal(snap.maxSteps, 20);
  assert.equal(snap.siteModes['https://a.example'], 'ask');
  assert.ok(Object.isFrozen(snap.lanes[0]));
  /* Wiring: run snapshots, askModel/loops use the snapshot. */
  assert.match(panel, /state\.runSettings = Fix\.snapshotSettings\(\{/);
  assert.match(panel, /var lanes = state\.runSettings \? state\.runSettings\.lanes : state\.lanes;/);
  assert.match(panel, /step <= runSettings\.maxSteps/);
  assert.match(panel, /siteModes: runSettings\.siteModes/);
  assert.match(panel, /await saveSettings\(\)\.catch/);
});

test('persisted run state: no keys, sensitive goal dropped, restore kinds', () => {
  const saved = Fix.runStateForStorage({
    owner: 'panel-a', status: 'running', goal: 'দামটা খুঁজে বলো',
    step: 3, maxSteps: 20, startedAt: 1, deadline: 2, updatedAt: 3,
    pinnedTabId: 7, origin: 'https://a.example',
    history: [{ summary: 'ক্লিক → changed' }],
    lanes: [{ keys: ['should-not-persist'] }]
  });
  assert.equal(saved.goal, 'দামটা খুঁজে বলো');
  assert.ok(!JSON.stringify(saved).includes('should-not-persist'));
  assert.equal(Fix.runStateForStorage(
    { status: 'running', goal: 'x', sensitiveGoal: true }).goal, '');
  assert.equal(Fix.classifyRestoredRun(null, 0, {}).kind, 'none');
  assert.equal(Fix.classifyRestoredRun(
    { ...saved, status: 'done' }, 0, {}).kind, 'finished');
  assert.equal(Fix.classifyRestoredRun(saved, 0,
    { owner: 'panel-b', leaseActive: true }).kind, 'active-other');
  assert.equal(Fix.classifyRestoredRun(saved, 0,
    { owner: 'panel-b', leaseActive: false }).kind, 'interrupted');
  /* Wiring: persisted each step/pause/end, restored on load, never
   * auto-resumed. */
  assert.match(panel, /api\.storage\.local\.set\(\{ baRunState: saved \}\)/);
  assert.match(panel, /leaseHeldByOther/);
  assert.match(panel, /persistRunState\('paused'\)/);
  assert.match(panel, /restoreRunState\(\)\.catch/);
  assert.match(panel, /নিজে আবার শুরু করুন — এজেন্ট নিজে থেকে আবার শুরু করবে না/);
});

/* 7. Bulk key truncation warning with counts (never key values). */
test('bulk keys: truncation/invalid/duplicate counts in Bengali', () => {
  const keys = n => Array.from({ length: n },
    (_, i) => 'key-' + String(i).padStart(4, '0') + '-abcd').join('\n');
  const over = Fix.analyzeBulkKeys(keys(60), [], Logic.MAX_KEYS_PER_LANE);
  assert.equal(over.newKeys, 60);
  assert.equal(over.accepted, Logic.MAX_KEYS_PER_LANE);
  assert.equal(over.dropped, 60 - Logic.MAX_KEYS_PER_LANE);
  assert.equal(over.mergedTotal, Logic.MAX_KEYS_PER_LANE);
  assert.match(over.warning, /সতর্কতা: প্রতি লেনে সর্বোচ্চ 50টি চাবি/);
  assert.match(over.warning, /10টি নতুন চাবি নেওয়া হয়নি/);
  assert.ok(!over.warning.includes('key-0000'), 'no key values in warning');
  assert.ok(!over.summary.includes('key-0000'));
  /* Merge overflow against already-saved keys. */
  const existing = keys(40).split('\n');
  const merged = Fix.analyzeBulkKeys(
    Array.from({ length: 20 },
      (_, i) => 'new-' + String(i).padStart(4, '0') + '-wxyz').join('\n'),
    existing, Logic.MAX_KEYS_PER_LANE);
  assert.equal(merged.accepted, 10);
  assert.equal(merged.dropped, 10);
  assert.equal(merged.mergedTotal, 50);
  /* Duplicates / already saved / invalid counted, not dropped silently. */
  const mixed = Fix.analyzeBulkKeys(
    'aaaaaaaa bbbbbbbb aaaaaaaa short ' + existing[0], existing, 50);
  assert.equal(mixed.duplicates, 1);
  assert.equal(mixed.invalid, 1);
  assert.equal(mixed.alreadySaved, 1);
  assert.equal(mixed.accepted, 2);
  assert.match(mixed.summary, /মোট 42টি থাকবে/);
  assert.equal(Fix.analyzeBulkKeys('', [], 50).summary, '');
  /* Report agrees with the real parser on accepted count. */
  assert.equal(Logic.parseBulkKeys(keys(60)).length, over.accepted);
  /* Wiring: live paste count + warning surfaced on save. */
  assert.match(panel, /bulk\.addEventListener\('input'/);
  assert.match(panel, /Fix\.analyzeBulkKeys\(bulk\.value/);
  assert.match(panel, /state\.lastBulkReports/);
  assert.match(panel, /bulkWarnings\.forEach/);
});

/* 8. Lease gaps: fail-closed status, site-mode/add-lane/test-keys
 * ordering (pasted bulk keys survive a lease refusal). */
test('leaseBlocksWrite: unknown/error blocks, free/mine allows', () => {
  assert.deepEqual(Fix.leaseBlocksWrite(null), { unknown: true });
  assert.deepEqual(Fix.leaseBlocksWrite(undefined), { unknown: true });
  assert.deepEqual(Fix.leaseBlocksWrite({ ok: false }), { unknown: true });
  assert.deepEqual(Fix.leaseBlocksWrite({ ok: true }), { unknown: true },
    'malformed (no active flag) blocks');
  assert.deepEqual(
    Fix.leaseBlocksWrite({ ok: true, active: true, mine: false }),
    { unknown: true }, 'active-other without lease object blocks');
  const lease = { owner: 'panel-a', expiresAt: 999999 };
  assert.equal(Fix.leaseBlocksWrite(
    { ok: true, active: true, mine: false, lease }), lease);
  assert.equal(Fix.leaseBlocksWrite(
    { ok: true, active: false, mine: false, lease: null }), null);
  assert.equal(Fix.leaseBlocksWrite(
    { ok: true, active: true, mine: true, lease }), null,
    'our own lease does not block our writes');
  /* Unknown is not reported as a busy lease. */
  assert.match(Fix.leaseBusyMessage({ unknown: true }),
    /কাজের লক যাচাই করা যায়নি/);
  assert.doesNotMatch(Fix.leaseBusyMessage({ unknown: true }),
    /আরেকটি প্যানেলে ইতিমধ্যে কাজ চলছে/);
  /* Wiring: background error in leaseHeldByOther fails closed. */
  assert.match(panel,
    /async function leaseHeldByOther\(\) \{\n    try \{\n      var res = await leaseMessage\('run-lease-status'\);\n      return Fix\.leaseBlocksWrite\(res\);\n    \} catch \(e\) \{\n      return \{ unknown: true \};/);
  assert.doesNotMatch(panel, /background unreachable: save stays possible/);
});

test('site-mode write is lease-checked before mutating siteModes', () => {
  const at = panel.lastIndexOf(
    "document.querySelectorAll('[data-mode]').forEach");
  assert.ok(at > 0);
  const slice = panel.slice(at, at + 1600);
  const leaseAt = slice.indexOf('await leaseHeldByOther()');
  const writeAt = slice.indexOf('state.siteModes[state.currentOrigin] =');
  const storeAt = slice.indexOf('storageSet({ siteModes: state.siteModes })');
  assert.ok(leaseAt > 0 && leaseAt < writeAt && writeAt < storeAt,
    'lease check precedes site-mode mutation + write');
  assert.match(slice, /সাইটের অনুমতি বদলানো হলো না/);
});

test('add-lane/test-keys: lease before clearing pasted bulk keys', () => {
  /* add-lane: lease check before readLanesFromDom (which clears
   * the bulk boxes). */
  const addAt = panel.indexOf("$('add-lane').addEventListener");
  assert.ok(addAt > 0);
  const addSlice = panel.slice(addAt, addAt + 1100);
  assert.ok(addSlice.indexOf('await leaseHeldByOther()') > 0);
  assert.ok(addSlice.indexOf('await leaseHeldByOther()') <
    addSlice.indexOf('\n    readLanesFromDom();'),
    'add-lane lease check precedes bulk-clearing read');
  /* test-keys: lease acquired (and test claimed) before the read;
   * a refusal leaves the paste box untouched. */
  const testAt = panel.indexOf('async function testAllKeys');
  assert.ok(testAt > 0);
  const testSlice = panel.slice(testAt, testAt + 1800);
  assert.ok(testSlice.indexOf('state.testAllRunning = true;') <
    testSlice.indexOf('await acquireRunLease()'));
  assert.ok(testSlice.indexOf('await acquireRunLease()') <
    testSlice.search(/\n\s+readLanesFromDom\(\);/),
    'test-keys lease grant precedes bulk-clearing read');
  /* Validation failure after the grant releases the lease. */
  assert.match(testSlice, /state\.testAllRunning = false;\n\s+await releaseRunLease\(\);/);
});

/* 9. Load-time route-cache prune: write only if changed, merged. */
test('route-cache prune write guard: changed-only, re-read merge', () => {
  const entry = { steps: [{ a: 'click' }], verified: true, finalSignature: 'x' };
  assert.deepEqual(Fix.verifiedRouteCache(
    { good: entry, legacy: { steps: [{ a: 'click' }] } }), { good: entry });
  assert.equal(Fix.routeCacheChanged({ good: entry }, { good: entry }), false);
  assert.equal(Fix.routeCacheChanged({}, {}), false);
  assert.equal(Fix.routeCacheChanged(
    { good: entry, legacy: {} }, { good: entry }), true);
  assert.equal(Fix.routeCacheChanged(
    { good: entry }, { good: { ...entry, finalSignature: 'y' } }), true);
  assert.equal(Fix.routeCacheChanged(null, {}), false);
  /* Wiring: no write when unchanged; when changed, re-read and
   * write the freshly pruned/merged cache, never the load-time
   * snapshot; a failed re-read skips the write. */
  assert.match(panel,
    /if \(Fix\.routeCacheChanged\(rawRouteCache, state\.routeCache\)\) \{/);
  assert.match(panel, /var freshData = await storageGet\(\['routeCache'\]\);/);
  assert.match(panel,
    /var freshClean = Fix\.verifiedRouteCache\(Logic\.pruneRouteCache\(freshRaw\)\);/);
  assert.match(panel,
    /if \(Fix\.routeCacheChanged\(freshRaw, freshClean\)\) \{\n          storageSet\(\{ routeCache: freshClean \}\)/);
  assert.doesNotMatch(panel,
    /if \(unverified\.length\) \{\n      storageSet\(\{ routeCache: state\.routeCache \}\)/);
});

/* Re-audit P2. leaseBlocksWrite: mine must be exactly true; a
 * truthy non-boolean reply is not proof the lease is ours. */
test('leaseBlocksWrite: mine === true strict', () => {
  const lease = { owner: 'panel-a', expiresAt: 999999 };
  for (const mine of ['yes', 1, {}, [], 'true']) {
    assert.equal(Fix.leaseBlocksWrite(
      { ok: true, active: true, mine, lease }), lease,
      'mine=' + JSON.stringify(mine));
    assert.deepEqual(Fix.leaseBlocksWrite(
      { ok: true, active: true, mine }), { unknown: true },
      'mine=' + JSON.stringify(mine));
  }
  assert.equal(Fix.leaseBlocksWrite(
    { ok: true, active: true, mine: true, lease }), null);
  assert.equal(Fix.leaseBlocksWrite(
    { ok: true, active: false, mine: 'yes', lease: null }), null,
    'no active lease: nothing to block');
  assert.doesNotMatch(panel, /!res\.mine/);
});
