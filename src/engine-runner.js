'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');

const APP_ROOT = path.resolve(__dirname, '..');
const ENGINE_ROOT = path.join(APP_ROOT, 'engines');
const ENGINE_TIMEOUTS_MS = Object.freeze({
  wrd: 90_000,
  ironveil: 60_000,
  luauvmp: 120_000,
  luast: 120_000,
  hercules: 90_000,
  luraph: 480_000,
});
const MAX_LOG_BYTES = 12 * 1024;

const SUPPORTED_EXTENSIONS = Object.freeze(['.lua', '.luau', '.lus', '.txt']);

const ENGINE_INFO = Object.freeze({
  wrd: {
    label: 'WeAreDevs / Prometheus',
    type: 'Static Lua/Luau parser and VM lifter',
    caveat: 'Supports compatible WeAreDevs and Prometheus wrappers. The upstream 06-proxy pass is absent in the pinned source, so that optional pass is skipped by the compatibility patch.',
  },
  ironveil: {
    label: 'IronVeil V1',
    type: 'Static bytecode decoder',
    caveat: 'Targets IronVeil V1 only. Other versions and modified wrappers may not be supported.',
  },
  luauvmp: {
    label: 'MoonVeil V1.4.5',
    type: 'Static Luau VM analyzer',
    caveat: 'Experimental recovery. Unknown instructions may remain and output can be incomplete.',
  },
  luast: {
    label: 'Luast V1.0.x / V1.1.3 Level 1',
    type: 'Static parser and control-flow recovery',
    caveat: 'Supports tested Level 1 variants only. Luast Level 2 source recovery is not currently supported.',
  },
  hercules: {
    label: 'Hercules',
    type: 'Static VM and Lua 5.4 bytecode decompiler',
    caveat: 'Supports VM and BytecodeEncoder payloads. Source-only Hercules presets are not recoverable.',
  },
  luraph: {
    label: 'Luraph v15.0–v15.2',
    type: 'Offline Luau sandbox tracer and VM bytecode lifter',
    caveat: 'Targets Luraph v15.0–v15.2. Luraph v14.7–v14.9 support is experimental. Game-locked, modified, or very large inputs may produce incomplete recovery or time out.',
  },
});

class EngineError extends Error {
  constructor(code, engine, message = code) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
    this.engine = engine || null;
  }
}

function isSupportedExtension(filename) {
  return SUPPORTED_EXTENSIONS.includes(path.extname(String(filename || '')).toLowerCase());
}

function detectEngineCandidates(sample, filename = 'input.lua') {
  const text = Buffer.isBuffer(sample) ? sample.toString('latin1') : String(sample || '');
  const head = text.slice(0, 512 * 1024);
  const firstLines = head.split(/\r?\n/).slice(0, 8).join('\n');
  const found = [];

  const add = (key) => {
    if (ENGINE_INFO[key] && !found.includes(key)) found.push(key);
  };

  const luraphHeader = /This file was protected using Luraph Obfuscator v1[45](?:\.\d+)?/i.test(head.slice(0, 2048));
  const luraphPrefix = head.slice(0, 128 * 1024);
  const luraphVmShape = /return\s+setmetatable\(\{/i.test(luraphPrefix) &&
    (/\[\d+\]=(?:bit32|buffer|string|table|math)\.\w+/.test(luraphPrefix) ||
     /\bLPH_(?:ENCSTR|ENCFUNC|CRASH)\b/.test(luraphPrefix));
  if (luraphHeader || luraphVmShape) add('luraph');

  if (/^\s*--[^\r\n]*\bluast\s+v?1\.\d+(?:\.\d+)?/im.test(firstLines) ||
      path.extname(String(filename || '')).toLowerCase() === '.lus') {
    add('luast');
  }

  if (/Hercules[\s\S]{0,120}Obfuscated by|Obfuscated by Hercules/i.test(head.slice(0, 4096)) ||
      /WrapState\s*\(\s*BcToState\s*\(/.test(head) ||
      /tonumber\s*\(\s*e\s*:\s*sub\s*\(/.test(head)) {
    add('hercules');
  }

  if (/moon\s*veil/i.test(head) || /MoonVeil\s+v?1\.4\.5/i.test(firstLines)) {
    add('luauvmp');
  }

  if (/prometheus/i.test(firstLines) || /--!prom-line-map\b/i.test(head)) {
    add('wrd');
  }

  if (/ironveil/i.test(head) &&
      /[A-Za-z0-9+/]{80,}={0,2}/.test(head) &&
      /~=\s*\d{5,12}/.test(head)) {
    add('ironveil');
  }

  // Luast and MoonVeil are the conservative fallbacks when a wrapper banner
  // has been removed.
  add('luast');
  add('luauvmp');
  add('wrd');
  return found;
}

function appendLimited(current, chunk) {
  if (current.length >= MAX_LOG_BYTES) return current;
  return current + chunk.toString('utf8').slice(0, MAX_LOG_BYTES - current.length);
}

function killProcessTree(child) {
  if (!child) return;
  if (process.platform === 'linux' && child.pid) {
    try { process.kill(-child.pid, 'SIGKILL'); return; } catch {}
  }
  try { child.kill('SIGKILL'); } catch {}
}

function runProcess(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    let child;
    let settled = false;
    let stdout = '';
    let stderr = '';
    let timer;

    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
      } else {
        resolve({ stdout, stderr, ...result });
      }
    };

    try {
      child = spawn(command, args, {
        cwd: options.cwd,
        env: options.env || process.env,
        shell: false,
        detached: process.platform === 'linux',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      finish(new EngineError('ENGINE_START_FAILED', options.engine));
      return;
    }

    child.stdout.on('data', (chunk) => { stdout = appendLimited(stdout, chunk); });
    child.stderr.on('data', (chunk) => { stderr = appendLimited(stderr, chunk); });

    timer = setTimeout(() => {
      killProcessTree(child);
      finish(new EngineError('TIMEOUT', options.engine));
    }, options.timeoutMs || 60_000);
    timer.unref?.();

    child.once('error', () => finish(new EngineError('ENGINE_START_FAILED', options.engine)));
    child.once('close', (code) => {
      if (code === 0) finish(null, { exitCode: 0 });
      else finish(new EngineError('ENGINE_FAILED', options.engine));
    });
  });
}

function classifyFailure(engine, error) {
  if (error instanceof EngineError && error.code !== 'ENGINE_FAILED') return error.code;
  if (error?.code === 'TIMEOUT') return 'TIMEOUT';
  if (error?.code === 'ENGINE_START_FAILED') return 'ENGINE_NOT_AVAILABLE';

  const detail = String(error?.stderr || '') + '\n' + String(error?.stdout || '');
  if (/LUAST_V1:ERROR=PARTIAL/i.test(detail)) return 'PARTIAL_RECOVERY';
  if (/not a Hercules-obfuscated|watermark detected but no VM|no VM or BytecodeEncoder payload/i.test(detail)) {
    return 'UNSUPPORTED_FORMAT';
  }
  if (/incomplete VM specification|no base64 payload found|unsupported bytecode reader/i.test(detail)) {
    return 'UNSUPPORTED_FORMAT';
  }
  if (/Input does not contain a PSU payload|WeAreDevs deobfuscation failed/i.test(detail)) return 'UNSUPPORTED_FORMAT';
  if (/luau(?:-ast)? not found|Python not found|No module named|prlimit: not found/i.test(detail)) return 'ENGINE_NOT_AVAILABLE';
  if (/not valid Luau|AST parse failed|no Luraph VM|unknown obfuscator/i.test(detail)) return 'UNSUPPORTED_FORMAT';
  if (/Trace failed|no result for|devirtualiz(?:e|ation).*failed/i.test(detail)) return 'ENGINE_REJECTED';
  return 'ENGINE_REJECTED';
}

function isLuraphPartialOutput(output, diagnostics = '') {
  const combined = String(diagnostics || '') + '\n' + String(output || '');

  // The upstream Luraph CLI can exit successfully and leave a .devirt file
  // even after its Python lifter failed. Never treat those files as source.
  if (/(?:^|\n)\[!\]\s*devirtualization failed:/i.test(combined)) return true;
  if (/(?:^|\n)\[!\]\s*devirtualization produced no output/i.test(combined)) return true;
  if (/error\s*\(\s*["']devirt:/i.test(output)) return true;
  if (/\bdevirt:\s*(?:buffer\.readu8 failed|index nil|call of unknown VM function)/i.test(combined)) return true;
  if (/unpack_from requires a buffer of at least \d+ bytes/i.test(combined)) return true;

  return false;
}

async function validateOutput(outputPath, engine) {
  let stat;
  try {
    stat = await fs.stat(outputPath);
  } catch {
    throw new EngineError('NO_OUTPUT', engine);
  }
  if (!stat.isFile() || stat.size <= 0) throw new EngineError('NO_OUTPUT', engine);
  return stat.size;
}

async function runEngine({ engine, inputPath, filename, workDir }) {
  const info = ENGINE_INFO[engine];
  if (!info) throw new EngineError('UNKNOWN_ENGINE', engine);
  if (!inputPath || !workDir) throw new EngineError('INVALID_JOB', engine);
  if (!isSupportedExtension(filename)) throw new EngineError('UNSUPPORTED_EXTENSION', engine);

  const outputPath = path.join(workDir, 'result-' + engine + '.lua');
  const common = { engine };
  let diagnostics = null;

  try {
    if (engine === 'wrd') {
      const root = path.join(ENGINE_ROOT, 'WeAreDevs-Deobfuscator');
      await runProcess(process.execPath, [
        path.join(root, 'bot-adapter.js'), inputPath, outputPath,
      ], { ...common, cwd: root, timeoutMs: ENGINE_TIMEOUTS_MS.wrd });
    } else if (engine === 'ironveil') {
      const root = path.join(ENGINE_ROOT, 'IronveilV1', 'deobfuscator');
      await runProcess(process.execPath, [
        path.join(root, 'index.js'), inputPath, outputPath,
      ], { ...common, cwd: root, timeoutMs: ENGINE_TIMEOUTS_MS.ironveil });
    } else if (engine === 'luauvmp') {
      const root = path.join(ENGINE_ROOT, 'LuauVMP');
      const outputBase = path.join(workDir, 'moonveil-result');
      await runProcess(process.env.PYTHON || 'python3', [
        '-m', 'luauvmp', 'deobf', inputPath, '-o', outputBase,
      ], {
        ...common,
        cwd: root,
        timeoutMs: ENGINE_TIMEOUTS_MS.luauvmp,
        env: { ...process.env, PYTHONPATH: root, PYTHONDONTWRITEBYTECODE: '1' },
      });
      const vmpOutput = outputBase + '.deobf.lua';
      await fs.rename(vmpOutput, outputPath);
      try {
        const diagnosticsPath = outputBase + '.diagnostics.json';
        const stat = await fs.stat(diagnosticsPath);
        if (stat.isFile() && stat.size <= 32 * 1024) diagnostics = await fs.readFile(diagnosticsPath);
      } catch { diagnostics = null; }
    } else if (engine === 'luast') {
      const root = path.join(ENGINE_ROOT, 'Luast', 'deobfuscator');
      await runProcess(process.env.PYTHON || 'python3', [
        path.join(root, 'bot_adapter.py'), inputPath, outputPath,
      ], {
        ...common,
        cwd: root,
        timeoutMs: ENGINE_TIMEOUTS_MS.luast,
        env: {
          ...process.env,
          PYTHONPATH: root,
          PYTHONDONTWRITEBYTECODE: '1',
          LUAST_MAX_INPUT_BYTES: '67108864',
        },
      });
    } else if (engine === 'hercules') {
      const root = path.join(ENGINE_ROOT, 'Hercules', 'hercules');
      await runProcess(process.env.PYTHON || 'python3', [
        path.join(root, 'deobfhercules.py'), inputPath, outputPath,
        '--mode', 'decompiled', '--timeout', '80',
      ], { ...common, cwd: root, timeoutMs: ENGINE_TIMEOUTS_MS.hercules });
    } else if (engine === 'luraph') {
      const root = path.join(ENGINE_ROOT, 'Luraph-Deobfuscator');
      const heapMbRaw = Number.parseInt(process.env.LURAPH_NODE_HEAP_MB || '192', 10);
      const heapMb = Number.isInteger(heapMbRaw) && heapMbRaw >= 96 && heapMbRaw <= 512
        ? heapMbRaw
        : 192;
      const engineArgs = [
        `--max-old-space-size=${heapMb}`,
        path.join(root, 'deob.js'), inputPath, '-o', outputPath,
        '--timeout', '180', '--budget', '90', '--max-runs', '4', '--devirt-rounds', '80',
      ];
      const processResult = await runProcess(process.execPath, engineArgs, {
        ...common,
        cwd: root,
        timeoutMs: ENGINE_TIMEOUTS_MS.luraph,
        env: {
          ...process.env,
          LURAPH_LUAU_MEM_KB: process.env.LURAPH_LUAU_MEM_KB || '393216',
          LURAPH_PYTHON_MEM_KB: process.env.LURAPH_PYTHON_MEM_KB || '1048576',
        },
      });
      let recovered = '';
      try {
        recovered = await fs.readFile(outputPath, 'utf8');
      } catch {
        throw new EngineError('NO_OUTPUT', engine);
      }
      if (isLuraphPartialOutput(
        recovered,
        processResult.stderr + '\n' + processResult.stdout,
      )) {
        throw new EngineError(
          'PARTIAL_RECOVERY',
          engine,
          'Luraph produced unresolved VM operations or a failed devirtualization trace',
        );
      }
    }

    const outputBytes = await validateOutput(outputPath, engine);
    return {
      engine: info.label,
      engineKey: engine,
      caveat: info.caveat,
      outputName: 'deobfuscated.lua',
      outputPath,
      outputBytes,
      diagnostics,
    };
  } catch (error) {
    await fs.rm(outputPath, { force: true }).catch(() => {});
    if (error instanceof EngineError && error.code !== 'ENGINE_FAILED') throw error;
    throw new EngineError(classifyFailure(engine, error), engine);
  }
}

async function readDetectionSample(inputPath) {
  const handle = await fs.open(inputPath, 'r');
  try {
    const sample = Buffer.alloc(512 * 1024);
    const { bytesRead } = await handle.read(sample, 0, sample.length, 0);
    return sample.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function runAutoEngine({ inputPath, filename, workDir }) {
  const sample = await readDetectionSample(inputPath);
  const candidates = detectEngineCandidates(sample, filename);
  const attempts = [];

  for (const engine of candidates) {
    try {
      const result = await runEngine({ engine, inputPath, filename, workDir });
      return { ...result, detectedAutomatically: true, attempts };
    } catch (error) {
      attempts.push({
        engine,
        label: ENGINE_INFO[engine].label,
        reason: classifyFailure(engine, error),
      });
    }
  }

  const error = new EngineError('NO_COMPATIBLE_ENGINE', null);
  error.attempts = attempts;
  throw error;
}

module.exports = {
  ENGINE_INFO,
  SUPPORTED_EXTENSIONS,
  detectEngineCandidates,
  isLuraphPartialOutput,
  isSupportedExtension,
  runAutoEngine,
  runEngine,
};