import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Logic = require('../src/logic.js');
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('unified #6847e8 pill button system & dark/light contrast', () => {
  const css = read('src/panel.css');
  const html = read('src/panel.html');
  assert.match(css, /--accent:\s*#6847e8/);
  assert.match(css, /--accent:\s*#7c5cf6/);
  assert.match(css, /--accent-fg:\s*#ffffff/);
  assert.match(css, /--radius-pill:\s*999px/);
  assert.ok(!/color:\s*#0b1220/.test(css), 'no dark-mode #0b1220 text on violet buttons');
  assert.match(css, /min-height:\s*44px/);
  assert.match(css, /min-height:\s*48px/);
  assert.match(css, /transform:\s*scale\(0\.97\)/);
  assert.match(css, /focus-visible/);
  assert.match(css, /#start\.running::after/);
  assert.match(css, /#micBtn\.listening::after/);
  assert.match(css, /#liveBtn\.listening::after/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.ok(!/Muse/.test(css + html), 'no external Muse branding');
});

test('mini overlay: #6847e8, 44px controls, running glow, reduced motion', () => {
  const c = read('src/content.js');
  assert.match(c, /#6847e8/);
  assert.match(c, /border-radius:24px/);
  assert.match(c, /\.bubble\.running::after/);
  assert.match(c, /width:44px;height:44px;min-width:44px;min-height:44px/);
  assert.match(c, /\.action-row button\{[\s\S]{0,120}min-height:44px;[\s\S]{0,40}border-radius:999px/);
  assert.match(c, /ba-mini-glow/);
  assert.match(c, /prefers-reduced-motion:reduce/);
  assert.equal((c.match(/attachShadow\(\{\s*mode:\s*'closed'\s*\}\)/g) || []).length, 2);
});

test('chat memory UI elements and panel wiring exist', () => {
  const html = read('src/panel.html');
  const js = read('src/panel.js');
  assert.match(html, /id="chat-bar"/);
  assert.match(html, /id="chat-drawer-toggle"/);
  assert.match(html, /id="chat-drawer"/);
  assert.match(html, /id="new-chat-btn"/);
  assert.match(html, /id="chat-list"/);
  assert.match(html, /id="task-history-title"[^>]*>এই চ্যাটের কাজ</);
  assert.match(js, /baChatThreads/);
  assert.match(js, /baActiveChatId/);
  assert.match(js, /initChatMemoryUi/);
  assert.match(js, /switchChat/);
  assert.match(js, /classList\.toggle\('running'/);
});

test('Logic per-chat conversation & task memory isolates chats and drops secrets', () => {
  let list = [];
  const c1 = Logic.createChatThread({ id: 'chat_one', mode: 'browser', now: 1000 });
  const c2 = Logic.createChatThread({ id: 'chat_two', mode: 'coding', now: 2000 });
  list = Logic.upsertChatThread(list, c1);
  list = Logic.upsertChatThread(list, c2);
  assert.equal(list.length, 2);
  assert.equal(list[0].id, 'chat_two', 'newest updated thread sits first');

  // Auto-title from first user message & isolate messages per chat
  list = Logic.appendChatMessage(list, 'chat_one', { role: 'me', text: 'এই পেজের দাম বলো', at: 3000 });
  list = Logic.appendChatMessage(list, 'chat_one', { role: 'done', text: 'দাম ১২০০ টাকা', at: 3100 });
  list = Logic.appendChatTask(list, 'chat_one', { goal: 'দাম খোঁজো', status: 'done', mode: 'browser', at: 3200 });

  // Secret messages and tasks must NEVER persist
  list = Logic.appendChatMessage(list, 'chat_one', { role: 'me', text: 'my api_key=fake_test_value_1234567890', at: 3300 });
  list = Logic.appendChatTask(list, 'chat_two', { goal: 'login with password=supersecretvalue', status: 'done', mode: 'coding', at: 3400 });

  const one = list.find((t) => t.id === 'chat_one');
  const two = list.find((t) => t.id === 'chat_two');
  assert.equal(one.title, 'এই পেজের দাম বলো');
  assert.equal(one.messages.length, 2);
  assert.equal(one.tasks.length, 1);
  assert.equal(two.messages.length, 0);
  assert.equal(two.tasks.length, 0);
  assert.equal(Logic.formatChatSummaryBn(one), 'ব্রাউজার · 2টি কথা · 1টি কাজ');

  // Deleting one thread keeps the other intact
  const afterDel = Logic.deleteChatThread(list, 'chat_one');
  assert.equal(afterDel.length, 1);
  assert.equal(afterDel[0].id, 'chat_two');
});

test('Logic chat thread caps keep storage bounded', () => {
  let list = [];
  for (let i = 0; i < Logic.CHATS_MAX + 5; i++) {
    list = Logic.upsertChatThread(list, Logic.createChatThread({ id: 'c_' + i, now: 1000 + i }));
  }
  assert.equal(list.length, Logic.CHATS_MAX);
  for (let j = 0; j < Logic.CHAT_MESSAGES_MAX + 10; j++) {
    list = Logic.appendChatMessage(list, 'c_24', { role: 'step', text: 'ধাপ ' + j, at: 5000 + j });
  }
  const latest = list.find((t) => t.id === 'c_24');
  assert.equal(latest.messages.length, Logic.CHAT_MESSAGES_MAX);
});
