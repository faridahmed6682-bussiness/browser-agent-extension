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
   * sent to a model. ASCII and Bengali digits both count; separators
   * may be spaces, dashes or dots (dotted card numbers, split codes
   * like 48-39). Runs of 6+ digits become a placeholder; short
   * numbers (prices, counts, years) survive. */
  /* ASCII + Bengali + Arabic-Indic + Extended Arabic-Indic +
   * Devanagari + fullwidth digits, plus mathematical digits
   * (U+1D7CE-U+1D7FF: bold / double-struck / sans / sans-bold /
   * monospace, all surrogate pair D835 DFCE-DFFF). */
  var DIGIT_CHARS = '0-9\u09E6-\u09EF\u0660-\u0669\u06F0-\u06F9\u0966-\u096F\uFF10-\uFF19';
  var DIGIT_UNIT_SRC = '(?:[' + DIGIT_CHARS + ']|\\uD835[\\uDFCE-\\uDFFF])';
  var DIGIT_RE = new RegExp(DIGIT_UNIT_SRC, 'g');
  function digitCount(m) {
    var n = String(m).match(DIGIT_RE);
    return n ? n.length : 0;
  }
  /* A digit sequence, possibly split to evade redaction: spaces
   * (incl. NBSP / narrow NBSP / thin space), dots, dashes, slashes,
   * zero-width characters, or bracketed digits like [4][8][3][9] /
   * (4)(8)(3)(9). Underscore/colon/pipe/comma splits (48_39, 48:39,
   * 48|39, 48,39) count only in a secret context / next to a secret
   * word, so an ordinary time (12:30), price (1,000) or identifier
   * survives elsewhere. */
  function digitSeqSrc(secretSplit) {
    var bracketSep = '\\]\\s*\\[|\\)\\s*\\(';
    /* Secret context only: spaces may surround the separator, so a
     * split code written "48 - 39" / "48 ; 39" / "48 — 39" is one
     * sequence. Without a secret context the spaced forms stay
     * ordinary arithmetic / ranges and survive. */
    var sep = secretSplit
      ? '(?:\\s*[-_\\/|:,;~*#+=.]\\s*|\\s*\\u2013\\s*|\\s*\\u2014\\s*|[ \\u00A0\\u202F\\u2009\\u200B\\u200C\\u200D\\uFEFF\\u2060]|' + bracketSep + ')'
      : '(?:[ .\\/\\-]|\\u2013|\\u2014|\\u00A0|\\u202F|\\u2009|\\u200B|\\u200C|\\u200D|\\uFEFF|\\u2060|' + bracketSep + ')';
    return '\\+?[\\[(]?' + DIGIT_UNIT_SRC + '(?:' + sep + '?' + DIGIT_UNIT_SRC + ')*[\\])]?';
  }
  /* opts.secretContext: also hide short 4-5 digit codes (a PIN/OTP shown
   * next to a secret field). Without it short numbers survive. */
  function redactDigits(text, opts) {
    var secret = !!(opts && opts.secretContext);
    var min = secret ? 4 : 6;
    return String(text == null ? '' : text).replace(
      new RegExp(digitSeqSrc(secret), 'g'),
      function (m) {
        return digitCount(m) >= min ? '[সংখ্যা গোপন]' : m;
      });
  }

  var SECRET_WORD_SRC = '(?:otp|totp|2fa|one[- ]?time|passcode|password|passphrase|passwd|\\bpwd\\b|verification|verify[- ]?(?:(?:your|the)[- ]?)?(?:code|number|no\\.?|pin)|(?:enter|confirm(?:ation)?)[- ]?(?:(?:your|the)[- ]?)?code|recovery(?: code)?|(?:auth|security|backup|secret)[- ]?code|api[ _-]?(?:key|token)|access token|\\btoken\\b|\\bcode\\b|\\bpin\\b|mpin|cvv|cvc|কোড|পাসওয়ার্ড|ওটিপি|গোপন নম্বর|গোপন|পিন|টোকেন)';
  var SECRET_CONTEXT_RE = new RegExp(SECRET_WORD_SRC, 'i');

  /* Free text (goal, history, typed text, title): 6+ digit runs always;
   * a 4-5 digit run (incl. split 48-39 and Bengali digits) is hidden
   * when a secret word sits near it, so a goal naming a code cannot
   * leak the code to the model. */
  /* Emails and key-shaped strings never reach the model, wherever
   * they appear (goal, excerpt, label, typed text, history). */
  function redactKeyShaped(text) {
    var t = String(text == null ? '' : text);
    t = t.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[ইমেইল গোপন]');
    t = t.replace(/\bBearer\s+[A-Za-z0-9._~+\/-]{8,}=*/gi, 'Bearer [গোপন]');
    t = t.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g, '[গোপন]');
    t = t.replace(/\b(?:sk|gsk|ghp|gho|ghu|ghs|ghr|github_pat|AIza|xox[baprs]|AKIA|ASIA)[A-Za-z0-9_-]{8,}\b/g, '[গোপন]');
    /* Stated secret, every punctuation form: "password: X",
     * "pwd=X", "password => X", "password :> X", "password :-> X",
     * "password :: X", "password := X", bare "password -> X" /
     * "password > X", dash "password - X" (em/en too), and stated
     * in words "my password is X" / "password is: / is - / is -> X".
     * Words cover cvv/cvc/totp/2fa and auth/security/backup/secret
     * code, one-time, enter/confirm code. Quoted values are taken
     * whole. A space must touch a dash, so the compound
     * "password-protected" survives; stopwords keep ordinary
     * sentences ("password is required", "password - required",
     * "token: expired") intact. */
    var statedStop = { required: 1, incorrect: 1, wrong: 1, invalid: 1,
      empty: 1, missing: 1, too: 1, not: 1, a: 1, an: 1, the: 1, is: 1,
      was: 1, has: 1, have: 1, must: 1, should: 1, cannot: 1, can: 1,
      will: 1, expired: 1, changed: 1, reset: 1, same: 1, different: 1,
      weak: 1, strong: 1, hidden: 1, visible: 1, set: 1, saved: 1,
      protected: 1, change: 1, manager: 1, settings: 1, page: 1,
      field: 1, input: 1, 'দরকার': 1, 'প্রয়োজন': 1, 'ভুল': 1 };
    var statedWord = '(?:api[ _-]?key|api[ _-]?token|access[ _-]?token|' +
      'auth[ _-]?token|(?:auth|security|backup|secret)[ _-]?code|' +
      'secret[ _-]?key|private[ _-]?key|token|secret|password|' +
      'passwd|pwd|passcode|passphrase|' +
      '(?:pin|mpin|otp|totp|2fa|tfa|cvv|cvc)(?:[ _-]?code)?|' +
      'verification(?:[ _-]?(?:code|number|pin))?|' +
      'verify[ _-]?(?:(?:your|the)[ _-]?)?(?:code|number|pin)|' +
      '(?:enter|confirm(?:ation)?)[ _-]?(?:(?:your|the)[ _-]?)?code|' +
      'recovery(?:[ _-]?code)?|' +
      'one[ _-]?time(?:[ _-]?(?:code|password|pin))?)';
    var statedPunct = '(?:=>|:->|:>|::|:=|->|>|[:：=])';
    var statedValue = '(?:"([^"]+)"|\'([^\']+)\'|(\\S+))';
    var statedRe = new RegExp('\\b(' + statedWord + ')(?:' +
      '\\s+(?:is|was)\\b\\s*(?:' + statedPunct + '|[-–—])?\\s*|' +
      '\\s*' + statedPunct + '\\s*|' +
      '\\s+[-–—]\\s*|\\s*[-–—]\\s+)' + statedValue, 'gi');
    t = t.replace(statedRe, function (m, word, dq, sq, bare) {
      var v = dq || sq || bare || '';
      var clean = v.replace(/[.,;!?]+$/, '').toLowerCase();
      if (!dq && !sq && statedStop[clean]) return m;
      return word + ' [গোপন]';
    });
    /* Bengali stated secret, same punctuation set, with or without
     * হলো/হচ্ছে/is: "পাসওয়ার্ড হলো X", "পাসওয়ার্ড: X", "টোকেন: X",
     * "পিন - X", "ওটিপি: X", "গোপন নম্বর: X", "পাসওয়ার্ড -> X",
     * "পাসওয়ার্ড => X", "পাসওয়ার্ড > X". */
    var statedBnRe = new RegExp(
      '(পাসওয়ার্ড|ওটিপি|পিন|কোড|টোকেন|গোপন নম্বর|গোপন কোড|গোপন|' +
      'যাচাইকরণ কোড|নিরাপত্তা কোড)(?:' +
      '\\s*(?:হলো|হচ্ছে)\\s*(?:' + statedPunct + '|[-–—])?\\s*|' +
      '\\s*is\\b\\s*(?:' + statedPunct + '|[-–—])?\\s*|' +
      '\\s*' + statedPunct + '\\s*|\\s*[-–—]\\s*)' + statedValue, 'g');
    t = t.replace(statedBnRe, function (m, word, dq, sq, bare) {
      var v = dq || sq || bare || '';
      var clean = v.replace(/[.,;!?]+$/, '').toLowerCase();
      if (!dq && !sq && statedStop[clean]) return m;
      return word + ' [গোপন]';
    });
    t = t.replace(/\b[A-Za-z0-9_-]{40,}\b/g, function (m) {
      return /[A-Za-z]/.test(m) && /[0-9]/.test(m) ? '[গোপন]' : m;
    });
    return t;
  }
  function redactSensitiveText(text) {
    var t = redactKeyShaped(redactDigits(text));
    /* Split codes next to a secret word: 48-39, 48/39, 4.8.3.9,
     * 4 8 3 9, 48_39, 48:39, [4][8][3][9], zero-width splits,
     * Bengali/Arabic-Indic/Devanagari/fullwidth digits alike. */
    var num = '(' + digitSeqSrc(true) + ')';
    t = t.replace(new RegExp('(' + SECRET_WORD_SRC + '[^' + DIGIT_CHARS + ',;.]{0,25}?)' + num +
      '(?![' + DIGIT_CHARS + '])', 'gi'),
      function (m, pre, n) { return digitCount(n) >= 4 ? pre + '[সংখ্যা গোপন]' : m; });
    t = t.replace(new RegExp('(?<![' + DIGIT_CHARS + '])' + num +
      '([^' + DIGIT_CHARS + ',;.]{0,20}?' + SECRET_WORD_SRC + ')', 'gi'),
      function (m, n, post) { return digitCount(n) >= 4 ? '[সংখ্যা গোপন]' + post : m; });
    return t;
  }
  function hasSensitiveText(text) {
    var t = String(text == null ? '' : text);
    return redactSensitiveText(t) !== t || SECRET_CONTEXT_RE.test(t);
  }

  var SENSITIVE_PATH_SEG = /^(otp|code|pin|verify|verification|reset|token|password|passwd|auth|session|secret|key|confirm|magic|invite|recovery|callback|pay|payment|checkout|delete|remove|transfer|withdraw|donate|subscribe|unsubscribe|deactivate)$/i;
  /* Compound segments count too: reset-password, otp-verify,
   * password-reset, auth-callback, verify-email, magic-link. */
  function isSensitiveSegment(seg) {
    var decoded = String(seg || '');
    try { decoded = decodeURIComponent(decoded); } catch (e) {}
    var tokens = decoded.toLowerCase().split(/[-_.]+/);
    if (tokens.some(function (t) { return SENSITIVE_PATH_SEG.test(t); })) return true;
    var compact = decoded.toLowerCase().replace(/[^a-z0-9]/g, '');
    return /(resetpassword|passwordreset|otpverify|verifyotp|magiclink|accesstoken|authtoken|recoverycode)/.test(compact);
  }
  function isTokenSegment(seg) {
    var decoded = String(seg || '');
    try { decoded = decodeURIComponent(decoded); } catch (e) {}
    return /@/.test(decoded) ||
      /^eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}$/.test(decoded) ||
      /^[0-9a-f]{16,}$/i.test(decoded) ||
      (/^[A-Za-z0-9_-]{20,}$/.test(decoded) && /[A-Za-z]/.test(decoded) && /[0-9]/.test(decoded)) ||
      redactKeyShaped(decoded) !== decoded;
  }
  /* URLs sent to the model: origin + path only. Query/fragment and
   * embedded credentials are stripped; sensitive path segments
   * (/otp/4839, /reset/<token>, /users/<email>) and long token-like
   * segments are redacted. Non-http schemes never leak their payload:
   * mailto:/tel:/javascript:/data: become scheme placeholders. */
  /* Browsers strip tab/CR/LF inside URLs, so java\tscript: IS a
   * javascript: URL. Normalise before any scheme decision. */
  function schemeOf(raw) {
    var norm = String(raw == null ? '' : raw).replace(/[\t\r\n]/g, '')
      .replace(/^[\u0000-\u0020]+/, '');
    var m = norm.match(/^([a-z][a-z0-9+.-]*):/i);
    return m ? m[1].toLowerCase() : '';
  }
  function redactUrl(url) {
    var raw = String(url == null ? '' : url).trim();
    var sch0 = schemeOf(raw);
    if (sch0 && sch0 !== 'http' && sch0 !== 'https') return sch0 + ':[hidden]';
    if (!raw) return '';
    var scheme = raw.match(/^([a-z][a-z0-9+.-]*):/i);
    if (scheme && !/^https?$/i.test(scheme[1])) {
      return scheme[1].toLowerCase() + ':[hidden]';
    }
    var pathOnly = function (path) {
      var segs = String(path || '').split('/');
      for (var i = 0; i < segs.length; i++) {
        var seg = segs[i];
        if (!seg) continue;
        var prev = i > 0 ? segs[i - 1] : '';
        var decoded = seg;
        try { decoded = decodeURIComponent(seg); } catch (e) {}
        if (isSensitiveSegment(prev) ||
            (/^(users?|accounts?|profile|members?)$/i.test(prev) && /@|\./.test(decoded)) ||
            isTokenSegment(seg)) {
          segs[i] = '[hidden]';
        }
      }
      return redactDigits(segs.join('/'));
    };
    try {
      var u = new URL(raw);
      return u.origin + pathOnly(u.pathname);
    } catch (e) {
      return pathOnly(raw.split('#')[0].split('?')[0]);
    }
  }

  /* Destination shown on a confirmation card: origin + path + query
   * KEYS only (values redacted). Non-http schemes show scheme only. */
  function redactDestination(url, currentUrl) {
    var raw = String(url == null ? '' : url).trim();
    if (!raw) return '';
    var sch = schemeOf(raw);
    if (sch && sch !== 'http' && sch !== 'https') return sch + ':[hidden]';
    try {
      var u = currentUrl ? new URL(raw, currentUrl) : new URL(raw);
      var out = redactUrl(u.href);
      var keys = [];
      u.searchParams.forEach(function (v, k) { if (keys.indexOf(k) === -1) keys.push(k); });
      if (keys.length) out += '?' + keys.map(function (k) { return k + '=[hidden]'; }).join('&');
      return out;
    } catch (e) {
      return redactUrl(raw);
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
    var labelledForm = (parts.labelledControl || {}).formContext || {};
    var classHash = function (v) {
      return hashString(String(v || '').toLowerCase().split(/\s+/)
        .filter(Boolean).sort().join(' '));
    };
    /* Form action contributes an identity HASH of the unredacted value
     * (two forms differing only in action query must not collide; the
     * raw action itself is never in the fingerprint). Row/ancestor
     * context separates identical buttons in different rows. */
    return hashString([
      parts.role || '', cleanText(parts.labelFull || parts.label || '').toLowerCase(),
      parts.tag || '', parts.type || '', parts.href || '', parts.name || '',
      parts.id || '', form.id || '', form.name || '',
      /* Own form label/method and own formmethod are identity: a
       * Payment form relabelled Profile, or get->post, is not the
       * control the snapshot showed. Title/alt/placeholder are
       * classification signals, so they are identity too. */
      cleanText(form.label || '').toLowerCase(),
      String(form.method || '').toLowerCase(),
      String(parts.formMethodAttr || '').toLowerCase(),
      cleanText(parts.title || '').toLowerCase(),
      cleanText(parts.alt || '').toLowerCase(),
      cleanText(parts.placeholder || '').toLowerCase(),
      hashString(form.action || parts.formAction || ''),
      hashString(parts.formActionAttr || ''),
      parts.hasFormActionAttr ? 'formaction' : '',
      /* formtarget/target decide which window the submit opens;
       * a change to _blank is a different gated action. */
      parts.formTargetAttr || '', parts.targetAttr || '',
      /* The form's own target (_blank vs _self) decides the window
       * a submit opens; classification class tokens (delete-btn vs
       * next-btn) are identity too. */
      form.target || '', classHash(parts.className),
      hashString(cleanText(parts.contextText || '', 1000)),
      /* The default submitter decides where type+Enter goes; if it
       * (or its formaction) changes, the gated destination changed. */
      hashString(form.defaultSubmitAction || ''),
      form.defaultSubmitHasFormAction ? 'default-formaction' : '',
      String(form.defaultSubmitFormMethodAttr ||
        form.defaultSubmitMethod || '').toLowerCase(),
      form.defaultSubmitDisabled ? 'default-disabled' : '',
      /* label[for] activates its labelled control: that control's
       * id/name/label/type/formaction/formtarget are part of this
       * element's identity (a label repointed from a safe button
       * to a Pay/Delete/Log-in button is a different action). */
      (parts.labelledControl || {}).tag || '',
      (parts.labelledControl || {}).type || '',
      (parts.labelledControl || {}).role || '',
      cleanText((parts.labelledControl || {}).title || '').toLowerCase(),
      cleanText((parts.labelledControl || {}).alt || '').toLowerCase(),
      cleanText((parts.labelledControl || {}).placeholder || '').toLowerCase(),
      String((parts.labelledControl || {}).formMethodAttr || '').toLowerCase(),
      (parts.labelledControl || {}).id || '',
      (parts.labelledControl || {}).name || '',
      cleanText((parts.labelledControl || {}).labelFull ||
        (parts.labelledControl || {}).label || '').toLowerCase(),
      cleanText((parts.labelledControl || {}).ariaLabel || '').toLowerCase(),
      hashString((parts.labelledControl || {}).formActionAttr || ''),
      (parts.labelledControl || {}).hasFormActionAttr ? 'labelled-formaction' : '',
      hashString((parts.labelledControl || {}).formAction || ''),
      (parts.labelledControl || {}).formTargetAttr || '',
      (parts.labelledControl || {}).targetAttr || '',
      (parts.labelledControl || {}).formTarget || '',
      classHash((parts.labelledControl || {}).className),
      hashString(cleanText((parts.labelledControl || {}).contextText || '', 1000)),
      labelledForm.id || '', labelledForm.name || '',
      cleanText(labelledForm.label || '').toLowerCase(),
      String(labelledForm.method || '').toLowerCase(),
      hashString(labelledForm.action || ''), labelledForm.target || '',
      /* Select options are identity: same value, different option
       * set is not the control the snapshot showed. optionsHash
       * (content.js) covers ALL options, past the 20 shown. */
      parts.optionsHash || '',
      parts.optionsCount != null ? String(parts.optionsCount) : '',
      hashString((parts.options || []).map(function (o) {
        return hashString(String(o && o.label != null ? o.label : o)) +
          (o && o.selected ? '*' : '') + ':' + ((o && o.valueHash) || '');
      }).join('.')),
      /* State is identity: a toggled checkbox, an expanded/collapsed
       * control or a changed field value is not the control the
       * snapshot showed. Value enters only as a hash; secret values
       * are null in descriptors, so nothing secret is hashed. */
      parts.checked ? 'checked' : '', parts.selected ? 'selected' : '',
      parts.pressed ? 'pressed' : '',
      parts.expanded === true ? 'expanded' : (parts.expanded === false ? 'collapsed' : ''),
      parts.value != null && parts.value !== '' ? hashString(String(parts.value)) : '',
      parts.contextHash || (parts.ancestorContext ? hashString(cleanText(parts.ancestorContext, 500)) : '')
    ].join('|'));
  }

  /* ---------- safety classification ---------- */

  var SECRET_LABEL_RE = /(password|passphrase|passcode|one[- ]?time|otp|totp|verification (?:code|number|no\.?|pin)|verify[- ]?(?:(?:your|the)[- ]?)?(?:code|number|no\.?|pin)|security code|auth code|recovery code|backup code|secret code|verification secret|api[ _-]?(?:key|token)|access token|auth token|\btoken\b|\bpin\b|mpin|tfa|2fa|cvv|cvc|card number|cardnumber|credit card|debit card|expiry|expiration|valid thru|পাসওয়ার্ড|যাচাইকরণ কোড|কার্ড নম্বর|কার্ডের নম্বর|গোপন কোড|গোপন নম্বর|ওটিপি|কোড দিন|পিন দিন|কোডটি দিন|পিনটি দিন|পিন|টোকেন)/i;
  var CAPTCHA_RE = /(recaptcha|hcaptcha|turnstile|captcha|g-recaptcha|h-captcha|cf-turnstile|challenges\.cloudflare\.com)/i;
  /* "I'm not a robot" / "Verify you are human" / "I am human" /
   * "Bot check" checkboxes, and identifier forms (notRobot,
   * notABot, not-a-bot, robot-check, robotCheck, botCheck,
   * bot-check, isHuman, human-check, checkHuman, check-human)
   * matched against label, aria, title, context and
   * identWords(id/name/class) alike. */
  var ROBOT_RE = /(i'?m not (?:a )?robot|not (?:a )?robot|not[-_ ]?robot|robot[-_ ]?check|not[-_ ]?(?:a[-_ ]?)?bot|bot[-_ ]?check|check[-_ ]?human|(?:confirm|verify|prove) (?:that )?you(?:'re| are) (?:a )?human|are you (?:a )?(?:human|bot)|verify[-_ ]?human|human[-_ ]?verify|i(?:'m| am) (?:a )?human|\bis human\b|ishuman|human[-_ ]?check|human verification|আমি রোবট (?:নই|না)|রোবট (?:নই|না)|আমি মানুষ|মানুষ কিনা যাচাই)/i;
  var PAYMENT_RE = /(checkout|payment|pay now|card number|পেমেন্ট|কার্ড নম্বর|কার্ডের নম্বর)/i;

  /* Split an identifier into words: userPassword / user_password /
   * password1 / code1 -> words, so name/id signals match even when
   * the visible label says something innocent like "Enter". */
  function identWords(v) {
    return String(v == null ? '' : v)
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/([A-Za-z])([0-9])/g, '$1 $2')
      .replace(/([0-9])([A-Za-z])/g, '$1 $2')
      .replace(/[_\-./]+/g, ' ')
      .toLowerCase();
  }
  function identCompact(v) {
    return String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  var SECRET_IDENT_RE = /\b(pass|password|passwd|pwd|passphrase|passcode|otp|totp|mfa|2fa|tfa|one time|verification|verification number|verify code|verify number|verify pin|verify your code|verify the code|verify your number|verify the number|code verify|number verify|pin|mpin|cvv|cvc|card number|cc number|cc csc|secret|auth token|access token|api key|api token|token|recovery code|backup code|auth code|security code|tfa code|expiry|expiration)\b/;
  var SECRET_COMPACT_RE = /(password|passphrase|passcode|cardnumber|ccnum|ccnumber|authcode|securitycode|tfacode|verificationcode|verificationnumber|verifycode|verifynumber|verifypin|verifyyourcode|verifythecode|verifyyournumber|verifythenumber|codeverify|numberverify|onetimecode|apikey|apitoken|accesstoken|authtoken|recoverycode|backupcode|secretcode|mpin)/;
  var CODE_LABEL_RE = /(^|\s)(code|কোড)(\s|$)/i;
  var NON_SECRET_CODE_RE = /(coupon|promo|voucher|discount|referral|postal|zip|country|dial|area|কুপন|প্রোমো|ছাড়)/i;

  function isInputLike(el) {
    var tag = String(el.tag || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' ||
      el.role === 'textbox' || el.role === 'searchbox' || el.role === 'combobox';
  }

  /* Classify from EVERY signal, untruncated: type, autocomplete, name,
   * id, placeholder, visible label, aria label, aria-describedby /
   * fieldset context (contextText) and form context. Coupon/postal
   * codes are explicitly not secret unless a strong signal says so. */
  function isSecretElement(el) {
    if (!el) return false;
    /* Clicking a label[for] activates/focuses its control: a label
     * for a secret field is itself gated. */
    if (el.labelledControl && isSecretElement(el.labelledControl)) return true;
    var type = String(el.type || '').toLowerCase();
    var ac = String(el.autocomplete || '').toLowerCase();
    if (type === 'password') return true;
    if (/(current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp|cc-type)/.test(ac)) return true;
    if (!isInputLike(el)) return false;
    var form = el.formContext || {};
    var ident = identWords([el.name, el.id, el.className, el.placeholder,
      el.title, el.alt].join(' '));
    var compact = identCompact([el.name, el.id, el.className].join(' '));
    /* Title/alt/placeholder always count, even beside an innocent
     * visible label/aria (content.js appends them to labelFull
     * too; direct descriptors carry them as fields). */
    var label = [el.labelFull || el.label || '', el.ariaLabel || '',
      el.placeholder || '', el.title || '', el.alt || '',
      el.contextText || ''].join(' ');
    var formText = identWords([form.id, form.name, form.label, form.action].join(' '));
    var formCompact = identCompact([form.id, form.name, form.action].join(' '));
    /* Bare "verify"/"verification" as the whole name/id, a class
     * token, or the whole aria/placeholder/title/alt/label is a
     * verification field. */
    if (identCompact(el.name) === 'verify' || identCompact(el.id) === 'verify') return true;
    if (String(el.className || '').toLowerCase().split(/[^a-z0-9]+/)
        .indexOf('verify') !== -1) return true;
    var bareVerify = /^\s*(?:verify|verification)\s*[:：]?\s*$/i;
    if (bareVerify.test(String(el.ariaLabel || '')) ||
        bareVerify.test(String(el.placeholder || '')) ||
        bareVerify.test(String(el.title || '')) ||
        bareVerify.test(String(el.alt || ''))) return true;
    if (SECRET_IDENT_RE.test(ident)) return true;
    if (SECRET_COMPACT_RE.test(compact)) return true;
    if (/^(pass|pwd|pin|otp|mpin|token)$/.test(compact)) return true;
    /* Split-code boxes named digit1/digit2/... (or code1/pin1)
     * are secret even when the surrounding form says nothing. */
    if (/^(digit|otpdigit|code|pin)\d+$/.test(compact)) return true;
    if (SECRET_LABEL_RE.test(label)) return true;
    if (/^\s*(verification|verify)\s*[:：]?\s*$/i.test(String(el.labelFull || el.label || ''))) return true;
    /* "Enter your code" / "Confirm (your) code" / confirmation code
     * in label, aria, placeholder, title, alt, context or
     * name/id/class (enterYourCode, confirm-code) is secret — but
     * a coupon/promo code is not, however it is phrased. */
    if ((/\b(?:enter|confirm|confirmation)[-_ ]+(?:(?:your|the)[-_ ]+)?code\b/i
          .test(label + ' ' + ident) ||
         /(?:enter|confirm|confirmation)(?:your|the)?code/.test(compact)) &&
        !NON_SECRET_CODE_RE.test(label + ' ' + ident)) return true;
    if (/\b\d\s*-?\s*digit\s+code\b/i.test(label)) return true;
    if (/(কোড|পিন)\s*(দিন|লিখুন|বসান)/.test(label)) return true;
    var otpForm = /(otp|one time|verif|tfa|2fa|mfa|pin|mpin|bkash)/.test(formText) ||
      /(verifyotp|otpform|otpverify|pinform|enterpin)/.test(formCompact);
    /* Split OTP boxes (code1/pin1/d1) and bland fields inside an OTP /
     * verify-otp form are secret whatever their own label says. */
    if (otpForm) {
      if (/^(code|pin|otp|digit|d)\d*$/.test(compact)) return true;
      if (type !== 'search' && type !== 'checkbox' && type !== 'radio' &&
          type !== 'submit' && type !== 'button' && type !== 'hidden') return true;
    }
    var codey = CODE_LABEL_RE.test(label) || /\bcode\b/.test(ident);
    if (codey && !NON_SECRET_CODE_RE.test(label + ' ' + ident)) {
      var maxLen = parseInt(el.maxLength, 10);
      if (String(el.inputMode || '').toLowerCase() === 'numeric' ||
          (isFinite(maxLen) && maxLen >= 4 && maxLen <= 8) ||
          /^\s*(enter\s+)?(?:your\s+|the\s+)?(code|কোড)\s*[:：]?\s*$/i.test(String(el.labelFull || el.label || '')) ||
          /(otp|verif|login|sign in|auth)/.test(formText)) return true;
      if (/^\s*(enter\s+)?(?:your\s+|the\s+)?(code|কোড)\b/i.test(String(el.labelFull || el.label || ''))) return true;
      if (/\benter\s+(?:your\s+|the\s+)?(\d\s*-?\s*digit\s+)?code\b/i.test(label)) return true;
    }
    if (String(el.inputMode || '').toLowerCase() === 'numeric' &&
        SECRET_LABEL_RE.test(label + ' ' + ident)) return true;
    if (/(checkout|payment|billing|card)/.test(formText) &&
        /(card|cvv|cvc|expir|security)/.test(label.toLowerCase() + ' ' + ident)) return true;
    return false;
  }

  /* Values that must never be sent to the model: secret fields, file
   * inputs (local path), and username/email in a login/auth form. */
  function isSensitiveValueElement(el) {
    if (!el) return false;
    if (isSecretElement(el)) return true;
    if (String(el.type || '').toLowerCase() === 'file') return true;
    var form = el.formContext || {};
    var formText = identWords([form.id, form.name, form.label, form.action].join(' '));
    if (!/(login|log in|sign in|signin|auth)/.test(formText)) return false;
    var ac = String(el.autocomplete || '').toLowerCase();
    if (/(username|email)/.test(ac)) return true;
    var ident = identWords([el.name, el.id].join(' '));
    var label = [el.labelFull || el.label || '', el.ariaLabel || '', el.placeholder || '',
      el.title || '', el.alt || ''].join(' ');
    if (/\b(username|user name|user id|email|e mail|login id)\b/.test(ident)) return true;
    if (/(username|e-?mail|user id|ইমেইল|ব্যবহারকারীর নাম)/i.test(label)) return true;
    if (String(el.type || '').toLowerCase() === 'email') return true;
    return false;
  }

  function classifySafety(snapshot) {
    var reasons = [];
    var detail = [];
    var elements = ((snapshot && snapshot.safetyElements) || [])
      .concat((snapshot && snapshot.elements) || []);
    var seenFp = {};
    var i, el;
    for (i = 0; i < elements.length; i++) {
      el = elements[i];
      if (isSecretElement(el)) {
        if (reasons.indexOf('secret-field') === -1) reasons.push('secret-field');
        var fp = el.fingerprint || fingerprint(el);
        if (!seenFp[fp]) { seenFp[fp] = 1; detail.push('secret:' + fp); }
      }
    }
    if (snapshot && snapshot.safetyTruncated) {
      reasons.push('safety-scan-truncated');
      detail.push('truncated');
    }
    /* Iframe / captcha-widget scans are capped; a truncated scan
     * may have missed the CAPTCHA/payment frame past the cap, so
     * truncation itself pauses instead of guessing. */
    if (snapshot && snapshot.iframesTruncated) {
      reasons.push('iframe-scan-truncated');
      detail.push('iframes-truncated');
    }
    if (snapshot && snapshot.captchaTruncated) {
      reasons.push('captcha-scan-truncated');
      detail.push('captcha-truncated');
    }
    /* "I'm not a robot" / "Verify you are human" / "I am human"
     * checkbox (reCAPTCHA-style) pauses even when no widget
     * div/iframe was recognised; name/id/class forms (notRobot,
     * robot-check) count even with an innocent visible label. */
    for (i = 0; i < elements.length; i++) {
      el = elements[i];
      var labelledRobot = el.labelledControl || {};
      var robotText = [el.labelFull || el.label || '', el.ariaLabel || '',
        el.title || '', el.alt || '', el.placeholder || '',
        el.contextText || '', el.id || '', el.name || '', el.className || '',
        identWords([el.id, el.name, el.className].join(' ')),
        labelledRobot.labelFull || labelledRobot.label || '',
        labelledRobot.ariaLabel || '', labelledRobot.title || '',
        labelledRobot.alt || '', labelledRobot.placeholder || '',
        labelledRobot.contextText || '',
        labelledRobot.id || '',
        labelledRobot.name || '', labelledRobot.className || '',
        identWords([labelledRobot.id, labelledRobot.name,
          labelledRobot.className].join(' '))].join(' ');
      if (el.robotCheckbox || ROBOT_RE.test(robotText)) {
        if (reasons.indexOf('captcha') === -1) reasons.push('captcha');
        detail.push('captcha-robot:' + (el.fingerprint || fingerprint(el)));
        break;
      }
    }
    /* Div-based CAPTCHA widgets (reCAPTCHA/Turnstile/hCaptcha render a
     * div, not only an iframe) pause the run. */
    var signals = (snapshot && snapshot.captchaElements) || [];
    for (i = 0; i < signals.length; i++) {
      var sigText = [signals[i].className, signals[i].id, signals[i].name,
        signals[i].title, signals[i].alt, signals[i].placeholder,
        signals[i].ariaLabel, signals[i].src,
        identWords([signals[i].id, signals[i].name,
          signals[i].className].join(' '))].join(' ');
      if (signals[i].robotCheckbox || ROBOT_RE.test(sigText)) {
        if (reasons.indexOf('captcha') === -1) reasons.push('captcha');
        detail.push('captcha-robot:' + hashString(sigText));
        break;
      }
      /* A bare [data-sitekey] widget (no captcha class/id) is still
       * a CAPTCHA: the descriptor carries the boolean, never the
       * sitekey value. */
      if (signals[i].dataSitekey || signals[i].hasSitekey || CAPTCHA_RE.test(sigText)) {
        if (reasons.indexOf('captcha') === -1) reasons.push('captcha');
        detail.push('captcha:' + hashString(sigText));
        break;
      }
    }
    var frames = (snapshot && snapshot.iframes) || [];
    for (i = 0; i < frames.length; i++) {
      var ftext = String(frames[i].src || '') + ' ' + String(frames[i].title || '');
      if (CAPTCHA_RE.test(ftext)) {
        if (reasons.indexOf('captcha') === -1) reasons.push('captcha');
        detail.push('captcha-frame:' + hashString(ftext));
      } else if (/(card|payment|checkout|stripe|adyen|braintree|paypal)/i.test(ftext)) {
        if (reasons.indexOf('payment-iframe') === -1) reasons.push('payment-iframe');
        detail.push('payment-frame:' + hashString(ftext));
      } else if (/(otp|one[- ]?time|verification|verify[-_ ]?code|auth[-_ ]?code)/i.test(ftext)) {
        if (reasons.indexOf('secret-iframe') === -1) reasons.push('secret-iframe');
        detail.push('secret-frame:' + hashString(ftext));
      }
    }
    var hay = String((snapshot && snapshot.title) || '') + ' ' + String((snapshot && snapshot.url) || '');
    var hasCard = elements.some(function (e) {
      return /cc-number|cc-csc/.test(String(e.autocomplete || '')) ||
        /card number|কার্ড নম্বর|কার্ডের নম্বর|cvv|cvc/i.test((e.labelFull || e.label || '') + ' ' + identWords(e.name));
    });
    if (hasCard || (PAYMENT_RE.test(hay) && elements.some(function (e) { return isSecretElement(e); }))) {
      if (reasons.indexOf('payment') === -1) reasons.push('payment');
    }
    detail.sort();
    return { pause: reasons.length > 0, reasons: reasons, detail: detail };
  }

  /* Pause acknowledgement key: origin+path+reasons+exact secret field
   * fingerprints. A NEW secret step on the same SPA path (new field
   * fingerprint) re-pauses; the identical fields do not loop. */
  function safetyAckKey(snapshot, origin) {
    var safety = classifySafety(snapshot);
    return (origin || originOf(snapshot && snapshot.url || '')) + '|' +
      redactUrl(snapshot && snapshot.url || '') + '|' +
      safety.reasons.join(',') + '|' + safety.detail.join(',');
  }

  var CONSEQUENTIAL_RE = /\b(send|post|publish|share|delete|remove|buy|pay|payment|order|subscribe|unsubscribe|transfer|submit|confirm|checkout|purchase|complete purchase|complete order|place order|confirm order|proceed|yes|agree|accept|save|sign up|register|log[- ]?in|sign[- ]?in|verify|authenticate|log[- ]?out|deactivate|close account|book|booking|reserve|reservation|donate|donation|approve|authorize|authorise|allow|withdraw|withdrawal|cancel (?:subscription|order|payment|account|booking|reservation|plan|membership))\b/i;
  /* Auth / reveal-secret actions confirm even in Allow mode, like
   * payment/delete: a JS Log in / Verify button (no form, no href)
   * and a Show-password toggle are never routine clicks. */
  var AUTH_RE = /\b(log[- ]?in|sign[- ]?in|verify|authenticate|show password|reveal password|hide password)\b/i;
  var AUTH_BN = ['লগইন', 'লগ ইন', 'লগ-ইন', 'সাইন ইন', 'সাইন-ইন', 'যাচাই করুন',
    'পাসওয়ার্ড দেখান', 'পাসওয়ার্ড দেখুন', 'পাসওয়ার্ড দেখাও',
    'পাসওয়ার্ড লুকান', 'পাসওয়ার্ড লুকুন'];
  function isAuthElement(el) {
    if (!el) return false;
    /* A label[for] click fires its labelled control: judge that
     * control's label/id/name too, not only the label's own text
     * (an innocent "Go" label for a Log-in button is auth). */
    var labelled = el.labelledControl || null;
    var t = labelTextOf(el) + ' ' + (labelled ? labelTextOf(labelled) : '');
    if (AUTH_RE.test(t) || AUTH_RE.test(identTextOf(el)) ||
        (labelled && AUTH_RE.test(identTextOf(labelled)))) return true;
    if (AUTH_BN.some(function (w) { return t.indexOf(w) !== -1; })) return true;
    /* A button-like control (or a label firing one) inside an
     * OTP / verification / login form is an auth action even with
     * an innocent "Continue" label; a plain field in that form is
     * not. The labelled control's OWN form counts, not only the
     * label's (the label may sit outside the form). */
    var btnLike = function (x) {
      if (!x) return false;
      var tg = String(x.tag || '').toLowerCase();
      var ty = String(x.type || '').toLowerCase();
      /* role=button (div/span) in an OTP form is the JS submit. */
      return tg === 'button' || ty === 'submit' || ty === 'image' ||
        (tg === 'input' && ty === 'button') ||
        String(x.role || '').toLowerCase() === 'button';
    };
    if (btnLike(el) || btnLike(labelled)) {
      var forms = [el.formContext || {}, (labelled || {}).formContext || {}];
      var ftext = forms.map(function (f) {
        return identWords([f.id, f.name, f.label, f.action].join(' '));
      }).join(' ') + ' ' + identWords((labelled || {}).formAction || '');
      if (/\b(otp|one time|verification|verify|login|log in|sign in|signin|auth|mpin)\b/.test(ftext)) return true;
    }
    return false;
  }
  var CONSEQUENTIAL_BN = ['পাঠান', 'পাঠিয়ে দিন', 'পোস্ট করুন', 'মুছুন', 'মুছে ফেলুন', 'কিনুন', 'অর্ডার',
    'পেমেন্ট', 'প্রকাশ করুন', 'শেয়ার করুন', 'সাবস্ক্রাইব', 'আনসাবস্ক্রাইব', 'নিশ্চিত করুন', 'সাবমিট করুন',
    'জমা দিন', 'হ্যাঁ', 'এগিয়ে যান', 'সম্পন্ন করুন', 'টাকা পাঠান', 'বুক করুন', 'অনুমোদন', 'সংরক্ষণ করুন', 'তুলুন',
    'লগইন করুন', 'লগইন', 'লগ ইন', 'সাইন ইন', 'যাচাই করুন', 'পাসওয়ার্ড দেখান', 'পাসওয়ার্ড দেখুন'];
  var PAYMENT_DELETE_RE = /\b(pay|payment|checkout|purchase|buy|order|delete|remove|unsubscribe|deactivate|close account|withdraw|donate|send money|cancel (?:subscription|order|payment|account|booking|reservation|plan|membership))\b/i;
  var PAYMENT_DELETE_BN = ['পেমেন্ট', 'কিনুন', 'অর্ডার', 'মুছুন', 'মুছে ফেলুন', 'আনসাবস্ক্রাইব'];
  var SENSITIVE_PATH_RE = /\/(delete|remove|checkout|payment|pay|buy-now|send-money|cancel-subscription|cancel-order|orders\/confirm|purchase|confirm-purchase|order\/confirm|confirm-order|place-order|subscribe|unsubscribe|transfer|withdraw|donate|deactivate|close-account)(\/|$|\?)/i;

  function labelTextOf(elOrLabel) {
    if (elOrLabel && typeof elOrLabel === 'object') {
      /* Title/alt/placeholder always count beside the visible
       * label: a "Go" button titled "Pay now", an image alt
       * "Delete", a placeholder "Verification code". */
      return [elOrLabel.labelFull || elOrLabel.label || '',
        elOrLabel.ariaLabel || '', elOrLabel.title || '',
        elOrLabel.alt || '', elOrLabel.placeholder || ''].join(' ');
    }
    return String(elOrLabel || '');
  }
  function identTextOf(el) {
    if (!el || typeof el !== 'object') return '';
    return identWords([el.id, el.name, el.className,
      el.title, el.alt, el.placeholder].join(' '));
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

  /* Consequential = recognised label OR structural signal: icon-only
   * id/name (deleteBtn, pay_now), a submit control, a consequential
   * form action, or an href to checkout/payment/order-confirm/etc. */
  /* Sensitive action paths, hyphenated compounds included:
   * /order-confirm, /pay-now, /transfer-money, /delete-account,
   * /close-account, /place-order, /buy-now, /send-money,
   * /cancel-subscription, /cancel-order, /orders/confirm,
   * /purchase, /confirm-purchase ... Token-based (plurals count:
   * orders/subscriptions/purchases), so a segment merely
   * containing the letters (payment-history is sensitive,
   * repay-guide is not: 'repay' is not the token 'pay').
   * Combos are judged across the whole path, so /orders/confirm
   * and /subscription/cancel count, not only one segment. */
  function isSensitiveActionPath(pathname) {
    var segs = String(pathname || '').split('/');
    var all = [];
    for (var i = 0; i < segs.length; i++) {
      var seg = segs[i];
      if (!seg) continue;
      try { seg = decodeURIComponent(seg); } catch (e) {}
      var tokens = seg.toLowerCase().split(/[-_.]+/).filter(Boolean)
        .map(function (t) { return t.replace(/s$/, ''); });
      all = all.concat(tokens);
      var compact = tokens.join('');
      if (/(placeorder|orderconfirm|confirmorder|confirmpayment|paynow|transfermoney|deleteaccount|closeaccount|buynow|sendmoney|cancelsubscription|cancelorder|confirmpurchase|purchaseconfirm)/.test(compact)) return true;
      if (tokens.length === 1 && tokens[0] === 'cancel') return true;
    }
    var has = function (w) { return all.indexOf(w) !== -1; };
    if (['delete', 'remove', 'checkout', 'transfer', 'withdraw',
         'unsubscribe', 'deactivate', 'donate', 'subscribe',
         'pay', 'payment', 'buy', 'purchase'].some(has)) return true;
    if (has('send') && has('money')) return true;
    if (has('cancel') && (has('subscription') || has('order') ||
        has('payment') || has('account') || has('booking') ||
        has('reservation') || has('plan') || has('membership'))) return true;
    if (has('order') && (has('confirm') || has('place') ||
        has('complete') || has('pay') || has('payment') ||
        has('cancel'))) return true;
    if (has('confirm') && (has('order') || has('payment') ||
        has('transfer') || has('delete') || has('purchase'))) return true;
    if (has('close') && has('account')) return true;
    return false;
  }
  function pathOfDest(dest) {
    var raw = String(dest || '');
    try { return new URL(raw, 'https://placeholder.invalid/').pathname; }
    catch (e) { return raw.split('#')[0].split('?')[0]; }
  }
  /* ?action=pay / ?action=delete (and kin) on an innocent path is
   * still the consequential action: gate click + navigate alike.
   * CamelCase values tokenise too: removeItem, confirmPayment,
   * checkoutNow, buyItem, doPay. A noun-only value such as
   * paymentHistory / orderHistory is a view, not the action. */
  function hasSensitiveActionQuery(dest) {
    var u;
    try { u = new URL(String(dest || ''), 'https://placeholder.invalid/'); }
    catch (e) { return false; }
    var values = u.searchParams.getAll('action');
    for (var i = 0; i < values.length; i++) {
      var tokens = identWords(values[i]).split(/\s+/).filter(Boolean);
      var compact = tokens.join('');
      if (/(paynow|deleteaccount|closeaccount|cancelsubscription|cancelorder|sendmoney|buynow|placeorder|removeitem|confirmpayment|checkoutnow|buyitem|dopay)/.test(compact)) return true;
      var has = function (re) {
        return tokens.some(function (t) { return re.test(t); });
      };
      /* Direct action verb anywhere: buyItem, itemRemove, doPay,
       * checkoutNow, cancelSubscription, subscriptionCancel. */
      if (has(/^(pay|checkout|buy|delete|remove|cancel|transfer|withdraw|subscribe|unsubscribe|deactivate|donate)$/)) return true;
      if (tokens.length === 1 &&
          /^(payment|purchase)$/.test(tokens[0])) return true;
      /* Helper verb + sensitive object, either order:
       * confirmPayment, makePayment, processOrder, paymentConfirm,
       * placeOrder, sendMoney, closeAccount. */
      var helper = has(/^(confirm|do|make|process|complete|submit|place|send|close)$/);
      var object = has(/^(payment|order|purchase|account|subscription|money|booking|reservation|plan|membership)$/);
      if (helper && object) return true;
      if (tokens[0] === 'payment' &&
          /^(now|confirm|process|complete|submit)$/.test(tokens[1] || '')) return true;
    }
    return false;
  }

  /* Actual destinations — the gate must judge where the action
   * really goes, not a neighbouring control's destination:
   * - click on a submit/image control: its OWN formaction if the
   *   attribute is present, else the form action. Never the
   *   default (first) submitter's formaction.
   * - click on label[for] for a submit control: that control's
   *   formaction || its form action (the label click fires it).
   *   A labelled non-submit button's formaction is gated too
   *   (JS may submit through it), like a direct click on it.
   * - type+Enter: implicit submission / requestSubmit(default
   *   submitter) in content.js, so the DEFAULT submitter's
   *   formaction if present, else the form action. A disabled
   *   default submitter is not passed, so form action applies.
   * An empty formaction attribute submits to the page URL. */
  function clickDestination(el) {
    if (!el) return '';
    if (el.href) return el.href;
    var form = el.formContext || {};
    var labelled = el.labelledControl || null;
    if (labelled) {
      if (labelled.href) return labelled.href;
      /* A labelled <button> with no type IS a submit button. */
      var labelledType = String(labelled.type || '').toLowerCase() ||
        (String(labelled.tag || '').toLowerCase() === 'button' ? 'submit' : '');
      if (labelledType === 'submit' || labelledType === 'image') {
        if (labelled.hasFormActionAttr) return labelled.formActionAttr || '';
        if (labelled.formActionAttr) return labelled.formActionAttr;
        return labelled.formAction || (labelled.formContext || {}).action ||
          form.action || el.formAction || '';
      }
      if (labelled.hasFormActionAttr || labelled.formActionAttr) {
        return labelled.formActionAttr || '';
      }
    }
    /* A <button> with no type attribute IS a submit button. */
    var type = String(el.type || '').toLowerCase() ||
      (String(el.tag || '').toLowerCase() === 'button' ? 'submit' : '');
    if (type === 'submit' || type === 'image') {
      if (el.hasFormActionAttr) return el.formActionAttr || '';
      if (el.formActionAttr) return el.formActionAttr;
      return form.action || el.formAction || '';
    }
    /* formaction on a non-submit control is inert natively, but JS
     * may submit through it: keep gating it (round 3). */
    if (el.hasFormActionAttr || el.formActionAttr) return el.formActionAttr || '';
    return '';
  }
  function submitDestination(el) {
    if (!el) return '';
    var form = el.formContext || {};
    if (!form.defaultSubmitDisabled) {
      if (form.defaultSubmitHasFormAction) return form.defaultSubmitAction || '';
      if (form.defaultSubmitAction) return form.defaultSubmitAction;
    }
    return form.action || el.formAction || '';
  }
  function actualDestination(action, el) {
    if (!action) return '';
    if (action.a === 'navigate') return action.url || '';
    if (action.a === 'type' && action.submit) return submitDestination(el);
    if (action.a === 'click') return clickDestination(el);
    return '';
  }
  /* Back-compat name: the click destination of a control. */
  function effectiveFormAction(el) { return clickDestination(el); }

  function isConsequentialElement(el, destOverride) {
    if (!el) return false;
    if (isConsequentialLabel(el)) return true;
    if (CONSEQUENTIAL_RE.test(identTextOf(el))) return true;
    /* label[for] fires its labelled control: that control's
     * label/aria/id/name decide, not the label's innocent text. */
    var labelled = el.labelledControl || {};
    if (isConsequentialLabel(labelled)) return true;
    if (CONSEQUENTIAL_RE.test(identTextOf(labelled))) return true;
    var type = String(el.type || '').toLowerCase();
    var form = el.formContext || {};
    var dest = destOverride != null ? destOverride : clickDestination(el);
    var labelledForm = labelled.formContext || {};
    var formText = identWords([form.id, form.name, form.label,
      form.action, labelled.formAction, labelledForm.id, labelledForm.name,
      labelledForm.label, labelledForm.action, dest].join(' '));
    var labelledType = String(labelled.type || '').toLowerCase() ||
      (String(labelled.tag || '').toLowerCase() === 'button' ? 'submit' : '');
    var submitLike = type === 'submit' || type === 'image' ||
      (String(el.tag || '').toLowerCase() === 'button' && !type) ||
      /^(submit|image)$/.test(labelledType);
    if (submitLike) {
      if (!/(search|খুঁজুন)/.test(formText + ' ' + labelTextOf(el).toLowerCase() +
          ' ' + labelTextOf(labelled).toLowerCase())) return true;
    }
    if (/(checkout|payment|purchase|buy|order|delete|remove|unsubscribe|transfer|subscribe|withdraw|donate|send money|cancel)/.test(formText)) return true;
    if (isSensitiveActionPath(pathOfDest(el.href || dest))) return true;
    if (hasSensitiveActionQuery(dest) || hasSensitiveActionQuery(el.href) ||
        hasSensitiveActionQuery(labelled.href)) return true;
    var href = String(el.href || labelled.href || '').toLowerCase();
    if (/(checkout|\/pay\b|\/payment\b|purchase|buy-now|send-money|cancel-subscription|cancel-order|place-order|orders?\/confirm|\/subscribe\b|\/transfer\b|delete|remove|unsubscribe|deactivate|withdraw)/.test(href)) return true;
    return false;
  }
  function isPaymentOrDeleteElement(el, destOverride) {
    if (!el) return false;
    if (isPaymentOrDeleteLabel(el)) return true;
    if (PAYMENT_DELETE_RE.test(identTextOf(el))) return true;
    /* Labelled Pay/Delete/Cancel-subscription button: payment/
     * delete even in Allow mode, whatever the label itself says. */
    var labelled = el.labelledControl || {};
    if (isPaymentOrDeleteLabel(labelled)) return true;
    if (PAYMENT_DELETE_RE.test(identTextOf(labelled))) return true;
    var form = el.formContext || {};
    var labelledForm = labelled.formContext || {};
    var dest = destOverride != null ? destOverride : clickDestination(el);
    /* dest is the ACTUAL destination (own/labelled formaction ||
     * form action): a safe formaction on a SUBMIT control must not
     * inherit payment/delete from the form action it overrides.
     * But formaction on a type=button / role=button control is
     * inert natively — the click is JS inside the form — so a safe
     * inert formaction does not clear a payment form: the form
     * action counts as context for such controls (own or labelled)
     * whatever the inert attribute says. */
    var inertButton = function (x) {
      if (!x) return false;
      var tg = String(x.tag || '').toLowerCase();
      var ty = String(x.type || '').toLowerCase();
      return String(x.role || '').toLowerCase() === 'button' ||
        ((tg === 'button' || tg === 'input') &&
          (ty === 'button' || ty === 'reset'));
    };
    var formActionCtx = ((!dest && !el.hasFormActionAttr &&
        !labelled.hasFormActionAttr) ||
        inertButton(el) || inertButton(labelled))
      ? [form.action, labelledForm.action, labelled.formAction, el.formAction].join(' ')
      : '';
    var formText = identWords([form.id, form.name, form.label,
      labelledForm.id, labelledForm.name, labelledForm.label,
      formActionCtx, dest].join(' '));
    if (/(checkout|payment|purchase|buy|order|delete|remove|unsubscribe|withdraw|donate|send money|cancel)/.test(formText)) return true;
    if (isSensitiveActionPath(pathOfDest(dest || el.href || labelled.href))) return true;
    if (hasSensitiveActionQuery(dest) || hasSensitiveActionQuery(el.href) ||
        hasSensitiveActionQuery(labelled.href) ||
        hasSensitiveActionQuery(formActionCtx)) return true;
    return /(checkout|payment|purchase|buy-now|send-money|cancel-subscription|cancel-order|orders?\/confirm|delete|remove|unsubscribe|withdraw)/.test(
      (String(el.href || '') + ' ' + String(labelled.href || '') + ' ' + dest).toLowerCase());
  }

  function isSearchContext(target) {
    var form = (target && target.formContext) || {};
    var text = identWords([form.id, form.name, form.label, form.action,
      submitDestination(target)].join(' ')) + ' ' +
      labelTextOf(target).toLowerCase() + ' ' + identTextOf(target);
    return String(target && target.type || '').toLowerCase() === 'search' ||
      String(target && target.role || '') === 'searchbox' ||
      /(search|খুঁজুন|অনুসন্ধান)/.test(text);
  }

  /* Destination gate for a click: where does this control actually go?
   * href (or submit form action) is resolved against the current URL.
   * Block origin and javascript:/data: destinations are blocked;
   * cross-origin, target=_blank, tel:/mailto: and sensitive paths
   * confirm even in Allow mode. */
  function destinationDecision(rawDest, opts) {
    opts = opts || {};
    var raw = String(rawDest || '').trim();
    if (!raw || raw === '#') return null;
    var sch = schemeOf(raw);
    if (sch && sch !== 'http' && sch !== 'https') {
      if (sch === 'javascript' || sch === 'data' || sch === 'vbscript' || sch === 'file') {
        return { confirm: false, blocked: 'bad-scheme', reason: 'bad-scheme' };
      }
      return { confirm: true, reason: 'external-scheme' };
    }
    var u;
    try { u = new URL(raw, opts.currentUrl || opts.origin || undefined); }
    catch (e) { return { confirm: true, reason: 'bad-destination' }; }
    if (siteModeFor(opts.siteModes, u.origin) === 'block') {
      return { confirm: false, blocked: 'block-origin', reason: 'block-origin' };
    }
    if (opts.targetAttr && /^_(blank|new)$/i.test(String(opts.targetAttr))) {
      return { confirm: true, reason: 'new-tab' };
    }
    if (opts.origin && u.origin !== opts.origin) {
      return { confirm: true, reason: 'cross-origin' };
    }
    if (isPrivateHost(u.hostname) && u.origin !== opts.origin) {
      return { confirm: true, reason: 'private-host' };
    }
    if (isSensitiveActionPath(u.pathname) || hasSensitiveActionQuery(u.href)) {
      return { confirm: true, reason: 'sensitive-path' };
    }
    if (u.username || u.password) return { confirm: true, reason: 'credential-url' };
    return null;
  }

  /* One decision point for click/type/navigate/back. */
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
      var form = target.formContext || {};
      /* Gate the destination requestSubmit(defaultSubmitter)
       * will actually use — same value content.js submits to. */
      var submitDest = submitDestination(target);
      var formText = identWords([form.id, form.name, form.label,
        submitDest].join(' '));
      var dest = destinationDecision(submitDest, opts);
      if (dest && dest.blocked) return dest;
      /* Enter in a JS-handled form (no destination) or a chat/
       * message box sends something: confirm unless search. */
      var jsChat = !isSearchContext(target) &&
        ((target.formContext && !submitDest) ||
         /(message|chat|comment|reply|মেসেজ|মন্তব্য)/i.test(labelTextOf(target) + ' ' + identTextOf(target)));
      var submitRisk = isConsequentialElement(target, submitDest) || jsChat || isAuthElement(target) ||
        /(checkout|payment|purchase|order|delete|send|post|publish|subscribe|transfer|confirm|log[- ]?in|sign[- ]?in|verify|auth)/.test(formText);
      if (dest && dest.confirm) return dest;
      if (!submitRisk) return { confirm: false, reason: 'routine-submit' };
      if (mode === 'allow' && !isPaymentOrDeleteElement(target, submitDest) && !isAuthElement(target) &&
          !/(log[- ]?in|sign[- ]?in|verify|auth)/.test(formText) && !jsChat) {
        return { confirm: false, reason: 'allow-mode' };
      }
      return { confirm: true, reason: jsChat ? 'js-submit' : 'submit-consequential' };
    }
    /* click: gate the control's OWN destination (own formaction
     * || form action; label[for] -> labelled submit's destination),
     * never the default submitter's formaction. */
    var form2 = target.formContext || {};
    var clickDest = clickDestination(target);
    var dest2 = destinationDecision(clickDest, {
      origin: opts.origin, currentUrl: opts.currentUrl,
      siteModes: opts.siteModes,
      /* label[for] fires the labelled control: ITS formtarget
       * (else its form's target) decides the window, not the
       * label's own attributes. */
      targetAttr: (target.labelledControl &&
          (target.labelledControl.formTargetAttr ||
           target.labelledControl.targetAttr ||
           target.labelledControl.formTarget ||
           (target.labelledControl.formContext || {}).target)) ||
        target.formTargetAttr || target.targetAttr || form2.target || ''
    });
    if (dest2 && (dest2.blocked || dest2.confirm)) return dest2;
    if (!isConsequentialElement(target, clickDest) && !isAuthElement(target)) {
      return { confirm: false, reason: 'routine' };
    }
    if (mode === 'allow' && !isPaymentOrDeleteElement(target, clickDest) && !isAuthElement(target)) {
      return { confirm: false, reason: 'allow-mode' };
    }
    return { confirm: true, reason: isPaymentOrDeleteElement(target, clickDest) ? 'payment-or-delete'
      : (isAuthElement(target) ? 'auth' : 'consequential') };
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
    if (isSensitiveActionPath(u.pathname) || hasSensitiveActionQuery(u.href)) {
      return { confirm: true, reason: 'sensitive-path' };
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
    if (el.pressed) marks.push('pressed');
    if (el.focused) marks.push('focused');
    if (el.fold === 'below') marks.push('below-fold');
    if (el.fold === 'above') marks.push('above-fold');
    return marks.length ? ' (' + marks.join(',') + ')' : '';
  }

  function formatSnapshot(snapshot, opts) {
    opts = opts || {};
    snapshot = snapshot || {};
    var elements = (snapshot.elements || []).slice(0, MAX_REFS);
    var secretContext = elements.some(function (e) { return e.secret || isSecretElement(e); }) ||
      ((snapshot.safetyElements || []).some(function (e) { return isSecretElement(e); }));
    var lines = [];
    lines.push('URL: ' + redactUrl(snapshot.url || ''));
    lines.push('Title: ' + redactSensitiveText(redactDigits(cleanText(snapshot.title || '', 120), { secretContext: secretContext })));
    if (snapshot.dialog) lines.push('একটি ডায়ালগ খোলা আছে — শুধু ডায়ালগের উপাদান দেখানো হচ্ছে।');
    if (opts.unchanged) {
      lines.push('পেজ আগের ধাপের মতোই আছে (unchanged) — পুরো লেখা আবার পাঠানো হয়নি, শুধু উপাদানের তালিকা।');
    }
    lines.push('Elements:');
    elements.forEach(function (el) {
      var elSecretCtx = secretContext || SECRET_CONTEXT_RE.test(
        [el.labelFull || el.label || '', el.ariaLabel || '',
          el.title || '', el.alt || '', el.placeholder || ''].join(' '));
      /* Display label always carries title/alt/placeholder beside
       * the visible label, as classification does. */
      var displayLabel = String(el.label || '');
      [el.title, el.alt, el.placeholder].forEach(function (extra) {
        if (extra && displayLabel.indexOf(extra) === -1) {
          displayLabel = (displayLabel ? displayLabel + ' ' : '') + extra;
        }
      });
      var line = '[' + el.ref + '] ' + (el.role || el.tag || 'element') +
        ' "' + redactSensitiveText(redactDigits(cleanText(displayLabel, MAX_LABEL),
          { secretContext: elSecretCtx })) + '"' + stateMarks(el);
      if (el.secret || el.sensitiveValue || isSensitiveValueElement(el)) line += ' val=(hidden)';
      else if (el.value != null && el.value !== '') {
        var v = String(el.value);
        /* A bare 4-8 digit value in a field is treated as a code. */
        if (new RegExp('^' + digitSeqSrc(true) + '$').test(v.trim()) &&
            digitCount(v) >= 4 && digitCount(v) <= 8 && isInputLike(el)) {
          line += ' val=(hidden)';
        } else {
          line += ' val="' + redactSensitiveText(redactDigits(cleanText(v, 40),
            { secretContext: elSecretCtx })) + '"';
        }
      }
      if (!opts.unchanged && el.options && el.options.length) {
        line += ' options=[' + el.options.slice(0, 20).map(function (o) {
          return '"' + redactSensitiveText(redactDigits(cleanText(o.label != null ? o.label : o, 40),
            { secretContext: secretContext })) + '"' + (o.selected ? '*' : '');
        }).join(', ') + ']';
      }
      if (!opts.unchanged && el.href) line += ' -> ' + cleanText(redactUrl(el.href), 100);
      lines.push(line);
    });
    (snapshot.iframes || []).forEach(function (f) {
      var fctx = secretContext || SECRET_CONTEXT_RE.test(String(f.title || '') + ' ' + String(f.src || ''));
      lines.push('[iframe] ' + redactSensitiveText(redactDigits(
        cleanText(f.title || redactUrl(f.src || '') || 'embedded frame', 80),
        { secretContext: fctx })) +
        (f.crossOrigin ? ' (cross-origin, ভেতরে যাওয়া যাবে না)' : ''));
    });
    var omitted = snapshot.omitted || 0;
    if ((snapshot.elements || []).length > MAX_REFS) omitted += (snapshot.elements.length - MAX_REFS);
    if (omitted > 0) lines.push('(' + omitted + 'টি উপাদান জায়গার অভাবে বাদ গেছে)');
    if (!opts.unchanged && snapshot.excerpt) {
      lines.push('Page text: ' + redactSensitiveText(redactDigits(cleanText(snapshot.excerpt, MAX_EXCERPT),
        { secretContext: secretContext })));
    }
    return lines.join('\n');
  }

  /* Signature of everything the model would see; identical signature
   * on the next step means the abbreviated (diff) snapshot is enough. */
  function snapshotSignature(snapshot) {
    snapshot = snapshot || {};
    return hashString([
      snapshot.url || '', snapshot.title || '', snapshot.domHash || '',
      snapshot.textHash || '',
      (snapshot.elements || []).map(function (e) {
        return [e.ref, e.fingerprint || '', e.disabled ? 1 : 0, e.checked ? 1 : 0,
          e.selected ? 1 : 0, e.pressed ? 1 : 0,
          e.expanded === true ? 'x' : (e.expanded === false ? 'c' : ''),
          e.value != null && e.value !== '' ? hashString(String(e.value)) : '',
          e.optionsHash || '',
          hashString([e.label || '', e.title || '', e.alt || '',
            e.placeholder || ''].join(' ')),
          (e.options || []).map(function (o) {
            return hashString(String(o.label != null ? o.label : o)) + (o.selected ? '*' : '');
          }).join('.')].join(':');
      }).join(',')
    ].join('|'));
  }

  /* Viewport-first ordering before the 100-ref cap: in-viewport
   * elements first (DOM order kept), then below, then above. */
  function viewportFirst(elements) {
    var rank = { 'in': 0, below: 1, above: 2 };
    return (elements || []).map(function (el, i) { return { el: el, i: i }; })
      .sort(function (a, b) {
        var ra = rank[a.el.fold] != null ? rank[a.el.fold] : 0;
        var rb = rank[b.el.fold] != null ? rank[b.el.fold] : 0;
        return ra - rb || a.i - b.i;
      }).map(function (x) { return x.el; });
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

  /* Strict types: no coercion. ref must be a JSON number (integer),
   * submit a boolean, text/url/note strings, ms a number. A model
   * emitting "ref":"3" or "submit":"true" is rejected, not guessed. */
  function validateAction(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, error: 'not-object' };
    if (typeof (obj.a != null ? obj.a : obj.action) !== 'string') return { ok: false, error: 'bad-action' };
    var a = String(obj.a || obj.action || '').toLowerCase().trim();
    if (ACTION_TYPES.indexOf(a) === -1) return { ok: false, error: 'bad-action:' + a };
    var out = { a: a };
    if (a === 'click' || a === 'type') {
      if (typeof obj.ref !== 'number' || !Number.isInteger(obj.ref) || obj.ref < 1) {
        return { ok: false, error: 'bad-ref' };
      }
      out.ref = obj.ref;
    }
    if (a === 'type') {
      if (typeof obj.text !== 'string') return { ok: false, error: 'bad-text' };
      out.text = obj.text.slice(0, 2000);
      if (obj.submit != null && typeof obj.submit !== 'boolean') return { ok: false, error: 'bad-submit' };
      out.submit = obj.submit === true;
    }
    if (a === 'navigate') {
      if (typeof obj.url !== 'string' || !/^https?:\/\//i.test(obj.url)) return { ok: false, error: 'bad-url' };
      out.url = obj.url;
    }
    if (a === 'scroll') {
      if (obj.dir != null && obj.dir !== 'up' && obj.dir !== 'down') return { ok: false, error: 'bad-dir' };
      out.dir = (obj.dir === 'up') ? 'up' : 'down';
      if (obj.ref != null) {
        if (typeof obj.ref !== 'number' || !Number.isInteger(obj.ref) || obj.ref < 1) {
          return { ok: false, error: 'bad-ref' };
        }
        out.ref = obj.ref;
      }
    }
    if (a === 'wait') {
      if (obj.ms != null && (typeof obj.ms !== 'number' || !isFinite(obj.ms))) return { ok: false, error: 'bad-ms' };
      out.ms = obj.ms == null ? 1000 : Math.max(100, Math.min(5000, Math.round(obj.ms)));
    }
    if (obj.note != null) {
      if (typeof obj.note !== 'string') return { ok: false, error: 'bad-note' };
      out.note = cleanText(obj.note, 500);
    }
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
    /* Post-scroll check: caller sets inViewport only after
     * scrolling; a target still outside the viewport is stale,
     * never clicked at a clamped edge point. */
    if (current.inViewport === false) return { decision: 'stale', reason: 'not-in-viewport' };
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

  /* ---------- bulk keys (user's own keys, per provider) ----------
   * A lane holds keys[] (legacy key = keys[0]). Keys live only in
   * storage.local, are shown masked (count + last 4), never logged
   * and never put in a model prompt. Rotation tries the next key of
   * the same provider on 429/401, then the next provider. Cooldown
   * identity is a HASH of the key, never the value. */
  var MAX_KEYS_PER_LANE = 50;
  function parseBulkKeys(text) {
    var seen = {};
    var out = [];
    String(text == null ? '' : text).split(/[\s,;]+/).forEach(function (tok) {
      var k = tok.trim().replace(/^["']+|["']+$/g, '');
      if (!k || k.length < 8 || k.length > 512) return;
      if (seen[k]) return;
      seen[k] = 1;
      if (out.length < MAX_KEYS_PER_LANE) out.push(k);
    });
    return out;
  }
  function laneKeys(lane) {
    if (!lane) return [];
    var keys = Array.isArray(lane.keys) ? lane.keys.filter(function (k) { return !!k; }) : [];
    if (!keys.length && lane.key) keys = [lane.key];
    var seen = {};
    return keys.filter(function (k) {
      if (seen[k]) return false;
      seen[k] = 1;
      return true;
    }).slice(0, MAX_KEYS_PER_LANE);
  }
  function maskKeys(keys) {
    return (keys || []).map(function (k) { return maskKey(k); });
  }
  function keyIdentity(lane, key) {
    return [lane && lane.id || '', originOf(lane && lane.baseUrl || ''),
      lane && lane.model || '', hashString(String(key || ''))].join('|');
  }
  function applyKeyCooldown(cooldowns, lane, key, status, now) {
    cooldowns = cooldowns || {};
    cooldowns[keyIdentity(lane, key)] =
      (now == null ? Date.now() : now) + cooldownForStatus(status);
    return cooldowns;
  }
  function clearKeyCooldown(cooldowns, lane, key) {
    if (cooldowns) delete cooldowns[keyIdentity(lane, key)];
    return cooldowns;
  }

  /* A key is bound to the origin it was entered for. Changing the
   * preset or the base origin clears the keys (unless NEW keys were
   * typed in the same edit, which then bind to the new origin), so a
   * Gemini key can never be sent to a different provider by accident.
   * Fixing/changing a key clears its cooldown. */
  function applyPresetToLane(lane, preset) {
    lane = lane || {}; preset = preset || {};
    var oldOrigin = originOf(lane.baseUrl || '');
    var newOrigin = originOf(preset.baseUrl || '');
    var keys = laneKeys(lane);
    var out = {
      id: lane.id, name: preset.name || lane.name || '',
      baseUrl: preset.baseUrl || '', model: preset.model || '',
      key: keys[0] || '', keys: keys, keyOrigin: lane.keyOrigin || oldOrigin,
      enabled: lane.enabled !== false, cooldownUntil: lane.cooldownUntil || 0
    };
    if (keys.length && newOrigin !== out.keyOrigin) {
      out.key = ''; out.keys = []; out.keyOrigin = '';
    }
    return out;
  }
  function bindLaneKey(prev, next) {
    prev = prev || {}; next = next || {};
    var prevKeys = laneKeys(prev);
    var nextKeys = laneKeys(next);
    /* freshKeys = keys pasted in THIS edit. When the caller merges
     * old + pasted keys and the origin changed, only the newly
     * pasted keys may bind to the new origin — merged old keys are
     * dropped, never carried across providers. */
    var freshKeys = Array.isArray(next.freshKeys)
      ? laneKeys({ keys: next.freshKeys }) : null;
    var out = {
      id: next.id || prev.id, name: next.name || '', baseUrl: next.baseUrl || '',
      model: next.model || '', key: nextKeys[0] || '', keys: nextKeys,
      enabled: next.enabled !== false, cooldownUntil: next.cooldownUntil || 0,
      keyOrigin: ''
    };
    var newOrigin = originOf(out.baseUrl);
    if (!nextKeys.length) return out;
    var bound = prev.keyOrigin || '';
    if (freshKeys !== null) {
      if (bound && bound === newOrigin) {
        out.keyOrigin = bound; /* same origin: merged keys stay */
      } else if (freshKeys.length) {
        out.keys = freshKeys; out.key = freshKeys[0];
        out.keyOrigin = newOrigin;
        out.cooldownUntil = 0;
      } else if (bound && bound !== newOrigin) {
        out.key = ''; out.keys = []; /* origin changed, nothing fresh */
      } else {
        out.keyOrigin = ''; /* legacy unbound: never silently rebind */
      }
      return out;
    }
    var sameKeys = prevKeys.length === nextKeys.length &&
      prevKeys.every(function (k, i) { return k === nextKeys[i]; });
    if (sameKeys) {
      if (!bound) { out.keyOrigin = ''; return out; }
      if (bound !== newOrigin) { out.key = ''; out.keys = []; return out; }
      out.keyOrigin = bound;
    } else {
      /* Without freshKeys the caller asserts nextKeys were entered
       * for this origin; drop any that are also previous keys when
       * the origin changed, so a merged list cannot smuggle them. */
      if (bound && bound !== newOrigin && prevKeys.length) {
        var kept = nextKeys.filter(function (k) { return prevKeys.indexOf(k) === -1; });
        out.keys = kept; out.key = kept[0] || '';
        if (!kept.length) return out;
      }
      out.keyOrigin = newOrigin;
      out.cooldownUntil = 0;
    }
    return out;
  }
  /* Legacy migration on load: bind only when the lane is a known preset
   * and its base origin still matches that preset. Anything else is
   * left unbound rather than guessed. */
  function migrateLegacyLane(lane) {
    lane = lane || {};
    var keys = laneKeys(lane);
    var out = Object.assign({}, lane, { key: keys[0] || '', keys: keys });
    if (keys.length && !out.keyOrigin) {
      var preset = PRESETS.find(function (pr) { return pr.id === lane.id; });
      if (preset && preset.baseUrl && originOf(preset.baseUrl) === originOf(lane.baseUrl || '')) {
        out.keyOrigin = originOf(lane.baseUrl);
      }
    }
    return out;
  }

  /* Lane ids must be unique: lanes are matched by id (never index)
   * for keys/cooldowns, so a duplicate id would move keys between
   * lanes. New ids carry time + randomness and are checked against
   * the existing set; stored duplicates are renamed on load (the
   * renamed lane keeps its own keys, its old cooldown is orphaned). */
  function uniqueLaneId(existing) {
    var taken = {};
    (existing || []).forEach(function (x) {
      var id = typeof x === 'string' ? x : (x && x.id);
      if (id) taken[id] = 1;
    });
    var base = 'lane-' + Date.now().toString(36) + '-' +
      Math.random().toString(36).slice(2, 8);
    var id = base, n = 2;
    while (taken[id]) id = base + '-' + (n++);
    return id;
  }
  function dedupeLaneIds(lanes) {
    var seen = {};
    return (lanes || []).map(function (lane) {
      var out = Object.assign({}, lane);
      if (!out.id || seen[out.id]) out.id = uniqueLaneId(Object.keys(seen));
      seen[out.id] = 1;
      return out;
    });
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
    if (!lane.baseUrl || !lane.model || !laneKeys(lane).length) return false;
    if (!validateBaseUrl(lane.baseUrl).ok) return false;
    /* A present key with no recorded origin binding is NOT usable. */
    if (!lane.keyOrigin || lane.keyOrigin !== originOf(lane.baseUrl)) return false;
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

  /* Flattened rotation order: provider 1 key 1..n, provider 2 key 1..n.
   * Keys on cooldown are skipped; a provider-level cooldown skips the
   * whole lane. Entries carry the key for the Authorization header
   * only — callers must log maskKey(entry.key), never the value. */
  function laneKeyOrder(lanes, now, cooldowns) {
    now = now == null ? Date.now() : now;
    var out = [];
    laneOrder(lanes, now, null, cooldowns).forEach(function (lane) {
      laneKeys(lane).forEach(function (key) {
        if (cooldowns && cooldowns[keyIdentity(lane, key)] > now) return;
        out.push({ lane: lane, key: key, keyId: keyIdentity(lane, key) });
      });
    });
    return out;
  }

  function cooldownForStatus(status) {
    if (status === 429) return 60 * 1000;
    if (status === 401 || status === 403) return 10 * 60 * 1000;
    if (status >= 500) return 30 * 1000;
    if (status === 400 || status === 404 || status === 422) return 30 * 1000;
    return 15 * 1000;
  }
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
      (opts.notice ? 'বিশেষ নোট: ' + redactSensitiveText(cleanText(opts.notice, 300)) + '\n' : '') +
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

  var CAPTURED_TAB_TTL_MS = 15 * 60 * 1000;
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
    /* Captured tab expires and is rejected if the tab has since been
     * reused for a different origin (tab-id reuse / navigation away):
     * fall through to activated/active/fallback instead of pinning a
     * page the user did not open the panel from. */
    var capturedFresh = opts.captured &&
      (opts.captured.at == null ||
        (opts.now == null ? Date.now() : opts.now) - opts.captured.at <= CAPTURED_TAB_TTL_MS);
    if (capturedFresh && byId[opts.captured.id]) {
      var capTab = byId[opts.captured.id];
      if (!opts.captured.url || originOf(opts.captured.url) === originOf(capTab.url)) {
        return { tab: capTab, source: 'captured' };
      }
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
      /* Hide rather than wrap/clip: badge needs ~22px at the right. */
      if (r.left > vw - 24 || r.top > vh - 16) return;
      if (r.width === 0 && r.height === 0) return;
      out.push({ ref: el.ref, x: Math.round(r.left), y: Math.round(r.top) });
    });
    return out;
  }

  function scrollBehavior(reducedMotion) {
    return reducedMotion ? 'auto' : 'smooth';
  }

  /* Overlay identity is NEVER decided from page-settable attributes
   * (id / data-*): a page could spoof them to hide a real control
   * from the snapshot or fake occlusion. content.js compares node
   * identity against the host it created. This helper therefore
   * trusts nothing and always returns false. */
  function isCursorOverlayNode(node) {
    return false;
  }

  /* ---------- Tier 0: local no-model commands ----------
   * Deterministic Bengali/English parser for a few exact commands.
   * Anything else returns null and goes to the model. Safety gates
   * (Block origin, navigate confirmation, secret pause) still apply
   * in the panel loop — local only means no model call. */
  var KNOWN_SITES = {
    youtube: 'https://www.youtube.com', 'ইউটিউব': 'https://www.youtube.com',
    facebook: 'https://www.facebook.com', 'ফেসবুক': 'https://www.facebook.com',
    google: 'https://www.google.com', 'গুগল': 'https://www.google.com',
    github: 'https://github.com', wikipedia: 'https://www.wikipedia.org',
    'উইকিপিডিয়া': 'https://www.wikipedia.org'
  };
  function parseLocalCommand(goal) {
    var g = cleanText(goal || '', 300);
    var low = g.toLowerCase();
    if (!g) return null;
    if (/^(stop|থামো|থামুন|বন্ধ করো|বন্ধ করুন)[.!।]?$/i.test(g)) {
      return { a: 'stop', local: true };
    }
    if (/^(back|go back|পেছনে যাও|পেছনে যান|আগের পেজে যাও|আগের পেজে যান)[.!।]?$/i.test(g)) {
      return { a: 'back', local: true };
    }
    if (/^(scroll down|নিচে স্ক্রল( করো| করুন)?|নিচে যাও|নিচে যান)[.!।]?$/i.test(g)) {
      return { a: 'scroll', dir: 'down', local: true };
    }
    if (/^(scroll up|উপরে স্ক্রল( করো| করুন)?|উপরে যাও|উপরে যান)[.!।]?$/i.test(g)) {
      return { a: 'scroll', dir: 'up', local: true };
    }
    var m = g.match(/^(?:search|খুঁজো|খুঁজুন|অনুসন্ধান করো|অনুসন্ধান করুন)\s*[:：]?\s+(.+)$/i) ||
      g.match(/^(.+?)\s+(?:খুঁজো|খুঁজুন|search করো|search করুন)$/i);
    if (m && m[1].trim()) {
      return { a: 'navigate', local: true,
        url: 'https://www.google.com/search?q=' + encodeURIComponent(m[1].trim()) };
    }
    m = g.match(/^(?:open|খোলো|খুলুন|যাও|যান)\s+(.+)$/i) ||
      g.match(/^(.+?)\s+(?:খোলো|খুলুন)$/i);
    if (m) {
      var dest = m[1].trim().replace(/[.!।]+$/, '');
      if (KNOWN_SITES[dest.toLowerCase()]) {
        return { a: 'navigate', local: true, url: KNOWN_SITES[dest.toLowerCase()] };
      }
      if (/^https?:\/\/\S+$/i.test(dest)) return { a: 'navigate', local: true, url: dest };
      if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(dest)) {
        return { a: 'navigate', local: true, url: 'https://' + dest };
      }
      return null;
    }
    if (/^https?:\/\/\S+$/i.test(g)) return { a: 'navigate', local: true, url: g };
    return null;
  }

  /* ---------- route cache (limited, verified replay) ----------
   * Only navigate/scroll/back/wait and non-consequential, non-secret
   * clicks are cacheable. Type steps (typed text), secret steps and
   * consequential steps are NEVER cached. Replay revalidates each
   * step against a fresh snapshot and self-heals to the model on any
   * mismatch. */
  var ROUTE_CACHE_MAX = 50;
  var ROUTE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  function routeCacheKey(origin, goal) {
    return hashString(String(origin || '') + '|' +
      cleanText(goal || '', 300).toLowerCase());
  }
  /* A navigate step is cacheable only as a clean origin+path URL:
   * no query/fragment (credential or search terms), no embedded
   * credentials, no sensitive path segment. Anything else is not
   * stored at all — a redacted URL would replay to the wrong page,
   * and a raw one would persist a credential in storage. */
  /* Short token-like segment (/a/Ab3dEf7, /x/9f3ka2, /a/Ab3def,
   * /a/x9k2m): too short for isTokenSegment, still a credential-
   * shaped path part that must not persist in the route cache.
   * Any 6+ letter+digit mix counts, as does a 5-char mix with
   * 2+ digits or a separator, and a bare 6+ digit id. Ordinary
   * page2 / mp3 / html5 / 2026 survive. Product ids matching
   * this simply do not get cached — the safe direction. */
  function isShortTokenSegment(seg) {
    var decoded = String(seg || '');
    try { decoded = decodeURIComponent(decoded); } catch (e) {}
    if (/^[0-9]{6,}$/.test(decoded)) return true;
    if (!/^[A-Za-z0-9_-]{5,}$/.test(decoded)) return false;
    if (!/[A-Za-z]/.test(decoded) || !/[0-9]/.test(decoded)) return false;
    if (decoded.length >= 6) return true;
    var digits = (decoded.match(/[0-9]/g) || []).length;
    return digits >= 2 || /[-_]/.test(decoded);
  }
  function isCacheableNavigateUrl(url) {
    var u;
    try { u = new URL(String(url || '')); } catch (e) { return false; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    if (u.username || u.password || u.search || u.hash) return false;
    /* Private/LAN/localhost destinations never persist. */
    if (isPrivateHost(u.hostname)) return false;
    if (isSensitiveActionPath(u.pathname)) return false;
    if (u.pathname.split('/').some(isSensitiveSegment)) return false;
    if (u.pathname.split('/').some(isTokenSegment)) return false;
    if (u.pathname.split('/').some(isShortTokenSegment)) return false;
    if (hasSensitiveText(u.pathname)) return false;
    return true;
  }
  function isCacheableStep(step) {
    if (!step) return false;
    if (step.a === 'navigate') return isCacheableNavigateUrl(step.url);
    if (step.a === 'scroll' || step.a === 'back' || step.a === 'wait') return true;
    if (step.a === 'click') {
      return !!step.fingerprint && !step.consequential && !step.secret;
    }
    return false;
  }
  function findRouteTarget(elements, fingerprint) {
    var matches = (elements || []).filter(function (e) {
      return e.fingerprint === fingerprint;
    });
    return matches.length === 1 ? matches[0] : null;
  }
  function pruneRouteCache(cache, now) {
    now = now == null ? Date.now() : now;
    var entries = Object.keys(cache || {}).map(function (k) {
      return { k: k, v: cache[k] };
    }).filter(function (e) {
      return e.v && Array.isArray(e.v.steps) && e.v.steps.length &&
        e.v.steps.every(isCacheableStep) &&
        now - (e.v.updatedAt || 0) <= ROUTE_CACHE_TTL_MS;
    }).sort(function (a, b) { return (b.v.updatedAt || 0) - (a.v.updatedAt || 0); });
    var out = {};
    entries.slice(0, ROUTE_CACHE_MAX).forEach(function (e) { out[e.k] = e.v; });
    return out;
  }

  /* ---------- timing stats ---------- */
  function percentile(values, p) {
    var v = (values || []).filter(function (x) { return isFinite(x); })
      .slice().sort(function (a, b) { return a - b; });
    if (!v.length) return 0;
    var idx = Math.min(v.length - 1, Math.max(0, Math.ceil(p / 100 * v.length) - 1));
    return Math.round(v[idx]);
  }
  function timingSummary(values) {
    return { count: (values || []).length,
      p50: percentile(values, 50), p95: percentile(values, 95) };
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
    redactSensitiveText: redactSensitiveText, redactKeyShaped: redactKeyShaped,
    hasSensitiveText: hasSensitiveText, schemeOf: schemeOf, redactUrl: redactUrl,
    redactDestination: redactDestination, digitCount: digitCount,
    hashString: hashString, fingerprint: fingerprint,
    isSecretElement: isSecretElement, isSensitiveValueElement: isSensitiveValueElement,
    classifySafety: classifySafety, safetyAckKey: safetyAckKey,
    isConsequentialLabel: isConsequentialLabel, isAuthElement: isAuthElement,
    effectiveFormAction: effectiveFormAction, clickDestination: clickDestination,
    submitDestination: submitDestination, actualDestination: actualDestination,
    isSensitiveActionPath: isSensitiveActionPath,
    hasSensitiveActionQuery: hasSensitiveActionQuery,
    isConsequentialElement: isConsequentialElement,
    isPaymentOrDeleteLabel: isPaymentOrDeleteLabel,
    isPaymentOrDeleteElement: isPaymentOrDeleteElement,
    confirmationDecision: confirmationDecision, destinationDecision: destinationDecision,
    isSearchContext: isSearchContext,
    isPrivateHost: isPrivateHost, navigateRisk: navigateRisk,
    siteModeFor: siteModeFor, originOf: originOf,
    formatSnapshot: formatSnapshot, snapshotSignature: snapshotSignature,
    viewportFirst: viewportFirst,
    validateAction: validateAction, parseAction: parseAction,
    actionSignature: actionSignature, detectLoop: detectLoop,
    decideRevalidation: decideRevalidation,
    trimHistory: trimHistory,
    validateBaseUrl: validateBaseUrl, applyPresetToLane: applyPresetToLane,
    bindLaneKey: bindLaneKey, laneIdentity: laneIdentity, applyCooldown: applyCooldown,
    MAX_KEYS_PER_LANE: MAX_KEYS_PER_LANE, parseBulkKeys: parseBulkKeys,
    laneKeys: laneKeys, maskKeys: maskKeys, keyIdentity: keyIdentity,
    applyKeyCooldown: applyKeyCooldown, clearKeyCooldown: clearKeyCooldown,
    migrateLegacyLane: migrateLegacyLane, laneKeyOrder: laneKeyOrder,
    uniqueLaneId: uniqueLaneId, dedupeLaneIds: dedupeLaneIds,
    remainingMs: remainingMs, modelTimeoutMs: modelTimeoutMs,
    isWebTab: isWebTab, choosePinnedTab: choosePinnedTab,
    CAPTURED_TAB_TTL_MS: CAPTURED_TAB_TTL_MS,
    laneUsable: laneUsable, laneOrder: laneOrder,
    cooldownForStatus: cooldownForStatus, shouldFailover: shouldFailover,
    providerKind: providerKind, buildModelRequest: buildModelRequest,
    maskKey: maskKey, buildMessages: buildMessages,
    classifyChange: classifyChange,
    parseLocalCommand: parseLocalCommand,
    routeCacheKey: routeCacheKey, isCacheableStep: isCacheableStep,
    isCacheableNavigateUrl: isCacheableNavigateUrl,
    findRouteTarget: findRouteTarget, pruneRouteCache: pruneRouteCache,
    percentile: percentile, timingSummary: timingSummary
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Logic;
if (typeof globalThis !== 'undefined') globalThis.BrowserAgentLogic = Logic;
