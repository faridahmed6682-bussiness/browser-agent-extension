import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const Logic = require('../src/logic.js');
const contentSrc = readFileSync(new URL('../src/content.js', import.meta.url), 'utf8');
const panelSrc = readFileSync(new URL('../src/panel.js', import.meta.url), 'utf8');

test('isActionVerified accepts classifyChange outcomes changed and value_set (prevents 6-step SPA false stall)', () => {
  const domChange = Logic.classifyChange({ url: 'https://a.test', textHash: '1' }, { url: 'https://a.test', textHash: '2' });
  const typed = Logic.classifyChange({ url: 'https://a.test' }, { url: 'https://a.test', valueSet: true });
  assert.equal(domChange, 'changed');
  assert.equal(typed, 'value_set');
  assert.equal(Logic.isActionVerified({
    action: { a: 'click', ref: 1 }, change: domChange,
    beforeUrl: 'https://a.test', afterUrl: 'https://a.test'
  }).verified, true);
  assert.equal(Logic.isActionVerified({
    action: { a: 'type', ref: 2, text: 'hi' }, change: typed,
    beforeUrl: 'https://a.test', afterUrl: 'https://a.test'
  }).verified, true);
  const outcomes = Array.from({ length: 6 }, (_, i) => ({
    change: i % 2 === 0 ? 'value_set' : 'changed',
    verified: true,
    url: 'https://a.test',
    sig: 's' + i,
    actionSig: 'act|' + i
  }));
  assert.equal(Logic.isProgressStalled(outcomes, 6), false);
});

test('verifyTypedValue tolerates NBSP and CRLF normalization while preserving strict digit safety', () => {
  assert.equal(Logic.verifyTypedValue('hello world', 'hello\u00a0world'), true);
  assert.equal(Logic.verifyTypedValue('line 1\nline 2', 'line 1\r\nline 2'), true);
  assert.equal(Logic.verifyTypedValue('1234', '1234abc'), false);
  assert.equal(Logic.verifyTypedValue('hello', 'hell'), false);
});

test('parseAction strips <thought> tags as well as <think> tags', () => {
  const parsed = Logic.parseAction('<thought>checking {"a":"click","ref":9}</thought>{"a":"click","ref":2}');
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.action, { a: 'click', ref: 2 });
});

test('panel handles execute navigation message port closed safely, loading/hydrating tabs, and multipart model content', () => {
  assert.match(panelSrc, /function isMessageChannelClosedError/);
  assert.match(panelSrc, /afterTab\.url !== opts\.beforeUrl/);
  assert.match(panelSrc, /if \(tab\.status === 'loading'\)/);
  assert.match(panelSrc, /Array\.isArray\(content\)/);
  assert.match(panelSrc, /if \(staleCount >= 3\)[\s\S]*?wait-settle/);
});

test('content script uses composed:true events, contenteditable beforeinput/selection, and scrollable container fallback', async () => {
  assert.match(contentSrc, /composed:\s*(?:true|false)/);
  assert.match(contentSrc, /selectNodeContents\(el\)/);
  assert.match(contentSrc, /beforeinput/);
  assert.match(contentSrc, /function findScrollableContainer/);

  let listener = null;
  let capturedClickComposed = false;
  let capturedBeforeInput = false;
  let innerScrolledTo = 0;

  class FakeEvent {
    constructor(type, opts = {}) {
      this.type = type;
      Object.assign(this, opts);
    }
  }
  class FakeHTMLInputElement {}
  class FakeHTMLTextAreaElement {}

  const makeStyle = (extra = {}) => ({
    display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'auto',
    clipPath: 'none', clip: 'auto', transform: 'none', overflowY: 'visible',
    setProperty(k, v) { this[k] = String(v); },
    getPropertyValue(k) { return this[k] || ''; },
    getPropertyPriority() { return ''; },
    ...extra
  });

  function makeSimpleNode(tag, doc, extra = {}) {
    const children = [];
    const attrs = new Map(Object.entries(extra.attrs || {}));
    const n = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      children,
      childNodes: children,
      parentElement: null,
      parentNode: null,
      ownerDocument: doc,
      style: makeStyle(extra.style),
      dataset: {},
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      appendChild(c) {
        c.parentElement = this;
        c.parentNode = this;
        children.push(c);
        return c;
      },
      remove() {},
      contains(target) {
        let cur = target;
        while (cur) { if (cur === this) return true; cur = cur.parentElement || cur.parentNode; }
        return false;
      },
      attachShadow() {
        const srChildren = [];
        return {
          nodeType: 11, host: this, children: srChildren, childNodes: srChildren, ownerDocument: doc,
          appendChild(c) { c.parentNode = this; srChildren.push(c); return c; },
          querySelector() { return makeSimpleNode('div', doc); },
          querySelectorAll() { return []; },
          elementFromPoint() { return null; }
        };
      },
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() { return true; },
      focus() {},
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      hasAttribute(k) { return attrs.has(k); },
      getBoundingClientRect() { return extra.rect || { left: 0, top: 0, right: 400, bottom: 500, width: 400, height: 500 }; },
      scrollIntoView() {},
      matches(sel) {
        return sel.split(',').map(s => s.trim()).some(part => {
          if (!part) return false;
          if (part === '*') return true;
          if (part.toLowerCase() === this.tagName.toLowerCase()) return true;
          const tagAttrMatch = part.match(/^([a-zA-Z0-9_-]+)\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/);
          if (tagAttrMatch) {
            const [, tag, k, v] = tagAttrMatch;
            if (tag.toLowerCase() !== this.tagName.toLowerCase()) return false;
            if (v === undefined) return this.hasAttribute(k);
            return this.getAttribute(k) === v;
          }
          const attrMatch = part.match(/^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/);
          if (attrMatch) {
            const [, k, v] = attrMatch;
            if (v === undefined) return this.hasAttribute(k);
            return this.getAttribute(k) === v;
          }
          return false;
        });
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const res = [];
        const walk = (cur) => {
          for (const ch of cur.children || []) {
            if (ch.matches && ch.matches(sel)) res.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return res;
      },
      get isConnected() {
        let cur = this;
        for (let i = 0; cur && i < 20; i++) {
          if (cur === doc || cur === doc.documentElement) return true;
          cur = cur.parentElement || (cur.parentNode && cur.parentNode.host) || cur.parentNode;
        }
        return false;
      },
      get innerHTML() { return this._html || ''; },
      set innerHTML(v) { this._html = String(v); },
      ...extra.props
    };
    return n;
  }

  const win = {
    location: { href: 'https://app.test/' },
    innerWidth: 400,
    innerHeight: 800,
    scrollY: 0,
    scrollBy() {},
    matchMedia() { return { matches: true }; },
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle(n) { return (n && n.style) || makeStyle(); },
    getSelection() { return { removeAllRanges() {}, addRange() {} }; },
    PointerEvent: FakeEvent,
    MouseEvent: FakeEvent,
    InputEvent: FakeEvent,
    KeyboardEvent: FakeEvent,
    Event: FakeEvent,
    HTMLInputElement: FakeHTMLInputElement,
    HTMLTextAreaElement: FakeHTMLTextAreaElement,
    setTimeout,
    clearTimeout,
    requestAnimationFrame(cb) { return setTimeout(() => cb(Date.now()), 0); }
  };

  const doc = {
    nodeType: 9,
    title: 'SPA Test',
    defaultView: win,
    activeElement: null,
    _pointTarget: null,
    createElement(tag) { return makeSimpleNode(tag, doc); },
    addEventListener() {},
    removeEventListener() {},
    getElementById() { return null; },
    querySelector(sel) { return doc.documentElement.querySelector(sel); },
    querySelectorAll(sel) { return doc.documentElement.querySelectorAll(sel); },
    elementFromPoint() { return doc._pointTarget; },
    execCommand() { return false; },
    createRange() { return { selectNodeContents() {} }; }
  };
  win.document = doc;
  doc.documentElement = makeSimpleNode('html', doc);
  doc.body = makeSimpleNode('body', doc, { props: { innerText: 'App body' } });
  doc.documentElement.appendChild(doc.body);

  const scrollContainer = makeSimpleNode('main', doc, {
    style: { overflowY: 'auto' },
    rect: { left: 0, top: 0, right: 400, bottom: 500, width: 400, height: 500 },
    props: {
      clientHeight: 500,
      scrollHeight: 1600,
      scrollTop: 0,
      scrollBy(opts) {
        this.scrollTop += (opts && opts.top) || 0;
        innerScrolledTo = this.scrollTop;
      }
    }
  });
  doc.body.appendChild(scrollContainer);

  const richEditor = makeSimpleNode('div', doc, {
    attrs: { role: 'textbox', contenteditable: 'true', 'aria-label': 'Prompt' },
    rect: { left: 20, top: 60, right: 360, bottom: 120, width: 340, height: 60 },
    props: {
      isContentEditable: true,
      textContent: '',
      get innerText() { return this.textContent; },
      dispatchEvent(ev) {
        if (ev.type === 'beforeinput' && ev.composed) capturedBeforeInput = true;
        return true;
      }
    }
  });
  scrollContainer.appendChild(richEditor);

  const shadowHost = makeSimpleNode('div', doc, {
    rect: { left: 20, top: 140, right: 140, bottom: 180, width: 120, height: 40 }
  });
  scrollContainer.appendChild(shadowHost);
  const shadowBtn = makeSimpleNode('div', doc, {
    attrs: { role: 'button', 'aria-label': 'Submit Action' },
    rect: { left: 20, top: 140, right: 140, bottom: 180, width: 120, height: 40 },
    props: {
      dispatchEvent(ev) {
        if (ev.type === 'click' && ev.composed) capturedClickComposed = true;
        return true;
      }
    }
  });
  const shadowRoot = {
    nodeType: 11,
    host: shadowHost,
    children: [shadowBtn],
    childNodes: [shadowBtn],
    ownerDocument: doc,
    querySelectorAll(sel) { return shadowBtn.matches(sel) ? [shadowBtn] : []; },
    elementFromPoint() { return shadowBtn; }
  };
  shadowBtn.parentNode = shadowRoot;
  shadowBtn.getRootNode = () => shadowRoot;
  shadowHost.shadowRoot = shadowRoot;
  doc._pointTarget = shadowHost;

  const ctx = {
    globalThis: null,
    window: win,
    document: doc,
    location: win.location,
    chrome: {
      runtime: {
        id: 'ext-1',
        getURL: (p) => 'chrome-extension://ext-1/' + (p || ''),
        onMessage: { addListener(fn) { listener = fn; } }
      }
    },
    BrowserAgentLogic: Logic,
    PointerEvent: win.PointerEvent,
    MouseEvent: win.MouseEvent,
    InputEvent: win.InputEvent,
    KeyboardEvent: win.KeyboardEvent,
    Event: win.Event,
    HTMLInputElement: win.HTMLInputElement,
    HTMLTextAreaElement: win.HTMLTextAreaElement,
    NodeFilter: { SHOW_TEXT: 4 },
    MutationObserver: class { observe() {} disconnect() {} },
    CSS: { escape: (s) => String(s) },
    setTimeout, clearTimeout, Date, Math, Set, Map, Promise, Array, Object, String, Number, Boolean, RegExp
  };
  ctx.globalThis = ctx;

  vm.runInNewContext(contentSrc, ctx);
  assert.ok(listener);

  const sender = { id: 'ext-1', url: 'chrome-extension://ext-1/panel.html' };
  const snapRes = await new Promise((resolve) => listener({ type: 'snapshot' }, sender, resolve));
  assert.equal(snapRes.ok, true);

  // 1. Scroll falls back to scrollable container when window.scrollY stays 0
  const scrollRes = await new Promise((resolve) => listener({
    type: 'execute',
    snapshotId: snapRes.snapshot.snapshotId,
    action: { a: 'scroll', dir: 'down' }
  }, sender, resolve));
  assert.equal(scrollRes.ok, true);
  assert.ok(innerScrolledTo > 100);

  // 2. Shadow DOM role=button click dispatches composed: true
  const btnEl = snapRes.snapshot.elements.find((e) => e.label === 'Submit Action');
  assert.ok(btnEl);
  const clickRes = await new Promise((resolve) => listener({
    type: 'execute',
    snapshotId: snapRes.snapshot.snapshotId,
    action: { a: 'click', ref: btnEl.ref }
  }, sender, resolve));
  assert.equal(clickRes.ok, true);
  assert.equal(capturedClickComposed, true);

  // 3. Contenteditable typing fires composed beforeinput fallback when execCommand returns false
  const boxEl = snapRes.snapshot.elements.find((e) => e.label === 'Prompt');
  assert.ok(boxEl);
  doc._pointTarget = richEditor;
  const typeRes = await new Promise((resolve) => listener({
    type: 'execute',
    snapshotId: snapRes.snapshot.snapshotId,
    action: { a: 'type', ref: boxEl.ref, text: 'Build a clean app', submit: false }
  }, sender, resolve));
  assert.equal(typeRes.ok, true);
  assert.equal(typeRes.change, 'value_set');
  assert.equal(capturedBeforeInput, true);
  assert.equal(richEditor.textContent, 'Build a clean app');
});
