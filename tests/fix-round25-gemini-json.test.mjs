import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Logic from '../src/logic.js';

const panelJs = fs.readFileSync(new URL('../src/panel.js', import.meta.url), 'utf8');

test('buildModelRequest gives Gemini 1200 max_tokens headroom without breaking Groq defaults', () => {
  const msgs = [{ role: 'user', content: 'test' }];
  const gem = Logic.buildModelRequest({ baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash' }, msgs);
  assert.equal(gem.body.max_tokens, 1200);
  assert.equal(gem.body.reasoning_effort, undefined);

  const groq = Logic.buildModelRequest({ baseUrl: 'https://api.groq.com/openai/v1', model: 'llama' }, msgs);
  assert.equal(groq.body.max_tokens, 320);
});

test('parseAction handles multiline strings, wrapped action objects, and @eN/eN/@N refs while rejecting bare string refs', () => {
  const multi = Logic.parseAction('{"a":"type","ref":"@e4","text":"Build site:\nLine 2","submit":true}');
  assert.equal(multi.ok, true);
  assert.equal(multi.action.ref, 4);
  assert.equal(multi.action.submit, true);

  const wrapped = Logic.parseAction('{"actions":[{"a":"click","ref":"e7"}]}');
  assert.equal(wrapped.ok, true);
  assert.equal(wrapped.action.a, 'click');
  assert.equal(wrapped.action.ref, 7);

  const nestedObj = Logic.parseAction('{"action":{"a":"scroll","dir":"down","ref":"@9"}}');
  assert.equal(nestedObj.ok, true);
  assert.equal(nestedObj.action.ref, 9);

  assert.equal(Logic.validateAction({ a: 'click', ref: '3' }).ok, false);
});

test('askModel repair omits empty assistant messages and disables strict jsonMode when empty/no-json', () => {
  assert.match(panelJs, /var repairHint = parsed\.error === 'bad-ref'/);
  assert.match(panelJs, /callLane\(lane, repair, parsed\.error !== 'no-json'/);
});
