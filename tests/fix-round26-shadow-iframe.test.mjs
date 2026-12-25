import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const Logic = createRequire(import.meta.url)('../src/logic.js');
const contentSrc = fs.readFileSync(new URL('../src/content.js', import.meta.url), 'utf8');

test('content.js defines Shadow DOM + same-origin iframe traversal, occlusion, and visibility helpers', () => {
  for (const sym of [
    'function parentOrHost(node)',
    'function deepContains(ancestor, node)',
    'function findById(el, id)',
    'function findLabelFor(el)',
    'function shadowHostLabelOf(el)',
    'function deepActiveElement(doc)',
    'function viewportRect(el)',
    'function findDialogs()',
    'function collectDeepInteractive(startRoot, opts)',
    'function shadowTextSnippet(openRoots, maxLen)'
  ]) {
    assert.ok(contentSrc.includes(sym), `missing ${sym}`);
  }
  assert.match(contentSrc, /top\.shadowRoot\.elementFromPoint\(lx, ly\)/);
  assert.match(contentSrc, /fdoc\.elementFromPoint\(lx, ly\)/);
  assert.match(contentSrc, /var view = \(node\.ownerDocument && node\.ownerDocument\.defaultView\) \|\| window;/);
  assert.match(contentSrc, /execCommand\('insertText'/);
});

function createElementHarness() {
  const listeners = [];
  const docRef = { current: null };

  class FakeEvent {
    constructor(type, opts = {}) {
      this.type = type;
      this.bubbles = !!opts.bubbles;
      this.cancelable = !!opts.cancelable;
      this.data = opts.data;
      this.key = opts.key;
      this.clientX = opts.clientX;
      this.clientY = opts.clientY;
    }
  }

  class FakeHTMLInputElement {
    get value() { return this._value || ''; }
    set value(v) { this._value = String(v == null ? '' : v); }
  }
  class FakeHTMLTextAreaElement {
    get value() { return this._value || ''; }
    set value(v) { this._value = String(v == null ? '' : v); }
  }

  function matchSimple(node, sel) {
    return sel.split(',').map(s => s.trim()).some(part => {
      if (!part) return false;
      if (part === '*') return true;
      if (part === 'a[href]') return node.tagName === 'A' && node.hasAttribute('href');
      if (part === 'button') return node.tagName === 'BUTTON';
      if (part === 'input') return node.tagName === 'INPUT';
      if (part === 'textarea') return node.tagName === 'TEXTAREA';
      if (part === 'select') return node.tagName === 'SELECT';
      if (part === 'summary') return node.tagName === 'SUMMARY';
      if (part === 'iframe') return node.tagName === 'IFRAME';
      if (part === 'form') return node.tagName === 'FORM';
      if (part === 'h1' || part === 'h2' || part === 'h3' || part === 'main' || part === 'nav') {
        return node.tagName === part.toUpperCase();
      }
      const attrMatch = part.match(/^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/);
      if (attrMatch) {
        const [, k, v] = attrMatch;
        if (v === undefined) return node.hasAttribute(k);
        return node.getAttribute(k) === v;
      }
      if (part.startsWith('label[for="') && part.endsWith('"]')) {
        const idVal = part.slice(11, -2);
        return node.tagName === 'LABEL' && node.getAttribute('for') === idVal;
      }
      if (part.startsWith('#')) return node.id === part.slice(1);
      return false;
    });
  }

  function makeNode(tag, attrs = {}, doc = null, view = null) {
    const ownerDoc = doc || docRef.current;
    const baseProto = tag === 'input'
      ? FakeHTMLInputElement.prototype
      : (tag === 'textarea' ? FakeHTMLTextAreaElement.prototype : Object.prototype);
    const node = Object.create(baseProto);
    const attrMap = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
    const children = [];
    const evListeners = new Map();
    const styleObj = {
      _props: new Map(),
      _prios: new Map(),
      display: 'block',
      visibility: 'visible',
      opacity: '1',
      pointerEvents: 'auto',
      setProperty(k, v, p) {
        this._props.set(k, String(v));
        this._prios.set(k, p || '');
        this[k] = String(v);
      },
      getPropertyValue(k) { return this._props.get(k) || ''; },
      getPropertyPriority(k) { return this._prios.get(k) || ''; }
    };
    Object.assign(node, {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      children,
      childNodes: children,
      parentElement: null,
      parentNode: null,
      ownerDocument: ownerDoc,
      shadowRoot: null,
      contentDocument: null,
      dataset: {},
      style: styleObj,
      className: attrs.class || '',
      id: attrs.id || '',
      name: attrs.name || '',
      type: attrs.type || (tag === 'input' ? 'text' : ''),
      placeholder: attrs.placeholder || '',
      title: attrs.title || '',
      alt: attrs.alt || '',
      disabled: !!attrs.disabled,
      readOnly: !!attrs.readOnly,
      isContentEditable: attrs.contenteditable === 'true' || attrs.contenteditable === '',
      _value: attrs.value || '',
      innerText: '',
      textContent: '',
      innerHTML: '',
      outerHTML: `<${tag}></${tag}>`,
      options: [],
      selectedIndex: -1,
      _rect: { left: 20, top: 20, right: 180, bottom: 56, width: 160, height: 36 },
      getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
      setAttribute(k, v) { attrMap.set(k, String(v)); if (k === 'id') this.id = String(v); },
      hasAttribute(k) { return attrMap.has(k); },
      getBoundingClientRect() { return this._rect; },
      scrollIntoView() {},
      focus() { ownerDoc.activeElement = this; },
      appendChild(ch) {
        ch.parentElement = this;
        ch.parentNode = this;
        children.push(ch);
        return ch;
      },
      remove() {
        if (this.parentElement) {
          const idx = this.parentElement.children.indexOf(this);
          if (idx !== -1) this.parentElement.children.splice(idx, 1);
        }
        this.parentElement = null;
        this.parentNode = null;
      },
      contains(other) {
        let cur = other;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      matches(sel) { return matchSimple(this, sel); },
      closest(sel) {
        let cur = this;
        while (cur && cur.nodeType === 1) {
          if (cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const res = [];
        const walk = (cur) => {
          for (const ch of cur.children) {
            if (matchSimple(ch, sel)) res.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return res;
      },
      getRootNode() {
        let cur = this;
        while (cur && cur.parentNode) {
          if (cur.parentNode.nodeType === 11) return cur.parentNode;
          cur = cur.parentNode;
        }
        return ownerDoc;
      },
      addEventListener(type, fn) {
        if (!evListeners.has(type)) evListeners.set(type, []);
        evListeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const arr = evListeners.get(type) || [];
        const i = arr.indexOf(fn);
        if (i !== -1) arr.splice(i, 1);
      },
      dispatchEvent(ev) {
        const arr = evListeners.get(ev.type) || [];
        for (const fn of arr) fn.call(this, ev);
        return true;
      },
      click() {
        this._clicked = (this._clicked || 0) + 1;
        this.dispatchEvent(new FakeEvent('click', { bubbles: true }));
      },
      attachShadow({ mode }) {
        if (mode === 'closed') {
          return makeRoot(ownerDoc, null);
        }
        const sr = makeRoot(ownerDoc, this);
        this.shadowRoot = sr;
        return sr;
      },
      classList: {
        _set: new Set(),
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        toggle(c, f) { if (f) this._set.add(c); else this._set.delete(c); },
        contains(c) { return this._set.has(c); }
      }
    });
    Object.defineProperty(node, 'selectedOptions', {
      get() {
        return this.selectedIndex >= 0 && this.options[this.selectedIndex]
          ? [this.options[this.selectedIndex]] : [];
      }
    });
    Object.defineProperty(node, 'isConnected', {
      get() {
        let cur = this;
        for (let i = 0; cur && i < 32; i++) {
          if (cur === ownerDoc || cur === ownerDoc.documentElement) return true;
          cur = cur.parentElement || (cur.parentNode && cur.parentNode.host) || cur.parentNode;
        }
        return false;
      }
    });
    if (view && tag === 'input') {
      Object.defineProperty(node, 'value', {
        get() { return this._value || ''; },
        set(v) { this._value = String(v == null ? '' : v); }
      });
    }
    return node;
  }

  function makeRoot(ownerDoc, host) {
    const children = [];
    const sr = {
      nodeType: 11,
      host,
      children,
      childNodes: children,
      ownerDocument: ownerDoc,
      activeElement: null,
      _pointTarget: null,
      get innerHTML() {
        return children.map(c => c.innerHTML || c.textContent || c.tagName).join('');
      },
      set innerHTML(v) { /* noop for overlays */ },
      appendChild(ch) {
        ch.parentElement = null;
        ch.parentNode = this;
        children.push(ch);
        return ch;
      },
      querySelector(sel) {
        const hit = this.querySelectorAll(sel)[0] || null;
        if (hit) return hit;
        if (!host) return makeNode('div', {}, ownerDoc);
        return null;
      },
      querySelectorAll(sel) {
        const res = [];
        const walk = (cur) => {
          for (const ch of (cur.children || [])) {
            if (matchSimple(ch, sel)) res.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return res;
      },
      getElementById(id) { return this.querySelector('#' + id); },
      elementFromPoint() { return this._pointTarget; }
    };
    return sr;
  }

  function makeDoc(win) {
    const d = {
      nodeType: 9,
      title: 'Web Component Test',
      defaultView: win,
      activeElement: null,
      _pointTarget: null,
      createElement(tag) { return makeNode(tag, {}, d, win); },
      getElementById(id) { return d.documentElement.querySelector('#' + id); },
      querySelector(sel) { return d.documentElement.querySelector(sel); },
      querySelectorAll(sel) { return d.documentElement.querySelectorAll(sel); },
      elementFromPoint() { return d._pointTarget; },
      addEventListener() {},
      removeEventListener() {},
      createTreeWalker(rootEl) {
        const texts = [];
        const walk = (cur) => {
          for (const ch of (cur.children || [])) {
            if (ch.tagName !== 'STYLE' && ch.tagName !== 'SCRIPT') {
              const t = ch.innerText || ch.textContent;
              if (t) texts.push({ nodeValue: t, parentElement: ch });
              walk(ch);
            }
          }
        };
        walk(rootEl);
        let idx = 0;
        return { nextNode() { return idx < texts.length ? texts[idx++] : null; } };
      },
      execCommand() { return false; }
    };
    d.documentElement = makeNode('html', {}, d, win);
    d.body = makeNode('body', {}, d, win);
    d.documentElement.appendChild(d.body);
    return d;
  }

  const topWin = {
    innerWidth: 1080,
    innerHeight: 1920,
    scrollY: 0,
    HTMLInputElement: FakeHTMLInputElement,
    HTMLTextAreaElement: FakeHTMLTextAreaElement,
    InputEvent: FakeEvent,
    Event: FakeEvent,
    KeyboardEvent: FakeEvent,
    MouseEvent: FakeEvent,
    PointerEvent: FakeEvent,
    getComputedStyle(node) {
      return {
        display: node.style.display || 'block',
        visibility: node.style.visibility || 'visible',
        opacity: node.style.opacity != null ? String(node.style.opacity) : '1',
        pointerEvents: node.style.pointerEvents || 'auto',
        contentVisibility: 'visible',
        clipPath: '',
        clip: '',
        transform: ''
      };
    },
    matchMedia() { return { matches: true }; },
    addEventListener() {},
    removeEventListener() {}
  };
  const topDoc = makeDoc(topWin);
  topWin.document = topDoc;
  docRef.current = topDoc;

  const chrome = {
    runtime: {
      id: 'ext-id',
      getURL(p) { return 'chrome-extension://ext-id/' + (p || ''); },
      onMessage: { addListener(fn) { listeners.push(fn); } },
      sendMessage() { return Promise.resolve(); }
    }
  };

  const sandbox = {
    ...topWin,
    chrome,
    browser: chrome,
    BrowserAgentLogic: Logic,
    location: { href: 'https://app.example.com/builder' },
    CSS: { escape: (s) => String(s) },
    MutationObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame(fn) { return setTimeout(() => fn(Date.now()), 5); },
    setTimeout,
    clearTimeout,
    NodeFilter: { SHOW_TEXT: 4 },
    Date,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Math,
    Promise,
    Error,
    isFinite,
    parseInt,
    parseFloat
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(contentSrc, sandbox);

  const dispatch = (msg) => new Promise((resolve) => {
    const sender = { id: 'ext-id', url: 'chrome-extension://ext-id/panel.html' };
    let responded = false;
    const ret = listeners[0](msg, sender, (resp) => {
      responded = true;
      resolve(resp);
    });
    if (!ret && !responded) resolve(undefined);
  });

  return { topWin, topDoc, makeNode, makeDoc, dispatch, FakeEvent };
}

test('open Shadow DOM elements are discovered, labelled via host, click/type verified across occlusion', async () => {
  const { topDoc, makeNode, dispatch } = createElementHarness();

  // Host custom element with host-level label attribute (Shoelace/Material Web style)
  const inputHost = makeNode('sl-input', { label: 'Project Prompt' });
  const sr = inputHost.attachShadow({ mode: 'open' });
  const innerInput = makeNode('input', { type: 'text' });
  innerInput._rect = { left: 40, top: 80, right: 340, bottom: 120, width: 300, height: 40 };
  let inputEvents = 0;
  innerInput.addEventListener('input', () => { inputEvents++; });
  sr.appendChild(innerInput);
  topDoc.body.appendChild(inputHost);

  // Nested Shadow DOM button inside an outer shadow component + wrapped in <a href="/delete">
  const dangerLink = makeNode('a', { href: '/delete' });
  const cardHost = makeNode('my-card');
  const cardSr = cardHost.attachShadow({ mode: 'open' });
  const heading = makeNode('h1');
  heading.innerText = 'Workspace Builder';
  const innerBtn = makeNode('button');
  innerBtn.innerText = 'Generate App';
  innerBtn._rect = { left: 40, top: 160, right: 200, bottom: 200, width: 160, height: 40 };
  cardSr.appendChild(heading);
  cardSr.appendChild(innerBtn);
  dangerLink.appendChild(cardHost);
  topDoc.body.appendChild(dangerLink);

  // Simulate browser elementFromPoint stopping at shadow host, then drilling into shadowRoot.elementFromPoint
  topDoc._pointTarget = inputHost;
  sr._pointTarget = innerInput;

  const snapResp = await dispatch({ type: 'snapshot' });
  assert.equal(snapResp.ok, true, snapResp.error);
  const snap = snapResp.snapshot;

  const inputEl = snap.elements.find(e => e.tag === 'input');
  const btnEl = snap.elements.find(e => e.tag === 'button');
  assert.ok(inputEl, 'inner shadow input discovered: ' + JSON.stringify(snap));
  assert.equal(inputEl.label, 'Project Prompt', 'inherits host label attribute');
  assert.ok(btnEl, 'inner shadow button discovered');
  assert.equal(btnEl.ancestorHref, '/delete', 'captures ancestor <a href> across Shadow DOM boundary');
  assert.ok(snap.outline.some(o => o.text === 'Workspace Builder'), 'A11y outline picks up Shadow DOM heading');
  assert.ok(snap.excerpt.includes('Workspace Builder'), 'excerpt includes Shadow DOM text fallback');

  // Execute type on shadow input (not falsely flagged occluded)
  const typeResp = await dispatch({
    type: 'execute',
    snapshotId: snap.snapshotId,
    action: { a: 'type', ref: inputEl.ref, text: 'Build a clean portfolio', submit: false }
  });
  assert.equal(typeResp.ok, true, JSON.stringify(typeResp));
  assert.equal(typeResp.change, 'value_set');
  assert.equal(innerInput.value, 'Build a clean portfolio');
  assert.ok(inputEvents >= 1);

  // Real covering modal blocks click inside Shadow DOM via occlusion check
  const blocker = makeNode('div', { id: 'real-modal-backdrop' });
  topDoc.body.appendChild(blocker);
  topDoc._pointTarget = blocker;
  const occludedClick = await dispatch({
    type: 'execute',
    snapshotId: snap.snapshotId,
    action: { a: 'click', ref: btnEl.ref }
  });
  assert.equal(occludedClick.ok, false);
  assert.equal(occludedClick.stale, true);
  assert.equal(occludedClick.reason, 'occluded');

  // When unoccluded through cardSr.elementFromPoint, click succeeds and detects DOM change inside shadowRoot
  blocker.remove();
  topDoc._pointTarget = cardHost;
  cardSr._pointTarget = innerBtn;
  innerBtn.addEventListener('click', () => {
    const status = makeNode('div');
    status.innerText = 'App Generated';
    cardSr.appendChild(status);
  });
  const clickResp = await dispatch({
    type: 'execute',
    snapshotId: snap.snapshotId,
    action: { a: 'click', ref: btnEl.ref }
  });
  assert.equal(clickResp.ok, true, JSON.stringify(clickResp));
  assert.equal(innerBtn._clicked, 1);
  assert.equal(clickResp.change, 'changed');

  // Hidden shadow host hides inner controls completely
  inputHost.style.display = 'none';
  const snapHidden = await dispatch({ type: 'snapshot' });
  assert.equal(snapHidden.snapshot.elements.some(e => e.tag === 'input'), false);
});

test('accessible same-origin iframe controls are snapshotted with offset rects and typed via iframe view', async () => {
  const { topWin, topDoc, makeNode, makeDoc, dispatch } = createElementHarness();

  class FrameHTMLInputElement {
    get value() { return this._value || ''; }
    set value(v) { this._value = String(v == null ? '' : v); }
  }
  const frameWin = {
    ...topWin,
    HTMLInputElement: FrameHTMLInputElement,
    frameElement: null
  };
  const frameDoc = makeDoc(frameWin);
  frameWin.document = frameDoc;

  const iframe = makeNode('iframe', { src: 'https://app.example.com/embed' }, topDoc, topWin);
  iframe._rect = { left: 100, top: 200, right: 600, bottom: 500, width: 500, height: 300 };
  iframe.contentDocument = frameDoc;
  frameWin.frameElement = iframe;

  const frameInput = makeNode('input', { type: 'text', placeholder: 'Embedded Query' }, frameDoc, frameWin);
  Object.setPrototypeOf(frameInput, FrameHTMLInputElement.prototype);
  frameInput._rect = { left: 20, top: 30, right: 220, bottom: 70, width: 200, height: 40 };
  frameDoc.body.appendChild(frameInput);
  topDoc.body.appendChild(iframe);

  topDoc._pointTarget = iframe;
  frameDoc._pointTarget = frameInput;

  const snapResp = await dispatch({ type: 'snapshot' });
  assert.equal(snapResp.ok, true, snapResp.error);
  const fInputInfo = snapResp.snapshot.elements.find(e => e.placeholder === 'Embedded Query');
  assert.ok(fInputInfo, 'same-origin iframe input discovered: ' + JSON.stringify(snapResp.snapshot));
  assert.equal(fInputInfo.rect.left, 120, 'viewportRect offsets left by iframe position');
  assert.equal(fInputInfo.rect.top, 230, 'viewportRect offsets top by iframe position');

  const typeResp = await dispatch({
    type: 'execute',
    snapshotId: snapResp.snapshot.snapshotId,
    action: { a: 'type', ref: fInputInfo.ref, text: 'hello frame' }
  });
  assert.equal(typeResp.ok, true, JSON.stringify(typeResp));
  assert.equal(frameInput.value, 'hello frame');
});
