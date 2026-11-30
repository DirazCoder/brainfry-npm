'use strict';

/**
 * brainfry-npm smoke test — `npm test`.
 *
 * 1. every bundled platform folder contains all eleven tools
 * 2. every bin/ shim resolves to a runner that exists
 * 3. platform detection and alias normalization behave
 * 4. the current host's binary actually runs (Hello World through
 *    bfinterp, bfc + bfrun, and bfjit when a native bundle exists)
 *
 * Exits non-zero on the first failure. No dependencies.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const pkg = require('../package.json');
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
    }
  }
}

function checkBinShims() {
  for (const binName of Object.keys(pkg.bin)) {
    const shim = path.join(__dirname, '..', pkg.bin[binName]);
    assert(fs.existsSync(shim), `missing bin shim: ${pkg.bin[binName]}`);
  }
  const toolsExposed = Object.keys(pkg.bin)
    .map((name) => name.replace(/\.js$/, ''));
  for (const tool of platform.listTools()) {
    assert(
      toolsExposed.includes(tool),
      `tool "${tool}" has no bin shim`);
  }
}

function checkPlatformDetection() {
  // alias normalization
  assert.strictEqual(platform.normalizePlatform('linux-x86_64'), 'linux-x86_64');
  assert.strictEqual(platform.normalizePlatform('linux-arm64'), 'linux-aarch64');
  assert.strictEqual(platform.normalizePlatform('darwin-arm64'), 'macos-aarch64');
  assert.strictEqual(platform.normalizePlatform('Windows-ARM64'), 'windows-aarch64');
  assert.strictEqual(platform.normalizePlatform('nope'), null);

  // detection on this host
  const detected = platform.detectPlatform();
  assert(platform.listPlatforms().includes(detected),
    `detected platform "${detected}" is not bundled`);

  // env override
  const previous = process.env.BRAINFRY_PLATFORM;
  process.env.BRAINFRY_PLATFORM = 'windows-x86_64';
  try {
    assert.strictEqual(platform.detectPlatform(), 'windows-x86_64');
    const p = platform.getBinaryPath('bfc');
    assert(p.includes(path.join('platforms', 'windows-x86_64', 'bfc.exe')),
      `override produced unexpected path: ${p}`);
  } finally {
    if (previous === undefined) delete process.env.BRAINFRY_PLATFORM;
    else process.env.BRAINFRY_PLATFORM = previous;
  }

  // unknown override must throw with a helpful message
  process.env.BRAINFRY_PLATFORM = 'sun4-sparc';
  try {
    assert.throws(platform.detectPlatform, /sun4-sparc/);
  } finally {
    if (previous === undefined) delete process.env.BRAINFRY_PLATFORM;
    else process.env.BRAINFRY_PLATFORM = previous;
  }
}

function checkRunnerOnHost() {
  let detected;
  try {
    detected = platform.detectPlatform();
  } catch (err) {
    // Host has no bundled binaries (exotic platform + no override): the
    // earlier resolution checks already covered this case.
    console.log(`  (host execution skipped: ${err.message.split('. ')[0]})`);
    return;
  }
  const os = require('os');

  // A BRAINFRY_PLATFORM override pointing at another OS/arch (or a host
  // node that does not match the bundled set) means we cannot execute the
  // resolved binary here — leave the run to a machine that can.
  const hostMatchesBundle =
    platform.NODE_PLATFORM_MAP[`${os.platform()}-${os.arch()}`] === detected ||
    (os.platform() === 'win32' && detected.startsWith('windows'));
  if (!hostMatchesBundle) {
    console.log(`  (host execution skipped: platform ${detected} is not runnable here)`);
    return;
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'brainfry-smoke-'));
  try {
    const src = path.join(tmp, 'hello.bf');
    fs.writeFileSync(src, HELLO);

    const interp = runner.runSync('bfinterp', [src], { stdio: 'pipe', encoding: 'utf8' });
    assert.strictEqual(interp.status, 0, `bfinterp exited ${interp.status}`);
    assert.strictEqual(interp.stdout.trim(), 'Hello World!');

    const bfry = path.join(tmp, 'hello.bfry');
    const compile = runner.runSync('bfc', [src, bfry], { stdio: 'pipe', encoding: 'utf8' });
    assert.strictEqual(compile.status, 0, `bfc exited ${compile.status}`);
    assert(fs.existsSync(bfry), 'bfc did not write the .bfry file');

    const vm = runner.runSync('bfrun', [bfry], { stdio: 'pipe', encoding: 'utf8' });
    assert.strictEqual(vm.status, 0, `bfrun exited ${vm.status}`);
    assert.strictEqual(vm.stdout.trim(), 'Hello World!');

    const rawHelp = runner.runSync('binrun', ['--help'], { stdio: 'pipe', encoding: 'utf8' });
    assert.strictEqual(rawHelp.status, 0, `binrun --help exited ${rawHelp.status}`);
    assert(rawHelp.stdout.includes('usage: binrun'), 'binrun help output is missing');

    const jit = runner.runSync('bfjit', [src], { stdio: 'pipe', encoding: 'utf8' });
    assert.strictEqual(jit.status, 0, `bfjit exited ${jit.status}`);
    assert.strictEqual(jit.stdout.trim(), 'Hello World!');

    const multicall = runner.runSync('brainfry', ['bfinterp', src], { stdio: 'pipe', encoding: 'utf8' });
    assert.strictEqual(multicall.status, 0, `brainfry multicall exited ${multicall.status}`);
    assert.strictEqual(multicall.stdout.trim(), 'Hello World!');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function main() {
  console.log(`brainfry-npm ${pkg.version} smoke test`);
  console.log('  bundled binaries ...');
  checkBundledBinaries();
  console.log('  bin shims .........');
  checkBinShims();
  console.log('  platform detection ');
  checkPlatformDetection();
  console.log('  host execution ....');
  checkRunnerOnHost();
  console.log('all checks passed');
}

main();
