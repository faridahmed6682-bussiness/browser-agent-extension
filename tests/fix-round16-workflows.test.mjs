import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const Logic = require('../src/logic.js');
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('workflow: strips secrets, rejects unsafe steps, roundtrips JSON export/import', () => {
  assert.equal(Logic.createSavedWorkflow({ goal: 'password is secret123 login' }), null);

  const wf = Logic.createSavedWorkflow({
    name: 'সংবাদ চেক',
    goal: 'প্রথম পেজ দেখো তারপর নিচে স্ক্রোল করো',
    origin: 'https://example.com',
    steps: [
      { a: 'click', fingerprint: 'btn-news', consequential: false, secret: false },
      { a: 'click', fingerprint: 'btn-pay', consequential: true, secret: false },
      { a: 'navigate', url: 'http://127.0.0.1/admin' },
      { a: 'navigate', url: 'https://example.com/news?token=abc' },
      { a: 'scroll', dir: 'down' },
      { a: 'wait', ms: 1200 }
    ]
  }, 1700000000000);
  assert.ok(wf);
  assert.equal(wf.steps.length, 4);
  assert.equal(wf.steps[1].url, 'https://example.com/news');

  const json = Logic.exportWorkflowsJson([wf]);
  const imp = Logic.importWorkflowsJson(json);
  assert.equal(imp.ok, true);
  assert.equal(imp.workflows.length, 1);
  assert.equal(imp.workflows[0].name, 'সংবাদ চেক');

  assert.equal(Logic.importWorkflowsJson('not json').ok, false);
  assert.equal(Logic.importWorkflowsJson('{"workflows": []}').ok, false);
});

test('extract: sanitizes rows and neutralizes CSV formula injection', () => {
  const rows = Logic.sanitizeExtractedRows([
    { title: '=SUM(A1:A2)', text: 'ফোন 01712345678, "বিশেষ"', link: 'https://example.com/item?secret=1#x' },
    { title: 'bad', text: 'skip', link: 'javascript:alert(1)' }
  ]);
  assert.equal(rows.length, 2);
  assert.ok(!rows[0].text.includes('01712345678'));
  assert.equal(rows[0].link, 'https://example.com/item');
  assert.equal(rows[1].link, '');

  const csv = Logic.rowsToCsv(rows);
  assert.match(csv, /^index,title,text,link\n/);
  assert.match(csv, /'=SUM\(A1:A2\)/);
  assert.match(csv, /""বিশেষ""/);
});

test('workflow + extract wiring in content.js, panel.html, panel.js', () => {
  const content = read('src/content.js');
  const html = read('src/panel.html');
  const panel = read('src/panel.js');
  assert.match(content, /msg\.type === 'extract-list'/);
  assert.match(content, /if \(isOverlayNode\(node\)\) continue;/);
  assert.match(html, /id="wf-save-last"/);
  assert.match(html, /id="wf-export"/);
  assert.match(html, /id="wf-import"/);
  assert.match(html, /id="workflow-list"/);
  assert.match(html, /id="extract-csv"/);
  assert.match(html, /id="extract-json"/);
  assert.match(panel, /runListExtraction/);
  assert.match(panel, /baWorkflows/);
});
