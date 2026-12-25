'use strict';
/*
 * Browser Agent — pure logic shared by panel, content script, background
 * and the node:test suite. Classic script (no modules) so it can load in
 * every extension context; also CommonJS-exported for tests.
 */
var Logic = (function () {
  var MAX_REFS = 100;
  var MAX_LABEL = 60;
  var MAX_EXCERPT = 1200;
  var DEFAULT_MAX_STEPS = 20;
  var MIN_MAX_STEPS = 5;
  var HARD_MAX_STEPS = 40;
  var WALL_MS = 5 * 60 * 1000;

  var PRESETS = [
    { id: 'gemini', name: 'Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.5-flash-lite' },
    { id: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'qwen/qwen3.8-27b' },
    { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openrouter/free' },
    { id: 'custom', name: 'Custom', baseUrl: '', model: '' }
  ];

  function clampMaxSteps(n) {
    var v = parseInt(n, 10);
    if (!isFinite(v)) return DEFAULT_MAX_STEPS;
    return Math.max(MIN_MAX_STEPS, Math.min(HARD_MAX_STEPS, v));
  }

  function cleanText(s, max) {
    var t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    if (max && t.length > max) t = t.slice(0, max - 1) + '…';
    return t;
  }

  /* Redact phone / OTP / card-like digit sequences before anything is
   * sent to a model. Runs of 6+ digits (allowing spaces/dashes between
   * groups, optional leading +) become a placeholder. Short numbers
   * (prices, counts, years) survive. */
  function redactDigits(text) {
    return String(text == null ? '' : text).replace(/\+?\d[\d\s-]{4,}\d/g, function (m) {
      var digits = m.replace(/\D/g, '');
      if (digits.length >= 6) return '[সংখ্যা গোপন]';
      return m;
    });
  }

  function hashString(str) {
    var h = 0x811c9dc5;
    var s = String(str);
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return ('0000000' + h.toString(16)).slice(-8);
  }

  function fingerprint(parts) {
    parts = parts || {};
    return hashString([
      parts.role || '', cleanText(parts.label || '', MAX_LABEL).toLowerCase(),
      parts.tag || '', parts.type || '', parts.href || '', parts.name || ''
    ].join('|'));
  }

  /* ---------- safety classification ---------- */

  var SECRET_LABEL_RE = /(password|passcode|one[- ]?time|otp|verification code|security code|cvv|cvc|card number|credit card|debit card|pin\b|পাসওয়ার্ড|যাচাইকরণ কোড|কার্ড নম্বর|গোপন কোড|ওটিপি)/i;
  var CAPTCHA_RE = /(recaptcha|hcaptcha|turnstile|captcha)/i;
  var PAYMENT_RE = /(checkout|payment|pay now|card number|পেমেন্ট|কার্ড নম্বর)/i;

  function isSecretElement(el) {
    if (!el) return false;
    var type = String(el.type || '').toLowerCase();
    var ac = String(el.autocomplete || '').toLowerCase();
    if (type === 'password') return true;
    if (/(current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp)/.test(ac)) return true;
    if (el.inputMode === 'numeric' && SECRET_LABEL_RE.test(el.label || '')) return true;
    if ((el.tag === 'input' || el.role === 'textbox' || el.role === 'searchbox') &&
        SECRET_LABEL_RE.test(el.label || '')) return true;
    return false;
  }

  function classifySafety(snapshot) {
    var reasons = [];
    var elements = (snapshot && snapshot.elements) || [];
    var i, el;
    for (i = 0; i < elements.length; i++) {
      el = elements[i];
      if (isSecretElement(el)) { reasons.push('secret-field'); break; }
    }
    var frames = (snapshot && snapshot.iframes) || [];
    for (i = 0; i < frames.length; i++) {
      if (CAPTCHA_RE.test(String(frames[i].src || '') + ' ' + String(frames[i].title || ''))) {
        reasons.push('captcha'); break;
      }
    }
    var hay = String((snapshot && snapshot.title) || '') + ' ' + String((snapshot && snapshot.url) || '');
    var hasCard = elements.some(function (e) {
      return /cc-number/.test(String(e.autocomplete || '')) || /card number|কার্ড নম্বর/i.test(e.label || '');
    });
    if (hasCard || (PAYMENT_RE.test(hay) && elements.some(function (e) { return isSecretElement(e); }))) {
      if (reasons.indexOf('payment') === -1) reasons.push('payment');
    }
    return { pause: reasons.length > 0, reasons: reasons };
  }

  var CONSEQUENTIAL_RE = /\b(send|post|publish|share|delete|remove|buy|pay|order|subscribe|transfer|confirm order|place order)\b/i;
  var CONSEQUENTIAL_BN = ['পাঠান', 'পোস্ট করুন', 'মুছুন', 'কিনুন', 'অর্ডার করুন', 'পেমেন্ট', 'প্রকাশ করুন', 'শেয়ার করুন', 'সাবস্ক্রাইব'];
  function isConsequentialLabel(label) {
    var t = String(label || '');
    if (CONSEQUENTIAL_RE.test(t)) return true;
    return CONSEQUENTIAL_BN.some(function (w) { return t.indexOf(w) !== -1; });
  }

  /* Per-origin permission mode: 'allow' | 'ask' (default) | 'block'. */
  function siteModeFor(modes, origin) {
    var m = modes && modes[origin];
    return (m === 'allow' || m === 'block' || m === 'ask') ? m : 'ask';
  }
  function originOf(url) {
    try { return new URL(url).origin; } catch (e) { return ''; }
  }

  /* ---------- snapshot formatting ---------- */

  function stateMarks(el) {
    var marks = [];
    if (el.disabled) marks.push('disabled');
    if (el.checked) marks.push('checked');
    if (el.selected) marks.push('selected');
    if (el.expanded === true) marks.push('expanded');
    if (el.expanded === false) marks.push('collapsed');
    if (el.focused) marks.push('focused');
    if (el.fold === 'below') marks.push('below-fold');
    if (el.fold === 'above') marks.push('above-fold');
    return marks.length ? ' (' + marks.join(',') + ')' : '';
  }

  function formatSnapshot(snapshot) {
    snapshot = snapshot || {};
    var elements = (snapshot.elements || []).slice(0, MAX_REFS);
    var lines = [];
    lines.push('URL: ' + (snapshot.url || ''));
    lines.push('Title: ' + cleanText(snapshot.title || '', 120));
    if (snapshot.dialog) lines.push('একটি ডায়ালগ খোলা আছে — শুধু ডায়ালগের উপাদান দেখানো হচ্ছে।');
    lines.push('Elements:');
    elements.forEach(function (el) {
      var line = '[' + el.ref + '] ' + (el.role || el.tag || 'element') +
        ' "' + redactDigits(cleanText(el.label || '', MAX_LABEL)) + '"' + stateMarks(el);
      if (el.secret) line += ' val=(hidden)';
      else if (el.value != null && el.value !== '') {
        line += ' val="' + redactDigits(cleanText(el.value, 40)) + '"';
      }
      if (el.href) line += ' -> ' + cleanText(el.href, 100);
      lines.push(line);
    });
    (snapshot.iframes || []).forEach(function (f) {
      lines.push('[iframe] ' + cleanText(f.title || f.src || 'embedded frame', 80) +
        (f.crossOrigin ? ' (cross-origin, ভেতরে যাওয়া যাবে না)' : ''));
    });
    var omitted = snapshot.omitted || 0;
    if ((snapshot.elements || []).length > MAX_REFS) omitted += (snapshot.elements.length - MAX_REFS);
    if (omitted > 0) lines.push('(' + omitted + 'টি উপাদান জায়গার অভাবে বাদ গেছে)');
    if (snapshot.excerpt) {
      lines.push('Page text: ' + redactDigits(cleanText(snapshot.excerpt, MAX_EXCERPT)));
    }
    return lines.join('\n');
  }

  /* ---------- action parsing / validation ---------- */

  var ACTION_TYPES = ['click', 'type', 'scroll', 'navigate', 'back', 'wait', 'done', 'ask'];

  function firstBalancedJson(text) {
    var start = text.indexOf('{');
    if (start === -1) return null;
    var depth = 0, inStr = false, esc = false;
    for (var i = start; i < text.length; i++) {
      var c = text[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
      } else if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) return text.slice(start, i + 1);
      }
    }
    return null;
  }

  function validateAction(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, error: 'not-object' };
    var a = String(obj.a || obj.action || '').toLowerCase().trim();
    if (ACTION_TYPES.indexOf(a) === -1) return { ok: false, error: 'bad-action:' + a };
    var out = { a: a };
    if (a === 'click' || a === 'type') {
      var ref = parseInt(obj.ref, 10);
      if (!isFinite(ref) || ref < 1) return { ok: false, error: 'bad-ref' };
      out.ref = ref;
    }
    if (a === 'type') {
      if (typeof obj.text !== 'string') return { ok: false, error: 'bad-text' };
      out.text = obj.text.slice(0, 2000);
      out.submit = !!obj.submit;
    }
    if (a === 'navigate') {
      var url = String(obj.url || '');
      if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'bad-url' };
      out.url = url;
    }
    if (a === 'scroll') {
      out.dir = (obj.dir === 'up') ? 'up' : 'down';
      if (obj.ref != null) {
        var r = parseInt(obj.ref, 10);
        if (isFinite(r) && r >= 1) out.ref = r;
      }
    }
    if (a === 'wait') {
      var ms = parseInt(obj.ms, 10);
      out.ms = isFinite(ms) ? Math.max(100, Math.min(5000, ms)) : 1000;
    }
    if (obj.note != null) out.note = cleanText(obj.note, 500);
    return { ok: true, action: out };
  }

  function parseAction(raw) {
    var text = String(raw == null ? '' : raw);
    text = text.replace(/<think>[\s\S]*?<\/think>/gi, ' ');
    text = text.replace(/```(?:json)?/gi, ' ');
    var json = firstBalancedJson(text);
    if (!json) return { ok: false, error: 'no-json' };
    var obj;
    try { obj = JSON.parse(json); } catch (e) { return { ok: false, error: 'json-parse' }; }
    return validateAction(obj);
  }

  function actionSignature(action) {
    if (!action) return '';
    return [action.a, action.ref || '', action.text || '', action.url || '', action.dir || ''].join('|');
  }

  function detectLoop(signatures) {
    if (!signatures || signatures.length < 3) return false;
    var last = signatures[signatures.length - 1];
    if (!last) return false;
    var count = 0;
    for (var i = signatures.length - 1; i >= 0; i--) {
      if (signatures[i] === last) count++; else break;
    }
    return count >= 3;
  }

  /* ---------- stale-ref revalidation decision ---------- */

  /*
   * expected: {ref, fingerprint, snapshotId}
   * current:  {snapshotId, connected, fingerprint, visible, disabled} | null
   * candidates: [{ref, fingerprint}] — live elements sharing the fingerprint
   * Returns {decision:'ok'|'remap'|'stale', ref?, reason?}
   */
  function decideRevalidation(expected, current, candidates) {
    if (!expected) return { decision: 'stale', reason: 'no-expected' };
    if (current && current.snapshotId === expected.snapshotId && current.connected &&
        current.fingerprint === expected.fingerprint) {
      if (!current.visible) return { decision: 'stale', reason: 'not-visible' };
      if (current.disabled) return { decision: 'stale', reason: 'disabled' };
      return { decision: 'ok', ref: expected.ref };
    }
    var matches = (candidates || []).filter(function (c) {
      return c.fingerprint === expected.fingerprint && c.visible !== false && !c.disabled;
    });
    if (matches.length === 1) return { decision: 'remap', ref: matches[0].ref };
    if (matches.length > 1) return { decision: 'stale', reason: 'ambiguous-remap' };
    return { decision: 'stale', reason: current && !current.connected ? 'disconnected' : 'fingerprint-mismatch' };
  }

  /* ---------- history ---------- */

  function trimHistory(steps, keep) {
    keep = keep == null ? 6 : keep;
    steps = steps || [];
    if (steps.length <= keep) return { recent: steps.slice(), collapsed: '' };
    var older = steps.slice(0, steps.length - keep);
    var collapsed = older.map(function (s, i) {
      return (i + 1) + '. ' + cleanText(s.summary || s.action || '', 80);
    }).join(' ');
    return { recent: steps.slice(steps.length - keep), collapsed: collapsed };
  }

  /* ---------- lanes / failover ---------- */

  function laneUsable(lane, now) {
    if (!lane || lane.enabled === false) return false;
    if (!lane.baseUrl || !lane.model || !lane.key) return false;
    if (lane.cooldownUntil && lane.cooldownUntil > now) return false;
    return true;
  }

  /* Ordered usable lanes starting after the preferred index, wrapping. */
  function laneOrder(lanes, now, preferredId) {
    lanes = lanes || [];
    now = now == null ? Date.now() : now;
    var start = 0;
    if (preferredId) {
      for (var i = 0; i < lanes.length; i++) if (lanes[i].id === preferredId) { start = i; break; }
    }
    var out = [];
    for (var k = 0; k < lanes.length; k++) {
      var lane = lanes[(start + k) % lanes.length];
      if (laneUsable(lane, now)) out.push(lane);
    }
    return out;
  }

  function cooldownForStatus(status) {
    if (status === 429) return 60 * 1000;
    if (status === 401 || status === 403) return 10 * 60 * 1000;
    if (status >= 500) return 30 * 1000;
    return 15 * 1000;
  }
  function shouldFailover(status) {
    return status === 429 || status === 401 || status === 403 || status >= 500 || status === 0;
  }

  function providerKind(lane) {
    var base = String((lane && lane.baseUrl) || '').toLowerCase();
    if (base.indexOf('generativelanguage.googleapis.com') !== -1) return 'gemini';
    if (base.indexOf('api.groq.com') !== -1) return 'groq';
    if (base.indexOf('openrouter.ai') !== -1) return 'openrouter';
    return 'custom';
  }

  function buildModelRequest(lane, messages, opts) {
    opts = opts || {};
    var base = String(lane.baseUrl || '').replace(/\/+$/, '');
    var body = {
      model: lane.model,
      messages: messages,
      temperature: 0.1,
      max_tokens: 320
    };
    if (opts.jsonMode !== false) body.response_format = { type: 'json_object' };
    var kind = providerKind(lane);
    if (kind === 'groq') body.reasoning_effort = 'none';
    else if (kind === 'openrouter') body.reasoning = { effort: 'none', exclude: true };
    /* Gemini via OpenAI-compat: thinking controls are not part of the
     * compat surface, so nothing extra is sent (best effort). */
    return { url: base + '/chat/completions', body: body, kind: kind };
  }

  function maskKey(key) {
    var k = String(key || '');
    if (!k) return '';
    if (k.length <= 4) return '••••';
    return '••••' + k.slice(-4);
  }

  /* ---------- prompt ---------- */

  function buildMessages(opts) {
    opts = opts || {};
    var trimmed = trimHistory(opts.history || [], 6);
    var historyText = '';
    if (trimmed.collapsed) historyText += 'আগের ধাপ (সংক্ষেপ): ' + trimmed.collapsed + '\n';
    trimmed.recent.forEach(function (s) {
      historyText += '- ' + cleanText(s.summary || '', 160) + '\n';
    });
    var system = [
      'তুমি একটি ব্রাউজার এজেন্ট। প্রতিটি ধাপে পেজের উপাদানের তালিকা পাবে, নম্বর দেওয়া [ref] সহ।',
      'উত্তরে ঠিক একটি JSON দাও, আর কিছু নয়। কোনো ব্যাখ্যা, markdown বা code fence নয়।',
      'সম্ভাব্য action: {"a":"click","ref":N} {"a":"type","ref":N,"text":"...","submit":true/false}',
      '{"a":"scroll","dir":"down"|"up"} {"a":"navigate","url":"https://..."} {"a":"back"}',
      '{"a":"wait","ms":1000} {"a":"done","note":"বাংলায় ফলাফল"} {"a":"ask","note":"বাংলায় প্রশ্ন"}',
      'নিয়ম: শুধু তালিকায় থাকা ref ব্যবহার করো। পাসওয়ার্ড/OTP/কার্ডের ঘরে কখনো লিখো না — দরকার হলে ask দাও।',
      'কাজ শেষ হলে done দাও বাংলায় note সহ। আটকে গেলে বা তথ্য লাগলে ask দাও বাংলায়।',
      'একই action বারবার ব্যর্থ হলে অন্য পথ নাও।'
    ].join('\n');
    var user = 'লক্ষ্য: ' + cleanText(opts.goal || '', 1000) + '\n' +
      (historyText ? 'ইতিহাস:\n' + historyText : '') +
      (opts.notice ? 'বিশেষ নোট: ' + cleanText(opts.notice, 300) + '\n' : '') +
      'বর্তমান পেজ:\n' + (opts.snapshotText || '') + '\nএকটি JSON action দাও।';
    return [
      { role: 'system', content: system },
      { role: 'user', content: user }
    ];
  }

  /* ---------- change classification ---------- */

  function classifyChange(before, after) {
    before = before || {}; after = after || {};
    if (after.error) return 'error';
    if (before.url && after.url && before.url !== after.url) return 'navigated';
    if (after.valueSet) return 'value_set';
    if (typeof before.scrollY === 'number' && typeof after.scrollY === 'number' &&
        Math.abs(after.scrollY - before.scrollY) > 4) return 'scrolled';
    if (before.domHash && after.domHash && before.domHash !== after.domHash) return 'changed';
    if (before.textHash && after.textHash && before.textHash !== after.textHash) return 'changed';
    return 'no_change';
  }

  /* ---------- visible cursor (pure helpers; DOM lives in content.js) ---------- */

  var CURSOR_MIN_MS = 300;
  var CURSOR_MAX_MS = 500;
  var CURSOR_IDLE_HIDE_MS = 2500;

  var CURSOR_LABELS = {
    hidden: '',
    moving: 'যাচ্ছে…',
    clicking: 'ক্লিক',
    typing: 'লিখছে…',
    waiting: 'অপেক্ষা…'
  };

  /* Glide time grows with distance but stays inside 300–500ms so a short
   * hop is still visible and a long one never feels slow. Reduced motion
   * (or a non-finite distance) means no glide at all. */
  function cursorDuration(distance, reducedMotion) {
    if (reducedMotion) return 0;
    var d = Number(distance);
    if (!isFinite(d) || d <= 0) return CURSOR_MIN_MS;
    return Math.round(Math.max(CURSOR_MIN_MS, Math.min(CURSOR_MAX_MS, CURSOR_MIN_MS + d * 0.35)));
  }

  function easeInOutCubic(t) {
    var x = Number(t);
    if (!isFinite(x)) return 0;
    x = Math.max(0, Math.min(1, x));
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  }

  function interpolatePoint(from, to, t) {
    var e = easeInOutCubic(t);
    return {
      x: from.x + (to.x - from.x) * e,
      y: from.y + (to.y - from.y) * e
    };
  }

  function pointDistance(a, b) {
    var dx = b.x - a.x, dy = b.y - a.y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  /* Cursor state machine. Events: move, arrive-click, arrive-type, wait,
   * idle, done, stop. Unknown events keep the current state. */
  function nextCursorState(current, event) {
    switch (event) {
      case 'move': return 'moving';
      case 'arrive-click': return 'clicking';
      case 'arrive-type': return 'typing';
      case 'wait': return 'waiting';
      case 'idle':
      case 'done':
      case 'stop': return 'hidden';
      default: return CURSOR_LABELS.hasOwnProperty(current) ? current : 'hidden';
    }
  }

  function cursorLabel(state) {
    return CURSOR_LABELS[state] || '';
  }

  function scrollBehavior(reducedMotion) {
    return reducedMotion ? 'auto' : 'smooth';
  }

  /* True when a node description belongs to our own cursor overlay, so
   * snapshots / occlusion checks can exclude it. Accepts a plain
   * {id, dataset} shape (unit-testable) as well as a DOM element. */
  function isCursorOverlayNode(node) {
    if (!node) return false;
    if (node.id === 'browser-agent-cursor-host') return true;
    var ds = node.dataset || {};
    return ds.browserAgentCursor === '1';
  }

  return {
    MAX_REFS: MAX_REFS, MAX_LABEL: MAX_LABEL, MAX_EXCERPT: MAX_EXCERPT,
    CURSOR_MIN_MS: CURSOR_MIN_MS, CURSOR_MAX_MS: CURSOR_MAX_MS,
    CURSOR_IDLE_HIDE_MS: CURSOR_IDLE_HIDE_MS, CURSOR_LABELS: CURSOR_LABELS,
    cursorDuration: cursorDuration, easeInOutCubic: easeInOutCubic,
    interpolatePoint: interpolatePoint, pointDistance: pointDistance,
    nextCursorState: nextCursorState, cursorLabel: cursorLabel,
    scrollBehavior: scrollBehavior, isCursorOverlayNode: isCursorOverlayNode,
    DEFAULT_MAX_STEPS: DEFAULT_MAX_STEPS, MIN_MAX_STEPS: MIN_MAX_STEPS,
    HARD_MAX_STEPS: HARD_MAX_STEPS, WALL_MS: WALL_MS,
    PRESETS: PRESETS,
    clampMaxSteps: clampMaxSteps, cleanText: cleanText, redactDigits: redactDigits,
    hashString: hashString, fingerprint: fingerprint,
    isSecretElement: isSecretElement, classifySafety: classifySafety,
    isConsequentialLabel: isConsequentialLabel,
    siteModeFor: siteModeFor, originOf: originOf,
    formatSnapshot: formatSnapshot,
    validateAction: validateAction, parseAction: parseAction,
    actionSignature: actionSignature, detectLoop: detectLoop,
    decideRevalidation: decideRevalidation,
    trimHistory: trimHistory,
    laneUsable: laneUsable, laneOrder: laneOrder,
    cooldownForStatus: cooldownForStatus, shouldFailover: shouldFailover,
    providerKind: providerKind, buildModelRequest: buildModelRequest,
    maskKey: maskKey, buildMessages: buildMessages,
    classifyChange: classifyChange
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Logic;
if (typeof globalThis !== 'undefined') globalThis.BrowserAgentLogic = Logic;
