import test from 'node:test';
import assert from 'node:assert/strict';
import Logic from '../src/logic.js';

test('buildMessages enforces multi-source research checklist for research goals', () => {
  const research = Logic.buildMessages({
    goal: 'আর অন্য কোনো রিপো পাও কিনা রিসার্চ করে জানাও',
    snapshotText: '[1] link "repo"'
  });
  assert.match(research[0].content, /রিসার্চ নিয়ম/);
  assert.match(research[0].content, /৩–৫টি/);
  assert.match(research[1].content, /রিসার্চ চেকলিস্ট/);

  const simple = Logic.buildMessages({
    goal: 'এই পেজে দামটা খুঁজে বলো',
    snapshotText: '[1] button "Buy"'
  });
  assert.doesNotMatch(simple[1].content, /রিসার্চ চেকলিস্ট/);
});
