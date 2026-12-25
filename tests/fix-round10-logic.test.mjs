import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Logic = require('../src/logic.js');

/* ---------- (1) destination vocab: path / query / hidden / ancestor ---------- */

test('destination path: trash/upgrade/renew/downgrade/end/stop/exit/unfriend', () => {
  for (const p of [
    '/trash', '/move-to-trash', '/empty-trash', '/items/5/trash',
    '/upgrade', '/upgrade-plan', '/plan/upgrade', '/renew',
    '/renew-subscription', '/downgrade', '/plan/downgrade',
    '/end-membership', '/membership/end', '/end-subscription',
    '/stop-subscription', '/subscription/stop', '/exit-group',
    '/group/exit', '/group/5/exit', '/exit', '/unfriend',
    '/users/5/unfriend', '/endMembership', '/stopSubscription',
    '/exitGroup', '/moveToTrash'
  ]) assert.equal(Logic.isSensitiveActionPath(p), true, p);
  /* Mere letter-runs and view compounds are not the action. */
  for (const p of [
    '/trashcan', '/renewable-energy', '/exit-intent', '/blog',
    '/membership', '/subscription', '/group/5'
  ]) assert.equal(Logic.isSensitiveActionPath(p), false, p);
});

test('destination query: action=trash/upgrade/.../endMembership/exitGroup', () => {
  for (const q of [
    'trash', 'upgrade', 'renew', 'downgrade', 'end-membership',
    'endMembership', 'endSubscription', 'stop-subscription',
    'stopSubscription', 'exit-group', 'exitGroup', 'unfriend',
    'moveToTrash', 'trashItem', 'upgradeNow', 'exit'
  ]) {
    assert.equal(Logic.hasSensitiveActionQuery(
      'https://x.test/items?action=' + q), true, q);
    assert.equal(Logic.hasSensitiveActionQuery(
      'https://x.test/items?task=' + q), true, 'task=' + q);
  }
  for (const q of ['renewal', 'view', 'list', 'history']) {
    assert.equal(Logic.hasSensitiveActionQuery(
      'https://x.test/items?action=' + q), false, q);
  }
});

test('destination hidden action + submitter values carry the vocab', () => {
  for (const v of [
    'trash', 'upgrade', 'renew', 'downgrade', 'endMembership',
    'stopSubscription', 'exitGroup', 'unfriend', 'moveToTrash'
  ]) {
    assert.equal(Logic.hiddenDestructiveAction({
      label: 'Go', tag: 'button', type: 'button',
      formContext: { action: '/items', method: 'post', hiddenAction: v }
    }), true, 'hiddenAction=' + v);
    assert.equal(Logic.hiddenDestructiveAction({
      label: 'Go', tag: 'button', type: 'submit',
      name: 'action', submitValue: v,
      formContext: { action: '/items', method: 'post' }
    }), true, 'submitValue=' + v);
  }
});

test('destination ancestor link/form: innocent label still confirms in Allow', () => {
  const click = (target, mode) => Logic.confirmationDecision({
    mode: mode || 'allow', action: { a: 'click' }, target,
    origin: 'https://x.test', currentUrl: 'https://x.test/home'
  });
  /* Button/span inside an ancestor <a href=/trash|/upgrade|...>. */
  for (const href of [
    'https://x.test/trash', 'https://x.test/upgrade',
    'https://x.test/end-membership', 'https://x.test/exit-group',
    'https://x.test/items?action=unfriend',
    'https://x.test/items?action=stopSubscription'
  ]) {
    const el = { label: 'Go', tag: 'span', ancestorHref: href };
    assert.equal(Logic.isConsequentialElement(el), true, href);
    assert.equal(Logic.isPaymentOrDeleteElement(el), true, href);
    assert.equal(click(el).confirm, true, href + ' allow');
  }
  /* Labelled control inside an ancestor link. */
  const labelled = {
    label: 'Go', tag: 'label',
    labelledControl: {
      label: 'Go', tag: 'button', type: 'button',
      ancestorHref: 'https://x.test/renew'
    }
  };
  assert.equal(Logic.isPaymentOrDeleteElement(labelled), true);
  assert.equal(click(labelled).confirm, true);
  /* Ancestor form: inert button inside <form action=/trash>. */
  for (const action of [
    '/trash', '/upgrade', '/membership/end', '/group/exit',
    '/items?action=downgrade'
  ]) {
    const el = {
      label: 'Go', tag: 'button', type: 'button',
      formContext: { action, method: 'post' }
    };
    assert.equal(Logic.isConsequentialElement(el), true, action);
    assert.equal(Logic.isPaymentOrDeleteElement(el), true, action);
    assert.equal(click(el).confirm, true, action + ' allow');
  }
  /* Submit control whose form action is the destination. */
  const submit = {
    label: 'Go', tag: 'button', type: 'submit',
    formContext: { action: '/stop-subscription', method: 'post' }
  };
  assert.equal(Logic.isPaymentOrDeleteElement(submit), true);
  assert.equal(click(submit).confirm, true);
  /* Navigate straight at the destination confirms in Allow. */
  for (const url of [
    'https://x.test/trash', 'https://x.test/upgrade',
    'https://x.test/end-membership'
  ]) {
    assert.equal(Logic.confirmationDecision({
      mode: 'allow', action: { a: 'navigate', url },
      origin: 'https://x.test'
    }).confirm, true, url);
  }
  /* Innocent ancestor stays routine. */
  assert.equal(click({
    label: 'Go', tag: 'span', ancestorHref: 'https://x.test/blog'
  }).confirm, false);
});

test('labels: End subscription / Exit / ট্র্যাশ / আপগ্রেড / রিনিউ confirm', () => {
  const click = (label, mode) => Logic.confirmationDecision({
    mode, action: { a: 'click' },
    target: { label, tag: 'button', type: 'button' }
  });
  /* Payment/delete tier: confirm even in Allow. */
  for (const label of [
    'End subscription', 'ট্র্যাশ', 'ট্র্যাশে পাঠান', 'আপগ্রেড',
    'আপগ্রেড করুন', 'রিনিউ', 'রিনিউ করুন', 'ডাউনগ্রেড'
  ]) {
    assert.equal(Logic.isPaymentOrDeleteLabel(label), true, label);
    assert.equal(click(label, 'ask').confirm, true, label + ' ask');
    assert.equal(click(label, 'allow').confirm, true, label + ' allow');
  }
  /* Consequential tier: confirm in Ask. */
  for (const label of ['Exit', 'Exit group', 'আনফ্রেন্ড']) {
    assert.equal(Logic.isConsequentialLabel(label), true, label);
    assert.equal(click(label, 'ask').confirm, true, label + ' ask');
  }
  assert.equal(click('Next', 'ask').confirm, false);
});

/* ---------- (2) smart-quote / backtick quoted secret redaction ---------- */

test('redact: smart-quote and backtick quoted secret word + value', () => {
  const cases = [
    '“password” hunter2x',
    '“password”: “hunter2x”',
    '“password” “hunter2x”',
    '‘password’ hunter2x',
    '`password` hunter2x',
    '`password`: `hunter2x`',
    '«password» hunter2x',
    '“token” hunter2x',
    '“api key”: “hunter2x”',
    '“cvv” 123',
    'my “password” is hunter2x',
    '“password”: “correct horse”',
    'password: “correct horse”',
    'password is `hunter2x`'
  ];
  for (const s of cases) {
    const r = Logic.redactSensitiveText(s);
    assert.ok(!r.includes('hunter2x'), s + ' => ' + r);
    assert.ok(!r.includes('horse'), s + ' => ' + r);
    assert.ok(r.includes('[গোপন]'), s + ' => ' + r);
  }
  /* Unquoted passphrase after a quoted word is hidden whole. */
  const multi = Logic.redactSensitiveText('“password” correct horse battery');
  assert.ok(!multi.includes('horse'), multi);
  assert.ok(!multi.includes('battery'), multi);
});

test('redact: quoted Bengali secret word “পাসওয়ার্ড”', () => {
  for (const s of [
    '“পাসওয়ার্ড” hunter2x',
    '“পাসওয়ার্ড”: “hunter2x”',
    '`পাসওয়ার্ড` hunter2x',
    'আমার “পাসওয়ার্ড” হলো hunter2x',
    'পাসওয়ার্ড: “hunter2x”'
  ]) {
    const r = Logic.redactSensitiveText(s);
    assert.ok(!r.includes('hunter2x'), s + ' => ' + r);
    assert.ok(r.includes('[গোপন]'), s + ' => ' + r);
  }
});

test('redact: quoted secret word in ordinary sentences survives', () => {
  for (const s of [
    '“password” field is required',
    '`password` is required',
    'the word “password” means secret',
    '“পাসওয়ার্ড” দিন',
    '“hello” world',
    '“code” 404'
  ]) assert.equal(Logic.redactSensitiveText(s), s, s);
});

/* ---------- (3) interrupt pending stop priority slot ---------- */

const gateRun = {
  status: 'running', phase: 'gate', goal: 'দাম দেখো',
  history: [{ summary: 'ধাপ ১' }], step: 2, maxSteps: 20
};

test('interrupt: pending stop is never overwritten by correction/pause', () => {
  let s = Logic.interruptTransition(gateRun,
    { intent: 'stop', text: 'থামো' }).state;
  assert.equal(s.pendingIntent.intent, 'stop');
  assert.equal(s.pendingStop.intent, 'stop');

  s = Logic.interruptTransition(s,
    { intent: 'correction', text: 'বরং নীলটা' }).state;
  assert.equal(s.pendingIntent.intent, 'stop', 'correction must not displace stop');
  assert.equal(s.pendingStop.intent, 'stop');
  assert.deepEqual(s.pendingQueue.map(p => p.intent),
    ['stop', 'correction']);

  s = Logic.interruptTransition(s, { intent: 'pause' }).state;
  assert.equal(s.pendingIntent.intent, 'stop', 'pause must not displace stop');
  assert.deepEqual(s.pendingQueue.map(p => p.intent),
    ['stop', 'correction', 'pause']);

  /* Boundary applies the stop; the rest is moot and cleared. */
  const applied = Logic.interruptTransition(s, { intent: 'step-boundary' });
  assert.equal(applied.action, 'stop');
  assert.equal(applied.state.status, 'stopping');
  assert.equal(applied.state.pendingIntent, null);
  assert.equal(applied.state.pendingStop, null);
  assert.deepEqual(applied.state.pendingQueue, []);
});

test('interrupt: stop jumps ahead of queued correction/pause, drops neither', () => {
  let s = Logic.interruptTransition(gateRun,
    { intent: 'correction', text: 'বরং নীলটা' }).state;
  s = Logic.interruptTransition(s, { intent: 'pause' }).state;
  assert.equal(s.pendingIntent.intent, 'correction');
  s = Logic.interruptTransition(s, { intent: 'stop' }).state;
  assert.equal(s.pendingIntent.intent, 'stop', 'stop takes priority slot');
  assert.deepEqual(s.pendingQueue.map(p => p.intent),
    ['correction', 'pause', 'stop']);
  const applied = Logic.interruptTransition(s, { intent: 'gate-resolved' });
  assert.equal(applied.action, 'stop');
  assert.equal(applied.state.pendingIntent, null);
});

test('interrupt: resume cancels stop/pause slots, correction stays queued', () => {
  let s = Logic.interruptTransition(gateRun,
    { intent: 'correction', text: 'বরং নীলটা' }).state;
  s = Logic.interruptTransition(s, { intent: 'stop' }).state;
  const resumed = Logic.interruptTransition(s, { intent: 'resume' });
  assert.equal(resumed.action, 'resume');
  assert.equal(resumed.state.pendingStop, null);
  assert.equal(resumed.state.pendingIntent.intent, 'correction');
  const applied = Logic.interruptTransition(resumed.state,
    { intent: 'step-boundary' });
  assert.equal(applied.action, 'correction');
  assert.match(applied.state.goal, /সংশোধন: বরং নীলটা/);
  assert.equal(applied.state.pendingIntent, null);
});

test('interrupt: queued corrections apply one per boundary, in order', () => {
  let s = Logic.interruptTransition(
    { ...gateRun, phase: 'executing' },
    { intent: 'correction', text: 'প্রথমটা' }).state;
  s = Logic.interruptTransition(s,
    { intent: 'correction', text: 'দ্বিতীয়টা' }).state;
  assert.deepEqual(s.pendingQueue.map(p => p.text),
    ['প্রথমটা', 'দ্বিতীয়টা']);
  const first = Logic.interruptTransition(s, { intent: 'step-boundary' });
  assert.equal(first.action, 'correction');
  assert.equal(first.state.pendingIntent.text, 'দ্বিতীয়টা');
  const second = Logic.interruptTransition(first.state,
    { intent: 'step-boundary' });
  assert.equal(second.action, 'correction');
  assert.equal(second.state.pendingIntent, null);
  assert.equal(second.state.corrections.length, 2);
});

test('interrupt: legacy pendingIntent-only state seeds the queue', () => {
  const legacy = { ...gateRun, pendingIntent: { intent: 'stop', text: 'থামো' } };
  const s = Logic.interruptTransition(legacy,
    { intent: 'correction', text: 'বরং ওটা' }).state;
  assert.equal(s.pendingIntent.intent, 'stop');
  assert.deepEqual(s.pendingQueue.map(p => p.intent),
    ['stop', 'correction']);
  /* Input state is never mutated. */
  assert.equal(legacy.pendingQueue, undefined);
});

test('classify: কাজ শেষ হয়েছে থামো is stop, before progress', () => {
  const intent = t => Logic.classifyInterrupt(t, gateRun).intent;
  for (const t of [
    'কাজ শেষ হয়েছে থামো', 'শেষ হয়েছে কি, থামো', 'কতদূর, থামো',
    'ভুল হচ্ছে, থামো', 'থামো', 'বন্ধ করো', 'please stop', 'stop now'
  ]) assert.equal(intent(t), 'stop', t);
});

test('classify: progress / negation / question false positives stay non-stop', () => {
  const intent = t => Logic.classifyInterrupt(t, gateRun).intent;
  assert.equal(intent('শেষ হয়েছে কি'), 'progress');
  assert.equal(intent('কাজ শেষ হয়েছে'), 'progress');
  assert.equal(intent('কতদূর'), 'progress');
  assert.equal(intent('থামো না'), 'resume');
  assert.equal(intent('থামো না, চালাও'), 'resume');
  assert.equal(intent('কাজ শেষ হয়েছে, থামো না চালাও'), 'resume');
  assert.equal(intent('কীভাবে থামো'), 'new-task');
  assert.equal(intent('সে বলল থামো'), 'new-task');
  assert.equal(intent('আমি থামো বলিনি'), 'new-task');
  assert.equal(intent('অর্ডার বাতিল করো'), 'new-task');
});

/* ---------- (4) Tier 0: ফেসবুক খুলো ---------- */

test('tier0: ফেসবুক খুলো verb, both orders, destination must resolve', () => {
  assert.deepEqual(Logic.parseLocalCommand('ফেসবুক খুলো'),
    { a: 'navigate', local: true, url: 'https://www.facebook.com' });
  assert.deepEqual(Logic.parseLocalCommand('খুলো ফেসবুক'),
    { a: 'navigate', local: true, url: 'https://www.facebook.com' });
  assert.deepEqual(Logic.parseLocalCommand('ইউটিউব খুলো'),
    { a: 'navigate', local: true, url: 'https://www.youtube.com' });
  assert.deepEqual(Logic.parseLocalCommand('ফেসবুক খুলো।'),
    { a: 'navigate', local: true, url: 'https://www.facebook.com' });
  /* Unresolvable destination stays with the model. */
  assert.equal(Logic.parseLocalCommand('গান খুলো'), null);
  assert.equal(Logic.parseLocalCommand('দরজা খুলো'), null);
});
