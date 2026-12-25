'use strict';
/* Browser Agent background: thin. Agent loop lives in the panel page.
 * Chrome: MV3 service worker + sidePanel. Firefox: MV3 event page,
 * sidebar on desktop, panel-as-tab on Firefox Android (no sidebar).
 *
 * Tab pinning: Firefox Android tabs have no lastAccessed and the panel
 * is itself a tab, so "most recent web tab" guessing picks the wrong
 * page. Instead we capture the source tab on the action click and
 * track tab activation order; the panel pins exactly one tab per run.
 *
 * Single-run lease: duplicate panels (sidePanel + panel-as-tab, or
 * two panel tabs) must not run the agent concurrently. The
 * background owns one global lease {owner, tabId, acquiredAt,
 * expiresAt}; the holding panel heartbeats to extend it, and expiry
 * frees it if that panel closes/crashes. Pure decision logic is
 * exported for Node tests; the IIFE no-ops without extension APIs. */
var BrowserAgentRunLease = (function () {
  var LEASE_TTL_MS = 45 * 1000;

  function isActive(lease, now) {
    return !!(lease && lease.owner && lease.expiresAt > now);
  }
  function pruneLease(lease, now) {
    return isActive(lease, now) ? lease : null;
  }
  /* req: {action: acquire|heartbeat|release|status, owner, tabId}.
   * Returns {granted, active, mine, released, lease} where lease is
   * the lease to store after this decision (null when free). */
  function leaseDecision(current, req, now, ttlMs) {
    req = req || {};
    now = now == null ? Date.now() : now;
    var ttl = ttlMs || LEASE_TTL_MS;
    var active = isActive(current, now);
    var mine = active && !!req.owner && current.owner === req.owner;
    if (req.action === 'status') {
      return { granted: mine, active: active, mine: mine,
        released: false, lease: active ? current : null };
    }
    if (req.action === 'release') {
      if (current && req.owner && current.owner === req.owner) {
        return { granted: false, active: false, mine: false,
          released: true, lease: null };
      }
      return { granted: false, active: active, mine: mine,
        released: false, lease: active ? current : null };
    }
    if (req.action === 'acquire' || req.action === 'heartbeat') {
      if (!req.owner) {
        return { granted: false, active: active, mine: false,
          released: false, lease: active ? current : null };
      }
      if (active && !mine) {
        return { granted: false, active: true, mine: false,
          released: false, lease: current };
      }
      if (req.action === 'heartbeat' && !mine) {
        /* A heartbeat alone never grants: one landing after a
         * release (or after expiry while the panel slept) must
         * not resurrect the lease. The panel stops fail-closed
         * and re-acquires explicitly for a new run. */
        return { granted: false, active: active, mine: false,
          released: false, lease: active ? current : null };
      }
      /* Free/expired acquire, or our own heartbeat: grant/extend. */
      var lease = {
        owner: req.owner,
        tabId: req.tabId != null ? req.tabId
          : (mine ? current.tabId : null),
        acquiredAt: mine ? current.acquiredAt : now,
        expiresAt: now + ttl
      };
      return { granted: true, active: true, mine: true,
        released: false, lease: lease };
    }
    return { granted: false, active: active, mine: mine,
      released: false, lease: active ? current : null };
  }

  return {
    LEASE_TTL_MS: LEASE_TTL_MS,
    isActive: isActive,
    pruneLease: pruneLease,
    leaseDecision: leaseDecision
  };
})();
if (typeof module !== 'undefined' && module.exports) {
  module.exports = BrowserAgentRunLease;
}
if (typeof globalThis !== 'undefined') {
  globalThis.BrowserAgentRunLease = BrowserAgentRunLease;
}

(function () {
  var api = globalThis.browser ?? globalThis.chrome;
  if (!api) return;
  if (typeof importScripts === 'function') {
    try { importScripts('logic.js'); } catch (e) { /* logic not needed here */ }
  }

  var captured = null;      /* {id, url, title, windowId, at} from action click */
  var activatedIds = [];    /* most-recent-first web tab ids */
  var runLease = null;      /* single-run lease, see BrowserAgentRunLease */
  var leaseRestored = false;
  var leaseRestoreFailed = false;

  function isWeb(tab) { return !!tab && /^https?:\/\//.test(tab.url || ''); }

  function rememberActivated(tab) {
    if (!isWeb(tab)) return;
    activatedIds = [tab.id].concat(activatedIds.filter(function (id) { return id !== tab.id; })).slice(0, 20);
    persist();
  }

  function persist() {
    /* storage.session survives event-page restarts; fall back to local
     * (the panel re-validates the tab still exists before pinning). */
    var store = (api.storage && (api.storage.session || api.storage.local)) || null;
    if (!store) return;
    try {
      var p = store.set({ baCapturedTab: captured, baActivatedIds: activatedIds });
      if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }

  /* Returns a promise that settles when the lease write lands
   * (or fails): callers await it BEFORE answering, so a granted
   * lease is durable before the panel acts on it — a background
   * restart right after the reply cannot lose it. */
  var leasePersistChain = Promise.resolve();
  function persistLease() {
    var store = (api.storage && (api.storage.session || api.storage.local)) || null;
    if (!store) return Promise.resolve(true);
    /* Capture the lease at decision time and serialize writes:
     * an acquire write landing after a later release write
     * would resurrect the lease in storage. Resolves false on
     * failure so a grant that is not durable is not answered
     * as granted. */
    var runLeaseSnapshot = runLease;
    var write = leasePersistChain.then(function () {
      return (function (runLease) {
        return Promise.resolve(store.set({ baRunLease: runLease }));
      })(runLeaseSnapshot)
        .then(function () { return true; },
          function () { return false; });
    });
    leasePersistChain = write.then(function () {},
      function () {});
    return write;
  }

  function restore() {
    var store = (api.storage && (api.storage.session || api.storage.local)) || null;
    if (!store) return Promise.resolve();
    return Promise.resolve(store.get(['baCapturedTab', 'baActivatedIds', 'baRunLease']))
      .then(function (data) {
        leaseRestoreFailed = false;
        if (data && data.baCapturedTab && !captured) {
          /* Expired captures are dropped, never revived. */
          var at = data.baCapturedTab.at;
          if (at == null || Date.now() - at <= 15 * 60 * 1000) captured = data.baCapturedTab;
        }
        if (data && Array.isArray(data.baActivatedIds) && !activatedIds.length) {
          activatedIds = data.baActivatedIds;
        }
        if (!leaseRestored) {
          /* First restore only, so a later restore cannot resurrect
           * a lease that was released in the meantime. Expired
           * leases are dropped, never revived. */
          leaseRestored = true;
          runLease = BrowserAgentRunLease.pruneLease(
            data && data.baRunLease, Date.now());
        }
      }).catch(function () {
        /* Lease state unknown: lease decisions fail closed
         * (and retry the restore) instead of assuming free. */
        if (!leaseRestored) leaseRestoreFailed = true;
      });
  }

  function openPanel(tab) {
    if (isWeb(tab)) {
      captured = { id: tab.id, url: tab.url, title: tab.title || '', windowId: tab.windowId, at: Date.now() };
      rememberActivated(tab);
    }
    persist();
    var windowId = tab && tab.windowId;
    if (api.sidePanel && typeof api.sidePanel.open === 'function' && windowId != null) {
      return Promise.resolve(api.sidePanel.open({ windowId: windowId })).catch(openAsTab);
    }
    if (api.sidebarAction && typeof api.sidebarAction.open === 'function') {
      return Promise.resolve(api.sidebarAction.open()).catch(openAsTab);
    }
    return openAsTab();
  }

  /* Panel-as-tab (Firefox Android + Lemur/Quetta Android, where
   * there is no sidePanel/sidebar and a popup would close on the
   * secret step): focus an existing panel tab and its window.
   * Duplicate panel tabs are NEVER closed here: one of them may
   * be mid-run (agent loop / pause card lives in the panel page),
   * and closing it would kill the run. The user can close extras
   * by hand. */
  function openAsTab() {
    var url = api.runtime.getURL('panel.html');
    return api.tabs.query({ url: url }).then(function (tabs) {
      tabs = tabs || [];
      if (!tabs.length) return api.tabs.create({ url: url });
      var first = tabs[0];
      return Promise.resolve(api.tabs.update(first.id, { active: true }))
      .then(function (tab) {
        var wid = (tab && tab.windowId != null) ? tab.windowId : first.windowId;
        if (wid != null && api.windows && api.windows.update) {
          return Promise.resolve(api.windows.update(wid, { focused: true }))
            .catch(function () { return tab; });
        }
        return tab;
      });
    }).catch(function () {
      return api.tabs.create({ url: url });
    });
  }

  if (api.action && api.action.onClicked) {
    api.action.onClicked.addListener(function (tab) { openPanel(tab); });
  }
  if (api.tabs && api.tabs.onActivated) {
    api.tabs.onActivated.addListener(function (info) {
      if (!info || info.tabId == null) return;
      Promise.resolve(api.tabs.get(info.tabId)).then(rememberActivated).catch(function () {});
    });
  }
  /* Deliberately NO onUpdated rewrite of captured.url/title: the
   * capture records where the user opened the panel from. If the tab
   * is later reused for a different origin, the panel's reuse guard
   * must see the mismatch and ask, not silently follow the tab. */
  if (api.tabs && api.tabs.onRemoved) {
    api.tabs.onRemoved.addListener(function (tabId) {
      activatedIds = activatedIds.filter(function (id) { return id !== tabId; });
      if (captured && captured.id === tabId) captured = null;
      persist();
    });
  }
  /* Lease decisions wait for the initial restore, then run one at a
   * time in message order: each check-and-set is synchronous, so two
   * panels acquiring at once cannot both be granted. */
  var initialRestore = restore();
  var LEASE_ACTIONS = {
    'run-lease-acquire': 'acquire',
    'run-lease-heartbeat': 'heartbeat',
    'run-lease-release': 'release',
    'run-lease-status': 'status'
  };
  if (api.runtime && api.runtime.onMessage) {
    api.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
      if (!msg || typeof msg.type !== 'string') return;
      if (!sender || sender.id !== api.runtime.id) return;
      if (msg.type === 'voice-consent-check') {
        /* Mini-mic consent gate, fail closed. Firefox declares
         * voice categories optional: both must be positively
         * present in data_collection. Non-Firefox has no such
         * field (mic permission is the gate). Anything
         * unreadable answers ok:false; the panel fallback then
         * requests consent / explains in Bengali. */
        var isFirefox = typeof api.runtime.getBrowserInfo === 'function' ||
          /Firefox\//.test(String(
            (typeof navigator !== 'undefined' && navigator.userAgent) || ''));
        if (!api.permissions ||
            typeof api.permissions.getAll !== 'function') {
          sendResponse({ ok: !isFirefox });
          return;
        }
        Promise.resolve(api.permissions.getAll()).then(function (perms) {
          var dc = perms && Array.isArray(perms.data_collection)
            ? perms.data_collection : null;
          if (!dc) { sendResponse({ ok: !isFirefox }); return; }
          sendResponse({ ok:
            dc.indexOf('personalCommunications') !== -1 &&
            dc.indexOf('personallyIdentifyingInfo') !== -1 });
        }).catch(function () { sendResponse({ ok: false }); });
        return true;
      }
      if (msg.type === 'get-source-tab') {
        restore().then(function () {
          sendResponse({ ok: true, captured: captured, activatedIds: activatedIds.slice() });
        });
        return true;
      }
      if (msg.type === 'capture-visible-tab') {
        /* Reject content-script callers; only the extension panel may request a capture. */
        if (sender.tab && sender.url && !/^((chrome|moz|chrome-extension|moz-extension):|extension:)/.test(sender.url)) {
          sendResponse({ ok: false, error: 'panel-only' });
          return;
        }
        if (!api.tabs || typeof api.tabs.captureVisibleTab !== 'function') {
          sendResponse({ ok: false, error: 'unsupported' });
          return;
        }
        var winId = typeof msg.windowId === 'number' ? msg.windowId : null;
        try {
          var capP = winId != null
            ? api.tabs.captureVisibleTab(winId, { format: 'jpeg', quality: 60 })
            : api.tabs.captureVisibleTab({ format: 'jpeg', quality: 60 });
          Promise.resolve(capP).then(function (dataUrl) {
            var ok = typeof dataUrl === 'string' && /^data:image\/(jpeg|png);base64,/.test(dataUrl);
            sendResponse(ok ? { ok: true, dataUrl: dataUrl } : { ok: false, error: 'bad-capture' });
          }).catch(function () {
            sendResponse({ ok: false, error: 'capture-failed' });
          });
        } catch (e) {
          sendResponse({ ok: false, error: 'capture-failed' });
        }
        return true;
      }
      var action = LEASE_ACTIONS[msg.type];
      if (!action) return;
      initialRestore.then(function () {
        if (leaseRestoreFailed) { restore(); sendResponse({ ok: false, granted: false, active: false, lease: null }); return; }
        var decision = BrowserAgentRunLease.leaseDecision(runLease, {
          action: action,
          owner: typeof msg.owner === 'string' ? msg.owner : '',
          tabId: msg.tabId == null ? null : msg.tabId
        }, Date.now());
        runLease = decision.lease;
        var respond = function (persistOk) {
          if (persistOk === false && decision.granted) {
            /* Grant is not durable: a background restart could
             * lose it and admit a second panel. Fail closed. */
            if (runLease === decision.lease) runLease = null;
            sendResponse({ ok: false, granted: false,
              active: false, mine: false, released: false,
              lease: null });
            return;
          }
          sendResponse({
            ok: true, granted: decision.granted, active: decision.active,
            mine: decision.mine, released: decision.released,
            lease: decision.lease
          });
        };
        /* Persist first, answer after (status writes nothing). */
        if (action !== 'status') persistLease().then(respond, respond);
        else respond();
      }).catch(function () {
        sendResponse({ ok: false, granted: false, active: false, lease: null });
      });
      return true;
    });
  }
})();
