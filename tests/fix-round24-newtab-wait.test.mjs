import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Logic from '../src/logic.js';

const panelJs = fs.readFileSync(new URL('../src/panel.js', import.meta.url), 'utf8');

test('isTabStillTransitioning detects pending web navigations on blank/newtab tabs without excusing real system tabs', () => {
  assert.equal(Logic.isTabStillTransitioning({
    url: 'chrome://newtab/',
    pendingUrl: 'https://lovable.dev/',
    status: 'loading'
  }), true);

  assert.equal(Logic.isTabStillTransitioning({
    url: 'about:blank',
    status: 'loading'
  }), true);

  assert.equal(Logic.isTabStillTransitioning({
    url: '',
    status: 'loading'
  }), true);

  assert.equal(Logic.isTabStillTransitioning({
    url: 'chrome://settings/',
    status: 'complete'
  }), false);

  assert.equal(Logic.isTabStillTransitioning({
    url: 'chrome://newtab/',
    pendingUrl: 'chrome://extensions/',
    status: 'loading'
  }), false);
});

test('panel waits for new_tab and transitioning tabs to commit before checking restricted URLs', () => {
  assert.match(panelJs, /async function waitForTabReady/);
  assert.match(panelJs, /if \(tab && Logic\.isTabStillTransitioning\(tab\)\)/);
  assert.ok(
    panelJs.indexOf('if (tab && Logic.isTabStillTransitioning(tab))') <
    panelJs.indexOf('if (tab && Logic.isRestrictedTabUrl(tab.url))')
  );
  assert.match(panelJs, /var settledTab = await waitForTabReady\(openedTab\.id, deadline, 12000\)/);
  assert.match(panelJs, /showPinned\(settledTab, 'created'\)/);
});
