import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
test('chat-style UI: avatar, status pill, bubbles, pill composer, plus', () => {
  const css = read('src/panel.css'), html = read('src/panel.html'), js = read('src/panel.js');
  assert.match(css, /\.brand-mark\{width:44px;height:44px;border-radius:50%/);
  assert.match(css, /#status\{[^}]*border-radius:999px/);
  assert.match(css, /#log \.me\{background:var\(--chat-accent\)/);
  assert.match(css, /\.composer-box\{border-radius:28px/);
  assert.match(html, /id="composer-plus"/);
  assert.match(js, /'composer-plus'/);
  assert.ok(!/Muse/.test(css + html), 'no Muse branding');
});
test('mini overlay chat style', () => {
  const c = read('src/content.js');
  assert.match(c, /#6847e8/);
  assert.match(c, /border-radius:24px/);
});
