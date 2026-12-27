'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');

const APP_ROOT = path.resolve(__dirname, '..');
const ENGINE_ROOT = path.join(APP_ROOT, 'engines');
const MAX_INPUT_BYTES = 2 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const ENGINE_TIMEOUT_MS = 30_000;

const ENGINE_INFO = Object.freeze({
  wrd: {
    label: 'WeAreDevs / Prometheus',
    type: 'Node.js static parser and lifter',
    caveat: 'Only targets compatible WeAreDevs/Prometheus formats.',
  },
  ironveil: {
    label: 'IronVeil V1',
    type: 'Node.js static decoder',
    caveat: 'Only targets IronVeil V1; other versions may be rejected.',
  },
  luauvmp: {
    label: 'LuauVMP / MoonVeil V1.4.5',
    type: 'Python static analyzer',
    caveat: 'Experimental: output can be partial or incomplete.',
  },
});

function runProcess(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const child = spawn(command, args, {
      cwd: options.cwd, env: options.env || process.env,
      shell: false, windowsHide: true,
      stdio: ['ignore', 'ignore', 'ignore'],
    });
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(new Error('engine-timeout'));
    }, ENGINE_TIMEOUT_MS);
    timer.unref?.();
    child.once('error', () => finish(new Error('engine-start-failed')));
    child.once('close', (code) => {
      if (code === 0) finish();
      else finish(new Error('engine-failed'));
    });
  });
}

async function readOutput(filePath) {
  const stat = await fs.stat(filePath);
  if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_OUTPUT_BYTES) {
    throw new Error('invalid-engine-output');
  }
  return fs.readFile(filePath);
}

async function runEngine({ engine, source, filename }) {
  const engineInfo = ENGINE_INFO[engine];
  if (!engineInfo) throw new Error('unsupported-engine');
  if (!Buffer.isBuffer(source) || source.length === 0 || source.length > MAX_INPUT_BYTES) {
    throw new Error('invalid-input-size');
  }
  const extension = path.extname(String(filename || '')).toLowerCase();
  if (!['.lua', '.luau', '.txt'].includes(extension)) throw new Error('unsupported-file-extension');

  const jobDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arena-deobf-'));
  const inputPath = path.join(jobDir, 'input.lua');
  const outputPath = path.join(jobDir, 'deobfuscated.lua');
  try {
    await fs.writeFile(inputPath, source, { flag: 'wx', mode: 0o600 });
    if (engine === 'wrd') {
      const root = path.join(ENGINE_ROOT, 'WeAreDevs-Deobfuscator');
      await runProcess(process.execPath, [path.join(root, 'bot-adapter.js'), inputPath, outputPath], { cwd: root });
    } else if (engine === 'ironveil') {
      const root = path.join(ENGINE_ROOT, 'IronveilV1', 'deobfuscator');
      await runProcess(process.execPath, [path.join(root, 'index.js'), inputPath, outputPath], { cwd: root });
    } else if (engine === 'luauvmp') {
      const root = path.join(ENGINE_ROOT, 'LuauVMP');
      const outputBase = path.join(jobDir, 'luauvmp-result');
      await runProcess(process.env.PYTHON || 'python3', [
        '-m', 'luauvmp', 'deobf', inputPath, '-o', outputBase,
      ], {
        cwd: root,
        env: { ...process.env, PYTHONPATH: root, PYTHONDONTWRITEBYTECODE: '1' },
      });
      const result = await readOutput(`${outputBase}.deobf.lua`);
      let diagnostics = null;
      try {
        const diagnosticsPath = `${outputBase}.diagnostics.json`;
        const diagnosticStat = await fs.stat(diagnosticsPath);
        if (diagnosticStat.isFile() && diagnosticStat.size <= 32 * 1024) {
          diagnostics = await fs.readFile(diagnosticsPath);
        }
      } catch { diagnostics = null; }
      return {
        engine: engineInfo.label, caveat: engineInfo.caveat,
        outputName: 'deobfuscated.lua', output: result, diagnostics,
      };
    }
    return {
      engine: engineInfo.label, caveat: engineInfo.caveat,
      outputName: 'deobfuscated.lua', output: await readOutput(outputPath), diagnostics: null,
    };
  } finally {
    await fs.rm(jobDir, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { ENGINE_INFO, MAX_INPUT_BYTES, runEngine };
