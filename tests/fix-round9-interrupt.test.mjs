import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Logic = require('../src/logic.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const panel = read('src/panel.js');
const content = read('src/content.js');

const running = { status: 'running', phase: 'between-steps', goal: 'দাম দেখো', history: [{ summary: 'ধাপ ১' }], step: 2, maxSteps: 20, lastStepText: 'ক্লিক: "দাম"' };
const intent = (t, s) => Logic.classifyInterrupt(t, s || running).intent;

/* ---------- classifyInterrupt: Bengali intents ---------- */

test('classify: stop থামো/বন্ধ, pause থামুন/অপেক্ষা/pause', () => {
  for (const t of ['থামো', 'থামো।', 'বন্ধ করো', 'বন্ধ করুন', 'stop']) {
    assert.equal(intent(t), 'stop', t);
  }
  for (const t of ['থামুন', 'অপেক্ষা করো', 'একটু অপেক্ষা', 'একটু দাঁড়াও', 'pause', 'wait']) {
    assert.equal(intent(t), 'pause', t);
  }
  /* A task that merely contains বাতিল is a task, not a stop. */
  assert.equal(intent('অর্ডার বাতিল করো'), 'new-task');
});

test('classify: resume আবার শুরু/চালাও, incl. থামো না চালাও', () => {
  for (const t of ['আবার শুরু', 'আবার শুরু করো', 'চালাও', 'চালিয়ে যাও', 'resume', 'থামো না, চালাও']) {
    assert.equal(intent(t, { status: 'paused' }), 'resume', t);
  }
  assert.equal(intent('হ্যাঁ', { status: 'paused' }), 'resume');
  /* গান চালাও is a new task, not a resume. */
  assert.equal(intent('গান চালাও'), 'new-task');
});

test('classify: correction markers and explicit prefix', () => {
  for (const t of [
    'না, লালটা না নীলটা', 'ভুল হচ্ছে, বরং দামটা দেখো', 'এটা না, ওটা',
    'ঢাকারটা পরিবর্তে চট্টগ্রামেরটা', 'দামটা দেখো, কিনো না',
    'আরে না, ওই পেজটা না'
  ]) assert.equal(intent(t), 'correction', t);
  const prefixed = Logic.classifyInterrupt('সংশোধন: ঢাকারটা দেখো', running);
  assert.equal(prefixed.intent, 'correction');
  assert.equal(prefixed.correction, 'ঢাকারটা দেখো');
});

test('classify: progress question and plain new task', () => {
  for (const t of ['কতদূর', 'কী করছ', 'কি হচ্ছে', 'হয়েছে কি', 'শেষ হয়েছে কি']) {
    assert.equal(intent(t), 'progress', t);
  }
  assert.equal(intent('ফেসবুক খুলো'), 'new-task');
  assert.equal(intent('ইউটিউবে গান খুঁজো'), 'new-task');
  assert.equal(intent(''), 'none');
});

/* ---------- interruptTransition: safe stop / pause ---------- */

test('transition: stop between steps is immediate, mid-gate/execute queues', () => {
  const now = Logic.interruptTransition(running, { intent: 'stop' });
  assert.equal(now.action, 'stop');
  assert.deepEqual(now.effects, ['stop-now']);
  assert.equal(now.state.status, 'stopping');

  for (const phase of ['executing', 'click', 'type', 'gate', 'confirmation', 'payment']) {
    const queued = Logic.interruptTransition(
      { ...running, phase }, { intent: 'stop' });
    assert.equal(queued.action, 'queued', phase);
    assert.equal(queued.state.status, 'running', phase);
    assert.equal(queued.state.pendingIntent.intent, 'stop', phase);
    /* Applied only at the step boundary / gate resolution. */
    const applied = Logic.interruptTransition(queued.state,
      { intent: 'step-boundary' });
    assert.equal(applied.action, 'stop', phase);
    assert.equal(applied.state.pendingIntent, null, phase);
  }
  /* Model call is safe to stop at once (no page action in flight). */
  assert.equal(Logic.interruptTransition(
    { ...running, phase: 'model' }, { intent: 'stop' }).action, 'stop');
  /* Idle stop is a no-op. */
  assert.equal(Logic.interruptTransition(
    { status: 'idle' }, { intent: 'stop' }).action, 'none');
});

test('transition: pause/resume between steps, queued pause, cancel pending', () => {
  const paused = Logic.interruptTransition(running, { intent: 'pause' });
  assert.equal(paused.state.status, 'paused');
  assert.deepEqual(paused.effects, ['pause-now']);
  const resumed = Logic.interruptTransition(paused.state, { intent: 'resume' });
  assert.equal(resumed.state.status, 'running');
  assert.deepEqual(resumed.effects, ['resume']);

  const queued = Logic.interruptTransition(
    { ...running, phase: 'gate' }, { intent: 'pause' });
  assert.equal(queued.action, 'queued');
  const applied = Logic.interruptTransition(queued.state,
    { intent: 'gate-resolved' });
  assert.equal(applied.state.status, 'paused');

  /* Resume before the boundary cancels a queued pause/stop. */
  const cancelled = Logic.interruptTransition(queued.state,
    { intent: 'resume' });
  assert.equal(cancelled.action, 'resume');
  assert.equal(cancelled.state.pendingIntent, null);
  assert.equal(cancelled.state.status, 'running');
});

/* ---------- correction: next-step replan ---------- */

test('transition: correction appends goal+history, clears route cache', () => {
  const res = Logic.interruptTransition(running,
    Logic.classifyInterrupt('না, বরং নীলটা দেখো', running));
  assert.equal(res.action, 'correction');
  assert.ok(res.effects.includes('apply-correction-next-step'));
  assert.ok(res.effects.includes('clear-route-cache'));
  assert.ok(res.effects.includes('replan-next-step'));
  assert.match(res.state.goal, /দাম দেখো\nসংশোধন: না, বরং নীলটা দেখো/);
  assert.equal(res.state.history.length, 2);
  assert.match(res.state.history[1].summary, /সংশোধন/);
  assert.equal(res.state.corrections.length, 1);
  /* Input state is never mutated. */
  assert.equal(running.history.length, 1);
  assert.equal(running.goal, 'দাম দেখো');
});

test('transition: correction mid-execute/model queues to boundary', () => {
  for (const phase of ['executing', 'gate', 'model']) {
    const queued = Logic.interruptTransition({ ...running, phase },
      { intent: 'correction', text: 'বরং ওটা' });
    assert.equal(queued.action, 'queued', phase);
    assert.equal(queued.state.goal, 'দাম দেখো', phase);
    const applied = Logic.interruptTransition(queued.state,
      { intent: 'step-boundary' });
    assert.equal(applied.action, 'correction', phase);
    assert.match(applied.state.goal, /সংশোধন: বরং ওটা/);
  }
  /* Correction while paused applies and stays paused. */
  const paused = Logic.interruptTransition(
    { ...running, status: 'paused' },
    { intent: 'correction', text: 'বরং ওটা' });
  assert.equal(paused.state.status, 'paused');
  assert.equal(paused.state.corrections.length, 1);
});

/* ---------- new task: replace / queue / cancel ---------- */

test('transition: new task asks one Bengali card with three choices', () => {
  const res = Logic.interruptTransition(running,
    { intent: 'new-task', text: 'ফেসবুক খুলো' });
  assert.equal(res.action, 'ask-choice');
  assert.deepEqual(res.effects, ['show-new-task-card']);
  assert.equal(res.state.awaitingNewTask, 'ফেসবুক খুলো');
  assert.deepEqual(res.choices.map(c => c.label), [
    'আগেরটা থামিয়ে নতুনটা', 'আগেরটা শেষ করে নতুনটা', 'বাতিল'
  ]);
  /* Current task state/history untouched while deciding. */
  assert.equal(res.state.goal, 'দাম দেখো');
  assert.equal(res.state.history.length, 1);
});

test('transition: queue keeps current running, auto-starts after done', () => {
  const queued = Logic.interruptTransition(running,
    { intent: 'new-task', text: 'ফেসবুক খুলো', choice: 'queue' });
  assert.equal(queued.action, 'queue');
  assert.equal(queued.state.status, 'running');
  assert.equal(queued.state.queuedTask, 'ফেসবুক খুলো');
  const finished = Logic.interruptTransition(queued.state,
    { intent: 'run-finished' });
  assert.equal(finished.action, 'start-queued');
  assert.deepEqual(finished.effects, ['start-queued-task']);
  assert.equal(finished.task, 'ফেসবুক খুলো');
  assert.equal(finished.state.queuedTask, null);
  /* Per-task history preserved across the handover. */
  assert.equal(finished.state.previousHistory.length, 1);
  assert.equal(finished.state.history.length, 0);
});

test('transition: replace stops safely, cancel keeps current', () => {
  const replaced = Logic.interruptTransition(running,
    { intent: 'new-task', text: 'ফেসবুক খুলো', choice: 'replace' });
  assert.equal(replaced.action, 'stop');
  assert.equal(replaced.state.queuedTask, 'ফেসবুক খুলো');
  assert.ok(replaced.effects.includes('start-queued-after-stop'));
  /* Replace during a gate queues the stop, never mid-gate. */
  const gated = Logic.interruptTransition({ ...running, phase: 'payment' },
    { intent: 'new-task', text: 'ফেসবুক খুলো', choice: 'replace' });
  assert.equal(gated.action, 'queued');
  assert.equal(gated.state.pendingIntent.intent, 'stop');
  assert.equal(gated.state.queuedTask, 'ফেসবুক খুলো');

  const cancelled = Logic.interruptTransition(
    { ...running, awaitingNewTask: 'ফেসবুক খুলো' },
    { intent: 'new-task', text: 'ফেসবুক খুলো', choice: 'cancel' });
  assert.equal(cancelled.action, 'cancel');
  assert.equal(cancelled.state.awaitingNewTask, null);
  assert.equal(cancelled.state.queuedTask, null);
  assert.equal(cancelled.state.status, 'running');
});

test('transition: progress answers status and continues; idle new task starts', () => {
  const res = Logic.interruptTransition(running, { intent: 'progress' });
  assert.equal(res.action, 'progress');
  assert.deepEqual(res.effects, ['answer-progress']);
  assert.match(res.progressText, /ধাপ 2\/20/);
  assert.match(res.progressText, /ক্লিক/);
  assert.equal(res.state.status, 'running');

  const idle = Logic.interruptTransition({ status: 'idle' },
    { intent: 'new-task', text: 'ফেসবুক খুলো' });
  assert.equal(idle.action, 'start');
  assert.deepEqual(idle.effects, ['start-task']);
});

/* ---------- panel wiring ---------- */

test('panel: task input during run routes to interrupt, not duplicate run', () => {
  assert.match(panel, /if \(state\.running\) \{\s*\n\s*var interruptText = \$\('goal'\)\.value\.trim\(\);/);
  assert.match(panel, /handleInterrupt\(interruptText, 'panel'\)/);
  /* Start stays enabled during the run, relabelled পাঠান. */
  assert.match(panel, /\$\('start'\)\.textContent = 'পাঠান';/);
  assert.match(panel, /\$\('start'\)\.textContent = 'শুরু করুন';/);
  /* Enter sends the interrupt during a run. */
  assert.match(panel, /\$\('goal'\)\.addEventListener\('keydown'/);
  assert.match(panel, /ev\.key === 'Enter' && !ev\.shiftKey/);
});

test('panel: voice during run is an interrupt from every source', () => {
  assert.match(panel, /if \(state\.running\) \{\s*\n\s*setVoiceStatus\('শুনলাম: ' \+ text\);\s*\n\s*handleInterrupt\(text, 'voice'\);/);
  /* Live transcript during run: interrupt, Live stays for resume. */
  assert.match(panel, /if \(state\.running\) \{ handleVoiceText\(clean\); return; \}/);
  /* Mini stop is the safe boundary stop. */
  assert.match(panel, /msg\.type === 'mini-stop'[\s\S]{0,200}handleInterrupt\('থামো', 'mini'\)/);
  assert.match(panel, /msg\.type === 'mini-mic'/);
  assert.match(panel, /msg\.type === 'mini-expand'/);
});

test('panel: boundary applies queued intents, gate/executing phases tracked', () => {
  assert.match(panel, /var interruptBoundary = async function/);
  assert.match(panel, /\{ intent: 'step-boundary' \}/);
  /* Open card = gate; executing around click/type/navigate. */
  assert.match(panel, /state\.interrupt\.phase = 'gate';/);
  assert.match(panel, /state\.interrupt\.phase = 'executing';/);
  assert.match(panel, /state\.interrupt\.phase = 'model';/);
  /* Boundary checked at loop top, pre-plan, pre-action, post-gate. */
  assert.ok((panel.match(/await interruptBoundary\(\)/g) || []).length >= 5);
  /* Correction sync: goal/history, replay+local cancelled, cache cleared. */
  assert.match(panel, /var syncCorrections = function/);
  assert.match(panel, /delete state\.routeCache\[cacheKey\]/);
  assert.match(panel, /replay = null;\s*\n\s*localAction = null;/);
});

test('panel: new-task card reuses card UI, queued auto-starts after lease', () => {
  assert.match(panel, /function newTaskChoiceCard\(taskText\)/);
  assert.match(panel, /Logic\.INTERRUPT_CHOICES\.forEach/);
  assert.match(panel, /async function drainQueuedTask\(\)/);
  assert.match(panel, /drainQueuedTask\(\)\.catch/);
  /* Choice card never over a gate: shown from boundary/drain only. */
  assert.match(panel, /var choice = await newTaskChoiceCard\(task\);/);
  /* Emergency panel Stop also cancels the queue. */
  assert.match(panel, /সারিতে থাকা কাজটাও বাতিল করা হয়েছে/);
});

test('panel: mini-show during run with step updates, bubble after', () => {
  assert.match(panel, /miniSend\('mini-show',/);
  assert.match(panel, /miniStep\('ধাপ ' \+ step \+ '\/' \+ runSettings\.maxSteps/);
  assert.match(panel, /state\.interrupt\.lastStepText = summary;/);
  /* End of run: collapsed bubble, mic still available. */
  assert.match(panel, /নতুন কাজ বলতে মাইক চাপুন', true\)/);
});

/* ---------- content: mini mic availability ---------- */

test('content: mini voice classifies, থামুন is pause not stop', () => {
  assert.match(content, /Logic\.classifyInterrupt\(text, \{ status: 'running' \}\)\.intent === 'stop'/);
  assert.match(content, /sendMini\('voice-command', text\)/);
  /* Mic never sticks listening after an error. */
  assert.match(content, /ভয়েস শোনা যায়নি, আবার চেষ্টা করুন'\);\s*\n\s*\/\* Mic must never stick[\s\S]{0,120}resetMiniMic\(\);/);
  /* mini-step collapse keeps the bubble (mic one tap away). */
  assert.match(content, /if \(msg\.collapse && mini\.visible\) setMiniCollapsed\(true\);/);
});
