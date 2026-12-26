import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { validateVersion } from '../build.mjs';

const Logic = createRequire(import.meta.url)('../src/logic.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const panel = read('src/panel.js');
const content = read('src/content.js');
const background = read('src/background.js');
const ci = read('.github/workflows/ci.yml');

/* 1. Firefox Android wrong tab: capture + activation, pin, show origin */
test('choosePinnedTab prefers captured, then activated, never lastAccessed', () => {
  const tabs = [
    { id: 1, url: 'https://a.com/', title: 'A', lastAccessed: 999 },
    { id: 2, url: 'https://b.com/', title: 'B' },
    { id: 3, url: 'moz-extension://x/panel.html', title: 'Panel' }
  ];
  assert.equal(Logic.choosePinnedTab({ captured: { id: 2 }, tabs, panelTabId: 3 }).tab.id, 2);
  assert.equal(Logic.choosePinnedTab({ captured: { id: 2 }, tabs, panelTabId: 3 }).source, 'captured');
  assert.equal(Logic.choosePinnedTab({ activatedIds: [2, 1], tabs, panelTabId: 3 }).tab.id, 2);
  assert.equal(Logic.choosePinnedTab({ tabs, panelTabId: 3 }).source, 'fallback');
  assert.equal(Logic.choosePinnedTab({ tabs: [tabs[2]], panelTabId: 3 }).tab, null);
  assert.ok(!panel.includes('(b.lastAccessed'), 'panel must not sort by lastAccessed');
  assert.match(background, /api\.action\.onClicked/);
  assert.match(background, /captured = \{ id: tab\.id/);
  assert.match(background, /tabs\.onActivated/);
  assert.match(panel, /state\.pinnedTabId = cand\.tab\.id/);
  assert.match(panel, /showPinned\(cand\.tab, cand\.source\)/);
  assert.match(panel, /cand\.source === 'fallback'/);
});

/* 2. Safety pause loop + cards resolve on stop/timeout */
test('pause-resume proceeds, secret typing still forbidden, cards resolve', () => {
  assert.match(panel, /safetyAcknowledged/);
  assert.match(panel, /if \(!safetyAcknowledged\.has\(safetyKey\)\)/);
  assert.match(panel, /action\.a === 'type' \|\| action\.a === 'click'\) && target && Logic\.isSecretElement\(target\)/);
  assert.match(panel, /state\.cardResolve\(false\)/, 'Stop resolves open card');
  assert.match(panel, /cap = Math\.min\(cap, Math\.max\(0, state\.deadline - Date\.now\(\)\)\)/, 'card timeout capped by deadline');
  assert.match(panel, /\}, 5 \* 60 \* 1000\)/, 'pause card has a timeout');
});

/* 3. Secret detection from every signal, untruncated, separate scan */
test('secret detection misses from audit are fixed', () => {
  assert.equal(Logic.isSecretElement({ tag: 'input', type: 'text', name: 'otp', label: 'Enter code' }), true);
  assert.equal(Logic.isSecretElement({ tag: 'input', type: 'text', name: 'password', label: 'Enter' }), true);
  assert.equal(Logic.isSecretElement({ tag: 'input', type: 'text', label: 'Code' }), true);
  assert.equal(Logic.isSecretElement({ tag: 'input', type: 'text', id: 'userPassword', label: 'Enter' }), true);
  assert.equal(Logic.isSecretElement({ tag: 'input', type: 'text', placeholder: 'Enter OTP', label: '' }), true);
  assert.equal(Logic.isSecretElement({ tag: 'input', type: 'tel', label: '', ariaLabel: 'Verification code' }), true);
  assert.equal(Logic.isSecretElement({
    tag: 'input', type: 'text', label: 'Code',
    formContext: { id: 'login-form', action: '/login' }
  }), true);
  assert.equal(Logic.isSecretElement({ tag: 'input', type: 'text', label: 'Coupon code' }), false);
  assert.equal(Logic.isSecretElement({ tag: 'input', type: 'text', label: 'Search' }), false);
  /* safety scan separate from cap/dialog */
  const snap = {
    elements: [{ ref: 1, tag: 'button', label: 'OK' }],
    safetyElements: [{ tag: 'input', type: 'password', label: '' }]
  };
  assert.equal(Logic.classifySafety(snap).pause, true);
  assert.match(content, /safetyElements/);
  assert.match(content, /labelFull/);
});

/* 4. Consequential bypasses + navigate risk + Allow still confirms */
test('consequential labels EN+BN and structural signals', () => {
  for (const s of ['Submit', 'Confirm', 'Checkout', 'Purchase', 'Complete purchase',
    'Unsubscribe', 'Yes', 'Proceed', 'নিশ্চিত করুন', 'মুছে ফেলুন', 'অর্ডার দিন', 'সাবমিট করুন']) {
    assert.equal(Logic.isConsequentialLabel(s), true, s);
  }
  assert.equal(Logic.isConsequentialElement({ tag: 'button', type: 'submit', label: 'Go' }), true);
  assert.equal(Logic.isConsequentialElement({
    tag: 'button', type: 'submit', label: 'Search', formContext: { action: '/search' }
  }), false);
  assert.equal(Logic.isConsequentialElement({ tag: 'a', label: 'Next', href: '/checkout' }), true);
  assert.equal(Logic.isConsequentialElement({
    tag: 'button', label: 'OK', formContext: { action: '/account/delete' }
  }), true);
});

test('confirmationDecision: submit, Allow payment/delete, navigate', () => {
  const modes = { 'https://blocked.com': 'block' };
  assert.equal(Logic.confirmationDecision({
    action: { a: 'type', ref: 1, text: 'x', submit: true }, mode: 'ask',
    target: { tag: 'input', label: 'Message', formContext: { action: '/send' } }
  }).confirm, true);
  assert.equal(Logic.confirmationDecision({
    action: { a: 'click', ref: 1 }, mode: 'allow',
    target: { tag: 'button', label: 'Pay now' }
  }).confirm, true, 'Allow still confirms payment');
  assert.equal(Logic.confirmationDecision({
    action: { a: 'click', ref: 1 }, mode: 'allow',
    target: { tag: 'button', label: 'Delete' }
  }).confirm, true, 'Allow still confirms delete');
  assert.equal(Logic.confirmationDecision({
    action: { a: 'click', ref: 1 }, mode: 'allow',
    target: { tag: 'button', label: 'Send' }
  }).confirm, false);
  assert.equal(Logic.confirmationDecision({
    action: { a: 'navigate', url: 'https://blocked.com/x' },
    origin: 'https://a.com', siteModes: modes
  }).blocked, 'block-origin');
  assert.equal(Logic.confirmationDecision({
    action: { a: 'navigate', url: 'https://other.com/x' }, origin: 'https://a.com', siteModes: {}
  }).reason, 'cross-origin');
  assert.equal(Logic.confirmationDecision({
    action: { a: 'navigate', url: 'http://192.168.1.1/admin' }, origin: 'https://a.com', siteModes: {}
  }).reason, 'private-host');
  assert.equal(Logic.confirmationDecision({
    action: { a: 'navigate', url: 'https://user:pass@a.com/x' }, origin: 'https://a.com', siteModes: {}
  }).reason, 'credential-url');
  assert.equal(Logic.isPrivateHost('10.0.0.5'), true);
  assert.equal(Logic.isPrivateHost('172.16.0.1'), true);
  assert.equal(Logic.isPrivateHost('8.8.8.8'), false);
  assert.equal(Logic.isPrivateHost('printer.local'), true);
});

/* 5. Leakage redaction */
test('URL/href/title/goal/history redaction, short codes in secret context', () => {
  assert.equal(Logic.redactUrl('https://x.com/a?token=abc#frag'), 'https://x.com/a');
  assert.equal(Logic.redactUrl('/reset?token=abc'), '/reset');
  assert.equal(Logic.redactUrl('https://user:pass@x.com/a'), 'https://x.com/a');
  const text = Logic.formatSnapshot({
    url: 'https://x.com/?session=zzz', title: 'Your code is 4839',
    elements: [{ ref: 1, role: 'link', label: 'Go', href: '/a?token=zzz' }],
    excerpt: 'code 4839, price 5000'
  });
  assert.ok(!text.includes('zzz') && !text.includes('4839'), text);
  assert.ok(text.includes('5000'), 'plain price survives');
  const msgs = Logic.buildMessages({
    goal: 'code 4839 বসাও', history: [{ summary: 'typed code 4839' }], snapshotText: ''
  });
  assert.ok(!msgs[1].content.includes('4839'), msgs[1].content);
  assert.ok(!Logic.redactDigits('pin 4839', { secretContext: true }).includes('4839'));
  assert.ok(Logic.redactDigits('year 2026').includes('2026'));
});

/* 6. Stale remap removed */
test('no remap path in logic or content', () => {
  assert.ok(!content.includes("decision: remap"), "content must not remap");
  assert.equal(Logic.decideRevalidation(
    { ref: 1, fingerprint: 'a', snapshotId: 1 },
    { snapshotId: 1, connected: true, fingerprint: 'b', visible: true }).decision, 'stale');
  /* fingerprint uses untruncated label + form context */
  const long = 'x'.repeat(80);
  assert.notEqual(
    Logic.fingerprint({ role: 'button', label: long + 'A', labelFull: long + 'A' }),
    Logic.fingerprint({ role: 'button', label: long + 'B', labelFull: long + 'B' }));
});

/* 7. Key safety */
test('preset/base-origin change clears key, HTTPS enforced, cooldown identity', () => {
  const lane = { id: 'l1', baseUrl: 'https://api.groq.com/openai/v1', model: 'm', key: 'k', keyOrigin: 'https://api.groq.com' };
  const preset = Logic.PRESETS.find(p => p.id === 'gemini');
  assert.equal(Logic.applyPresetToLane(lane, preset).key, '', 'key cleared on provider change');
  const same = Logic.applyPresetToLane(lane, Logic.PRESETS.find(p => p.id === 'groq'));
  assert.equal(same.key, 'k');
  assert.equal(Logic.bindLaneKey(lane, { ...lane, baseUrl: 'https://evil.example/v1' }).key, '');
  /* legacy lane, same key, no recorded binding: never silently rebound */
  assert.equal(Logic.bindLaneKey({ ...lane, keyOrigin: '' }, { ...lane, keyOrigin: '' }).keyOrigin, '');
  assert.equal(Logic.laneUsable({ ...lane, keyOrigin: '' }, Date.now()), false);
  assert.equal(Logic.bindLaneKey(lane, { ...lane, key: 'newkey', baseUrl: 'https://evil.example/v1' }).keyOrigin,
    'https://evil.example', 'freshly typed key binds to new origin');
  assert.equal(Logic.validateBaseUrl('http://api.example.com/v1').ok, false);
  assert.equal(Logic.validateBaseUrl('https://api.example.com/v1').ok, true);
  assert.equal(Logic.validateBaseUrl('http://localhost:11434/v1').ok, true);
  assert.equal(Logic.validateBaseUrl('https://user:pass@api.example.com/v1').ok, false);
  assert.equal(Logic.laneUsable({ ...lane, baseUrl: 'http://api.groq.com/openai/v1' }, Date.now()), false);
  assert.equal(Logic.laneUsable({ ...lane, keyOrigin: 'https://other.example' }, Date.now()), false);
  const cooldowns = {};
  Logic.applyCooldown(cooldowns, lane, 429, 1000);
  assert.equal(Logic.laneUsable(lane, 2000, cooldowns), false);
  const other = { ...lane, id: 'l2' };
  assert.equal(Logic.laneUsable(other, 2000, cooldowns), true, 'cooldown keyed by identity, not index');
});

/* 8. Execute retry + content sender/shape validation */
test('execute never blindly retried; content validates sender and shape', () => {
  assert.match(panel, /reason: 'no-receiver'/, 'execute no-receiver is stale resnapshot');
  assert.match(panel, /unknownOutcome: true/);
  assert.match(content, /trustedSender\(sender\)/);
  assert.match(content, /sender\.id !== api\.runtime\.id/);
  assert.match(content, /Logic\.validateAction\(msg\.action\)/);
  assert.match(content, /validated\.action\.ref > Logic\.MAX_REFS/);
});

/* 9. Hard limits */
test('deadline propagated, stop after awaits, triedNoChange consulted', () => {
  assert.equal(Logic.modelTimeoutMs(10000, 9000, 20000), 1000);
  assert.equal(Logic.modelTimeoutMs(10000, 11000, 20000), 0);
  assert.match(panel, /Logic\.modelTimeoutMs\(deadline/);
  assert.match(panel, /askModel\(messages, deadline\)/);
  assert.ok((panel.match(/if \(stopped\(\)\) return;/g) || []).length >= 6);
  assert.match(panel, /if \(triedNoChange\.has\(sig\)\)/);
});

/* 10. Failover on lane errors + repair cooldown */
test('400/404/422 fail over; repair failure cools lane down', () => {
  for (const st of [400, 404, 422, 429, 500, 401]) assert.equal(Logic.shouldFailover(st), true, st);
  assert.match(panel, /applyKeyCooldown\(state\.cooldowns, lane, key, 422/);
  assert.match(panel, /applyKeyCooldown\(state\.cooldowns, lane, key, res2\.status/, 'repair status cooldown');
  assert.match(panel, /applyCooldown\(state\.cooldowns, lane, res\.status/);
});

/* 11. Manifest + host access flow + reviewer notes */
test('host access contains/request flow with Bengali guidance', () => {
  assert.match(panel, /api\.permissions\.contains\(\{ origins: \['<all_urls>'\] \}\)/);
  assert.match(panel, /api\.permissions\.request\(\{ origins: \['<all_urls>'\] \}\)/);
  assert.match(panel, /অনুমতি/);
  const notes = read('docs/reviewer-notes.md');
  assert.match(notes, /<all_urls>/);
  assert.match(notes, /all_frames: false/);
});

/* 12. CI hardening */
test('CI: read-only default, release job, no clobber, secret gate, names', () => {
  assert.match(ci, /^permissions:\n  contents: read/m);
  assert.match(ci, /persist-credentials: false/);
  assert.match(ci, /release:\n    timeout-minutes: 10\n    needs: \[test-build, firefox-lint\]/);
  assert.ok(ci.indexOf('contents: write') > ci.indexOf('release:'),
    'contents:write only in release job');
  assert.ok(!ci.includes('--clobber'));
  assert.match(ci, /already exists — refusing to overwrite/);
  assert.ok(ci.includes('Secret-pattern gate (dist, after build)'),
    'post-build secret gate scans dist');
  assert.ok(ci.indexOf('Secret-pattern gate (before tests)') < ci.indexOf('- name: Unit tests'),
    'secret gate runs before tests');
  assert.match(ci, /gsk_\[A-Za-z0-9\]\{20,\}/, 'Groq key shape in gate');
  assert.match(ci, /browser-agent-extension-chrome-v1\.0\./);
  assert.match(ci, /browser-agent-extension-firefox-unsigned-v1\.0\./);
  /* Node 20 --test cannot expand a quoted glob; bash must expand it. */
  assert.ok(ci.includes('node --test tests/*.test.mjs'), 'shell-expanded test glob');
  assert.ok(!ci.includes("node --test 'tests/"), 'no quoted test glob (Node 20)');
});

/* 13. build version validation, select options, panel dedupe/focus */
test('validateVersion, select options in snapshot, panel tab dedupe', () => {
  assert.equal(validateVersion('1.0.42'), '1.0.42');
  for (const bad of ['bogus', '1.0.x', '01.0.1', '0.0.0', '1.0.65536', '', 'v1.0.1']) {
    assert.throws(() => validateVersion(bad), /invalid --version/, bad);
  }
  const text = Logic.formatSnapshot({
    url: 'https://x.com', title: 'T',
    elements: [{ ref: 1, role: 'combobox', tag: 'select', label: 'Size',
      options: [{ label: 'M', selected: true }, { label: 'L' }] }]
  });
  assert.match(text, /options=\["M"\*, "L"\]/);
  assert.match(content, /info\.options/);
  assert.ok(!background.includes('tabs.remove'),
    'duplicate panel tabs never closed (one may be mid-run)');
  assert.match(background, /windows\.update\(wid, \{ focused: true \}\)/);
});

/* Badges (Vimium-style) */
test('numbered badges: positions pure, drawn in shadow overlay, hidden safely', () => {
  assert.deepEqual(Logic.badgePositions([
    { ref: 1, rect: { left: 10, top: 10, width: 5, height: 5 } },
    { ref: 2, rect: { left: -5, top: 10, width: 5, height: 5 } },
    { ref: 3, rect: { left: 10, top: 900, width: 5, height: 5 } }
  ], { width: 400, height: 800 }), [{ ref: 1, x: 10, y: 10 }]);
  assert.match(content, /showBadges\(elements\)/);
  assert.match(content, /className = 'badge'/);
  assert.match(content, /hideBadges\(\);\n    var before = pageState\(\);/, 'badges hidden on execute');
});

/* Docs truthfulness */
test('docs: key wording, categories, topics, v1-vs-later, no draft headers', () => {
  const readme = read('README.md');
  const privacy = read('docs/privacy-policy.md');
  const listing = read('docs/listing-text.md');
  const checklist = read('docs/repo-setup-checklist.md');
  for (const doc of [readme, privacy, listing]) {
    assert.ok(!/never leave your device|ডিভাইস ছাড়ে না/.test(doc));
  }
  for (const cat of ['websiteContent', 'browsingActivity', 'websiteActivity', 'searchTerms', 'authenticationInfo']) {
    assert.ok(privacy.includes(cat), cat);
  }
  for (const topic of ['browser-automation', 'browser-extension', 'ai-agent',
    'firefox-extension', 'chrome-extension', 'webextension', 'manifest-v3',
    'browser-agent', 'web-automation']) {
    assert.ok(listing.includes(topic), 'listing topic ' + topic);
    assert.ok(checklist.includes(topic), 'checklist topic ' + topic);
  }
  assert.match(readme, /Route cache replay \| \*\*v1 \(সীমিত\)\*\*/);
  assert.match(readme, /Cypress\/Lightpanda/);
  assert.match(readme, /stealth/);
  assert.match(readme, /Apache-2\.0/);
  assert.match(readme, /Chrome 121/);
  assert.match(readme, /firefox-unsigned/);
  assert.match(readme, /not phone-proven/);
  assert.match(readme, /Edge-এ এখনো পরীক্ষা করা হয়নি/);
  for (const f of ['README.md', 'docs/install-guide.md', 'docs/listing-text.md',
    'docs/privacy-policy.md', 'docs/amo-signing-prep.md']) {
    assert.ok(!read(f).includes('খসড়া (Draft)'), f);
    assert.ok(!read(f).includes('Browser Agent Extension'), f);
  }
  assert.match(checklist, /Build \+ audit verification checklist/);
  assert.match(privacy, /tabs\.query/);
  assert.match(privacy, /non-secret field values/);
});
