import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('Fix CI button deep-links auto-fix workflow, no auto-merge', () => {
  const html = readFileSync(new URL('../src/panel.html', import.meta.url), 'utf8');
  assert.ok(html.includes('id="fix-ci-btn"'));
  assert.ok(html.includes('actions/workflows/auto-fix.yml'));
  const wf = readFileSync(new URL('../.github/workflows/auto-fix.yml', import.meta.url), 'utf8');
  assert.ok(wf.includes('AUTO_FIX_ENABLED'));
  assert.ok(!/gh pr merge/.test(wf));
});
