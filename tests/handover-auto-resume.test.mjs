import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Logic from '../src/logic.js';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const panel = read('src/panel.js');
const content = read('src/content.js');

let fpSeq = 0;
const el = (o) => Object.assign(
  { tag: 'input', type: 'text', label: '', fingerprint: 'fp' + (++fpSeq) }, o);
const snap = (o) => Object.assign({
  url: 'https://x.example/login', title: 'Page', elements: [],
  safetyElements: [], captchaElements: [], iframes: [], handover: {}
}, o);

test('handover thresholds and timing bands match the spec', () => {
  assert.equal(Logic.HANDOVER_AUTO_CONFIDENCE, 0.85);
  assert.equal(Logic.HANDOVER_PAYMENT_CONFIDENCE, 0.95);
  assert.ok(Logic.HANDOVER_POLL_MS >= 500 && Logic.HANDOVER_POLL_MS <= 1500);
  assert.ok(Logic.HANDOVER_STABILITY_MS >= 600 &&
    Logic.HANDOVER_STABILITY_MS <= 1200);
});

test('baseline carries counts/booleans only — never a secret value', () => {
  const baseline = Logic.handoverBaseline(snap({
    elements: [el({ type: 'password', label: 'Password', value: 'hunter2secret' })],
    handover: { captchaTokenFilled: false, evil: 'hunter2secret', token: 'abc' }
  }));
  assert.ok(!JSON.stringify(baseline).includes('hunter2secret'));
  assert.equal(baseline.kind, 'login');
  assert.equal(baseline.signals.evil, undefined);
});

test('CAPTCHA: token filled (boolean only) + submit enabled auto-resumes', () => {
  const widget = [{ className: 'g-recaptcha', visible: true, dataSitekey: true }];
  const baseline = Logic.handoverBaseline(snap({
    url: 'https://x.example/form', captchaElements: widget,
    handover: { captchaChallengeVisible: true, submitEnabled: true }
  }));
  assert.equal(baseline.kind, 'captcha');
  const idle = Logic.evaluateHandover(baseline, snap({
    url: 'https://x.example/form', captchaElements: widget,
    handover: { captchaChallengeVisible: true, submitEnabled: true }
  }));
  assert.equal(idle.decision, 'stay');
  assert.match(idle.reasonBn, /আমি শেষ করেছি/);
  const solved = Logic.evaluateHandover(baseline, snap({
    url: 'https://x.example/form', captchaElements: widget,
    handover: { captchaChallengeVisible: true, submitEnabled: true,
      captchaTokenFilled: true }
  }));
  assert.equal(solved.decision, 'auto');
  assert.ok(solved.confidence >= 0.85);
  assert.ok(solved.signals.includes('captcha-token-filled'));
  const gone = Logic.evaluateHandover(baseline, snap({
    url: 'https://x.example/next', captchaElements: [],
    handover: { submitEnabled: true }
  }));
  assert.equal(gone.decision, 'auto');
});

test('CAPTCHA already solved at baseline (invisible) auto-resumes', () => {
  const widget = [{ className: 'cf-turnstile', visible: true, dataSitekey: true }];
  const solvedSnap = () => snap({
    url: 'https://x.example/form', captchaElements: widget,
    handover: { captchaChallengeVisible: true, submitEnabled: true,
      captchaTokenFilled: true }
  });
  const baseline = Logic.handoverBaseline(solvedSnap());
  assert.equal(Logic.evaluateHandover(baseline, solvedSnap()).decision, 'auto');
});

test('login: password gone + left auth page + account marker auto-resumes', () => {
  const baseline = Logic.handoverBaseline(snap({
    elements: [el({ type: 'email', label: 'Email' }),
      el({ type: 'password', label: 'Password' })]
  }));
  assert.equal(baseline.kind, 'login');
  const done = Logic.evaluateHandover(baseline, snap({
    url: 'https://x.example/dashboard', handover: { logoutPresent: true }
  }));
  assert.equal(done.decision, 'auto');
  const stillThere = Logic.evaluateHandover(baseline, snap({
    elements: [el({ type: 'password', label: 'Password' })]
  }));
  assert.equal(stillThere.decision, 'stay');
  const wrong = Logic.evaluateHandover(baseline, snap({
    elements: [el({ type: 'password', label: 'Password' })],
    handover: { errorText: true }
  }));
  assert.equal(wrong.decision, 'stay');
  assert.match(wrong.reasonBn, /ভুল\/ব্যর্থ/);
});

test('login -> OTP chain is a new step, not a finish (re-baseline)', () => {
  const baseline = Logic.handoverBaseline(snap({
    elements: [el({ type: 'password', label: 'Password' })]
  }));
  const chained = Logic.evaluateHandover(baseline, snap({
    url: 'https://x.example/otp',
    elements: [el({ label: 'OTP code', autocomplete: 'one-time-code' })]
  }));
  assert.equal(chained.newStep, true);
  assert.equal(chained.newKind, 'otp');
  assert.equal(chained.decision, 'stay');
});

test('OTP: code never read — gone + navigated/confirmed auto-resumes', () => {
  const baseline = Logic.handoverBaseline(snap({
    url: 'https://x.example/otp',
    elements: [el({ label: 'OTP code', autocomplete: 'one-time-code' })]
  }));
  assert.equal(baseline.kind, 'otp');
  const done = Logic.evaluateHandover(baseline, snap({
    url: 'https://x.example/home', handover: { verifiedText: true }
  }));
  assert.equal(done.decision, 'auto');
  const waiting = Logic.evaluateHandover(baseline, snap({
    url: 'https://x.example/otp',
    elements: [el({ label: 'OTP code', autocomplete: 'one-time-code' })]
  }));
  assert.equal(waiting.decision, 'stay');
});

test('payment: auto only with fresh success AND txn at >=0.95', () => {
  const baseline = Logic.handoverBaseline(snap({
    url: 'https://x.example/checkout',
    elements: [el({ label: 'Card number', autocomplete: 'cc-number' })]
  }));
  assert.equal(baseline.kind, 'payment');
  const successOnly = Logic.evaluateHandover(baseline, snap({
    url: 'https://x.example/done', handover: { successText: true }
  }));
  assert.equal(successOnly.decision, 'ask-done');
  assert.ok(successOnly.confidence < 0.95);
  assert.match(successOnly.warnBn, /আবার পেমেন্ট করবেন না/);
  const txnOnly = Logic.evaluateHandover(baseline, snap({
    url: 'https://x.example/done', handover: { txnPresent: true }
  }));
  assert.equal(txnOnly.decision, 'ask-done');
  const both = Logic.evaluateHandover(baseline, snap({
    url: 'https://x.example/done',
    handover: { successText: true, txnPresent: true }
  }));
  assert.equal(both.decision, 'auto');
  assert.ok(both.confidence >= 0.95);
  /* Stale banner already on the baseline page proves nothing. */
  const staleBase = Logic.handoverBaseline(snap({
    url: 'https://x.example/checkout',
    elements: [el({ label: 'Card number', autocomplete: 'cc-number' })],
    handover: { successText: true, txnPresent: true }
  }));
  const stale = Logic.evaluateHandover(staleBase, snap({
    url: 'https://x.example/checkout',
    elements: [el({ label: 'Card number', autocomplete: 'cc-number' })],
    handover: { successText: true, txnPresent: true }
  }));
  assert.notEqual(stale.decision, 'auto');
});

test('Done fallback verifies: uncertain payment warns, clear finish passes', () => {
  const baseline = Logic.handoverBaseline(snap({
    url: 'https://x.example/checkout',
    elements: [el({ label: 'Card number', autocomplete: 'cc-number' })]
  }));
  const uncertain = Logic.handoverDoneVerify(baseline, snap({
    url: 'https://x.example/done', handover: { successText: true }
  }));
  assert.equal(uncertain.ok, false);
  assert.equal(uncertain.needsConfirm, true);
  assert.match(uncertain.warnBn, /তবুও চালিয়ে যান/);
  const certain = Logic.handoverDoneVerify(baseline, snap({
    url: 'https://x.example/done',
    handover: { successText: true, txnPresent: true }
  }));
  assert.equal(certain.ok, true);
});

test('upload: selected is mid, selected + complete auto-resumes', () => {
  const fileEl = () => el({ type: 'file', label: 'Upload' });
  const baseline = Logic.handoverBaseline(snap({
    url: 'https://x.example/up', elements: [fileEl()],
    handover: { fileInputCount: 1, submitEnabled: true }
  }), { forcedKind: 'upload' });
  assert.equal(baseline.kind, 'upload');
  const selected = Logic.evaluateHandover(baseline, snap({
    url: 'https://x.example/up', elements: [fileEl()],
    handover: { fileInputCount: 1, fileSelectedCount: 1, submitEnabled: true }
  }));
  assert.equal(selected.decision, 'ask-done');
  const complete = Logic.evaluateHandover(baseline, snap({
    url: 'https://x.example/up', elements: [fileEl()],
    handover: { fileInputCount: 1, fileSelectedCount: 1,
      uploadComplete: true, submitEnabled: true }
  }));
  assert.equal(complete.decision, 'auto');
});

test('manual form: required filled + valid + submit auto; focused stays mid', () => {
  const baseline = Logic.handoverBaseline(snap({
    url: 'https://x.example/apply',
    handover: { formPresent: true, requiredTotal: 3, requiredFilled: 0,
      submitDisabled: true }
  }), { forcedKind: 'manual-form' });
  const filled = { formPresent: true, requiredTotal: 3, requiredFilled: 3,
    formValid: true, submitEnabled: true };
  assert.equal(Logic.evaluateHandover(baseline, snap({
    url: 'https://x.example/apply', handover: filled
  })).decision, 'auto');
  assert.equal(Logic.evaluateHandover(baseline, snap({
    url: 'https://x.example/apply',
    handover: Object.assign({}, filled, { focusedField: true })
  })).decision, 'ask-done');
  assert.equal(Logic.evaluateHandover(baseline, snap({
    url: 'https://x.example/apply',
    handover: { formPresent: true, requiredTotal: 3, requiredFilled: 1 }
  })).decision, 'stay');
});

test('combined CAPTCHA + login: captcha solved alone is not auto', () => {
  const baseline = Logic.handoverBaseline(snap({
    url: 'https://x.example/login',
    elements: [el({ type: 'password', label: 'Password' })],
    captchaElements: [{ className: 'g-recaptcha', visible: true, dataSitekey: true }],
    handover: { captchaChallengeVisible: true, submitEnabled: true }
  }));
  assert.ok(baseline.kinds.includes('login'));
  assert.ok(baseline.kinds.includes('captcha'));
  const ev = Logic.evaluateHandover(baseline, snap({
    url: 'https://x.example/login',
    elements: [el({ type: 'password', label: 'Password' })],
    captchaElements: [{ className: 'g-recaptcha', visible: true, dataSitekey: true }],
    handover: { captchaChallengeVisible: true, submitEnabled: true,
      captchaTokenFilled: true }
  }));
  assert.notEqual(ev.decision, 'auto');
});

test('loop break: past the auto cap, Done button only', () => {
  const baseline = Logic.handoverBaseline(snap({
    elements: [el({ type: 'password', label: 'Password' })]
  }), { autoAttempts: Logic.HANDOVER_MAX_AUTO_PER_KIND });
  const ev = Logic.evaluateHandover(baseline, snap({
    url: 'https://x.example/dashboard', handover: { logoutPresent: true }
  }));
  assert.equal(ev.loopBreak, true);
  assert.equal(ev.decision, 'ask-done');
  assert.match(ev.reasonBn, /আমি শেষ করেছি/);
});

test('resume guard blocks restricted/block pages and non-auto states', () => {
  const baseline = Logic.handoverBaseline(snap({
    elements: [el({ type: 'password', label: 'Password' })]
  }));
  const doneSnap = snap({ url: 'https://x.example/dashboard',
    handover: { logoutPresent: true } });
  assert.equal(Logic.handoverResumeGuard(baseline, doneSnap, {}).ok, true);
  assert.equal(Logic.handoverResumeGuard(baseline, doneSnap,
    { restricted: true }).ok, false);
  assert.equal(Logic.handoverResumeGuard(baseline, doneSnap,
    { siteMode: 'block' }).ok, false);
});

test('model ask that is a manual step becomes a handover kind', () => {
  assert.equal(Logic.handoverAskKind('ফাইল আপলোড করুন'), 'upload');
  assert.equal(Logic.handoverAskKind('OTP কোডটি দিন'), 'otp');
  assert.equal(Logic.handoverAskKind('CAPTCHA সমাধান করুন'), 'captcha');
  assert.equal(Logic.handoverAskKind('লগইন করুন'), 'login');
  assert.equal(Logic.handoverAskKind('পেমেন্ট করুন'), 'payment');
  assert.equal(Logic.handoverAskKind('ফর্মটা নিজে পূরণ করুন'), 'manual-form');
  assert.equal(Logic.handoverAskKind('আপনার নাম কী?'), null);
  assert.equal(Logic.handoverAskKind('বিকাশ নম্বরটা কত?'), null);
});

test('content: boolean-only signals + observer/URL watch, no secret reads', () => {
  assert.match(content, /function handoverSignals\(\)/);
  assert.match(content, /handover: handoverSignals\(\)/);
  assert.match(content, /g-recaptcha-response/);
  assert.match(content, /msg\.type === 'handover-watch-start'/);
  assert.match(content, /msg\.type === 'handover-watch-stop'/);
  assert.match(content, /type: 'handover-changed', watchId: w\.id/);
  assert.match(content, /new MutationObserver/);
  assert.match(content, /addEventListener\('popstate'/);
  assert.match(content, /\}, 750\);/);
  /* File names/paths and txn text are never captured. */
  assert.doesNotMatch(content, /files\[ui\]\.name/);
  assert.doesNotMatch(content, /tokenEls\[ti\]\.value\.length/);
});

test('panel: baseline, polling fallback, stability, Done verify, timeout never auto', () => {
  assert.match(panel, /Logic\.handoverBaseline\(ctx\.snapshot/);
  assert.match(panel, /type: 'handover-watch-start', watchId: watchId/);
  assert.match(panel, /setInterval\(function \(\) \{ checkNow\(\); \},\s*\n?\s*Logic\.HANDOVER_POLL_MS\)/);
  assert.match(panel, /Logic\.HANDOVER_STABILITY_MS/);
  assert.match(panel, /Logic\.handoverResumeGuard\(baseline, snapshot/);
  assert.match(panel, /Logic\.handoverDoneVerify\(baseline, snapshot/);
  assert.match(panel, /doneBtn\.textContent = 'আমি শেষ করেছি'/);
  assert.match(panel, /doneBtn\.textContent = 'তবুও চালিয়ে যান'/);
  assert.match(panel, /msg\.type === 'handover-changed'/);
  assert.match(panel, /state\.handoverDoneRequest\(\)/);
  /* Pause card timeout is 5 min and resolves false via showCard. */
  assert.match(panel, /\}, 5 \* 60 \* 1000\);/);
  assert.match(panel, /timeout value is false — never auto/);
  /* Safety pause, ask and file-click all route through runHandover. */
  assert.match(panel, /await runHandover\(snapshot, tab, origin,\s*\n?\s*null, safety\.reasons\)/);
  assert.match(panel, /Logic\.handoverAskKind\(action\.note/);
  assert.match(panel, /'upload', \[\]\)/);
  assert.match(panel, /handoverAutoByKind\[autoKey\]/);
  /* Payment resume notice forbids re-submitting. */
  assert.match(panel, /পেমেন্ট আবার পাঠিও\/জমা দিও না/);
});
