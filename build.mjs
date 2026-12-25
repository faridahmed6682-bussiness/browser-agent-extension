// Build dist/chrome and dist/firefox from src/. No dependencies.
// Usage: node build.mjs [--version 1.0.1]
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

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
    icons: { 16: 'icons/icon-16.png', 48: 'icons/icon-48.png', 128: 'icons/icon-128.png' },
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

/* Minimal deterministic PNG: solid blue square with a white inner square. */
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
export function makeIconPng(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  let p = 0;
  for (let y = 0; y < size; y++) {
    raw[p++] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const inner = x > size * 0.3 && x < size * 0.7 && y > size * 0.3 && y < size * 0.7;
      const [r, g, b] = inner ? [255, 255, 255] : [30, 110, 255];
      raw[p++] = r; raw[p++] = g; raw[p++] = b; raw[p++] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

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
    for (const size of [16, 48, 128]) {
      writeFileSync(join(out, 'icons', `icon-${size}.png`), makeIconPng(size));
    }
    writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    console.log(`built dist/${name} (version ${version})`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--version');
  build(i !== -1 ? process.argv[i + 1] : pkg.version);
}
