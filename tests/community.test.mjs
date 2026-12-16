import test from 'node:test';
import assert from 'node:assert/strict';

test('Release gate negative control', () => {
  assert.fail('Intentional failure to verify the repository rules. Do not merge this revision.');
});
