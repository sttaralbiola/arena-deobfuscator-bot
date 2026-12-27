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
  hercules: 60_000,
});
const MAX_LOG_BYTES = 12 * 1024;

const SUPPORTED_EXTENSIONS = Object.freeze(['.lua', '.luau', '.lus', '.txt']);

const ENGINE_INFO = Object.freeze({
  wrd: {
    label: 'WeAreDevs / Prometheus',
    type: 'Static parser and VM lifter',
    caveat: 'Supports compatible WeAreDevs and Prometheus source wrappers. Unrecognized variants are rejected.',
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

  if (/ironveil/i.test(head) &&
      /[A-Za-z0-9+/]{80,}={0,2}/.test(head) &&
      /~=\s*\d{5,12}/.test(head)) {
    add('ironveil');
  }

  if (/prometheus/i.test(firstLines) || /--!prom-line-map\b/i.test(head)) {
    add('wrd');
  }

  // These two engines have their own conservative structural checks and are
  // also used as fallbacks when a wrapper has had its banner removed.
  add('wrd');
  add('luast');
  add('luauvmp');
  return found;
}

function appendLimited(current, chunk) {
  if (current.length >= MAX_LOG_BYTES) return current;
  return current + chunk.toString('utf8').slice(0, MAX_LOG_BYTES - current.length);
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
      child.kill('SIGKILL');
      finish(new EngineError('TIMEOUT', options.engine));
    }, options.timeoutMs || ENGINE_TIMEOUT_MS);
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
  if (/WeAreDevs deobfuscation failed/i.test(detail)) return 'UNSUPPORTED_FORMAT';
  if (/Input does not contain a PSU payload/i.test(detail)) return 'UNSUPPORTED_FORMAT';
  return 'ENGINE_REJECTED';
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
        '--mode', 'decompiled', '--timeout', '30',
      ], { ...common, cwd: root, timeoutMs: ENGINE_TIMEOUTS_MS.hercules });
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
  isSupportedExtension,
  runAutoEngine,
  runEngine,
};