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
    '[contenteditable="true"]', '[contenteditable=""]',
    '[contenteditable="plaintext-only"]', '[contenteditable]', '[tabindex]'
  ].join(',');

  var state = { snapshotId: 0, refs: new Map(), stoppedRunId: null, activeRunId: null };

  /* Stop flag consulted inside execute: a stop message for the active
   * run (or a passed deadline) means click/type must NOT happen, even
   * if the glide/press animation already finished. */
  function stopRequested(runId, deadline) {
    if (deadline && Date.now() >= deadline) return true;
    if (runId != null && state.stoppedRunId === runId) return true;
    if (runId == null && state.stoppedRunId != null &&
        state.stoppedRunId === state.activeRunId) return true;
    return false;
  }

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
    /* Identity only: page-settable id/data attributes are spoofable
     * and are never trusted to hide a real control. */
    if (!el || !cursor.host) return false;
    return el === cursor.host || cursor.host.contains(el);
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
      '.badge{position:fixed;left:0;top:0;white-space:nowrap;background:#f9ab00;color:#202124;' +
      'font:700 10px/1.5 system-ui,sans-serif;padding:0 4px;border-radius:3px;' +
      'box-shadow:0 1px 2px rgba(0,0,0,.4)}' +
      '@keyframes ba-ripple{from{transform:scale(.25);opacity:.85}to{transform:scale(1);opacity:0}}' +
      '@media (prefers-reduced-motion: reduce){.wrap,.ring,.cur svg{transition:none}' +
      '.ripple.go{animation-duration:.01s}}' +
      '</style>' +
      '<div class="wrap"><div class="badges"></div><div class="ring"></div><div class="ripple"></div>' +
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
    hideBadges();
    clearTimeout(cursor.hideTimer);
    cursor.animToken += 1; /* cancel any in-flight glide */
    if (cursor.host) setCursorState('stop');
  }

  var badgeTimer = null;
  var badgeElements = null;
  var badgeScrollHandler = null;
  var badgeResizeHandler = null;
  function hideBadges() {
    badgeElements = null;
    clearTimeout(badgeTimer);
    if (badgeScrollHandler) {
      window.removeEventListener('scroll', badgeScrollHandler);
      badgeScrollHandler = null;
    }
    if (badgeResizeHandler) {
      window.removeEventListener('resize', badgeResizeHandler);
      badgeResizeHandler = null;
    }
    if (cursor.root) {
      var layer = cursor.root.querySelector('.badges');
      if (layer) layer.textContent = '';
    }
  }
  /* Numbered badges on the snapshot elements (same numbers the model
   * sees), inside the closed shadow overlay: pointer-events none, so
   * they never block a click, never enter the snapshot/excerpt, and
   * page CSS cannot restyle them. Hidden on scroll, on execute, on
   * stop, and after 30s. */
  function showBadges(elements) {
    ensureOverlay();
    hideBadges();
    badgeElements = elements;
    var layer = cursor.root.querySelector('.badges');
    /* Fresh rects at draw time, not stale snapshot rects. */
    var fresh = elements.map(function (info) {
      var entry = state.refs.get(info.ref);
      if (!entry || !entry.el.isConnected) return info;
      var r = entry.el.getBoundingClientRect();
      return { ref: info.ref, rect: { left: r.left, top: r.top, width: r.width, height: r.height } };
    });
    var positions = Logic.badgePositions(fresh,
      { width: window.innerWidth, height: window.innerHeight });
    positions.forEach(function (b) {
      var d = document.createElement('div');
      d.className = 'badge';
      d.textContent = String(b.ref);
      d.style.transform = 'translate3d(' + b.x + 'px,' + b.y + 'px,0)';
      layer.appendChild(d);
    });
    if (positions.length) {
      cursor.root.querySelector('.wrap').classList.add('on');
      badgeTimer = setTimeout(hideBadges, 30000);
      badgeScrollHandler = function () { hideBadges(); };
      badgeResizeHandler = function () {
        var els = badgeElements;
        hideBadges();
        if (els) showBadges(els);
      };
      window.addEventListener('scroll', badgeScrollHandler, { passive: true, once: true });
      window.addEventListener('resize', badgeResizeHandler, { passive: true, once: true });
    }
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
    /* The promise ALWAYS resolves: arrival, supersede, or the timer
     * (background tab where rAF never fires) — never hangs. */
    return new Promise(function (resolve) {
      var settled = false;
      var done = function (arrived) {
        if (settled) return;
        settled = true;
        resolve(arrived);
      };
      setTimeout(function () {
        if (token === cursor.animToken) { placeCursor(to); done(true); }
        else done(false);
      }, duration + 300);
      var start = null;
      var frame = function (now) {
        if (token !== cursor.animToken) { done(false); return; }
        if (start === null) start = now;
        var t = Math.min(1, (now - start) / duration);
        placeCursor(Logic.interpolatePoint(from, to, t));
        if (t < 1) requestAnimationFrame(frame);
        else done(true);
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

  function clipHides(style) {
    var clip = String(style.clipPath || '');
    var inset = clip.match(/^inset\(([^)]+)\)$/);
    if (inset) {
      var vals = inset[1].trim().split(/\s+/).map(function (v) {
        var m = v.match(/^(-?[\d.]+)%$/);
        return m ? parseFloat(m[1]) : 0;
      });
      var top = vals[0] || 0;
      var right = vals.length > 1 ? vals[1] : top;
      var bottom = vals.length > 2 ? vals[2] : top;
      var left = vals.length > 3 ? vals[3] : right;
      if (top + bottom >= 100 || left + right >= 100) return true;
    }
    if (/^(circle|ellipse)\(\s*0(%|px)?[\s,)]/.test(clip)) return true;
    var legacy = String(style.clip || '');
    var rect = legacy.match(/^rect\(([^)]+)\)$/);
    if (rect) {
      var rawParts = rect[1].split(/[\s,]+/).filter(Boolean);
      if (rawParts.length === 4 &&
          rawParts.every(function (v) { return /^-?[\d.]+(px|%)?$/.test(v); })) {
        var parts = rawParts.map(function (v) { return parseFloat(v) || 0; });
        /* rect(top, right, bottom, left): zero height or zero
         * width clips the element away entirely. */
        if (parts[2] <= parts[0] || parts[1] <= parts[3]) return true;
      }
    }
    return false;
  }
  function transformCollapses(style) {
    var transform = String(style.transform || '');
    var m = transform.match(/^matrix\(([^)]+)\)$/);
    if (m) {
      var parts = m[1].split(',').map(Number);
      /* Determinant 0 = collapsed on an axis (scaleX(0)/scaleY(0));
       * a 90-degree rotation has determinant 1 and stays visible. */
      if (Math.abs(parts[0] * parts[3] - parts[1] * parts[2]) < 1e-9) return true;
    }
    var m3 = transform.match(/^matrix3d\(([^)]+)\)$/);
    if (m3) {
      var p3 = m3[1].split(',').map(Number);
      var colX = Math.abs(p3[0]) + Math.abs(p3[1]) + Math.abs(p3[2]);
      var colY = Math.abs(p3[4]) + Math.abs(p3[5]) + Math.abs(p3[6]);
      if (colX < 1e-9 || colY < 1e-9) return true;
    }
    if (/scale[XY]?\(\s*0\s*\)/.test(transform)) return true;
    return false;
  }
  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.type === 'hidden') return false;
    /* Every ancestor, no hop cap: a display:none / clipped /
     * scaleX(0) wrapper 20 levels up still hides the control. */
    var node = el;
    while (node && node !== document.documentElement) {
      if (node.inert) return false;
      if (node.getAttribute && node.getAttribute('aria-hidden') === 'true') return false;
      var style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' ||
          style.visibility === 'collapse' || Number(style.opacity) === 0) return false;
      if (style.contentVisibility === 'hidden') return false;
      if (node === el && style.pointerEvents === 'none') return false;
      if (clipHides(style)) return false;
      if (transformCollapses(style)) return false;
      node = node.parentElement;
    }
    var r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    return true;
  }

  /* aria-describedby + fieldset legend context for classification. */
  function contextTextOf(el) {
    var parts = [];
    var describedby = el.getAttribute && el.getAttribute('aria-describedby');
    if (describedby) {
      describedby.split(/\s+/).forEach(function (id) {
        var n = document.getElementById(id);
        if (n) parts.push(n.innerText || n.textContent || '');
      });
    }
    var fieldset = el.closest && el.closest('fieldset');
    if (fieldset) {
      var legend = fieldset.querySelector('legend');
      if (legend) parts.push(legend.innerText || '');
      var flabel = fieldset.getAttribute && fieldset.getAttribute('aria-label');
      if (flabel) parts.push(flabel);
    }
    return Logic.cleanText(parts.join(' '), 1000);
  }

  /* Row/ancestor context (hash only) so identical buttons in
   * different rows get different fingerprints. */
  function ancestorContextHash(el) {
    var row = el.closest && el.closest('tr, li, [role="row"], [role="listitem"], article');
    if (!row) return '';
    return Logic.hashString(Logic.cleanText(row.innerText || row.textContent || '', 500));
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

  /* A control's OWN text/value/aria, never its <label>'s text:
   * labelOf() returns the labelling element first, so an innocent
   * "Go" label for a "Pay now" button (or a button whose value is
   * "Delete") would hide the real action. Text-field values are
   * never read here — only button/submit/reset/image values,
   * which are labels, not user data. */
  function ownTextOf(el) {
    var tag = el.tagName.toLowerCase();
    var type = (el.type || '').toLowerCase();
    if (tag === 'input' && /^(button|submit|reset|image)$/.test(type)) {
      return el.value || el.alt || '';
    }
    if (tag === 'select') {
      var sel = el.selectedOptions && el.selectedOptions[0];
      return sel ? (sel.text || '') : '';
    }
    if (tag === 'input' || tag === 'textarea') return '';
    return (el.innerText || el.textContent || '').trim();
  }
  function ownLabelPartsOf(el) {
    var parts = [];
    var own = ownTextOf(el);
    if (own) parts.push(own);
    var aria = el.getAttribute && el.getAttribute('aria-label');
    if (aria && aria !== own) parts.push(aria);
    var labelledby = el.getAttribute && el.getAttribute('aria-labelledby');
    if (labelledby) {
      labelledby.split(/\s+/).forEach(function (id) {
        var n = document.getElementById(id);
        if (n && (n.innerText || n.textContent)) parts.push(n.innerText || n.textContent);
      });
    }
    /* Placeholder/title/alt ALWAYS append beside own text/aria,
     * never only as a fallback: a "Go" button titled "Pay now", an
     * image alt "Delete" or a placeholder "Verification code"
     * must reach classification however innocent the visible
     * label is. Same for a labelled control (ownLabelOf below). */
    [el.placeholder, el.title, el.alt].forEach(function (extra) {
      if (extra && parts.indexOf(extra) === -1) parts.push(extra);
    });
    return parts;
  }
  function ownLabelOf(el) {
    return ownLabelPartsOf(el).join(' ');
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

  function formContextOf(el) {
    var form = el.form || (el.closest && el.closest('form'));
    if (!form) return null;
    var label = '';
    var aria = form.getAttribute && form.getAttribute('aria-label');
    if (aria) label = aria;
    else {
      var legend = form.querySelector && form.querySelector('legend');
      if (legend) label = legend.innerText || '';
    }
    var defaultSubmit = form.querySelector
      ? form.querySelector('input[type="submit"], input[type="image"],' +
          'button[type="submit"], button:not([type])')
      : null;
    return {
      id: form.id || '',
      name: form.getAttribute ? (form.getAttribute('name') || '') : '',
      label: Logic.cleanText(label, 120),
      action: form.getAttribute ? (form.getAttribute('action') || '') : '',
      /* Implicit (Enter) submission uses the default button's
       * formaction, so capture it (and its presence/disabled
       * state) for the destination gate: type+submit is gated on
       * exactly the destination requestSubmit(defaultSubmitter)
       * will use. */
      defaultSubmitAction: defaultSubmit && defaultSubmit.getAttribute
        ? (defaultSubmit.getAttribute('formaction') || '') : '',
      defaultSubmitHasFormAction: !!(defaultSubmit && defaultSubmit.hasAttribute &&
        defaultSubmit.hasAttribute('formaction')),
      defaultSubmitFormMethodAttr: defaultSubmit && defaultSubmit.getAttribute
        ? (defaultSubmit.getAttribute('formmethod') || '') : '',
      defaultSubmitDisabled: !!(defaultSubmit && defaultSubmit.disabled),
      target: form.getAttribute ? (form.getAttribute('target') || '') : '',
      method: (form.getAttribute ? (form.getAttribute('method') || '') : '').toLowerCase()
    };
  }

  function describe(el, ref, opts) {
    var light = !!(opts && opts.light);
    var tag = el.tagName.toLowerCase();
    var rect = el.getBoundingClientRect();
    var fold = rect.bottom < 0 ? 'above' : (rect.top > window.innerHeight ? 'below' : 'in');
    /* label is display-truncated; labelFull/ariaLabel/placeholder/name/id
     * stay untruncated for secret + consequential classification. */
    var fullLabel = labelOf(el);
    var ownText = ownTextOf(el);
    /* Append every own part (text/value/aria/labelledby plus
     * placeholder/title/alt) the labelling text does not already
     * carry, so labelFull classifies on all of them. */
    ownLabelPartsOf(el).forEach(function (part) {
      if (part && fullLabel.indexOf(part) === -1) {
        fullLabel = (fullLabel ? fullLabel + ' ' : '') + part;
      }
    });
    var formContext = formContextOf(el);
    var info = {
      ref: ref,
      tag: tag,
      type: (el.type || '').toLowerCase(),
      role: roleOf(el),
      label: Logic.cleanText(fullLabel, Logic.MAX_LABEL),
      labelFull: Logic.cleanText(fullLabel, 10000), /* classification: untruncated, cap high */
      ariaLabel: el.getAttribute ? (el.getAttribute('aria-label') || '') : '',
      placeholder: el.placeholder || '',
      title: el.title || '',
      alt: el.alt || '',
      id: el.id || '',
      name: el.name || '',
      /* className is a classification signal (robot-check,
       * verify-code, delete-btn); never shown to the model. */
      className: typeof el.className === 'string' ? el.className : '',
      maxLength: typeof el.maxLength === 'number' && el.maxLength > 0 ? el.maxLength : undefined,
      autocomplete: el.getAttribute ? (el.getAttribute('autocomplete') || '') : '',
      inputMode: el.getAttribute ? (el.getAttribute('inputmode') || '') : '',
      href: tag === 'a' ? (el.getAttribute('href') || '') : '',
      targetAttr: el.getAttribute ? (el.getAttribute('target') || '') : '',
      contextText: contextTextOf(el),
      contextHash: light ? '' : ancestorContextHash(el),
      formContext: formContext,
      formAction: formContext ? formContext.action : '',
      formActionAttr: el.getAttribute ? (el.getAttribute('formaction') || '') : '',
      hasFormActionAttr: !!(el.hasAttribute && el.hasAttribute('formaction')),
      formTargetAttr: el.getAttribute ? (el.getAttribute('formtarget') || '') : '',
      formMethodAttr: el.getAttribute ? (el.getAttribute('formmethod') || '') : '',
      disabled: !!(el.disabled || el.getAttribute && el.getAttribute('aria-disabled') === 'true'),
      checked: !!(el.checked || (el.getAttribute && el.getAttribute('aria-checked') === 'true')),
      selected: !!(el.selected || (el.getAttribute && el.getAttribute('aria-selected') === 'true')),
      expanded: el.getAttribute && el.hasAttribute('aria-expanded')
        ? el.getAttribute('aria-expanded') === 'true' : undefined,
      pressed: !!(el.getAttribute && el.getAttribute('aria-pressed') === 'true'),
      focused: document.activeElement === el,
      fold: fold,
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
    };
    /* label[for] (or a wrapping label) activates its labelled
     * control: capture that control's type/formaction/form action
     * so a label for a non-default submit is gated on the submit's
     * actual destination, and a label for a secret field is gated
     * as secret. No values are captured. */
    if (tag === 'label') {
      var control = el.control ||
        (el.htmlFor ? document.getElementById(el.htmlFor) : null) ||
        (el.querySelector ? el.querySelector('input, button, select, textarea') : null);
      if (control && control !== el) {
        var controlOwnLabel = ownLabelOf(control);
        info.labelledControl = {
          tag: control.tagName.toLowerCase(),
          type: (control.type || '').toLowerCase(),
          role: roleOf(control),
          id: control.id || '',
          name: control.name || '',
          className: typeof control.className === 'string' ? control.className : '',
          /* Own text/value/aria, untruncated like labelFull: the
           * outer label's innocent text must not mask a Pay/Delete/
           * Verify control, however long its real label is. */
          label: Logic.cleanText(controlOwnLabel, Logic.MAX_LABEL),
          labelFull: Logic.cleanText(controlOwnLabel, 10000),
          contextText: contextTextOf(control),
          formContext: formContextOf(control),
          maxLength: typeof control.maxLength === 'number' && control.maxLength > 0
            ? control.maxLength : undefined,
          inputMode: control.getAttribute ? (control.getAttribute('inputmode') || '') : '',
          ariaLabel: control.getAttribute ? (control.getAttribute('aria-label') || '') : '',
          placeholder: control.placeholder || '',
          title: control.title || '',
          alt: control.alt || '',
          autocomplete: control.getAttribute ? (control.getAttribute('autocomplete') || '') : '',
          formActionAttr: control.getAttribute ? (control.getAttribute('formaction') || '') : '',
          hasFormActionAttr: !!(control.hasAttribute && control.hasAttribute('formaction')),
          formAction: control.form && control.form.getAttribute
            ? (control.form.getAttribute('action') || '') : '',
          /* The labelled control's formtarget (else its form's
           * target) decides which window a label click opens. */
          formTargetAttr: control.getAttribute ? (control.getAttribute('formtarget') || '') : '',
          formMethodAttr: control.getAttribute ? (control.getAttribute('formmethod') || '') : '',
          targetAttr: control.getAttribute ? (control.getAttribute('target') || '') : '',
          formTarget: control.form && control.form.getAttribute
            ? (control.form.getAttribute('target') || '') : ''
        };
      }
    }
    info.secret = Logic.isSecretElement(info);
    info.sensitiveValue = Logic.isSensitiveValueElement(info);
    if (!light && tag === 'select' && el.options) {
      info.options = Array.prototype.slice.call(el.options, 0, 20).map(function (o) {
        /* valueHash (never the value) so an option-value change
         * with identical text still changes the fingerprint. */
        return { label: Logic.cleanText(o.text || o.value || '', 60),
          selected: !!o.selected, valueHash: Logic.hashString(o.value || '') };
      });
      /* optionsHash covers ALL options (incremental hash, values
       * only as hashes), not just the 20 shown: an option past
       * the cap changing must still change the fingerprint. */
      var optionsHash = '';
      for (var oi = 0; oi < el.options.length; oi++) {
        var opt = el.options[oi];
        optionsHash = Logic.hashString(optionsHash + '|' +
          Logic.cleanText(opt.text || opt.value || '', 200) + '|' +
          Logic.hashString(opt.value || '') + (opt.selected ? '*' : ''));
      }
      info.optionsHash = optionsHash;
      info.optionsCount = el.options.length;
    }
    if (info.secret || info.sensitiveValue || info.type === 'file') info.value = null;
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
    var candidates = [];
    var snapshotTruncated = false;
    var scanStart0 = Date.now();
    for (var i = 0; i < nodes.length; i++) {
      /* Bounded scan: a huge DOM cannot stall the agent; the
       * omitted count tells the model the list is partial. */
      if (i >= 3000 || (i % 25 === 24 && Date.now() - scanStart0 > 400)) {
        snapshotTruncated = true;
        break;
      }
      var el = nodes[i];
      if (isOverlayNode(el)) continue;
      if (seen.has(el)) continue;
      seen.add(el);
      if (el.hasAttribute && el.hasAttribute('contenteditable') &&
          !el.isContentEditable &&
          !/^(a|button|input|select|textarea|summary)$/i.test(el.tagName) &&
          !(el.getAttribute && el.getAttribute('role'))) continue;
      var ti = el.getAttribute && el.getAttribute('tabindex');
      if (ti !== null && ti !== undefined && parseInt(ti, 10) < 0 &&
          !/^(a|button|input|select|textarea|summary)$/i.test(el.tagName) &&
          !(el.getAttribute && el.getAttribute('role'))) continue;
      if (!isVisible(el)) continue;
      candidates.push(el);
    }
    /* Viewport-first before the 100-ref cap; describe() (expensive)
     * runs only for the elements that make the cap. */
    var folded = candidates.map(function (el) {
      var r = el.getBoundingClientRect();
      return { el: el, fold: r.bottom < 0 ? 'above' : (r.top > window.innerHeight ? 'below' : 'in') };
    });
    var ordered = Logic.viewportFirst(folded);
    var elements = [];
    var omitted = snapshotTruncated ? Math.max(0, nodes.length - candidates.length) : 0;
    ordered.forEach(function (item) {
      if (elements.length >= Logic.MAX_REFS) { omitted++; return; }
      var ref = elements.length + 1;
      var info = describe(item.el, ref);
      elements.push(info);
      state.refs.set(ref, { el: item.el, info: info });
    });

    var allIframes = document.querySelectorAll('iframe');
    var iframesTruncated = allIframes.length > 10;
    var iframes = Array.prototype.slice.call(allIframes).slice(0, 10).map(function (f) {
      var cross = false;
      try { void f.contentDocument; if (!f.contentDocument) cross = true; }
      catch (e) { cross = true; }
      return { src: f.getAttribute('src') || '', title: f.title || '', crossOrigin: cross };
    });

    var excerptRoot = dialog || document.querySelector('main') || document.body;
    var excerpt = excerptRoot ? Logic.cleanText((excerptRoot.innerText || '').slice(0, 20000), Logic.MAX_EXCERPT) : '';

    /* Safety scan: every input-like field in the WHOLE document,
     * ignoring the 100-ref cap and dialog scoping, so a password/OTP/
     * card field at position 150 or outside an open dialog still
     * pauses the run. Descriptors carry no values. */
    var safetyElements = [];
    var safetyTruncated = false;
    var fields = document.querySelectorAll(
      'input, textarea, select, [role="textbox"], [role="searchbox"], [role="checkbox"],' +
      '[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]');
    var scanStart = Date.now();
    for (var f = 0; f < fields.length; f++) {
      /* Bounded scan: huge pages cannot stall the agent; truncation
       * itself pauses the run (classifySafety) instead of guessing. */
      if (f >= 1000 || (f % 25 === 24 && Date.now() - scanStart > 250)) {
        safetyTruncated = true;
        break;
      }
      var fel = fields[f];
      if (isOverlayNode(fel) || fel.type === 'hidden') continue;
      if (!isVisible(fel)) continue;
      var finfo = describe(fel, 0, { light: true });
      finfo.value = null;
      safetyElements.push(finfo);
    }
    /* Div-based CAPTCHA widgets. */
    var allCaptcha = document.querySelectorAll(
      '.g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey],' +
      'div[class*="recaptcha"], div[class*="turnstile"], div[class*="hcaptcha"],' +
      '[id*="notrobot" i], [name*="notrobot" i],' +
      '[id*="robot-check" i], [name*="robot-check" i],' +
      '[id*="robotcheck" i], [name*="robotcheck" i],' +
      '[id*="not-robot" i], [name*="not-robot" i], [class*="not-robot" i],' +
      '[id*="not_robot" i], [name*="not_robot" i], [class*="not_robot" i],' +
      '[id*="verifyhuman" i], [name*="verifyhuman" i], [class*="verifyhuman" i],' +
      '[id*="humanverify" i], [name*="humanverify" i], [class*="humanverify" i],' +
      '[id*="verify-human" i], [name*="verify-human" i], [class*="verify-human" i],' +
      '[id*="human-verify" i], [name*="human-verify" i], [class*="human-verify" i],' +
      '[id*="humancheck" i], [name*="humancheck" i], [class*="humancheck" i],' +
      '[id*="human-check" i], [name*="human-check" i], [class*="human-check" i],' +
      '[id*="human_check" i], [name*="human_check" i], [class*="human_check" i],' +
      '[id*="checkhuman" i], [name*="checkhuman" i], [class*="checkhuman" i],' +
      '[id*="check-human" i], [name*="check-human" i], [class*="check-human" i],' +
      '[id*="check_human" i], [name*="check_human" i], [class*="check_human" i],' +
      '[id*="botcheck" i], [name*="botcheck" i], [class*="botcheck" i],' +
      '[id*="bot-check" i], [name*="bot-check" i], [class*="bot-check" i],' +
      '[id*="bot_check" i], [name*="bot_check" i], [class*="bot_check" i],' +
      '[id*="notabot" i], [name*="notabot" i], [class*="notabot" i],' +
      '[id*="not-a-bot" i], [name*="not-a-bot" i], [class*="not-a-bot" i],' +
      '[id*="not_a_bot" i], [name*="not_a_bot" i], [class*="not_a_bot" i],' +
      '[id*="ishuman" i], [name*="ishuman" i], [class*="ishuman" i],' +
      '[id*="is-human" i], [name*="is-human" i], [class*="is-human" i],' +
      '[id*="is_human" i], [name*="is_human" i], [class*="is_human" i]');
    var captchaTruncated = allCaptcha.length > 10;
    var captchaElements = Array.prototype.slice.call(allCaptcha)
    .slice(0, 10).filter(function (n) { return !isOverlayNode(n); }).map(function (n) {
      return {
        tag: n.tagName.toLowerCase(), className: String(n.className || ''),
        id: n.id || '', name: n.name || '', title: n.title || '',
        alt: n.alt || '', placeholder: n.placeholder || '',
        ariaLabel: n.getAttribute ? (n.getAttribute('aria-label') || '') : '',
        /* Boolean only — the sitekey value itself is never sent. */
        dataSitekey: !!(n.getAttribute && n.getAttribute('data-sitekey'))
      };
    });

    showBadges(elements);
    var ps = pageState();
    return {
      snapshotId: snapshotId,
      url: location.href,
      title: document.title || '',
      dialog: !!dialog,
      elements: elements,
      safetyElements: safetyElements,
      safetyTruncated: safetyTruncated,
      captchaElements: captchaElements,
      captchaTruncated: captchaTruncated,
      iframesTruncated: iframesTruncated,
      domHash: ps.domHash,
      textHash: ps.textHash,
      snapshotTruncated: snapshotTruncated,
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
        quiet = setTimeout(finish, 250);
      });
      try {
        observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
      } catch (e) { resolve(); return; }
      quiet = setTimeout(finish, 180); /* adaptive: quiet page settles fast */
      setTimeout(finish, 2000);
    });
  }

  function sampledHash(str) {
    var t = String(str || '');
    var mid = Math.floor(t.length / 2);
    return Logic.hashString(t.length + '|' + t.slice(0, 2000) + '|' +
      t.slice(mid, mid + 2000) + '|' + t.slice(-2000));
  }
  function pageState() {
    var text = document.body ? (document.body.innerText || '') : '';
    var html = document.documentElement ? document.documentElement.innerHTML : '';
    if (cursor.host) html = html.replace(cursor.host.outerHTML, '');
    return {
      url: location.href,
      scrollY: window.scrollY,
      textHash: sampledHash(text),
      domHash: sampledHash(html)
    };
  }

  function occluded(el) {
    var r = el.getBoundingClientRect();
    var x = Math.min(Math.max(r.left + r.width / 2, 0), window.innerWidth - 1);
    var y = Math.min(Math.max(r.top + r.height / 2, 0), window.innerHeight - 1);
    if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) return false;
    var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (cx < 0 || cy < 0 || cx >= window.innerWidth || cy >= window.innerHeight) return false;
    var top = document.elementFromPoint(x, y);
    if (!top || isOverlayNode(top) || top === el || el.contains(top) || top.contains(el)) return false;
    return true;
  }

  function revalidate(action, snapshotId, opts) {
    var entry = state.refs.get(action.ref);
    if (!entry) return { decision: 'stale', reason: 'unknown-ref' };
    var el = entry.el;
    var rect = el.isConnected ? el.getBoundingClientRect() : null;
    var current = {
      snapshotId: state.snapshotId,
      connected: !!el.isConnected,
      fingerprint: el.isConnected ? describe(el, action.ref).fingerprint : '',
      visible: isVisible(el),
      /* Only judged when the caller has already scrolled the
       * target into view (post-scroll viewport check). */
      inViewport: opts && opts.requireViewport
        ? !!(rect && rect.bottom > 0 && rect.top < window.innerHeight &&
             rect.right > 0 && rect.left < window.innerWidth)
        : undefined,
      disabled: !!(el.disabled || (el.getAttribute && el.getAttribute('aria-disabled') === 'true')),
      /* Occlusion is judged at the element's current position; the
       * caller revalidates again after scrolling/gliding, so a banner
       * covering the target post-scroll is caught before the click. */
      occluded: el.isConnected && isVisible(el) ? occluded(el) : false
    };
    var decision = Logic.decideRevalidation(
      { ref: action.ref, fingerprint: entry.info.fingerprint, snapshotId: snapshotId },
      current
    );
    if (decision.decision === 'ok') return { decision: 'ok', el: el };
    return decision; /* stale: never remap to a lookalike */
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
      /* Enter XOR requestSubmit, never both (double submit): a real
       * form is submitted via requestSubmit(defaultSubmitter) —
       * the exact destination the panel gated (default submitter's
       * formaction || form action). A disabled/absent default
       * submitter means plain requestSubmit() to the form action,
       * which is what submitDestination gated. Never fall back
       * from one to the other after a throw: that would submit
       * to an ungated destination. A form-less JS chat box gets
       * the Enter key events its handler listens for. */
      var form = el.form || (el.closest && el.closest('form'));
      if (form && typeof form.requestSubmit === 'function') {
        var defaultSubmitter = form.querySelector
          ? form.querySelector('input[type="submit"], input[type="image"],' +
              'button[type="submit"], button:not([type])')
          : null;
        try {
          if (defaultSubmitter && !defaultSubmitter.disabled) {
            form.requestSubmit(defaultSubmitter);
          } else {
            form.requestSubmit();
          }
        } catch (e) { return false; }
      } else {
        ['keydown', 'keypress', 'keyup'].forEach(function (name) {
          el.dispatchEvent(new KeyboardEvent(name, {
            bubbles: true, cancelable: true, key: 'Enter', code: 'Enter', keyCode: 13, which: 13
          }));
        });
      }
    }
    return true;
  }

  async function execute(action, snapshotId, opts) {
    opts = opts || {};
    var runId = opts.runId != null ? opts.runId : null;
    var deadline = opts.deadline || 0;
    state.activeRunId = runId;
    var stopped = function () { return stopRequested(runId, deadline); };
    hideBadges();
    var before = pageState();
    try {
      if (stopped()) return { ok: false, stopped: true, change: 'error' };
      if (action.a === 'scroll') {
        if (action.ref) {
          var rv = revalidate(action, snapshotId);
          if (rv.decision === 'stale') return { ok: false, stale: true, reason: rv.reason };
          await ensureVisible(rv.el);
          if (stopped()) return { ok: false, stopped: true, change: 'error' };
          var sc = elementCenter(rv.el);
          showRing(rv.el);
          await glideTo(sc.x, sc.y);
          /* Revalidate the scroll target after the glide, incl.
           * post-scroll viewport check: still off-screen is stale. */
          var rv2 = revalidate(action, snapshotId, { requireViewport: true });
          if (rv2.decision === 'stale') return { ok: false, stale: true, reason: rv2.reason };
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
        var waitMs = Math.min(action.ms || 1000,
          deadline ? Math.max(0, deadline - Date.now()) : (action.ms || 1000));
        var waitEnd = Date.now() + waitMs;
        while (Date.now() < waitEnd && !stopped()) {
          await new Promise(function (r) {
            setTimeout(r, Math.min(50, Math.max(0, waitEnd - Date.now())));
          });
        }
        if (stopped()) return { ok: false, stopped: true, change: 'error' };
        scheduleCursorHide();
        return { ok: true, change: Logic.classifyChange(before, pageState()) };
      }
      if (action.a === 'click' || action.a === 'type') {
        var entry = state.refs.get(action.ref);
        /* Clicking a secret field is gated too, not only typing. */
        if (entry && Logic.isSecretElement(entry.info)) {
          return { ok: false, blocked: 'secret-field', change: 'error' };
        }
        var check = revalidate(action, snapshotId);
        if (check.decision === 'stale') return { ok: false, stale: true, reason: check.reason };
        var el = check.el;
        if (Logic.isSecretElement(describe(el, action.ref))) {
          return { ok: false, blocked: 'secret-field', change: 'error' };
        }
        await ensureVisible(el);
        if (stopped()) { hideCursorNow(); return { ok: false, stopped: true, change: 'error' }; }
        if (!el.isConnected) return { ok: false, stale: true, reason: 'disconnected' };
        showRing(el);
        var center = elementCenter(el);
        await glideTo(center.x, center.y);
        if (stopped()) { hideCursorNow(); return { ok: false, stopped: true, change: 'error' }; }
        /* Post-scroll viewport check before any click/type. */
        var again = revalidate(action, snapshotId, { requireViewport: true });
        if (again.decision === 'stale') {
          hideCursorNow();
          return { ok: false, stale: true, reason: again.reason };
        }
        el = again.el;
        if (Logic.isSecretElement(describe(el, action.ref))) {
          hideCursorNow();
          return { ok: false, blocked: 'secret-field', change: 'error' };
        }
        showRing(el);
        var point = elementCenter(el);
        placeCursor(point);
        if (action.a === 'click') {
          setCursorState('arrive-click');
          await pressEffect(point.x, point.y);
          /* Final gates after the press effect: stop/deadline and a
           * fresh revalidation. If either fails, do NOT click. */
          if (stopped()) { hideCursorNow(); return { ok: false, stopped: true, change: 'error' }; }
          var finalCheck = revalidate(action, snapshotId, { requireViewport: true });
          if (finalCheck.decision === 'stale') {
            hideCursorNow();
            return { ok: false, stale: true, reason: finalCheck.reason };
          }
          el = finalCheck.el;
          if (Logic.isSecretElement(describe(el, action.ref))) {
            hideCursorNow();
            return { ok: false, blocked: 'secret-field', change: 'error' };
          }
          nativeClick(el);
          await settle();
          scheduleCursorHide();
          return { ok: true, change: Logic.classifyChange(before, pageState()) };
        }
        setCursorState('arrive-type');
        /* Focus, then revalidate: focus handlers can swap the field. */
        try { el.focus(); } catch (e) {}
        if (stopped()) { hideCursorNow(); return { ok: false, stopped: true, change: 'error' }; }
        var focusCheck = revalidate(action, snapshotId, { requireViewport: true });
        if (focusCheck.decision === 'stale') {
          hideCursorNow();
          return { ok: false, stale: true, reason: focusCheck.reason };
        }
        el = focusCheck.el;
        if (Logic.isSecretElement(describe(el, action.ref))) {
          hideCursorNow();
          return { ok: false, blocked: 'secret-field', change: 'error' };
        }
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

  function trustedSender(sender) {
    /* Only our own extension pages (panel/background) may drive the
     * page. A web page or another extension cannot. */
    if (!sender || sender.id !== api.runtime.id) return false;
    var url = String(sender.url || '');
    return url.indexOf(api.runtime.getURL('')) === 0;
  }

  api.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg || typeof msg !== 'object') return;
    if (!trustedSender(sender)) return;
    if (msg.type === 'ping') { sendResponse({ ok: true }); return; }
    if (msg.type === 'cursor-hide' || msg.type === 'stop') {
      if (msg.type === 'stop') {
        state.stoppedRunId = msg.runId != null ? msg.runId : state.activeRunId;
      }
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
      var validated = Logic.validateAction(msg.action);
      var snapshotId = parseInt(msg.snapshotId, 10);
      if (!validated.ok || !isFinite(snapshotId) || snapshotId < 0 ||
          (validated.action.ref != null && validated.action.ref > Logic.MAX_REFS)) {
        sendResponse({ ok: false, error: 'bad-action', change: 'error' });
        return;
      }
      execute(validated.action, snapshotId, {
        runId: msg.runId != null ? msg.runId : null,
        deadline: typeof msg.deadline === 'number' ? msg.deadline : 0
      }).then(sendResponse);
      return true;
    }
  });
})();
