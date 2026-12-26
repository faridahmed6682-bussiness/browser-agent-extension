import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const content = fs.readFileSync(new URL('../src/content.js', import.meta.url), 'utf8');
const panelHtml = fs.readFileSync(new URL('../src/panel.html', import.meta.url), 'utf8');
const panelJs = fs.readFileSync(new URL('../src/panel.js', import.meta.url), 'utf8');

test('numbered badges default to hidden in content script and respect toggle', () => {
  assert.match(content, /var showBadgesEnabled = false;/);
  assert.match(content, /function showBadges\(elements\) \{\n    ensureOverlay\(\);\n    hideBadges\(\);\n    if \(!showBadgesEnabled\) return;/);
  assert.match(content, /if \(msg\.type === 'set-show-badges'\)/);
  assert.match(content, /if \(typeof msg\.showBadges === 'boolean'\)/);
});

test('panel exposes opt-in showBadges setting defaulting to false', () => {
  assert.match(panelHtml, /id="showBadges" type="checkbox"/);
  assert.doesNotMatch(panelHtml, /id="showBadges"[^>]*checked/);
  assert.match(panelJs, /showBadges: false,/);
  assert.match(panelJs, /storageGet\(\['longRunMode', 'visionFallback', 'showBadges', 'fastResearch', 'baFastResearchOptIn'\]\)/);
  assert.match(panelJs, /type: 'set-show-badges', enabled: true/);
  assert.match(panelJs, /type: 'set-show-badges', enabled: state\.showBadges/);
});

test('ensureHostAccess only logs permission warning when not granted', () => {
  const fnIdx = panelJs.indexOf('function ensureHostAccess()');
  const fn = panelJs.slice(fnIdx, panelJs.indexOf('function permissionCard()'));
  assert.match(fn, /if \(!granted\) warnDenied\(\);/);
  assert.match(fn, /if \(!has\) warnDenied\(\);/);
  assert.ok(fn.indexOf('warnDenied = function') < fn.indexOf('api.permissions.request'));
  assert.ok(!/if \(!api\.permissions\.request\) return containsFallback\(\);\s+log\(/.test(fn));
});
