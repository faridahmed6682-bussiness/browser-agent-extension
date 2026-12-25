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

  /* ---------- visible cursor overlay ----------
   * Closed shadow root on a pointer-events:none host appended to
   * <html> (never <body>): page CSS cannot restyle it, snapshots and
   * body innerText never see it, elementFromPoint passes through it,
   * and shadow-internal mutations do not trip the settle observer.
   * Animation is transform-only rAF, one loop at a time (Galaxy A07). */
  var cursor = {
    host: null, root: null, el: null, label: null, ring: null, ripple: null,
    pos: null, state: 'hidden', animToken: 0, hideTimer: null
  };

  function reducedMotion() {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
    catch (e) { return false; }
  }

  function isOverlayNode(el) {
    if (!el) return false;
    if (cursor.host && (el === cursor.host || cursor.host.contains(el))) return true;
    return Logic.isCursorOverlayNode(el);
  }

  function ensureOverlay() {
    if (cursor.host && cursor.host.isConnected) return cursor;
    var host = document.createElement('div');
    host.id = 'browser-agent-cursor-host';
    host.dataset.browserAgentCursor = '1';
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;' +
      'z-index:2147483647;margin:0;padding:0;border:0;background:transparent;';
    var root = host.attachShadow({ mode: 'closed' });
    root.innerHTML =
      '<style>' +
      '*{pointer-events:none;box-sizing:border-box}' +
      '.wrap{position:fixed;inset:0;opacity:0;transition:opacity .25s ease}' +
      '.wrap.on{opacity:1}' +
      '.ring{position:fixed;left:0;top:0;border:2px solid #1a73e8;border-radius:10px;' +
      'box-shadow:0 0 0 3px rgba(26,115,232,.25);opacity:0;transition:opacity .2s ease}' +
      '.ring.on{opacity:1}' +
      '.cur{position:fixed;left:0;top:0;will-change:transform;' +
      'filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))}' +
      '.cur svg{display:block;transition:transform .12s ease}' +
      '.cur.pressing svg{transform:scale(.78)}' +
      '.tag{position:absolute;left:16px;top:14px;white-space:nowrap;' +
      'background:#1a73e8;color:#fff;font:600 12px/1.4 system-ui,sans-serif;' +
      'padding:2px 8px;border-radius:999px}' +
      '.cur[data-state="clicking"] .tag{background:#d93025}' +
      '.cur[data-state="typing"] .tag{background:#188038}' +
      '.cur[data-state="waiting"] .tag{background:#5f6368}' +
      '.ripple{position:fixed;left:0;top:0;width:44px;height:44px;margin:-22px 0 0 -22px;' +
      'border:3px solid rgba(217,48,37,.8);border-radius:50%;opacity:0}' +
      '.ripple.go{animation:ba-ripple .45s ease-out}' +
      '@keyframes ba-ripple{from{transform:scale(.25);opacity:.85}to{transform:scale(1);opacity:0}}' +
      '@media (prefers-reduced-motion: reduce){.wrap,.ring,.cur svg{transition:none}' +
      '.ripple.go{animation-duration:.01s}}' +
      '</style>' +
      '<div class="wrap"><div class="ring"></div><div class="ripple"></div>' +
      '<div class="cur" data-state="hidden">' +
      '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="M4 2 L20 12 L12.5 13.5 L9 21 Z" fill="#1a73e8" stroke="#fff" stroke-width="1.6"/></svg>' +
      '<span class="tag"></span></div></div>';
    document.documentElement.appendChild(host);
    cursor.host = host;
    cursor.root = root;
    cursor.el = root.querySelector('.cur');
    cursor.label = root.querySelector('.tag');
    cursor.ring = root.querySelector('.ring');
    cursor.ripple = root.querySelector('.ripple');
    if (!cursor.pos) {
      cursor.pos = { x: Math.round(window.innerWidth / 2), y: Math.round(window.innerHeight / 2) };
    }
    placeCursor(cursor.pos);
    return cursor;
  }

  function placeCursor(p) {
    cursor.pos = { x: p.x, y: p.y };
    if (cursor.el) {
      cursor.el.style.transform = 'translate3d(' + p.x + 'px,' + p.y + 'px,0)';
    }
  }

  function setCursorState(event) {
    ensureOverlay();
    cursor.state = Logic.nextCursorState(cursor.state, event);
    cursor.el.dataset.state = cursor.state;
    cursor.label.textContent = Logic.cursorLabel(cursor.state);
    var wrap = cursor.root.querySelector('.wrap');
    wrap.classList.toggle('on', cursor.state !== 'hidden');
    if (cursor.state === 'hidden') cursor.ring.classList.remove('on');
    return cursor.state;
  }

  function scheduleCursorHide() {
    clearTimeout(cursor.hideTimer);
    cursor.hideTimer = setTimeout(function () { setCursorState('idle'); },
      Logic.CURSOR_IDLE_HIDE_MS);
  }

  function hideCursorNow() {
    clearTimeout(cursor.hideTimer);
    cursor.animToken += 1; /* cancel any in-flight glide */
    if (cursor.host) setCursorState('stop');
  }

  function showRing(el) {
    ensureOverlay();
    var r = el.getBoundingClientRect();
    var pad = 5;
    cursor.ring.style.width = Math.max(0, r.width + pad * 2) + 'px';
    cursor.ring.style.height = Math.max(0, r.height + pad * 2) + 'px';
    cursor.ring.style.transform =
      'translate3d(' + (r.left - pad) + 'px,' + (r.top - pad) + 'px,0)';
    cursor.ring.classList.add('on');
  }

  /* Eased glide from the persisted position to (x, y). Resolves true on
   * arrival, false if superseded by a newer glide / hide. */
  function glideTo(x, y) {
    ensureOverlay();
    clearTimeout(cursor.hideTimer);
    setCursorState('move');
    var from = { x: cursor.pos.x, y: cursor.pos.y };
    var to = { x: x, y: y };
    var duration = Logic.cursorDuration(Logic.pointDistance(from, to), reducedMotion());
    var token = ++cursor.animToken;
    if (duration === 0) { placeCursor(to); return Promise.resolve(true); }
    return new Promise(function (resolve) {
      var start = null;
      /* Background tab (Firefox Android panel is its own tab): rAF may
       * never fire, so a timer guarantees arrival instead of hanging. */
      setTimeout(function () {
        if (token === cursor.animToken) { placeCursor(to); resolve(true); }
      }, duration + 300);
      var frame = function (now) {
        if (token !== cursor.animToken) { resolve(false); return; }
        if (start === null) start = now;
        var t = Math.min(1, (now - start) / duration);
        placeCursor(Logic.interpolatePoint(from, to, t));
        if (t < 1) requestAnimationFrame(frame);
        else resolve(true);
      };
      requestAnimationFrame(frame);
    });
  }

  function pressEffect(x, y) {
    ensureOverlay();
    cursor.ripple.style.left = x + 'px';
    cursor.ripple.style.top = y + 'px';
    cursor.ripple.classList.remove('go');
    void cursor.ripple.offsetWidth; /* restart the CSS animation */
    cursor.ripple.classList.add('go');
    cursor.el.classList.add('pressing');
    return new Promise(function (resolve) {
      setTimeout(function () {
        if (cursor.el) cursor.el.classList.remove('pressing');
        resolve();
      }, reducedMotion() ? 30 : 140);
    });
  }

  function elementCenter(el) {
    var r = el.getBoundingClientRect();
    return {
      x: Math.min(Math.max(r.left + r.width / 2, 0), window.innerWidth - 1),
      y: Math.min(Math.max(r.top + r.height / 2, 0), window.innerHeight - 1)
    };
  }

  /* Wait until scrolling (window or nested scroller) stops moving the
   * element, bounded so a busy page cannot stall the agent. */
  function waitScrollSettle(el) {
    var deadline = Date.now() + (reducedMotion() ? 120 : 800);
    return new Promise(function (resolve) {
      setTimeout(resolve, (reducedMotion() ? 120 : 800) + 200); /* rAF may not fire in a background tab */
      var lastTop = null, stable = 0;
      var check = function () {
        var top = el && el.isConnected ? el.getBoundingClientRect().top : window.scrollY;
        if (lastTop !== null && Math.abs(top - lastTop) < 0.5) stable++;
        else stable = 0;
        lastTop = top;
        if (stable >= 2 || Date.now() > deadline) resolve();
        else requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    });
  }

  async function ensureVisible(el) {
    var r = el.getBoundingClientRect();
    var inView = r.bottom > 0 && r.top < window.innerHeight &&
      r.right > 0 && r.left < window.innerWidth &&
      r.top >= 0 && r.bottom <= window.innerHeight;
    if (inView) return;
    el.scrollIntoView({
      block: 'center', inline: 'center',
      behavior: Logic.scrollBehavior(reducedMotion())
    });
    await waitScrollSettle(el);
  }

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
      if (isOverlayNode(el)) continue;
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
      domHash: Logic.hashString(String(document.documentElement.innerHTML.length -
        (cursor.host ? cursor.host.outerHTML.length : 0)))
    };
  }

  function occluded(el) {
    var r = el.getBoundingClientRect();
    var x = Math.min(Math.max(r.left + r.width / 2, 0), window.innerWidth - 1);
    var y = Math.min(Math.max(r.top + r.height / 2, 0), window.innerHeight - 1);
    if (r.bottom < 0 || r.top > window.innerHeight) return false;
    var top = document.elementFromPoint(x, y);
    if (!top || isOverlayNode(top) || top === el || el.contains(top) || top.contains(el)) return false;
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
        if (isOverlayNode(nodes[i]) || !isVisible(nodes[i])) continue;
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
          await ensureVisible(rv.el);
          var sc = elementCenter(rv.el);
          showRing(rv.el);
          await glideTo(sc.x, sc.y);
          setCursorState('wait');
        } else {
          ensureOverlay();
          setCursorState('wait');
          window.scrollBy({
            top: (action.dir === 'up' ? -1 : 1) * Math.round(window.innerHeight * 0.8),
            behavior: Logic.scrollBehavior(reducedMotion())
          });
          await waitScrollSettle(null);
        }
        await settle();
        scheduleCursorHide();
        return { ok: true, change: Logic.classifyChange(before, pageState()) };
      }
      if (action.a === 'wait') {
        ensureOverlay();
        setCursorState('wait');
        await new Promise(function (r) { setTimeout(r, action.ms || 1000); });
        scheduleCursorHide();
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
        /* Visible approach: smooth-scroll if needed, ring the target,
         * glide the cursor to its centre — then re-validate, because
         * the page may have changed during the glide. One remap retry
         * glides to the replacement element instead of acting blind. */
        for (var attempt = 0; attempt < 2; attempt++) {
          await ensureVisible(el);
          if (!el.isConnected) return { ok: false, stale: true, reason: 'disconnected' };
          showRing(el);
          var center = elementCenter(el);
          await glideTo(center.x, center.y);
          var again = revalidate(action, snapshotId);
          if (again.decision === 'stale') {
            hideCursorNow();
            return { ok: false, stale: true, reason: again.reason };
          }
          if (again.el === el) break;
          el = again.el;
          if (Logic.isSecretElement(describe(el, action.ref))) {
            hideCursorNow();
            return { ok: false, blocked: 'secret-field', change: 'error' };
          }
        }
        showRing(el);
        var point = elementCenter(el);
        placeCursor(point);
        if (action.a === 'click') {
          setCursorState('arrive-click');
          await pressEffect(point.x, point.y);
          nativeClick(el);
          await settle();
          scheduleCursorHide();
          return { ok: true, change: Logic.classifyChange(before, pageState()) };
        }
        setCursorState('arrive-type');
        var typed = typeInto(el, action.text || '', !!action.submit);
        await new Promise(function (r) { setTimeout(r, reducedMotion() ? 60 : 300); });
        await settle();
        scheduleCursorHide();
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
    if (msg.type === 'cursor-hide' || msg.type === 'stop') {
      hideCursorNow();
      sendResponse({ ok: true });
      return;
    }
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
