import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const content = read('src/content.js');
const panelHtml = read('src/panel.html');
const panelCss = read('src/panel.css');

/* Panel voice UI: mic button, auto-start checkbox, status span,
 * all with Bengali labels (panel.js sibling wires the behaviour). */
test('panel voice UI ids and Bengali labels', () => {
  assert.match(panelHtml, /<button id="micBtn" type="button"[^>]*>🎤 বলুন<\/button>/);
  assert.match(panelHtml, /<input id="voiceAutoStart" type="checkbox"/);
  assert.match(panelHtml, /বললেই শুরু/);
  assert.match(panelHtml, /<span id="voiceStatus" role="status" aria-live="polite">ভয়েস প্রস্তুত<\/span>/);
  assert.match(panelCss, /#micBtn/);
  assert.match(panelCss, /#voiceStatus/);
  assert.match(panelCss, /\.voice-check/);
});

/* Mini overlay structure: closed shadow root, collapsible bubble
 * bottom-right, live step text, stop/mic/expand buttons. */
test('mini overlay: shadow bubble, step text, controls', () => {
  assert.match(content, /host\.id = 'browser-agent-mini-host'/);
  /* Both cursor and mini hosts use a closed shadow root. */
  assert.equal((content.match(/attachShadow\(\{ mode: 'closed' \}\)/g) || []).length, 2);
  assert.match(content, /class="bubble"/);
  assert.match(content, /class="step" role="status" aria-live="polite"/);
  /* Hard-stop label is বন্ধ (থামুন is the pause word). */
  assert.match(content,
    /class="stop" type="button" aria-label="কাজ বন্ধ করুন">বন্ধ<\/button>/);
  assert.doesNotMatch(content, /class="stop"[^>]*>থামুন<\/button>/);
  assert.match(content, /class="mic"[^>]*>🎤 বলুন<\/button>/);
  assert.match(content, /class="expand"[^>]*>⛶ বড় করুন<\/button>/);
  assert.match(content, /class="icon collapse"/);
  assert.match(content, /class="icon hide"/);
  /* Bottom-right, collapsible, small on a 360px phone. */
  assert.match(content, /\.mini\{position:fixed;right:12px;bottom:12px/);
  assert.match(content, /\.mini\.collapsed \.panel\{display:none\}/);
  assert.match(content, /\.mini\.collapsed \.bubble\{display:block\}/);
  assert.match(content, /width:min\(260px,calc\(100vw - 24px\)\)/);
  assert.match(content, /@media \(max-width:400px\)/);
  assert.match(content, /width:min\(232px,calc\(100vw - 16px\)\)/);
});

/* Must not block page clicks: host layer and wrapper are
 * pointer-events:none, only the panel/bubble controls opt back in,
 * at max z-index. */
test('mini overlay: pointer-events none except own controls, z-index max', () => {
  assert.match(content, /'pointer-events': 'none',\s*\n\s*'z-index': '2147483647'/);
  assert.match(content, /\.mini\{position:fixed;right:12px;bottom:12px;pointer-events:none;/);
  assert.match(content, /'z-index:2147483647\}'/);
  assert.match(content, /\.panel\{pointer-events:auto;/);
  assert.match(content, /\.bubble\{display:none;pointer-events:auto;/);
  assert.match(content, /\.row button\{pointer-events:auto;/);
  /* Host gets the same asserted overlay style as the cursor host. */
  assert.match(content, /host\.dataset\.browserAgentMini = '1';\s*\n\s*assertOverlayStyle\(host\);/);
});

/* Draggable via pointer events (touch included), with click
 * suppression after a real drag. */
test('mini overlay: draggable with pointer events', () => {
  assert.match(content, /function makeMiniDraggable\(handle\)/);
  assert.match(content, /addEventListener\('pointerdown'/);
  assert.match(content, /addEventListener\('pointermove'/);
  assert.match(content, /addEventListener\('pointerup', end\)/);
  assert.match(content, /addEventListener\('pointercancel', end\)/);
  assert.match(content, /handle\.setPointerCapture\(ev\.pointerId\)/);
  assert.match(content, /touch-action:none/);
  assert.match(content, /mini\.suppressClick = mini\.drag\.moved/);
  assert.match(content, /makeMiniDraggable\(mini\.bubble\)/);
  /* Position is clamped inside the viewport. */
  assert.match(content, /function placeMini\(left, top\)/);
  assert.match(content, /window\.innerWidth - w - 4/);
});

/* Message API both ways, plus the CustomEvent fallback. */
test('mini overlay: runtime message API', () => {
  for (const type of ['mini-show', 'mini-step', 'mini-hide']) {
    assert.match(content, new RegExp(`msg\\.type === '${type}'`), type);
  }
  for (const type of ['mini-stop', 'mini-mic', 'mini-expand', 'voice-command']) {
    assert.match(content, new RegExp(`sendMini\\('${type}'`), type);
  }
  assert.match(content, /api\.runtime\.sendMessage\(msg\)/);
  assert.match(content, /new CustomEvent\('browser-agent-mini'/);
  /* A spoken transcript never rides the page-visible CustomEvent. */
  assert.match(content, /if \(type !== 'voice-command'\) \{\s*\n\s*try \{\s*\n\s*window\.dispatchEvent/);
  /* User-hidden (×) is not resurrected by live steps. */
  assert.match(content, /if \(!mini\.visible && !mini\.userHidden\) showMini/);
});

/* Voice in the overlay: bn-BD SpeechRecognition, থামো stops,
 * anything else is a voice-command; unsupported/denied page
 * mic falls back to the panel mic instead of a dead end. */
test('mini overlay: Bengali voice recognition', () => {
  assert.match(content, /window\.SpeechRecognition \|\| window\.webkitSpeechRecognition/);
  assert.match(content, /rec\.lang = 'bn-BD'/);
  assert.match(content, /\/থামো\|থামুন\/\.test\(text\)/);
  assert.match(content, /sendMini\('voice-command', text\)/);
  assert.match(content, /প্যানেলের মাইকে শুনছি… বাংলায় বলুন/);
  assert.ok((content.match(
    /sendMini\('mini-mic', null, \{ fallback: true \}\)/g) || [])
    .length >= 3,
    'panel-mic fallback on unsupported/denied/start-error');
  assert.doesNotMatch(content,
    /এই ব্রাউজারে ভয়েস সাপোর্ট নেই, প্যানেল থেকে লিখুন/);
});

/* Excluded from snapshot/cursor logic and guarded against page
 * DOM changes, exactly like the cursor host. */
test('mini overlay: snapshot exclusion and DOM guard', () => {
  assert.match(content,
    /if \(mini\.host && \(el === mini\.host \|\| mini\.host\.contains\(el\)\)\) return true;/);
  assert.match(content, /if \(isOverlayNode\(el\)\) continue;/);
  assert.match(content, /isOverlayNode\(fel\)/);
  assert.match(content, /!top \|\| isOverlayNode\(top\)/);
  assert.match(content, /if \(node === cursor\.host \|\| node === mini\.host\) continue;/);
  assert.match(content, /if \(mini\.host\) html = html\.replace\(mini\.host\.outerHTML, ''\);/);
  /* Guard re-attaches and re-asserts style if the page removes or
   * restyles the host. */
  assert.match(content, /function guardMini\(\)/);
  assert.match(content, /mini\.guard = new MutationObserver/);
  assert.match(content, /document\.documentElement\.appendChild\(mini\.host\)/);
  assert.match(content, /mini\.guard\.observe\(document\.documentElement/);
});
