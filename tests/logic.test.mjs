import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const Logic = createRequire(import.meta.url)('../src/logic.js');

test('presets match spec', () => {
  const byId = Object.fromEntries(Logic.PRESETS.map(p => [p.id, p]));
  assert.equal(byId.gemini.baseUrl, 'https://generativelanguage.googleapis.com/v1beta/openai');
  assert.equal(byId.gemini.model, 'gemini-3.5-flash-lite');
  assert.equal(byId.groq.baseUrl, 'https://api.groq.com/openai/v1');
  assert.equal(byId.groq.model, 'qwen/qwen3.8-27b');
  assert.equal(byId.openrouter.baseUrl, 'https://openrouter.ai/api/v1');
  assert.equal(byId.openrouter.model, 'openrouter/free');
  assert.equal(byId.custom.baseUrl, '');
});

test('step cap default 20, config 5-40', () => {
  assert.equal(Logic.DEFAULT_MAX_STEPS, 20);
  assert.equal(Logic.clampMaxSteps(undefined), 20);
  assert.equal(Logic.clampMaxSteps(1), 5);
  assert.equal(Logic.clampMaxSteps(99), 40);
  assert.equal(Logic.clampMaxSteps(25), 25);
});

test('redactDigits hides phone/OTP/card-like runs, keeps short numbers', () => {
  assert.ok(!Logic.redactDigits('call 01712345678 now').includes('01712345678'));
  assert.ok(!Logic.redactDigits('code 483920').includes('483920'));
  assert.ok(!Logic.redactDigits('card 4242 4242 4242 4242').includes('4242'));
  assert.equal(Logic.redactDigits('দাম 500 টাকা, 2026 সাল'), 'দাম 500 টাকা, 2026 সাল');
});

test('fingerprint stable and label-sensitive', () => {
  const a = Logic.fingerprint({ role: 'button', label: 'Save', tag: 'button' });
  const b = Logic.fingerprint({ role: 'button', label: ' save ', tag: 'button' });
  const c = Logic.fingerprint({ role: 'button', label: 'Delete', tag: 'button' });
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('secret element detection EN + Bengali + autocomplete', () => {
  assert.equal(Logic.isSecretElement({ tag: 'input', type: 'password', label: '' }), true);
  assert.equal(Logic.isSecretElement({ tag: 'input', type: 'text', autocomplete: 'one-time-code', label: 'Code' }), true);
  assert.equal(Logic.isSecretElement({ tag: 'input', type: 'text', autocomplete: 'cc-number', label: 'Card' }), true);
  assert.equal(Logic.isSecretElement({ tag: 'input', type: 'text', label: 'পাসওয়ার্ড' }), true);
  assert.equal(Logic.isSecretElement({ tag: 'input', type: 'text', label: 'যাচাইকরণ কোড' }), true);
  assert.equal(Logic.isSecretElement({ tag: 'input', type: 'text', label: 'কার্ড নম্বর' }), true);
  assert.equal(Logic.isSecretElement({ tag: 'input', type: 'search', label: 'খুঁজুন' }), false);
  assert.equal(Logic.isSecretElement({ tag: 'button', type: '', label: 'Password help' }), false);
});

test('classifySafety pauses on secret, captcha, payment', () => {
  assert.equal(Logic.classifySafety({ elements: [{ tag: 'input', type: 'password' }] }).pause, true);
  assert.equal(Logic.classifySafety({
    elements: [], iframes: [{ src: 'https://www.google.com/recaptcha/api2/anchor' }]
  }).pause, true);
  assert.equal(Logic.classifySafety({
    elements: [], iframes: [{ src: 'https://challenges.cloudflare.com/turnstile' }]
  }).pause, true);
  assert.equal(Logic.classifySafety({
    elements: [{ tag: 'input', type: 'text', label: 'খুঁজুন' }], iframes: []
  }).pause, false);
});

test('consequential labels EN + Bengali', () => {
  for (const s of ['Send', 'Post', 'Delete account', 'Buy now', 'Place order', 'পাঠান', 'মুছুন', 'অর্ডার করুন', 'পেমেন্ট করুন']) {
    assert.equal(Logic.isConsequentialLabel(s), true, s);
  }
  for (const s of ['Search', 'খুঁজুন', 'Next', 'আরও দেখুন']) {
    assert.equal(Logic.isConsequentialLabel(s), false, s);
  }
});

test('per-site mode default ask', () => {
  assert.equal(Logic.siteModeFor({}, 'https://a.com'), 'ask');
  assert.equal(Logic.siteModeFor({ 'https://a.com': 'block' }, 'https://a.com'), 'block');
  assert.equal(Logic.siteModeFor({ 'https://a.com': 'weird' }, 'https://a.com'), 'ask');
  assert.equal(Logic.originOf('https://a.com/x?y=1'), 'https://a.com');
  assert.equal(Logic.originOf('not a url'), '');
});

test('formatSnapshot caps refs at 100, hides secret values, redacts digits', () => {
  const elements = Array.from({ length: 130 }, (_, i) => ({
    ref: i + 1, role: 'button', label: 'B' + i
  }));
  elements[0] = { ref: 1, role: 'textbox', label: 'পাসওয়ার্ড', secret: true, value: 'hunter2secret' };
  elements[1] = { ref: 2, role: 'textbox', label: 'Phone', value: '01712345678' };
  const text = Logic.formatSnapshot({
    url: 'https://x.com', title: 'T', elements,
    excerpt: 'যোগাযোগ 01712345678 দাম 500'
  });
  assert.ok(!text.includes('hunter2secret'));
  assert.ok(text.includes('val=(hidden)'));
  assert.ok(!text.includes('01712345678'));
  assert.ok(text.includes('500'));
  assert.ok(text.includes('[100]'));
  assert.ok(!text.includes('[101]'));
  assert.ok(text.includes('বাদ গেছে'));
});

test('formatSnapshot marks dialog, iframe, fold', () => {
  const text = Logic.formatSnapshot({
    url: 'https://x.com', title: 'T', dialog: true,
    elements: [{ ref: 1, role: 'button', label: 'OK', fold: 'below', disabled: true }],
    iframes: [{ src: 'https://other.com/embed', title: 'Video', crossOrigin: true }]
  });
  assert.ok(text.includes('ডায়ালগ'));
  assert.ok(text.includes('below-fold'));
  assert.ok(text.includes('disabled'));
  assert.ok(text.includes('cross-origin'));
});

test('parseAction strips think/fences, takes first balanced JSON', () => {
  assert.deepEqual(
    Logic.parseAction('<think>hmm {"a":"click","ref":9}</think>```json\n{"a":"click","ref":3}\n```').action,
    { a: 'click', ref: 3 });
  assert.deepEqual(
    Logic.parseAction('sure! {"a":"type","ref":2,"text":"a } brace","submit":true} done').action,
    { a: 'type', ref: 2, text: 'a } brace', submit: true });
  assert.equal(Logic.parseAction('no json here').ok, false);
  assert.equal(Logic.parseAction('{"a":"explode"}').ok, false);
  assert.equal(Logic.parseAction('{"a":"click"}').ok, false);
  assert.equal(Logic.parseAction('{"a":"navigate","url":"javascript:alert(1)"}').ok, false);
  assert.deepEqual(Logic.parseAction('{"a":"wait","ms":99999}').action, { a: 'wait', ms: 5000 });
  assert.deepEqual(Logic.parseAction('{"a":"done","note":"হয়ে গেছে"}').action, { a: 'done', note: 'হয়ে গেছে' });
});

test('loop detection needs 3 identical in a row', () => {
  assert.equal(Logic.detectLoop(['a', 'a', 'a']), true);
  assert.equal(Logic.detectLoop(['a', 'b', 'a', 'a']), false);
  assert.equal(Logic.detectLoop(['a', 'a']), false);
});

test('revalidation: ok only on exact match; any mismatch is stale, never remap', () => {
  const expected = { ref: 5, fingerprint: 'abc', snapshotId: 7 };
  assert.equal(Logic.decideRevalidation(expected,
    { snapshotId: 7, connected: true, fingerprint: 'abc', visible: true }).decision, 'ok');
  assert.equal(Logic.decideRevalidation(expected,
    { snapshotId: 7, connected: true, fingerprint: 'abc', visible: false }).decision, 'stale');
  assert.equal(Logic.decideRevalidation(expected,
    { snapshotId: 7, connected: true, fingerprint: 'abc', visible: true, disabled: true }).decision, 'stale');
  /* snapshot mismatch = stale even if a unique lookalike exists */
  assert.deepEqual(Logic.decideRevalidation(expected,
    { snapshotId: 8, connected: true, fingerprint: 'abc', visible: true }),
    { decision: 'stale', reason: 'snapshot-mismatch' });
  assert.deepEqual(Logic.decideRevalidation(expected,
    { snapshotId: 7, connected: true, fingerprint: 'xyz', visible: true }),
    { decision: 'stale', reason: 'fingerprint-mismatch' });
  assert.equal(Logic.decideRevalidation(expected,
    { snapshotId: 7, connected: false, fingerprint: '' }).decision, 'stale');
  assert.deepEqual(Logic.decideRevalidation(expected,
    { snapshotId: 7, connected: true, fingerprint: 'abc', visible: true, occluded: true }),
    { decision: 'stale', reason: 'occluded' });
});

test('history trimming keeps last 6, collapses older', () => {
  const steps = Array.from({ length: 10 }, (_, i) => ({ summary: 'step' + (i + 1) }));
  const { recent, collapsed } = Logic.trimHistory(steps, 6);
  assert.equal(recent.length, 6);
  assert.equal(recent[0].summary, 'step5');
  assert.ok(collapsed.includes('step1'));
  assert.equal(Logic.trimHistory(steps.slice(0, 3), 6).collapsed, '');
});

test('lane order skips disabled/keyless/cooldown, wraps from preferred', () => {
  const now = 1000;
  const lanes = [
    { id: 'a', baseUrl: 'https://a.com', model: 'm', key: 'k', keyOrigin: 'https://a.com' },
    { id: 'b', baseUrl: 'https://b.com', model: 'm', key: '', keyOrigin: 'https://b.com' },
    { id: 'c', baseUrl: 'https://c.com', model: 'm', key: 'k', keyOrigin: 'https://c.com', cooldownUntil: 2000 },
    { id: 'd', baseUrl: 'https://d.com', model: 'm', key: 'k', keyOrigin: 'https://d.com', enabled: false },
    { id: 'e', baseUrl: 'https://e.com', model: 'm', key: 'k', keyOrigin: 'https://e.com' }
  ];
  assert.deepEqual(Logic.laneOrder(lanes, now).map(l => l.id), ['a', 'e']);
  assert.deepEqual(Logic.laneOrder(lanes, now, 'e').map(l => l.id), ['e', 'a']);
  assert.deepEqual(Logic.laneOrder([], now), []);
});

test('failover statuses and cooldowns', () => {
  assert.equal(Logic.shouldFailover(429), true);
  assert.equal(Logic.shouldFailover(500), true);
  assert.equal(Logic.shouldFailover(401), true);
  assert.equal(Logic.shouldFailover(400), true);
  assert.equal(Logic.shouldFailover(404), true);
  assert.equal(Logic.shouldFailover(422), true);
  assert.ok(Logic.cooldownForStatus(401) > Logic.cooldownForStatus(429));
});

test('model request: thinking-off per provider, json mode toggle', () => {
  const msgs = [{ role: 'user', content: 'x' }];
  const groq = Logic.buildModelRequest({ baseUrl: 'https://api.groq.com/openai/v1/', model: 'm' }, msgs);
  assert.equal(groq.url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(groq.body.reasoning_effort, 'none');
  assert.equal(groq.body.temperature, 0.1);
  assert.equal(groq.body.max_tokens, 320);
  assert.deepEqual(groq.body.response_format, { type: 'json_object' });
  const or = Logic.buildModelRequest({ baseUrl: 'https://openrouter.ai/api/v1', model: 'm' }, msgs, { jsonMode: false });
  assert.deepEqual(or.body.reasoning, { effort: 'none', exclude: true });
  assert.equal(or.body.response_format, undefined);
  const gem = Logic.buildModelRequest({ baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'm' }, msgs);
  assert.equal(gem.kind, 'gemini');
  assert.equal(gem.body.reasoning_effort, undefined);
});

test('maskKey never reveals full key', () => {
  assert.equal(Logic.maskKey(''), '');
  assert.ok(!Logic.maskKey('abcdefghij').includes('abcdef'));
  assert.ok(Logic.maskKey('abcdefghij').endsWith('ghij'));
});

test('buildMessages carries goal, history, snapshot, one-JSON rule', () => {
  const msgs = Logic.buildMessages({
    goal: 'দাম খুঁজো',
    history: [{ summary: 'ক্লিক: "Search" → changed' }],
    snapshotText: '[1] button "Go"'
  });
  assert.equal(msgs[0].role, 'system');
  assert.ok(msgs[0].content.includes('একটি JSON'));
  assert.ok(msgs[1].content.includes('দাম খুঁজো'));
  assert.ok(msgs[1].content.includes('[1] button "Go"'));
});

test('classifyChange', () => {
  assert.equal(Logic.classifyChange({ url: 'a' }, { url: 'b' }), 'navigated');
  assert.equal(Logic.classifyChange({ url: 'a' }, { url: 'a', valueSet: true }), 'value_set');
  assert.equal(Logic.classifyChange({ scrollY: 0 }, { scrollY: 500 }), 'scrolled');
  assert.equal(Logic.classifyChange({ textHash: 'x' }, { textHash: 'y' }), 'changed');
  assert.equal(Logic.classifyChange({ textHash: 'x' }, { textHash: 'x' }), 'no_change');
  assert.equal(Logic.classifyChange({}, { error: 'x' }), 'error');
});
