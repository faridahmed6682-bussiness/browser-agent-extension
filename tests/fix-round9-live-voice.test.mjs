import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const Logic = require('../src/logic.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const panel = read('src/panel.js');
const panelHtml = read('src/panel.html');

/* Gemini Live voice lane: pure helpers + wiring, mocked — no real
 * socket, no real key, no network anywhere in this file. */

test('live presets: verified model ids in failover order', () => {
  assert.deepEqual(Logic.LIVE_MODEL_PRESETS.map(p => p.id), [
    'gemini-4-live',
    'gemini-3.8-live',
    'gemini-live-1',
    'gemini-live-2.5-flash-native-audio'
  ]);
  assert.equal(Logic.LIVE_WS_URL,
    'wss://generativelanguage.googleapis.com/ws/' +
    'google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent');
});

test('liveModelList: chosen/custom first, presets follow, deduped', () => {
  assert.deepEqual(Logic.liveModelList(), [
    'gemini-4-live', 'gemini-3.8-live', 'gemini-live-1',
    'gemini-live-2.5-flash-native-audio'
  ]);
  assert.deepEqual(Logic.liveModelList('gemini-live-1'), [
    'gemini-live-1', 'gemini-4-live', 'gemini-3.8-live',
    'gemini-live-2.5-flash-native-audio'
  ]);
  assert.deepEqual(Logic.liveModelList('custom', 'my-live-model'), [
    'my-live-model', 'gemini-4-live', 'gemini-3.8-live',
    'gemini-live-1', 'gemini-live-2.5-flash-native-audio'
  ]);
  /* Custom equal to a preset does not duplicate it. */
  assert.deepEqual(Logic.liveModelList('custom', 'gemini-3.8-live'), [
    'gemini-3.8-live', 'gemini-4-live', 'gemini-live-1',
    'gemini-live-2.5-flash-native-audio'
  ]);
  /* Unusable choice falls back to the preset order. */
  assert.equal(Logic.liveModelList('custom', 'https://evil.example/x')[0],
    'gemini-4-live');
  assert.equal(Logic.cleanLiveModelId('models/gemini-4-live'), 'gemini-4-live');
  assert.equal(Logic.cleanLiveModelId('  gemini-4-live '), 'gemini-4-live');
  assert.equal(Logic.cleanLiveModelId('a/b'), '');
  assert.equal(Logic.cleanLiveModelId(''), '');
  assert.equal(Logic.cleanLiveModelId(null), '');
});

test('geminiKeysFromLanes: bound Gemini bulk keys only, deduped', () => {
  const gemini = {
    id: 'gemini', enabled: true,
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyOrigin: 'https://generativelanguage.googleapis.com',
    keys: ['key-one', 'key-two', 'key-one']
  };
  const groq = {
    id: 'groq', enabled: true, baseUrl: 'https://api.groq.com/openai/v1',
    keyOrigin: 'https://api.groq.com', keys: ['groq-key']
  };
  const unbound = { ...gemini, id: 'g2', keyOrigin: '', keys: ['unbound-key'] };
  const disabled = { ...gemini, id: 'g3', enabled: false, keys: ['off-key'] };
  const legacy = { ...gemini, id: 'g4', keys: [], key: 'legacy-key' };
  assert.deepEqual(
    Logic.geminiKeysFromLanes([gemini, groq, unbound, disabled, legacy]),
    ['key-one', 'key-two', 'legacy-key']);
  assert.deepEqual(Logic.geminiKeysFromLanes([]), []);
  assert.deepEqual(Logic.geminiKeysFromLanes(null), []);
});

test('liveFailoverPlan: model-major attempts, indexes only, no key values', () => {
  const plan = Logic.liveFailoverPlan(['secret-a', 'secret-b'],
    ['m1', 'm2']);
  assert.deepEqual(plan.attempts, [
    { keyIndex: 0, modelIndex: 0, model: 'm1' },
    { keyIndex: 1, modelIndex: 0, model: 'm1' },
    { keyIndex: 0, modelIndex: 1, model: 'm2' },
    { keyIndex: 1, modelIndex: 1, model: 'm2' }
  ]);
  assert.ok(!JSON.stringify(plan).includes('secret-'),
    'plan must never carry key values');
  assert.equal(plan.state.keyIndex, 0);
  assert.equal(plan.state.model, undefined);
  assert.deepEqual(Logic.liveFailoverPlan([], ['m1']).attempts, []);
  assert.equal(Logic.liveFailoverPlan(3, []).models[0], 'gemini-4-live');
});

test('nextLiveAttempt: quota rotates keys, then models, then fallback', () => {
  const plan = Logic.liveFailoverPlan(['a', 'b'], ['m1', 'm2']);
  const seen = [[plan.state.keyIndex, plan.state.modelIndex]];
  let state = plan.state;
  for (let i = 0; i < 10; i++) {
    const next = Logic.nextLiveAttempt(state, 'quota');
    if (next.action !== 'retry') {
      assert.equal(next.action, 'fallback');
      break;
    }
    seen.push([next.keyIndex, next.modelIndex]);
    assert.equal(next.model, ['m1', 'm2'][next.modelIndex]);
    state = next;
  }
  assert.deepEqual(seen, [[0, 0], [1, 0], [0, 1], [1, 1]]);
});

test('nextLiveAttempt: auth kills the key for every model', () => {
  const plan = Logic.liveFailoverPlan(['a', 'b'], ['m1', 'm2']);
  let next = Logic.nextLiveAttempt(plan.state, 'auth');
  assert.equal(next.action, 'retry');
  assert.equal(next.keyIndex, 1);
  assert.deepEqual(next.deadKeys, [0]);
  /* Quota on the surviving key moves to m2 with key 1 only —
   * the dead key 0 is never offered again. */
  next = Logic.nextLiveAttempt(next, 'quota');
  assert.equal(next.action, 'retry');
  assert.equal(next.keyIndex, 1);
  assert.equal(next.model, 'm2');
  next = Logic.nextLiveAttempt(next, 'quota');
  assert.equal(next.action, 'fallback');
  /* All keys auth-dead: fallback even with models left. */
  const p2 = Logic.liveFailoverPlan(['a'], ['m1', 'm2']);
  assert.equal(Logic.nextLiveAttempt(p2.state, 'auth').action, 'fallback');
});

test('nextLiveAttempt: model error keeps the key, next model', () => {
  const plan = Logic.liveFailoverPlan(['a', 'b'], ['m1', 'm2']);
  const next = Logic.nextLiveAttempt(plan.state, 'model');
  assert.equal(next.action, 'retry');
  assert.equal(next.keyIndex, 0);
  assert.equal(next.model, 'm2');
  assert.equal(Logic.nextLiveAttempt(next, 'model').action, 'fallback');
  /* Session/other errors rotate like quota. */
  const other = Logic.nextLiveAttempt(plan.state, 'other');
  assert.equal(other.keyIndex, 1);
  assert.equal(other.model, 'm1');
  /* No keys / no models: immediate fallback, never a loop. */
  assert.equal(Logic.nextLiveAttempt(
    Logic.liveFailoverPlan([], ['m1']).state, 'quota').action, 'fallback');
});

test('classifyLiveError: quota / auth / model / other', () => {
  assert.equal(Logic.classifyLiveError('RESOURCE_EXHAUSTED'), 'quota');
  assert.equal(Logic.classifyLiveError('Quota exceeded for metric'), 'quota');
  assert.equal(Logic.classifyLiveError('', 429), 'quota');
  assert.equal(Logic.classifyLiveError('API key not valid. Please pass a valid API key.'), 'auth');
  assert.equal(Logic.classifyLiveError('PERMISSION_DENIED'), 'auth');
  assert.equal(Logic.classifyLiveError('', 401), 'auth');
  assert.equal(Logic.classifyLiveError('', 403), 'auth');
  assert.equal(Logic.classifyLiveError(
    'models/x is not found for API version v1beta'), 'model');
  assert.equal(Logic.classifyLiveError(
    'model gemini-x is not supported for bidiGenerateContent'), 'model');
  assert.equal(Logic.classifyLiveError('', 404), 'model');
  assert.equal(Logic.classifyLiveError('session closed', 1006), 'other');
  assert.equal(Logic.classifyLiveError('internal error', 1011), 'other');
  assert.equal(Logic.classifyLiveError(null), 'other');
  assert.equal(Logic.classifyLiveError({ message: 'quota', code: 400 }), 'quota');
});

test('live setup/audio messages: AUDIO, transcription, Bengali instruction', () => {
  const setup = Logic.liveSetupMessage('gemini-4-live').setup;
  assert.equal(setup.model, 'models/gemini-4-live');
  assert.deepEqual(setup.generationConfig.responseModalities, ['AUDIO']);
  assert.deepEqual(setup.inputAudioTranscription, {});
  assert.deepEqual(setup.outputAudioTranscription, {});
  assert.match(setup.systemInstruction.parts[0].text, /বাংলা/);
  const bare = Logic.liveSetupMessage('models/custom-x',
    { transcription: false }).setup;
  assert.equal(bare.model, 'models/custom-x');
  assert.equal(bare.inputAudioTranscription, undefined);
  assert.deepEqual(Logic.liveAudioMessage('AAAA'), {
    realtimeInput: { audio: { data: 'AAAA', mimeType: 'audio/pcm;rate=16000' } }
  });
});

test('parseLiveServerMessage + mergeTranscript', () => {
  assert.equal(Logic.parseLiveServerMessage({ setupComplete: {} }).type,
    'setupComplete');
  assert.equal(Logic.parseLiveServerMessage({ goAway: { timeLeft: '5s' } }).type,
    'goAway');
  const err = Logic.parseLiveServerMessage(
    { error: { code: 429, message: 'RESOURCE_EXHAUSTED' } });
  assert.equal(err.type, 'error');
  assert.equal(err.errorKind, 'quota');
  const sc = Logic.parseLiveServerMessage({ serverContent: {
    inputTranscription: { text: 'ফেসবুক চালাও', finished: true },
    outputTranscription: { text: 'ঠিক আছে', finished: false },
    modelTurn: { parts: [
      { inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AAAA' } },
      { inlineData: { mimeType: 'image/png', data: 'BBBB' } }
    ] },
    turnComplete: true, interrupted: false
  } });
  assert.equal(sc.inputText, 'ফেসবুক চালাও');
  assert.equal(sc.inputFinished, true);
  assert.equal(sc.outputText, 'ঠিক আছে');
  assert.deepEqual(sc.audio, ['AAAA']);
  assert.equal(sc.turnComplete, true);
  assert.equal(Logic.parseLiveServerMessage(null).type, 'other');
  assert.equal(Logic.parseLiveServerMessage({}).type, 'other');
  /* Delta chunks append; cumulative chunks replace. */
  assert.equal(Logic.mergeTranscript('ফেস', 'বুক'), 'ফেসবুক');
  assert.equal(Logic.mergeTranscript('ফেস', 'ফেসবুক'), 'ফেসবুক');
  assert.equal(Logic.mergeTranscript('', 'x'), 'x');
  assert.equal(Logic.mergeTranscript('x', ''), 'x');
});

test('PCM16: roundtrip, 48k→16k resample, clipping', () => {
  const b64 = Logic.floatToPcm16Base64(
    new Float32Array([0, 0.5, -0.5, 1, -1]), 16000, 16000);
  const back = Logic.pcm16Base64ToFloat(b64);
  assert.equal(back.length, 5);
  assert.ok(Math.abs(back[1] - 0.5) < 0.001);
  assert.ok(Math.abs(back[2] + 0.5) < 0.001);
  assert.equal(back[3], 1);
  assert.equal(back[4], -1);
  const down = Logic.pcm16Base64ToFloat(Logic.floatToPcm16Base64(
    new Float32Array(4800).fill(0.25), 48000, 16000));
  assert.equal(down.length, 1600);
  assert.ok(Math.abs(down[100] - 0.25) < 0.001);
  const clipped = Logic.pcm16Base64ToFloat(Logic.floatToPcm16Base64(
    new Float32Array([2, -2]), 16000, 16000));
  assert.deepEqual([...clipped], [1, -1]);
  assert.equal(Logic.floatToPcm16Base64(new Float32Array(0), 16000), '');
  assert.equal(Logic.pcm16Base64ToFloat('').length, 0);
});

test('panel.html: Live button, model select in preset order, custom input', () => {
  assert.match(panelHtml,
    /<button id="liveBtn" type="button"[^>]*aria-pressed="false">🔴 Live বলুন<\/button>/);
  assert.match(panelHtml, /<select id="liveModel" aria-label="Gemini Live মডেল">/);
  const liveSelectMatch = /<select id="liveModel"[^>]*>([\s\S]*?)<\/select>/.exec(panelHtml);
  const options = [...(liveSelectMatch ? liveSelectMatch[1] : '').matchAll(/<option value="([^"]+)">/g)]
    .map(m => m[1]);
  assert.deepEqual(options,
    [...Logic.LIVE_MODEL_PRESETS.map(p => p.id), 'custom']);
  assert.match(panelHtml,
    /<input id="liveModelCustom" type="text"[^>]*aria-label="নিজের Gemini Live মডেলের নাম">/);
  assert.match(panelHtml, /Gemini Live ভয়েস/);
});

test('panel.js: Live wiring — storage keys, socket, mic, playback, fallback', () => {
  /* Model choice persisted in storage.local (load + save + change). */
  assert.match(panel, /'liveModel', 'liveModelCustom'/);
  assert.match(panel, /storageSet\(\{ liveModel: s\.selected, liveModelCustom: s\.custom \}\)/);
  /* Keys re-read from storage.local, Gemini bulk lane keys only. */
  assert.match(panel, /data = await storageGet\(\['lanes'\]\);/);
  assert.match(panel, /Logic\.geminiKeysFromLanes\(savedLanes\)/);
  /* Socket: key only in the wss query, setup on open. */
  assert.match(panel, /new WebSocket\(Logic\.LIVE_WS_URL \+\s*'\?key=' \+ encodeURIComponent\(key\)\)/);
  assert.match(panel, /Logic\.liveSetupMessage\(model,/);
  /* Mic 16 kHz PCM16 out, 24 kHz PCM playback in. */
  assert.match(panel, /navigator\.mediaDevices\.getUserMedia/);
  assert.match(panel, /Logic\.floatToPcm16Base64\(samples, s\.ctx\.sampleRate, 16000\)/);
  assert.match(panel, /s\.ctx\.createBuffer\(1, samples\.length, 24000\)/);
  assert.match(panel, /Logic\.liveAudioMessage\(b64\)/);
  /* Final input transcription reuses the voice-command path. */
  assert.match(panel, /function finishLiveTranscript\(text\)/);
  assert.match(panel, /handleVoiceText\(clean\); \/\* Same path|handleVoiceText\(clean\);/);
  /* Rotation messages + Web Speech bn-BD fallback. */
  assert.match(panel, /quota শেষ, পরের key ধরছি/);
  assert.match(panel, /Logic\.nextLiveAttempt\(s\.attempt, kind\)/);
  assert.match(panel, /stopLiveVoice\('Live চলল না — সাধারণ ভয়েস'\);\s*startVoiceRecognition\(\);/);
  assert.match(panel, /rec\.lang = 'bn-BD';/);
  /* Unsupported mic/AudioContext is guarded in Bengali. */
  assert.match(panel, /Live ভয়েসের সুবিধা \(মাইক\/AudioContext\//);
  /* Keys/URLs are never console-logged anywhere in the panel. */
  assert.doesNotMatch(panel, /console\.(log|error|warn|info)/);
});
