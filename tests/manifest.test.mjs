import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromeManifest, firefoxManifest, makeIconPng } from '../build.mjs';

test('chrome manifest: MV3 service worker + side panel', () => {
  const m = chromeManifest('1.0.0');
  assert.equal(m.manifest_version, 3);
  assert.equal(m.background.service_worker, 'background.js');
  assert.equal(m.side_panel.default_path, 'panel.html');
  assert.ok(m.permissions.includes('sidePanel'));
  assert.equal(m.minimum_chrome_version, '121');
  assert.deepEqual(m.host_permissions, ['<all_urls>']);
  for (const p of ['tabs', 'scripting', 'storage', 'alarms']) assert.ok(m.permissions.includes(p), p);
  assert.deepEqual(m.content_scripts[0].js, ['logic.js', 'content.js']);
  assert.deepEqual(m.content_scripts[0].matches, ['<all_urls>']);
});

test('firefox manifest: event page, sidebar, gecko + android, data collection', () => {
  const m = firefoxManifest('1.0.0');
  assert.equal(m.manifest_version, 3);
  assert.deepEqual(m.background.scripts, ['logic.js', 'background.js']);
  assert.equal(m.sidebar_action.default_panel, 'panel.html');
  assert.equal(m.browser_specific_settings.gecko.id, 'agent@farid.browseragent');
  assert.equal(m.browser_specific_settings.gecko.strict_min_version, '140.0');
  assert.deepEqual(
    m.browser_specific_settings.gecko.data_collection_permissions.required,
    ['websiteContent', 'browsingActivity']);
  assert.equal(m.browser_specific_settings.gecko_android.strict_min_version, '142.0');
  assert.ok(!m.permissions.includes('sidePanel'));
});

test('icon png has PNG signature', () => {
  const png = makeIconPng(48);
  assert.deepEqual([...png.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
});
