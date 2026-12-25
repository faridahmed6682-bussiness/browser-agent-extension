/* Nexus server client: pairing-code login + free-lane / coding SSE.
 * Fixed origin only (no user-editable base URL => no SSRF via a
 * pasted server address). The pairing code is the server's
 * per-install token; it is sent ONLY to this origin, stored by the
 * panel in storage.local after a successful pair, never logged. */
(function () {
  'use strict';
  var SERVER_ORIGIN = 'https://website-builder-agent-1vp3.onrender.com';

  function normalizePairingCode(raw) {
    return String(raw == null ? '' : raw).replace(/[\s-]+/g, '').trim();
  }
  function isPlausiblePairingCode(raw) {
    var c = normalizePairingCode(raw);
    /* Site shows a 6-digit pairing code; the long form is the
     * per-install server token. Both redeem at /api/auth/pair. */
    if (/^\d{6}$/.test(c)) return true;
    return c.length >= 16 && c.length <= 256 && /^[A-Za-z0-9._~+/=]+$/.test(c);
  }
  function authHeaders(token) {
    return { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token };
  }
  /* POST /api/auth/pair {token} -> {success:true}; then verify the
   * bearer works on an auth-gated route before the panel stores it. */
  async function pairWithServer(fetchFn, rawCode, signal) {
    var code = normalizePairingCode(rawCode);
    if (!isPlausiblePairingCode(code)) return { ok: false, error: 'bad-code' };
    var res;
    try {
      res = await fetchFn(SERVER_ORIGIN + '/api/auth/pair', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(/^\d{6}$/.test(code) ? { code: code } : { token: code }),
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: signal
      });
    } catch (e) { return { ok: false, error: 'network' }; }
    if (res.status === 401) return { ok: false, error: 'wrong-code' };
    if (!res.ok) return { ok: false, error: 'http-' + res.status };
    var data = await res.json().catch(function () { return null; });
    if (!data || data.success !== true) return { ok: false, error: 'bad-response' };
    /* Server issues ext_<pairingId> for extensions: presenting the
     * raw code/id as Bearer would collide with Firebase ID-token
     * parsing on free-lane/coding routes. Store only ext_ form. */
    var extToken = typeof data.extensionToken === 'string'
      && /^ext_[0-9a-f]{32}$/.test(data.extensionToken) ? data.extensionToken : '';
    var token = extToken || (/^\d{6}$/.test(code) ? '' : code);
    if (!token) return { ok: false, error: 'bad-response' };
    var check;
    try {
      check = await fetchFn(SERVER_ORIGIN + (extToken ? '/api/auth/me' : '/api/models/chain'), {
        method: 'GET', headers: authHeaders(token),
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: signal
      });
    } catch (e) { return { ok: false, error: 'network' }; }
    if (!check.ok) return { ok: false, error: 'verify-' + check.status };
    if (extToken) {
      var me = await check.json().catch(function () { return null; });
      if (!me || !me.pairingId || !me.registered || me.revoked) return { ok: false, error: 'verify-me' };
    }
    return { ok: true, token: token };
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

  /* One /api/gemini/chat turn, streamed. opts: {token, messages,
   * mode, sessionId, customSystemInstruction, signal, onEvent}.
   * Returns {ok, text, status} — text is the last full text/done. */
  async function streamChat(fetchFn, opts) {
    opts = opts || {};
    if (!opts.token) return { ok: false, error: 'not-paired', text: '' };
    var res;
    try {
      res = await fetchFn(SERVER_ORIGIN + '/api/gemini/chat', {
        method: 'POST', headers: authHeaders(opts.token),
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

  async function postJson(fetchFn, path, token, body, signal) {
    try {
      var res = await fetchFn(SERVER_ORIGIN + path, {
        method: 'POST', headers: authHeaders(token),
        body: JSON.stringify(body || {}),
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: signal
      });
      return { ok: res.ok, status: res.status };
    } catch (e) { return { ok: false, status: 0 }; }
  }
  function cancelTurn(fetchFn, token, sessionId) {
    return postJson(fetchFn, '/api/gemini/cancel', token, { sessionId: sessionId });
  }
  function answerQuestion(fetchFn, token, questionId, answers, skipped, notes) {
    return postJson(fetchFn, '/api/gemini/answer-question', token, {
      questionId: questionId, answers: answers || {},
      skipped: !!skipped, notes: notes || undefined
    });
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
        out.push({ kind: /^\+/.test(l) ? 'add' : (/^-/.test(l) ? 'del' : 'ctx'),
          text: l.slice(0, 220) });
      }
    }
    return out;
  }

  var api = {
    SERVER_ORIGIN: SERVER_ORIGIN,
    normalizePairingCode: normalizePairingCode,
    isPlausiblePairingCode: isPlausiblePairingCode,
    pairWithServer: pairWithServer,
    createSseParser: createSseParser,
    streamChat: streamChat,
    cancelTurn: cancelTurn,
    answerQuestion: answerQuestion,
    newSessionId: newSessionId,
    diffLines: diffLines
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof globalThis !== 'undefined') globalThis.BrowserAgentNexus = api;
})();
