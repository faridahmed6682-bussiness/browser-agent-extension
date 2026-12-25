// extract-errors.mjs — pull the EXACT failing lines out of a GitHub
// Actions log (`gh run view <id> --log-failed` output).
//
// Pure and testable: every export is a pure function of its input.
// The CLI wrapper at the bottom only reads a file / stdin and writes
// JSON (default) or plain text to stdout. No network, no secrets.
//
// Safety: key-shaped strings are redacted before anything is printed
// or handed to an LLM, mirroring the secret gate in ci.yml. Matched
// secret text is never echoed, only replaced with [REDACTED].
//
// Usage:
//   gh run view <run-id> --log-failed > failed.log
//   node scripts/auto-fix/extract-errors.mjs failed.log > errors.json
//   node scripts/auto-fix/extract-errors.mjs --text failed.log
//   cat failed.log | node scripts/auto-fix/extract-errors.mjs -

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Key-shaped patterns. Same families the CI secret gate blocks, so a
// log line that somehow contains one is scrubbed here too.
const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9_-]{20,}/g,
  /gsk_[A-Za-z0-9]{20,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  // All GitHub token families: ghp_ (classic PAT), gho_ (OAuth),
  // ghu_ (user-to-server), ghs_ (server-to-server), ghr_ (refresh).
  /\bgh[opusr]_[A-Za-z0-9]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /xox[bap]-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /Bearer [A-Za-z0-9._~+/-]{20,}/g,
  // Authorization headers of any scheme.
  /(Authorization:\s*)\S+(?:\s+\S+)?/gi,
];

// Token-shaped URL query/fragment parameters (pairing codes included).
const URL_TOKEN_RE =
  /([?&#](?:token|access_token|api[_-]?key|key|auth|code|pairing[_-]?code|secret|password)=)[^&\s'"#]+/gi;

export function redactSecrets(text) {
  let out = String(text ?? '');
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, (m, prefix) =>
      typeof prefix === 'string' && prefix ? `${prefix}[REDACTED]` : '[REDACTED]',
    );
  }
  out = out.replace(URL_TOKEN_RE, '$1[REDACTED]');
  return out;
}

// Strip ANSI escapes, control characters (except tab), and
// bidi/zero-width Unicode (Trojan-Source class) from untrusted log
// text before it reaches a prompt, a summary, or a PR body.
export function stripUnsafeChars(text) {
  return String(text ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, '');
}

// Make untrusted error lines safe to paste inside a markdown code
// fence in a job summary / PR body (audit H5): redact secrets,
// neutralise fence breakouts (runs of 3+ backticks), defuse
// @mentions, and cap line length / line count. Raw logs stay in the
// Actions run; only this sanitised form is ever pasted.
export function sanitizeErrorLines(lines, { maxLines = 60, maxLineLength = 500 } = {}) {
  return (lines ?? []).slice(0, maxLines).map((line) => {
    let s = redactSecrets(stripUnsafeChars(line));
    s = s.replace(/`{3,}/g, (run) => run.split('').join(' '));
    s = s.replace(/@(?=[A-Za-z0-9])/g, '@ ');
    if (s.length > maxLineLength) s = `${s.slice(0, maxLineLength)}…[truncated]`;
    return s;
  });
}

// `gh run view --log-failed` prefixes every line with
// "job-name<TAB>step-name<TAB>2026-01-01T00:00:00.0000000Z <line>".
// Strip that so the error line itself is what survives.
export function stripLogPrefix(line) {
  let s = String(line ?? '');
  const tabParts = s.split('\t');
  if (tabParts.length >= 3) s = tabParts.slice(2).join('\t');
  s = s.replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s?/, '');
  // ANSI colour codes from test runners.
  // eslint-disable-next-line no-control-regex
  s = s.replace(/\x1b\[[0-9;]*m/g, '');
  return s.replace(/\r$/, '');
}

// A line counts as an error line if it carries a failure signal.
// Kept deliberately close to the grep in ci.yml's failure summary,
// plus JS stack frames and file:line references.
const ERROR_RE =
  /(^|\b)(FAIL|FAILED|error|Error|✖|not ok|AssertionError|ERR_[A-Z_]+|exception|denied|missing|SyntaxError|ReferenceError|TypeError|RangeError|Cannot find|is not defined|is not a function|Unexpected token|expected\b.*\bto\b|actual:|expected:)/;
const STACK_RE = /^\s*at\s+.+\.(?:mjs|cjs|js|ts):\d+:\d+\)?\s*$/;
const FILE_LINE_RE = /(?:^|[\s('"])([\w./-]+\.(?:mjs|cjs|js|json|ya?ml|html|css)):(\d+)(?::(\d+))?/;

// Lines that look like errors but are pure noise in Actions logs.
const NOISE_RE =
  /^(##\[error\]Process completed with exit code|Error: Process completed with exit code|The operation was canceled|Post job cleanup|Cleaning up orphan processes)/;

export function isErrorLine(line) {
  const s = String(line ?? '');
  if (!s.trim() || NOISE_RE.test(s.trim())) return false;
  return ERROR_RE.test(s) || STACK_RE.test(s);
}

// Repo-relative source paths mentioned in the error lines. Used by
// fix-loop.mjs to decide which files to show the model. Only paths
// that look like repo files survive; absolute runner paths are cut
// down to the part after the repo directory when possible.
export function referencedPaths(lines) {
  const found = new Set();
  for (const line of lines ?? []) {
    for (const m of String(line).matchAll(new RegExp(FILE_LINE_RE, 'g'))) {
      let p = m[1].replace(/^\.\//, '');
      const marker = '/browser-agent-extension/';
      const idx = p.lastIndexOf(marker);
      if (idx >= 0) p = p.slice(idx + marker.length);
      if (p.startsWith('/') || p.includes('node_modules/')) continue;
      if (/^(src|tests|scripts)\//.test(p) || /^[\w.-]+\.(?:mjs|js|json)$/.test(p)) {
        found.add(p);
      }
    }
  }
  return [...found].sort();
}

/**
 * Extract exact failing lines (with a little context) from raw log text.
 * Returns { lines, paths, truncated } where `lines` are the verbatim
 * error lines (prefix-stripped, secret-redacted, de-duplicated,
 * order-preserved), each followed by up to `context` following lines
 * when they are stack frames or diff detail.
 */
export function extractErrorLines(logText, { maxLines = 120, context = 2 } = {}) {
  const raw = String(logText ?? '').split('\n').map(stripLogPrefix);
  const picked = [];
  const seen = new Set();
  let truncated = false;

  const push = (line) => {
    const clean = redactSecrets(stripUnsafeChars(line)).trimEnd();
    if (!clean.trim() || seen.has(clean)) return;
    if (picked.length >= maxLines) {
      truncated = true;
      return;
    }
    seen.add(clean);
    picked.push(clean);
  };

  for (let i = 0; i < raw.length; i += 1) {
    if (!isErrorLine(raw[i])) continue;
    push(raw[i]);
    // Keep the immediately following stack/diff detail lines: they
    // are part of the exact failure, not decoration.
    for (let j = 1; j <= context && i + j < raw.length; j += 1) {
      const next = raw[i + j];
      if (STACK_RE.test(next) || /^\s*[+-]\s/.test(next) || /^\s*actual:/.test(next)) {
        push(next);
      } else {
        break;
      }
    }
  }

  // Fallback: no recognisable error line (e.g. a `uses:` step died).
  // Return the tail so the caller still has something exact to show,
  // instead of an empty, useless prompt.
  if (picked.length === 0) {
    const tail = raw.filter((l) => l.trim()).slice(-40);
    for (const l of tail) push(l);
  }

  return { lines: picked, paths: referencedPaths(picked), truncated };
}

function main(argv) {
  const args = argv.slice(2);
  const asText = args.includes('--text');
  // --sanitize: pass arbitrary untrusted text (e.g. a loop log tail)
  // through the same redaction/fence-escape as error lines, for safe
  // pasting into a job summary. Does not extract error lines.
  const sanitizeOnly = args.includes('--sanitize');
  const file = args.find((a) => a !== '--text' && a !== '--sanitize');
  const logText =
    !file || file === '-' ? readFileSync(0, 'utf8') : readFileSync(file, 'utf8');
  if (sanitizeOnly) {
    const lines = sanitizeErrorLines(logText.split('\n'), { maxLines: 200 });
    process.stdout.write(`${lines.join('\n')}\n`);
    return;
  }
  const result = extractErrorLines(logText);
  if (asText) {
    // Text output is for summaries/PR bodies: always sanitised.
    process.stdout.write(`${sanitizeErrorLines(result.lines).join('\n')}\n`);
  } else {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv);
}
