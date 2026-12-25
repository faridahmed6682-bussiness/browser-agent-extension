import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const panelHtml = fs.readFileSync(new URL('../src/panel.html', import.meta.url), 'utf8');
const panelCss = fs.readFileSync(new URL('../src/panel.css', import.meta.url), 'utf8');
const panelJs = fs.readFileSync(new URL('../src/panel.js', import.meta.url), 'utf8');

test('ChatGPT / AI Studio workspace structure: welcome state, quick prompts, unified composer, settings jump', () => {
  assert.match(panelHtml, /id="settings-jump"/);
  assert.match(panelHtml, /class="welcome-state"/);
  assert.ok((panelHtml.match(/class="quick-prompt"/g) || []).length === 4);
  assert.match(panelHtml, /class="composer-toolbar"/);
  assert.match(panelCss, /#log:not\(:empty\) ~ \.welcome-state \{\s*display: none;\s*\}/);
  assert.match(panelCss, /grid-template-columns: minmax\(0, 1fr\) 370px/);
  assert.match(panelJs, /function autoResizeGoal\(\)/);
  assert.match(panelJs, /document\.querySelectorAll\('\.quick-prompt'\)/);
  assert.match(panelJs, /settingsJumpBtn/);
});
