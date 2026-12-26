// Copies src/* and assets/icon-*.png verbatim into android/app/src/main/assets/ext/
// without modifying any source file. Only the copied panel.html gets the android-bridge.js tag.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = join(root, 'src');
const assetsDir = join(root, 'assets');
const outDir = join(root, 'android', 'app', 'src', 'main', 'assets', 'ext');

const SHARED_FILES = [
  'logic.js',
  'content.js',
  'background.js',
  'panel.html',
  'panel.css',
  'panel.js',
  'nexus-client.js',
  'github-client.js',
  'editor.js',
  'hybrid-builder.js',
];
const ICON_SIZES = [16, 32, 48, 128];

rmSync(outDir, { recursive: true, force: true });
mkdirSync(join(outDir, 'icons'), { recursive: true });

for (const file of SHARED_FILES) {
  const srcPath = join(srcDir, file);
  if (!existsSync(srcPath)) {
    throw new Error(`Missing source file: src/${file}`);
  }
  if (file === 'panel.html') {
    const html = readFileSync(srcPath, 'utf8');
    // Inject mobile safe-area meta refinement (viewport-fit=cover) and android-bridge.js
    // into the copied asset only; src/panel.html stays byte-for-byte untouched.
    let patched = html.replace(
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">'
    );
    patched = patched.replace(
      '<script src="logic.js"></script>',
      '<script src="../android-bridge.js"></script>\n<script src="logic.js"></script>'
    );
    if (!patched.includes('android-bridge.js')) {
      throw new Error('Could not inject android-bridge.js into copied panel.html');
    }
    writeFileSync(join(outDir, file), patched, 'utf8');
  } else {
    cpSync(srcPath, join(outDir, file));
  }
}

for (const size of ICON_SIZES) {
  const srcIcon = join(assetsDir, `icon-${size}.png`);
  if (!existsSync(srcIcon)) {
    throw new Error(`Missing icon: assets/icon-${size}.png`);
  }
  cpSync(srcIcon, join(outDir, 'icons', `icon-${size}.png`));
}

console.log(`Synced ${SHARED_FILES.length} source files and ${ICON_SIZES.length} icons to android/app/src/main/assets/ext/`);
