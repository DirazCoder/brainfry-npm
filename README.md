# brainfry-npm

[Brainfry](https://github.com/DirazCoder/brainfry) as an npm package, with the
binaries bundled and no install-time downloads. The package ships one
prebuilt binary set per OS/arch under `platforms/`, detects your host when a
command runs, and executes the matching folder. Same tools, same behavior,
no Rust toolchain required.

```sh
npx brainfry-npm bfinterp hello.bf
```

That is the whole idea. The rest of this file is the details.

## What is Brainfry?

Brainfry is a Brainfuck toolchain written in Rust. It pins down the language
semantics nobody agrees on (cells wrap modulo 256, `,` at EOF leaves the cell
alone, moving left of cell 0 is an error) and then implements them **seven
independent times** to make sure they agree with each other:

| Tool | Use it when |
|---|---|
| `bfc` | You want to compile Brainfuck source to reusable `.bfry` bytecode. |
| `bfrun` | You want to execute that `.bfry` bytecode in a VM. |
| `binrun` | You want to load and execute a raw `.bin` payload from `bfnative --target raw-*`. |
| `bfinterp` | You want a direct, easy-to-audit reference interpreter. Slow, but honest. |
| `bfjit` | You want native speed on the current machine, no files written. |
| `bfnative` | You want a standalone executable for any of the six supported targets. |
| `bfwasm` | You want a WASI module or a self-contained browser JavaScript bundle. |
| `bfjs` | You want standalone JavaScript with no Wasm shim, no dependencies. |
| `bf2c` | You want C99 source to compile with your own toolchain. |
| `bfdbg` | You want breakpoints, watchpoints, and a rewindable tape. |
| `brainfry` | You want all of the above (except `bfjit`) behind one multicall command. |

The tape starts at 30,000 cells, grows to the right as needed (capped at
1 GiB), and every execution backend follows the same rules. See
[`docs/upstream-readme.md`](docs/upstream-readme.md) for the full story.

## Install

```sh
npm install brainfry-npm        # local (build tools, scripts)
npm install -g brainfry-npm     # global (puts the commands on your PATH)
```

No `postinstall`, no download step: every platform's binaries are already in
the package. Installed size is about 19 MB uncompressed.

## Usage with npx

`npx brainfry-npm` runs the multicall `brainfry` binary, so subcommands come
after it:

```sh
npx brainfry-npm --help
npx brainfry-npm bfinterp hello.bf
npx brainfry-npm bfc hello.bf            # writes hello.bfry
npx brainfry-npm bfrun hello.bfry
npx -p brainfry-npm binrun hello.bin     # runs a raw bfnative payload
npx brainfry-npm bfnative --target linux-aarch64 hello.bf
```

Every tool is also exposed as its own command, so `npx -p` (package) works
without the subcommand hop:

```sh
npx -p brainfry-npm bfinterp hello.bf
npx -p brainfry-npm bfc hello.bf
npx -p brainfry-npm binrun hello.bin
```

**`bfjit` needs this form.** The multicall `brainfry` binary is the WASI-style
dispatch build and does not include the JIT, so `npx brainfry-npm bfjit ...`
prints `unknown tool: bfjit`. Use the direct command instead — the JIT ships
as its own binary in this package:

```sh
npx -p brainfry-npm bfjit hello.bf      # works
```

## Usage after `npm install -g`

A global install links all eleven tools (plus the `brainfry-npm` alias) onto
your `PATH`:

```sh
brainfry --help
bfinterp hello.bf
bfc hello.bf && bfrun hello.bfry
binrun hello.bin                 # raw .bin payload from bfnative --target raw-*
bfjit hello.bf
bfnative hello.bf                 # host target by default
bfwasm hello.bf -o hello.wasm     # or hello.js for browser output
bfjs hello.bf
bf2c hello.bf && cc -O2 -o hello hello.c
bfdbg hello.bf
```

Note that the tool names (`bfc`, `bfjs`, ...) are short and generic. If you
have other global packages that install commands with the same names, npm
will happily let the later install win. If that bothers you, keep it local
and use `npx`/npm scripts instead.

## Usage in npm scripts

```json
{
  "scripts": {
    "build:bf": "bfc src/main.bf dist/main.bfry",
    "run:bf": "bfrun dist/main.bfry",
    "run:raw": "binrun dist/main.bin",
    "fast": "bfjit src/main.bf",
    "exe": "bfnative src/main.bf -o dist/main"
  }
}
```

## Platform detection

The wrapper maps Node's `process.platform` + `process.arch` to one of the six
bundled folders:

| `process.platform` | `process.arch` | folder used |
|---|---|---|
| `linux` | `x64` | `platforms/linux-x86_64` |
| `linux` | `arm64` | `platforms/linux-aarch64` |
| `darwin` | `x64` | `platforms/macos-x86_64` |
| `darwin` | `arm64` | `platforms/macos-aarch64` |
| `win32` | `x64` | `platforms/windows-x86_64` |
| `win32` | `arm64` | `platforms/windows-aarch64` |

To force a different bundle (for example under an emulator or on a machine
the mapping does not cover), set `BRAINFRY_PLATFORM` to any canonical name or
common alias (`linux-x86_64`, `linux-arm64`, `macos-arm64`, `windows-x64`, ...):

```sh
BRAINFRY_PLATFORM=linux-aarch64 npx -p brainfry-npm bfinterp hello.bf
# or persistently through npm config
npm config set brainfry-platform macos-aarch64
```

If nothing matches, the wrapper says which platforms it does ship and exits —
it never guesses.

## Programmatic API

```js
const brainfry = require('brainfry-npm');
```

### `run(tool, args[, options])` → `Promise`

Runs a tool asynchronously. Default `stdio` is `'inherit'`, so a CLI context
behaves exactly like the shell command. Pass `stdio: 'pipe'` to capture
output instead. `options` accepts normal `child_process.spawn` options plus
`platform` (override detection) and `input` (string or `Buffer` written to
the tool's stdin).

```js
const r = await brainfry.run('bfinterp', ['hello.bf'], { stdio: 'pipe' });
r.status;                       // 0
r.stdout.toString();            // "Hello World!\n"
r.stderr;                       // Buffer or null

// pipe some input through the interpreter
const q = await brainfry.run('bfinterp', ['echo.bf'], {
  stdio: ['pipe', 'pipe', 'inherit'],
  input: 'hi',
});
```

Resolves with `{ status, signal, stdout, stderr }`; rejects only if the
process could not be spawned at all.

### `runSync(tool, args[, options])` → result

The synchronous counterpart (`child_process.spawnSync` semantics):

```js
const r = brainfry.runSync('bfc', ['hello.bf', 'hello.bfry'], { stdio: 'pipe' });
if (r.status === 0) console.log('compiled');
```

### `spawnTool(tool, args[, options])` → `ChildProcess`

Low-level escape hatch when you need streaming stdin/stdout yourself.

### Platform helpers

```js
brainfry.detectPlatform();     // e.g. 'linux-x86_64'
brainfry.listPlatforms();       // all six canonical names
brainfry.listTools();           // the eleven bundled tools
brainfry.normalizePlatform('linux-arm64');  // 'linux-aarch64'
brainfry.binaryName('bfc', 'windows-x86_64'); // 'bfc.exe'
brainfry.getBinaryPath('bfjit');  // absolute path on this host
brainfry.getBinaryPath('bfc', 'macos-aarch64');  // ...or for any bundle
```

## Wrapper exit codes

| Code | Meaning |
|---|---|
| the tool's own code | normal case — the wrapper is a pass-through |
| `1` | platform/tool could not be resolved (with a message on stderr) |
| `127` | the expected binary is missing from the package |

Signals are mirrored: if the tool is killed by `SIGINT`/`SIGTERM`/`SIGHUP`,
the wrapper dies the same way, so shells see a real signal exit rather than
a fake `0`.

## Compatibility

- Node.js `>= 14.14`. Zero runtime dependencies; the wrapper is plain
  CommonJS with no native modules.
- Binaries are the upstream Brainfry 0.1.0 release builds, bundled exactly
  as published — this package adds only the Node.js detection/spawn layer.

## Versioning

`brainfry-npm` follows the upstream release it bundles:
package `0.1.0` ships Brainfry `0.1.0`. Wrapper-only fixes bump the
patch with the upstream version unchanged.

## Credits and license

- Brainfry (the Rust toolchain and the bundled binaries) is by
  [DirazCoder](https://github.com/DirazCoder) — see
  [LICENSE](LICENSE) (MIT). The full upstream documentation is included at
  [docs/upstream-readme.md](docs/upstream-readme.md).
- The Node.js wrapper in `bin/` and `lib/` is MIT as well; the bundled
  binaries are redistributed under upstream's MIT license.
