import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromeManifest, firefoxManifest, ICON_SIZES } from '../build.mjs';

test('chrome manifest: MV3 service worker + side panel', () => {
  const m = chromeManifest('1.0.0');
  assert.equal(m.manifest_version, 3);
  assert.equal(m.background.service_worker, 'background.js');
  assert.equal(m.side_panel.default_path, 'panel.html');
  assert.ok(m.permissions.includes('sidePanel'));
  assert.equal(m.minimum_chrome_version, '121');
  assert.deepEqual(m.host_permissions, ['<all_urls>']);
  for (const p of ['tabs', 'scripting', 'storage']) assert.ok(m.permissions.includes(p), p);
  assert.ok(m.permissions.includes('alarms'), 'alarms wake background device-flow polling');
  assert.deepEqual(m.content_scripts[0].js, ['logic.js', 'content.js']);
  assert.deepEqual(m.content_scripts[0].matches, ['<all_urls>']);
});

test('firefox manifest: event page, sidebar, gecko + android, data collection', () => {
  const m = firefoxManifest('1.0.0');
  assert.equal(m.manifest_version, 3);
  assert.deepEqual(m.background.scripts, ['logic.js', 'github-client.js', 'background.js']);
  assert.equal(m.sidebar_action.default_panel, 'panel.html');
  assert.equal(m.browser_specific_settings.gecko.id, 'agent@farid.browseragent');
  assert.equal(m.browser_specific_settings.gecko.strict_min_version, '140.0');
  assert.deepEqual(
    m.browser_specific_settings.gecko.data_collection_permissions.required,
    ['websiteContent', 'browsingActivity', 'websiteActivity', 'searchTerms', 'authenticationInfo']);
  assert.ok(m.permissions.includes('alarms'));
  assert.equal(m.browser_specific_settings.gecko_android.strict_min_version, '142.0');
  assert.ok(!m.permissions.includes('sidePanel'));
});

test('manifest icons are the real assets/icon-*.png files', () => {
  assert.deepEqual(ICON_SIZES, [16, 32, 48, 128]);
  for (const m of [chromeManifest('1.0.0'), firefoxManifest('1.0.0')]) {
    for (const size of ICON_SIZES) {
      assert.equal(m.icons[size], `icons/icon-${size}.png`);
      const png = readFileSync(new URL(`../assets/icon-${size}.png`, import.meta.url));
      assert.deepEqual([...png.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47], `icon-${size}`);
      assert.equal(png.readUInt32BE(16), size, `icon-${size} width`);
      assert.equal(png.readUInt32BE(20), size, `icon-${size} height`);
    }
    assert.equal(m.action.default_icon, 'icons/icon-48.png');
  }
});
