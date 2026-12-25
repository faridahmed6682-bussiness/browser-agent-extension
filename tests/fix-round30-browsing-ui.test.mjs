import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const Logic = require('../src/logic.js');
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const panel = read('src/panel.js');
const html = read('src/panel.html');
const css = read('src/panel.css');
const content = read('src/content.js');

test('live preview card: capture img + URL/title/favicon, sanitised', () => {
  for (const id of ['browser-live', 'preview-img', 'preview-favicon',
    'preview-title', 'preview-url']) {
    assert.ok(html.includes('id="' + id + '"'), id);
  }
  // Capture only of the active work tab, never during secret pause,
  // image validated before it is shown, shown locally only.
  const fn = panel.slice(panel.indexOf('async function refreshPreview'),
    panel.indexOf('function timelineTick'));
  assert.match(fn, /t\.active !== true \|\| state\.pauseCardOpen/);
  assert.match(fn, /capture-visible-tab/);
  assert.match(panel, /Logic\.sanitizeCaptureDataUrl\(imgUrl\)/);
  assert.match(panel, /refreshPreview\(tab\)/); // per-step refresh
  // previewInfo redacts URL and rejects unsafe favicons.
  assert.deepEqual(
    Logic.previewInfo({ url: 'https://x.com/a?token=1#f', title: ' T ',
      favIconUrl: 'https://x.com/f.ico' }),
    { url: 'https://x.com/a', title: 'T', favicon: 'https://x.com/f.ico' });
  for (const fav of ['javascript:alert(1)', 'data:image/png;base64,AA',
    'https://user:pass@x.com/f.ico', 'not a url']) {
    assert.equal(Logic.previewInfo({ favIconUrl: fav }).favicon, '', fav);
  }
});

test('Working pulse + step timeline ticks in browser mode', () => {
  assert.ok(html.includes('id="working-pulse"'));
  assert.ok(html.includes('id="working-text"'));
  assert.ok(html.includes('id="step-timeline"'));
  assert.match(css, /@keyframes working-pulse/);
  assert.match(css, /\.working-pulse\.on\{[^}]*animation:working-pulse/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(panel, /function setWorking\(mode, text\)/);
  assert.match(panel, /setWorking\('working'\)/);
  assert.match(panel, /setWorking\('paused'\)/);
  assert.match(panel, /setWorking\('idle'\)/);
  assert.match(panel, /function timelineTick\(text\)/);
  assert.match(panel, /timelineTick\('ধাপ ' \+ step/);
  assert.match(panel, /finishTimeline\(\)/);
  // Live card is browser-mode only.
  assert.match(panel, /live\.hidden = state\.modeTab !== 'browser'/);
});

test('Open browser / takeover button activates the work tab', () => {
  assert.ok(html.includes('id="open-browser"'));
  assert.match(html, /ব্রাউজার খুলুন/);
  const fn = panel.slice(panel.indexOf("var openBtn = $('open-browser')"),
    panel.indexOf("var clearBtn = $('history-clear')"));
  assert.match(fn, /activateWorkTab\(tabId\)/);
  // Takeover pauses the agent first, at a step boundary.
  assert.match(fn, /handleInterrupt\('থামুন', 'panel'\)/);
  assert.match(fn, /pinnedTabCandidate\(\)/);
});

test('pause button in panel and mini overlay', () => {
  assert.ok(html.includes('id="pause-btn"'));
  assert.match(html, /⏸ বিরতি/);
  assert.match(panel, /function togglePause\(source\)/);
  assert.match(panel, /togglePause\('panel'\)/);
  assert.match(panel, /msg\.type === 'mini-pause'/);
  assert.match(panel, /togglePause\('mini'\)/);
  // Mini overlay carries its own pause button.
  assert.match(content, /class="pause"/);
  assert.match(content, /sendMini\('mini-pause'\)/);
  // Toggle routes through the interrupt machine both ways.
  const fn = panel.slice(panel.indexOf('function togglePause'),
    panel.indexOf('function initBrowserLiveUi'));
  assert.match(fn, /handleInterrupt\('আবার শুরু'/);
  assert.match(fn, /handleInterrupt\('থামুন'/);
});

test('task history list: Bengali, persisted, capped, redacted', () => {
  assert.ok(html.includes('id="task-history"'));
  assert.match(html, /আগের কাজ/);
  assert.match(panel, /baTaskHistory/);
  assert.match(panel, /recordTaskHistory\(originalGoal,/);
  assert.match(panel, /function renderTaskHistory\(\)/);
  assert.equal(Logic.taskStatusBn('done'), 'সম্পন্ন');
  assert.equal(Logic.taskStatusBn('stopped'), 'থামানো হয়েছে');
  assert.equal(Logic.taskStatusBn('bogus'), 'শেষ');
  let list = [];
  for (let i = 0; i < 25; i++) {
    list = Logic.addTaskHistory(list,
      { goal: 'কাজ ' + i, status: 'done', at: i + 1 });
  }
  assert.equal(list.length, Logic.TASK_HISTORY_MAX);
  assert.equal(list[0].goal, 'কাজ 24'); // newest first
  // Sensitive goals are never stored; junk entries are stripped.
  assert.deepEqual(Logic.sanitizeTaskHistory([
    { goal: 'password: hunter2secret', status: 'done', at: 1 },
    { goal: '', status: 'done' }, null, { nope: 1 },
    { goal: 'ঠিক কাজ', status: 'weird', mode: 'weird', at: 'x', extra: 1 }
  ]), [{ goal: 'ঠিক কাজ', status: 'finished', mode: 'browser', at: 0 }]);
});
