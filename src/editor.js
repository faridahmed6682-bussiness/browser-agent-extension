/* Lightweight local CodeMirror-style editor, file tree, diff engine,
 * and checkpoint/undo store. Zero dependencies, zero eval, zero CDN
 * (100% MV3-CSP-safe and fast on Galaxy A07). Every highlighted token
 * is mounted via textContent — never innerHTML. */
(function () {
  'use strict';

  var JS_KEYWORDS = /^(const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|try|catch|finally|throw|new|class|extends|import|export|from|default|async|await|true|false|null|undefined|typeof|instanceof|in|of|this|super|void|delete|yield)$/;
  var CSS_KEYWORDS = /^(display|position|color|background|border|margin|padding|font|flex|grid|width|height|top|left|right|bottom|gap|z-index|opacity|overflow|cursor|transition|transform|animation|content|box-sizing)$/;

  function detectLang(filePath) {
    var p = String(filePath || '').toLowerCase();
    if (/\.(m|c)?(j|t)sx?$/.test(p)) return 'js';
    if (/\.json$/.test(p)) return 'json';
    if (/\.css$/.test(p)) return 'css';
    if (/\.(html?|xml|svg)$/.test(p)) return 'html';
    if (/\.md$/.test(p)) return 'md';
    return 'plain';
  }

  /* Safe single-pass tokenizer returning [{ cls, text }]. */
  function highlightCode(code, lang) {
    var src = String(code == null ? '' : code);
    if (!src) return [];
    if (lang === 'plain') return [{ cls: '', text: src }];
    var tokens = [];
    var re;
    if (lang === 'html') {
      re = /(<!--[\s\S]*?-->|<\/?[A-Za-z][A-Za-z0-9-]*|\/?>|[A-Za-z-:]+(?==)|"(?:\\.|[^"])*"|'(?:\\.|[^'])*')/g;
    } else if (lang === 'css') {
      re = /(\/\*[\s\S]*?\*\/|"(?:\\.|[^"])*"|'(?:\\.|[^'])*'|[.#][A-Za-z_-][A-Za-z0-9_-]*|--[A-Za-z0-9-]+|#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|s|ms)?\b|[A-Za-z-]+(?=\s*:))/g;
    } else if (lang === 'json') {
      re = /("(?:\\.|[^"])*"\s*:|"(?:\\.|[^"])*"|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
    } else if (lang === 'md') {
      re = /(^#{1,6}\s.*$|`[^`\n]+`|\*\*[^*\n]+\*\*)/gm;
    } else {
      re = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|`(?:\\.|[^`])*`|"(?:\\.|[^"])*"|'(?:\\.|[^'])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][A-Za-z0-9_$]*\b)/g;
    }
    var last = 0;
    var m;
    while ((m = re.exec(src)) !== null) {
      if (m.index > last) tokens.push({ cls: '', text: src.slice(last, m.index) });
      var t = m[0];
      var cls = '';
      if (lang === 'html') {
        if (t.startsWith('<!--')) cls = 'cm-com';
        else if (t.startsWith('"') || t.startsWith("'")) cls = 'cm-str';
        else if (t.startsWith('<') || t === '>' || t === '/>') cls = 'cm-kw';
        else cls = 'cm-attr';
      } else if (lang === 'css') {
        if (t.startsWith('/*')) cls = 'cm-com';
        else if (t.startsWith('"') || t.startsWith("'")) cls = 'cm-str';
        else if (t.startsWith('.') || t.startsWith('#') && !/^#[0-9a-fA-F]{3,8}$/.test(t)) cls = 'cm-kw';
        else if (t.startsWith('--') || CSS_KEYWORDS.test(t) || /^[A-Za-z-]+$/.test(t)) cls = 'cm-attr';
        else cls = 'cm-num';
      } else if (lang === 'json') {
        if (t.endsWith(':') && t.startsWith('"')) cls = 'cm-attr';
        else if (t.startsWith('"')) cls = 'cm-str';
        else if (/^(true|false|null)$/.test(t)) cls = 'cm-kw';
        else cls = 'cm-num';
      } else if (lang === 'md') {
        if (t.startsWith('#')) cls = 'cm-kw';
        else if (t.startsWith('`')) cls = 'cm-str';
        else cls = 'cm-attr';
      } else {
        if (t.startsWith('//') || t.startsWith('/*')) cls = 'cm-com';
        else if (t.startsWith('"') || t.startsWith("'") || t.startsWith('`')) cls = 'cm-str';
        else if (/^\d/.test(t)) cls = 'cm-num';
        else if (JS_KEYWORDS.test(t)) cls = 'cm-kw';
      }
      tokens.push({ cls: cls, text: t });
      last = m.index + t.length;
    }
    if (last < src.length) tokens.push({ cls: '', text: src.slice(last) });
    return tokens;
  }

  /* Build sorted collapsible folder/file tree from flat file records. */
  function buildFileTree(files) {
    var root = { name: '', path: '', type: 'dir', children: Object.create(null) };
    var list = Array.isArray(files) ? files : [];
    for (var i = 0; i < list.length; i++) {
      var raw = typeof list[i] === 'string' ? list[i] : (list[i] && list[i].path);
      if (!raw) continue;
      var parts = String(raw).split('/').filter(Boolean);
      var node = root;
      var acc = '';
      for (var j = 0; j < parts.length; j++) {
        var name = parts[j];
        acc = acc ? (acc + '/' + name) : name;
        var isFile = j === parts.length - 1;
        if (!node.children[name]) {
          node.children[name] = {
            name: name,
            path: acc,
            type: isFile ? 'file' : 'dir',
            size: isFile && list[i] && list[i].size || 0,
            children: Object.create(null)
          };
        }
        node = node.children[name];
      }
    }
    function flatten(dirNode) {
      var arr = Object.keys(dirNode.children).map(function (k) { return dirNode.children[k]; });
      arr.sort(function (a, b) {
        if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      return arr.map(function (item) {
        if (item.type === 'dir') {
          return { name: item.name, path: item.path, type: 'dir', children: flatten(item) };
        }
        return { name: item.name, path: item.path, type: 'file', size: item.size };
      });
    }
    return flatten(root);
  }

  /* Bounded LCS-based line diff for the approval card (fast on A07). */
  function computeLineDiff(beforeText, afterText, cap) {
    var limit = Math.max(20, Math.min(400, cap || 200));
    var a = String(beforeText == null ? '' : beforeText).replace(/\r\n/g, '\n').split('\n');
    var b = String(afterText == null ? '' : afterText).replace(/\r\n/g, '\n').split('\n');
    if (a.length === 1 && a[0] === '' && b.length === 1 && b[0] === '') {
      return { lines: [], added: 0, deleted: 0, truncated: false };
    }
    /* Fast path for very large files: prefix/suffix trim + bounded replace. */
    var maxCell = 16000;
    var prefix = 0;
    while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
    var suffix = 0;
    while (suffix < a.length - prefix && suffix < b.length - prefix &&
      a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
    var midA = a.slice(prefix, a.length - suffix);
    var midB = b.slice(prefix, b.length - suffix);
    var out = [];
    var added = 0;
    var deleted = 0;
    if (prefix > 0) {
      var ctxStart = Math.max(0, prefix - 2);
      for (var p = ctxStart; p < prefix; p++) {
        out.push({ kind: 'ctx', text: ' ' + a[p] });
      }
    }
    if (midA.length * midB.length <= maxCell) {
      var m = midA.length;
      var n = midB.length;
      var dp = new Array(m + 1);
      for (var i = 0; i <= m; i++) dp[i] = new Uint16Array(n + 1);
      for (var i2 = m - 1; i2 >= 0; i2--) {
        for (var j2 = n - 1; j2 >= 0; j2--) {
          if (midA[i2] === midB[j2]) dp[i2][j2] = dp[i2 + 1][j2 + 1] + 1;
          else dp[i2][j2] = dp[i2 + 1][j2] >= dp[i2][j2 + 1] ? dp[i2 + 1][j2] : dp[i2][j2 + 1];
        }
      }
      var x = 0;
      var y = 0;
      while (x < m && y < n) {
        if (midA[x] === midB[y]) {
          out.push({ kind: 'ctx', text: ' ' + midA[x] });
          x++; y++;
        } else if (dp[x + 1][y] >= dp[x][y + 1]) {
          out.push({ kind: 'del', text: '-' + midA[x] });
          deleted++; x++;
        } else {
          out.push({ kind: 'add', text: '+' + midB[y] });
          added++; y++;
        }
      }
      while (x < m) { out.push({ kind: 'del', text: '-' + midA[x++] }); deleted++; }
      while (y < n) { out.push({ kind: 'add', text: '+' + midB[y++] }); added++; }
    } else {
      for (var d = 0; d < midA.length; d++) { out.push({ kind: 'del', text: '-' + midA[d] }); deleted++; }
      for (var ad = 0; ad < midB.length; ad++) { out.push({ kind: 'add', text: '+' + midB[ad] }); added++; }
    }
    if (suffix > 0) {
      var sufEnd = Math.min(suffix, 2);
      for (var s = 0; s < sufEnd; s++) {
        out.push({ kind: 'ctx', text: ' ' + a[a.length - suffix + s] });
      }
    }
    var truncated = out.length > limit;
    return { lines: out.slice(0, limit), added: added, deleted: deleted, truncated: truncated };
  }

  /* Bounded checkpoint/undo stack for file edits. */
  function createCheckpointStore(cap) {
    var maxItems = Math.max(3, Math.min(30, cap || 15));
    var items = [];
    return {
      push: function (entry) {
        if (!entry || typeof entry.filePath !== 'string') return null;
        var snap = {
          id: 'cp-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
          label: String(entry.label || 'চেকপয়েন্ট').slice(0, 80),
          filePath: entry.filePath,
          content: String(entry.content == null ? '' : entry.content),
          at: entry.at || Date.now()
        };
        items.unshift(snap);
        if (items.length > maxItems) items = items.slice(0, maxItems);
        return snap;
      },
      undo: function () {
        return items.length ? items.shift() : null;
      },
      restore: function (id) {
        var idx = items.findIndex(function (x) { return x.id === id; });
        if (idx === -1) return null;
        var snap = items[idx];
        items = items.slice(idx + 1);
        return snap;
      },
      list: function () { return items.slice(); },
      clear: function () { items = []; }
    };
  }

  /* Mount interactive MV3-CSP-safe CodeMirror-style editor inside container. */
  function mountCodeEditor(container, opts) {
    opts = opts || {};
    container.textContent = '';
    var wrap = document.createElement('div');
    wrap.className = 'cm-editor';

    var gutter = document.createElement('div');
    gutter.className = 'cm-gutter';
    gutter.setAttribute('aria-hidden', 'true');

    var stage = document.createElement('div');
    stage.className = 'cm-stage';

    var pre = document.createElement('pre');
    pre.className = 'cm-highlight';
    pre.setAttribute('aria-hidden', 'true');

    var ta = document.createElement('textarea');
    ta.className = 'cm-input';
    ta.setAttribute('aria-label', opts.ariaLabel || 'কোড এডিটর');
    ta.spellcheck = false;
    ta.autocomplete = 'off';
    ta.autocapitalize = 'off';
    ta.wrap = 'off';

    stage.appendChild(pre);
    stage.appendChild(ta);
    wrap.appendChild(gutter);
    wrap.appendChild(stage);
    container.appendChild(wrap);

    var lang = opts.lang || 'plain';
    var undoStack = [''];
    var redoStack = [];
    var MAX_UNDO = 40;
    var suppressRecord = false;
    var onChange = typeof opts.onChange === 'function' ? opts.onChange : null;

    function renderHighlight(value) {
      var lines = value.split('\n');
      gutter.textContent = lines.map(function (_, i) { return String(i + 1); }).join('\n');
      pre.textContent = '';
      var tokens = highlightCode(value, lang);
      var frag = document.createDocumentFragment();
      for (var i = 0; i < tokens.length; i++) {
        var tk = tokens[i];
        if (!tk.cls) {
          frag.appendChild(document.createTextNode(tk.text));
        } else {
          var span = document.createElement('span');
          span.className = tk.cls;
          span.textContent = tk.text;
          frag.appendChild(span);
        }
      }
      if (value.endsWith('\n')) frag.appendChild(document.createTextNode(' '));
      pre.appendChild(frag);
    }
    function syncScroll() {
      pre.scrollTop = ta.scrollTop;
      pre.scrollLeft = ta.scrollLeft;
      gutter.scrollTop = ta.scrollTop;
    }
    function recordUndo(val) {
      if (suppressRecord) return;
      if (undoStack[undoStack.length - 1] === val) return;
      undoStack.push(val);
      if (undoStack.length > MAX_UNDO) undoStack.shift();
      redoStack = [];
    }
    function applyValue(val, record) {
      suppressRecord = !record;
      ta.value = String(val == null ? '' : val);
      renderHighlight(ta.value);
      syncScroll();
      suppressRecord = false;
    }

    ta.addEventListener('input', function () {
      recordUndo(ta.value);
      renderHighlight(ta.value);
      if (onChange) onChange(ta.value);
    });
    ta.addEventListener('scroll', syncScroll);
    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Tab') {
        e.preventDefault();
        var s = ta.selectionStart;
        var en = ta.selectionEnd;
        var v = ta.value;
        ta.value = v.slice(0, s) + '  ' + v.slice(en);
        ta.selectionStart = ta.selectionEnd = s + 2;
        recordUndo(ta.value);
        renderHighlight(ta.value);
        if (onChange) onChange(ta.value);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (undoStack.length > 1) {
          e.preventDefault();
          editor.undo();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        if (redoStack.length) {
          e.preventDefault();
          editor.redo();
        }
      }
    });

    var editor = {
      getValue: function () { return ta.value; },
      setValue: function (val, keepHistory) {
        var next = String(val == null ? '' : val);
        if (keepHistory) {
          recordUndo(next);
          applyValue(next, true);
        } else {
          undoStack = [next];
          redoStack = [];
          applyValue(next, false);
        }
      },
      setLanguage: function (nextLang) {
        lang = nextLang || 'plain';
        renderHighlight(ta.value);
      },
      setReadOnly: function (ro) { ta.readOnly = !!ro; },
      canUndo: function () { return undoStack.length > 1; },
      canRedo: function () { return redoStack.length > 0; },
      undo: function () {
        if (undoStack.length <= 1) return false;
        redoStack.push(undoStack.pop());
        applyValue(undoStack[undoStack.length - 1], false);
        if (onChange) onChange(ta.value);
        return true;
      },
      redo: function () {
        if (!redoStack.length) return false;
        var next = redoStack.pop();
        undoStack.push(next);
        applyValue(next, false);
        if (onChange) onChange(ta.value);
        return true;
      },
      focus: function () { ta.focus(); },
      destroy: function () { container.textContent = ''; }
    };
    if (opts.value) editor.setValue(opts.value, false);
    else renderHighlight('');
    return editor;
  }

  var api = {
    detectLang: detectLang,
    highlightCode: highlightCode,
    buildFileTree: buildFileTree,
    computeLineDiff: computeLineDiff,
    createCheckpointStore: createCheckpointStore,
    mountCodeEditor: mountCodeEditor
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof globalThis !== 'undefined') globalThis.BrowserAgentEditor = api;
})();
