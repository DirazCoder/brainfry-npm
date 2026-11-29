'use strict';

/**
 * brainfry-npm runner.
 *
 * Resolves the bundled Brainfry binary for the current platform, makes sure
 * it is executable, and spawns it as a child process. `cli()` backs the
 * `bin/*.js` shims (npx, npm scripts, global installs); `run()` / `runSync()`
 * are the programmatic building blocks re-exported by lib/index.js.
 *
 * The wrapper is a pure pass-through: every argument, environment variable,
 * stdin/stdout/stderr stream, and the child's exit status flow straight to
 * (and from) the real Brainfry binary. Nothing is interpreted here.
 */

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const { detectPlatform, getBinaryPath } = require('./platform');

/** Exit code used when the expected binary is not on disk. */
const EXIT_BINARY_MISSING = 127;
/** Exit code used for platform/tool resolution failures. */
const EXIT_BAD_SETUP = 1;

/**
 * Resolve the binary path for `tool` for `platform` (default: detected),
 * re-thrown as a user-friendly Error when something is off.
 */
function resolveBinary(tool, platform) {
  const plat = platform == null ? detectPlatform() : platform;
  let binPath;
  try {
    binPath = getBinaryPath(tool, plat);
  } catch (err) {
    const e = new Error(err.message);
    e.code = 'ERR_BRAINFRY_PLATFORM';
    throw e;
  }
  if (!fs.existsSync(binPath)) {
    const e = new Error(
      `expected bundled binary at ${binPath}, but it is missing — ` +
      `the package looks broken; reinstall brainfry-npm`);
    e.code = 'ERR_BRAINFRY_MISSING';
    throw e;
  }
  // Some extraction methods (certain zip tools on macOS/Linux, manual copies)
  // drop the executable bit. Restore it before spawning; on Windows there is
  // no exec bit to restore.
  if (process.platform !== 'win32') {
    try {
      fs.accessSync(binPath, fs.constants.X_OK);
    } catch (err) {
      try {
        fs.chmodSync(binPath, 0o755);
      } catch (err2) {
        const e = new Error(
          `cannot execute ${binPath}: ${err2.message}`);
        e.code = 'ERR_BRAINFRY_NOT_EXECUTABLE';
        throw e;
      }
    }
  }
  return { binPath, platform: plat };
}

/**
 * Spawn a bundled tool and return the ChildProcess. Low-level escape hatch
 * used by run()/runSync(); handy when you need streaming stdin/stdout.
 *
 * `options` accepts the usual child_process.spawn options plus `platform`.
 */
function spawnTool(tool, args, options) {
  if (args != null && !Array.isArray(args)) {
    throw new TypeError('args must be an array of strings');
  }
  const opts = Object.assign({}, options);
  const platform = opts.platform;
  delete opts.platform;
  const { binPath } = resolveBinary(tool, platform);
  return spawn(binPath, args || [], opts);
}

/**
 * Run a bundled Brainfry tool asynchronously.
 *
 *   const { run } = require('brainfry-npm');
 *   const r = await run('bfinterp', ['hello.bf']);           // stdio inherited
 *   const r = await run('bfinterp', ['hello.bf'], { stdio: 'pipe' });
 *   r.status; r.stdout; r.stderr;   // Buffers when capture is requested
 *
 * Resolves once the tool exits with:
 *   { status, signal, stdout, stderr }  (stdout/stderr are null unless captured)
 * Rejects if the process could not be spawned at all.
 */
function run(tool, args, options) {
  if (args != null && !Array.isArray(args)) {
    throw new TypeError('args must be an array of strings');
  }
  const argv = args || [];
  const opts = Object.assign({}, options);
  const platform = opts.platform;
  delete opts.platform;
  const input = opts.input;
  delete opts.input;

  const { binPath } = resolveBinary(tool, platform);
  const wantsStdioInherit = opts.stdio == null || opts.stdio === 'inherit';

  return new Promise((resolve, reject) => {
    const child = spawn(binPath, argv, wantsStdioInherit ? Object.assign({}, opts, { stdio: 'inherit' }) : opts);
    let stdout = null;
    let stderr = null;

    if (!wantsStdioInherit) {
      stdout = Buffer.alloc(0);
      stderr = Buffer.alloc(0);
      if (child.stdout) {
        child.stdout.on('data', (chunk) => { stdout = Buffer.concat([stdout, chunk]); });
      }
      if (child.stderr) {
        child.stderr.on('data', (chunk) => { stderr = Buffer.concat([stderr, chunk]); });
      }
    }
    if (input != null && child.stdin) {
      child.stdin.end(input);
    }

    child.on('error', reject);
    child.on('close', (status, signal) => {
      resolve({
        status: status == null ? 1 : status,
        signal: signal == null ? null : signal,
        stdout,
        stderr,
      });
    });
  });
}

/**
 * Run a bundled Brainfry tool synchronously (child_process.spawnSync).
 *
 *   const { runSync } = require('brainfry-npm');
 *   const r = runSync('bfinterp', ['hello.bf'], { stdio: 'pipe' });
 *   r.stdout.toString();  // "Hello World!\n"
 */
function runSync(tool, args, options) {
  if (args != null && !Array.isArray(args)) {
    throw new TypeError('args must be an array of strings');
  }
  const argv = args || [];
  const opts = Object.assign({}, options);
  const platform = opts.platform;
  delete opts.platform;
  const { binPath } = resolveBinary(tool, platform);
  const result = spawnSync(binPath, argv, opts);
  if (result.error && !result.status && result.stdout == null) {
    const e = new Error(`failed to run ${tool}: ${result.error.message}`);
    e.code = result.error.code;
    throw e;
  }
  return result;
}

/**
 * CLI entry point used by every bin/*.js shim.
 *
 * Behavior:
 *  - resolution failures print a clear message; exit code 1
 *  - a missing binary prints and exits 127
 *  - otherwise the tool's own exit code (or signal death) is mirrored
 *  - Ctrl+C / SIGTERM / SIGHUP reach the child directly
 */
function cli(tool) {
  let resolved;
  try {
    resolved = resolveBinary(tool);
  } catch (err) {
    const hint = tool === 'bfjit'
      ? ' (bfjit ships as its own binary; run it via the bfjit command, not through the brainfry multicall)'
      : '';
    console.error(`brainfry-npm: cannot run ${tool}${hint}: ${err.message}`);
    process.exitCode = err.code === 'ERR_BRAINFRY_MISSING'
      ? EXIT_BINARY_MISSING
      : EXIT_BAD_SETUP;
    return;
  }

  const child = spawn(resolved.binPath, process.argv.slice(2), {
    stdio: 'inherit',
    windowsHide: false,
  });

  // Forward termination signals aimed at the wrapper to the tool, so a
  // `kill <wrapper pid>` cannot orphan a running child. Group-wide signals
  // (Ctrl+C in a terminal) reach both anyway; the forward is then a no-op.
  const FORWARDED_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  const forward = (signal) => {
    try {
      child.kill(signal);
    } catch (err) {
      /* child already gone */
    }
  };
  for (const signal of FORWARDED_SIGNALS) {
    process.on(signal, () => forward(signal));
  }

  child.on('error', (err) => {
    console.error(`brainfry-npm: failed to launch ${tool}: ${err.message}`);
    process.exitCode = err.code === 'ENOENT' ? EXIT_BINARY_MISSING : EXIT_BAD_SETUP;
  });

  child.on('close', (code, signal) => {
    if (signal) {
      // Mirror death-by-signal: drop our listeners first so re-raising the
      // signal takes the default action and the shell sees a real signal
      // exit (e.g. 130 for SIGINT), not a fake clean one.
      const mapped = signal === 'SIGHUP' && process.platform === 'win32'
        ? 'SIGTERM'
        : signal;
      for (const sig of FORWARDED_SIGNALS) process.removeAllListeners(sig);
      try {
        process.kill(process.pid, mapped);
      } catch (err) {
        process.exitCode = 128 + (os.constants.signals[mapped] || 0);
      }
      return;
    }
    process.exitCode = code == null ? 1 : code;
  });
}

module.exports = {
  resolveBinary,
  spawnTool,
  run,
  runSync,
  cli,
  EXIT_BINARY_MISSING,
  EXIT_BAD_SETUP,
};
