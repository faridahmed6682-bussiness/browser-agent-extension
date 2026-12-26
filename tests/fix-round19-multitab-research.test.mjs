import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Logic from '../src/logic.js';

const panelHtml = fs.readFileSync(new URL('../src/panel.html', import.meta.url), 'utf8');
const panelJs = fs.readFileSync(new URL('../src/panel.js', import.meta.url), 'utf8');

test('validateAction accepts multi-tab and fetch_page actions safely', () => {
  assert.deepEqual(
    Logic.validateAction({ a: 'new_tab', url: 'https://example.com', active: false }),
    { ok: true, action: { a: 'new_tab', url: 'https://example.com', active: false } }
  );
  assert.deepEqual(
    Logic.validateAction({ a: 'switch_tab', tabId: 42 }),
    { ok: true, action: { a: 'switch_tab', tabId: 42 } }
  );
  assert.deepEqual(
    Logic.validateAction({ a: 'close_tab', tabId: 42 }),
    { ok: true, action: { a: 'close_tab', tabId: 42 } }
  );
  assert.deepEqual(
    Logic.validateAction({ a: 'fetch_page', url: 'https://github.com/vercel-labs/agent-browser' }),
    { ok: true, action: { a: 'fetch_page', url: 'https://github.com/vercel-labs/agent-browser' } }
  );
  assert.equal(Logic.validateAction({ a: 'switch_tab', tabId: '42' }).ok, false);
  assert.equal(Logic.validateAction({ a: 'close_tab', tabId: 0 }).ok, false);
  assert.equal(Logic.validateAction({ a: 'fetch_page', url: 'javascript:alert(1)' }).ok, false);
});

test('confirmationDecision gates close_tab for user tabs and allows agent-created tabs', () => {
  const userTab = Logic.confirmationDecision({
    action: { a: 'close_tab', tabId: 7 },
    createdTabIds: new Set([9])
  });
  assert.equal(userTab.confirm, true);

  const agentTab = Logic.confirmationDecision({
    action: { a: 'close_tab', tabId: 9 },
    createdTabIds: new Set([9])
  });
  assert.equal(agentTab.confirm, false);

  const privateFetch = Logic.confirmationDecision({
    action: { a: 'fetch_page', url: 'http://127.0.0.1:8080/secret' },
    origin: 'https://example.com'
  });
  assert.equal(Boolean(privateFetch.blocked), true);
});

test('isPublicHttpUrl blocks private, local, and credential URLs', () => {
  assert.equal(Logic.isPublicHttpUrl('https://github.com/AutomaApp/automa'), true);
  assert.equal(Logic.isPublicHttpUrl('http://localhost:3000'), false);
  assert.equal(Logic.isPublicHttpUrl('http://192.168.1.5'), false);
  assert.equal(Logic.isPublicHttpUrl('https://user:pass@example.com'), false);
  assert.equal(Logic.isPublicHttpUrl('chrome://settings'), false);
  assert.equal(Logic.isPublicHttpUrl('https://printer.local/status'), false);
});

test('htmlToReadableText and extractLinksFromHtml strip scripts and unsafe links', () => {
  const html = '<html><head><title>Demo</title><script>alert(1)</script></head>' +
    '<body><h1>Title &amp; Guide</h1><p>Hello world</p>' +
    '<a href="/docs">Docs</a>' +
    '<a href="http://127.0.0.1/admin">Bad</a>' +
    '<a href="javascript:void(0)">JS</a></body></html>';
  const text = Logic.htmlToReadableText(html, 500);
  assert.match(text, /Title & Guide/);
  assert.doesNotMatch(text, /alert\(1\)/);

  const links = Logic.extractLinksFromHtml(html, 'https://example.com/start', 5);
  assert.deepEqual(links, [{ label: 'Docs', url: 'https://example.com/docs' }]);
});

test('research notes deduplicate by URL, cap length, and feed into buildMessages', () => {
  let notes = [];
  for (let i = 1; i <= 10; i++) {
    notes = Logic.appendResearchNote(notes, {
      url: 'https://example.com/' + i,
      title: 'Item ' + i,
      summary: 'Summary ' + i
    });
  }
  assert.equal(notes.length, Logic.MAX_RESEARCH_NOTES);
  const formatted = Logic.formatResearchNotes(notes);
  assert.match(formatted, /Item 10/);
  assert.doesNotMatch(formatted, /Item 1 —/);

  const msgs = Logic.buildMessages({
    goal: 'ব্রাউজার অটোমেশন টুল রিসার্চ করো',
    openTabsText: '[tab 5] (বর্তমান) GitHub — https://github.com',
    researchNotesText: formatted,
    snapshotText: '[1] link "Next"'
  });
  assert.match(msgs[0].content, /new_tab/);
  assert.match(msgs[0].content, /fetch_page/);
  assert.match(msgs[1].content, /খোলা ট্যাব:/);
  assert.match(msgs[1].content, /সংগ্রহ করা নোট:/);
});

test('Gemini Search Grounding builder keeps key in header and parses safe sources', () => {
  const req = Logic.buildGeminiSearchGroundingRequest(
    { key: 'AIzaTestKey123456', model: 'gemini-2.5-flash', verifiedGeminiKey: true },
    'সেরা ব্রাউজার অটোমেশন এক্সটেনশন তুলনা করো'
  );
  assert.ok(req.url.includes('generativelanguage.googleapis.com'));
  assert.equal(req.url.includes('AIzaTestKey123456'), false);
  assert.equal(req.headers['x-goog-api-key'], 'AIzaTestKey123456');
  assert.deepEqual(JSON.parse(req.body).tools, [{ google_search: {} }]);

  const parsed = Logic.parseGeminiGroundingResponse({
    candidates: [{
      content: { parts: [{ text: 'তুলনামূলক সারাংশ' }] },
      groundingMetadata: {
        groundingChunks: [
          { web: { title: 'GitHub', uri: 'https://github.com/vercel-labs/agent-browser' } },
          { web: { title: 'Local', uri: 'http://127.0.0.1/internal' } }
        ]
      }
    }]
  });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.sources.length, 1);
  assert.equal(parsed.sources[0].url, 'https://github.com/vercel-labs/agent-browser');
});

test('panel exposes fastResearch toggle and handles multi-tab + fetch_page', () => {
  assert.doesNotMatch(panelHtml, /id="fastResearch" type="checkbox" checked/);
  assert.match(panelJs, /fastResearch: false,/);
  assert.match(panelJs, /function fetchPublicPageSafe/);
  assert.match(panelJs, /function runGeminiGroundedResearch/);
  assert.match(panelJs, /action\.a === 'new_tab'/);
  assert.match(panelJs, /action\.a === 'switch_tab'/);
  assert.match(panelJs, /action\.a === 'close_tab'/);
  assert.match(panelJs, /action\.a === 'fetch_page'/);
  assert.match(panelJs, /credentials: 'omit'/);
});
