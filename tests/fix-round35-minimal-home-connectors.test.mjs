import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../src/panel.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../src/panel.css', import.meta.url), 'utf8');
const js = fs.readFileSync(new URL('../src/panel.js', import.meta.url), 'utf8');

test('minimal home shell has floating header, connectors hub, and 5-icon bottom nav', () => {
  assert.match(html, /class="app-shell"\s+data-nav="home"/);
  assert.match(html, /id="menu-toggle"/);
  assert.match(html, /id="header-live-btn"/);
  assert.match(html, /id="header-connectors-btn"/);
  assert.match(html, /id="connectors-hub"/);
  assert.match(html, /id="conn-gh-badge"/);
  assert.match(html, /id="conn-pair-badge"/);
  assert.match(html, /id="conn-open-pairing"/);
  assert.match(html, /id="conn-open-lanes"/);

  const navBtns = html.match(/data-nav-btn="(home|code|connectors|tasks|settings)"/g) || [];
  assert.equal(navBtns.length, 5);
  assert.doesNotMatch(html, /\bMuse\b/i);
  assert.doesNotMatch(css, /\bMuse\b/i);
});

test('CSS scopes home to minimal chat, browser card, and pill composer without clutter', () => {
  assert.match(css, /\.app-shell\[data-nav="home"\] \.mode-tabs/);
  assert.match(css, /\.app-shell\[data-nav="home"\] #connectors-hub/);
  assert.match(css, /\.app-shell\[data-nav="home"\] #coding-workspace/);
  assert.match(css, /\.app-shell\[data-nav="home"\] #settings/);
  assert.match(css, /\.app-shell\[data-nav="home"\] \.quick-prompts/);
  assert.match(css, /\.app-shell\[data-nav="home"\] #start:disabled\s*\{\s*display:\s*none;/);

  assert.match(css, /\.app-shell\[data-nav="connectors"\] \.cw-workbench/);
  assert.match(css, /\.app-shell\[data-nav="connectors"\] #connectors-hub/);
  assert.match(css, /\.app-shell\[data-nav="code"\] #coding-workspace/);
  assert.match(css, /\.bottom-nav\s*\{/);
  assert.match(css, /grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\)/);
});

test('panel.js wires navigation, live connector badges, menu drawer sync, and running state', () => {
  assert.match(js, /function setNavView\(/);
  assert.match(js, /function updateConnectorBadges\(/);
  assert.match(js, /function initMinimalNavUi\(/);
  assert.match(js, /initMinimalNavUi\(\);/);
  assert.match(js, /classList\.toggle\('is-running', mode === 'working' \|\| mode === 'paused'\)/);
  assert.match(js, /\$?\('menu-toggle'\)/);
  assert.match(js, /\$?\('header-connectors-btn'\)/);
  assert.match(js, /\$?\('header-live-btn'\)/);
  assert.match(js, /if \(jumpId === 'composer-plus'\)\s*\{\s*setNavView\('connectors'\);/);
});
