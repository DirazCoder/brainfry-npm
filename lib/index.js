'use strict';

/**
 * brainfry-npm — npm distribution of Brainfry, a Brainfuck toolchain.
 *
 * The package bundles prebuilt Brainfry binaries for six OS/arch targets
 * under `platforms/` and picks the right one for the host at run time.
 * Every CLI tool from the upstream release is available both as an npx
 * command (bin/ shims) and from JavaScript through this module.
 *
 *   const brainfry = require('brainfry-npm');
 *
 *   await brainfry.run('bfinterp', ['hello.bf']);            // inherit stdio
 *   const r = brainfry.runSync('bfc', ['hello.bf', 'out.bfry'],
 *                              { stdio: 'pipe' });
 *   brainfry.getBinaryPath('bfjit');                          // absolute path
 *
 * Upstream: https://github.com
 */

const platform = require('./platform');
const runner = require('./runner');

const PLATFORMS = Object.freeze(platform.PLATFORMS.slice());
const TOOLS = Object.freeze(platform.TOOLS.slice());

/**
 * Validates that `tool` is a known Brainfry command before resolving or spawning.
 *
 * @param {string} tool
 */
function assertValidTool(tool) {
  if (typeof tool !== 'string' || !TOOLS.includes(tool)) {
    const err = new TypeError(
      `unknown Brainfry tool "${String(tool)}". available tools: ${TOOLS.join(', ')}`
    );
    err.code = 'ERR_BRAINFRY_TOOL';
    throw err;
  }
}

/**
 * Normalizes process argument arrays.
 *
 * @param {unknown} args
 * @returns {string[]}
 */
function normalizeArgs(args) {
  if (args == null) return [];
  if (!Array.isArray(args)) {
    throw new TypeError('args must be an array of strings');
  }
  return args.map(String);
}

/**
 * Resolves the absolute path to a bundled binary, ensuring it exists on disk
 * and has executable permissions on POSIX hosts.
 *
 * Accepts either a platform string (e.g. 'linux-x86_64') or an options object
 * (`{ platform }`) for consistency with `run()` / `spawnTool()`.
 *
 * @param {string} tool
 * @param {string | { platform?: string }} [platformOrOptions]
 * @returns {string}
 */
function getBinaryPath(tool, platformOrOptions) {
  assertValidTool(tool);

  const targetPlatform =
    platformOrOptions != null && typeof platformOrOptions === 'object'
      ? platformOrOptions.platform
      : platformOrOptions;

  return runner.resolveBinary(tool, targetPlatform).binPath;
}

/**
 * Returns true if the current host (or BRAINFRY_PLATFORM override) maps to
 * a bundled target with binaries present on disk.
 *
 * @returns {boolean}
 */
function isSupportedPlatform() {
  try {
    runner.resolveBinary('brainfry');
    return true;
  } catch {
    return false;
  }
}

/**
 * Spawn a bundled tool and return the ChildProcess.
 */
function spawnTool(tool, args = [], options = {}) {
  assertValidTool(tool);
  return runner.spawnTool(tool, normalizeArgs(args), options);
}

/**
 * Run a bundled Brainfry tool asynchronously.
 */
function run(tool, args = [], options = {}) {
  assertValidTool(tool);
  return runner.run(tool, normalizeArgs(args), options);
}

/**
 * Run a bundled Brainfry tool synchronously.
 */
function runSync(tool, args = [], options = {}) {
  assertValidTool(tool);
  return runner.runSync(tool, normalizeArgs(args), options);
}

const api = {
  // platform helpers
  detectPlatform: platform.detectPlatform,
  normalizePlatform: platform.normalizePlatform,
  listPlatforms: platform.listPlatforms,
  listTools: platform.listTools,
  binaryName: platform.binaryName,
  getBinaryPath,
  isSupportedPlatform,

  // process helpers
  resolveBinary: runner.resolveBinary,
  spawnTool,
  run,
  runSync,

  // constants
  PLATFORMS,
  TOOLS,
};

api.default = api;
Object.freeze(api);
module.exports = api;
