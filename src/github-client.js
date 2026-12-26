/* Direct GitHub client helpers: Device Flow + allowlisted REST API +
 * Actions failure-log extraction. Zero dependencies, MV3-CSP-safe.
 * Network calls to github.com / api.github.com run through background.js
 * (to avoid web-page CORS blocks) and are strictly host/path allowlisted.
 * Tokens are stored only in storage.local, masked in UI, never logged. */
(function () {
  'use strict';
  var GITHUB_ORIGIN = 'https://github.com';
  var API_ORIGIN = 'https://api.github.com';
  var DEVICE_VERIFY_URL = 'https://github.com/login/device';
  /* Public OAuth App client_id (device flow, no client_secret). */
  var DEFAULT_CLIENT_ID = 'Ov23lijyGxPIk4IApC26';
  var MAX_AUTO_FIX_ATTEMPTS = 3;
  var MAX_TREE_FILES = 200;

  var ALLOWED_API_PATTERNS = [
    { method: 'GET', re: /^\/user$/ },
    { method: 'GET', re: /^\/user\/repos(\?.*)?$/ },
    { method: 'GET', re: /^\/repos\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/branches(\?.*)?$/ },
    { method: 'GET', re: /^\/repos\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/git\/trees\/[A-Za-z0-9._%/-]+(\?.*)?$/ },
    { method: 'GET', re: /^\/repos\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/contents\/[^?#]+(\?ref=[A-Za-z0-9._%/-]+)?$/ },
    { method: 'GET', re: /^\/repos\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/git\/ref\/heads\/[A-Za-z0-9._/-]+$/ },
    { method: 'POST', re: /^\/repos\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/git\/refs$/ },
    { method: 'PUT', re: /^\/repos\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/contents\/[^?#]+$/ },
    { method: 'POST', re: /^\/repos\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/pulls$/ },
    /* Atomic hybrid push: blobs -> tree -> commit -> ref update
     * (single commit, ref moves only at the end). */
    { method: 'POST', re: /^\/repos\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/git\/blobs$/ },
    { method: 'POST', re: /^\/repos\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/git\/trees$/ },
    { method: 'POST', re: /^\/repos\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/git\/commits$/ },
    { method: 'GET', re: /^\/repos\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/git\/commits\/[a-f0-9]{40}$/ },
    { method: 'PATCH', re: /^\/repos\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/git\/refs\/heads\/[A-Za-z0-9._/-]+$/ },
    { method: 'GET', re: /^\/repos\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/actions\/runs(\?.*)?$/ },
    { method: 'GET', re: /^\/repos\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/actions\/runs\/\d+\/jobs(\?.*)?$/ },
    { method: 'GET', re: /^\/repos\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/actions\/jobs\/\d+\/logs$/ }
  ];

  function isValidClientId(raw) {
    var id = String(raw == null ? '' : raw).trim();
    return /^[A-Za-z0-9._-]{8,100}$/.test(id);
  }
  function isValidRepoFullName(repo) {
    var r = String(repo == null ? '' : repo).trim();
    if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(r)) return false;
    var parts = r.split('/');
    return parts[0] !== '.' && parts[0] !== '..' && parts[1] !== '.' && parts[1] !== '..';
  }
  function isValidBranchName(name) {
    var b = String(name == null ? '' : name).trim();
    if (!b || b.length > 120) return false;
    if (/^[/-]|[/.]$|\.\.|\/\/|@\{|\\|\s|[\x00-\x1f\x7f~^:?*[]/.test(b)) return false;
    return true;
  }
  function sanitizeFilePath(path) {
    var p = String(path == null ? '' : path).trim().replace(/^\/+/, '');
    if (!p || p.length > 300) return '';
    if (p.indexOf('\\') !== -1 || /[\x00-\x1f\x7f]/.test(p)) return '';
    var segs = p.split('/');
    for (var i = 0; i < segs.length; i++) {
      if (!segs[i] || segs[i] === '.' || segs[i] === '..') return '';
    }
    return segs.join('/');
  }
  function encodeRepoPath(path) {
    var clean = sanitizeFilePath(path);
    if (!clean) return '';
    return clean.split('/').map(encodeURIComponent).join('/');
  }
  function isAllowedApiPath(method, path) {
    var m = String(method || 'GET').toUpperCase();
    var p = String(path || '');
    if (!p.startsWith('/') || p.indexOf('..') !== -1 || p.indexOf('\\') !== -1) return false;
    if (p.length > 600 || /[\x00-\x1f\x7f#]/.test(p)) return false;
    /* Encoded separators/dots must not smuggle traversal past
     * the allowlist regexes. */
    if (/%(2e|5c|2f|00)/i.test(p)) return false;
    if (p.indexOf('//') !== -1) return false;
    return ALLOWED_API_PATTERNS.some(function (rule) {
      return rule.method === m && rule.re.test(p);
    });
  }
  function maskToken(token) {
    var t = String(token == null ? '' : token).trim();
    if (!t) return '';
    if (t.length <= 8) return '••••';
    var prefix = /^(gh[opsu]|github_pat)_/.test(t) ? t.slice(0, t.indexOf('_') + 1) : '';
    return prefix + '••••' + t.slice(-4);
  }
  function encodeUtf8Base64(text) {
    var str = String(text == null ? '' : text);
    if (typeof TextEncoder !== 'undefined' && typeof btoa === 'function') {
      var bytes = new TextEncoder().encode(str);
      var bin = '';
      for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin);
    }
    if (typeof Buffer !== 'undefined') return Buffer.from(str, 'utf8').toString('base64');
    throw new Error('base64-unsupported');
  }
  function decodeBase64Utf8(b64) {
    var clean = String(b64 || '').replace(/\s+/g, '');
    if (!clean) return '';
    if (typeof atob === 'function' && typeof TextDecoder !== 'undefined') {
      var bin = atob(clean);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder().decode(bytes);
    }
    if (typeof Buffer !== 'undefined') return Buffer.from(clean, 'base64').toString('utf8');
    return '';
  }

  function parseDeviceCodeResponse(data) {
    if (!data || typeof data !== 'object') return { ok: false, error: 'bad-response' };
    if (data.error) return { ok: false, error: String(data.error) };
    if (!data.device_code || !data.user_code) return { ok: false, error: 'missing-device-code' };
    function safeDeviceUrl(raw, fallback) {
      try {
        var u = new URL(String(raw || ''));
        if (u.protocol === 'https:' && u.hostname === 'github.com' &&
            !u.username && !u.password && u.pathname.indexOf('/login/device') === 0) {
          return u.toString();
        }
      } catch (e) {}
      return fallback;
    }
    var verifyUri = safeDeviceUrl(data.verification_uri, DEVICE_VERIFY_URL);
    var verifyComplete = safeDeviceUrl(data.verification_uri_complete, verifyUri);
    return {
      ok: true,
      deviceCode: String(data.device_code),
      userCode: String(data.user_code).slice(0, 32),
      verificationUri: verifyUri,
      verificationUriComplete: verifyComplete,
      expiresIn: Math.max(60, Math.min(3600, Number(data.expires_in) || 900)),
      interval: Math.max(5, Math.min(60, Number(data.interval) || 5))
    };
  }
  function parseAccessTokenResponse(data) {
    if (!data || typeof data !== 'object') return { status: 'error', error: 'bad-response' };
    if (data.access_token) {
      return {
        status: 'ok',
        token: String(data.access_token),
        scope: String(data.scope || ''),
        masked: maskToken(data.access_token)
      };
    }
    var err = String(data.error || 'unknown');
    if (err === 'authorization_pending') return { status: 'pending' };
    if (err === 'slow_down') {
      return { status: 'slow_down', interval: Math.max(10, Number(data.interval) || 10) };
    }
    if (err === 'expired_token') return { status: 'expired', error: err };
    if (err === 'access_denied') return { status: 'denied', error: err };
    return { status: 'error', error: err };
  }

  function filterTreeFiles(treeItems, cap) {
    var limit = Math.max(1, Math.min(500, cap || MAX_TREE_FILES));
    var skipRe = /^(node_modules|\.git|dist|build|\.next|coverage)\//;
    var binRe = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|eot|zip|crx|xpi|pdf|mp3|mp4|wasm)$/i;
    var out = [];
    var items = Array.isArray(treeItems) ? treeItems : [];
    for (var i = 0; i < items.length && out.length < limit; i++) {
      var item = items[i];
      if (!item || item.type !== 'blob') continue;
      var path = sanitizeFilePath(item.path);
      if (!path || skipRe.test(path) || binRe.test(path)) continue;
      out.push({ path: path, size: Number(item.size) || 0, sha: String(item.sha || '') });
    }
    out.sort(function (a, b) { return a.path.localeCompare(b.path); });
    return out;
  }

  function buildCommitPayload(opts) {
    opts = opts || {};
    var path = sanitizeFilePath(opts.path);
    var branch = String(opts.branch || '').trim();
    if (!path) return { ok: false, error: 'bad-path' };
    if (!isValidBranchName(branch)) return { ok: false, error: 'bad-branch' };
    var payload = {
      message: String(opts.message || ('Update ' + path)).slice(0, 200),
      content: encodeUtf8Base64(opts.content == null ? '' : opts.content),
      branch: branch
    };
    if (opts.sha && /^[a-f0-9]{40}$/i.test(String(opts.sha))) payload.sha = String(opts.sha);
    return { ok: true, path: path, payload: payload };
  }

  function buildPrPayload(opts) {
    opts = opts || {};
    var head = String(opts.head || '').trim();
    var base = String(opts.base || 'main').trim();
    var title = String(opts.title || '').trim().slice(0, 180);
    if (!isValidBranchName(head) || !isValidBranchName(base)) return { ok: false, error: 'bad-branch' };
    if (head === base) return { ok: false, error: 'same-branch' };
    if (!title) return { ok: false, error: 'missing-title' };
    return {
      ok: true,
      payload: {
        title: title,
        body: String(opts.body || '').slice(0, 4000),
        head: head,
        base: base
      }
    };
  }

  /* Redact secrets + keep only failure-relevant lines so CI logs stay
   * tiny on Galaxy A07 and never leak tokens into prompts. */
  function redactLogLine(line) {
    var s = String(line || '');
    if (typeof globalThis !== 'undefined' && globalThis.BrowserAgentLogic &&
        typeof globalThis.BrowserAgentLogic.redactSensitiveText === 'function') {
      s = globalThis.BrowserAgentLogic.redactSensitiveText(s);
    }
    return s
      .replace(/\b(gh[opsu]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{16,})\b/g, '[REDACTED_TOKEN]')
      .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]')
      .replace(/(x-nexus-pairing[:=]\s*)[A-Za-z0-9._:-]{6,}/gi, '$1[REDACTED]')
      .slice(0, 260);
  }
  function extractFailedLogSummary(logText, maxLines) {
    var cap = Math.max(5, Math.min(120, maxLines || 45));
    var raw = String(logText || '').replace(/\x1b\[[0-9;]*m/g, '');
    if (!raw.trim()) return '';
    var lines = raw.split(/\r?\n/);
    var errRe = /(error|fail(ed|ure)?|assert(ion)?|exception|syntaxerror|typeerror|referenceerror|not ok|exit code [1-9]|##\[error\]|ERR!|✗|×)/i;
    var picked = [];
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i].replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s*/, '').trim();
      if (!l) continue;
      if (errRe.test(l)) {
        picked.push(redactLogLine(l));
        if (picked.length >= cap) break;
      }
    }
    if (!picked.length) {
      picked = lines.slice(-Math.min(20, lines.length))
        .map(function (l) { return l.replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s*/, '').trim(); })
        .filter(Boolean)
        .map(redactLogLine);
    }
    return picked.join('\n').slice(0, 5000);
  }

  var api = {
    GITHUB_ORIGIN: GITHUB_ORIGIN,
    API_ORIGIN: API_ORIGIN,
    DEVICE_VERIFY_URL: DEVICE_VERIFY_URL,
    DEFAULT_CLIENT_ID: DEFAULT_CLIENT_ID,
    MAX_AUTO_FIX_ATTEMPTS: MAX_AUTO_FIX_ATTEMPTS,
    MAX_TREE_FILES: MAX_TREE_FILES,
    isValidClientId: isValidClientId,
    isValidRepoFullName: isValidRepoFullName,
    isValidBranchName: isValidBranchName,
    sanitizeFilePath: sanitizeFilePath,
    encodeRepoPath: encodeRepoPath,
    isAllowedApiPath: isAllowedApiPath,
    maskToken: maskToken,
    encodeUtf8Base64: encodeUtf8Base64,
    decodeBase64Utf8: decodeBase64Utf8,
    parseDeviceCodeResponse: parseDeviceCodeResponse,
    parseAccessTokenResponse: parseAccessTokenResponse,
    filterTreeFiles: filterTreeFiles,
    buildCommitPayload: buildCommitPayload,
    buildPrPayload: buildPrPayload,
    extractFailedLogSummary: extractFailedLogSummary
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof globalThis !== 'undefined') globalThis.BrowserAgentGitHub = api;
})();
