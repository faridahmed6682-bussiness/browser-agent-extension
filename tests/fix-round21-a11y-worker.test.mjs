import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Logic from '../src/logic.js';
import {
  parseArgs,
  parseAgentBrowserSnapshot,
  runAgentBrowserAction
} from '../scripts/long-run-worker.mjs';

const contentJs = fs.readFileSync(new URL('../src/content.js', import.meta.url), 'utf8');
const panelHtml = fs.readFileSync(new URL('../src/panel.html', import.meta.url), 'utf8');
const panelJs = fs.readFileSync(new URL('../src/panel.js', import.meta.url), 'utf8');

test('validateAction accepts @eN refs strictly while keeping numeric string "3" rejected', () => {
  assert.deepEqual(Logic.validateAction({ a: 'click', ref: '@e12' }), { ok: true, action: { a: 'click', ref: 12 } });
  assert.deepEqual(Logic.validateAction({ a: 'type', ref: '@e4', text: 'hello', submit: true }), {
    ok: true,
    action: { a: 'type', ref: 4, text: 'hello', submit: true }
  });
  assert.deepEqual(Logic.validateAction({ a: 'scroll', ref: '@e2', dir: 'down' }), {
    ok: true,
    action: { a: 'scroll', ref: 2, dir: 'down' }
  });
  assert.equal(Logic.validateAction({ a: 'click', ref: '3' }).ok, false);
  assert.equal(Logic.validateAction({ a: 'click', ref: '@e0' }).ok, false);
});

test('formatCompactA11ySnapshot produces shorter @eN A11y tree with redactions', () => {
  const sample = {
    url: 'https://shop.example.com/items?token=secret123',
    title: 'Shop Catalog',
    outline: [
      { tag: 'main', role: 'main', text: '' },
      { tag: 'h1', role: 'heading', text: 'Featured Laptops' }
    ],
    elements: [
      { ref: 1, role: 'button', tag: 'button', label: 'Search Products' },
      { ref: 2, role: 'link', tag: 'a', label: 'Details Page', href: 'https://shop.example.com/items/macbook' },
      { ref: 3, role: 'textbox', tag: 'input', label: 'পাসওয়ার্ড', secret: true, value: 'hunter2pass' }
    ],
    excerpt: 'Browse laptops and accessories on Shop Catalog'
  };
  const verbose = Logic.formatSnapshot(sample);
  const compact = Logic.formatSnapshot(sample, { compact: true });
  assert.ok(compact.length < verbose.length);
  assert.match(compact, /A11y: main \| hdg "Featured Laptops"/);
  assert.match(compact, /@e1 btn "Search Products"/);
  assert.match(compact, /@e2 lnk "Details Page" -> \/items\/macbook/);
  assert.match(compact, /@e3 txt "পাসওয়ার্ড" val=\(hidden\)/);
  assert.equal(compact.includes('hunter2pass'), false);
  assert.equal(compact.includes('secret123'), false);
});

test('content.js collectA11yOutline and panel compactA11y wiring', () => {
  assert.match(contentJs, /var collectA11yOutline = function \(\)/);
  assert.match(contentJs, /outline: collectA11yOutline\(\)/);
  assert.match(panelHtml, /id="compactA11y" type="checkbox" checked/);
  assert.match(panelJs, /compactA11y: true,/);
  assert.match(panelJs, /compact: !!state\.compactA11y/);
});

test('worker supports --engine agent-browser with safe CLI execution and snapshot parsing', () => {
  const args = parseArgs(['--url', 'https://example.com', '--goal', 'check', '--engine', 'agent-browser']);
  assert.equal(args.engine, 'agent-browser');
  assert.throws(() => parseArgs(['--engine', 'unknown']));

  const parsed = parseAgentBrowserSnapshot([
    '@e1 [button] "Search"',
    '- link "Docs" [ref=e2]',
    '@e3 [textbox] "Password"'
  ].join('\n'), { url: 'https://example.com' });
  assert.equal(parsed.elements.length, 3);
  assert.equal(parsed.elements[0].ref, 1);
  assert.equal(parsed.elements[1].role, 'link');
  assert.equal(parsed.elements[2].secret, true);

  const calls = [];
  const res = runAgentBrowserAction(
    { a: 'type', ref: 1, text: 'hello', submit: true },
    parsed,
    '',
    (cliArgs) => { calls.push(cliArgs); return ''; }
  );
  assert.equal(res, 'value_changed');
  assert.deepEqual(calls, [['fill', '@e1', 'hello'], ['press', 'Enter']]);

  assert.equal(
    runAgentBrowserAction({ a: 'click', ref: 3 }, parsed, '', () => ''),
    'secret-blocked'
  );
  assert.equal(
    runAgentBrowserAction({ a: 'navigate', url: 'http://127.0.0.1:3000' }, parsed, '', () => ''),
    'blocked'
  );
});
