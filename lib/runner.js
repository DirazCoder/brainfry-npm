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

function createRunnerError(message, code, cause) {
  const err = new Error(message);
  if (code) err.code = code;
  if (cause) err.cause = cause;
  return err;
}

function assertArgsArray(args) {
  if (args != null && !Array.isArray(args)) {
    throw new TypeError('args must be an array of strings');
  }
}

/**
 * Resolve the binary path for `tool` for `platform` (default: detected),
 * re-thrown as a user-friendly Error when something is off.
 */
function resolveBinary(tool, platform) {
  let plat;
  let binPath;

  try {
    plat = platform == null ? detectPlatform() : platform;
    binPath = getBinaryPath(tool, plat);
    // Canonicalize `plat` in case an alias (e.g. 'win32-x64') was passed
    plat = detectPlatformOrNormalize(plat);
  } catch (err) {
    throw createRunnerError(
      err.message,
      err.code || 'ERR_BRAINFRY_PLATFORM',
      err
    );
  }

  let stat;
  try {
    stat = fs.statSync(binPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw createRunnerError(
        `expected bundled binary at ${binPath}, but it is missing — ` +
        'the package looks broken; reinstall brainfry-npm',
        'ERR_BRAINFRY_MISSING',
        err
      );
    }
    throw createRunnerError(
      `cannot access bundled binary at ${binPath}: ${err.message}`,
      'ERR_BRAINFRY_IO',
      err
    );
  }

  if (!stat.isFile()) {
    throw createRunnerError(
      `expected a binary file at ${binPath}, but found a non-file entry`,
      'ERR_BRAINFRY_MISSING'
    );
  }

  // Some extraction methods (Windows-packed npm tarballs, certain zip tools on
  // macOS/Linux, manual copies) drop the executable bit. Restore it before
  // spawning; on Windows there is no POSIX exec bit to restore.
  if (process.platform !== 'win32') {
    try {
      fs.accessSync(binPath, fs.constants.X_OK);
    } catch {
      try {
        fs.chmodSync(binPath, 0o755);
      } catch (chmodErr) {
        // Ignore chmod failure if the file is already executable (e.g. read-only mount)
        try {
          fs.accessSync(binPath, fs.constants.X_OK);
        } catch {
          throw createRunnerError(
            `cannot execute ${binPath}: ${chmodErr.message}`,
            'ERR_BRAINFRY_NOT_EXECUTABLE',
            chmodErr
          );
        }
      }
    }
  }

  return { binPath, platform: plat };
}

function detectPlatformOrNormalize(plat) {
  const { normalizePlatform } = require('./platform');
  return normalizePlatform(plat) || plat;
}

/**
 * Spawn a bundled tool and return the ChildProcess. Low-level escape hatch
 * used by run()/runSync(); handy when you need streaming stdin/stdout.
 *
 * `options` accepts the usual child_process.spawn options plus `platform`.
 */
function spawnTool(tool, args, options) {
  assertArgsArray(args);
  const opts = Object.assign({}, options);
  const platform = opts.platform;
  delete opts.platform;

  const { binPath } = resolveBinary(tool, platform);
  const argv = args ? args.map(String) : [];
  return spawn(binPath, argv, opts);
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
  assertArgsArray(args);
  const argv = args ? args.map(String) : [];
  const opts = Object.assign({}, options);
  const platform = opts.platform;
  delete opts.platform;
  const input = opts.input;
  delete opts.input;

  const { binPath } = resolveBinary(tool, platform);

  if (opts.stdio == null) {
    opts.stdio = input != null ? ['pipe', 'inherit', 'inherit'] : 'inherit';
  } else if (input != null && opts.stdio === 'inherit') {
    opts.stdio = ['pipe', 'inherit', 'inherit'];
  }

  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(binPath, argv, opts);
    } catch (err) {
      reject(err);
      return;
    }

    const stdoutChunks = child.stdout ? [] : null;
    const stderrChunks = child.stderr ? [] : null;

    if (child.stdout) {
      child.stdout.on('data', (chunk) => stdoutChunks.push(chunk));
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk) => stderrChunks.push(chunk));
    }

    if (input != null && child.stdin) {
      child.stdin.on('error', () => {
        /* ignore EPIPE if child exits before consuming all input */
      });
      child.stdin.end(input);
    }

    child.on('error', reject);
    child.on('close', (status, signal) => {
      resolve({
        status: status == null ? 1 : status,
        signal: signal == null ? null : signal,
        stdout: stdoutChunks ? Buffer.concat(stdoutChunks) : null,
        stderr: stderrChunks ? Buffer.concat(stderrChunks) : null,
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
  assertArgsArray(args);
  const argv = args ? args.map(String) : [];
  const opts = Object.assign({}, options);
  const platform = opts.platform;
  delete opts.platform;

  const { binPath } = resolveBinary(tool, platform);
  const result = spawnSync(binPath, argv, opts);

  if (result.error && result.status == null && result.signal == null) {
    throw createRunnerError(
      `failed to run ${tool}: ${result.error.message}`,
      result.error.code,
      result.error
    );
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
  const cliArgs = process.argv.slice(2);
  let resolved;

  try {
    resolved = resolveBinary(tool);
  } catch (err) {
    const isMulticallJit = tool === 'brainfry' && cliArgs[0] === 'bfjit';
    const hint = tool === 'bfjit' || isMulticallJit
      ? ' (bfjit ships as its own standalone binary; invoke `bfjit` directly rather than via the `brainfry` multicall)'
      : '';
    console.error(`brainfry-npm: cannot run ${tool}${hint}: ${err.message}`);
    process.exitCode = err.code === 'ERR_BRAINFRY_MISSING'
      ? EXIT_BINARY_MISSING
      : EXIT_BAD_SETUP;
    return;
  }

  const child = spawn(resolved.binPath, cliArgs, {
    stdio: 'inherit',
    windowsHide: false,
  });

  // Forward termination signals aimed at the wrapper to the tool, so a
  // `kill <wrapper pid>` cannot orphan a running child. Group-wide signals
  // (Ctrl+C in a terminal) reach both anyway; the forward is then a no-op.
  const FORWARDED_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  const signalHandlers = new Map();

  for (const signal of FORWARDED_SIGNALS) {
    const handler = () => {
      try {
        child.kill(signal);
      } catch {
        /* child already gone */
      }
    };
    signalHandlers.set(signal, handler);
    process.on(signal, handler);
  }

  const cleanupSignalHandlers = () => {
    for (const [signal, handler] of signalHandlers.entries()) {
      process.removeListener(signal, handler);
    }
    signalHandlers.clear();
  };

  child.on('error', (err) => {
    cleanupSignalHandlers();
    console.error(`brainfry-npm: failed to launch ${tool}: ${err.message}`);
    process.exitCode = err.code === 'ENOENT' ? EXIT_BINARY_MISSING : EXIT_BAD_SETUP;
  });

  child.on('close', (code, signal) => {
    cleanupSignalHandlers();

    if (signal) {
      // Mirror death-by-signal: drop our listeners first so re-raising the
      // signal takes the default action and the shell sees a real signal
      // exit (e.g. 130 for SIGINT), not a fake clean one.
      const mapped = signal === 'SIGHUP' && process.platform === 'win32'
        ? 'SIGTERM'
        : signal;
      try {
        process.kill(process.pid, mapped);
      } catch {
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
