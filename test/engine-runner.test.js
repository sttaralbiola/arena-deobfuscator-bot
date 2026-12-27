'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ENGINE_INFO,
  SUPPORTED_EXTENSIONS,
  detectEngineCandidates,
  isLuraphPartialOutput,
  isSupportedExtension,
} = require('../src/engine-runner');

test('all configured recovery engines are exposed', () => {
  assert.deepEqual(
    Object.keys(ENGINE_INFO).sort(),
    ['hercules', 'ironveil', 'luast', 'luauvmp', 'luraph', 'wrd'],
  );
});

test('Lua, Luau, Luast and text attachments are accepted', () => {
  assert.deepEqual(SUPPORTED_EXTENSIONS, ['.lua', '.luau', '.lus', '.txt']);
  for (const filename of ['script.lua', 'module.luau', 'sample.lus', 'source.txt']) {
    assert.equal(isSupportedExtension(filename), true);
  }
  assert.equal(isSupportedExtension('payload.js'), false);
});

test('Hercules watermark is detected before fallback engines', () => {
  const candidates = detectEngineCandidates(
    Buffer.from('--[Obfuscated by Hercules v2.0.1]\\nlocal x = 1'),
    'sample.lua',
  );
  assert.equal(candidates[0], 'hercules');
  assert.ok(candidates.includes('luast'));
  assert.ok(candidates.includes('wrd'));
});

test('Luast version banner selects Luast automatically', () => {
  const candidates = detectEngineCandidates(
    Buffer.from('-- Luast v1.1.3\\nlocal state = {}'),
    'source.lua',
  );
  assert.equal(candidates[0], 'luast');
});

test('MoonVeil and IronVeil signatures are recognized', () => {
  const moonveil = detectEngineCandidates(
    Buffer.from('-- protected by MoonVeil v1.4.5\\nlocal payload = "abc"'),
    'sample.lua',
  );
  assert.equal(moonveil[0], 'luauvmp');

  const ironveilSource = '-- ironveil\\nlocal payload = "' +
    'A'.repeat(96) + '"\\nlocal hash = 123456 ~= 789012';
  const ironveil = detectEngineCandidates(Buffer.from(ironveilSource), 'sample.lua');
  assert.equal(ironveil[0], 'ironveil');
});

test('bannerless Lua uses conservative structural fallback engines', () => {
  assert.deepEqual(
    detectEngineCandidates(Buffer.from('local x = function() return 1 end'), 'plain.lua'),
    ['luast', 'luauvmp', 'wrd'],
  );
});

test('Luraph v15.2 and v14 banners select the Luraph engine', () => {
  const v15 = detectEngineCandidates(
    Buffer.from('-- This file was protected using Luraph Obfuscator v15.2 [https://lura.ph/]'),
    'sample.lua',
  );
  assert.equal(v15[0], 'luraph');

  const v14 = detectEngineCandidates(
    Buffer.from('-- This file was protected using Luraph Obfuscator v14.7 [https://lura.ph/]'),
    'sample.lua',
  );
  assert.equal(v14[0], 'luraph');
});

test('Luraph outputs with unresolved VM errors are rejected as partial', () => {
  const broken = [
    '-- Luraph runtime function (from the VM object, not part of the script: not lifted).',
    'local function luraph_runtime1(...)',
    '  error("Luraph runtime function, not devirtualized")',
    'end',
    'error("devirt: buffer.readu8 failed: unpack_from requires a buffer")',
  ].join('\n');
  assert.equal(isLuraphPartialOutput(broken), true);

  assert.equal(isLuraphPartialOutput(
    'local function run() return 42 end\nprint(run())',
  ), false);
});

test('Luraph devirtualizer failures in engine diagnostics are rejected', () => {
  assert.equal(isLuraphPartialOutput(
    'local value = nil',
    '[!] devirtualization failed: MemoryError: unable to allocate',
  ), true);
  assert.equal(isLuraphPartialOutput(
    'local value = nil',
    '[!] devirtualization produced no output; writing behaviour trace',
  ), true);
});

test('Prometheus banner selects the restored WeAreDevs engine', () => {
  const candidates = detectEngineCandidates(
    Buffer.from('-- Prometheus obfuscator output\nlocal payload = {}'),
    'sample.lua',
  );
  assert.equal(candidates[0], 'wrd');
});
