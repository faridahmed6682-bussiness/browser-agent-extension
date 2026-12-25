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
  /* opts.secretContext: also hide short 4-5 digit codes (a PIN/OTP shown
   * next to a secret field). Without it short numbers (prices, years,
   * counts) survive. */
  function redactDigits(text, opts) {
    var min = opts && opts.secretContext ? 4 : 6;
    return String(text == null ? '' : text).replace(/\+?\d[\d\s-]{2,}\d/g, function (m) {
      var digits = m.replace(/\D/g, '');
      if (digits.length >= min) return '[সংখ্যা গোপন]';
      return m;
    });
  }

  var SECRET_CONTEXT_RE = /(otp|one[- ]?time|passcode|password|verification|\bcode\b|\bpin\b|cvv|cvc|কোড|পাসওয়ার্ড|গোপন)/i;

  /* Free text (goal, history, typed text, title): 6+ digit runs always;
   * a 4-5 digit run is hidden when a secret word sits near it, so a goal
   * like "code 4839 বসাও" cannot leak the code to the model. */
  function redactSensitiveText(text) {
    var t = redactDigits(text);
    /* secret word shortly before the number (no other digit between) */
    t = t.replace(/((?:otp|one[- ]?time|passcode|password|verification|\bcode\b|\bpin\b|cvv|cvc|কোড|পাসওয়ার্ড|গোপন)[^\d,;.]{0,25}?)(\d{4,5})\b/gi,
      '$1[সংখ্যা গোপন]');
    /* or shortly after it: "4839 is your code" */
    t = t.replace(/\b(\d{4,5})([^\d,;.]{0,20}?(?:otp|verification|\bcode\b|\bpin\b|কোড|গোপন))/gi,
      '[সংখ্যা গোপন]$2');
    return t;
  }

  /* URLs sent to the model: origin + path only. Query and fragment
   * (tokens, reset links, search terms in params) and any embedded
   * credentials are stripped; long digit runs in the path are redacted.
   * Relative hrefs get the same query/fragment stripping. */
  function redactUrl(url) {
    var raw = String(url == null ? '' : url).trim();
    if (!raw) return '';
    try {
      var u = new URL(raw);
      return redactDigits(u.origin + u.pathname);
    } catch (e) {
      return redactDigits(raw.split('#')[0].split('?')[0]);
    }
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
    /* Untruncated label + id + form context: two controls that merely
     * share a 60-char label prefix, or the same label in different
     * forms, must not share a fingerprint. */
    var form = parts.formContext || {};
    return hashString([
      parts.role || '', cleanText(parts.labelFull || parts.label || '').toLowerCase(),
      parts.tag || '', parts.type || '', parts.href || '', parts.name || '',
      parts.id || '', form.id || '', form.name || '',
      redactUrl(form.action || parts.formAction || '')
    ].join('|'));
  }

  /* ---------- safety classification ---------- */

  var SECRET_LABEL_RE = /(password|passcode|one[- ]?time|otp|verification code|security code|cvv|cvc|card number|credit card|debit card|pin\b|পাসওয়ার্ড|যাচাইকরণ কোড|কার্ড নম্বর|গোপন কোড|ওটিপি)/i;
  var CAPTCHA_RE = /(recaptcha|hcaptcha|turnstile|captcha)/i;
  var PAYMENT_RE = /(checkout|payment|pay now|card number|পেমেন্ট|কার্ড নম্বর)/i;

  /* Split an identifier into words: userPassword / user_password /
   * user-password -> "user password", so name/id signals match even
   * when the visible label says something innocent like "Enter". */
  function identWords(v) {
    return String(v == null ? '' : v)
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/[_\-./]+/g, ' ')
      .toLowerCase();
  }

  var SECRET_IDENT_RE = /\b(password|passwd|pwd|passcode|otp|totp|mfa|2fa|one time|verification|pin|cvv|cvc|card number|cc number|cc csc|secret|auth token|access token)\b/;
  var CODE_LABEL_RE = /(^|\s)(code|কোড)(\s|$)/i;
  var NON_SECRET_CODE_RE = /(coupon|promo|voucher|discount|referral|postal|zip|country|dial|area|কুপন|প্রোমো|ছাড়)/i;

  function isInputLike(el) {
    var tag = String(el.tag || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' ||
      el.role === 'textbox' || el.role === 'searchbox' || el.role === 'combobox';
  }

  /* Classify from EVERY signal, untruncated: type, autocomplete, name,
   * id, placeholder, visible label, aria label and form context. A
   * field named "otp" labelled "Enter code", named "password" labelled
   * "Enter", or labelled just "Code" is secret. Coupon/postal codes
   * are explicitly not secret unless a strong signal says otherwise. */
  function isSecretElement(el) {
    if (!el) return false;
    var type = String(el.type || '').toLowerCase();
    var ac = String(el.autocomplete || '').toLowerCase();
    if (type === 'password') return true;
    if (/(current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp|cc-type)/.test(ac)) return true;
    if (!isInputLike(el)) return false;
    var form = el.formContext || {};
    var ident = identWords([el.name, el.id, el.placeholder].join(' '));
    var label = [el.labelFull || el.label || '', el.ariaLabel || '', el.placeholder || ''].join(' ');
    var formText = identWords([form.id, form.name, form.label, form.action].join(' '));
    if (SECRET_IDENT_RE.test(ident)) return true;
    if (SECRET_LABEL_RE.test(label)) return true;
    var codey = CODE_LABEL_RE.test(label) || /\bcode\b/.test(ident);
    if (codey && !NON_SECRET_CODE_RE.test(label + ' ' + ident)) {
      /* "Code" alone, or a short numeric code box, is treated as OTP. */
      var maxLen = parseInt(el.maxLength, 10);
      if (String(el.inputMode || '').toLowerCase() === 'numeric' ||
          (isFinite(maxLen) && maxLen >= 4 && maxLen <= 8) ||
          /^\s*(enter\s+)?(the\s+)?(code|কোড)\s*[:：]?\s*$/i.test(String(el.labelFull || el.label || '')) ||
          /(otp|verif|login|sign in|auth)/.test(formText)) return true;
      if (/^\s*(enter\s+)?(the\s+)?(code|কোড)\b/i.test(String(el.labelFull || el.label || ''))) return true;
    }
    if (String(el.inputMode || '').toLowerCase() === 'numeric' &&
        SECRET_LABEL_RE.test(label + ' ' + ident)) return true;
    /* A text field inside a payment form asking for a card/security
     * value is secret even with a bland label. */
    if (/(checkout|payment|billing|card)/.test(formText) &&
        /(card|cvv|cvc|expir|security)/.test(label.toLowerCase() + ' ' + ident)) return true;
    return false;
  }

  /* Username/email in a login form: agent may not need it, but its
   * current value must never be sent to the model. */
  function isSensitiveValueElement(el) {
    if (!el) return false;
    if (isSecretElement(el)) return true;
    var ac = String(el.autocomplete || '').toLowerCase();
    if (/(username|email)/.test(ac)) {
      var form = el.formContext || {};
      if (/(login|sign in|signin|auth)/.test(identWords([form.id, form.name, form.label, form.action].join(' ')))) return true;
    }
    return false;
  }

  function classifySafety(snapshot) {
    var reasons = [];
    /* Safety scan is separate from the 100-ref display cap and from
     * dialog scoping: content.js fills safetyElements from the whole
     * document; fall back to elements for older snapshots/tests. */
    var elements = ((snapshot && snapshot.safetyElements) || [])
      .concat((snapshot && snapshot.elements) || []);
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
      return /cc-number|cc-csc/.test(String(e.autocomplete || '')) ||
        /card number|কার্ড নম্বর|cvv|cvc/i.test((e.labelFull || e.label || '') + ' ' + identWords(e.name));
    });
    if (hasCard || (PAYMENT_RE.test(hay) && elements.some(function (e) { return isSecretElement(e); }))) {
      if (reasons.indexOf('payment') === -1) reasons.push('payment');
    }
    return { pause: reasons.length > 0, reasons: reasons };
  }

  var CONSEQUENTIAL_RE = /\b(send|post|publish|share|delete|remove|buy|pay|order|subscribe|unsubscribe|transfer|submit|confirm|checkout|purchase|complete purchase|complete order|place order|confirm order|proceed|yes|agree|accept|save changes|sign up|register|log ?out|deactivate|close account)\b/i;
  var CONSEQUENTIAL_BN = ['পাঠান', 'পোস্ট করুন', 'মুছুন', 'মুছে ফেলুন', 'কিনুন', 'অর্ডার করুন', 'অর্ডার দিন',
    'পেমেন্ট', 'প্রকাশ করুন', 'শেয়ার করুন', 'সাবস্ক্রাইব', 'আনসাবস্ক্রাইব', 'নিশ্চিত করুন', 'সাবমিট করুন',
    'হ্যাঁ', 'এগিয়ে যান', 'সম্পন্ন করুন', 'টাকা পাঠান'];
  var PAYMENT_DELETE_RE = /\b(pay|payment|checkout|purchase|buy|order|delete|remove|unsubscribe|deactivate|close account)\b/i;
  var PAYMENT_DELETE_BN = ['পেমেন্ট', 'কিনুন', 'অর্ডার', 'মুছুন', 'মুছে ফেলুন', 'আনসাবস্ক্রাইব'];

  function labelTextOf(elOrLabel) {
    if (elOrLabel && typeof elOrLabel === 'object') {
      return [elOrLabel.labelFull || elOrLabel.label || '', elOrLabel.ariaLabel || ''].join(' ');
    }
    return String(elOrLabel || '');
  }
  function isConsequentialLabel(label) {
    var t = labelTextOf(label);
    if (CONSEQUENTIAL_RE.test(t)) return true;
    return CONSEQUENTIAL_BN.some(function (w) { return t.indexOf(w) !== -1; });
  }
  function isPaymentOrDeleteLabel(label) {
    var t = labelTextOf(label);
    if (PAYMENT_DELETE_RE.test(t)) return true;
    return PAYMENT_DELETE_BN.some(function (w) { return t.indexOf(w) !== -1; });
  }

  /* Consequential = recognised label OR structural signal: a submit
   * control, a form whose action/method implies a state change to a
   * consequential endpoint, or an href to checkout/delete/etc. */
  function isConsequentialElement(el) {
    if (!el) return false;
    if (isConsequentialLabel(el)) return true;
    var type = String(el.type || '').toLowerCase();
    var form = el.formContext || {};
    var formText = identWords([form.id, form.name, form.label, form.action || el.formAction].join(' '));
    if (type === 'submit' || type === 'image') {
      /* A bare submit in a search form is routine; a submit anywhere
       * else (or with a consequential form context) needs a card. */
      if (!/(search|খুঁজুন)/.test(formText + ' ' + labelTextOf(el).toLowerCase())) return true;
    }
    if (/(checkout|payment|purchase|order|delete|remove|unsubscribe|transfer|subscribe)/.test(formText)) return true;
    var href = String(el.href || '').toLowerCase();
    if (/(checkout|\/pay\b|purchase|place-order|delete|remove|unsubscribe|deactivate)/.test(href)) return true;
    return false;
  }
  function isPaymentOrDeleteElement(el) {
    if (!el) return false;
    if (isPaymentOrDeleteLabel(el)) return true;
    var form = el.formContext || {};
    var formText = identWords([form.id, form.name, form.label, form.action || el.formAction].join(' '));
    if (/(checkout|payment|purchase|delete|remove|unsubscribe)/.test(formText)) return true;
    return /(checkout|purchase|delete|remove|unsubscribe)/.test(String(el.href || '').toLowerCase());
  }

  /* One decision point for click/type/navigate.
   * Returns {confirm:boolean, blocked?:string, reason:string}.
   * Allow mode still confirms payment/delete; Block origin (current or
   * navigate destination) always blocks; navigate confirms on
   * cross-origin, private/LAN, credential-bearing or http targets. */
  function confirmationDecision(opts) {
    opts = opts || {};
    var action = opts.action || {};
    var mode = opts.mode || 'ask';
    if (action.a === 'navigate') {
      var risk = navigateRisk(action.url, opts.origin, opts.siteModes);
      if (risk.blocked) return { confirm: false, blocked: risk.blocked, reason: risk.reason };
      if (risk.confirm) return { confirm: true, reason: risk.reason };
      return { confirm: false, reason: 'same-origin' };
    }
    var target = opts.target || null;
    var acts = action.a === 'click' || (action.a === 'type' && action.submit);
    if (!acts || !target) return { confirm: false, reason: 'routine' };
    if (action.a === 'type' && action.submit) {
      /* Enter in a form can submit it: consequential when the field's
       * form is consequential or the field itself is labelled so. */
      var form = target.formContext || {};
      var formText = identWords([form.id, form.name, form.label, form.action || target.formAction].join(' '));
      var submitRisk = isConsequentialElement(target) ||
        /(checkout|payment|purchase|order|delete|send|post|publish|subscribe|transfer|confirm)/.test(formText);
      if (!submitRisk) return { confirm: false, reason: 'routine-submit' };
      if (mode === 'allow' && !isPaymentOrDeleteElement(target)) {
        return { confirm: false, reason: 'allow-mode' };
      }
      return { confirm: true, reason: 'submit-consequential' };
    }
    if (!isConsequentialElement(target)) return { confirm: false, reason: 'routine' };
    if (mode === 'allow' && !isPaymentOrDeleteElement(target)) {
      return { confirm: false, reason: 'allow-mode' };
    }
    return { confirm: true, reason: isPaymentOrDeleteElement(target) ? 'payment-or-delete' : 'consequential' };
  }

  function isPrivateHost(hostname) {
    var h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.lan') || h === '::1') return true;
    if (/^(fc|fd|fe8|fe9|fea|feb)/.test(h) && h.indexOf(':') !== -1) return true;
    var m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
    if (!m) return false;
    var a = +m[1], b = +m[2];
    return a === 10 || a === 127 || a === 0 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127);
  }

  function navigateRisk(url, currentOrigin, siteModes) {
    var u;
    try { u = new URL(String(url || '')); } catch (e) {
      return { blocked: 'bad-url', confirm: false, reason: 'bad-url' };
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      return { blocked: 'bad-scheme', confirm: false, reason: 'bad-scheme' };
    }
    if (siteModeFor(siteModes, u.origin) === 'block') {
      return { blocked: 'block-origin', confirm: false, reason: 'block-origin' };
    }
    if (u.username || u.password) return { confirm: true, reason: 'credential-url' };
    if (isPrivateHost(u.hostname)) return { confirm: true, reason: 'private-host' };
    if (currentOrigin && u.origin !== currentOrigin) return { confirm: true, reason: 'cross-origin' };
    if (u.protocol === 'http:') return { confirm: true, reason: 'http' };
    return { confirm: false, reason: 'same-origin' };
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
    var secretContext = elements.some(function (e) { return e.secret || isSecretElement(e); }) ||
      ((snapshot.safetyElements || []).some(function (e) { return isSecretElement(e); }));
    var lines = [];
    lines.push('URL: ' + redactUrl(snapshot.url || ''));
    lines.push('Title: ' + redactSensitiveText(redactDigits(cleanText(snapshot.title || '', 120), { secretContext: secretContext })));
    if (snapshot.dialog) lines.push('একটি ডায়ালগ খোলা আছে — শুধু ডায়ালগের উপাদান দেখানো হচ্ছে।');
    lines.push('Elements:');
    elements.forEach(function (el) {
      var line = '[' + el.ref + '] ' + (el.role || el.tag || 'element') +
        ' "' + redactDigits(cleanText(el.label || '', MAX_LABEL), { secretContext: secretContext }) + '"' + stateMarks(el);
      if (el.secret || el.sensitiveValue) line += ' val=(hidden)';
      else if (el.value != null && el.value !== '') {
        line += ' val="' + redactDigits(cleanText(el.value, 40), { secretContext: secretContext }) + '"';
      }
      if (el.options && el.options.length) {
        line += ' options=[' + el.options.slice(0, 20).map(function (o) {
          return '"' + redactDigits(cleanText(o.label != null ? o.label : o, 40),
            { secretContext: secretContext }) + '"' + (o.selected ? '*' : '');
        }).join(', ') + ']';
      }
      if (el.href) line += ' -> ' + cleanText(redactUrl(el.href), 100);
      lines.push(line);
    });
    (snapshot.iframes || []).forEach(function (f) {
      lines.push('[iframe] ' + redactDigits(cleanText(f.title || redactUrl(f.src || '') || 'embedded frame', 80),
        { secretContext: secretContext }) +
        (f.crossOrigin ? ' (cross-origin, ভেতরে যাওয়া যাবে না)' : ''));
    });
    var omitted = snapshot.omitted || 0;
    if ((snapshot.elements || []).length > MAX_REFS) omitted += (snapshot.elements.length - MAX_REFS);
    if (omitted > 0) lines.push('(' + omitted + 'টি উপাদান জায়গার অভাবে বাদ গেছে)');
    if (snapshot.excerpt) {
      lines.push('Page text: ' + redactSensitiveText(redactDigits(cleanText(snapshot.excerpt, MAX_EXCERPT),
        { secretContext: secretContext })));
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
   * ANY mismatch (snapshot id, fingerprint, disconnected, hidden,
   * disabled) is stale: the panel re-snapshots and the model decides
   * again. There is deliberately NO remap-to-a-lookalike path — a
   * unique fingerprint match elsewhere on the page is not proof it is
   * the same control the user/model saw.
   */
  function decideRevalidation(expected, current) {
    if (!expected) return { decision: 'stale', reason: 'no-expected' };
    if (!current || !current.connected) return { decision: 'stale', reason: 'disconnected' };
    if (current.snapshotId !== expected.snapshotId) {
      return { decision: 'stale', reason: 'snapshot-mismatch' };
    }
    if (current.fingerprint !== expected.fingerprint) {
      return { decision: 'stale', reason: 'fingerprint-mismatch' };
    }
    if (!current.visible) return { decision: 'stale', reason: 'not-visible' };
    if (current.disabled) return { decision: 'stale', reason: 'disabled' };
    if (current.occluded) return { decision: 'stale', reason: 'occluded' };
    return { decision: 'ok', ref: expected.ref };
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

  /* Base URL is the API ROOT (the panel appends /chat/completions).
   * HTTPS only; plain http is allowed solely for an explicit localhost
   * dev endpoint. Credentials/query/fragment in the base are refused. */
  function validateBaseUrl(url) {
    var raw = String(url == null ? '' : url).trim();
    if (!raw) return { ok: false, error: 'empty' };
    var u;
    try { u = new URL(raw); } catch (e) { return { ok: false, error: 'bad-url' }; }
    if (u.username || u.password) return { ok: false, error: 'credentials-in-url' };
    if (u.search || u.hash) return { ok: false, error: 'query-or-fragment' };
    if (u.protocol === 'https:') return { ok: true, origin: u.origin };
    if (u.protocol === 'http:' &&
        (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]' || u.hostname === '::1')) {
      return { ok: true, origin: u.origin, localhostDev: true };
    }
    return { ok: false, error: 'https-required' };
  }

  /* A key is bound to the origin it was entered for. Changing the
   * preset or the base origin clears the key (unless a NEW key was
   * typed in the same edit, which then binds to the new origin), so a
   * Gemini key can never be sent to a different provider by accident. */
  function applyPresetToLane(lane, preset) {
    lane = lane || {}; preset = preset || {};
    var oldOrigin = originOf(lane.baseUrl || '');
    var newOrigin = originOf(preset.baseUrl || '');
    var out = {
      id: lane.id, name: preset.name || lane.name || '',
      baseUrl: preset.baseUrl || '', model: preset.model || '',
      key: lane.key || '', keyOrigin: lane.keyOrigin || oldOrigin,
      enabled: lane.enabled !== false, cooldownUntil: lane.cooldownUntil || 0
    };
    if (out.key && newOrigin !== out.keyOrigin) { out.key = ''; out.keyOrigin = ''; }
    return out;
  }
  function bindLaneKey(prev, next) {
    prev = prev || {}; next = next || {};
    var out = {
      id: next.id || prev.id, name: next.name || '', baseUrl: next.baseUrl || '',
      model: next.model || '', key: next.key || '',
      enabled: next.enabled !== false, cooldownUntil: next.cooldownUntil || 0,
      keyOrigin: ''
    };
    var newOrigin = originOf(out.baseUrl);
    if (!out.key) return out;
    if (prev.key && out.key === prev.key) {
      var bound = prev.keyOrigin || originOf(prev.baseUrl || '');
      if (bound && bound !== newOrigin) { out.key = ''; return out; }
      out.keyOrigin = bound || newOrigin;
    } else {
      out.keyOrigin = newOrigin; /* freshly typed key binds to this origin */
    }
    return out;
  }

  /* Cooldown is keyed by lane identity (id + origin + model), never by
   * list index, so deleting/reordering lanes cannot move a cooldown
   * onto a different provider. */
  function laneIdentity(lane) {
    lane = lane || {};
    return [lane.id || '', originOf(lane.baseUrl || ''), lane.model || ''].join('|');
  }
  function applyCooldown(cooldowns, lane, status, now) {
    cooldowns = cooldowns || {};
    cooldowns[laneIdentity(lane)] = (now == null ? Date.now() : now) + cooldownForStatus(status);
    return cooldowns;
  }

  function laneUsable(lane, now, cooldowns) {
    if (!lane || lane.enabled === false) return false;
    if (!lane.baseUrl || !lane.model || !lane.key) return false;
    if (!validateBaseUrl(lane.baseUrl).ok) return false;
    if (lane.keyOrigin && lane.keyOrigin !== originOf(lane.baseUrl)) return false;
    now = now == null ? Date.now() : now;
    if (lane.cooldownUntil && lane.cooldownUntil > now) return false;
    if (cooldowns && cooldowns[laneIdentity(lane)] > now) return false;
    return true;
  }

  /* Ordered usable lanes starting after the preferred index, wrapping. */
  function laneOrder(lanes, now, preferredId, cooldowns) {
    lanes = lanes || [];
    now = now == null ? Date.now() : now;
    var start = 0;
    if (preferredId) {
      for (var i = 0; i < lanes.length; i++) if (lanes[i].id === preferredId) { start = i; break; }
    }
    var out = [];
    for (var k = 0; k < lanes.length; k++) {
      var lane = lanes[(start + k) % lanes.length];
      if (laneUsable(lane, now, cooldowns)) out.push(lane);
    }
    return out;
  }

  function cooldownForStatus(status) {
    if (status === 429) return 60 * 1000;
    if (status === 401 || status === 403) return 10 * 60 * 1000;
    if (status >= 500) return 30 * 1000;
    if (status === 400 || status === 404 || status === 422) return 30 * 1000;
    return 15 * 1000;
  }
  /* 400/404/422 are lane errors too (wrong model, unsupported param,
   * bad request shape for THIS provider): after the one param-drop
   * retry for 400, fail over to the next lane instead of dying. */
  function shouldFailover(status) {
    return status === 429 || status === 401 || status === 403 || status >= 500 ||
      status === 0 || status === 400 || status === 404 || status === 422 || status === 408;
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
    if (trimmed.collapsed) historyText += 'আগের ধাপ (সংক্ষেপ): ' + redactSensitiveText(trimmed.collapsed) + '\n';
    trimmed.recent.forEach(function (s) {
      historyText += '- ' + redactSensitiveText(cleanText(s.summary || '', 160)) + '\n';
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
    var user = 'লক্ষ্য: ' + redactSensitiveText(cleanText(opts.goal || '', 1000)) + '\n' +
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

  /* ---------- hard limits ---------- */

  function remainingMs(deadline, now) {
    if (!deadline) return WALL_MS;
    return Math.max(0, deadline - (now == null ? Date.now() : now));
  }
  /* A model call may never outlive the run deadline. */
  function modelTimeoutMs(deadline, now, capMs) {
    var cap = capMs || 20000;
    return Math.max(0, Math.min(cap, remainingMs(deadline, now)));
  }

  /* ---------- pinned-tab choice (Firefox Android has no lastAccessed) ---------- */

  function isWebTab(tab) {
    return !!tab && /^https?:\/\//.test(tab.url || '');
  }
  /* captured: tab from the action click that opened the panel.
   * activatedIds: most-recent-first tab ids tracked from onActivated.
   * tabs: current tabs. panelTabId: our own panel-as-tab (excluded).
   * Returns {tab, source:'captured'|'activated'|'active'|'fallback'|null}.
   * 'fallback' means guessed — the panel must show origin/title and ask
   * before starting. lastAccessed is never consulted. */
  function choosePinnedTab(opts) {
    opts = opts || {};
    var tabs = (opts.tabs || []).filter(function (t) {
      return isWebTab(t) && t.id !== opts.panelTabId;
    });
    var byId = {};
    tabs.forEach(function (t) { byId[t.id] = t; });
    if (opts.captured && byId[opts.captured.id]) {
      return { tab: byId[opts.captured.id], source: 'captured' };
    }
    var ids = opts.activatedIds || [];
    for (var i = 0; i < ids.length; i++) {
      if (byId[ids[i]]) return { tab: byId[ids[i]], source: 'activated' };
    }
    var active = tabs.find(function (t) { return t.active; });
    if (active) return { tab: active, source: 'active' };
    if (tabs.length === 1) return { tab: tabs[0], source: 'fallback' };
    if (tabs.length) return { tab: tabs[0], source: 'fallback' };
    return { tab: null, source: null };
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

  /* Numbered badges (Vimium-style): which snapshot elements get a
   * badge, and where. Only elements whose top-left is inside the
   * viewport, capped, in ref order. Pure so it is unit-testable;
   * drawing lives in content.js inside the cursor shadow overlay. */
  function badgePositions(elements, viewport, cap) {
    var vw = (viewport && viewport.width) || 0;
    var vh = (viewport && viewport.height) || 0;
    var limit = cap || MAX_REFS;
    var out = [];
    (elements || []).forEach(function (el) {
      if (out.length >= limit || !el || !el.rect) return;
      var r = el.rect;
      if (r.left < 0 || r.top < 0 || r.left >= vw || r.top >= vh) return;
      if (r.width === 0 && r.height === 0) return;
      out.push({ ref: el.ref, x: Math.round(r.left), y: Math.round(r.top) });
    });
    return out;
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
    badgePositions: badgePositions,
    DEFAULT_MAX_STEPS: DEFAULT_MAX_STEPS, MIN_MAX_STEPS: MIN_MAX_STEPS,
    HARD_MAX_STEPS: HARD_MAX_STEPS, WALL_MS: WALL_MS,
    PRESETS: PRESETS,
    clampMaxSteps: clampMaxSteps, cleanText: cleanText, redactDigits: redactDigits,
    redactSensitiveText: redactSensitiveText, redactUrl: redactUrl,
    hashString: hashString, fingerprint: fingerprint,
    isSecretElement: isSecretElement, isSensitiveValueElement: isSensitiveValueElement,
    classifySafety: classifySafety,
    isConsequentialLabel: isConsequentialLabel,
    isConsequentialElement: isConsequentialElement,
    isPaymentOrDeleteLabel: isPaymentOrDeleteLabel,
    isPaymentOrDeleteElement: isPaymentOrDeleteElement,
    confirmationDecision: confirmationDecision,
    isPrivateHost: isPrivateHost, navigateRisk: navigateRisk,
    siteModeFor: siteModeFor, originOf: originOf,
    formatSnapshot: formatSnapshot,
    validateAction: validateAction, parseAction: parseAction,
    actionSignature: actionSignature, detectLoop: detectLoop,
    decideRevalidation: decideRevalidation,
    trimHistory: trimHistory,
    validateBaseUrl: validateBaseUrl, applyPresetToLane: applyPresetToLane,
    bindLaneKey: bindLaneKey, laneIdentity: laneIdentity, applyCooldown: applyCooldown,
    remainingMs: remainingMs, modelTimeoutMs: modelTimeoutMs,
    isWebTab: isWebTab, choosePinnedTab: choosePinnedTab,
    laneUsable: laneUsable, laneOrder: laneOrder,
    cooldownForStatus: cooldownForStatus, shouldFailover: shouldFailover,
    providerKind: providerKind, buildModelRequest: buildModelRequest,
    maskKey: maskKey, buildMessages: buildMessages,
    classifyChange: classifyChange
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Logic;
if (typeof globalThis !== 'undefined') globalThis.BrowserAgentLogic = Logic;
