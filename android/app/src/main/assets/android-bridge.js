'use strict';
/*
 * Android WebExtension polyfill for panel.html running inside MainActivity.panelWebView.
 * Uses WebViewAssetLoader origin (https://appassets.androidplatform.net/ext/) so
 * getUserMedia, WebSockets (Gemini Live), and origin isolation work identically to MV3.
 */
(function () {
  if (typeof globalThis.__BA_ANDROID_NATIVE__ !== 'object' || !globalThis.__BA_ANDROID_NATIVE__) {
    return;
  }
  var native = globalThis.__BA_ANDROID_NATIVE__;
  var PANEL_ORIGIN = 'https://appassets.androidplatform.net';
  var PANEL_URL = PANEL_ORIGIN + '/ext/panel.html';
  var EXT_ID = 'browser-agent-android';

  var runtimeListeners = [];
  var storageListeners = [];
  var tabUpdatedListeners = [];
  var pendingTabCallbacks = Object.create(null);
  var pendingCounter = 0;

  function safeParse(raw, fallback) {
    try {
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function makeEvent(list) {
    return {
      addListener: function (fn) {
        if (typeof fn === 'function' && list.indexOf(fn) === -1) list.push(fn);
      },
      removeListener: function (fn) {
        var idx = list.indexOf(fn);
        if (idx !== -1) list.splice(idx, 1);
      },
      hasListener: function (fn) {
        return list.indexOf(fn) !== -1;
      }
    };
  }

  function callStorageChanged(changes) {
    for (var i = 0; i < storageListeners.length; i++) {
      try { storageListeners[i](changes, 'local'); } catch (e) {}
    }
  }

  function dispatchRuntimeMessage(msg, sender) {
    return new Promise(function (resolve) {
      var responded = false;
      function sendResponse(resp) {
        if (responded) return;
        responded = true;
        resolve(resp);
      }
      var keptOpen = false;
      for (var i = 0; i < runtimeListeners.length; i++) {
        try {
          var ret = runtimeListeners[i](msg, sender || { id: EXT_ID, url: PANEL_URL }, sendResponse);
          if (ret === true) keptOpen = true;
        } catch (e) {}
      }
      if (!keptOpen && !responded) {
        resolve({ ok: false });
      }
    });
  }

  // Hooks invoked from Kotlin via evaluateJavascript
  globalThis.__BA_ANDROID_EVENTS__ = {
    onTabUpdated: function (tabId, changeInfo, tab) {
      var ci = typeof changeInfo === 'string' ? safeParse(changeInfo, {}) : (changeInfo || {});
      var tb = typeof tab === 'string' ? safeParse(tab, {}) : (tab || {});
      for (var i = 0; i < tabUpdatedListeners.length; i++) {
        try { tabUpdatedListeners[i](tabId, ci, tb); } catch (e) {}
      }
    },
    onContentMessage: function (msgJson, senderJson) {
      var msg = safeParse(msgJson, null);
      var sender = safeParse(senderJson, { id: EXT_ID });
      if (!msg || typeof msg !== 'object') return;
      dispatchRuntimeMessage(msg, sender);
    },
    onTabMessageResponse: function (reqId, respJson) {
      var cb = pendingTabCallbacks[reqId];
      if (!cb) return;
      delete pendingTabCallbacks[reqId];
      cb.resolve(safeParse(respJson, { ok: false }));
    },
    onTabMessageError: function (reqId, errMsg) {
      var cb = pendingTabCallbacks[reqId];
      if (!cb) return;
      delete pendingTabCallbacks[reqId];
      cb.reject(new Error(String(errMsg || 'Receiving end does not exist')));
    },
    onTakeoverState: function (paused, reason) {
      dispatchRuntimeMessage(
        { type: 'android-takeover-state', paused: !!paused, reason: String(reason || '') },
        { id: EXT_ID, url: PANEL_URL }
      );
    }
  };

  var api = {
    runtime: {
      id: EXT_ID,
      lastError: null,
      getURL: function (p) {
        var clean = String(p || '').replace(/^\/+/, '');
        return PANEL_ORIGIN + '/ext/' + clean;
      },
      sendMessage: function (msg) {
        try {
          var raw = native.runtimeSendMessage(JSON.stringify(msg || {}));
          var parsed = safeParse(raw, { ok: false });
          if (parsed && parsed.__asyncReqId) {
            return new Promise(function (resolve, reject) {
              pendingTabCallbacks[parsed.__asyncReqId] = { resolve: resolve, reject: reject };
            });
          }
          return Promise.resolve(parsed);
        } catch (e) {
          return Promise.resolve({ ok: false, error: 'bridge-error' });
        }
      },
      onMessage: makeEvent(runtimeListeners)
    },
    storage: {
      onChanged: makeEvent(storageListeners),
      local: {
        get: function (keys) {
          try {
            var spec = keys == null ? null : (Array.isArray(keys) ? keys : (typeof keys === 'string' ? [keys] : Object.keys(keys)));
            var raw = native.storageGet(spec == null ? '' : JSON.stringify(spec));
            var out = safeParse(raw, {});
            if (keys && typeof keys === 'object' && !Array.isArray(keys)) {
              Object.keys(keys).forEach(function (k) {
                if (!Object.prototype.hasOwnProperty.call(out, k)) out[k] = keys[k];
              });
            }
            return Promise.resolve(out);
          } catch (e) {
            return Promise.resolve({});
          }
        },
        set: function (obj, cb) {
          api.runtime.lastError = null;
          try {
            if (obj && typeof obj === 'object') {
              native.storageSet(JSON.stringify(obj));
              var changes = {};
              Object.keys(obj).forEach(function (k) {
                changes[k] = { newValue: obj[k] };
              });
              callStorageChanged(changes);
            }
          } catch (e) {
            api.runtime.lastError = { message: String(e && e.message || e) };
          }
          if (typeof cb === 'function') {
            cb();
            return undefined;
          }
          return Promise.resolve();
        },
        remove: function (keys, cb) {
          api.runtime.lastError = null;
          try {
            var list = Array.isArray(keys) ? keys : [String(keys)];
            native.storageRemove(JSON.stringify(list));
            var changes = {};
            list.forEach(function (k) { changes[k] = { newValue: undefined }; });
            callStorageChanged(changes);
          } catch (e) {
            api.runtime.lastError = { message: String(e && e.message || e) };
          }
          if (typeof cb === 'function') {
            cb();
            return undefined;
          }
          return Promise.resolve();
        }
      }
    },
    tabs: {
      onUpdated: makeEvent(tabUpdatedListeners),
      getCurrent: function () {
        return Promise.resolve({ id: 0, url: PANEL_URL, title: document.title || 'Browser Agent', active: true, windowId: 1 });
      },
      query: function (queryInfo) {
        try {
          var raw = native.tabsQuery(JSON.stringify(queryInfo || {}));
          return Promise.resolve(safeParse(raw, []));
        } catch (e) {
          return Promise.resolve([]);
        }
      },
      get: function (tabId) {
        try {
          var raw = native.tabsGet(Number(tabId));
          return Promise.resolve(safeParse(raw, null));
        } catch (e) {
          return Promise.resolve(null);
        }
      },
      create: function (opts) {
        try {
          var raw = native.tabsCreate(JSON.stringify(opts || {}));
          return Promise.resolve(safeParse(raw, null));
        } catch (e) {
          return Promise.reject(e);
        }
      },
      update: function (tabId, props) {
        try {
          var raw = native.tabsUpdate(Number(tabId), JSON.stringify(props || {}));
          return Promise.resolve(safeParse(raw, null));
        } catch (e) {
          return Promise.reject(e);
        }
      },
      remove: function (tabId) {
        try {
          native.tabsRemove(Number(tabId));
          return Promise.resolve();
        } catch (e) {
          return Promise.reject(e);
        }
      },
      goBack: function (tabId) {
        try {
          native.tabsGoBack(tabId == null ? -1 : Number(tabId));
          return Promise.resolve();
        } catch (e) {
          return Promise.reject(e);
        }
      },
      sendMessage: function (tabId, msg) {
        var reqId = 't_' + (++pendingCounter) + '_' + Date.now();
        return new Promise(function (resolve, reject) {
          pendingTabCallbacks[reqId] = { resolve: resolve, reject: reject };
          try {
            native.tabsSendMessage(reqId, Number(tabId), JSON.stringify(msg || {}));
          } catch (e) {
            delete pendingTabCallbacks[reqId];
            reject(e);
          }
          setTimeout(function () {
            if (pendingTabCallbacks[reqId]) {
              delete pendingTabCallbacks[reqId];
              reject(new Error('Tab message timeout'));
            }
          }, 25000);
        });
      }
    },
    scripting: {
      executeScript: function (details) {
        try {
          var raw = native.scriptingExecute(JSON.stringify(details || {}));
          var res = safeParse(raw, { ok: false });
          if (!res.ok) return Promise.reject(new Error(res.error || 'Injection failed'));
          return Promise.resolve([{ result: true }]);
        } catch (e) {
          return Promise.reject(e);
        }
      }
    },
    permissions: {
      contains: function () { return Promise.resolve(true); },
      request: function () { return Promise.resolve(true); }
    },
    windows: {
      getCurrent: function () { return Promise.resolve({ id: 1, focused: true }); },
      update: function (id) { return Promise.resolve({ id: id, focused: true }); }
    }
  };

  // Expose both namespaces so existing code works unchanged.
  globalThis.browser = api;
  globalThis.chrome = api;

  // When running on Android, tapping the panel's "open browser" control switches cleanly to Browser tab.
  document.addEventListener('click', function (ev) {
    var target = ev.target && ev.target.closest ? ev.target.closest('#open-browser') : null;
    if (target && typeof native.showBrowserTab === 'function') {
      native.showBrowserTab();
    }
  }, true);
})();
