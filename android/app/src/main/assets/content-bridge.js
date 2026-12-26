'use strict';
/*
 * Minimal WebExtension shim injected into the real Browser WebView right before
 * logic.js and content.js. Relays ONLY narrow allowlisted runtime messages and
 * reports direct user-touch takeover events to MainActivity.
 */
(function () {
  if (globalThis.__BA_CONTENT_BRIDGE_READY__) return;
  globalThis.__BA_CONTENT_BRIDGE_READY__ = true;

  var native = globalThis.__BA_CONTENT_NATIVE__ || null;
  var EXT_ID = 'browser-agent-android';
  var listeners = [];

  globalThis.__BA_CONTENT_DISPATCH__ = function (reqId, msgJson) {
    var msg = null;
    try { msg = JSON.parse(msgJson); } catch (e) { msg = null; }
    var responded = false;
    function sendResponse(resp) {
      if (responded) return;
      responded = true;
      if (native && typeof native.replyToPanel === 'function') {
        try { native.replyToPanel(String(reqId), JSON.stringify(resp === undefined ? { ok: true } : resp)); } catch (e) {}
      }
    }
    if (!msg || typeof msg !== 'object') {
      sendResponse({ ok: false, error: 'bad-message' });
      return;
    }
    var keptOpen = false;
    for (var i = 0; i < listeners.length; i++) {
      try {
        var r = listeners[i](msg, { id: EXT_ID }, sendResponse);
        if (r === true) keptOpen = true;
      } catch (e) {
        sendResponse({ ok: false, error: String(e && e.message || e) });
        return;
      }
    }
    if (!keptOpen && !responded) {
      sendResponse({ ok: false, error: 'no-handler' });
    }
  };

  if (!globalThis.browser && !globalThis.chrome) {
    var api = {
      runtime: {
        id: EXT_ID,
        sendMessage: function (msg) {
          if (native && typeof native.relayMessage === 'function') {
            try { native.relayMessage(JSON.stringify(msg || {})); } catch (e) {}
          }
          return Promise.resolve({ ok: true });
        },
        onMessage: {
          addListener: function (fn) {
            if (typeof fn === 'function' && listeners.indexOf(fn) === -1) listeners.push(fn);
          },
          removeListener: function (fn) {
            var idx = listeners.indexOf(fn);
            if (idx !== -1) listeners.splice(idx, 1);
          }
        }
      }
    };
    globalThis.browser = api;
    globalThis.chrome = api;
  }

  // Detect real user interaction on the web page so the agent pauses for takeover.
  var lastTouchReport = 0;
  function reportUserTouch(ev) {
    if (!ev || !ev.isTrusted || !native || typeof native.onUserInteraction !== 'function') return;
    var now = Date.now();
    if (now - lastTouchReport < 800) return;
    lastTouchReport = now;
    try { native.onUserInteraction(ev.type || 'touch'); } catch (e) {}
  }
  document.addEventListener('pointerdown', reportUserTouch, { capture: true, passive: true });
  document.addEventListener('input', reportUserTouch, { capture: true, passive: true });
})();
