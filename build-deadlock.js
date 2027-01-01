'use strict';
// Builds the 64-bit d3d11.dll and dxgi.dll for Deadlock on Windows.
//   node build-deadlock.js <variant> [variant...]
// Tools are expected in TOOLS (default: ../tools): mingw64 (winlibs GCC), glslang, venv (meson + ninja).
// Output: ../builds/<variant>/{d3d11,dxgi}.dll plus build.json with the commit, flags and hashes.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..'), TOOLS = process.env.TOOLS || path.join(ROOT, 'tools');
// No AVX: GCC cannot keep 32-byte stack alignment on Win64, and DXVK refuses to compile with it (src/util/util_bit.h).
const ZEN3 = ['-march=znver3', '-mtune=znver3', '-mno-avx'];
const VARIANTS = {
  base: { args: [] },                                                    // the flags upstream releases use
  zen3: { args: ZEN3 },
  zen3lto: { args: ZEN3, meson: ['-Db_lto=true'] }
};

const Path = [path.join(TOOLS, 'mingw64', 'bin'), path.join(TOOLS, 'glslang', 'bin'), path.join(TOOLS, 'venv', 'Scripts'), process.env.PATH].join(path.delimiter);
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH')), PATH: Path, CC: 'gcc', CXX: 'g++' };

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: __dirname, env, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.error || r.status) throw new Error(`${cmd} ${args[0]} failed\n${(r.error || '')}${r.stdout.slice(-6000)}${r.stderr.slice(-3000)}`);
  return r.stdout;
}

for (const name of process.argv.slice(2)) {
  const v = VARIANTS[name];
  if (!v) { console.error(`unknown variant ${name}; known: ${Object.keys(VARIANTS).join(', ')}`); process.exit(2); }
  const build = path.join(ROOT, 'build', name), out = path.join(ROOT, 'builds', name), started = Date.now();
  if (!fs.existsSync(path.join(build, 'build.ninja'))) {
    fs.rmSync(build, { recursive: true, force: true });
    run(path.join(TOOLS, 'venv', 'Scripts', 'meson.exe'), ['setup', build, '--buildtype', 'release', '--strip', '-Db_ndebug=if-release', '-Denable_d3d8=false', '-Denable_d3d9=false', '-Denable_d3d10=false',
      `-Dc_args=${v.args.join(' ')}`, `-Dcpp_args=${v.args.join(' ')}`, ...(v.meson || [])]);
  }
  run(path.join(TOOLS, 'venv', 'Scripts', 'ninja.exe'), ['-C', build]);
  fs.mkdirSync(out, { recursive: true });
  const info = { variant: name, flags: v, commit: run('git', ['describe', '--tags', '--always', '--dirty']).trim(), compiler: run(path.join(TOOLS, 'mingw64', 'bin', 'g++.exe'), ['--version']).split('\n')[0].trim(), sha256: {} };
  for (const dll of ['d3d11', 'dxgi']) {
    const to = path.join(out, `${dll}.dll`);
    fs.copyFileSync(path.join(build, 'src', dll, `${dll}.dll`), to);
    run(path.join(TOOLS, 'mingw64', 'bin', 'strip.exe'), [to]);
    info.sha256[`${dll}.dll`] = crypto.createHash('sha256').update(fs.readFileSync(to)).digest('hex');
  }
  fs.writeFileSync(path.join(out, 'build.json'), JSON.stringify(info, null, 1));
  console.log(`${name}: ok in ${Math.round((Date.now() - started) / 1000)} s, ${fs.statSync(path.join(out, 'd3d11.dll')).size} bytes, ${info.commit}`);
}
