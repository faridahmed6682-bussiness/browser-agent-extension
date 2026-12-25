'use strict';
/* Browser Agent content script: DOM snapshot + action execution.
 * No model calls and no keys ever reach this script. */
(function () {
  var api = globalThis.browser ?? globalThis.chrome;
  var Logic = globalThis.BrowserAgentLogic;
  if (!api || !Logic || globalThis.__browserAgentContent) return;
  globalThis.__browserAgentContent = true;

  var SELECTOR = [
    'a[href]', 'button', 'input', 'select', 'textarea', 'summary', 'label[for]',
    '[role="button"]', '[role="link"]', '[role="textbox"]', '[role="searchbox"]',
    '[role="checkbox"]', '[role="radio"]', '[role="switch"]', '[role="tab"]',
    '[role="menuitem"]', '[role="option"]', '[role="combobox"]',
    '[contenteditable="true"]', '[contenteditable=""]', '[tabindex]'
  ].join(',');

  var state = { snapshotId: 0, refs: new Map() };

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    var style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    var r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    if (el.type === 'hidden') return false;
    return true;
  }

  function labelOf(el) {
    var aria = el.getAttribute && el.getAttribute('aria-label');
    if (aria) return aria;
    var labelledby = el.getAttribute && el.getAttribute('aria-labelledby');
    if (labelledby) {
      var parts = labelledby.split(/\s+/).map(function (id) {
        var n = document.getElementById(id);
        return n ? n.innerText : '';
      }).filter(Boolean);
      if (parts.length) return parts.join(' ');
    }
    if (el.labels && el.labels.length) return el.labels[0].innerText;
    if (el.id) {
      var lab = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (lab) return lab.innerText;
    }
    if (el.placeholder) return el.placeholder;
    if (el.title) return el.title;
    if (el.alt) return el.alt;
    var tag = el.tagName.toLowerCase();
    if (tag === 'input' && /^(button|submit|reset)$/i.test(el.type || '') && el.value) return el.value;
    var text = (el.innerText || el.textContent || '').trim();
    if (text) return text;
    return el.name || el.id || '';
  }

  function roleOf(el) {
    var explicit = el.getAttribute && el.getAttribute('role');
    if (explicit) return explicit;
    var tag = el.tagName.toLowerCase();
    if (tag === 'a') return 'link';
    if (tag === 'button' || tag === 'summary') return 'button';
    if (tag === 'select') return 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'label') return 'label';
    if (tag === 'input') {
      var t = (el.type || 'text').toLowerCase();
      if (t === 'checkbox') return 'checkbox';
      if (t === 'radio') return 'radio';
      if (t === 'search') return 'searchbox';
      if (/^(button|submit|reset|image)$/.test(t)) return 'button';
      return 'textbox';
    }
    if (el.isContentEditable) return 'textbox';
    return tag;
  }

  function describe(el, ref) {
    var tag = el.tagName.toLowerCase();
    var rect = el.getBoundingClientRect();
    var fold = rect.bottom < 0 ? 'above' : (rect.top > window.innerHeight ? 'below' : 'in');
    var label = Logic.cleanText(labelOf(el), Logic.MAX_LABEL);
    var info = {
      ref: ref,
      tag: tag,
      type: (el.type || '').toLowerCase(),
      role: roleOf(el),
      label: label,
      name: el.name || '',
      autocomplete: el.getAttribute ? (el.getAttribute('autocomplete') || '') : '',
      inputMode: el.getAttribute ? (el.getAttribute('inputmode') || '') : '',
      href: tag === 'a' ? (el.getAttribute('href') || '') : '',
      disabled: !!(el.disabled || el.getAttribute && el.getAttribute('aria-disabled') === 'true'),
      checked: !!(el.checked || (el.getAttribute && el.getAttribute('aria-checked') === 'true')),
      selected: !!(el.selected || (el.getAttribute && el.getAttribute('aria-selected') === 'true')),
      expanded: el.getAttribute && el.hasAttribute('aria-expanded')
        ? el.getAttribute('aria-expanded') === 'true' : undefined,
      focused: document.activeElement === el,
      fold: fold
    };
    info.secret = Logic.isSecretElement(info);
    if (info.secret) info.value = null;
    else if (tag === 'input' || tag === 'textarea' || tag === 'select') info.value = el.value || '';
    else if (el.isContentEditable) info.value = Logic.cleanText(el.innerText || '', 40);
    info.fingerprint = Logic.fingerprint(info);
    return info;
  }

  function takeSnapshot() {
    state.snapshotId += 1;
    var snapshotId = state.snapshotId;
    state.refs = new Map();

    var dialog = null;
    var dialogs = document.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"]');
    for (var d = 0; d < dialogs.length; d++) {
      if (isVisible(dialogs[d])) { dialog = dialogs[d]; break; }
    }
    var root = dialog || document.body;
    var nodes = root ? Array.prototype.slice.call(root.querySelectorAll(SELECTOR)) : [];
    if (dialog && dialog.matches && dialog.matches(SELECTOR)) nodes.unshift(dialog);

    var seen = new Set();
    var elements = [];
    var omitted = 0;
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (seen.has(el)) continue;
      seen.add(el);
      var ti = el.getAttribute && el.getAttribute('tabindex');
      if (ti !== null && ti !== undefined && parseInt(ti, 10) < 0 &&
          !/^(a|button|input|select|textarea|summary)$/i.test(el.tagName) &&
          !(el.getAttribute && el.getAttribute('role'))) continue;
      if (!isVisible(el)) continue;
      if (elements.length >= Logic.MAX_REFS) { omitted++; continue; }
      var ref = elements.length + 1;
      var info = describe(el, ref);
      elements.push(info);
      state.refs.set(ref, { el: el, info: info });
    }

    var iframes = Array.prototype.slice.call(document.querySelectorAll('iframe')).slice(0, 10).map(function (f) {
      var cross = false;
      try { void f.contentDocument; if (!f.contentDocument) cross = true; }
      catch (e) { cross = true; }
      return { src: f.getAttribute('src') || '', title: f.title || '', crossOrigin: cross };
    });

    var excerptRoot = dialog || document.querySelector('main') || document.body;
    var excerpt = excerptRoot ? Logic.cleanText(excerptRoot.innerText || '', Logic.MAX_EXCERPT) : '';

    return {
      snapshotId: snapshotId,
      url: location.href,
      title: document.title || '',
      dialog: !!dialog,
      elements: elements,
      iframes: iframes,
      excerpt: excerpt,
      omitted: omitted
    };
  }

  function settle() {
    return new Promise(function (resolve) {
      var done = false;
      var quiet = null;
      var finish = function () {
        if (done) return; done = true;
        try { observer.disconnect(); } catch (e) {}
        resolve();
      };
      var observer = new MutationObserver(function () {
        clearTimeout(quiet);
        quiet = setTimeout(finish, 300);
      });
      try {
        observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
      } catch (e) { resolve(); return; }
      quiet = setTimeout(finish, 300);
      setTimeout(finish, 2500);
    });
  }

  function pageState() {
    var text = document.body ? (document.body.innerText || '') : '';
    return {
      url: location.href,
      scrollY: window.scrollY,
      textHash: Logic.hashString(text.slice(0, 4000) + '|' + text.length),
      domHash: Logic.hashString(String(document.documentElement.innerHTML.length))
    };
  }

  function occluded(el) {
    var r = el.getBoundingClientRect();
    var x = Math.min(Math.max(r.left + r.width / 2, 0), window.innerWidth - 1);
    var y = Math.min(Math.max(r.top + r.height / 2, 0), window.innerHeight - 1);
    if (r.bottom < 0 || r.top > window.innerHeight) return false;
    var top = document.elementFromPoint(x, y);
    if (!top || top === el || el.contains(top) || top.contains(el)) return false;
    return true;
  }

  function revalidate(action, snapshotId) {
    var entry = state.refs.get(action.ref);
    var expected = entry
      ? { ref: action.ref, fingerprint: entry.info.fingerprint, snapshotId: snapshotId }
      : null;
    if (!expected) return { decision: 'stale', reason: 'unknown-ref' };
    var el = entry.el;
    var current = {
      snapshotId: state.snapshotId,
      connected: !!el.isConnected,
      fingerprint: el.isConnected ? describe(el, action.ref).fingerprint : '',
      visible: isVisible(el),
      disabled: !!(el.disabled || (el.getAttribute && el.getAttribute('aria-disabled') === 'true'))
    };
    var candidates = [];
    if (current.fingerprint !== expected.fingerprint || !current.connected) {
      var nodes = document.querySelectorAll(SELECTOR);
      for (var i = 0; i < nodes.length && candidates.length < 5; i++) {
        if (!isVisible(nodes[i])) continue;
        var info = describe(nodes[i], 0);
        if (info.fingerprint === expected.fingerprint) {
          candidates.push({ ref: 0, fingerprint: info.fingerprint, visible: true, disabled: info.disabled, el: nodes[i] });
        }
      }
    }
    var decision = Logic.decideRevalidation(
      { ref: action.ref, fingerprint: expected.fingerprint, snapshotId: state.snapshotId },
      current,
      candidates.map(function (c) { return { ref: c.ref, fingerprint: c.fingerprint, visible: c.visible, disabled: c.disabled }; })
    );
    /* snapshotId must match the one the model saw, else refs are stale. */
    if (snapshotId !== state.snapshotId && decision.decision === 'ok') {
      return { decision: 'stale', reason: 'snapshot-mismatch' };
    }
    if (decision.decision === 'remap' && candidates.length === 1) {
      return { decision: 'remap', el: candidates[0].el };
    }
    if (decision.decision === 'ok') {
      if (occluded(el)) return { decision: 'stale', reason: 'occluded' };
      return { decision: 'ok', el: el };
    }
    return decision;
  }

  function nativeClick(el) {
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    var tag = el.tagName.toLowerCase();
    var native = /^(a|button|input|select|summary|label)$/.test(tag);
    if (native && typeof el.click === 'function') { el.click(); return; }
    var r = el.getBoundingClientRect();
    var opts = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(function (name) {
      var Ev = name.indexOf('pointer') === 0 && typeof PointerEvent !== 'undefined' ? PointerEvent : MouseEvent;
      el.dispatchEvent(new Ev(name, opts));
    });
  }

  function typeInto(el, text, submit) {
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    el.focus();
    if (el.isContentEditable) {
      document.execCommand('selectAll', false, null);
      var ok = document.execCommand('insertText', false, text);
      if (!ok) {
        el.textContent = text;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
      }
    } else if (el.tagName.toLowerCase() === 'select') {
      var matched = false;
      for (var i = 0; i < el.options.length; i++) {
        if (el.options[i].text.trim().toLowerCase() === text.trim().toLowerCase() ||
            el.options[i].value === text) {
          el.selectedIndex = i; matched = true; break;
        }
      }
      if (!matched) return false;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      var proto = el.tagName.toLowerCase() === 'textarea'
        ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      var setter = Object.getOwnPropertyDescriptor(proto, 'value');
      if (setter && setter.set) setter.set.call(el, text); else el.value = text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (submit) {
      ['keydown', 'keypress', 'keyup'].forEach(function (name) {
        el.dispatchEvent(new KeyboardEvent(name, {
          bubbles: true, cancelable: true, key: 'Enter', code: 'Enter', keyCode: 13, which: 13
        }));
      });
      var form = el.form || (el.closest && el.closest('form'));
      if (form && typeof form.requestSubmit === 'function') {
        try { form.requestSubmit(); } catch (e) {}
      }
    }
    return true;
  }

  async function execute(action, snapshotId) {
    var before = pageState();
    try {
      if (action.a === 'scroll') {
        if (action.ref) {
          var rv = revalidate(action, snapshotId);
          if (rv.decision === 'stale') return { ok: false, stale: true, reason: rv.reason };
          rv.el.scrollIntoView({ block: 'center' });
        } else {
          window.scrollBy(0, (action.dir === 'up' ? -1 : 1) * Math.round(window.innerHeight * 0.8));
        }
        await settle();
        return { ok: true, change: Logic.classifyChange(before, pageState()) };
      }
      if (action.a === 'wait') {
        await new Promise(function (r) { setTimeout(r, action.ms || 1000); });
        return { ok: true, change: Logic.classifyChange(before, pageState()) };
      }
      if (action.a === 'click' || action.a === 'type') {
        var entry = state.refs.get(action.ref);
        if (entry && Logic.isSecretElement(entry.info)) {
          return { ok: false, blocked: 'secret-field', change: 'error' };
        }
        var check = revalidate(action, snapshotId);
        if (check.decision === 'stale') return { ok: false, stale: true, reason: check.reason };
        var el = check.el;
        var liveInfo = describe(el, action.ref);
        if (Logic.isSecretElement(liveInfo)) {
          return { ok: false, blocked: 'secret-field', change: 'error' };
        }
        if (action.a === 'click') {
          nativeClick(el);
          await settle();
          return { ok: true, change: Logic.classifyChange(before, pageState()) };
        }
        var typed = typeInto(el, action.text || '', !!action.submit);
        await settle();
        var after = pageState();
        after.valueSet = typed;
        return { ok: typed, change: typed ? Logic.classifyChange(before, after) : 'error' };
      }
      return { ok: false, error: 'unsupported-in-content:' + action.a };
    } catch (err) {
      return { ok: false, error: String(err && err.message || err), change: 'error' };
    }
  }

  api.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ping') { sendResponse({ ok: true }); return; }
    if (msg.type === 'snapshot') {
      try { sendResponse({ ok: true, snapshot: takeSnapshot() }); }
      catch (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); }
      return;
    }
    if (msg.type === 'execute') {
      execute(msg.action, msg.snapshotId).then(sendResponse);
      return true;
    }
  });
})();
