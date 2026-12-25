import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const Logic = createRequire(import.meta.url)('../src/logic.js');
const contentSrc = fs.readFileSync(new URL('../src/content.js', import.meta.url), 'utf8');

test('canIgnoreAnimatedPlaceholderDrift allows benign typewriter placeholder updates on safe text inputs', () => {
  const base = {
    ref: 2,
    tag: 'textarea',
    type: '',
    role: 'textbox',
    id: 'chat-input',
    ariaLabel: 'Chat input',
    placeholder: 'Create a blog a',
    label: 'Chat input Create a blog a',
    labelFull: 'Chat input Create a blog a',
    formContext: { action: '/build', method: 'post' }
  };
  const nextTick = {
    ...base,
    placeholder: 'Create a blog app with comments',
    label: 'Chat input Create a blog app with comments',
    labelFull: 'Chat input Create a blog app with comments'
  };
  assert.equal(Logic.canIgnoreAnimatedPlaceholderDrift(base, nextTick), true);

  // Bare animated placeholder without aria-label also tolerated if everything else is identical
  const bareA = {
    ref: 1, tag: 'textarea', type: '', role: 'textbox', id: 'prompt',
    placeholder: 'Ask Lovable to build', label: 'Ask Lovable to build', labelFull: 'Ask Lovable to build'
  };
  const bareB = {
    ...bareA,
    placeholder: 'Ask Lovable to build a portfolio', label: 'Ask Lovable to build a portfolio', labelFull: 'Ask Lovable to build a portfolio'
  };
  assert.equal(Logic.canIgnoreAnimatedPlaceholderDrift(bareA, bareB), true);
});

test('canIgnoreAnimatedPlaceholderDrift strictly rejects secret, payment/delete, auth, non-input, or structural changes', () => {
  const base = {
    ref: 2, tag: 'input', type: 'text', role: 'textbox',
    id: 'prompt', ariaLabel: 'Prompt',
    placeholder: 'Type a prompt', label: 'Prompt Type a prompt', labelFull: 'Prompt Type a prompt',
    formContext: { action: '/go', method: 'post' }
  };

  // Secret placeholder change -> MUST NOT ignore
  assert.equal(Logic.canIgnoreAnimatedPlaceholderDrift(base, {
    ...base,
    placeholder: 'Enter verification code',
    label: 'Prompt Enter verification code',
    labelFull: 'Prompt Enter verification code'
  }), false);

  // Consequential placeholder change -> MUST NOT ignore
  assert.equal(Logic.canIgnoreAnimatedPlaceholderDrift(base, {
    ...base,
    placeholder: 'Delete account',
    label: 'Prompt Delete account',
    labelFull: 'Prompt Delete account'
  }), false);

  // Action URL / formContext changed -> MUST NOT ignore
  assert.equal(Logic.canIgnoreAnimatedPlaceholderDrift(base, {
    ...base,
    placeholder: 'Type something',
    label: 'Prompt Type something',
    labelFull: 'Prompt Type something',
    formContext: { action: '/other', method: 'post' }
  }), false);

  // Button / non-textbox -> MUST NOT ignore
  assert.equal(Logic.canIgnoreAnimatedPlaceholderDrift(
    { tag: 'button', type: 'button', role: 'button', placeholder: 'A', label: 'Go A', labelFull: 'Go A' },
    { tag: 'button', type: 'button', role: 'button', placeholder: 'B', label: 'Go B', labelFull: 'Go B' }
  ), false);
});

test('content.js wires animated placeholder tolerance and multi-point decorative particle occlusion check', () => {
  assert.match(contentSrc, /Logic\.canIgnoreAnimatedPlaceholderDrift\(entry\.info, liveInfo\)/);
  assert.match(contentSrc, /function isDecorativeParticleBlocker\(top\)/);
  assert.match(contentSrc, /function isMajorModalBlocker\(top\)/);
  assert.match(contentSrc, /isDecorativeParticleBlocker\(top\) && hits >= 2/);
});
