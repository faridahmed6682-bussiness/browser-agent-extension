import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Logic from '../src/logic.js';
import Hybrid from '../src/hybrid-builder.js';
import GitHub from '../src/github-client.js';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const panelJs = read('src/panel.js');
const panelHtml = read('src/panel.html');
const contentJs = read('src/content.js');
const backgroundJs = read('src/background.js');

test('tabless search query is redacted before leaving the device', () => {
  const urls = Logic.buildTablessSearchUrls(
    'mail me at a@b.com call 01712345678 browser tool research');
  const joined = urls.join(' ');
  assert.ok(!joined.includes('a%40b.com') && !joined.includes('01712345678'));
  assert.ok(urls.length >= 3);
});

test('fast research and screenshot are opt-in, disclosed, server excluded', () => {
  assert.doesNotMatch(panelHtml, /id="fastResearch" type="checkbox" checked/);
  assert.match(panelHtml, /DuckDuckGo/);
  assert.match(panelHtml, /ডেভেলপার সার্ভারে কখনো নয়/);
  assert.match(panelJs, /hasImage/);
  assert.match(panelJs, /fastResearch: false,/);
});

test('relaxed confirm policies still confirm hard-red destinations', () => {
  for (const policy of ['delete_only', 'delete_payment']) {
    const d = Logic.confirmationDecision({
      action: { a: 'navigate', url: 'http://evil.example/x' },
      origin: 'https://a.example', confirmPolicy: policy
    });
    assert.equal(d.confirm, true, policy);
    const priv = Logic.confirmationDecision({
      action: { a: 'click', ref: 1 },
      target: { tag: 'a', label: 'go', href: 'https://127.0.0.1/admin' },
      origin: 'https://a.example', currentUrl: 'https://a.example/',
      confirmPolicy: policy
    });
    assert.equal(priv.confirm, true, policy + ' private');
  }
});

test('per-site Block covers click, type and switch_tab', () => {
  const siteModes = { 'https://blocked.example': 'block' };
  assert.equal(Logic.confirmationDecision({
    action: { a: 'click', ref: 1 }, target: { tag: 'button', label: 'Go' },
    origin: 'https://blocked.example', siteModes
  }).blocked, 'block-origin');
  assert.equal(Logic.confirmationDecision({
    action: { a: 'type', ref: 1, text: 'x' },
    target: { tag: 'input', type: 'text', label: 'Name' },
    origin: 'https://blocked.example', siteModes
  }).blocked, 'block-origin');
  assert.equal(Logic.confirmationDecision({
    action: { a: 'switch_tab', tabId: 9 },
    origin: 'https://a.example', siteModes,
    targetTabUrl: 'https://blocked.example/page'
  }).blocked, 'block-origin');
});

test('type/select autosave in consequential context confirms', () => {
  const d = Logic.confirmationDecision({
    action: { a: 'type', ref: 1, text: 'Cancelled' },
    target: { tag: 'select', label: 'Order status',
      formContext: { action: '/orders/update', label: 'Order' } },
    origin: 'https://shop.example', currentUrl: 'https://shop.example/orders'
  });
  assert.equal(d.confirm, true);
});

test('empty form action gates the current URL', () => {
  const d = Logic.confirmationDecision({
    action: { a: 'type', ref: 1, text: 'x', submit: true },
    target: { tag: 'input', type: 'text', label: 'Note',
      formContext: { action: '', method: 'post' } },
    origin: 'https://shop.example',
    currentUrl: 'https://shop.example/checkout'
  });
  assert.equal(d.confirm, true);
});

test('fingerprint covers hidden and sibling field hashes', () => {
  const base = { tag: 'button', type: 'submit', label: 'Save',
    formContext: { action: '/save', hiddenFieldsHash: 'aaa', siblingFieldsHash: 'bbb' } };
  const changed = { ...base,
    formContext: { action: '/save', hiddenFieldsHash: 'ccc', siblingFieldsHash: 'bbb' } };
  assert.notEqual(Logic.fingerprint(base), Logic.fingerprint(changed));
  assert.match(contentJs, /hiddenFieldsHash/);
  assert.match(contentJs, /siblingFieldsHash/);
});

test('workflow export rejects token-in-path navigate steps', () => {
  const wf = Logic.createSavedWorkflow({
    goal: 'open invite', origin: 'https://a.example',
    steps: [
      { a: 'navigate', url: 'https://a.example/invite/AbC123xYz987QwErTy' },
      { a: 'navigate', url: 'https://a.example/dashboard' }
    ]
  });
  assert.equal(wf.steps.length, 1);
  assert.equal(wf.steps[0].url, 'https://a.example/dashboard');
});

test('Gemini grounding refuses unbound keys', () => {
  assert.equal(Logic.buildGeminiSearchGroundingRequest(
    { key: 'k', model: 'gemini-2.5-flash' }, 'best browser research'), null);
  assert.ok(Logic.buildGeminiSearchGroundingRequest(
    { key: 'k', model: 'gemini-2.5-flash', verifiedGeminiKey: true },
    'best browser research'));
});

test('content execute is serialized and idempotent; mini red has no Yes', () => {
  assert.match(contentJs, /executeChain/);
  assert.match(contentJs, /executedIds/);
  assert.match(panelJs, /executeId:/);
  assert.match(contentJs, /meta\.tier === 'red'/);
  assert.match(contentJs, /প্যানেলে দেখে সিদ্ধান্ত নিন/);
});

test('capture requires exact active tab; github proxy has timeout and cap', () => {
  assert.match(backgroundJs, /capture-wrong-tab/);
  assert.match(backgroundJs, /body-too-large/);
  assert.match(backgroundJs, /x-oauth-scopes/);
  assert.equal(GitHub.isAllowedApiPath('GET', '/repos/a/b/contents/%2e%2e/secret'), false);
  assert.equal(GitHub.isAllowedApiPath('POST', '/repos/a/b/git/blobs'), true);
  assert.equal(GitHub.isAllowedApiPath('PATCH', '/repos/a/b/git/refs/heads/main'), true);
});

test('hybrid zip CRC and ext_ secret scan', () => {
  const bytes = new TextEncoder().encode('hello');
  assert.equal(Hybrid.crc32Of(bytes), 0x3610a686);
  assert.equal(Hybrid.scanForSecrets('token ext_' + 'a'.repeat(32)), true);
  assert.match(panelJs, /CRC মেলেনি/);
  assert.match(panelJs, /git\/trees/);
});

test('docs make no false no-server claim; screenshots removed', () => {
  for (const f of ['README.md', 'docs/privacy-policy.md', 'docs/listing-text.md',
    'docs/store-listing.md']) {
    assert.doesNotMatch(read(f), /no developer server|operates \*\*no server/i, f);
  }
  assert.equal(fs.existsSync(new URL('../public/assets/aistudio', import.meta.url)), false);
});

test('CI pins actions, times out, isolates web-ext lint', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.doesNotMatch(ci, /uses: actions\/[a-z-]+@v4/);
  assert.match(ci, /timeout-minutes/);
  assert.match(ci, /firefox-lint:/);
  assert.match(ci, /--ignore-scripts web-ext@10\.10\.0/);
});

test('preview server is loopback and memory-only', () => {
  const server = read('server.js');
  assert.match(server, /127\.0\.0\.1/);
  assert.doesNotMatch(server, /localStorage\.setItem/);
});
