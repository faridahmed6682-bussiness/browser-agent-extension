/* Hybrid website builder: Bengali request -> external AI builder (user's own
 * account, user submits) -> official ZIP/GitHub export -> import here ->
 * GitHub push -> own coding agent fixes. Pure helpers, zero dependencies.
 * No automation of third-party sites, no credential handling, no bypass. */
(function () {
  'use strict';
  var BUILDERS = [
    { id: 'aistudio', name: 'Google AI Studio Build', url: 'https://aistudio.google.com/apps', free: 'কার্ড ছাড়া free quota', exportMode: 'ZIP download + GitHub sync', note: 'বাংলাদেশ supported; সেরা free পছন্দ' },
    { id: 'bolt', name: 'Bolt.new', url: 'https://bolt.new', free: 'মাসে 1M token free', exportMode: 'ZIP download + GitHub sync', note: 'Settings → Privacy-তে model training বন্ধ করুন' },
    { id: 'lovable', name: 'Lovable', url: 'https://lovable.dev', free: 'দিনে 5 credit, মাসে 30', exportMode: 'GitHub sync (ZIP paid)', note: 'নিজে prompt পাঠাবেন; auto-click নয়' },
    { id: 'v0', name: 'v0 by Vercel', url: 'https://v0.app', free: 'দিনে 7 message', exportMode: 'GitHub branch/PR sync', note: 'Next.js/UI-এর জন্য ভালো' }
  ];
  var STAGES = ['prompt', 'builder', 'export', 'import', 'push', 'fix'];
  var MAX_ZIP_BYTES = 20 * 1024 * 1024;
  var MAX_ENTRIES = 500;
  var MAX_TOTAL_BYTES = 50 * 1024 * 1024;
  var MAX_FILE_BYTES = 2 * 1024 * 1024;
  var TEXT_EXT = /\.(html?|css|m?js|tsx?|jsx|json|md|txt|ya?ml|toml|svg|xml|csv|env\.example|gitignore|scss|sass|less|vue|svelte|mts|cts|py|php|rb|go|rs|java|lock)$/i;

  function builderById(id) {
    for (var i = 0; i < BUILDERS.length; i++) if (BUILDERS[i].id === id) return BUILDERS[i];
    return BUILDERS[0];
  }

  function buildBuilderPrompt(goal) {
    var g = String(goal || '').trim().slice(0, 4000);
    if (!g) return '';
    return [
      'Build a complete, production-ready website/app from this request (written in Bengali, UI text should be in Bengali unless stated otherwise):',
      '',
      g,
      '',
      'Requirements:',
      '- Mobile-first, works well on a low-end Android phone (360px wide), fast loading.',
      '- Clean modern design, accessible buttons/labels, no lorem ipsum - use realistic Bengali sample data.',
      '- All main flows must actually work (no dead buttons); include empty/loading/error states.',
      '- Keep secrets out of frontend code; use environment variables and document them in README.',
      '- Include a README with setup, build and deploy steps.',
      '- Make the code easy to export (ZIP) and push to GitHub as a standard project.'
    ].join('\n');
  }

  function isTextPath(path) {
    var base = String(path || '').split('/').pop();
    if (/^(Dockerfile|Makefile|LICENSE|README)$/i.test(base)) return true;
    return TEXT_EXT.test(base);
  }

  /* Reject anything that must never be imported/pushed from an export zip. */
  function validateEntryPath(path) {
    var p = String(path || '');
    if (!p || p.length > 300 || /[\x00-\x1f\x7f\u202a-\u202e]/.test(p)) return 'bad-path';
    if (p.charAt(0) === '/' || /^[A-Za-z]:/.test(p) || p.indexOf('\\') !== -1) return 'bad-path';
    var segs = p.split('/');
    for (var i = 0; i < segs.length; i++) {
      if (!segs[i] || segs[i] === '.' || segs[i] === '..') return 'bad-path';
    }
    var lower = p.toLowerCase();
    if (lower.indexOf('.git/') === 0 || lower.indexOf('/.git/') !== -1) return 'git-dir';
    if (lower.indexOf('.github/workflows/') !== -1) return 'workflow';
    var base = segs[segs.length - 1].toLowerCase();
    if (['.npmrc','.yarnrc.yml','.yarnrc','.netrc','.pypirc','auth.json','.envrc','credentials','config.json'].includes(base) && (base !== 'config.json' || lower.indexOf('.docker/') !== -1)) return 'secret-file';
    if (/^id_rsa/.test(base) || lower.indexOf('.aws/') !== -1) return 'secret-file';
    if (base === '.env' || /^\.env\./.test(base) && base !== '.env.example') return 'env-file';
    if (/\.(pem|key|p12|pfx|keystore|jks)$/.test(base)) return 'key-file';
    if (lower.indexOf('node_modules/') !== -1) return 'node-modules';
    return '';
  }

  function validateEntries(entries) {
    var list = Array.isArray(entries) ? entries : [];
    var errors = [], accepted = [], seen = {}, total = 0;
    if (list.length > MAX_ENTRIES) errors.push('too-many-files');
    list.forEach(function (e) {
      var path = String((e && e.path) || '');
      if (path.slice(-1) === '/') return; // directory
      var why = validateEntryPath(path);
      if (why) { errors.push(why + ':' + path); return; }
      var key = path.toLowerCase();
      if (seen[key]) { errors.push('duplicate:' + path); return; }
      seen[key] = 1;
      var size = Number(e.size) || 0;
      if (size > MAX_FILE_BYTES) { errors.push('too-large:' + path); return; }
      total += size;
      accepted.push({ path: path, size: size, method: e.method, compressedSize: e.compressedSize, localHeaderOffset: e.localHeaderOffset });
    });
    if (total > MAX_TOTAL_BYTES) errors.push('total-too-large');
    return { ok: errors.length === 0, errors: errors, accepted: accepted, totalBytes: total };
  }

  var SECRET_PATTERNS = [
    /sk-[A-Za-z0-9_-]{20,}/, /ghp_[A-Za-z0-9]{20,}/, /github_pat_[A-Za-z0-9_]{20,}/,
    /AIza[0-9A-Za-z_-]{20,}/, /AKIA[0-9A-Z]{16}/, /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    /xox[baprs]-[A-Za-z0-9-]{10,}/, /_authToken\s*=/, /sk_live_[A-Za-z0-9]{16,}/,
    /gh[ousr]_[A-Za-z0-9]{20,}/, /glpat-[A-Za-z0-9_-]{16,}/,
    /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
    /(postgres|mysql|mongodb(\+srv)?):\/\/[^\s/:@]+:[^\s/@]+@/,
    /(api[_-]?key|secret|password|passwd|token)\s*[:=]\s*['"][^'"]{12,}['"]/i,
    /(api[_-]?key|secret|password|passwd|token|npmAuthToken)\s*[:=]\s*[^\s'"]{12,}/i,
    /npm_[A-Za-z0-9]{20,}/, /whsec_[A-Za-z0-9]{16,}/, /rk_live_[A-Za-z0-9]{16,}/,
    /SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/, /Authorization:\s*Bearer\s+[A-Za-z0-9._-]{16,}/i,
    /-----BEGIN ENCRYPTED PRIVATE KEY-----/
  ];
  function scanForSecrets(text) {
    var t = String(text || '');
    return SECRET_PATTERNS.some(function (re) { return re.test(t); });
  }

  /* Parse ZIP central directory (no decompression here). */
  function parseZipCentralDirectory(buffer) {
    var bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (bytes.length > MAX_ZIP_BYTES) throw new Error('zip-too-large');
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var eocd = -1;
    for (var i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65536); i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('not-a-zip');
    var count = view.getUint16(eocd + 10, true);
    var offset = view.getUint32(eocd + 16, true);
    var entries = [], dec = new TextDecoder('utf-8');
    for (var n = 0; n < count; n++) {
      if (view.getUint32(offset, true) !== 0x02014b50) throw new Error('bad-zip');
      var method = view.getUint16(offset + 10, true);
      var compressedSize = view.getUint32(offset + 20, true);
      var size = view.getUint32(offset + 24, true);
      var nameLen = view.getUint16(offset + 28, true);
      var extraLen = view.getUint16(offset + 30, true);
      var commentLen = view.getUint16(offset + 32, true);
      var localHeaderOffset = view.getUint32(offset + 42, true);
      var name = dec.decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
      entries.push({ path: name, method: method, compressedSize: compressedSize, size: size, localHeaderOffset: localHeaderOffset });
      offset += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  /* Offset of entry data inside the zip bytes. */
  function entryDataRange(buffer, entry) {
    var bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var o = entry.localHeaderOffset;
    if (view.getUint32(o, true) !== 0x04034b50) throw new Error('bad-zip-entry');
    var nameLen = view.getUint16(o + 26, true);
    var extraLen = view.getUint16(o + 28, true);
    var start = o + 30 + nameLen + extraLen;
    return { start: start, end: start + entry.compressedSize };
  }

  /* Strip a single common top folder (typical builder export). */
  function stripCommonRoot(paths) {
    if (!paths.length) return paths;
    var first = paths[0].split('/')[0];
    var all = paths.every(function (p) { return p.split('/').length > 1 && p.split('/')[0] === first; });
    return all ? paths.map(function (p) { return p.slice(first.length + 1); }) : paths.slice();
  }

  var api = {
    BUILDERS: BUILDERS, STAGES: STAGES, MAX_ZIP_BYTES: MAX_ZIP_BYTES,
    builderById: builderById, buildBuilderPrompt: buildBuilderPrompt,
    isTextPath: isTextPath, validateEntryPath: validateEntryPath,
    validateEntries: validateEntries, scanForSecrets: scanForSecrets,
    parseZipCentralDirectory: parseZipCentralDirectory,
    entryDataRange: entryDataRange, stripCommonRoot: stripCommonRoot
  };
  if (typeof globalThis !== 'undefined') globalThis.BrowserAgentHybrid = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
