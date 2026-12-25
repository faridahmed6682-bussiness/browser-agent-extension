/* Nexus server client: pairing-code redemption (x-nexus-pairing) +
 * free-lane / coding SSE.
 * Fixed origin only (no user-editable base URL => no SSRF via a
 * pasted server address). The 6-digit pairing code is redeemed at
 * POST /api/auth/pair for a server-issued pairingId. Every
 * authenticated request sends `x-nexus-pairing: <pairingId>` (NOT
 * Authorization: Bearer). Stored only in storage.local, masked in
 * UI, never logged. */
(function () {
  'use strict';
  var SERVER_ORIGIN = 'https://website-builder-agent-1vp3.onrender.com';

  function normalizePairingCode(raw) {
    return String(raw == null ? '' : raw).replace(/[\s-]+/g, '').trim();
  }
  /* Accepts 6-digit pairing codes (e.g. 123456 or 123-456) and
   * longer alphanumeric pairing tokens (6..256 chars). */
  function isPlausiblePairingCode(raw) {
    var c = normalizePairingCode(raw);
    if (/^\d{6}$/.test(c)) return true;
    return c.length >= 16 && c.length <= 256 && /^[A-Za-z0-9._~+/=]+$/.test(c);
  }
  function isValidPairingId(raw) {
    var id = String(raw == null ? '' : raw).trim();
    return id.length >= 6 && id.length <= 256 && /^[A-Za-z0-9._:-]+$/.test(id);
  }
  function maskPairingId(raw) {
    var id = String(raw == null ? '' : raw).trim();
    if (!id) return '';
    if (id.length <= 4) return '••••';
    return '••••' + id.slice(-4);
  }
  function authHeaders(pairingId) {
    var id = String(pairingId || '').trim();
    /* Live server issues ext_<pairingId> and expects Bearer (raw id
     * collides with Firebase token parsing); older pairingId form
     * uses x-nexus-pairing. Support both, never send both. */
    if (/^ext_[0-9a-fA-F]{32}$/.test(id)) {
      return { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + id };
    }
    return { 'Content-Type': 'application/json', 'x-nexus-pairing': id };
  }
  function extractPairingId(data) {
    if (!data || typeof data !== 'object') return '';
    var cand = data.pairingId || data.pairing_id ||
      (data.data && (data.data.pairingId || data.data.pairing_id)) || '';
    cand = String(cand || '').trim();
    return isValidPairingId(cand) ? cand : '';
  }

  /* Redeem pairing code via POST /api/auth/pair -> {success, pairingId}.
   * Verifies the issued pairingId with `x-nexus-pairing` on an
   * auth-gated route before the panel stores it. Fails closed if the
   * server does not return a valid pairingId (never reuses the raw code). */
  async function pairWithServer(fetchFn, rawCode, signal) {
    var code = normalizePairingCode(rawCode);
    if (!isPlausiblePairingCode(code)) return { ok: false, error: 'bad-code' };
    var res;
    try {
      res = await fetchFn(SERVER_ORIGIN + '/api/auth/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code }),
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: signal
      });
    } catch (e) { return { ok: false, error: 'network' }; }
    if (res.status === 401 || res.status === 403) return { ok: false, error: 'wrong-code' };
    if (!res.ok) return { ok: false, error: 'http-' + res.status };
    var data = await res.json().catch(function () { return null; });
    if (!data || data.success === false) return { ok: false, error: 'bad-response' };
    var pairingId = extractPairingId(data);
    if (!pairingId) return { ok: false, error: 'missing-pairing-id' };
    var extToken = typeof data.extensionToken === 'string'
      && /^ext_[0-9a-fA-F]{32}$/.test(data.extensionToken) ? data.extensionToken : '';
    var check;
    try {
      check = await fetchFn(SERVER_ORIGIN + (extToken ? '/api/auth/me' : '/api/models/chain'), {
        method: 'GET',
        headers: authHeaders(extToken || pairingId),
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: signal
      });
    } catch (e) { return { ok: false, error: 'network' }; }
    if (check.status === 401 || check.status === 403) return { ok: false, error: 'verify-' + check.status };
    if (!check.ok) return { ok: false, error: 'verify-' + check.status };
    if (extToken) {
      var me = await check.json().catch(function () { return null; });
      if (!me || !me.pairingId || String(me.pairingId)!==String(pairingId) || !me.registered || me.revoked) {
        return { ok: false, error: 'verify-me' };
      }
    }
    return {
      ok: true,
      token: extToken || pairingId,
      pairingId: pairingId,
      label: typeof data.label === 'string' ? data.label.slice(0, 60) : '',
      masked: maskPairingId(pairingId)
    };
  }

  /* Incremental SSE parser: feed text chunks, get parsed events.
   * Handles \n\n and \r\n\r\n frames, multi-line data:, comments,
   * and a trailing partial frame kept in the buffer. */
  function createSseParser(onEvent) {
    var buffer = '';
    function dispatch(frame) {
      var dataLines = [];
      frame.split(/\r?\n/).forEach(function (line) {
        if (line.indexOf('data:') === 0) dataLines.push(line.slice(5).replace(/^ /, ''));
      });
      if (!dataLines.length) return;
      var raw = dataLines.join('\n').trim();
      if (!raw || raw === '[DONE]') return;
      try {
        var ev = JSON.parse(raw);
        if (ev && typeof ev === 'object') onEvent(ev);
      } catch (e) { /* one bad frame never kills the stream */ }
    }
    return {
      push: function (chunk) {
        buffer += String(chunk || '');
        var idx;
        while ((idx = buffer.search(/\r?\n\r?\n/)) !== -1) {
          var m = buffer.match(/\r?\n\r?\n/);
          dispatch(buffer.slice(0, idx));
          buffer = buffer.slice(idx + m[0].length);
        }
        if (buffer.length > 512000) buffer = buffer.slice(-512000);
      },
      end: function () { if (buffer.trim()) dispatch(buffer); buffer = ''; }
    };
  }

  /* One /api/gemini/chat turn, streamed. opts: {pairingId, messages,
   * mode, sessionId, customSystemInstruction, signal, onEvent}.
   * Sends `x-nexus-pairing` header (never Bearer). */
  async function streamChat(fetchFn, opts) {
    opts = opts || {};
    var pairingId = String(opts.pairingId || opts.token || '').trim();
    if (!isValidPairingId(pairingId)) return { ok: false, error: 'not-paired', text: '' };
    var res;
    try {
      res = await fetchFn(SERVER_ORIGIN + '/api/gemini/chat', {
        method: 'POST',
        headers: authHeaders(pairingId),
        body: JSON.stringify({
          messages: Array.isArray(opts.messages) ? opts.messages.slice(-24) : [],
          mode: opts.mode || 'coding',
          sessionId: opts.sessionId || undefined,
          origin: SERVER_ORIGIN,
          customSystemInstruction: opts.customSystemInstruction || undefined,
          bypassCache: !!opts.bypassCache
        }),
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: opts.signal
      });
    } catch (e) {
      return { ok: false, error: (opts.signal && opts.signal.aborted) ? 'aborted' : 'network', text: '' };
    }
    if (!res.ok) {
      if (res.body && res.body.cancel) res.body.cancel().catch(function () {});
      return { ok: false, error: 'http-' + res.status, status: res.status, text: '' };
    }
    var text = '';
    var sawError = '';
    var parser = createSseParser(function (ev) {
      if (ev.type === 'text' && typeof ev.text === 'string') text = ev.text;
      if (ev.type === 'done' && typeof ev.fullText === 'string' && ev.fullText) text = ev.fullText;
      if (ev.type === 'error') sawError = String(ev.error || 'server-error').slice(0, 300);
      if (opts.onEvent) opts.onEvent(ev);
    });
    try {
      if (res.body && res.body.getReader) {
        var reader = res.body.getReader();
        var decoder = new TextDecoder();
        for (;;) {
          var part = await reader.read();
          if (part.done) break;
          parser.push(decoder.decode(part.value, { stream: true }));
        }
        parser.push(decoder.decode());
      } else {
        parser.push(await res.text());
      }
      parser.end();
    } catch (e) {
      return { ok: false, error: (opts.signal && opts.signal.aborted) ? 'aborted' : 'stream', text: text };
    }
    if (sawError && !text) return { ok: false, error: sawError, text: '' };
    return { ok: true, text: text };
  }

  async function postJson(fetchFn, path, pairingId, body, signal) {
    var id = String(pairingId || '').trim();
    if (!isValidPairingId(id)) return { ok: false, status: 0, error: 'not-paired' };
    try {
      var res = await fetchFn(SERVER_ORIGIN + path, {
        method: 'POST',
        headers: authHeaders(id),
        body: JSON.stringify(body || {}),
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: signal
      });
      var data = await res.json().catch(function () { return null; });
      return { ok: res.ok, status: res.status, data: data };
    } catch (e) { return { ok: false, status: 0, error: 'network' }; }
  }
  function cancelTurn(fetchFn, pairingId, sessionId) {
    return postJson(fetchFn, '/api/gemini/cancel', pairingId, { sessionId: sessionId });
  }
  function answerQuestion(fetchFn, pairingId, questionId, answers, skipped, notes) {
    return postJson(fetchFn, '/api/gemini/answer-question', pairingId, {
      questionId: questionId, answers: answers || {},
      skipped: !!skipped, notes: notes || undefined
    });
  }
  function verifyBuild(fetchFn, pairingId, payload, signal) {
    return postJson(fetchFn, '/api/verify/build', pairingId, payload, signal);
  }
  function githubSync(fetchFn, pairingId, payload, signal) {
    return postJson(fetchFn, '/api/github/sync', pairingId, payload, signal);
  }
  function deployProject(fetchFn, pairingId, payload, signal) {
    return postJson(fetchFn, '/api/deploy', pairingId, payload, signal);
  }
  function newSessionId() {
    return 'ext-' + Date.now().toString(36) + '-' +
      Math.random().toString(36).slice(2, 12);
  }
  /* Unified-diff lines for the diff card (capped, A07-light). */
  function diffLines(text, cap) {
    var lines = String(text || '').split('\n');
    var out = [];
    var inDiff = false;
    for (var i = 0; i < lines.length && out.length < (cap || 120); i++) {
      var l = lines[i];
      if (/^```diff/.test(l)) { inDiff = true; continue; }
      if (inDiff && /^```/.test(l)) break;
      if (inDiff || /^(\+\+\+|---|@@|\+[^+]|-[^-])/.test(l)) {
        out.push({
          kind: /^\+/.test(l) ? 'add' : (/^-/.test(l) ? 'del' : 'ctx'),
          text: l.slice(0, 220)
        });
      }
    }
    return out;
  }

  var api = {
    SERVER_ORIGIN: SERVER_ORIGIN,
    normalizePairingCode: normalizePairingCode,
    isPlausiblePairingCode: isPlausiblePairingCode,
    isValidPairingId: isValidPairingId,
    maskPairingId: maskPairingId,
    authHeaders: authHeaders,
    pairWithServer: pairWithServer,
    createSseParser: createSseParser,
    streamChat: streamChat,
    cancelTurn: cancelTurn,
    answerQuestion: answerQuestion,
    verifyBuild: verifyBuild,
    githubSync: githubSync,
    deployProject: deployProject,
    newSessionId: newSessionId,
    diffLines: diffLines
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof globalThis !== 'undefined') globalThis.BrowserAgentNexus = api;
})();
