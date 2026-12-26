import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const content = read('src/content.js');
const panel = read('src/panel.js');

test('content mini overlay renders in-page resume, confirm, and stopped action buttons', () => {
  assert.match(content, /class="action-row" hidden/);
  assert.match(content, /function setMiniAction\(mode, meta\)/);
  assert.match(content, /msg\.type === 'mini-action'/);
  assert.match(content, /✓ আমি শেষ করেছি/);
  assert.match(content, /▶ চালিয়ে যান/);
  assert.match(content, /✓ হ্যাঁ/);
  assert.match(content, /✕ না/);
  assert.match(content, /sendMini\('mini-resume'\)/);
  assert.match(content, /sendMini\('mini-resume-last'\)/);
  assert.match(content, /sendMini\('mini-confirm', null, \{ decision: true, cardId: cardId \}\)/);
  assert.match(content, /sendMini\('mini-confirm', null, \{ decision: false, cardId: cardId \}\)/);
});

test('panel wires in-page resume, confirm, and stopped restart with sender and cardId checks', () => {
  assert.match(panel, /function miniAction\(mode, text, meta, collapse\)/);
  assert.match(panel, /function resumeStoppedTaskFromPage\(fromTabId\)/);
  assert.match(panel, /msg\.type === 'mini-resume'/);
  assert.match(panel, /msg\.type === 'mini-resume-last'/);
  assert.match(panel, /msg\.type === 'mini-confirm'/);
  assert.match(panel, /msg\.cardId === state\.activeCardId/);
  assert.match(panel, /state\.activeCardKind === 'confirm'/);
  assert.match(panel, /miniAction\('pause', plan\.miniText, null, false\)/);
  assert.match(panel, /miniAction\('confirm',/);
  assert.match(panel, /miniAction\('stopped',/);
  assert.match(panel, /if \(state\.preferredResumeTabId != null\)/);
});
