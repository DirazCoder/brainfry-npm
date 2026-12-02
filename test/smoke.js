'use strict';

/**
 * brainfry-npm smoke test — `npm test`.
 *
 * 1. every bundled platform folder contains all eleven non-empty binaries
 * 2. every bin/ shim exists, has a valid POSIX shebang with LF endings, and maps to a tool
 * 3. public entrypoint (lib/index.js) exports, validation, and immutability behave
 * 4. platform detection, prototype-safe aliases, and env overrides behave
 * 5. the current host's binary actually runs (sync, async + stdin, multicall, JIT)
 *
 * Exits non-zero on the first failure. No dependencies.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const pkg = require('../package.json');
const brainfry = require('../lib/index');
const platform = require('../lib/platform');
const runner = require('../lib/runner');

const HELLO = '++++++++[>++++[>++>+++>+++>+<<<<-]>+>+>->>+[<]<-]>>.>---.' +
  '+++++++..+++.>>.<-.<.+++.------.--------.>>+.>++.';

function checkBundledBinaries() {
  for (const plat of platform.listPlatforms()) {
    const dir = path.join(__dirname, '..', 'platforms', plat);
    for (const tool of platform.listTools()) {
      const name = platform.binaryName(tool, plat);
      const bin = path.join(dir, name);
      assert(fs.existsSync(bin), `missing bundled binary: platforms/${plat}/${name}`);
      const stat = fs.statSync(bin);
      assert(stat.isFile() && stat.size > 0, `empty or invalid binary: platforms/${plat}/${name}`);
    }
  }
}

function checkBinShims() {
  for (const [binName, relPath] of Object.entries(pkg.bin)) {
    const shim = path.join(__dirname, '..', relPath);
    assert(fs.existsSync(shim), `missing bin shim: ${relPath}`);

    const raw = fs.readFileSync(shim, 'utf8');
    assert(
      raw.startsWith('#!/usr/bin/env node\n'),
      `bin shim ${relPath} (${binName}) must start with "#!/usr/bin/env node\\n" (LF line endings for Linux/macOS)`
    );
    assert(
      !raw.includes('\r\n'),
      `bin shim ${relPath} (${binName}) contains CRLF line endings; convert to LF before publishing`
    );
  }

  const toolsExposed = Object.keys(pkg.bin).map((name) => name.replace(/\.js$/, ''));
  for (const tool of platform.listTools()) {
    assert(toolsExposed.includes(tool), `tool "${tool}" has no bin shim in package.json`);
  }
}

function checkPublicApi() {
  // Public exports and immutability
  assert.strictEqual(brainfry.default, brainfry, 'ESM default interop export missing');
  assert(Object.isFrozen(brainfry), 'exported API object should be frozen');
  assert(Object.isFrozen(brainfry.PLATFORMS), 'PLATFORMS should be frozen');
  assert(Object.isFrozen(brainfry.TOOLS), 'TOOLS should be frozen');
  assert.strictEqual(typeof brainfry.isSupportedPlatform, 'function');

  // Tool & argument validation
  assert.throws(
    () => brainfry.getBinaryPath('nonexistent-tool'),
    (err) => err instanceof TypeError && err.code === 'ERR_BRAINFRY_TOOL'
  );
  assert.throws(
    () => brainfry.runSync('bfinterp', 'not-an-array'),
    TypeError
  );
}

function checkPlatformDetection() {
  // Alias normalization & prototype-pollution safety
  assert.strictEqual(platform.normalizePlatform('linux-x86_64'), 'linux-x86_64');
  assert.strictEqual(platform.normalizePlatform('linux-arm64'), 'linux-aarch64');
  assert.strictEqual(platform.normalizePlatform('darwin-arm64'), 'macos-aarch64');
  assert.strictEqual(platform.normalizePlatform('Windows-ARM64'), 'windows-aarch64');
  assert.strictEqual(platform.normalizePlatform('nope'), null);
  assert.strictEqual(platform.normalizePlatform('toString'), null);
  assert.strictEqual(platform.normalizePlatform('constructor'), null);
  assert.strictEqual(platform.normalizePlatform('   '), null);

  // Detection on this host
  const detected = platform.detectPlatform();
  assert(
    platform.listPlatforms().includes(detected),
    `detected platform "${detected}" is not bundled`
  );

  // Env override (including whitespace handling and options object support)
  const previous = process.env.BRAINFRY_PLATFORM;
  try {
    process.env.BRAINFRY_PLATFORM = 'windows-x86_64';
    assert.strictEqual(platform.detectPlatform(), 'windows-x86_64');
    const p = brainfry.getBinaryPath('bfc');
    assert(
      p.includes(path.join('platforms', 'windows-x86_64', 'bfc.exe')),
      `override produced unexpected path: ${p}`
    );

    // Explicit platform string and options object in brainfry.getBinaryPath
    const linuxPath = brainfry.getBinaryPath('bfc', { platform: 'linux-arm64' });
    assert(linuxPath.includes(path.join('platforms', 'linux-aarch64', 'bfc')));

    // Whitespace-only override should fall back to host detection
    process.env.BRAINFRY_PLATFORM = '   ';
    assert.strictEqual(platform.detectPlatform(), detected);

    // Unknown override must throw with a helpful message and error code
    process.env.BRAINFRY_PLATFORM = 'sun4-sparc';
    assert.throws(
      platform.detectPlatform,
      (err) => /sun4-sparc/.test(err.message) && err.code === 'ERR_BRAINFRY_PLATFORM'
    );
  } finally {
    if (previous === undefined) delete process.env.BRAINFRY_PLATFORM;
    else process.env.BRAINFRY_PLATFORM = previous;
  }
}

async function checkRunnerOnHost() {
  let detected;
  try {
    detected = platform.detectPlatform();
  } catch (err) {
    console.log(`  (host execution skipped: ${err.message.split('. ')[0]})`);
    return;
  }

  const hostMatchesBundle =
    platform.NODE_PLATFORM_MAP[`${os.platform()}-${os.arch()}`] === detected ||
    (os.platform() === 'win32' && detected.startsWith('windows'));
  if (!hostMatchesBundle) {
    console.log(`  (host execution skipped: platform ${detected} is not runnable here)`);
    return;
  }

  assert.strictEqual(brainfry.isSupportedPlatform(), true);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'brainfry-smoke-'));
  try {
    const src = path.join(tmp, 'hello.bf');
    fs.writeFileSync(src, HELLO);

    // Synchronous execution via public API
    const interp = brainfry.runSync('bfinterp', [src], { stdio: 'pipe', encoding: 'utf8' });
    assert.strictEqual(interp.status, 0, `bfinterp exited ${interp.status}`);
    assert.strictEqual(interp.stdout.trim(), 'Hello World!');

    // Bytecode compile + VM execution
    const bfry = path.join(tmp, 'hello.bfry');
    const compile = brainfry.runSync('bfc', [src, bfry], { stdio: 'pipe', encoding: 'utf8' });
    assert.strictEqual(compile.status, 0, `bfc exited ${compile.status}`);
    assert(fs.existsSync(bfry), 'bfc did not write the .bfry file');

    const vm = brainfry.runSync('bfrun', [bfry], { stdio: 'pipe', encoding: 'utf8' });
    assert.strictEqual(vm.status, 0, `bfrun exited ${vm.status}`);
    assert.strictEqual(vm.stdout.trim(), 'Hello World!');

    // Raw binary runner CLI check
    const rawHelp = brainfry.runSync('binrun', ['--help'], { stdio: 'pipe', encoding: 'utf8' });
    assert.strictEqual(rawHelp.status, 0, `binrun --help exited ${rawHelp.status}`);
    assert(rawHelp.stdout.includes('usage: binrun'), 'binrun help output is missing');

    // Native JIT execution
    const jit = brainfry.runSync('bfjit', [src], { stdio: 'pipe', encoding: 'utf8' });
    assert.strictEqual(jit.status, 0, `bfjit exited ${jit.status}`);
    assert.strictEqual(jit.stdout.trim(), 'Hello World!');

    // Multicall dispatcher
    const multicall = brainfry.runSync('brainfry', ['bfinterp', src], { stdio: 'pipe', encoding: 'utf8' });
    assert.strictEqual(multicall.status, 0, `brainfry multicall exited ${multicall.status}`);
    assert.strictEqual(multicall.stdout.trim(), 'Hello World!');

    // Async execution + stdin piping
    const echoSrc = path.join(tmp, 'echo.bf');
    fs.writeFileSync(echoSrc, ',.,.,.');
    const asyncRes = await brainfry.run('bfinterp', [echoSrc], {
      stdio: 'pipe',
      input: 'abc',
    });
    assert.strictEqual(asyncRes.status, 0, `async bfinterp exited ${asyncRes.status}`);
    assert.strictEqual(asyncRes.stdout.toString('utf8'), 'abc');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function main() {
  console.log(`brainfry-npm ${pkg.version} smoke test`);
  console.log('  bundled binaries ...');
  checkBundledBinaries();
  console.log('  bin shims .........');
  checkBinShims();
  console.log('  public API ........');
  checkPublicApi();
  console.log('  platform detection ');
  checkPlatformDetection();
  console.log('  host execution ....');
  await checkRunnerOnHost();
  console.log('all checks passed');
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
