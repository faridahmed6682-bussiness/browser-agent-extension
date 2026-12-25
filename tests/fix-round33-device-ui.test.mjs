import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../src/panel.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../src/panel.css', import.meta.url), 'utf8');
const js = fs.readFileSync(new URL('../src/panel.js', import.meta.url), 'utf8');

test('360px header, composer and device card do not overlap', () => {
  assert.match(css, /@media \(max-width:520px\)/);
  assert.match(css, /\.header-actions\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(css, /\.composer-toolbar \.voice-row\{display:grid;grid-template-columns:44px minmax\(0,1fr\) minmax\(0,1fr\)/);
  assert.match(css, /\.composer-toolbar \.actions\{display:grid/);
  assert.match(css, /\.cw-code-row\{display:grid;grid-template-columns:minmax\(0,1fr\) auto auto/);
  assert.match(css, /#gh-verify-link\{grid-column:1\/-1/);
});

test('device flow explains authorize steps and offers check retry cancel', () => {
  assert.match(html, /Authorize/);
  assert.match(html, /id="gh-device-check"/);
  assert.match(html, /id="gh-device-retry"/);
  assert.match(html, /id="gh-device-cancel"/);
  assert.match(html, /id="gh-device-msg-text"/);
});

test('device polling is serialized, auto-checks on return, retries network', () => {
  assert.doesNotMatch(js, /cwState\.pollTimer = setInterval/);
  assert.match(js, /pollInFlight/);
  assert.match(js, /pollGeneration/);
  assert.match(js, /visibilitychange/);
  assert.match(js, /window\.addEventListener\('focus'/);
  assert.match(js, /github-device-status/);
  assert.match(js, /watchDeviceStatus/);
  assert.match(js, /কোডের মেয়াদ শেষ/);
  assert.match(js, /অনুমোদন বাতিল/);
});
