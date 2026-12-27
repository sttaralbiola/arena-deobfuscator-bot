'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ENGINE_INFO, MAX_INPUT_BYTES } = require('../src/engine-runner');

test('only the curated non-Luraph engines are exposed', () => {
  assert.deepEqual(Object.keys(ENGINE_INFO).sort(), ['ironveil', 'luauvmp', 'wrd']);
});

test('input cap is bounded', () => {
  assert.equal(MAX_INPUT_BYTES, 2 * 1024 * 1024);
});
