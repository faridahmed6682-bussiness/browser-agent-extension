#!/usr/bin/env node
/**
 * Browser Agent — Standalone Long-Run Worker (Playwright / CDP)
 * বহু-ঘণ্টার আন-অ্যাটেন্ডেড কাজের জন্য আলাদা Node.js ওয়ার্কার।
 *
 * Security rules:
 * - API keys are read ONLY from environment variables (GEMINI_API_KEY /
 *   GROQ_API_KEY / OPENROUTER_API_KEY). Never passed on CLI, never logged,
 *   and never written into checkpoint files.
 * - Secret/password/OTP/payment pages stop cleanly and save the checkpoint
 *   so a human can finish the sensitive step and resume with --resume.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Logic = require('../src/logic.js');

export function parseArgs(argv) {
  const out = {
    url: '',
    goal: '',
    checkpoint: './tmp/agent-checkpoint.json',
    maxSteps: 100,
    maxMinutes: 120,
    headless: true,
    resume: false,
    provider: 'gemini',
    model: '',
    cdpUrl: '',
    engine: 'playwright'
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`মান দেওয়া হয়নি: ${a}`);
      return argv[++i];
    };
    if (a === '--url') out.url = next();
    else if (a === '--goal') out.goal = next();
    else if (a === '--checkpoint') out.checkpoint = next();
    else if (a === '--max-steps') out.maxSteps = Math.max(5, Math.min(2000, Number(next()) || 100));
    else if (a === '--max-minutes') out.maxMinutes = Math.max(1, Math.min(1440, Number(next()) || 120));
    else if (a === '--provider') out.provider = next().toLowerCase();
    else if (a === '--model') out.model = next();
    else if (a === '--cdp') out.cdpUrl = next();
    else if (a === '--engine') out.engine = next().toLowerCase();
    else if (a === '--headed') out.headless = false;
    else if (a === '--resume') out.resume = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else throw new Error(`অজানা অপশন: ${a}`);
  }
  if (out.engine !== 'playwright' && out.engine !== 'agent-browser') {
    throw new Error(`অসমর্থিত engine: ${out.engine} (playwright | agent-browser)`);
  }
  return out;
}

export function resolveProviderConfig(provider, modelOverride) {
  const keyMap = {
    gemini: {
      env: 'GEMINI_API_KEY',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      defaultModel: 'gemini-2.5-flash'
    },
    groq: {
      env: 'GROQ_API_KEY',
      baseUrl: 'https://api.groq.com/openai/v1',
      defaultModel: 'llama-3.3-70b-versatile'
    },
    openrouter: {
      env: 'OPENROUTER_API_KEY',
      baseUrl: 'https://openrouter.ai/api/v1',
      defaultModel: 'google/gemini-2.0-flash-001'
    }
  };
  const cfg = keyMap[provider];
  if (!cfg) throw new Error(`অসমর্থিত provider: ${provider} (gemini | groq | openrouter)`);
  const apiKey = (process.env[cfg.env] || '').trim();
  if (!apiKey) {
    throw new Error(`পরিবেশ ভেরিয়েবল ${cfg.env} সেট করা নেই।`);
  }
  return {
    provider,
    apiKey,
    baseUrl: cfg.baseUrl,
    model: modelOverride || cfg.defaultModel
  };
}

export function writeCheckpointAtomic(filePath, data) {
  const target = resolve(filePath);
  const dir = dirname(target);
  mkdirSync(dir, { recursive: true });
  const safe = Logic.serializeCheckpoint(data, Date.now());
  if (!safe) return null;
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, JSON.stringify(safe, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmp, target);
  return safe;
}

export function clearCheckpointFile(filePath) {
  const target = resolve(filePath);
  if (existsSync(target)) unlinkSync(target);
}

export function readCheckpoint(filePath) {
  const target = resolve(filePath);
  if (!existsSync(target)) return null;
  const raw = JSON.parse(readFileSync(target, 'utf8'));
  return Logic.sanitizeCheckpoint(raw, Date.now());
}

export function isSafeWorkerUrl(rawUrl) {
  /* https only, no credentials, no private/reserved host.
   * DNS rebinding: hostnames are additionally resolved and
   * checked in assertPublicDns() before navigation; a public
   * name resolving to a private address is refused. (Browser
   * navigation itself can still race DNS — documented limit;
   * the worker runs on the user's own machine by choice.) */
  if (!/^https:\/\//i.test(String(rawUrl || ''))) return false;
  try {
    const u = new URL(rawUrl);
    if (u.username || u.password) return false;
    if (Logic.isPrivateHost(u.hostname)) return false;
    if (u.hostname === 'localhost' || /\.(local|internal|localhost)$/i.test(u.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

export async function assertPublicDns(rawUrl, lookupFn) {
  const u = new URL(rawUrl);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (/^[0-9.]+$/.test(host) || host.includes(':')) {
    return !Logic.isPrivateHost(host);
  }
  const lookup = lookupFn || (await import('node:dns/promises')).lookup;
  const records = await lookup(host, { all: true, verbatim: true });
  if (!records || !records.length) return false;
  return records.every((r) => !Logic.isPrivateHost(r.address));
}

async function callModel(cfg, messages) {
  const endpoint = `${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const res = await fetch(endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(60000),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.apiKey}`
    },
    body: JSON.stringify({
      model: cfg.model,
      messages,
      temperature: 0.1
    })
  });
  if (!res.ok) {
    throw new Error(`মডেল API ত্রুটি: HTTP ${res.status}`);
  }
  const body = await res.json();
  const content = body?.choices?.[0]?.message?.content || '';
  return Logic.parseAction(content);
}

async function capturePageSnapshot(page) {
  return page.evaluate(() => {
    for (const old of document.querySelectorAll('[data-ba-ref]')) {
      old.removeAttribute('data-ba-ref');
    }
    const els = [];
    const seen = new Set();
    const candidates = document.querySelectorAll('a, button, input, select, textarea, [role="button"], [role="link"]');
    let ref = 1;
    for (const el of candidates) {
      if (ref > 100 || seen.has(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      seen.add(el);
      const tag = el.tagName.toLowerCase();
      const type = (el.getAttribute('type') || '').toLowerCase();
      const label = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.getAttribute('name') || '').trim().slice(0, 100);
      const isPassword = type === 'password' || /password|otp|cvv|card/i.test(`${el.name || ''} ${el.id || ''} ${el.autocomplete || ''}`);
      el.setAttribute('data-ba-ref', String(ref));
      els.push({
        ref: ref++,
        tag,
        type,
        role: el.getAttribute('role') || tag,
        label,
        value: isPassword ? '' : (el.value || '').slice(0, 60),
        secret: isPassword,
        href: el.getAttribute('href') || ''
      });
    }
    return {
      url: location.href,
      title: document.title || '',
      elements: els,
      excerpt: (document.body?.innerText || '').slice(0, 1800)
    };
  });
}

async function executeWorkerAction(page, action, snapshot) {
  const beforeUrl = page.url();
  if (action.a === 'navigate') {
    if (!isSafeWorkerUrl(action.url)) return 'blocked';
    if (!(await assertPublicDns(action.url).catch(() => false))) return 'blocked';
    await page.goto(action.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    /* Redirect landing check: a public URL redirecting to a
     * private/credential/http target is reported blocked. */
    if (!isSafeWorkerUrl(page.url())) return 'blocked-redirect';
    return 'navigated';
  }
  if (action.a === 'scroll') {
    await page.evaluate((dir) => window.scrollBy(0, dir === 'up' ? -500 : 500), action.dir || 'down');
    return 'scrolled';
  }
  if (action.a === 'wait') {
    await page.waitForTimeout(Math.max(200, Math.min(5000, Number(action.ms) || 1000)));
    return 'waited';
  }
  if (action.a === 'back') {
    await page.goBack({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
    return page.url() !== beforeUrl ? 'navigated' : 'no_change';
  }
  if (action.a === 'click' || action.a === 'type') {
    const target = (snapshot.elements || []).find(e => e.ref === action.ref);
    if (!target) return 'no_change';
    if (target.secret || Logic.isSecretElement(target)) return 'secret-blocked';
    const loc = page.locator(`[data-ba-ref="${target.ref}"]`).first();
    if (action.a === 'click') {
      if (Logic.isPaymentOrDeleteElement(target)) return 'confirm-required';
      await loc.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
      await loc.click({ timeout: 8000 });
      await page.waitForTimeout(300);
      return page.url() !== beforeUrl ? 'navigated' : 'dom_changed';
    }
    if (action.a === 'type') {
      const text = String(action.text || '');
      await loc.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
      if (target.tag === 'select') {
        await loc.selectOption({ label: text }).catch(() => loc.selectOption(text));
      } else {
        await loc.fill(text, { timeout: 8000 });
      }
      if (action.submit) await loc.press('Enter');
      await page.waitForTimeout(250);
      return 'value_changed';
    }
  }
  return 'no_change';
}

/* Parse `vercel-labs/agent-browser snapshot -i` Accessibility Tree output
 * (supports both `@e1 [button] "Save"` and `- button "Save" [ref=e1]`) into
 * our unified Logic snapshot structure so all secret/payment safety gates run. */
export function parseAgentBrowserSnapshot(rawOutput, meta = {}) {
  const lines = String(rawOutput || '').split(/\r?\n/);
  const elements = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || elements.length >= 100) continue;
    let refNum = 0;
    let role = 'generic';
    let label = '';
    const prefixMatch = /^@?e([1-9]\d*)\s+\[([a-zA-Z0-9_-]+)\]\s*(?:"([^"]*)")?(.*)$/.exec(line);
    const suffixMatch = /^-\s+([a-zA-Z0-9_-]+)\s+(?:"([^"]*)"\s+)?\[ref=@?e([1-9]\d*)\](.*)$/.exec(line);
    if (prefixMatch) {
      refNum = Number(prefixMatch[1]);
      role = prefixMatch[2].toLowerCase();
      label = prefixMatch[3] || prefixMatch[4] || '';
    } else if (suffixMatch) {
      role = suffixMatch[1].toLowerCase();
      label = suffixMatch[2] || '';
      refNum = Number(suffixMatch[3]);
    } else {
      continue;
    }
    const cleanLabel = Logic.cleanText(label, 80);
    const isPassword = /password|passcode|otp|pin|cvv|card/i.test(`${role} ${cleanLabel}`);
    elements.push({
      ref: refNum,
      tag: role === 'link' ? 'a' : (role === 'textbox' ? 'input' : role),
      type: role === 'textbox' ? 'text' : '',
      role,
      label: cleanLabel,
      secret: isPassword,
      value: ''
    });
  }
  return {
    url: meta.url || '',
    title: meta.title || '',
    elements,
    excerpt: ''
  };
}

function execAgentBrowser(abArgs, cdpUrl) {
  const fullArgs = cdpUrl ? ['--cdp', cdpUrl, ...abArgs] : abArgs;
  return execFileSync('agent-browser', fullArgs, {
    encoding: 'utf8',
    shell: false,
    timeout: 30000
  });
}

export function runAgentBrowserAction(action, snapshot, cdpUrl, runner = execAgentBrowser) {
  if (!action || !action.a) return 'no_change';
  if (action.a === 'navigate') {
    if (!isSafeWorkerUrl(action.url)) return 'blocked';
    runner(['open', action.url], cdpUrl);
    return 'navigated';
  }
  if (action.a === 'scroll') {
    runner(['scroll', action.dir === 'up' ? 'up' : 'down', '500'], cdpUrl);
    return 'scrolled';
  }
  if (action.a === 'back') {
    runner(['back'], cdpUrl);
    return 'navigated';
  }
  if (action.a === 'wait') {
    runner(['wait', String(Math.max(200, Math.min(5000, Number(action.ms) || 1000)))], cdpUrl);
    return 'waited';
  }
  if (action.a === 'click' || action.a === 'type') {
    const target = (snapshot.elements || []).find(e => e.ref === action.ref);
    if (!target) return 'no_change';
    if (target.secret || Logic.isSecretElement(target)) return 'secret-blocked';
    const refToken = `@e${target.ref}`;
    if (action.a === 'click') {
      if (Logic.isPaymentOrDeleteElement(target)) return 'confirm-required';
      runner(['click', refToken], cdpUrl);
      return 'dom_changed';
    }
    if (action.a === 'type') {
      runner(['fill', refToken, String(action.text || '')], cdpUrl);
      if (action.submit) runner(['press', 'Enter'], cdpUrl);
      return 'value_changed';
    }
  }
  return 'no_change';
}

async function runWithAgentBrowser(args, cfg, checkpoint, startUrl, goal) {
  try {
    execAgentBrowser(['--version'], '');
  } catch {
    console.error('agent-browser CLI ইনস্টল করা নেই। চালাতে রান করুন: npm install -g agent-browser && agent-browser install');
    process.exitCode = 1;
    return;
  }
  try {
    execAgentBrowser(['open', startUrl], args.cdpUrl);
    const startedAt = Date.now();
    const deadline = startedAt + args.maxMinutes * 60 * 1000;
    let plan = checkpoint?.plan || Logic.createTaskPlan(goal);
    const history = Array.isArray(checkpoint?.history) ? [...checkpoint.history] : [];
    const recentOutcomes = [];
    let step = checkpoint?.step || 0;
    let currentUrl = startUrl;

    while (step < args.maxSteps && Date.now() < deadline) {
      step += 1;
      try { currentUrl = execAgentBrowser(['get', 'url'], args.cdpUrl).trim() || currentUrl; } catch {}
      const rawSnap = execAgentBrowser(['snapshot', '-i'], args.cdpUrl);
      const snapshot = parseAgentBrowserSnapshot(rawSnap, { url: currentUrl });
      const safety = Logic.classifySafety(snapshot);
      if (safety.pause) {
        writeCheckpointAtomic(args.checkpoint, {
          goal, url: currentUrl, step, maxSteps: args.maxSteps,
          elapsedMs: Date.now() - startedAt, status: 'paused', plan, history
        });
        console.log(`সংবেদনশীল ধাপ (${safety.reasons.join(', ')}) — চেকপয়েন্ট সেভ করে থামলাম।`);
        return;
      }
      const messages = Logic.buildMessages({
        goal,
        history,
        snapshotText: Logic.formatSnapshot(snapshot, { compact: true })
      });
      const parsed = await callModel(cfg, messages);
      if (!parsed.ok) throw new Error(`মডেল থেকে বৈধ অ্যাকশন পাওয়া যায়নি: ${parsed.error}`);
      const action = parsed.action;
      if (action.a === 'done') {
        clearCheckpointFile(args.checkpoint);
        console.log(action.note || 'কাজ সম্পন্ন।');
        return;
      }
      if (action.a === 'ask') {
        writeCheckpointAtomic(args.checkpoint, {
          goal, url: currentUrl, step, maxSteps: args.maxSteps,
          elapsedMs: Date.now() - startedAt, status: 'paused', plan, history
        });
        console.log(`ব্যবহারকারীর উত্তর প্রয়োজন: ${action.note || ''}`);
        return;
      }
      const beforeUrl = currentUrl;
      const change = runAgentBrowserAction(action, snapshot, args.cdpUrl);
      if (change === 'confirm-required') {
        writeCheckpointAtomic(args.checkpoint, {
          goal, url: currentUrl, step, maxSteps: args.maxSteps,
          elapsedMs: Date.now() - startedAt, status: 'paused', plan, history
        });
        console.log('পেমেন্ট/মোছার মতো সংবেদনশীল ক্লিক পাওয়া গেছে — চেকপয়েন্ট সেভ করে থামলাম।');
        return;
      }
      try { currentUrl = execAgentBrowser(['get', 'url'], args.cdpUrl).trim() || currentUrl; } catch {}
      const verified = Logic.isActionVerified({
        action, change, beforeUrl, afterUrl: currentUrl
      });
      recentOutcomes.push({
        change, verified: verified.verified,
        url: Logic.redactUrl(currentUrl), sig: '', actionSig: Logic.actionSignature(action)
      });
      if (recentOutcomes.length > 10) recentOutcomes.shift();
      history.push({ summary: `ধাপ ${step}: ${action.a} → ${change}` });
      writeCheckpointAtomic(args.checkpoint, {
        goal, url: currentUrl, step, maxSteps: args.maxSteps,
        elapsedMs: Date.now() - startedAt, status: 'running', plan, history
      });
      if (Logic.isProgressStalled(recentOutcomes, 6)) {
        console.log('একই চক্রে আটকে গেছে, চেকপয়েন্ট সেভ করে থামলাম।');
        return;
      }
    }
    console.log(`সীমা শেষ (ধাপ ${step}/${args.maxSteps}) — চালিয়ে যেতে --resume ব্যবহার করুন।`);
  } finally {
    if (!args.cdpUrl) {
      try { execAgentBrowser(['close'], ''); } catch {}
    }
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: GEMINI_API_KEY=... node scripts/long-run-worker.mjs --url https://example.com --goal "কাজের নির্দেশ" [--engine playwright|agent-browser] [--resume] [--checkpoint ./tmp/cp.json] [--max-steps 100] [--max-minutes 120] [--cdp http://127.0.0.1:9222] [--headed]');
    return;
  }

  let checkpoint = args.resume ? readCheckpoint(args.checkpoint) : null;
  const goal = args.goal || checkpoint?.goal || '';
  const startUrl = args.url || checkpoint?.url || '';
  if (!goal || !isSafeWorkerUrl(startUrl)) {
    throw new Error('--url (পাবলিক https://...) এবং --goal দিতে হবে (অথবা বৈধ --resume চেকপয়েন্ট)।');
  }
  const cfg = resolveProviderConfig(args.provider, args.model);
  if (args.engine === 'agent-browser') {
    await runWithAgentBrowser(args, cfg, checkpoint, startUrl, goal);
    return;
  }

  let playwright;
  try {
    playwright = await import('playwright');
  } catch {
    console.error('Playwright ইনস্টল করা নেই। চালাতে রান করুন: npm install -D playwright && npx playwright install chromium');
    process.exitCode = 1;
    return;
  }

  const browser = args.cdpUrl
    ? await playwright.chromium.connectOverCDP(args.cdpUrl)
    : await playwright.chromium.launch({ headless: args.headless });

  try {
    const context = browser.contexts()[0] || await browser.newContext();
    const page = context.pages()[0] || await context.newPage();
    await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

    const startedAt = Date.now();
    const deadline = startedAt + args.maxMinutes * 60 * 1000;
    let plan = checkpoint?.plan || Logic.createTaskPlan(goal);
    const history = Array.isArray(checkpoint?.history) ? [...checkpoint.history] : [];
    const recentOutcomes = [];
    let step = checkpoint?.step || 0;

    while (step < args.maxSteps && Date.now() < deadline) {
      step += 1;
      const snapshot = await capturePageSnapshot(page);
      const safety = Logic.classifySafety(snapshot);
      if (safety.pause) {
        writeCheckpointAtomic(args.checkpoint, {
          goal, url: page.url(), step, maxSteps: args.maxSteps,
          elapsedMs: Date.now() - startedAt, status: 'paused', plan, history
        });
        console.log(`সংবেদনশীল ধাপ (${safety.reasons.join(', ')}) — চেকপয়েন্ট সেভ করে থামলাম। নিজে সম্পন্ন করে --resume দিয়ে চালান।`);
        return;
      }

      const messages = Logic.buildMessages({
        goal,
        history,
        snapshotText: Logic.formatSnapshot(snapshot, { compact: true })
      });
      const parsed = await callModel(cfg, messages);
      if (!parsed.ok) {
        throw new Error(`মডেল থেকে বৈধ অ্যাকশন পাওয়া যায়নি: ${parsed.error}`);
      }
      const action = parsed.action;
      if (action.a === 'done') {
        clearCheckpointFile(args.checkpoint);
        console.log(action.note || 'কাজ সম্পন্ন।');
        return;
      }
      if (action.a === 'ask') {
        writeCheckpointAtomic(args.checkpoint, {
          goal, url: page.url(), step, maxSteps: args.maxSteps,
          elapsedMs: Date.now() - startedAt, status: 'paused', plan, history
        });
        console.log(`ব্যবহারকারীর উত্তর প্রয়োজন: ${action.note || ''}`);
        return;
      }

      const beforeUrl = page.url();
      const change = await executeWorkerAction(page, action, snapshot);
      if (change === 'confirm-required') {
        writeCheckpointAtomic(args.checkpoint, {
          goal, url: page.url(), step, maxSteps: args.maxSteps,
          elapsedMs: Date.now() - startedAt, status: 'paused', plan, history
        });
        console.log('পেমেন্ট/মোছার মতো সংবেদনশীল ক্লিক পাওয়া গেছে — চেকপয়েন্ট সেভ করে থামলাম।');
        return;
      }

      const verified = Logic.isActionVerified({
        action, change, beforeUrl, afterUrl: page.url()
      });
      recentOutcomes.push({
        change, verified: verified.verified,
        url: Logic.redactUrl(page.url()),
        sig: '', actionSig: Logic.actionSignature(action)
      });
      if (recentOutcomes.length > 10) recentOutcomes.shift();
      history.push({ summary: `ধাপ ${step}: ${action.a} → ${change}` });
      writeCheckpointAtomic(args.checkpoint, {
        goal, url: page.url(), step, maxSteps: args.maxSteps,
        elapsedMs: Date.now() - startedAt, status: 'running', plan, history
      });

      if (Logic.isProgressStalled(recentOutcomes, 6)) {
        console.log('একই চক্রে আটকে গেছে, চেকপয়েন্ট সেভ করে থামলাম।');
        return;
      }
    }
    console.log(`সীমা শেষ (ধাপ ${step}/${args.maxSteps}) — চালিয়ে যেতে --resume ব্যবহার করুন।`);
  } finally {
    if (!args.cdpUrl) await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err && err.message ? err.message : String(err));
    process.exitCode = 1;
  });
}
