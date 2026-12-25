'use strict';
/* Browser Agent background: thin. Agent loop lives in the panel page.
 * Chrome: MV3 service worker + sidePanel. Firefox: MV3 event page,
 * sidebar on desktop, panel-as-tab on Firefox Android (no sidebar).
 *
 * Tab pinning: Firefox Android tabs have no lastAccessed and the panel
 * is itself a tab, so "most recent web tab" guessing picks the wrong
 * page. Instead we capture the source tab on the action click and
 * track tab activation order; the panel pins exactly one tab per run. */
(function () {
  var api = globalThis.browser ?? globalThis.chrome;
  if (!api) return;
  if (typeof importScripts === 'function') {
    try { importScripts('logic.js'); } catch (e) { /* logic not needed here */ }
  }

  var captured = null;      /* {id, url, title, windowId, at} from action click */
  var activatedIds = [];    /* most-recent-first web tab ids */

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

  function restore() {
    var store = (api.storage && (api.storage.session || api.storage.local)) || null;
    if (!store) return Promise.resolve();
    return Promise.resolve(store.get(['baCapturedTab', 'baActivatedIds']))
      .then(function (data) {
        if (data && data.baCapturedTab && !captured) {
          /* Expired captures are dropped, never revived. */
          var at = data.baCapturedTab.at;
          if (at == null || Date.now() - at <= 15 * 60 * 1000) captured = data.baCapturedTab;
        }
        if (data && Array.isArray(data.baActivatedIds) && !activatedIds.length) {
          activatedIds = data.baActivatedIds;
        }
      }).catch(function () {});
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
   * secret step): focus the existing panel tab and
   * its window, close duplicates, never spawn a second panel. */
  function openAsTab() {
    var url = api.runtime.getURL('panel.html');
    return api.tabs.query({ url: url }).then(function (tabs) {
      tabs = tabs || [];
      if (!tabs.length) return api.tabs.create({ url: url });
      var first = tabs[0];
      var extras = tabs.slice(1).map(function (t) { return t.id; });
      var done = Promise.resolve();
      if (extras.length && api.tabs.remove) {
        done = Promise.resolve(api.tabs.remove(extras)).catch(function () {});
      }
      return done.then(function () {
        return api.tabs.update(first.id, { active: true });
      }).then(function (tab) {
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
  if (api.runtime && api.runtime.onMessage) {
    api.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
      if (!msg || msg.type !== 'get-source-tab') return;
      if (!sender || sender.id !== api.runtime.id) return;
      restore().then(function () {
        sendResponse({ ok: true, captured: captured, activatedIds: activatedIds.slice() });
      });
      return true;
    });
  }
  restore();
})();
