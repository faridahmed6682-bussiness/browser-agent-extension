/* Round 11 final fix: Gemini Live persisted cooldowns + rotating
 * key cursor, and the panel injection-failure label. Pure logic +
 * static panel wiring only — no socket, no real key, no network. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const Logic = require('../src/logic.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const panel = read('src/panel.js');

const NOW = 1_700_000_000_000;
const keys = n => Array.from({ length: n }, (_, i) => 'secret-key-' + i);

test('live cooldown ids + durations: quota pair 60s, auth key 10m, model 10m, other pair 15s', () => {
  const h = Logic.liveKeyHash('secret-key-0');
  assert.match(h, /^[0-9a-f]{8}$/);
  assert.equal(Logic.liveCooldownId('secret-key-0', 'm1'), h + '|m1');
  assert.deepEqual(Logic.LIVE_COOLDOWN_MS, {
    quota: 60_000, auth: 600_000, other: 15_000, model: 600_000
  });
  const quota = Logic.applyLiveCooldown({}, {
    key: 'secret-key-0', model: 'm1', kind: 'quota', now: NOW });
  assert.deepEqual(quota, { [h + '|m1']: NOW + 60_000 });
  const auth = Logic.applyLiveCooldown({}, {
    key: 'secret-key-0', model: 'm1', kind: 'auth', now: NOW });
  assert.deepEqual(auth, { [h + '|*']: NOW + 600_000 });
  const model = Logic.applyLiveCooldown({}, {
    key: 'secret-key-0', model: 'm1', kind: 'model', now: NOW });
  assert.deepEqual(model, { 'm:m1': NOW + 600_000 });
  const other = Logic.applyLiveCooldown({}, {
    key: 'secret-key-0', model: 'm1', kind: 'other', now: NOW });
  assert.deepEqual(other, { [h + '|m1']: NOW + 15_000 });
  /* goAway / normal-close are not failures: nothing cools down. */
  for (const kind of ['goAway', 'normal-close', 'reconnect']) {
    assert.deepEqual(Logic.applyLiveCooldown({}, {
      key: 'secret-key-0', model: 'm1', kind, now: NOW }), {}, kind);
  }
  /* No raw key value in any persisted map; input map untouched;
   * a shorter failure never shortens a longer cooldown. */
  for (const map of [quota, auth, model, other]) {
    assert.ok(!JSON.stringify(map).includes('secret-key-0'));
  }
  const before = { [h + '|m1']: NOW + 60_000 };
  const after = Logic.applyLiveCooldown(before, {
    key: 'secret-key-0', model: 'm1', kind: 'other', now: NOW });
  assert.equal(after[h + '|m1'], NOW + 60_000);
  assert.deepEqual(before, { [h + '|m1']: NOW + 60_000 });
});

test('live cooldown prune: expired/invalid dropped, cap 200 keeps latest expiries', () => {
  const h = Logic.liveKeyHash('secret-key-0');
  assert.deepEqual(Logic.pruneLiveCooldowns({
    [h + '|m1']: NOW - 1,            /* expired */
    [h + '|*']: NOW,                 /* expires exactly now */
    'm:m1': NOW + 1000,              /* live */
    'secret-key-0|m1': NOW + 1000,   /* raw-key-shaped id: dropped */
    'garbage': NOW + 1000,
    [h + '|m2']: 'not-a-number'
  }, NOW), { 'm:m1': NOW + 1000 });
  assert.deepEqual(Logic.pruneLiveCooldowns(null, NOW), {});
  const many = {};
  for (let i = 0; i < 250; i++) {
    many[i.toString(16).padStart(8, '0') + '|m1'] = NOW + 1000 + i;
  }
  const pruned = Logic.pruneLiveCooldowns(many, NOW);
  assert.equal(Object.keys(pruned).length, 200);
  assert.equal(Logic.LIVE_COOLDOWN_MAX, 200);
  assert.equal(pruned[(249).toString(16).padStart(8, '0') + '|m1'],
    NOW + 1249, 'latest expiry kept');
  assert.equal(pruned[(0).toString(16).padStart(8, '0') + '|m1'],
    undefined, 'earliest expiry dropped past the cap');
});

test('live success clears pair + auth wildcard + model, leaves others', () => {
  const h0 = Logic.liveKeyHash('secret-key-0');
  const h1 = Logic.liveKeyHash('secret-key-1');
  const cleared = Logic.clearLiveCooldown({
    [h0 + '|m1']: NOW + 60_000,
    [h0 + '|*']: NOW + 600_000,
    'm:m1': NOW + 600_000,
    [h1 + '|m1']: NOW + 60_000,
    'm:m2': NOW + 600_000
  }, { key: 'secret-key-0', model: 'm1', now: NOW });
  assert.deepEqual(cleared, {
    [h1 + '|m1']: NOW + 60_000, 'm:m2': NOW + 600_000 });
});

test('liveFailoverPlan filters cooled pairs before the cap', () => {
  const ks = keys(3);
  const h = i => Logic.liveKeyHash(ks[i]);
  /* Quota pair: key0 skipped on m1 only, still offered on m2. */
  let plan = Logic.liveFailoverPlan(ks, ['m1', 'm2'], {
    cooldowns: { [h(0) + '|m1']: NOW + 60_000 }, now: NOW });
  assert.deepEqual(plan.attempts.map(a => [a.keyIndex, a.model]), [
    [1, 'm1'], [2, 'm1'], [0, 'm2'], [1, 'm2'], [2, 'm2']]);
  /* Auth wildcard: key0 skipped on every model. */
  plan = Logic.liveFailoverPlan(ks, ['m1', 'm2'], {
    cooldowns: { [h(0) + '|*']: NOW + 600_000 }, now: NOW });
  assert.ok(plan.attempts.every(a => a.keyIndex !== 0));
  assert.equal(plan.attempts[0].keyIndex, 1);
  /* Model entry: m1 skipped for every key. */
  plan = Logic.liveFailoverPlan(ks, ['m1', 'm2'], {
    cooldowns: { 'm:m1': NOW + 600_000 }, now: NOW });
  assert.ok(plan.attempts.every(a => a.model === 'm2'));
  /* Expired entries filter nothing. */
  plan = Logic.liveFailoverPlan(ks, ['m1'], {
    cooldowns: { [h(0) + '|*']: NOW - 1, 'm:m1': NOW - 1 }, now: NOW });
  assert.equal(plan.attempts.length, 3);
  assert.equal(plan.attempts[0].keyIndex, 0);
  /* All cooled: empty plan, no attempts, fallback state. */
  plan = Logic.liveFailoverPlan(ks, ['m1'], {
    cooldowns: { 'm:m1': NOW + 600_000 }, now: NOW });
  assert.deepEqual(plan.attempts, []);
  assert.equal(plan.state.attempts, 0);
  assert.equal(
    Logic.nextLiveAttempt(plan.state, 'quota').action, 'fallback');
});

test('cooled keys are skipped within cap 12, not counted against it', () => {
  const ks = keys(30);
  const cooldowns = {};
  for (let i = 0; i < 12; i++) {
    cooldowns[Logic.liveKeyHash(ks[i]) + '|m1'] = NOW + 60_000;
  }
  const plan = Logic.liveFailoverPlan(ks, ['m1'],
    { cooldowns, now: NOW });
  assert.equal(plan.attempts.length, 12);
  assert.deepEqual(plan.attempts.map(a => a.keyIndex),
    [12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
});

test('liveKeyCursor rotates the start key (hash only, wraps, unknown = top)', () => {
  const ks = keys(20);
  const plan = Logic.liveFailoverPlan(ks, ['m1'], {
    now: NOW, cursorHash: Logic.liveKeyHash(ks[12]) });
  assert.equal(plan.attempts[0].keyIndex, 12, 'starts at key 13');
  assert.deepEqual(plan.attempts.map(a => a.keyIndex),
    [12, 13, 14, 15, 16, 17, 18, 19, 0, 1, 2, 3], 'wraps');
  assert.equal(plan.state.cursorHash, Logic.liveKeyHash(ks[13]),
    'cursor to persist is the key after the attempted one');
  assert.ok(!JSON.stringify(plan).includes('secret-key-'),
    'plan/state carry hashes and indexes only, never raw keys');
  const unknown = Logic.liveFailoverPlan(ks, ['m1'], {
    now: NOW, cursorHash: 'deadbeef' });
  assert.equal(unknown.attempts[0].keyIndex, 0);
});

test('key 13 is reachable next session after a 12-attempt session', () => {
  const ks = keys(20);
  let cooldowns = {};
  let state = Logic.liveFailoverPlan(ks, ['m1'],
    { cooldowns, now: NOW }).state;
  let made = 1;
  let next;
  for (let i = 0; i < 30; i++) {
    cooldowns = Logic.applyLiveCooldown(cooldowns, {
      key: ks[state.keyIndex], model: 'm1', kind: 'quota', now: NOW });
    next = Logic.nextLiveAttempt(state, 'quota');
    if (next.action !== 'retry') break;
    made++;
    state = next;
  }
  assert.equal(made, 12, 'cap reached on keys 1-12');
  assert.equal(next.action, 'fallback');
  assert.equal(next.cursorHash, Logic.liveKeyHash(ks[12]),
    'cursor left on key 13');
  /* Next session, cooldowns still in force + persisted cursor. */
  const plan2 = Logic.liveFailoverPlan(ks, ['m1'], {
    cooldowns, now: NOW + 1000, cursorHash: next.cursorHash });
  assert.equal(plan2.attempts[0].keyIndex, 12, 'key 13 first');
  assert.deepEqual(plan2.attempts.map(a => a.keyIndex),
    [12, 13, 14, 15, 16, 17, 18, 19]);
  /* Cursor alone (cooldowns expired) also starts at key 13. */
  const plan3 = Logic.liveFailoverPlan(ks, ['m1'], {
    cooldowns, now: NOW + 61_000, cursorHash: next.cursorHash });
  assert.equal(plan3.attempts[0].keyIndex, 12);
});

test('nextLiveAttempt consumes the pair list, pruning auth keys / models', () => {
  const ks = keys(3);
  /* Quota consumes exactly one pair. */
  let plan = Logic.liveFailoverPlan(ks, ['m1', 'm2'], { now: NOW });
  let next = Logic.nextLiveAttempt(plan.state, 'quota');
  assert.deepEqual([next.keyIndex, next.model], [1, 'm1']);
  assert.equal(next.pairs.length, plan.attempts.length - 1);
  assert.equal(next.cursorHash, Logic.liveKeyHash(ks[2]));
  /* Auth prunes the key from every remaining pair. */
  plan = Logic.liveFailoverPlan(ks, ['m1', 'm2'], { now: NOW });
  next = Logic.nextLiveAttempt(plan.state, 'auth');
  assert.deepEqual([next.keyIndex, next.model], [1, 'm1']);
  assert.ok(next.pairs.every(p => p.keyIndex !== 0));
  assert.deepEqual(next.deadKeys, [0]);
  /* Model prunes the model from every remaining pair. */
  plan = Logic.liveFailoverPlan(ks, ['m1', 'm2'], { now: NOW });
  next = Logic.nextLiveAttempt(plan.state, 'model');
  assert.deepEqual([next.keyIndex, next.model], [0, 'm2']);
  assert.ok(next.pairs.every(p => p.model !== 'm1'));
  /* Cooldown-filtered pairs are never re-offered by rotation. */
  plan = Logic.liveFailoverPlan(ks, ['m1', 'm2'], {
    cooldowns: { [Logic.liveKeyHash(ks[1]) + '|*']: NOW + 600_000 },
    now: NOW });
  next = Logic.nextLiveAttempt(plan.state, 'quota');
  assert.equal(next.keyIndex, 2);
  assert.ok(next.pairs.every(p => p.keyIndex !== 1));
});

test('panel wiring: liveCooldowns/liveKeyCursor via storageGet/Set, no raw keys', () => {
  assert.match(panel,
    /liveData = await storageGet\(\['liveCooldowns', 'liveKeyCursor'\]\);/);
  assert.match(panel, /storageGet\(\['liveCooldowns'\]\)/);
  assert.match(panel, /var obj = \{ liveCooldowns: map \};/);
  assert.match(panel, /obj\.liveKeyCursor = cursorHash;/);
  assert.match(panel, /return storageSet\(obj\);/);
  assert.match(panel, /Logic\.liveFailoverPlan\(keys, models, \{/);
  assert.match(panel, /cursorHash: liveData && liveData\.liveKeyCursor/);
  assert.match(panel, /Logic\.pruneLiveCooldowns\(/);
  assert.match(panel, /Logic\.applyLiveCooldown\(s\.cooldowns/);
  assert.match(panel, /Logic\.clearLiveCooldown\(s\.cooldowns/);
  assert.match(panel, /persistLiveState\(\{\s*\n?\s*kind: kind,/);
  assert.match(panel, /persistLiveState\(\{\s*\n?\s*clear: true,/);
  /* All-cooled plan falls back before any socket/mic use. */
  assert.match(panel, /if \(!plan\.attempts\.length\) \{/);
  assert.match(panel, /সব Gemini চাবি\/মডেল এখন cooldown-এ আছে/);
  /* Persisted shapes never carry the key list or a raw key. */
  assert.ok(!/liveCooldowns:\s*s\.keys/.test(panel));
  assert.ok(!/liveKeyCursor:\s*(key|s\.keys)/.test(panel));
  assert.ok(!panel.includes('liveCooldowns: keys'));
});

test('panel injection failure label uses injectionFailureKind, not always restricted', () => {
  assert.match(panel,
    /var injectKind = Logic\.injectionFailureKind\(injectErr\);/);
  assert.match(panel,
    /if \(injectKind === 'restricted'\) \{\s*\n\s*return \{ ok: false, restricted: true,/);
  assert.match(panel,
    /return \{ ok: false, restricted: false,\s*\n\s*injectionFailureKind: injectKind,/);
  /* Snapshot caller shows the accurate friendly error; the
   * store/system text only for a truly restricted tab. */
  assert.match(panel,
    /snapRes && snapRes\.restricted \? RESTRICTED_TAB_BN\s*\n\s*: \(snapRes && snapRes\.error\)/);
  assert.match(panel, /result\.injectionFailureKind/);
  /* The kinds behind the label: ordinary site = permission. */
  assert.equal(Logic.injectionFailureKind(
    'Cannot access contents of url "https://example.com/". ' +
    'Extension manifest must request permission to access this host.'),
    'permission');
  assert.equal(Logic.injectionFailureKind(
    'Cannot access contents of url "https://chromewebstore.google.com/".'),
    'restricted');
});
