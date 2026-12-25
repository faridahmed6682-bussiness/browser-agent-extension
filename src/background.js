'use strict';
/* Browser Agent background: thin. Agent loop lives in the panel page.
 * Chrome: MV3 service worker + sidePanel. Firefox: MV3 event page,
 * sidebar on desktop, panel-as-tab on Firefox Android (no sidebar). */
(function () {
  var api = globalThis.browser ?? globalThis.chrome;
  if (!api) return;
  if (typeof importScripts === 'function') {
    try { importScripts('logic.js'); } catch (e) { /* logic not needed here */ }
  }

  function openPanel(tab) {
    var windowId = tab && tab.windowId;
    if (api.sidePanel && typeof api.sidePanel.open === 'function' && windowId != null) {
      return Promise.resolve(api.sidePanel.open({ windowId: windowId })).catch(openAsTab);
    }
    if (api.sidebarAction && typeof api.sidebarAction.open === 'function') {
      return Promise.resolve(api.sidebarAction.open()).catch(openAsTab);
    }
    return openAsTab();
  }

  function openAsTab() {
    var url = api.runtime.getURL('panel.html');
    return api.tabs.query({ url: url }).then(function (tabs) {
      if (tabs && tabs.length) {
        return api.tabs.update(tabs[0].id, { active: true });
      }
      return api.tabs.create({ url: url });
    }).catch(function () {
      return api.tabs.create({ url: url });
    });
  }

  if (api.action && api.action.onClicked) {
    api.action.onClicked.addListener(function (tab) { openPanel(tab); });
  }
  if (api.runtime.onInstalled) {
    api.runtime.onInstalled.addListener(function () {
      /* State lives in storage.local; nothing to seed here. */
    });
  }
})();
