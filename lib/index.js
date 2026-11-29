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
 * Upstream: https://github.com/DirazCoder/brainfry
 */

const platform = require('./platform');
const runner = require('./runner');

module.exports = {
  // platform helpers
  detectPlatform: platform.detectPlatform,
  normalizePlatform: platform.normalizePlatform,
  listPlatforms: platform.listPlatforms,
  listTools: platform.listTools,
  binaryName: platform.binaryName,
  getBinaryPath: platform.getBinaryPath,

  // process helpers
  spawnTool: runner.spawnTool,
  run: runner.run,
  runSync: runner.runSync,

  // constants
  PLATFORMS: platform.PLATFORMS,
  TOOLS: platform.TOOLS,
};
