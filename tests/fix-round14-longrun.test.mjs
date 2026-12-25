import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { firefoxManifest } from '../build.mjs';
import { parseArgs } from '../scripts/long-run-worker.mjs';

const require = createRequire(import.meta.url);
const Logic = require('../src/logic.js');
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('long-run: task planner splits compound Bengali/English goals', () => {
  const plan = Logic.createTaskPlan('সাইটে যাও তারপর দাম দেখো তারপর রিপোর্ট দাও');
  assert.equal(plan.subtasks.length, 3);
  assert.equal(plan.subtasks[0].status, 'active');
  assert.equal(plan.subtasks[1].status, 'pending');
  const next = Logic.advanceTaskPlan(plan, { subtaskCompleted: true });
  assert.equal(next.subtasks[0].status, 'done');
  assert.equal(next.subtasks[1].status, 'active');
  assert.equal(next.currentIndex, 1);
  const done = Logic.advanceTaskPlan(next, { status: 'done' });
  assert.ok(done.subtasks.every(s => s.status === 'done'));
});

test('long-run: checkpoint serializes safely, strips secrets, expires after TTL', () => {
  const now = 1_700_000_000_000;
  const cp = Logic.serializeCheckpoint({
    goal: 'লগইন পেজে যাও 01712345678',
    url: 'https://example.com/checkout?token=secret123#frag',
    step: 5,
    maxSteps: 20,
    elapsedMs: 120000,
    history: [{ summary: 'ধাপ ১: ক্লিক 01712345678' }]
  }, now);
  assert.ok(cp);
  assert.equal(cp.url, 'https://example.com/checkout');
  assert.ok(!cp.goal.includes('01712345678'));
  assert.ok(!cp.history[0].summary.includes('01712345678'));
  assert.ok(Logic.sanitizeCheckpoint(cp, now + 1000));
  assert.equal(Logic.sanitizeCheckpoint(cp, now + Logic.CHECKPOINT_TTL_MS + 1000), null);
  assert.match(Logic.formatCheckpointSummaryBn(cp), /ধাপ 5\/20/);
});

test('long-run: adaptive budget extends only with genuine progress and obeys hard caps', () => {
  const now = 1_000_000;
  const ok = Logic.shouldOfferBudgetExtension({
    step: 20, maxSteps: 20, deadline: now + 60000,
    startedAt: now - 180000, now, hasProgress: true, stalled: false
  });
  assert.equal(ok.extend, true);
  assert.equal(ok.reason, 'steps');
  assert.equal(ok.nextMaxSteps, 40);

  const stalled = Logic.shouldOfferBudgetExtension({
    step: 20, maxSteps: 20, deadline: now + 60000,
    startedAt: now - 180000, now, hasProgress: true, stalled: true
  });
  assert.equal(stalled.extend, false);

  const capped = Logic.shouldOfferBudgetExtension({
    step: 200, maxSteps: 200, deadline: now + 60000,
    startedAt: now - 180000, now, hasProgress: true, stalled: false
  });
  assert.equal(capped.extend, false);
});

test('long-run: vision fallback never captures during safety pause', () => {
  assert.equal(Logic.shouldUseVisionFallback({
    visionEnabled: true, safetyPause: true, elementCount: 0
  }).use, false);
  assert.equal(Logic.shouldUseVisionFallback({
    visionEnabled: false, safetyPause: false, elementCount: 0
  }).use, false);
  assert.equal(Logic.shouldUseVisionFallback({
    visionEnabled: true, safetyPause: false, elementCount: 0
  }).use, true);
  assert.equal(Logic.sanitizeCaptureDataUrl('javascript:alert(1)'), '');
  assert.ok(Logic.sanitizeCaptureDataUrl('data:image/jpeg;base64,AAAA'));
});

test('long-run: action verification, stall oscillation detection, self-heal chain', () => {
  assert.equal(Logic.isActionVerified({
    action: { a: 'click' }, change: 'no_change',
    beforeUrl: 'https://a.test', afterUrl: 'https://a.test'
  }).verified, false);
  assert.equal(Logic.isActionVerified({
    action: { a: 'click' }, change: 'no_change',
    beforeUrl: 'https://a.test', afterUrl: 'https://b.test'
  }).verified, true);
  assert.equal(Logic.isProgressStalled([
    { url: 'https://a.test', sig: '1', change: 'dom_changed', verified: true },
    { url: 'https://b.test', sig: '2', change: 'dom_changed', verified: true },
    { url: 'https://a.test', sig: '1', change: 'dom_changed', verified: true },
    { url: 'https://b.test', sig: '2', change: 'dom_changed', verified: true }
  ], 4), true);
  assert.equal(Logic.nextSelfHealStrategy({ attempt: 0, reason: 'no_change' }), 'wait-settle');
  assert.equal(Logic.nextSelfHealStrategy({ attempt: 1, reason: 'no_change' }), 'scroll-into-view');
  assert.equal(Logic.nextSelfHealStrategy({ attempt: 0, reason: 'secret-field' }), 'abort-stuck');
});

test('long-run: panel/content/background/manifest/worker wiring', () => {
  const html = read('src/panel.html');
  const panel = read('src/panel.js');
  const content = read('src/content.js');
  const bg = read('src/background.js');
  assert.match(html, /id="plan-bar"/);
  assert.match(html, /id="checkpoint-card"/);
  assert.match(html, /id="longRunMode"/);
  assert.match(html, /id="visionFallback"/);
  assert.match(panel, /acquireWakeLock/);
  assert.match(panel, /ensureVoiceDataConsent/);
  assert.match(content, /msg\.type === 'wait-settle'/);
  assert.match(bg, /msg\.type === 'capture-visible-tab'/);

  const dcp = firefoxManifest('1.0.0').browser_specific_settings.gecko.data_collection_permissions;
  assert.deepEqual(dcp.optional, ['personalCommunications', 'personallyIdentifyingInfo']);

  assert.ok(existsSync(new URL('../scripts/long-run-worker.mjs', import.meta.url)));
  assert.ok(existsSync(new URL('../docs/long-run-worker.md', import.meta.url)));
  const parsed = parseArgs(['--url', 'https://example.com', '--goal', 'test', '--resume', '--max-steps', '80']);
  assert.equal(parsed.resume, true);
  assert.equal(parsed.maxSteps, 80);

  // Verify audit fixes: multimodal payload, active-tab guard, resume context, pre-step budget extension.
  const imgMsgs = Logic.buildMessages({
    goal: 'test',
    snapshotText: 'page',
    imageDataUrl: 'data:image/jpeg;base64,AAAA'
  });
  assert.ok(Array.isArray(imgMsgs[1].content));
  assert.equal(imgMsgs[1].content[1].type, 'image_url');
  const badImgMsgs = Logic.buildMessages({
    goal: 'test',
    snapshotText: 'page',
    imageDataUrl: 'javascript:alert(1)'
  });
  assert.equal(typeof badImgMsgs[1].content, 'string');
  assert.match(panel, /tab\.active !== true/);
  assert.match(panel, /resumeCheckpointContext/);
  assert.match(panel, /maybeExtendBudget\(step - 1\)/);
  assert.match(read('scripts/long-run-worker.mjs'), /executeWorkerAction/);
  assert.match(read('scripts/long-run-worker.mjs'), /clearCheckpointFile/);
  assert.match(read('scripts/long-run-worker.mjs'), /pathToFileURL/);
});
