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

const PLATFORMS = Object.freeze([
  'linux-x86_64',
  'linux-aarch64',
  'macos-x86_64',
  'macos-aarch64',
  'windows-x86_64',
  'windows-aarch64',
]);

/** Every command shipped inside each platform folder. */
const TOOLS = Object.freeze([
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
]);

const PLATFORMS_DIR = path.resolve(__dirname, '..', 'platforms');

// Node's `${process.platform}-${process.arch}` -> canonical platform name
const NODE_PLATFORM_MAP = Object.freeze(
  Object.assign(Object.create(null), {
    'linux-x64': 'linux-x86_64',
    'linux-arm64': 'linux-aarch64',
    'darwin-x64': 'macos-x86_64',
    'darwin-arm64': 'macos-aarch64',
    'win32-x64': 'windows-x86_64',
    'win32-arm64': 'windows-aarch64',
  })
);

// Forgiving spellings accepted by BRAINFRY_PLATFORM / npm config / API calls
const PLATFORM_ALIASES = Object.freeze(
  Object.assign(Object.create(null), {
    'linux-x86_64': 'linux-x86_64',
    'linux-x64': 'linux-x86_64',
    'linux-amd64': 'linux-x86_64',
    'linux-aarch64': 'linux-aarch64',
    'linux-arm64': 'linux-aarch64',

    'macos-x86_64': 'macos-x86_64',
    'macos-x64': 'macos-x86_64',
    'macos-amd64': 'macos-x86_64',
    'macos-aarch64': 'macos-aarch64',
    'macos-arm64': 'macos-aarch64',
    'mac-x64': 'macos-x86_64',
    'mac-arm64': 'macos-aarch64',
    'osx-x64': 'macos-x86_64',
    'osx-arm64': 'macos-aarch64',
    'darwin-x86_64': 'macos-x86_64',
    'darwin-x64': 'macos-x86_64',
    'darwin-aarch64': 'macos-aarch64',
    'darwin-arm64': 'macos-aarch64',

    'windows-x86_64': 'windows-x86_64',
    'windows-x64': 'windows-x86_64',
    'windows-amd64': 'windows-x86_64',
    'windows-aarch64': 'windows-aarch64',
    'windows-arm64': 'windows-aarch64',
    'win32-x64': 'windows-x86_64',
    'win32-arm64': 'windows-aarch64',
    'win-x64': 'windows-x86_64',
    'win-arm64': 'windows-aarch64',
    'win64': 'windows-x86_64',
  })
);

function createPlatformError(message, code) {
  const err = new Error(message);
  err.code = code || 'ERR_BRAINFRY_PLATFORM';
  return err;
}

/**
 * Normalize a platform name (or alias) to a canonical one.
 * Returns null when nothing matches.
 */
function normalizePlatform(name) {
  if (typeof name !== 'string') return null;
  const key = name.trim().toLowerCase();
  if (!key) return null;
  return PLATFORM_ALIASES[key] || null;
}

/** All canonical platform names, in a stable order. */
function listPlatforms() {
  return PLATFORMS.slice();
}

/** All bundled tool names, in a stable order. */
function listTools() {
  return TOOLS.slice();
}

/**
 * File name of `tool` inside `platform` (adds .exe on Windows).
 * Defaults to the detected host platform when `platform` is omitted.
 */
function binaryName(tool, platform) {
  if (typeof tool !== 'string' || !TOOLS.includes(tool)) {
    throw createPlatformError(
      `unknown tool "${String(tool)}". available tools: ${TOOLS.join(', ')}`,
      'ERR_BRAINFRY_TOOL'
    );
  }

  let plat;
  if (platform == null) {
    plat = detectPlatform();
  } else {
    plat = normalizePlatform(platform);
    if (!plat) {
      throw createPlatformError(
        `unknown platform "${String(platform)}". available platforms: ${PLATFORMS.join(', ')}`
      );
    }
  }

  return plat.startsWith('windows') ? `${tool}.exe` : tool;
}

/** Absolute path to a bundled binary. Throws on unknown tool or platform. */
function getBinaryPath(tool, platform) {
  if (typeof tool !== 'string' || !TOOLS.includes(tool)) {
    throw createPlatformError(
      `unknown tool "${String(tool)}". available tools: ${TOOLS.join(', ')}`,
      'ERR_BRAINFRY_TOOL'
    );
  }

  let plat;
  if (platform == null) {
    plat = detectPlatform();
  } else {
    plat = normalizePlatform(platform);
    if (!plat) {
      throw createPlatformError(
        `unknown platform "${String(platform)}". available platforms: ${PLATFORMS.join(', ')}`
      );
    }
  }

  return path.join(PLATFORMS_DIR, plat, binaryName(tool, plat));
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
  const rawOverride =
    process.env.BRAINFRY_PLATFORM ||
    process.env.npm_config_brainfry_platform;

  if (typeof rawOverride === 'string' && rawOverride.trim() !== '') {
    const normalized = normalizePlatform(rawOverride);
    if (!normalized) {
      throw createPlatformError(
        `BRAINFRY_PLATFORM="${rawOverride}" is not a bundled platform. ` +
        `bundled platforms: ${PLATFORMS.join(', ')}`
      );
    }
    return normalized;
  }

  const key = `${process.platform}-${process.arch}`;
  const platform = NODE_PLATFORM_MAP[key];
  if (!platform) {
    throw createPlatformError(
      `no prebuilt Brainfry binaries for ${process.platform} ${process.arch}. ` +
      `bundled platforms: ${PLATFORMS.join(', ')}. ` +
      `set BRAINFRY_PLATFORM=<name> to force one explicitly.`
    );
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
