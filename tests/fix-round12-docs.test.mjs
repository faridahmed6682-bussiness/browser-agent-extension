/* Round 12 docs/AMO track: voice/Live privacy disclosure must be
 * present and honest everywhere a user/reviewer reads it, the
 * data_collection decision must match the actual manifest, and
 * README/CHANGELOG must not contradict themselves about Live.
 * Keyword checks over the docs only; no src, no network. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { firefoxManifest } from '../build.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const privacy = read('docs/privacy-policy.md');
const reviewer = read('docs/reviewer-notes.md');
const amo = read('docs/amo-signing-prep.md');
const listing = read('docs/listing-text.md');
const install = read('docs/install-guide.md');
const store = read('docs/store-listing.md');
const readme = read('README.md');
const changelog = read('CHANGELOG.md');

function has(text, needle, where) {
  assert.ok(text.includes(needle), `${where} must mention: ${needle}`);
}

test('privacy: Live mic audio to Google, Web Speech service, keys, page content', () => {
  for (const kw of [
    'Gemini Live', 'wss://generativelanguage.googleapis.com',
    'BidiGenerateContent', 'bn-BD', 'SpeechRecognition',
    'speech service', 'storage.local', 'personalCommunications',
    'personallyIdentifyingInfo'
  ]) has(privacy, kw, 'privacy-policy.md');
  // Mic audio goes to Google (BN + EN), only on tap + permission.
  assert.match(privacy, /মাইকের শব্দ সরাসরি.*Google-এর Gemini Live/);
  assert.match(privacy, /microphone audio streams .* to Google/);
  assert.match(privacy, /শুধু আপনার চাপে|only when you tap/);
  // Page content to the chosen provider, keys on device only.
  assert.match(privacy, /বেছে নেওয়া মডেল প্রোভাইডারের/);
  assert.match(privacy, /only to the AI model provider you choose/);
  // The old false blanket denial must be gone.
  assert.ok(!privacy.includes('ব্যক্তিগত যোগাযোগ) এই এক্সটেনশন সংগ্রহ করে না'),
    'no blanket "no personal communications" denial');
});

test('data_collection decision in docs matches the actual manifest', () => {
  const dcp = firefoxManifest('1.0.0')
    .browser_specific_settings.gecko.data_collection_permissions;
  const declared = [...(dcp.required || []), ...(dcp.optional || [])];
  for (const cat of ['websiteContent', 'browsingActivity',
    'websiteActivity', 'searchTerms', 'authenticationInfo']) {
    assert.ok(declared.includes(cat), `manifest declares ${cat}`);
    has(privacy, cat, 'privacy-policy.md');
  }
  // Voice categories: docs must carry the optional-vs-required
  // reasoning and the runtime gate, whichever way the manifest goes.
  for (const [name, text] of [['privacy', privacy],
    ['reviewer', reviewer], ['amo', amo]]) {
    has(text, 'personalCommunications', name);
    has(text, 'personallyIdentifyingInfo', name);
    has(text, 'optional', name);
    has(text, 'permissions.request', name);
    has(text, 'permissions.getAll', name);
  }
  const voiceDeclared = declared.includes('personalCommunications') &&
    declared.includes('personallyIdentifyingInfo');
  if (!voiceDeclared) {
    // Honest gap: docs must say the manifest change is still needed,
    // never claim the categories are already declared.
    assert.match(privacy, /manifest-এ নেই|not yet in the manifest/);
    assert.match(reviewer, /Known gap/);
    assert.match(reviewer, /manifest change is needed/i);
    assert.match(amo, /manifest বদল বাকি/);
  } else {
    // Once declared, the privacy declared-list must include them.
    const summary = privacy.slice(privacy.indexOf('English summary'));
    has(summary, 'personalCommunications', 'privacy English summary');
    has(summary, 'personallyIdentifyingInfo', 'privacy English summary');
  }
});

test('reviewer notes: voice/Live/mini/mic tap/WebSocket host + test steps', () => {
  for (const kw of [
    'mini overlay', 'bn-BD', 'SpeechRecognition',
    'wss://generativelanguage.googleapis.com', 'BidiGenerateContent',
    'storage.local', 'microphone permission', 'How to test',
    'bulk', 'custom-name', 'থামো'
  ]) has(reviewer, kw, 'reviewer-notes.md');
  assert.match(reviewer, /no microphone permission in the manifest/i);
  assert.match(reviewer, /only WebSocket host/i);
  assert.match(reviewer, /editable preset names/);
});

test('README/CHANGELOG: Live implemented once, no contradiction, no GA claim', () => {
  for (const [name, text] of [['README', readme], ['CHANGELOG', changelog],
    ['listing', listing]]) {
    for (const bad of ['implementation in progress', 'তৈরি হচ্ছে',
      'বাস্তবায়ন চলছে', 'as designed', 'not implemented',
      '(GA,', '(GA)', 'GA, সুপারিশ']) {
      assert.ok(!text.includes(bad), `${name} must not contain: ${bad}`);
    }
  }
  // Implemented, with phone proof still owed — both files agree.
  assert.match(readme, /Gemini Live \*\*বাস্তবায়িত\*\*/);
  assert.match(changelog, /Gemini Live voice lane/);
  assert.match(readme, /phone proof owed/);
  assert.match(changelog, /[Nn]ot yet\s+phone-proven|not yet verified on a phone/);
  // Presets softened to editable names, availability not guaranteed.
  assert.match(readme, /বদলানো\s*\n?যায় এমন প্রিসেট নাম|বদলানো যায় এমন প্রিসেট/);
  assert.match(changelog, /editable names only — no GA\/availability guarantee/);
  // Voice data flows disclosed in README too.
  has(readme, 'speech service', 'README.md');
  has(readme, 'storage.local', 'README.md');
  has(readme, 'personalCommunications', 'README.md');
});

test('listing + install guide: voice first-run mic + Gemini bulk keys (BN)', () => {
  for (const kw of ['Gemini Live', 'bn-BD', 'speech service',
    'storage.local', 'microphone permission', 'editable names']) {
    has(listing, kw, 'listing-text.md');
  }
  assert.match(listing, /মাইকের অনুমতি/);
  assert.match(listing, /bulk Gemini চাবি|Gemini লেনে/);
  for (const kw of ['প্রথমবার ভয়েস', 'মাইকের অনুমতি', 'Allow / অনুমতি দিন',
    'Gemini Live', 'bulk', 'প্রতি লাইনে একটি', 'সব চাবি পরীক্ষা করুন',
    'storage.local', 'speech service', 'bn-BD', 'থামো']) {
    has(install, kw, 'install-guide.md');
  }
  // Store draft carries the same disclosure; voice categories are
  // declared optional with the runtime consent gate.
  has(store, 'personalCommunications', 'store-listing.md');
  has(store, 'generativelanguage.googleapis.com', 'store-listing.md');
  assert.match(store, /optional, voice only/);
  assert.doesNotMatch(store, /[Dd]o not submit until fixed/);
});
