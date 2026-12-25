import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const bg = readFileSync(new URL('../src/background.js', import.meta.url), 'utf8');
const panel = readFileSync(new URL('../src/panel.js', import.meta.url), 'utf8');
const gh = readFileSync(new URL('../src/github-client.js', import.meta.url), 'utf8');

test('sendBg sends exactly one runtime message', () => {
  const fn = panel.slice(panel.indexOf('function sendBg'), panel.indexOf('function updateGhStatus'));
  assert.equal((fn.match(/api\.runtime\.sendMessage/g) || []).length, 2, 'one per exclusive Firefox/Chromium branch');
  assert.match(fn, /if \(globalThis\.browser\)/);
});

test('background owns device polling, slow_down +5s, token stored there', () => {
  assert.match(bg, /ba-github-device/);
  assert.match(bg, /ghDevice\.intervalMs \+ 5000/);
  assert.match(bg, /local\.set\(\{ baGithubToken: parsed\.token \}\)/);
  assert.match(panel, /github-device-status/);
  assert.ok(!panel.includes('deviceCode: start.deviceCode'));
});

test('mock flow: pending -> slow_down -> authorized token saved', async () => {
  const session = {
    baGithubDevice: {
      status: 'pending', deviceCode: 'dev-code', userCode: 'ABCD-EFGH',
      verificationUri: 'https://github.com/login/device',
      expiresAt: Date.now() + 900000, intervalMs: 5000, nextPollAt: 0,
      networkFailures: 0, error: '', masked: ''
    }
  };
  const local = {};
  const store = (obj) => ({
    get: async (keys) => Object.fromEntries(keys.filter(k => k in obj).map(k => [k, obj[k]])),
    set: async (vals) => { Object.assign(obj, vals); }
  });
  let listener = null;
  const replies = [
    { error: 'authorization_pending' },
    { error: 'slow_down', interval: 10 },
    { access_token: 'gho_mocktoken123456', scope: 'public_repo' }
  ];
  const bodies = [];
  const sandbox = {
    console, setTimeout, clearTimeout, URL,
    fetch: async (url, opts) => {
      bodies.push(String(opts.body));
      return { status: 200, json: async () => replies.shift() };
    },
    chrome: {
      runtime: {
        id: 'ext-id',
        getURL: (p) => 'chrome-extension://ext-id/' + p,
        onMessage: { addListener: (fn) => { listener = fn; } }
      },
      storage: { session: store(session), local: store(local) },
      alarms: { create: async () => {}, clear: async () => {}, onAlarm: { addListener: () => {} } },
      action: { onClicked: { addListener: () => {} } },
      tabs: {
        onActivated: { addListener: () => {} },
        onRemoved: { addListener: () => {} },
        query: async () => [], create: async () => ({}), update: async () => ({})
      }
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(gh, sandbox);
  vm.runInContext(bg, sandbox);
  const sender = { id: 'ext-id', url: 'chrome-extension://ext-id/panel.html' };
  const ask = () => new Promise((resolve) => {
    listener({ type: 'github-device-status' }, sender, resolve);
  });
  for (let i = 0; i < 50 && !(bodies.length >= 1 && session.baGithubDevice.nextPollAt > Date.now()); i++) await new Promise(r => setTimeout(r, 80));
  let out = await ask();
  assert.equal(out.status, 'pending');
  for (let i = 0; i < 700 && bodies.length < 2; i++) await new Promise(r => setTimeout(r, 10));
  out = await ask();
  assert.equal(out.status, 'pending');
  assert.ok(session.baGithubDevice.intervalMs >= 10000, 'slow_down increased interval');
  for (let i = 0; i < 1200 && bodies.length < 3; i++) await new Promise(r => setTimeout(r, 10));
  out = await ask();
  assert.equal(out.status, 'ok');
  assert.equal(local.baGithubToken, 'gho_mocktoken123456');
  assert.ok(!('deviceCode' in out), 'device code never returned to panel');
  assert.match(bodies[0], /grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code/);
  assert.match(bodies[0], /client_id=Ov23lijyGxPIk4IApC26/);
});
