#!/usr/bin/env node
/* 生成随安装包分发的精简 ARM 工具链。

   完整的 xpack 工具链有 1.42 GB，但 IDE 的编译路径
   （Cortex-M3 / -O0 / -nostdlib / 纯 C）只用得到其中 60 个文件、约 58 MB。
   本脚本把这些文件挑出来放进 desktop/vendor/arm-gcc-slim/，
   electron-builder 再整体拷到安装目录的 resources/vendor/ 下，
   于是别的机器装完就能编译，不用联网、也不用手动装工具链。

   用法：
     node tools/make-arm-slim.js               从本机已装的完整工具链里抽
     node tools/make-arm-slim.js --src <目录>  指定完整工具链的根目录
     node tools/make-arm-slim.js --download    本机没有就下载官方压缩包再抽（CI 用）

   产物目录写在 .gitignore 里，不进仓库；需要时随时重新生成。
   抽完会做一次自检：清空 PATH，用精简集真编一套示例，确认它不依赖本机别的工具。 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { spawnSync } = require('child_process');

const REPO = path.join(__dirname, '..');
const OUT = path.join(REPO, 'desktop', 'vendor', 'arm-gcc-slim');
const DOWNLOAD_URL = 'https://github.com/xpack-dev-tools/arm-none-eabi-gcc-xpack/releases/download/v15.2.1-1.1/xpack-arm-none-eabi-gcc-15.2.1-1.1-win32-x64.zip';

/* 必需文件（相对工具链根）。<VER> 是 gcc 版本目录名，运行时探测。
   砍掉的东西：调试器、C++/Fortran 前端、newlib 全套库、libgcc 与 23 个 multilib 变体、
   LTO 之外的所有插件——IDE 这条编译路径一个都用不到。 */
const FILES = [
  'bin/arm-none-eabi-gcc.exe',
  'bin/arm-none-eabi-as.exe',
  'bin/arm-none-eabi-ld.exe',
  'bin/arm-none-eabi-ld.bfd.exe',
  'bin/arm-none-eabi-objcopy.exe',
  'bin/arm-none-eabi-size.exe',
  'bin/libgcc_s_seh-1.dll',
  'bin/libgmp-10.dll',
  'bin/libmpc-3.dll',
  'bin/libmpfr-4.dll',
  'bin/libstdc++-6.dll',
  'bin/libzstd.dll',
  'arm-none-eabi/bin/as.exe',
  'arm-none-eabi/bin/ld.exe',
  'arm-none-eabi/bin/ld.bfd.exe',
  'arm-none-eabi/bin/libgcc_s_seh-1.dll',
  'arm-none-eabi/bin/libstdc++-6.dll',
  'arm-none-eabi/bin/libzstd.dll',
  'libexec/gcc/arm-none-eabi/<VER>/cc1.exe',
  'libexec/gcc/arm-none-eabi/<VER>/collect2.exe',
  'libexec/gcc/arm-none-eabi/<VER>/liblto_plugin.dll',
  'libexec/gcc/arm-none-eabi/<VER>/libgcc_s_seh-1.dll',
  'libexec/gcc/arm-none-eabi/<VER>/libgmp-10.dll',
  'libexec/gcc/arm-none-eabi/<VER>/libmpc-3.dll',
  'libexec/gcc/arm-none-eabi/<VER>/libmpfr-4.dll',
  'libexec/gcc/arm-none-eabi/<VER>/libzstd.dll'
];

/* 整目录拷贝：编译器自带头文件 + 许可证原文（GPL 分发必须带上） */
const DIRS = [
  'lib/gcc/arm-none-eabi/<VER>/include',
  'lib/gcc/arm-none-eabi/<VER>/include-fixed',
  'distro-info/licenses'
];

function parseArgs(argv) {
  const out = { src: null, download: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--src') out.src = argv[++i];
    else if (argv[i] === '--download') out.download = true;
  }
  return out;
}

function detectVer(root) {
  const base = path.join(root, 'libexec', 'gcc', 'arm-none-eabi');
  let names = [];
  try { names = fs.readdirSync(base); } catch (err) { return null; }
  const hit = names.filter((n) => /^\d+\.\d+\.\d+$/.test(n) && fs.existsSync(path.join(base, n, 'cc1.exe')));
  return hit.length ? hit.sort().pop() : null;
}

function isRoot(p) {
  if (!p) return false;
  return fs.existsSync(path.join(p, 'bin', 'arm-none-eabi-gcc.exe')) && !!detectVer(p);
}

/* 候选目录里可能还要再往下一层（xpack 装出来是 ~/.xpack/arm-none-eabi-gcc-<版本>/） */
function expand(p) {
  if (isRoot(p)) return p;
  let subs = [];
  try { subs = fs.readdirSync(p); } catch (err) { return null; }
  for (const name of subs) {
    const sub = path.join(p, name);
    if (isRoot(sub)) return sub;
  }
  return null;
}

function findSource() {
  const e = process.env;
  const home = e.USERPROFILE || os.homedir();
  const local = e.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const list = [];
  if (e.ARM_GCC_SRC) list.push(e.ARM_GCC_SRC);
  list.push(path.join(local, '51Lab', 'toolchains', 'arm-gcc'));
  list.push(path.join(home, '.xpack'));
  for (const base of ['C:\\Program Files (x86)', 'C:\\Program Files']) {
    try {
      for (const name of fs.readdirSync(base)) {
        if (/^Arm GNU Toolchain/i.test(name)) list.push(path.join(base, name));
      }
    } catch (err) { /* 读不到就跳过 */ }
  }
  if (e.PATH) {
    for (const dir of e.PATH.split(path.delimiter)) {
      if (/[\\/]bin[\\/]?$/i.test(dir)) list.push(path.dirname(dir.replace(/[\\/]$/, '')));
    }
  }
  for (const p of list) {
    const hit = expand(p);
    if (hit) return hit;
  }
  return null;
}

function download(url, file) {
  return new Promise((resolve, reject) => {
    const get = (u, hops) => {
      if (hops > 5) { reject(new Error('重定向次数过多')); return; }
      https.get(u, { headers: { 'User-Agent': 'McuLab-toolchain-prep' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          get(res.headers.location, hops + 1);
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error('下载失败：HTTP ' + res.statusCode));
          return;
        }
        const total = Number(res.headers['content-length'] || 0);
        let got = 0;
        let last = -1;
        const out = fs.createWriteStream(file);
        res.on('data', (d) => {
          got += d.length;
          if (total) {
            const step = Math.floor(got / total * 10);
            if (step !== last) {
              last = step;
              process.stdout.write('\r下载中 ' + Math.floor(got / total * 100) + '%');
            }
          }
        });
        res.pipe(out);
        out.on('finish', () => out.close(() => { process.stdout.write('\n'); resolve(file); }));
        out.on('error', reject);
      }).on('error', reject);
    };
    get(url, 0);
  });
}

function extract(zip, dir) {
  fs.mkdirSync(dir, { recursive: true });
  if (process.platform !== 'win32') {
    const r = spawnSync('unzip', ['-q', zip, '-d', dir], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('解压失败（unzip）');
    return;
  }
  // 1) Windows 10 1803 起自带 bsdtar，直接解 zip 最省事。
  const tar = spawnSync('tar', ['-xf', zip, '-C', dir], { stdio: 'inherit' });
  if (tar.status === 0) return;
  // 2) 兜底走 .NET 的 ZipFile。不走 Expand-Archive：pwsh 7 的 Archive 模块会报
  //    “Cannot find an overload for ExtractToDirectory and the argument count: 3”。
  const ps = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem; ' +
    "[System.IO.Compression.ZipFile]::ExtractToDirectory('" + zip.replace(/'/g, "''") + "', '" +
    dir.replace(/'/g, "''") + "')"], { stdio: 'inherit' });
  if (ps.status !== 0) throw new Error('解压失败（tar 与 .NET ZipFile 都没解开）');
}

function findRootDeep(dir, depth) {
  if (depth > 4) return null;
  if (isRoot(dir)) return dir;
  let subs = [];
  try { subs = fs.readdirSync(dir, { withFileTypes: true }); } catch (err) { return null; }
  for (const entry of subs) {
    if (!entry.isDirectory()) continue;
    const hit = findRootDeep(path.join(dir, entry.name), depth + 1);
    if (hit) return hit;
  }
  return null;
}

function countFiles(dir) {
  let n = 0;
  let bytes = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = countFiles(p);
      n += sub.n;
      bytes += sub.bytes;
    } else {
      n++;
      bytes += fs.statSync(p).size;
    }
  }
  return { n, bytes };
}

/* 整目录拷贝：自己走目录树，不用 fs.cpSync——Windows 上它偶尔报 EIO */
function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dest);
    else if (entry.isFile()) fs.copyFileSync(src, dest);
  }
}

function build(src, ver) {
  fs.rmSync(OUT, { recursive: true, force: true });
  const missing = [];
  for (const rel of FILES) {
    const r = rel.replace('<VER>', ver);
    const from = path.join(src, r);
    if (!fs.existsSync(from)) { missing.push(r); continue; }
    const to = path.join(OUT, r);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
  for (const rel of DIRS) {
    const r = rel.replace('<VER>', ver);
    const from = path.join(src, r);
    if (!fs.existsSync(from)) { missing.push(r + '/'); continue; }
    copyDir(from, path.join(OUT, r));
  }
  if (missing.length) {
    throw new Error('源工具链里缺这些文件：\n  ' + missing.join('\n  '));
  }
  return countFiles(OUT);
}

function gccVersion(root) {
  const r = spawnSync(path.join(root, 'bin', 'arm-none-eabi-gcc.exe'), ['--version'], { encoding: 'utf8' });
  return String(r.stdout || '').split(/\r?\n/)[0].trim();
}

function writeSource(origin, ver, versionLine, info) {
  const text = [
    '精简 ARM 工具链（随 MCU实验台 安装包分发）',
    '',
    '来源：' + origin,
    '版本：' + versionLine,
    'gcc 版本目录：' + ver,
    '文件数：' + info.n,
    '体积：' + (info.bytes / 1048576).toFixed(1) + ' MB',
    '生成时间：' + new Date().toISOString(),
    '',
    '只保留 IDE 编译路径（Cortex-M3 / -O0 / -nostdlib / 纯 C）用得到的文件；',
    '调试器、C++/Fortran 前端、标准库与 multilib 变体都没有带。',
    '许可证原文见 distro-info/licenses/。',
    ''
  ].join('\n');
  fs.writeFileSync(path.join(OUT, 'SOURCE.txt'), text, 'utf8');
}

/* 自检：把 PATH 清到只剩系统目录，用精简集真编一套示例。
   过了就说明它不依赖本机别的工具链，拷到别的机器照样能用。 */
async function selfCheck() {
  const { compile } = require(path.join(REPO, 'desktop', 'arm-toolchain.js'));
  const { build: buildPack } = require(path.join(REPO, 'src', 'stm32-export.js'));
  const bin = path.join(OUT, 'bin');
  const tool = {
    root: OUT,
    gcc: path.join(bin, 'arm-none-eabi-gcc.exe'),
    objcopy: path.join(bin, 'arm-none-eabi-objcopy.exe'),
    size: path.join(bin, 'arm-none-eabi-size.exe')
  };
  const pack = buildPack('blink');
  const files = pack.files
    .filter((f) => f && typeof f.content === 'string' && !/readme\.md$/i.test(f.name))
    .map((f) => ({ path: f.name, content: f.content }));
  const oldPath = process.env.PATH;
  process.env.PATH = process.platform === 'win32' ? 'C:\\Windows\\System32' : '/usr/bin:/bin';
  try {
    const r = await compile(files, { tool: tool });
    if (!r.ok) {
      throw new Error('自检编译失败：' + String(r.log || '').split('\n').slice(-4).join(' | '));
    }
    if (!/^:020000040800F2/m.test(r.hex)) throw new Error('自检产物不是从 0x0800 段开始的 hex');
    return { text: r.size.text, data: r.size.data, bss: r.size.bss };
  } finally {
    process.env.PATH = oldPath;
  }
}

(async function main() {
  const opt = parseArgs(process.argv.slice(2));
  if (process.platform !== 'win32') {
    console.error('精简工具链只用于 Windows 安装包，请在 Windows 上运行本脚本。');
    process.exit(1);
  }
  let src = opt.src ? path.resolve(opt.src) : findSource();
  let origin = src;
  if (src && !isRoot(src)) {
    console.error('这个目录不是完整的 ARM 工具链（缺 bin/arm-none-eabi-gcc.exe 或 libexec 里的 cc1.exe）：' + src);
    process.exit(1);
  }
  if (!src) {
    if (!opt.download) {
      console.error('本机没有找到完整的 ARM 工具链。装一个，或者加 --download 让脚本自己下载官方包。');
      process.exit(1);
    }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'armtc-'));
    const zip = path.join(tmp, 'arm-gcc.zip');
    console.log('本机没有完整工具链，下载官方包（约 335 MB）：' + DOWNLOAD_URL);
    await download(DOWNLOAD_URL, zip);
    const ex = path.join(tmp, 'x');
    extract(zip, ex);
    src = findRootDeep(ex, 0);
    if (!src) throw new Error('压缩包里没找到工具链根目录');
    origin = DOWNLOAD_URL;
  }

  const ver = detectVer(src);
  const info = build(src, ver);
  const versionLine = gccVersion(OUT);
  writeSource(origin, ver, versionLine, info);
  const check = await selfCheck();

  console.log('来源：' + origin);
  console.log('版本：' + versionLine);
  console.log('产物：' + OUT);
  console.log('体积：' + (info.bytes / 1048576).toFixed(1) + ' MB / ' + info.n + ' 个文件');
  console.log('自检：清空 PATH 后真编 blink 通过（' + check.text + ' text / ' + check.data + ' data / ' + check.bss + ' bss）');
})().catch((err) => {
  console.error('失败：' + (err && err.message ? err.message : err));
  process.exit(1);
});
