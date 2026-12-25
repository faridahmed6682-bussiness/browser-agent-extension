import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const GH = require('../src/github-client.js');
test('github device flow: built-in public client_id prefilled', () => {
  assert.equal(GH.DEFAULT_CLIENT_ID, 'Ov23lijyGxPIk4IApC26');
  assert.equal(GH.isValidClientId(GH.DEFAULT_CLIENT_ID), true);
  const html = readFileSync(new URL('../src/panel.html', import.meta.url), 'utf8');
  assert.ok(html.includes('value="Ov23lijyGxPIk4IApC26"'));
});
