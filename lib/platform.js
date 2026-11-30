'use strict';

/**
 * brainfry-npm platform detection.
 *
 * Upstream Brainfry names its six native targets exactly like the folder
 * names under `platforms/`, so those names double as the canonical platform
 * identifiers used by this wrapper:
 *
 *   linux-x86_64   linux-aarch64
 *   macos-x86_64   macos-aarch64
 *   windows-x86_64 windows-aarch64
 */

const path = require('path');

const PLATFORMS = [
  'linux-x86_64',
  'linux-aarch64',
  'macos-x86_64',
  'macos-aarch64',
  'windows-x86_64',
  'windows-aarch64',
];

/** Every command shipped inside each platform folder. */
const TOOLS = [
  'brainfry', // multicall dispatcher (everything except bfjit)
  'bfc',      // source -> .bfry bytecode
  'bfrun',    // run .bfry bytecode
  'binrun',   // run raw bfnative .bin payloads
  'bfinterp', // plain interpreter
  'bfjit',    // JIT (native builds only, not in the multicall binary)
  'bfnative', // source -> native executable
  'bfwasm',   // source -> WASI wasm or browser JS
  'bfjs',     // source -> standalone JavaScript
  'bf2c',     // source -> C99
  'bfdbg',    // interactive debugger
];

// node's process.platform/process.arch pair -> canonical platform name
const NODE_PLATFORM_MAP = {
  'linux-x64': 'linux-x86_64',
  'linux-arm64': 'linux-aarch64',
  'darwin-x64': 'macos-x86_64',
  'darwin-arm64': 'macos-aarch64',
  'win32-x64': 'windows-x86_64',
  'win32-arm64': 'windows-aarch64',
};

// forgiving spellings accepted by BRAINFRY_PLATFORM / npm config
const PLATFORM_ALIASES = {
  'linux-x86_64': 'linux-x86_64',
  'linux-x64': 'linux-x86_64',
  'linux-amd64': 'linux-x86_64',
  'linux-aarch64': 'linux-aarch64',
  'linux-arm64': 'linux-aarch64',
  'macos-x86_64': 'macos-x86_64',
  'macos-x64': 'macos-x86_64',
  'macos-aarch64': 'macos-aarch64',
  'macos-arm64': 'macos-aarch64',
  'darwin-x86_64': 'macos-x86_64',
  'darwin-x64': 'macos-x86_64',
  'darwin-aarch64': 'macos-aarch64',
  'darwin-arm64': 'macos-aarch64',
  'windows-x86_64': 'windows-x86_64',
  'windows-x64': 'windows-x86_64',
  'windows-aarch64': 'windows-aarch64',
  'windows-arm64': 'windows-aarch64',
  'win32-x64': 'windows-x86_64',
  'win32-arm64': 'windows-aarch64',
};

/**
 * Normalize a platform name (or alias) to a canonical one.
 * Returns null when nothing matches.
 */
function normalizePlatform(name) {
  if (typeof name !== 'string') return null;
  return PLATFORM_ALIASES[name.trim().toLowerCase()] || null;
}

/** All canonical platform names, in a stable order. */
function listPlatforms() {
  return PLATFORMS.slice();
}

/** All bundled tool names, in a stable order. */
function listTools() {
  return TOOLS.slice();
}

/** File name of `tool` inside `platform` (adds .exe on Windows). */
function binaryName(tool, platform) {
  return platform.startsWith('windows') ? tool + '.exe' : tool;
}

/** Absolute path to a bundled binary. Throws on unknown tool/platform. */
function getBinaryPath(tool, platform) {
  if (!TOOLS.includes(tool)) {
    throw new Error(
      `unknown tool "${tool}". available tools: ${TOOLS.join(', ')}`);
  }
  let plat = platform;
  if (plat == null) plat = detectPlatform();
  else {
    const normalized = normalizePlatform(plat);
    if (!normalized) {
      throw new Error(
        `unknown platform "${plat}". available platforms: ${PLATFORMS.join(', ')}`);
    }
    plat = normalized;
  }
  return path.join(__dirname, '..', 'platforms', plat, binaryName(tool, plat));
}

/**
 * Detect the host platform and return the matching canonical name.
 * The `BRAINFRY_PLATFORM` environment variable (or `--brainfry-platform`
 * npm config, i.e. npm_config_brainfry_platform) overrides detection —
 * useful for running a non-native bundle on purpose.
 *
 * Throws an Error describing the supported set when nothing matches.
 */
function detectPlatform() {
  const override =
    process.env.BRAINFRY_PLATFORM ||
    process.env.npm_config_brainfry_platform;

  if (override) {
    const normalized = normalizePlatform(override);
    if (!normalized) {
      throw new Error(
        `BRAINFRY_PLATFORM="${override}" is not a bundled platform. ` +
        `bundled platforms: ${PLATFORMS.join(', ')}`);
    }
    return normalized;
  }

  const key = `${process.platform}-${process.arch}`;
  const platform = NODE_PLATFORM_MAP[key];
  if (!platform) {
    throw new Error(
      `no prebuilt Brainfry binaries for ${process.platform} ${process.arch}. ` +
      `bundled platforms: ${PLATFORMS.join(', ')}. ` +
      `set BRAINFRY_PLATFORM=<name> to force one explicitly.`);
  }
  return platform;
}

module.exports = {
  PLATFORMS,
  TOOLS,
  NODE_PLATFORM_MAP,
  PLATFORM_ALIASES,
  normalizePlatform,
  listPlatforms,
  listTools,
  binaryName,
  getBinaryPath,
  detectPlatform,
};
