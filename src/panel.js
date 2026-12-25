'use strict';
/* Browser Agent panel: the agent loop lives here (not in background,
 * not in the content script). Model calls are made from this page only.
 * Keys are stored in storage.local, sent only to the provider the user
 * chose for that lane (Authorization header), never to a developer
 * server, and never logged. */
(function () {
  var api = globalThis.browser ?? globalThis.chrome;
  var Logic = globalThis.BrowserAgentLogic;
  var $ = function (id) { return document.getElementById(id); };

  var state = {
    running: false,
    stopRequested: false,
    abort: null,
    lanes: [],
    maxSteps: Logic.DEFAULT_MAX_STEPS,
    siteModes: {},
    currentOrigin: '',
    lastTabId: null,
    pinnedTabId: null,
    pinnedSource: null,
    cooldowns: {},
    cardResolve: null,
    testAllRunning: false,
    testAbort: null,
    testStopRequested: false,
    deadline: 0,
    runId: 0,
    routeCache: {}
  };

  /* ---------- storage ---------- */

  function storageGet(keys) {
    return Promise.resolve(api.storage.local.get(keys));
  }
  /* A failed save must surface, never vanish into a .catch(()=>{}):
   * the user is told in the log + save note, and callers get false
   * so they do not claim success. Covers promise rejection and
   * callback-style runtime.lastError alike. */
  function storageSet(obj) {
    return new Promise(function (resolve) {
      var settled = false;
      var done = function (ok, err) {
        if (settled) return;
        settled = true;
        if (!ok) {
          var msg = 'সেভ করা যায়নি — ব্রাউজারের স্টোরেজে লেখা ব্যর্থ হয়েছে' +
            (err ? ' (' + String(err && err.message || err) + ')' : '') +
            '। আবার সেভ চাপুন; না হলে ব্রাউজার রিস্টার্ট করে দেখুন।';
          try { log(msg, 'err'); } catch (e) {}
          var note = $('save-note');
          if (note) note.textContent = msg;
        }
        resolve(ok);
      };
      try {
        if (globalThis.browser) {
          /* Firefox promise API: no callback argument. */
          Promise.resolve(api.storage.local.set(obj)).then(
            function () { done(true); }, function (e) { done(false, e); });
        } else {
          /* Chromium callback API: lastError reports failure. */
          var p = api.storage.local.set(obj, function () {
            var err = api.runtime && api.runtime.lastError;
            done(!err, err);
          });
          if (p && typeof p.then === 'function') {
            p.then(function () { done(true); }, function (e) { done(false, e); });
          }
        }
      } catch (e) { done(false, e); }
    });
  }

  function defaultLanes() {
    return Logic.PRESETS.map(function (p) {
      return { id: p.id, name: p.name, baseUrl: p.baseUrl, model: p.model, key: '', enabled: true, cooldownUntil: 0 };
    });
  }

  async function loadSettings() {
    var data = await storageGet(['lanes', 'maxSteps', 'siteModes', 'cooldowns', 'routeCache']);
    state.lanes = Array.isArray(data.lanes) && data.lanes.length ? data.lanes : defaultLanes();
    /* Legacy lanes: bind only a known preset at its preset origin;
     * never silently rebind an old key to a changed baseUrl. */
    state.lanes = Logic.dedupeLaneIds(state.lanes.map(Logic.migrateLegacyLane));
    state.routeCache = Logic.pruneRouteCache(
      data.routeCache && typeof data.routeCache === 'object' ? data.routeCache : {});
    state.cooldowns = data.cooldowns && typeof data.cooldowns === 'object' ? data.cooldowns : {};
    state.maxSteps = Logic.clampMaxSteps(data.maxSteps);
    state.siteModes = data.siteModes && typeof data.siteModes === 'object' ? data.siteModes : {};
    $('max-steps').value = state.maxSteps;
    renderLanes();
  }

  async function saveSettings() {
    if (state.testAllRunning) {
      log('চাবি পরীক্ষা চলছে — শেষ হলে সেভ করুন।', 'err');
      return false;
    }
    readLanesFromDom();
    state.maxSteps = Logic.clampMaxSteps($('max-steps').value);
    $('max-steps').value = state.maxSteps;
    var bad = state.lanes.filter(function (l) {
      return l.baseUrl && !Logic.validateBaseUrl(l.baseUrl).ok;
    });
    var saved = await storageSet({
      lanes: state.lanes, maxSteps: state.maxSteps,
      siteModes: state.siteModes, cooldowns: state.cooldowns,
      routeCache: state.routeCache
    });
    if (!saved) { renderLanes(); return false; }
    $('save-note').textContent = bad.length
      ? 'সতর্কতা: "' + bad[0].name + '" লেনের Base URL ঠিক নয় — https:// লাগবে ' +
        '(শুধু নিজের কম্পিউটারের localhost-এ http চলবে)। এই লেন চলবে না।'
      : 'সেভ হয়েছে। চাবি এই ব্রাউজারে সেভ থাকে, শুধু আপনার বেছে নেওয়া প্রোভাইডারের কাছেই যায়।';
    renderLanes();
    return true;
  }

  /* ---------- lanes UI ---------- */

  function renderLanes() {
    var wrap = $('lanes');
    wrap.textContent = '';
    state.lanes.forEach(function (lane, idx) {
      var box = document.createElement('div');
      box.className = 'lane';
      box.dataset.idx = idx;
      box.dataset.laneId = lane.id || '';

      var laneKeyList = Logic.laneKeys(lane);
      var title = document.createElement('strong');
      title.textContent = 'লেন ' + (idx + 1) + ': ' + lane.name +
        (laneKeyList.length
          ? ' (' + laneKeyList.length + 'টি চাবি: ' + Logic.maskKeys(laneKeyList).join(', ') + ')'
          : ' (চাবি নেই)');
      box.appendChild(title);

      function field(labelText, key, type, value, placeholder) {
        var lab = document.createElement('label');
        lab.textContent = labelText;
        var input = document.createElement('input');
        input.type = type;
        input.dataset.key = key;
        input.value = value || '';
        input.placeholder = placeholder || '';
        input.autocomplete = 'off';
        lab.appendChild(input);
        box.appendChild(lab);
        return input;
      }
      field('নাম', 'name', 'text', lane.name);
      field('Base URL (OpenAI-compatible)', 'baseUrl', 'url', lane.baseUrl, 'https://…/v1');
      field('মডেল', 'model', 'text', lane.model);
      /* Bulk keys: paste box is never prefilled with saved keys; only
       * the count + masked last-4 list above is shown. One key per
       * line, or comma/space separated. Save merges + dedupes. */
      var bulkLab = document.createElement('label');
      bulkLab.textContent = 'API চাবি (একসাথে অনেকগুলো — প্রতি লাইনে একটি, বা কমা/স্পেস দিয়ে)';
      var bulk = document.createElement('textarea');
      bulk.dataset.key = 'bulkKeys';
      bulk.rows = 3;
      bulk.autocomplete = 'off';
      bulk.spellcheck = false;
      bulk.setAttribute('aria-label', lane.name + ' লেনের API চাবি বসানোর ঘর');
      bulk.placeholder = 'নিজের চাবিগুলো এখানে বসান — চ্যাটে পাঠাবেন না। সেভ চাপলে যোগ হবে।';
      bulkLab.appendChild(bulk);
      box.appendChild(bulkLab);
      var keyStatus = document.createElement('p');
      keyStatus.className = 'hint';
      keyStatus.dataset.key = 'keyStatus';
      keyStatus.setAttribute('aria-live', 'polite');
      box.appendChild(keyStatus);

      var row = document.createElement('div');
      row.className = 'row';
      var checkLab = document.createElement('label');
      checkLab.className = 'check';
      var check = document.createElement('input');
      check.type = 'checkbox';
      check.dataset.key = 'enabled';
      check.checked = lane.enabled !== false;
      checkLab.appendChild(check);
      checkLab.appendChild(document.createTextNode('চালু'));
      row.appendChild(checkLab);

      var preset = document.createElement('select');
      preset.setAttribute('aria-label', 'প্রিসেট');
      Logic.PRESETS.forEach(function (p) {
        var opt = document.createElement('option');
        opt.value = p.id; opt.textContent = p.name + ' প্রিসেট';
        preset.appendChild(opt);
      });
      var apply = document.createElement('button');
      apply.type = 'button';
      apply.textContent = 'প্রিসেট বসান';
      apply.addEventListener('click', function () {
        if (state.testAllRunning) { log('চাবি পরীক্ষা চলছে — শেষ হলে প্রিসেট বদলান।', 'err'); return; }
        var p = Logic.PRESETS.find(function (x) { return x.id === preset.value; });
        if (!p) return;
        readLanesFromDom();
        var idx2 = state.lanes.findIndex(function (l) { return l.id === lane.id; });
        if (idx2 === -1) return;
        var current = state.lanes[idx2];
        /* Preset change to a different origin clears the keys, so one
         * provider's key is never sent to another provider — and the
         * cleared state is PERSISTED at once, so closing the panel
         * without Save cannot resurrect the old keys from storage. */
        var next = Logic.applyPresetToLane(current, p);
        state.lanes[idx2] = next;
        if (current.keys && current.keys.length && !next.keys.length) {
          Object.keys(state.cooldowns).forEach(function (k) {
            if (k.indexOf(lane.id + '|') === 0) delete state.cooldowns[k];
          });
          log('প্রিসেট বদলানোয় আগের চাবি মুছে দেওয়া হয়েছে — নতুন প্রোভাইডারের চাবি বসান।', 'step');
        }
        renderLanes();
        storageSet({ lanes: state.lanes, cooldowns: state.cooldowns }).catch(function () {});
      });
      row.appendChild(preset);
      row.appendChild(apply);

      var testBtn = document.createElement('button');
      testBtn.type = 'button';
      testBtn.textContent = 'সব চাবি পরীক্ষা করুন';
      testBtn.setAttribute('aria-label', lane.name + ' লেনের সব চাবি পরীক্ষা করুন');
      testBtn.addEventListener('click', function () { testAllKeys(idx, keyStatus); });
      row.appendChild(testBtn);
      var clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.textContent = 'চাবি মুছুন';
      clearBtn.setAttribute('aria-label', lane.name + ' লেনের সব চাবি মুছুন');
      clearBtn.addEventListener('click', async function () {
        if (state.testAllRunning) { log('চাবি পরীক্ষা চলছে — শেষ হলে চাবি মুছুন।', 'err'); return; }
        readLanesFromDom();
        var target = state.lanes.find(function (l) { return l.id === lane.id; });
        if (target) { target.keys = []; target.key = ''; target.keyOrigin = ''; }
        Object.keys(state.cooldowns).forEach(function (k) {
          if (k.indexOf(lane.id + '|') === 0) delete state.cooldowns[k];
        });
        /* Persist the deletion itself (not via a Save re-read that
         * could merge pasted keys back), then re-render masked. */
        renderLanes();
        var cleared = await storageSet({ lanes: state.lanes, cooldowns: state.cooldowns });
        if (cleared) log(lane.name + ' লেনের সব চাবি মুছে দেওয়া হয়েছে।', 'step');
      });
      row.appendChild(clearBtn);
      var del = document.createElement('button');
      del.type = 'button';
      del.textContent = 'মুছুন';
      del.addEventListener('click', function () {
        if (state.testAllRunning) { log('চাবি পরীক্ষা চলছে — শেষ হলে লেন মুছুন।', 'err'); return; }
        readLanesFromDom();
        state.lanes = state.lanes.filter(function (l) { return l.id !== lane.id; });
        Object.keys(state.cooldowns).forEach(function (k) {
          if (k.indexOf(lane.id + '|') === 0) delete state.cooldowns[k];
        });
        renderLanes();
        storageSet({ lanes: state.lanes, cooldowns: state.cooldowns }).catch(function () {});
      });
      row.appendChild(del);
      box.appendChild(row);
      wrap.appendChild(box);
    });
  }

  function readLanesFromDom() {
    var boxes = $('lanes').querySelectorAll('.lane');
    var lanes = [];
    boxes.forEach(function (box, idx) {
      /* Match the previous lane by ID, never by index: deleting or
       * reordering lanes must not move keys/cooldowns between lanes. */
      var prev = state.lanes.find(function (l) { return l.id && l.id === box.dataset.laneId; }) || {};
      var get = function (k) { return box.querySelector('[data-key="' + k + '"]').value.trim(); };
      var bulkEl = box.querySelector('[data-key="bulkKeys"]');
      var pasted = Logic.parseBulkKeys(bulkEl ? bulkEl.value : '');
      if (bulkEl && bulkEl.value) bulkEl.value = ''; /* do not leave keys on screen */
      var merged = Logic.laneKeys({ keys: Logic.laneKeys(prev).concat(pasted) });
      var bound = Logic.bindLaneKey(prev, {
        id: prev.id || box.dataset.laneId ||
          Logic.uniqueLaneId(state.lanes.concat(lanes)),
        name: get('name') || ('লেন ' + (idx + 1)),
        baseUrl: get('baseUrl'),
        model: get('model'),
        keys: merged,
        freshKeys: pasted,
        enabled: box.querySelector('[data-key="enabled"]').checked,
        cooldownUntil: prev.cooldownUntil || 0
      });
      /* A newly added/fixed key clears cooldown for that key. */
      pasted.forEach(function (k) {
        Logic.clearKeyCooldown(state.cooldowns, bound, k);
      });
      if (pasted.length) delete state.cooldowns[Logic.laneIdentity(bound)];
      lanes.push(bound);
    });
    if (lanes.length) state.lanes = lanes;
  }

  /* Test every key of one provider, sequentially, with a timeout.
   * Lightweight GET /models; results show masked last-4 + ok/fail
   * only. Keys are never logged or shown. */
  async function testAllKeys(idx, statusEl) {
    if (state.running) { log('কাজ চলছে — শেষ হলে চাবি পরীক্ষা করুন।', 'err'); return; }
    if (state.testAllRunning) { log('চাবি পরীক্ষা ইতিমধ্যে চলছে।', 'err'); return; }
    readLanesFromDom();
    var lane = state.lanes[idx];
    if (!lane) return;
    var keys = Logic.laneKeys(lane);
    if (!keys.length) {
      if (statusEl) statusEl.textContent = 'কোনো চাবি বসানো নেই।';
      return;
    }
    if (!Logic.validateBaseUrl(lane.baseUrl).ok) {
      if (statusEl) statusEl.textContent = 'Base URL ঠিক নয় — https:// লাগবে।';
      return;
    }
    /* Never send a key to an origin it was not bound to, even for a
     * test: an origin change drops old keys, only newly pasted keys
     * bind to the new origin (bindLaneKey freshKeys). */
    if (!lane.keyOrigin || lane.keyOrigin !== Logic.originOf(lane.baseUrl)) {
      if (statusEl) statusEl.textContent =
        'চাবি এই ঠিকানার জন্য বসানো নয় — চাবি আবার বসিয়ে সেভ করুন, তারপর পরীক্ষা করুন।';
      return;
    }
    state.testAllRunning = true;
    state.testStopRequested = false;
    var base = String(lane.baseUrl || '').replace(/\/+$/, '');
    var lines = [];
    try {
      for (var i = 0; i < keys.length; i++) {
        if (state.testStopRequested) {
          lines.push('থামানো হয়েছে');
          break;
        }
        var key = keys[i];
        var label = 'চাবি ' + (i + 1) + ' ' + Logic.maskKey(key);
        if (statusEl) statusEl.textContent = label + ' পরীক্ষা হচ্ছে… (থামাতে থামুন চাপুন)';
        var controller = new AbortController();
        state.testAbort = controller;
        var timer = setTimeout(function () { controller.abort(); }, 8000);
        try {
          var res = await fetch(base + '/models', {
            method: 'GET',
            headers: { 'Authorization': 'Bearer ' + key },
            redirect: 'error',
            referrerPolicy: 'no-referrer',
            signal: controller.signal
          });
          if (res.ok) {
            Logic.clearKeyCooldown(state.cooldowns, lane, key);
            lines.push(label + ': ঠিক আছে');
          } else {
            if (res.status === 401 || res.status === 429) {
              Logic.applyKeyCooldown(state.cooldowns, lane, key, res.status, Date.now());
            }
            lines.push(label + ': ব্যর্থ (' + res.status + ')');
          }
        } catch (e) {
          lines.push(state.testStopRequested ? label + ': থামানো হয়েছে'
            : label + ': ব্যর্থ (নেটওয়ার্ক/সময় শেষ)');
          if (state.testStopRequested) break;
        } finally {
          clearTimeout(timer);
          if (state.testAbort === controller) state.testAbort = null;
        }
        if (statusEl) statusEl.textContent = lines.join(' · ');
      }
    } finally {
      state.testAllRunning = false;
      state.testAbort = null;
    }
    if (statusEl) statusEl.textContent = lines.join(' · ');
    storageSet({ lanes: state.lanes, cooldowns: state.cooldowns }).catch(function () {});
    log(lane.name + ' লেনের চাবি পরীক্ষা শেষ: ' + lines.join(' · '), 'step');
  }

  /* ---------- log / cards ---------- */

  function log(text, cls) {
    var div = document.createElement('div');
    if (cls) div.className = cls;
    div.textContent = text;
    $('log').appendChild(div);
    div.scrollIntoView({ block: 'nearest' });
    return div;
  }
  function setStatus(text) { $('status').textContent = text; }

  /* Every card resolves on Stop and on timeout (default 60s; pause
   * card gets longer because the user is doing a step by hand). */
  function showCard(build, timeoutMs) {
    return new Promise(function (resolve) {
      var card = $('card');
      card.textContent = '';
      card.hidden = false;
      var settled = false;
      /* Card timeouts are capped by the run deadline. */
      var cap = timeoutMs || 60000;
      if (state.running && state.deadline) {
        cap = Math.min(cap, Math.max(0, state.deadline - Date.now()));
      }
      if (cap <= 0) { resolve(false); return; }
      var timer = setTimeout(function () { done(false); }, cap);
      var done = function (value) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (state.cardResolve === done) state.cardResolve = null;
        card.hidden = true;
        card.textContent = '';
        resolve(value);
      };
      state.cardResolve = done;
      build(card, done);
      card.scrollIntoView({ block: 'nearest' });
    });
  }

  function confirmCard(opts) {
    return showCard(function (card, done) {
      var p = document.createElement('p');
      p.textContent = 'নিশ্চিত করুন — এই কাজটা করা হবে কি?';
      var detail = document.createElement('p');
      detail.textContent = 'সাইট: ' + opts.origin + ' · বোতাম/ঘর: "' + opts.label + '"' +
        (opts.destination ? ' · যাবে: ' + opts.destination : '') +
        (opts.text ? ' · লেখা: "' + opts.text + '"' : '');
      var row = document.createElement('div');
      row.className = 'row';
      var yes = document.createElement('button');
      yes.type = 'button'; yes.textContent = 'হ্যাঁ, একবার করুন';
      var no = document.createElement('button');
      no.type = 'button'; no.textContent = 'না, করবেন না';
      yes.addEventListener('click', function () { done(true); });
      no.addEventListener('click', function () { done(false); });
      row.appendChild(yes); row.appendChild(no);
      card.appendChild(p); card.appendChild(detail); card.appendChild(row);
    }, 60000);
  }

  function pauseCard(reasons) {
    return showCard(function (card, done) {
      var p = document.createElement('p');
      p.textContent = 'এই ধাপটা আপনি নিজে করুন — পেজে পাসওয়ার্ড / যাচাইকরণ কোড / কার্ড / CAPTCHA আছে। ' +
        'এজেন্ট গোপন ঘরে লিখবে না। নিজে শেষ করে "আবার শুরু" চাপুন — তারপর এজেন্ট বাকি কাজ এগিয়ে নেবে।';
      var row = document.createElement('div');
      row.className = 'row';
      var resume = document.createElement('button');
      resume.type = 'button'; resume.textContent = 'আবার শুরু';
      var stop = document.createElement('button');
      stop.type = 'button'; stop.textContent = 'থামুন';
      resume.addEventListener('click', function () { done(true); });
      stop.addEventListener('click', function () { done(false); });
      row.appendChild(resume); row.appendChild(stop);
      card.appendChild(p); card.appendChild(row);
    }, 5 * 60 * 1000);
  }

  /* ---------- tab / content ---------- */

  /* Which tab will the agent work on? The tab captured when the user
   * tapped the extension action, else the most recently activated web
   * tab (tracked by background; Firefox Android has no lastAccessed),
   * else the active tab. Our own panel-as-tab is excluded. */
  function withTimeout(promise, ms, label) {
    return new Promise(function (resolve, reject) {
      var settled = false;
      var timer = setTimeout(function () {
        if (!settled) { settled = true; reject(new Error('timeout:' + (label || 'op'))); }
      }, ms);
      Promise.resolve(promise).then(function (v) {
        if (!settled) { settled = true; clearTimeout(timer); resolve(v); }
      }, function (e) {
        if (!settled) { settled = true; clearTimeout(timer); reject(e); }
      });
    });
  }
  function opTimeoutMs(cap) {
    var ms = cap || 10000;
    if (state.running && state.deadline) {
      ms = Math.min(ms, Math.max(1, state.deadline - Date.now()));
    }
    return ms;
  }
  function tabOp(promise, label) {
    return withTimeout(promise, opTimeoutMs(10000), label);
  }

  async function pinnedTabCandidate() {
    var info = { captured: null, activatedIds: [] };
    try {
      var res = await tabOp(api.runtime.sendMessage({ type: 'get-source-tab' }), 'get-source-tab');
      if (res && res.ok) info = res;
    } catch (e) { /* background asleep: fall through to active tab */ }
    var panelTabId = null;
    try {
      var own = api.tabs.getCurrent ? await tabOp(api.tabs.getCurrent(), 'getCurrent') : null;
      if (own) panelTabId = own.id;
    } catch (e) {}
    var tabs = await tabOp(api.tabs.query({}), 'tabs.query');
    return Logic.choosePinnedTab({
      captured: info.captured, activatedIds: info.activatedIds,
      tabs: tabs, panelTabId: panelTabId
    });
  }

  function showPinned(tab, source) {
    var el = $('pinned-tab');
    if (!el) return;
    el.textContent = tab
      ? 'কাজের ট্যাব: ' + Logic.originOf(tab.url) + ' — "' +
        Logic.cleanText(tab.title || '', 60) + '"' +
        (source === 'fallback' ? ' (নিশ্চিত করা হয়নি — শুরুতে জিজ্ঞেস করা হবে)' : '')
      : 'কাজের ট্যাব: কোনো ওয়েব পেজ খোলা নেই';
  }

  function isNoReceiverError(e) {
    return /Receiving end does not exist|Could not establish connection|No tab with id/i
      .test(String(e && e.message || e));
  }

  /* Injection retry is allowed ONLY for read-only snapshot/ping and
   * only when the error proves there was no receiver. An execute is
   * NEVER blindly retried: if its reply is lost the click/type may
   * already have happened, so the run stops instead of repeating it. */
  async function sendToTab(tabId, msg) {
    var cap = msg.type === 'execute' ? 30000 : 15000;
    try {
      return await withTimeout(api.tabs.sendMessage(tabId, msg), opTimeoutMs(cap), msg.type);
    } catch (e) {
      if (msg.type === 'execute') {
        /* No receiver proves the click/type never happened (content
         * script absent): safe to re-snapshot as stale. Any other
         * execute failure (incl. timeout) is unknown outcome. */
        if (isNoReceiverError(e)) return { ok: false, stale: true, reason: 'no-receiver' };
        return { ok: false, unknownOutcome: true, change: 'error' };
      }
      if (!isNoReceiverError(e)) throw e;
      await withTimeout(api.scripting.executeScript(
        { target: { tabId: tabId }, files: ['logic.js', 'content.js'] }),
        opTimeoutMs(15000), 'executeScript');
      return withTimeout(api.tabs.sendMessage(tabId, msg), opTimeoutMs(cap), msg.type);
    }
  }

  /* Best-effort: hide the visible cursor when a run ends or is stopped.
   * Direct sendMessage (no injection) — if the content script is gone,
   * there is no cursor to hide. */
  function hideCursor() {
    if (state.lastTabId == null) return;
    try {
      var p = api.tabs.sendMessage(state.lastTabId, { type: 'cursor-hide' });
      if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }

  async function refreshSiteMode() {
    var tab = null;
    if (state.pinnedTabId != null) {
      tab = await tabOp(api.tabs.get(state.pinnedTabId), 'tabs.get').catch(function () { return null; });
    }
    if (!tab) {
      var cand = await pinnedTabCandidate().catch(function () { return { tab: null }; });
      tab = cand.tab;
      showPinned(tab, cand.source);
    }
    state.currentOrigin = tab ? Logic.originOf(tab.url) : '';
    $('site-origin').textContent = 'সাইট: ' + (state.currentOrigin || '—');
    var mode = Logic.siteModeFor(state.siteModes, state.currentOrigin);
    document.querySelectorAll('[data-mode]').forEach(function (btn) {
      btn.classList.toggle('mode-on', btn.dataset.mode === mode);
    });
  }

  /* Host access (<all_urls>) can be revoked / not yet granted,
   * especially on Firefox. Check before a run; request from the Start
   * click (user gesture) with Bengali guidance if refused. */
  /* Host access (<all_urls>) can be revoked / not yet granted,
   * especially on Firefox. The request must stay inside the Start
   * click's user gesture, so permissions.request is called directly
   * (no awaited contains() first — that can lose the gesture).
   * Requesting already-granted origins resolves without a prompt.
   * Any failure returns false: the agent does not run. */
  function ensureHostAccess() {
    if (!api.permissions || !api.permissions.request) {
      if (api.permissions && api.permissions.contains) {
        return Promise.resolve(api.permissions.contains({ origins: ['<all_urls>'] }))
          .then(function (has) { return !!has; })
          .catch(function () { return false; });
      }
      return Promise.resolve(false);
    }
    log('সব সাইটে কাজ করার অনুমতি লাগবে। অনুমতির জানালা এলে "Allow/অনুমতি দিন" চাপুন — ' +
      'না দিলে এজেন্ট কোনো পেজ পড়তে পারবে না। পরে ব্রাউজারের Add-ons/Extensions সেটিংস থেকেও দেওয়া যাবে।', 'step');
    try {
      return Promise.resolve(api.permissions.request({ origins: ['<all_urls>'] }))
        .then(function (granted) { return !!granted; })
        .catch(function () { return false; });
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  /* ---------- model call with failover ---------- */

  async function callLane(lane, messages, jsonMode, deadline, keyOverride) {
    var req = Logic.buildModelRequest(lane, messages, { jsonMode: jsonMode });
    var controller = new AbortController();
    state.abort = controller;
    var timeout = Logic.modelTimeoutMs(deadline, Date.now(), 20000);
    if (timeout <= 0) return { ok: false, status: 0, deadline: true };
    var timer = setTimeout(function () { controller.abort(); }, timeout);
    var stopCheck = setInterval(function () {
      if (state.stopRequested || Date.now() >= deadline) controller.abort();
    }, 200);
    try {
      var res = await fetch(req.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + (keyOverride || lane.key)
        },
        body: JSON.stringify(req.body),
        /* A redirect must never carry the key to another origin. */
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: controller.signal
      });
      var data = await res.json().catch(function () { return null; });
      if (!res.ok) return { ok: false, status: res.status };
      var content = data && data.choices && data.choices[0] &&
        data.choices[0].message && data.choices[0].message.content;
      if (typeof content !== 'string') return { ok: false, status: 502 };
      return { ok: true, content: content };
    } catch (e) {
      return { ok: false, status: 0, aborted: state.stopRequested,
        deadline: Date.now() >= deadline };
    } finally {
      clearTimeout(timer);
      clearInterval(stopCheck);
    }
  }

  /* Rotation: provider 1 key 1..n, then provider 2, ... 429/401 cool
   * down that KEY (hash identity) and try the next key; provider
   * errors cool down the lane. A deadline/stop abort never cools
   * anything down. Repair-call status drives its cooldown. */
  async function askModel(messages, deadline) {
    readLanesFromDom();
    var entries = Logic.laneKeyOrder(state.lanes, Date.now(), state.cooldowns);
    if (!entries.length) return { ok: false, error: 'no-lane' };
    var lastError = 'unknown';
    var skippedLanes = {};
    for (var i = 0; i < entries.length; i++) {
      if (state.stopRequested) return { ok: false, error: 'stopped' };
      if (Date.now() >= deadline) return { ok: false, error: 'deadline' };
      var lane = entries[i].lane;
      var key = entries[i].key;
      if (skippedLanes[Logic.laneIdentity(lane)]) continue;
      var res = await callLane(lane, messages, true, deadline, key);
      if (state.stopRequested) return { ok: false, error: 'stopped' };
      if (res.deadline || Date.now() >= deadline) return { ok: false, error: 'deadline' };
      if (!res.ok && res.status === 400) {
        res = await callLane(lane, messages, false, deadline, key);
        if (state.stopRequested) return { ok: false, error: 'stopped' };
        if (res.deadline || Date.now() >= deadline) return { ok: false, error: 'deadline' };
      }
      if (res.ok) {
        var parsed = Logic.parseAction(res.content);
        if (parsed.ok) return { ok: true, action: parsed.action, laneName: lane.name };
        var repair = messages.concat([
          { role: 'assistant', content: Logic.redactSensitiveText(res.content.slice(0, 500)) },
          { role: 'user', content: 'ওটা ঠিক JSON ছিল না। শুধু একটি JSON action দাও, আর কিছু নয়।' }
        ]);
        var res2 = await callLane(lane, repair, true, deadline, key);
        if (state.stopRequested) return { ok: false, error: 'stopped' };
        if (res2.deadline || Date.now() >= deadline) return { ok: false, error: 'deadline' };
        if (res2.ok) {
          var parsed2 = Logic.parseAction(res2.content);
          if (parsed2.ok) return { ok: true, action: parsed2.action, laneName: lane.name };
          Logic.applyKeyCooldown(state.cooldowns, lane, key, 422, Date.now());
          lastError = 'bad-json:' + lane.name;
        } else {
          /* Repair failure: cooldown from the repair call's status. */
          Logic.applyKeyCooldown(state.cooldowns, lane, key, res2.status || 422, Date.now());
          lastError = 'http-' + res2.status + ':' + lane.name;
        }
        storageSet({ cooldowns: state.cooldowns }).catch(function () {});
        log('লেন ' + lane.name + ' ঠিক JSON দিচ্ছে না, পরের চাবি/লেন চেষ্টা করছি।', 'step');
        continue;
      }
      lastError = 'http-' + res.status + ':' + lane.name;
      if (Logic.shouldFailover(res.status)) {
        if (res.status === 429 || res.status === 401 || res.status === 403) {
          Logic.applyKeyCooldown(state.cooldowns, lane, key, res.status, Date.now());
          log('লেন ' + lane.name + ' চাবি ' + Logic.maskKey(key) +
            ' এখন কাজ করছে না (' + res.status + '), পরের চাবি চেষ্টা করছি।', 'step');
        } else {
          Logic.applyCooldown(state.cooldowns, lane, res.status, Date.now());
          skippedLanes[Logic.laneIdentity(lane)] = 1;
          log('লেন ' + lane.name + ' এখন কাজ করছে না (' + (res.status || 'নেটওয়ার্ক') + '), পরের লেন চেষ্টা করছি।', 'step');
        }
        storageSet({ cooldowns: state.cooldowns }).catch(function () {});
        continue;
      }
      return { ok: false, error: lastError };
    }
    return { ok: false, error: lastError };
  }

  /* ---------- agent loop ---------- */

  function describeAction(action, snapshot) {
    var el = snapshot && (snapshot.elements || []).find(function (e) { return e.ref === action.ref; });
    var label = el ? '"' + Logic.redactSensitiveText(el.label || '') + '"' : (action.ref ? '[' + action.ref + ']' : '');
    switch (action.a) {
      case 'click': return 'ক্লিক: ' + label;
      case 'type': return 'লেখা ' + label + ': "' + Logic.redactSensitiveText(action.text || '') + '"' + (action.submit ? ' + Enter' : '');
      case 'scroll': return 'স্ক্রল ' + (action.dir === 'up' ? 'উপরে' : 'নিচে');
      case 'navigate': return 'যাওয়া: ' + Logic.redactUrl(action.url);
      case 'back': return 'পেছনে যাওয়া';
      case 'wait': return 'অপেক্ষা ' + action.ms + 'ms';
      case 'done': return 'শেষ';
      case 'ask': return 'প্রশ্ন';
      default: return action.a;
    }
  }

  function sleepInterruptible(ms, deadline) {
    return new Promise(function (resolve) {
      var end = Math.min(Date.now() + ms, deadline);
      var tick = function () {
        if (state.stopRequested || Date.now() >= end) resolve();
        else setTimeout(tick, Math.min(100, end - Date.now()));
      };
      tick();
    });
  }

  async function run(goal) {
    if (state.runActive) return;
    state.runActive = true;
    state.running = true;
    state.stopRequested = false;
    state.runId += 1;
    var runId = state.runId;
    $('start').disabled = true;
    setStatus('চলছে… থামাতে "থামুন" চাপুন');
    var history = [];
    var signatures = [];
    var cancelled = new Set();
    var triedNoChange = new Set();
    var staleCount = 0;
    var notice = '';
    var startedAt = Date.now();
    var deadline = startedAt + Logic.WALL_MS;
    state.deadline = deadline;
    /* Safety pauses the user has already resumed past, keyed by
     * origin+path+reasons: resuming proceeds with the rest of the
     * task instead of pausing again on the same page, while typing
     * into a secret field stays forbidden (checked per action). */
    var safetyAcknowledged = new Set();
    var localAction = Logic.parseLocalCommand(goal);
    var localDone = false;
    var prevSignature = '';
    var stepTimings = [];
    var modelTimings = [];
    var routeSteps = [];
    var routeCacheable = !Logic.hasSensitiveText(goal);
    var replay = null;
    var replayIndex = 0;
    var startOrigin = '';
    var stopped = function () {
      if (state.stopRequested) { log('থামানো হয়েছে।', 'err'); return true; }
      if (Date.now() >= deadline) { log('৫ মিনিট হয়ে গেছে, থামলাম।', 'err'); return true; }
      return false;
    };

    try {
      /* Pin exactly one tab for the whole run and show it before
       * starting; a guessed (fallback) tab needs explicit approval. */
      var cand = await pinnedTabCandidate();
      if (stopped()) return;
      if (!cand.tab) { log('কোনো ওয়েব পেজ খোলা নেই। আগে একটা সাইট খুলুন।', 'err'); return; }
      state.pinnedTabId = cand.tab.id;
      state.pinnedSource = cand.source;
      state.lastTabId = cand.tab.id;
      showPinned(cand.tab, cand.source);
      log('কাজের ট্যাব: ' + Logic.originOf(cand.tab.url) + ' — "' +
        Logic.cleanText(cand.tab.title || '', 80) + '"', 'step');
      startOrigin = Logic.originOf(cand.tab.url);
      if (!localAction) {
        var cached = state.routeCache[Logic.routeCacheKey(startOrigin, goal)];
        if (cached && cached.steps && cached.steps.length) {
          replay = cached.steps;
          log('আগের সফল পথ পাওয়া গেছে — যাচাই করে আবার চালাচ্ছি, মিল না হলে মডেল নেবে।', 'step');
        }
      }
      if (cand.source === 'fallback') {
        var okTab = await confirmCard({
          origin: Logic.originOf(cand.tab.url),
          label: 'এই ট্যাবেই কাজ হবে: "' + Logic.cleanText(cand.tab.title || '', 80) + '"',
          text: ''
        });
        if (!okTab || stopped()) { log('থামানো হয়েছে।', 'err'); return; }
      }

      for (var step = 1; step <= state.maxSteps; step++) {
        if (stopped()) return;

        var stepStart = Date.now();
        var tab = await tabOp(api.tabs.get(state.pinnedTabId), 'tabs.get')
          .catch(function () { return null; });
        if (stopped()) return;
        if (!tab || !Logic.isWebTab(tab)) {
          log('কাজের ট্যাবটা বন্ধ হয়ে গেছে বা ওয়েব পেজ নয়, থামলাম।', 'err');
          return;
        }
        var origin = Logic.originOf(tab.url);
        state.currentOrigin = origin;
        var mode = Logic.siteModeFor(state.siteModes, origin);
        if (mode === 'block') {
          log('এই সাইটে (Block) এজেন্ট চলবে না: ' + origin, 'err');
          return;
        }

        var snapRes = await sendToTab(tab.id, { type: 'snapshot' });
        if (stopped()) return;
        if (!snapRes || !snapRes.ok) {
          log('পেজ পড়া যাচ্ছে না। পেজটা রিলোড করে আবার চেষ্টা করুন।', 'err');
          return;
        }
        var snapshot = snapRes.snapshot;

        var safety = Logic.classifySafety(snapshot);
        if (safety.pause) {
          var safetyKey = Logic.safetyAckKey(snapshot, origin);
          routeCacheable = false; /* a route through a secret step is never cached */
          if (!safetyAcknowledged.has(safetyKey)) {
            log('সংবেদনশীল ধাপ পাওয়া গেছে (' + safety.reasons.join(', ') + ') — থামলাম।', 'step');
            var resumed = await pauseCard(safety.reasons);
            if (!resumed || stopped()) { log('থামানো হয়েছে।', 'err'); return; }
            safetyAcknowledged.add(safetyKey);
            notice = 'পেজে গোপন ঘর (পাসওয়ার্ড/OTP/কার্ড) আছে, ব্যবহারকারী নিজে সেই ধাপ করেছেন। ' +
              'গোপন ঘরে কখনো লিখো না; বাকি কাজ এগিয়ে নাও, না পারলে ask দাও।';
            step--; /* pausing does not consume a step */
            continue;
          }
          notice = notice || 'পেজে গোপন ঘর আছে — সেখানে লিখো না, বাকি কাজ করো।';
        }

        var action = null;
        var laneName = '';
        var modelMs = 0;
        if (localAction && !localDone) {
          /* Tier 0: deterministic local command, no model call.
           * Snapshot + safety pause above already applied. */
          action = localAction;
          laneName = 'লোকাল';
        } else if (replay && replayIndex < replay.length) {
          var rstep = replay[replayIndex];
          if (rstep.a === 'click') {
            var rtarget = Logic.findRouteTarget(snapshot.elements, rstep.fingerprint);
            if (!rtarget) {
              log('সংরক্ষিত পথ মিলছে না — মডেল দিয়ে এগোচ্ছি।', 'step');
              replay = null;
            } else {
              action = { a: 'click', ref: rtarget.ref };
              laneName = 'সংরক্ষিত পথ';
            }
          } else {
            action = Object.assign({}, rstep);
            delete action.fingerprint;
            laneName = 'সংরক্ষিত পথ';
          }
        }
        if (!action) {
          var signature = Logic.snapshotSignature(snapshot);
          var unchanged = signature === prevSignature;
          prevSignature = signature;
          if (!(snapshot.elements || []).length) {
            notice = notice || 'পেজ থেকে কোনো উপাদান পাওয়া যায়নি (DOM খালি/canvas হতে পারে)। ' +
              'ভিশন নেই — ask দিয়ে ব্যবহারকারীকে জানাও।';
          }
          var messages = Logic.buildMessages({
            goal: goal,
            history: history,
            notice: notice,
            snapshotText: Logic.formatSnapshot(snapshot, { unchanged: unchanged })
          });
          notice = '';
          var modelStart = Date.now();
          var reply = await askModel(messages, deadline);
          modelMs = Date.now() - modelStart;
          modelTimings.push(modelMs);
          if (stopped()) return;
          if (!reply.ok) {
            log(reply.error === 'no-lane'
              ? 'কোনো লেনে চাবি বসানো নেই (বা Base URL https নয়)। সেটিংসে গিয়ে একটা লেনে চাবি বসান।'
              : 'মডেল থেকে উত্তর পাওয়া যায়নি (' + reply.error + ')। চাবি/লেন দেখে আবার চেষ্টা করুন।', 'err');
            return;
          }
          action = reply.action;
          laneName = reply.laneName;
        }
        var summary = describeAction(action, snapshot);
        log('ধাপ ' + step + ' (' + laneName + '): ' + summary, 'step');

        if (action.a === 'done') {
          if (routeCacheable && routeSteps.length && !replay && startOrigin) {
            state.routeCache[Logic.routeCacheKey(startOrigin, goal)] = {
              steps: routeSteps, updatedAt: Date.now()
            };
            state.routeCache = Logic.pruneRouteCache(state.routeCache);
            storageSet({ routeCache: state.routeCache }).catch(function () {});
          }
          log(action.note || 'কাজ শেষ।', 'done');
          return;
        }
        if (action.a === 'ask') { log(action.note || 'আরও তথ্য লাগবে।', 'done'); return; }

        var target = (snapshot.elements || []).find(function (e) { return e.ref === action.ref; });

        /* Secret typing is forbidden per action, even after a resume:
         * block just this action and tell the model, no pause loop. */
        if ((action.a === 'type' || action.a === 'click') && target && Logic.isSecretElement(target)) {
          notice = 'ওই ঘরটা গোপন (পাসওয়ার্ড/OTP/কার্ড) — সেখানে লেখা যাবে না। অন্য পথ নাও বা ask দাও।';
          history.push({ summary: summary + ' → গোপন ঘরে লেখা আটকানো হয়েছে' });
          continue;
        }

        var sig = Logic.actionSignature(action);
        if (cancelled.has(sig)) {
          if (localAction) { log('থামানো হয়েছে।', 'err'); return; }
          notice = 'ব্যবহারকারী এই কাজটা বাতিল করেছেন, আবার প্রস্তাব করো না। অন্য পথ নাও বা ask দাও।';
          history.push({ summary: summary + ' → ব্যবহারকারী বাতিল করেছেন' });
          continue;
        }
        if (triedNoChange.has(sig)) {
          notice = 'এই কাজটা আগেই করা হয়েছে, পেজে কোনো বদল হয়নি। আবার করো না — অন্য পথ নাও বা ask দাও।';
          history.push({ summary: summary + ' → আগেই চেষ্টা হয়েছে, বদল হয়নি' });
          signatures.push(sig);
          if (Logic.detectLoop(signatures)) {
            log('একই কাজ বারবার হচ্ছে, থামলাম। অন্যভাবে বলে আবার চেষ্টা করুন।', 'err');
            return;
          }
          continue;
        }
        signatures.push(sig);
        if (Logic.detectLoop(signatures)) {
          log('একই কাজ বারবার হচ্ছে, থামলাম। অন্যভাবে বলে আবার চেষ্টা করুন।', 'err');
          return;
        }

        /* Confirmation: consequential click/submit, payment/delete
         * even in Allow mode, and risky navigate (cross-origin,
         * private/LAN, credential URL, http). Block origin blocks. */
        var decision = Logic.confirmationDecision({
          action: action, target: target, mode: mode,
          origin: origin, currentUrl: tab.url, siteModes: state.siteModes
        });
        if (replay && (decision.confirm || decision.blocked)) {
          /* A cached step that now needs confirmation is not replayed
           * silently: abandon the cache, let the model decide. */
          log('সংরক্ষিত পথে এখন অনুমতি লাগবে — মডেল দিয়ে এগোচ্ছি।', 'step');
          replay = null;
          step--;
          continue;
        }
        if (decision.blocked) {
          log('এই কাজটা আটকানো হয়েছে (' + decision.blocked + '): ' +
            (action.a === 'navigate' ? Logic.redactUrl(action.url) : summary), 'err');
          cancelled.add(sig);
          history.push({ summary: summary + ' → আটকানো হয়েছে (' + decision.blocked + ')' });
          if (localAction) return;
          notice = 'ওই ঠিকানা/কাজ অনুমোদিত নয়। অন্য পথ নাও বা ask দাও।';
          continue;
        }
        if (decision.confirm) {
          /* Show the destination this action will actually use
           * (click: own formaction || form action / labelled
           * submit; type+Enter: default submitter's formaction
           * || form action). */
          var destRaw = Logic.actualDestination(action, target);
          var approved = await confirmCard({
            origin: action.a === 'navigate' ? Logic.originOf(action.url) : origin,
            label: action.a === 'navigate'
              ? 'অন্য পেজে যাওয়া: ' + Logic.redactUrl(action.url)
              : (target ? Logic.redactSensitiveText(target.label || '') : summary),
            destination: destRaw ? Logic.redactDestination(destRaw, tab.url) : '',
            text: action.a === 'type' ? Logic.redactSensitiveText(action.text || '') : ''
          });
          if (stopped()) return;
          if (!approved) {
            if (localAction) { log('থামানো হয়েছে।', 'err'); return; }
            cancelled.add(sig);
            history.push({ summary: summary + ' → ব্যবহারকারী অনুমতি দেননি' });
            notice = 'ব্যবহারকারী ওই কাজটা বাতিল করেছেন। আবার প্রস্তাব করো না।';
            continue;
          }
        }

        var result;
        var execStart = Date.now();
        if (action.a === 'navigate') {
          try {
            await tabOp(api.tabs.update(tab.id, { url: action.url }), 'tabs.update');
          } catch (e) {
            log('পেজে যাওয়া যায়নি: ' + String(e && e.message || e), 'err');
            return;
          }
          if (stopped()) return;
          await sleepInterruptible(1200, deadline);
          if (stopped()) return;
          result = { ok: true, change: 'navigated' };
        } else if (action.a === 'back') {
          var beforeUrl = tab.url;
          var backError = null;
          try { await tabOp(api.tabs.goBack(tab.id), 'tabs.goBack'); }
          catch (e) { backError = e; }
          if (stopped()) return;
          if (backError) {
            /* Honest result: goBack failed, do not claim navigation. */
            log('পেছনে যাওয়া যায়নি (আগের পেজ নেই বা ব্রাউজার আটকেছে)।', 'err');
            history.push({ summary: summary + ' → পেছনে যাওয়া ব্যর্থ' });
            notice = 'পেছনে যাওয়া যায়নি। অন্য পথ নাও বা ask দাও।';
            if (localAction) return;
            continue;
          }
          await sleepInterruptible(800, deadline);
          if (stopped()) return;
          var landed = await tabOp(api.tabs.get(tab.id), 'tabs.get')
            .catch(function () { return null; });
          if (landed && Logic.siteModeFor(state.siteModes, Logic.originOf(landed.url)) === 'block') {
            log('পেছনে গিয়ে Block করা সাইটে পৌঁছেছে — এজেন্ট থামল।', 'err');
            return;
          }
          result = { ok: true,
            change: landed && landed.url !== beforeUrl ? 'navigated' : 'no_change' };
        } else {
          result = await sendToTab(tab.id, {
            type: 'execute', action: action, snapshotId: snapshot.snapshotId,
            runId: runId, deadline: deadline
          });
          if (stopped()) return;
          if (result && result.stopped) { log('থামানো হয়েছে।', 'err'); return; }
        }
        var execMs = Date.now() - execStart;
        var stepMs = Date.now() - stepStart;
        stepTimings.push(stepMs);
        log('সময়: ধাপ ' + stepMs + 'ms' +
          (modelMs ? ' (মডেল ' + modelMs + 'ms' : ' (লোকাল') +
          ', কাজ ' + execMs + 'ms)', 'step');

        if (result && result.unknownOutcome) {
          log('কাজটা হয়েছে কিনা নিশ্চিত হওয়া যাচ্ছে না (পেজের উত্তর আসেনি) — ' +
            'একই কাজ আবার না করে থামলাম। পেজ দেখে আবার শুরু করুন।', 'err');
          return;
        }
        if (result && result.stale) {
          staleCount++;
          log('পেজ বদলে গেছে, আবার দেখছি (' + staleCount + ')…', 'step');
          history.push({ summary: summary + ' → পেজ বদলে গিয়েছিল, আবার দেখা হচ্ছে' });
          if (staleCount >= 3) {
            log('পেজ বারবার বদলে যাচ্ছে, থামলাম। পেজ স্থির হলে আবার শুরু করুন।', 'err');
            return;
          }
          step--;
          continue;
        }
        staleCount = 0;

        if (result && result.blocked === 'secret-field') {
          notice = 'ওই ঘরটা গোপন — সেখানে লেখা যাবে না। অন্য পথ নাও বা ask দাও।';
          history.push({ summary: summary + ' → গোপন ঘরে লেখা আটকানো হয়েছে' });
          continue;
        }

        var change = (result && result.change) || 'error';
        if (change === 'no_change') {
          triedNoChange.add(sig);
          notice = 'আগের কাজে পেজে কোনো বদল হয়নি। একই কাজ আবার করো না, অন্য পথ নাও।';
        }
        history.push({ summary: summary + ' → ' + change });
        if (replay) {
          if (change === 'no_change' || change === 'error') {
            log('সংরক্ষিত পথে বদল হয়নি — মডেল দিয়ে এগোচ্ছি।', 'step');
            replay = null;
          } else {
            replayIndex++;
            if (replayIndex >= replay.length) {
              log('সংরক্ষিত পথ শেষ — কাজ সম্পন্ন।', 'done');
              return;
            }
          }
        } else if (!localAction) {
          var rstep2 = { a: action.a };
          if (action.a === 'click' && target) {
            rstep2.fingerprint = target.fingerprint;
            rstep2.consequential = Logic.isConsequentialElement(target) || decision.confirm;
            rstep2.secret = Logic.isSecretElement(target);
          }
          if (action.a === 'navigate') rstep2.url = action.url;
          if (action.a === 'scroll') rstep2.dir = action.dir;
          if (action.a === 'wait') rstep2.ms = action.ms;
          if (Logic.isCacheableStep(rstep2) && change !== 'error' && !decision.confirm) routeSteps.push(rstep2);
          else routeCacheable = false;
        }
        if (localAction && !localDone) {
          localDone = true;
          log('লোকাল কমান্ড শেষ (' + stepMs + 'ms)।', 'done');
          return;
        }
      }
      log('সর্বোচ্চ ধাপ শেষ। কাজটা ছোট করে আবার বলুন, বা সেটিংসে ধাপ বাড়ান।', 'err');
    } catch (err) {
      log('ভুল হয়েছে: ' + String(err && err.message || err), 'err');
    } finally {
      if (stepTimings.length) {
        var ts = Logic.timingSummary(stepTimings);
        var ms2 = Logic.timingSummary(modelTimings);
        log('সময়ের হিসাব: ধাপ p50 ' + ts.p50 + 'ms, p95 ' + ts.p95 + 'ms' +
          (modelTimings.length ? '; মডেল p50 ' + ms2.p50 + 'ms, p95 ' + ms2.p95 + 'ms' : '') +
          ' (' + ts.count + ' ধাপ)', 'step');
      }
      hideCursor();
      state.runActive = false;
      state.running = false;
      state.pinnedTabId = null;
      state.pinnedSource = null;
      $('start').disabled = false;
      setStatus('প্রস্তুত');
      refreshSiteMode().catch(function () {});
    }
  }

  /* ---------- wiring ---------- */

  $('start').addEventListener('click', async function () {
    if (state.running) return;
    if (state.testAllRunning) { log('চাবি পরীক্ষা চলছে — শেষ হলে শুরু করুন।', 'err'); return; }
    /* A Stop pressed while idle (or at the end of the last run)
     * must not brick this run: reset before anything checks it.
     * A Stop pressed after this point still stops this start. */
    state.stopRequested = false;
    var goal = $('goal').value.trim();
    if (!goal) { log('আগে লিখুন কী করতে হবে।', 'err'); return; }
    /* Double-start guard: running is set synchronously, before any
     * await, so a double tap cannot start two runs. */
    state.running = true;
    $('start').disabled = true;
    try {
      var local = Logic.parseLocalCommand(goal);
      if (local && local.a === 'stop') {
        log('থামানো হয়েছে।', 'done');
        return;
      }
      /* Host-access request must come from this user gesture. */
      var hasAccess = await ensureHostAccess();
      if (state.stopRequested) { log('থামানো হয়েছে।', 'err'); return; }
      if (!hasAccess) {
        log('অনুমতি ছাড়া এজেন্ট চলবে না। ব্রাউজারের Add-ons/Extensions সেটিংসে গিয়ে ' +
          'Browser Agent-কে সব সাইটে অনুমতি দিন, তারপর আবার শুরু করুন।', 'err');
        return;
      }
      log(goal, 'me');
      saveSettings().catch(function () {});
      await run(goal);
    } finally {
      if (!state.runActive) {
        state.running = false;
        $('start').disabled = false;
        setStatus('প্রস্তুত');
      }
    }
  });
  $('stop').addEventListener('click', function () {
    if (state.testAllRunning) {
      state.testStopRequested = true;
      if (state.testAbort) state.testAbort.abort();
      log('চাবি পরীক্ষা থামানো হচ্ছে…', 'step');
      return;
    }
    state.stopRequested = true;
    /* Tell the content script too: its execute stop flag prevents a
     * click/type that is still gliding/pressing. */
    if (state.lastTabId != null) {
      try {
        var sp = api.tabs.sendMessage(state.lastTabId,
          { type: 'stop', runId: state.runId });
        if (sp && sp.catch) sp.catch(function () {});
      } catch (e) {}
    }
    hideCursor();
    if (state.abort) state.abort.abort();
    if (state.cardResolve) state.cardResolve(false);
    log('থামার নির্দেশ দেওয়া হয়েছে।', 'step');
  });
  $('save').addEventListener('click', function () { saveSettings(); });
  $('add-lane').addEventListener('click', function () {
    if (state.testAllRunning) {
      log('চাবি পরীক্ষা চলছে — শেষ হলে নতুন লেন যোগ করুন।', 'err');
      return;
    }
    readLanesFromDom();
    state.lanes.push({ id: Logic.uniqueLaneId(state.lanes), name: 'Custom', baseUrl: '', model: '', key: '', enabled: true, cooldownUntil: 0 });
    renderLanes();
  });
  document.querySelectorAll('[data-mode]').forEach(function (btn) {
    btn.addEventListener('click', async function () {
      await refreshSiteMode(); /* mode applies to the pinned tab's origin */
      if (!state.currentOrigin) return;
      state.siteModes[state.currentOrigin] = btn.dataset.mode;
      await storageSet({ siteModes: state.siteModes });
      refreshSiteMode();
    });
  });

  /* Panel-as-tab route: on Lemur the action already opens a tab
   * (a popup would close when the user taps the page to do a secret
   * step, losing the pause/resume state). This button covers any
   * popup context: open/focus the panel in a full tab instead. */
  var openTabBtn = $('open-tab');
  if (openTabBtn) {
    openTabBtn.addEventListener('click', async function () {
      if (state.running || state.testAllRunning) {
        log('কাজ চলছে — শেষ হলে ট্যাবে খুলুন, নাহলে চলমান প্যানেল বন্ধ হয়ে যাবে।', 'err');
        return;
      }
      try {
        var url = api.runtime.getURL('panel.html');
        var own = api.tabs.getCurrent ? await api.tabs.getCurrent() : null;
        if (own && own.url === url) { log('প্যানেল ইতিমধ্যে ট্যাব হিসেবে খোলা আছে।', 'step'); return; }
        var tabs = await api.tabs.query({ url: url });
        if (tabs && tabs.length) await api.tabs.update(tabs[0].id, { active: true });
        else await api.tabs.create({ url: url });
      } catch (e) {
        log('ট্যাবে খোলা যায়নি: ' + String(e && e.message || e), 'err');
      }
    });
  }

  loadSettings().then(refreshSiteMode).catch(function (err) {
    log('সেটিংস পড়া যায়নি: ' + String(err && err.message || err), 'err');
  });
})();
