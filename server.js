'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const HOST = '0.0.0.0';
const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const SRC_DIR = path.join(ROOT, 'src');
const ASSETS_DIR = path.join(ROOT, 'assets');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

// In-browser WebExtension API shim used ONLY when previewing src/panel.html
// over HTTP outside an extension runtime. Keeps src/ and dist/* untouched.
const EXT_SHIM_JS = `'use strict';
(function () {
  if (globalThis.browser || (globalThis.chrome && globalThis.chrome.storage && globalThis.chrome.storage.local)) {
    return;
  }

  var PREFIX = 'ba_ext_preview:';
  var memStore = Object.create(null);

  function readKey(key) {
    try {
      var raw = globalThis.localStorage.getItem(PREFIX + key);
      return raw === null ? undefined : JSON.parse(raw);
    } catch (e) {
      return memStore[key];
    }
  }

  function writeKey(key, value) {
    memStore[key] = value;
    try {
      globalThis.localStorage.setItem(PREFIX + key, JSON.stringify(value));
    } catch (e) {
      /* fallback to in-memory store */
    }
  }

  function readAllKeys() {
    var out = {};
    for (var k in memStore) {
      if (Object.prototype.hasOwnProperty.call(memStore, k)) out[k] = memStore[k];
    }
    try {
      for (var i = 0; i < globalThis.localStorage.length; i++) {
        var lk = globalThis.localStorage.key(i);
        if (lk && lk.indexOf(PREFIX) === 0) {
          var key = lk.slice(PREFIX.length);
          var val = readKey(key);
          if (val !== undefined) out[key] = val;
        }
      }
    } catch (e) {}
    return out;
  }

  var panelUrl = globalThis.location.origin + '/panel.html';

  var api = {
    runtime: {
      id: 'browser-agent-preview',
      lastError: null,
      getURL: function (p) {
        return globalThis.location.origin + '/' + String(p || '').replace(/^\\/+/, '');
      },
      sendMessage: function (msg) {
        if (msg && msg.type === 'get-source-tab') {
          return Promise.resolve({ ok: true, captured: null, activatedIds: [] });
        }
        return Promise.resolve({ ok: false });
      },
      onMessage: { addListener: function () {} }
    },
    storage: {
      local: {
        get: function (keys) {
          if (keys == null) return Promise.resolve(readAllKeys());
          var list = Array.isArray(keys) ? keys : (typeof keys === 'string' ? [keys] : Object.keys(keys));
          var res = {};
          for (var i = 0; i < list.length; i++) {
            var k = list[i];
            var v = readKey(k);
            if (v !== undefined) res[k] = v;
            else if (typeof keys === 'object' && !Array.isArray(keys) && Object.prototype.hasOwnProperty.call(keys, k)) {
              res[k] = keys[k];
            }
          }
          return Promise.resolve(res);
        },
        set: function (obj, cb) {
          api.runtime.lastError = null;
          if (obj && typeof obj === 'object') {
            var keys = Object.keys(obj);
            for (var i = 0; i < keys.length; i++) {
              writeKey(keys[i], obj[keys[i]]);
            }
          }
          if (typeof cb === 'function') {
            cb();
            return undefined;
          }
          return Promise.resolve();
        }
      }
    },
    tabs: {
      getCurrent: function () {
        return Promise.resolve({ id: 1, url: panelUrl, title: document.title });
      },
      query: function (queryInfo) {
        if (queryInfo && queryInfo.url === panelUrl) {
          return Promise.resolve([{ id: 1, url: panelUrl, title: document.title }]);
        }
        return Promise.resolve([]);
      },
      get: function () {
        return Promise.resolve(null);
      },
      create: function () {
        return Promise.resolve({ id: 1, url: panelUrl });
      },
      update: function () {
        return Promise.resolve({ id: 1, url: panelUrl });
      },
      goBack: function () {
        return Promise.resolve();
      },
      sendMessage: function () {
        return Promise.reject(new Error('Receiving end does not exist'));
      }
    },
    scripting: {
      executeScript: function () {
        return Promise.reject(new Error('Browser extension scripting API unavailable in web preview'));
      }
    },
    permissions: {
      contains: function () { return Promise.resolve(true); },
      request: function () { return Promise.resolve(true); }
    }
  };

  globalThis.browser = api;
})();
`;

function safeResolve(baseDir, relPath) {
  const normalized = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
  const resolved = path.resolve(baseDir, normalized);
  if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolved;
}

function serveFile(res, filePath) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(err.code === 'ENOENT' ? 404 : 500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(err.code === 'ENOENT' ? 'Not Found' : 'Internal Server Error');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

function servePanelHtml(res) {
  const panelPath = path.join(SRC_DIR, 'panel.html');
  fs.readFile(panelPath, 'utf8', (err, html) => {
    if (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Internal Server Error');
      return;
    }
    const injected = html.replace(
      '<script src="logic.js"></script>',
      '<script src="/ext-shim.js"></script>\n<script src="logic.js"></script>'
    );
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
    });
    res.end(injected);
  });
}

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  let pathname;
  try {
    pathname = decodeURIComponent(reqUrl.pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  if (pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'ok' }));
    return;
  }

  if (pathname === '/' || pathname === '/panel.html') {
    servePanelHtml(res);
    return;
  }

  if (pathname === '/ext-shim.js') {
    res.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-cache',
    });
    res.end(EXT_SHIM_JS);
    return;
  }

  if (pathname === '/favicon.ico') {
    serveFile(res, path.join(ASSETS_DIR, 'icon-32.png'));
    return;
  }

  if (pathname.startsWith('/assets/')) {
    const file = safeResolve(ASSETS_DIR, pathname.slice('/assets/'.length));
    if (!file) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }
    serveFile(res, file);
    return;
  }

  if (pathname.startsWith('/icons/')) {
    const file = safeResolve(ASSETS_DIR, pathname.slice('/icons/'.length));
    if (!file) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }
    serveFile(res, file);
    return;
  }

  const srcFile = safeResolve(SRC_DIR, pathname.replace(/^\/+/, ''));
  if (!srcFile) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }
  serveFile(res, srcFile);
});

server.listen(PORT, HOST, () => {
  console.log(`Browser Agent preview server listening on http://${HOST}:${PORT}`);
});
