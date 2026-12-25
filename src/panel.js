'use strict';
/* Browser Agent panel: the agent loop lives here (not in background,
 * not in the content script). Model calls are made from this page only.
 * Keys live in storage.local and are never logged. */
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
    lastTabId: null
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
    var data = await storageGet(['lanes', 'maxSteps', 'siteModes']);
    state.lanes = Array.isArray(data.lanes) && data.lanes.length ? data.lanes : defaultLanes();
    state.maxSteps = Logic.clampMaxSteps(data.maxSteps);
    state.siteModes = data.siteModes && typeof data.siteModes === 'object' ? data.siteModes : {};
    $('max-steps').value = state.maxSteps;
    renderLanes();
  }

  async function saveSettings() {
    readLanesFromDom();
    state.maxSteps = Logic.clampMaxSteps($('max-steps').value);
    $('max-steps').value = state.maxSteps;
    await storageSet({ lanes: state.lanes, maxSteps: state.maxSteps, siteModes: state.siteModes });
    $('save-note').textContent = 'সেভ হয়েছে। চাবি শুধু এই ব্রাউজারেই আছে।';
  }

  /* ---------- lanes UI ---------- */

  function renderLanes() {
    var wrap = $('lanes');
    wrap.textContent = '';
    state.lanes.forEach(function (lane, idx) {
      var box = document.createElement('div');
      box.className = 'lane';
      box.dataset.idx = idx;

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
        box.querySelector('[data-key="name"]').value = p.name;
        box.querySelector('[data-key="baseUrl"]').value = p.baseUrl;
        box.querySelector('[data-key="model"]').value = p.model;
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
      var prev = state.lanes[idx] || {};
      var get = function (k) { return box.querySelector('[data-key="' + k + '"]').value.trim(); };
      lanes.push({
        id: prev.id || ('lane-' + Date.now() + '-' + idx),
        name: get('name') || ('লেন ' + (idx + 1)),
        baseUrl: get('baseUrl'),
        model: get('model'),
        key: get('key'),
        enabled: box.querySelector('[data-key="enabled"]').checked,
        cooldownUntil: prev.cooldownUntil || 0
      });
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

  function showCard(build) {
    return new Promise(function (resolve) {
      var card = $('card');
      card.textContent = '';
      card.hidden = false;
      var done = function (value) { card.hidden = true; card.textContent = ''; resolve(value); };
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
      var timer = setTimeout(function () { done(false); }, 60000);
      yes.addEventListener('click', function () { clearTimeout(timer); done(true); });
      no.addEventListener('click', function () { clearTimeout(timer); done(false); });
      row.appendChild(yes); row.appendChild(no);
      card.appendChild(p); card.appendChild(detail); card.appendChild(row);
    });
  }

  function pauseCard(reasons) {
    return showCard(function (card, done) {
      var p = document.createElement('p');
      p.textContent = 'এই ধাপটা আপনি নিজে করুন — পেজে পাসওয়ার্ড / যাচাইকরণ কোড / কার্ড / CAPTCHA আছে। ' +
        'এজেন্ট এখানে লিখবে না। নিজে শেষ করে "আবার শুরু" চাপুন।';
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
    });
  }

  /* ---------- tab / content ---------- */

  async function targetTab() {
    var tabs = await api.tabs.query({});
    var web = (tabs || []).filter(function (t) { return /^https?:\/\//.test(t.url || ''); });
    if (!web.length) return null;
    var active = web.find(function (t) { return t.active; });
    if (active) return active;
    web.sort(function (a, b) { return (b.lastAccessed || 0) - (a.lastAccessed || 0); });
    return web[0];
  }

  async function sendToTab(tabId, msg) {
    try {
      return await api.tabs.sendMessage(tabId, msg);
    } catch (e) {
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
    var tab = await targetTab().catch(function () { return null; });
    state.currentOrigin = tab ? Logic.originOf(tab.url) : '';
    $('site-origin').textContent = 'সাইট: ' + (state.currentOrigin || '—');
    var mode = Logic.siteModeFor(state.siteModes, state.currentOrigin);
    document.querySelectorAll('[data-mode]').forEach(function (btn) {
      btn.classList.toggle('mode-on', btn.dataset.mode === mode);
    });
  }

  /* ---------- model call with failover ---------- */

  async function callLane(lane, messages, jsonMode) {
    var req = Logic.buildModelRequest(lane, messages, { jsonMode: jsonMode });
    var controller = new AbortController();
    state.abort = controller;
    var timer = setTimeout(function () { controller.abort(); }, 20000);
    var stopCheck = setInterval(function () {
      if (state.stopRequested) controller.abort();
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

  async function askModel(messages) {
    readLanesFromDom();
    var lanes = Logic.laneOrder(state.lanes, Date.now());
    if (!lanes.length) return { ok: false, error: 'no-lane' };
    var lastError = 'unknown';
    for (var i = 0; i < lanes.length; i++) {
      if (state.stopRequested) return { ok: false, error: 'stopped' };
      var lane = lanes[i];
      var res = await callLane(lane, messages, true);
      if (!res.ok && res.status === 400) {
        /* Some providers reject response_format — drop it and retry once. */
        res = await callLane(lane, messages, false);
      }
      if (res.ok) {
        var parsed = Logic.parseAction(res.content);
        if (parsed.ok) return { ok: true, action: parsed.action, laneName: lane.name };
        /* One repair retry on the same lane, then fail over. */
        var repair = messages.concat([
          { role: 'assistant', content: res.content.slice(0, 500) },
          { role: 'user', content: 'ওটা ঠিক JSON ছিল না। শুধু একটি JSON action দাও, আর কিছু নয়।' }
        ]);
        var res2 = await callLane(lane, repair, true);
        if (res2.ok) {
          var parsed2 = Logic.parseAction(res2.content);
          if (parsed2.ok) return { ok: true, action: parsed2.action, laneName: lane.name };
        }
        lastError = 'bad-json:' + lane.name;
        continue;
      }
      lastError = 'http-' + res.status + ':' + lane.name;
      if (Logic.shouldFailover(res.status)) {
        lane.cooldownUntil = Date.now() + Logic.cooldownForStatus(res.status);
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
      case 'type': return 'লেখা ' + label + ': "' + Logic.redactDigits(action.text || '') + '"' + (action.submit ? ' + Enter' : '');
      case 'scroll': return 'স্ক্রল ' + (action.dir === 'up' ? 'উপরে' : 'নিচে');
      case 'navigate': return 'যাওয়া: ' + action.url;
      case 'back': return 'পেছনে যাওয়া';
      case 'wait': return 'অপেক্ষা ' + action.ms + 'ms';
      case 'done': return 'শেষ';
      case 'ask': return 'প্রশ্ন';
      default: return action.a;
    }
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

    try {
      for (var step = 1; step <= state.maxSteps; step++) {
        if (state.stopRequested) { log('থামানো হয়েছে।', 'err'); return; }
        if (Date.now() - startedAt > Logic.WALL_MS) { log('৫ মিনিট হয়ে গেছে, থামলাম।', 'err'); return; }

        var tab = await targetTab();
        if (!tab) { log('কোনো ওয়েব পেজ খোলা নেই। আগে একটা সাইট খুলুন।', 'err'); return; }
        state.lastTabId = tab.id;
        var origin = Logic.originOf(tab.url);
        state.currentOrigin = origin;
        var mode = Logic.siteModeFor(state.siteModes, origin);
        if (mode === 'block') {
          log('এই সাইটে (Block) এজেন্ট চলবে না: ' + origin, 'err');
          return;
        }

        var snapRes = await sendToTab(tab.id, { type: 'snapshot' });
        if (!snapRes || !snapRes.ok) {
          log('পেজ পড়া যাচ্ছে না। পেজটা রিলোড করে আবার চেষ্টা করুন।', 'err');
          return;
        }
        var snapshot = snapRes.snapshot;

        var safety = Logic.classifySafety(snapshot);
        if (safety.pause) {
          log('সংবেদনশীল ধাপ পাওয়া গেছে (' + safety.reasons.join(', ') + ') — থামলাম।', 'step');
          var resumed = await pauseCard(safety.reasons);
          if (!resumed || state.stopRequested) { log('থামানো হয়েছে।', 'err'); return; }
          notice = 'ব্যবহারকারী নিজে সংবেদনশীল ধাপটা করেছেন, এখন এগিয়ে যাও।';
          step--; /* pausing does not consume a step */
          continue;
        }

        var messages = Logic.buildMessages({
          goal: goal,
          history: history,
          notice: notice,
          snapshotText: Logic.formatSnapshot(snapshot)
        });
        notice = '';
        var reply = await askModel(messages);
        if (state.stopRequested) { log('থামানো হয়েছে।', 'err'); return; }
        if (!reply.ok) {
          log(reply.error === 'no-lane'
            ? 'কোনো লেনে চাবি বসানো নেই। সেটিংসে গিয়ে একটা লেনে চাবি বসান।'
            : 'মডেল থেকে উত্তর পাওয়া যায়নি (' + reply.error + ')। চাবি/লেন দেখে আবার চেষ্টা করুন।', 'err');
          return;
        }
        var action = reply.action;
        var summary = describeAction(action, snapshot);
        log('ধাপ ' + step + ' (' + reply.laneName + '): ' + summary, 'step');

        if (action.a === 'done') { log(action.note || 'কাজ শেষ।', 'done'); return; }
        if (action.a === 'ask') { log(action.note || 'আরও তথ্য লাগবে।', 'done'); return; }

        var sig = Logic.actionSignature(action);
        if (cancelled.has(sig)) {
          notice = 'ব্যবহারকারী এই কাজটা বাতিল করেছেন, আবার প্রস্তাব করো না। অন্য পথ নাও বা ask দাও।';
          history.push({ summary: summary + ' → ব্যবহারকারী বাতিল করেছেন' });
          continue;
        }
        signatures.push(sig);
        if (Logic.detectLoop(signatures)) {
          log('একই কাজ বারবার হচ্ছে, থামলাম। অন্যভাবে বলে আবার চেষ্টা করুন।', 'err');
          return;
        }

        /* Consequential-action confirmation (Ask mode). */
        var target = (snapshot.elements || []).find(function (e) { return e.ref === action.ref; });
        var consequential = target && Logic.isConsequentialLabel(target.label) &&
          (action.a === 'click' || (action.a === 'type' && action.submit));
        if (consequential && mode !== 'allow') {
          var approved = await confirmCard({
            origin: origin,
            label: target.label,
            text: action.a === 'type' ? Logic.redactDigits(action.text || '') : ''
          });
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
          await new Promise(function (r) { setTimeout(r, 1200); });
          result = { ok: true, change: 'navigated' };
        } else if (action.a === 'back') {
          try { await api.tabs.goBack(tab.id); } catch (e) {}
          await new Promise(function (r) { setTimeout(r, 800); });
          result = { ok: true, change: 'navigated' };
        } else {
          result = await sendToTab(tab.id, {
            type: 'execute', action: action, snapshotId: snapshot.snapshotId
          });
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
          log('এই ধাপটা আপনি নিজে করুন — গোপন ঘরে এজেন্ট লিখবে না।', 'err');
          var again = await pauseCard(['secret-field']);
          if (!again) return;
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
      $('start').disabled = false;
      setStatus('প্রস্তুত');
      refreshSiteMode().catch(function () {});
    }
  }

  /* ---------- wiring ---------- */

  $('start').addEventListener('click', function () {
    if (state.running) return;
    var goal = $('goal').value.trim();
    if (!goal) { log('আগে লিখুন কী করতে হবে।', 'err'); return; }
    log(goal, 'me');
    saveSettings().catch(function () {});
    run(goal);
  });
  $('stop').addEventListener('click', function () {
    state.stopRequested = true;
    hideCursor();
    if (state.abort) state.abort.abort();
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
      if (!state.currentOrigin) await refreshSiteMode();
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
