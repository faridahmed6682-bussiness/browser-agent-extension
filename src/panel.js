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
    deadline: 0
  };

  /* ---------- storage ---------- */

  function storageGet(keys) {
    return Promise.resolve(api.storage.local.get(keys));
  }
  function storageSet(obj) {
    return Promise.resolve(api.storage.local.set(obj));
  }

  function defaultLanes() {
    return Logic.PRESETS.map(function (p) {
      return { id: p.id, name: p.name, baseUrl: p.baseUrl, model: p.model, key: '', enabled: true, cooldownUntil: 0 };
    });
  }

  async function loadSettings() {
    var data = await storageGet(['lanes', 'maxSteps', 'siteModes', 'cooldowns']);
    state.lanes = Array.isArray(data.lanes) && data.lanes.length ? data.lanes : defaultLanes();
    /* Bind legacy keys to the origin they were saved with. */
    state.lanes = state.lanes.map(function (lane) {
      if (lane.key && !lane.keyOrigin) lane.keyOrigin = Logic.originOf(lane.baseUrl || '');
      return lane;
    });
    state.cooldowns = data.cooldowns && typeof data.cooldowns === 'object' ? data.cooldowns : {};
    state.maxSteps = Logic.clampMaxSteps(data.maxSteps);
    state.siteModes = data.siteModes && typeof data.siteModes === 'object' ? data.siteModes : {};
    $('max-steps').value = state.maxSteps;
    renderLanes();
  }

  async function saveSettings() {
    readLanesFromDom();
    state.maxSteps = Logic.clampMaxSteps($('max-steps').value);
    $('max-steps').value = state.maxSteps;
    var bad = state.lanes.filter(function (l) {
      return l.baseUrl && !Logic.validateBaseUrl(l.baseUrl).ok;
    });
    await storageSet({
      lanes: state.lanes, maxSteps: state.maxSteps,
      siteModes: state.siteModes, cooldowns: state.cooldowns
    });
    $('save-note').textContent = bad.length
      ? 'সতর্কতা: "' + bad[0].name + '" লেনের Base URL ঠিক নয় — https:// লাগবে ' +
        '(শুধু নিজের কম্পিউটারের localhost-এ http চলবে)। এই লেন চলবে না।'
      : 'সেভ হয়েছে। চাবি এই ব্রাউজারে সেভ থাকে, শুধু আপনার বেছে নেওয়া প্রোভাইডারের কাছেই যায়।';
    renderLanes();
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

      var title = document.createElement('strong');
      title.textContent = 'লেন ' + (idx + 1) + ': ' + lane.name +
        (lane.key ? ' (চাবি ' + Logic.maskKey(lane.key) + ')' : ' (চাবি নেই)');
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
      field('API চাবি', 'key', 'password', lane.key, 'চাবি এখানে বসান — চ্যাটে পাঠাবেন না');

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
        var p = Logic.PRESETS.find(function (x) { return x.id === preset.value; });
        if (!p) return;
        /* Preset change to a different origin clears the key, so one
         * provider's key is never sent to another provider. */
        var current = {
          id: lane.id, name: box.querySelector('[data-key="name"]').value,
          baseUrl: box.querySelector('[data-key="baseUrl"]').value.trim(),
          model: box.querySelector('[data-key="model"]').value,
          key: box.querySelector('[data-key="key"]').value.trim(),
          keyOrigin: lane.keyOrigin || Logic.originOf(lane.baseUrl || '')
        };
        var next = Logic.applyPresetToLane(current, p);
        box.querySelector('[data-key="name"]').value = next.name;
        box.querySelector('[data-key="baseUrl"]').value = next.baseUrl;
        box.querySelector('[data-key="model"]').value = next.model;
        box.querySelector('[data-key="key"]').value = next.key;
        if (current.key && !next.key) {
          log('প্রিসেট বদলানোয় আগের চাবি মুছে দেওয়া হয়েছে — নতুন প্রোভাইডারের চাবি বসান।', 'step');
        }
      });
      row.appendChild(preset);
      row.appendChild(apply);

      var del = document.createElement('button');
      del.type = 'button';
      del.textContent = 'মুছুন';
      del.addEventListener('click', function () {
        readLanesFromDom();
        state.lanes.splice(idx, 1);
        renderLanes();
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
      lanes.push(Logic.bindLaneKey(prev, {
        id: prev.id || box.dataset.laneId || ('lane-' + Date.now() + '-' + idx),
        name: get('name') || ('লেন ' + (idx + 1)),
        baseUrl: get('baseUrl'),
        model: get('model'),
        key: get('key'),
        enabled: box.querySelector('[data-key="enabled"]').checked,
        cooldownUntil: prev.cooldownUntil || 0
      }));
    });
    if (lanes.length) state.lanes = lanes;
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
      var timer = setTimeout(function () { done(false); }, timeoutMs || 60000);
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
  async function pinnedTabCandidate() {
    var info = { captured: null, activatedIds: [] };
    try {
      var res = await api.runtime.sendMessage({ type: 'get-source-tab' });
      if (res && res.ok) info = res;
    } catch (e) { /* background asleep: fall through to active tab */ }
    var panelTabId = null;
    try {
      var own = api.tabs.getCurrent ? await api.tabs.getCurrent() : null;
      if (own) panelTabId = own.id;
    } catch (e) {}
    var tabs = await api.tabs.query({});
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
    try {
      return await api.tabs.sendMessage(tabId, msg);
    } catch (e) {
      if (msg.type === 'execute' || !isNoReceiverError(e)) {
        if (msg.type === 'execute') return { ok: false, unknownOutcome: true, change: 'error' };
        throw e;
      }
      await api.scripting.executeScript({ target: { tabId: tabId }, files: ['logic.js', 'content.js'] });
      return api.tabs.sendMessage(tabId, msg);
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
      tab = await Promise.resolve(api.tabs.get(state.pinnedTabId)).catch(function () { return null; });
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
  async function ensureHostAccess() {
    if (!api.permissions || !api.permissions.contains) return true;
    try {
      var has = await api.permissions.contains({ origins: ['<all_urls>'] });
      if (has) return true;
      log('সব সাইটে কাজ করার অনুমতি এখনো দেওয়া হয়নি। অনুমতির জানালা এলে "Allow/অনুমতি দিন" চাপুন — ' +
        'না দিলে এজেন্ট কোনো পেজ পড়তে পারবে না। পরে ব্রাউজারের Add-ons/Extensions সেটিংস থেকেও দেওয়া যাবে।', 'step');
      if (!api.permissions.request) return false;
      return !!(await api.permissions.request({ origins: ['<all_urls>'] }));
    } catch (e) {
      return true; /* API unavailable: let the snapshot attempt decide */
    }
  }

  /* ---------- model call with failover ---------- */

  async function callLane(lane, messages, jsonMode, deadline) {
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
          'Authorization': 'Bearer ' + lane.key
        },
        body: JSON.stringify(req.body),
        signal: controller.signal
      });
      var data = await res.json().catch(function () { return null; });
      if (!res.ok) return { ok: false, status: res.status };
      var content = data && data.choices && data.choices[0] &&
        data.choices[0].message && data.choices[0].message.content;
      if (typeof content !== 'string') return { ok: false, status: 502 };
      return { ok: true, content: content };
    } catch (e) {
      return { ok: false, status: 0, aborted: state.stopRequested };
    } finally {
      clearTimeout(timer);
      clearInterval(stopCheck);
    }
  }

  async function askModel(messages, deadline) {
    readLanesFromDom();
    var lanes = Logic.laneOrder(state.lanes, Date.now(), null, state.cooldowns);
    if (!lanes.length) return { ok: false, error: 'no-lane' };
    var lastError = 'unknown';
    for (var i = 0; i < lanes.length; i++) {
      if (state.stopRequested) return { ok: false, error: 'stopped' };
      if (Date.now() >= deadline) return { ok: false, error: 'deadline' };
      var lane = lanes[i];
      var res = await callLane(lane, messages, true, deadline);
      if (state.stopRequested) return { ok: false, error: 'stopped' };
      if (!res.ok && res.status === 400) {
        /* Some providers reject response_format — drop it and retry
         * once on this lane; a second 400 is a lane error: fail over. */
        res = await callLane(lane, messages, false, deadline);
        if (state.stopRequested) return { ok: false, error: 'stopped' };
      }
      if (res.ok) {
        var parsed = Logic.parseAction(res.content);
        if (parsed.ok) return { ok: true, action: parsed.action, laneName: lane.name };
        /* One repair retry on the same lane, then cool it down and
         * fail over (a lane that cannot emit JSON must not be retried
         * first on every step). */
        var repair = messages.concat([
          { role: 'assistant', content: Logic.redactSensitiveText(res.content.slice(0, 500)) },
          { role: 'user', content: 'ওটা ঠিক JSON ছিল না। শুধু একটি JSON action দাও, আর কিছু নয়।' }
        ]);
        var res2 = await callLane(lane, repair, true, deadline);
        if (state.stopRequested) return { ok: false, error: 'stopped' };
        if (res2.ok) {
          var parsed2 = Logic.parseAction(res2.content);
          if (parsed2.ok) return { ok: true, action: parsed2.action, laneName: lane.name };
        }
        Logic.applyCooldown(state.cooldowns, lane, 422, Date.now());
        storageSet({ cooldowns: state.cooldowns }).catch(function () {});
        lastError = 'bad-json:' + lane.name;
        log('লেন ' + lane.name + ' ঠিক JSON দিচ্ছে না, পরের লেন চেষ্টা করছি।', 'step');
        continue;
      }
      lastError = 'http-' + res.status + ':' + lane.name;
      if (Logic.shouldFailover(res.status)) {
        Logic.applyCooldown(state.cooldowns, lane, res.status, Date.now());
        storageSet({ cooldowns: state.cooldowns }).catch(function () {});
        log('লেন ' + lane.name + ' এখন কাজ করছে না (' + (res.status || 'নেটওয়ার্ক') + '), পরের লেন চেষ্টা করছি।', 'step');
        continue;
      }
      return { ok: false, error: lastError };
    }
    return { ok: false, error: lastError };
  }

  /* ---------- agent loop ---------- */

  function describeAction(action, snapshot) {
    var el = snapshot && (snapshot.elements || []).find(function (e) { return e.ref === action.ref; });
    var label = el ? '"' + el.label + '"' : (action.ref ? '[' + action.ref + ']' : '');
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
    state.running = true;
    state.stopRequested = false;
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

        var tab = await Promise.resolve(api.tabs.get(state.pinnedTabId))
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
          var safetyKey = origin + Logic.redactUrl(snapshot.url) + '|' + safety.reasons.join(',');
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

        var messages = Logic.buildMessages({
          goal: goal,
          history: history,
          notice: notice,
          snapshotText: Logic.formatSnapshot(snapshot)
        });
        notice = '';
        var reply = await askModel(messages, deadline);
        if (stopped()) return;
        if (!reply.ok) {
          log(reply.error === 'no-lane'
            ? 'কোনো লেনে চাবি বসানো নেই (বা Base URL https নয়)। সেটিংসে গিয়ে একটা লেনে চাবি বসান।'
            : 'মডেল থেকে উত্তর পাওয়া যায়নি (' + reply.error + ')। চাবি/লেন দেখে আবার চেষ্টা করুন।', 'err');
          return;
        }
        var action = reply.action;
        var summary = describeAction(action, snapshot);
        log('ধাপ ' + step + ' (' + reply.laneName + '): ' + summary, 'step');

        if (action.a === 'done') { log(action.note || 'কাজ শেষ।', 'done'); return; }
        if (action.a === 'ask') { log(action.note || 'আরও তথ্য লাগবে।', 'done'); return; }

        var target = (snapshot.elements || []).find(function (e) { return e.ref === action.ref; });

        /* Secret typing is forbidden per action, even after a resume:
         * block just this action and tell the model, no pause loop. */
        if (action.a === 'type' && target && Logic.isSecretElement(target)) {
          notice = 'ওই ঘরটা গোপন (পাসওয়ার্ড/OTP/কার্ড) — সেখানে লেখা যাবে না। অন্য পথ নাও বা ask দাও।';
          history.push({ summary: summary + ' → গোপন ঘরে লেখা আটকানো হয়েছে' });
          continue;
        }

        var sig = Logic.actionSignature(action);
        if (cancelled.has(sig)) {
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
          origin: origin, siteModes: state.siteModes
        });
        if (decision.blocked) {
          log('এই কাজটা আটকানো হয়েছে (' + decision.blocked + '): ' +
            (action.a === 'navigate' ? Logic.redactUrl(action.url) : summary), 'err');
          cancelled.add(sig);
          history.push({ summary: summary + ' → আটকানো হয়েছে (' + decision.blocked + ')' });
          notice = 'ওই ঠিকানা/কাজ অনুমোদিত নয়। অন্য পথ নাও বা ask দাও।';
          continue;
        }
        if (decision.confirm) {
          var approved = await confirmCard({
            origin: action.a === 'navigate' ? Logic.originOf(action.url) : origin,
            label: action.a === 'navigate'
              ? 'অন্য পেজে যাওয়া: ' + Logic.redactUrl(action.url)
              : (target ? target.label : summary),
            text: action.a === 'type' ? Logic.redactSensitiveText(action.text || '') : ''
          });
          if (stopped()) return;
          if (!approved) {
            cancelled.add(sig);
            history.push({ summary: summary + ' → ব্যবহারকারী অনুমতি দেননি' });
            notice = 'ব্যবহারকারী ওই কাজটা বাতিল করেছেন। আবার প্রস্তাব করো না।';
            continue;
          }
        }

        var result;
        if (action.a === 'navigate') {
          await api.tabs.update(tab.id, { url: action.url });
          if (stopped()) return;
          await sleepInterruptible(1200, deadline);
          if (stopped()) return;
          result = { ok: true, change: 'navigated' };
        } else if (action.a === 'back') {
          try { await api.tabs.goBack(tab.id); } catch (e) {}
          if (stopped()) return;
          await sleepInterruptible(800, deadline);
          if (stopped()) return;
          result = { ok: true, change: 'navigated' };
        } else {
          result = await sendToTab(tab.id, {
            type: 'execute', action: action, snapshotId: snapshot.snapshotId
          });
          if (stopped()) return;
        }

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
      }
      log('সর্বোচ্চ ধাপ শেষ। কাজটা ছোট করে আবার বলুন, বা সেটিংসে ধাপ বাড়ান।', 'err');
    } catch (err) {
      log('ভুল হয়েছে: ' + String(err && err.message || err), 'err');
    } finally {
      hideCursor();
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
    var goal = $('goal').value.trim();
    if (!goal) { log('আগে লিখুন কী করতে হবে।', 'err'); return; }
    /* Host-access request must come from this user gesture. */
    var hasAccess = await ensureHostAccess();
    if (!hasAccess) {
      log('অনুমতি ছাড়া এজেন্ট চলবে না। ব্রাউজারের Add-ons/Extensions সেটিংসে গিয়ে ' +
        'Browser Agent-কে সব সাইটে অনুমতি দিন, তারপর আবার শুরু করুন।', 'err');
      return;
    }
    log(goal, 'me');
    saveSettings().catch(function () {});
    run(goal);
  });
  $('stop').addEventListener('click', function () {
    state.stopRequested = true;
    hideCursor();
    if (state.abort) state.abort.abort();
    if (state.cardResolve) state.cardResolve(false);
    log('থামার নির্দেশ দেওয়া হয়েছে।', 'step');
  });
  $('save').addEventListener('click', function () { saveSettings(); });
  $('add-lane').addEventListener('click', function () {
    readLanesFromDom();
    state.lanes.push({ id: 'lane-' + Date.now(), name: 'Custom', baseUrl: '', model: '', key: '', enabled: true, cooldownUntil: 0 });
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

  loadSettings().then(refreshSiteMode).catch(function (err) {
    log('সেটিংস পড়া যায়নি: ' + String(err && err.message || err), 'err');
  });
})();
