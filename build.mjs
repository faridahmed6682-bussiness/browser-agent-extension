// Build dist/chrome and dist/firefox from src/. No dependencies.
// Usage: node build.mjs [--version 1.0.1]
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const SHARED_FILES = ['logic.js', 'content.js', 'background.js', 'panel.html', 'panel.css', 'panel.js'];

function baseManifest(version) {
  return {
    manifest_version: 3,
    name: 'Browser Agent — ব্রাউজার এজেন্ট',
    version,
    description: 'বাংলায় নির্দেশ দিন, এজেন্ট পেজে কাজ করবে। পাসওয়ার্ড/OTP/কার্ডের ধাপে থেমে যাবে।',
    action: { default_title: 'ব্রাউজার এজেন্ট', default_icon: 'icons/icon-48.png' },
    icons: { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png', 48: 'icons/icon-48.png', 128: 'icons/icon-128.png' },
    permissions: ['tabs', 'scripting', 'storage', 'alarms'],
    host_permissions: ['<all_urls>'],
    content_scripts: [{
      matches: ['<all_urls>'],
      js: ['logic.js', 'content.js'],
      run_at: 'document_idle',
      all_frames: false
    }]
  };
}

export function chromeManifest(version = pkg.version) {
  const m = baseManifest(version);
  m.minimum_chrome_version = '121';
  m.permissions = [...m.permissions, 'sidePanel'];
  m.background = { service_worker: 'background.js' };
  m.side_panel = { default_path: 'panel.html' };
  return m;
}

export function firefoxManifest(version = pkg.version) {
  const m = baseManifest(version);
  m.background = { scripts: ['logic.js', 'background.js'] };
  m.sidebar_action = { default_panel: 'panel.html', default_title: 'ব্রাউজার এজেন্ট' };
  m.browser_specific_settings = {
    gecko: {
      id: 'agent@farid.browseragent',
      strict_min_version: '140.0',
      data_collection_permissions: { required: ['websiteContent', 'browsingActivity'] }
    },
    gecko_android: { strict_min_version: '142.0' }
  };
  return m;
}

/* Icons are real artwork in assets/ (source: assets/icon.svg); copied, never generated. */
export const ICON_SIZES = [16, 32, 48, 128];

export function build(version = pkg.version) {
  const targets = [
    ['chrome', chromeManifest(version)],
    ['firefox', firefoxManifest(version)]
  ];
  for (const [name, manifest] of targets) {
    const out = join(root, 'dist', name);
    rmSync(out, { recursive: true, force: true });
    mkdirSync(join(out, 'icons'), { recursive: true });
    for (const file of SHARED_FILES) cpSync(join(root, 'src', file), join(out, file));
    for (const size of ICON_SIZES) {
      const srcIcon = join(root, 'assets', `icon-${size}.png`);
      if (!existsSync(srcIcon)) throw new Error(`missing assets/icon-${size}.png`);
      cpSync(srcIcon, join(out, 'icons', `icon-${size}.png`));
    }
    writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    console.log(`built dist/${name} (version ${version})`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--version');
  build(i !== -1 ? process.argv[i + 1] : pkg.version);
}
