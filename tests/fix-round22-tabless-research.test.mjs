import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Logic from '../src/logic.js';

const panelHtml = fs.readFileSync(new URL('../src/panel.html', import.meta.url), 'utf8');
const panelJs = fs.readFileSync(new URL('../src/panel.js', import.meta.url), 'utf8');

test('isResearchGoal and wantsBrowserTabResearch separate tabless research from explicit tab requests', () => {
  assert.equal(Logic.isResearchGoal('ব্রাউজার অটোমেশন টুলস নিয়ে রিসার্চ করো'), true);
  assert.equal(Logic.isResearchGoal('Playwright vs Puppeteer তুলনা করো'), true);
  assert.equal(Logic.isResearchGoal('গবেষণা করে সুবিধা অসুবিধা বলো'), true);
  assert.equal(Logic.isResearchGoal('লগইন বোতামে ক্লিক করো'), false);

  assert.equal(Logic.wantsBrowserTabResearch('ব্রাউজার অটোমেশন টুলস নিয়ে রিসার্চ করো'), false);
  assert.equal(Logic.wantsBrowserTabResearch('ট্যাব খুলে রিসার্চ করো'), true);
  assert.equal(Logic.wantsBrowserTabResearch('এই পেজে তুলনা করে দেখাও'), true);
  assert.equal(Logic.wantsBrowserTabResearch('open a tab and compare'), true);
});

test('buildTablessSearchUrls builds public search URLs and adds GitHub search for tool/repo topics', () => {
  const urls = Logic.buildTablessSearchUrls('vercel-labs/agent-browser github repo তুলনা করো');
  assert.ok(urls.length >= 3);
  assert.ok(urls.every((u) => Logic.isPublicHttpUrl(u)));
  assert.ok(urls.some((u) => u.startsWith('https://html.duckduckgo.com/html/?q=')));
  assert.ok(urls.some((u) => u.startsWith('https://api.github.com/search/repositories')));
});

test('parseTablessSearchPayload extracts structured items from GitHub/HN/Wiki JSON and HTML', () => {
  const gh = Logic.parseTablessSearchPayload(
    'https://api.github.com/search/repositories?q=playwright',
    JSON.stringify({
      items: [
        { full_name: 'microsoft/playwright', stargazers_count: 70000, description: 'Cross-browser automation', html_url: 'https://github.com/microsoft/playwright' },
        { full_name: 'bad/local', stargazers_count: 1, description: 'Private', html_url: 'http://127.0.0.1/bad' }
      ]
    }),
    'application/json'
  );
  assert.match(gh.text, /microsoft\/playwright \(★70000\)/);
  assert.deepEqual(gh.links, [{ label: 'microsoft/playwright', url: 'https://github.com/microsoft/playwright' }]);

  const hn = Logic.parseTablessSearchPayload(
    'https://hn.algolia.com/api/v1/search?query=browser',
    JSON.stringify({
      hits: [{ title: 'Agent Browser', url: 'https://example.com/ab' }]
    }),
    'application/json'
  );
  assert.match(hn.text, /Agent Browser/);
  assert.deepEqual(hn.links, [{ label: 'Agent Browser', url: 'https://example.com/ab' }]);
});

test('buildTablessResearchMessages forbids opening tabs or navigating and enforces JSON output', () => {
  const msgs = Logic.buildTablessResearchMessages({
    goal: 'ব্রাউজার অটোমেশন টুলস রিসার্চ করো',
    researchNotesText: '1. Playwright — cross-browser',
    candidateLinksText: '1. Docs — https://playwright.dev'
  });
  assert.match(msgs[0].content, /ট্যাব খুলবে না/);
  assert.match(msgs[0].content, /fetch_page/);
  assert.match(msgs[1].content, /সংগ্রহ করা নোট/);
  assert.match(msgs[1].content, /প্রাপ্ত পাবলিক লিংক/);
});

test('panel defaults fastResearch OFF (opt-in), rotates grounding keys, and isolates tabless research from tab activation', () => {
  assert.doesNotMatch(panelHtml, /id="fastResearch" type="checkbox" checked/);
  assert.match(panelJs, /fastResearch: false,/);
  assert.match(panelJs, /function runTablessFetchResearch/);
  assert.match(panelJs, /var tablessResearch = !localAction && state\.fastResearch/);
  assert.ok(panelJs.indexOf('if (tablessResearch) {') > 0);
  assert.ok(panelJs.indexOf('if (tablessResearch) {') < panelJs.indexOf('var cand = await pinnedTabCandidate();'));
  assert.ok(panelJs.indexOf('if (tablessResearch) {') < panelJs.indexOf('/* Start pressed: bring the work tab'));
  assert.equal(Logic.isResearchGoal('এই পেজে দামটা খুঁজে বলো'), false);
});
