import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const Logic = createRequire(import.meta.url)('../src/logic.js');
const content = readFileSync(new URL('../src/content.js', import.meta.url), 'utf8');
const panel = readFileSync(new URL('../src/panel.js', import.meta.url), 'utf8');

test('cursorDuration clamps glide to 300-500ms by distance', () => {
  assert.equal(Logic.cursorDuration(0, false), 300);
  assert.equal(Logic.cursorDuration(10, false), 304);
  assert.equal(Logic.cursorDuration(300, false), 405);
  assert.equal(Logic.cursorDuration(100000, false), 500);
  assert.ok(Logic.cursorDuration(100, false) < Logic.cursorDuration(400, false));
  for (const d of [1, 50, 200, 571, 2000]) {
    const ms = Logic.cursorDuration(d, false);
    assert.ok(ms >= Logic.CURSOR_MIN_MS && ms <= Logic.CURSOR_MAX_MS, String(d));
  }
});

test('cursorDuration: reduced motion and bad input never glide long', () => {
  assert.equal(Logic.cursorDuration(800, true), 0);
  assert.equal(Logic.cursorDuration(NaN, false), 300);
  assert.equal(Logic.cursorDuration(undefined, false), 300);
  assert.equal(Logic.cursorDuration(-5, false), 300);
});

test('easeInOutCubic endpoints, midpoint, clamping, monotonic', () => {
  assert.equal(Logic.easeInOutCubic(0), 0);
  assert.equal(Logic.easeInOutCubic(1), 1);
  assert.equal(Logic.easeInOutCubic(0.5), 0.5);
  assert.equal(Logic.easeInOutCubic(-1), 0);
  assert.equal(Logic.easeInOutCubic(2), 1);
  assert.equal(Logic.easeInOutCubic(NaN), 0);
  let prev = -1;
  for (let t = 0; t <= 1.0001; t += 0.05) {
    const e = Logic.easeInOutCubic(t);
    assert.ok(e >= prev && e >= 0 && e <= 1);
    prev = e;
  }
  /* eased: slower than linear at the start, faster in the middle */
  assert.ok(Logic.easeInOutCubic(0.25) < 0.25);
});

test('interpolatePoint follows the easing, lands exactly on target', () => {
  const from = { x: 0, y: 100 };
  const to = { x: 200, y: 300 };
  assert.deepEqual(Logic.interpolatePoint(from, to, 0), from);
  assert.deepEqual(Logic.interpolatePoint(from, to, 1), to);
  assert.deepEqual(Logic.interpolatePoint(from, to, 0.5), { x: 100, y: 200 });
  assert.ok(Logic.interpolatePoint(from, to, 0.25).x < 50);
  assert.equal(Logic.pointDistance({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
});

test('cursor state transitions: moving/clicking/typing/waiting/hidden', () => {
  assert.equal(Logic.nextCursorState('hidden', 'move'), 'moving');
  assert.equal(Logic.nextCursorState('moving', 'arrive-click'), 'clicking');
  assert.equal(Logic.nextCursorState('moving', 'arrive-type'), 'typing');
  assert.equal(Logic.nextCursorState('clicking', 'wait'), 'waiting');
  assert.equal(Logic.nextCursorState('typing', 'idle'), 'hidden');
  assert.equal(Logic.nextCursorState('moving', 'done'), 'hidden');
  assert.equal(Logic.nextCursorState('waiting', 'stop'), 'hidden');
  assert.equal(Logic.nextCursorState('moving', 'bogus'), 'moving');
  assert.equal(Logic.nextCursorState('bogus', 'bogus'), 'hidden');
});

test('cursor labels are Bengali per state, empty when hidden', () => {
  assert.equal(Logic.cursorLabel('hidden'), '');
  for (const s of ['moving', 'clicking', 'typing', 'waiting']) {
    assert.match(Logic.cursorLabel(s), /[\u0980-\u09FF]/, s);
  }
  assert.notEqual(Logic.cursorLabel('clicking'), Logic.cursorLabel('typing'));
});

test('scrollBehavior respects prefers-reduced-motion', () => {
  assert.equal(Logic.scrollBehavior(false), 'smooth');
  assert.equal(Logic.scrollBehavior(true), 'auto');
});

test('isCursorOverlayNode trusts no page-settable attribute (spoofing)', () => {
  assert.equal(Logic.isCursorOverlayNode({ id: 'browser-agent-cursor-host' }), false);
  assert.equal(Logic.isCursorOverlayNode({ dataset: { browserAgentCursor: '1' } }), false);
  assert.equal(Logic.isCursorOverlayNode(null), false);
  assert.match(content, /el === cursor\.host \|\| cursor\.host\.contains\(el\)/,
    'content compares node identity only');
});

test('content overlay: closed shadow root, pointer-events none, outside body', () => {
  assert.match(content, /attachShadow\(\{ mode: 'closed' \}\)/);
  assert.match(content, /pointer-events:none/);
  assert.match(content, /\*\{pointer-events:none/);
  assert.match(content, /document\.documentElement\.appendChild\(host\)/);
  assert.match(content, /aria-hidden/);
});

test('snapshot and occlusion exclude the overlay', () => {
  assert.match(content, /if \(isOverlayNode\(el\)\) continue;/);
  assert.match(content, /isOverlayNode\(fel\)/); /* safety scan also excludes overlay */
  assert.match(content, /!top \|\| isOverlayNode\(top\)/);
});

test('click/type glide to centre, ring, press, then re-validate', () => {
  assert.match(content, /await glideTo\(center\.x, center\.y\)/);
  assert.match(content, /showRing\(el\)/);
  assert.match(content, /pressEffect\(point\.x, point\.y\)/);
  assert.match(content, /arrive-click/);
  assert.match(content, /arrive-type/);
  /* glide happens before the actual click dispatch */
  assert.ok(content.indexOf('await glideTo(center.x') < content.indexOf('nativeClick(el);'));
  assert.ok(content.indexOf('await glideTo(center.x') < content.indexOf('var typed = typeInto(el,'));
});

test('cursor hides on idle timer, stop message, and panel run end', () => {
  assert.match(content, /CURSOR_IDLE_HIDE_MS/);
  assert.match(content, /msg\.type === 'cursor-hide' \|\| msg\.type === 'stop'/);
  assert.match(panel, /type: 'cursor-hide'/);
  assert.match(panel, /hideCursor\(\);\n      state\.runActive = false;/);
});
