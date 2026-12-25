import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const HY = require('../src/hybrid-builder.js');

test('builders ranked with export info', () => {
  assert.equal(HY.BUILDERS[0].id, 'aistudio');
  assert.ok(HY.BUILDERS.every(b => b.url.startsWith('https://')));
});
test('prompt from Bengali goal', () => {
  const p = HY.buildBuilderPrompt('দোকানের ওয়েবসাইট');
  assert.match(p, /দোকানের/); assert.match(p, /Mobile-first/);
  assert.equal(HY.buildBuilderPrompt(''), '');
});
test('zip entry validation blocks dangerous paths', () => {
  for (const p of ['../x.js', '/etc/passwd', '.env', 'a/.env.local', '.github/workflows/ci.yml', 'node_modules/x.js', 'key.pem', 'a\\b.js'])
    assert.notEqual(HY.validateEntryPath(p), '', p);
  assert.equal(HY.validateEntryPath('src/App.tsx'), '');
  assert.equal(HY.validateEntryPath('.env.example'), '');
});
test('validateEntries caps and duplicates', () => {
  const r = HY.validateEntries([{path:'a.js',size:10},{path:'A.js',size:10}]);
  assert.equal(r.ok, false);
});
test('secret scan', () => {
  assert.equal(HY.scanForSecrets('key='+'sk-'+'12345678901234567890abcd'), true);
  assert.equal(HY.scanForSecrets('hello world'), false);
});
test('strip common root', () => {
  assert.deepEqual(HY.stripCommonRoot(['app/a.js','app/b/c.js']), ['a.js','b/c.js']);
  assert.deepEqual(HY.stripCommonRoot(['a.js','b.js']), ['a.js','b.js']);
});
test('parse stored zip roundtrip', async () => {
  // build minimal stored zip
  const name = Buffer.from('app/index.html'), data = Buffer.from('<h1>hi</h1>');
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50,0); local.writeUInt16LE(name.length,26);
  const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50,0);
  central.writeUInt32LE(data.length,20); central.writeUInt32LE(data.length,24);
  central.writeUInt16LE(name.length,28);
  const cdOffset = 30+name.length+data.length;
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50,0);
  eocd.writeUInt16LE(1,10); eocd.writeUInt32LE(cdOffset,16);
  const zip = Buffer.concat([local,name,data,central,name,eocd]);
  const entries = HY.parseZipCentralDirectory(new Uint8Array(zip));
  assert.equal(entries[0].path,'app/index.html');
  const range = HY.entryDataRange(new Uint8Array(zip), entries[0]);
  assert.equal(zip.subarray(range.start,range.end).toString(),'<h1>hi</h1>');
});
test('panel wiring present, no auto-submit', () => {
  const panel = fs.readFileSync(new URL('../src/panel.js', import.meta.url),'utf8');
  const html = fs.readFileSync(new URL('../src/panel.html', import.meta.url),'utf8');
  assert.match(html,/hybrid-builder/); assert.match(panel,/mountHybrid/);
  assert.doesNotMatch(panel,/hybrid.*\.click\(\)/);
});
test('secret scan extended + npmrc blocked', () => {
  for (const t of ['//r/:_authToken=abc','sk_'+'live_1234567890abcdef','gho_'+'12345678901234567890','postgres://u:p@host/db','api_key = "123456789012"'])
    assert.equal(HY.scanForSecrets(t), true, t);
  assert.notEqual(HY.validateEntryPath('.npmrc'), '');
  assert.notEqual(HY.validateEntryPath('a\u202eb.js'), '');
});
test('secret files extended', () => {
  for (const f of ['.yarnrc.yml','auth.json','.docker/config.json','.netrc','id_rsa'])
    assert.notEqual(HY.validateEntryPath(f), '', f);
  for (const t of ['npmAuthToken: abcdefghijklmnop','whsec_1234567890abcdef','Authorization: Bea'+'rer abcdefghijklmnop'])
    assert.equal(HY.scanForSecrets(t), true, t);
});
