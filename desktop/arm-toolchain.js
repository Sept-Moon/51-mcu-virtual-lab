/* 本机 ARM 编译器调用：找工具链 → 临时目录写工程 → gcc 编 → objcopy 出 hex。
   和 c51-toolchain.js 一个思路：只负责跑编译，不碰界面；Node 里能直接测。
   产物是给虚拟 Flash 用的 Intel HEX，渲染进程拿到后直接装载运行。 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

const ASSET_DIR = path.join(__dirname, 'arm');
const EXE = process.platform === 'win32' ? '.exe' : '';

function localAppData(env) {
  if (env.LOCALAPPDATA) return env.LOCALAPPDATA;
  const home = env.USERPROFILE || os.homedir();
  return path.join(home, 'AppData', 'Local');
}

/* 工具链根目录：既接受「带 bin 的根」，也接受「bin 本身」。
   顺序：环境变量 → 随安装包分发的精简集 → 本机装过的完整工具链。 */
function armRoots(env, opts) {
  const e = env || process.env;
  const o = opts || {};
  const roots = [];
  const push = (p) => { if (p && roots.indexOf(p) < 0) roots.push(p); };
  if (e.ARM_GCC_DIR) push(e.ARM_GCC_DIR);
  if (e.ARM_TOOLCHAIN_DIR) push(e.ARM_TOOLCHAIN_DIR);
  /* 随安装包分发的精简工具链：装好的程序在 resources/vendor 下，
     从源码跑（electron .）时在 desktop/vendor 下。 */
  const res = o.resourcesPath !== undefined ? o.resourcesPath : process.resourcesPath;
  if (res) push(path.join(res, 'vendor', 'arm-gcc-slim'));
  push(path.join(__dirname, 'vendor', 'arm-gcc-slim'));
  /* 本程序自己的安装位置（「工具链」按钮装到这里） */
  push(path.join(localAppData(e), '51Lab', 'toolchains', 'arm-gcc'));
  /* xpm / xpack 装过的 */
  push(path.join(e.USERPROFILE || os.homedir(), '.xpack'));
  /* Arm 官方安装包默认落在 Program Files 下，目录名带版本号，逐个摊开 */
  for (const base of ['C:\\Program Files (x86)', 'C:\\Program Files']) {
    try {
      for (const name of fs.readdirSync(base)) {
        if (/^Arm GNU Toolchain/i.test(name)) {
          const root = path.join(base, name);
          push(root);
          for (const sub of fs.readdirSync(root)) push(path.join(root, sub));
        }
      }
    } catch (err) { /* 目录读不到就跳过 */ }
  }
  if (e.PATH) {
    for (const dir of e.PATH.split(path.delimiter)) {
      if (/[\\/]bin[\\/]?$/i.test(dir) && fs.existsSync(path.join(dir, 'arm-none-eabi-gcc' + EXE))) {
        push(path.dirname(dir.replace(/[\\/]$/, '')));
      }
    }
  }
  return roots;
}

function gccIn(root) {
  if (!root) return null;
  const bin = /[\\/]bin[\\/]?$/i.test(root) ? root : path.join(root, 'bin');
  const gcc = path.join(bin, 'arm-none-eabi-gcc' + EXE);
  if (!fs.existsSync(gcc)) return null;
  return {
    gcc,
    objcopy: path.join(bin, 'arm-none-eabi-objcopy' + EXE),
    size: path.join(bin, 'arm-none-eabi-size' + EXE),
    root: path.dirname(bin)
  };
}

function findArm(env, opts) {
  for (const root of armRoots(env, opts)) {
    const tool = gccIn(root);
    if (tool) {
      tool.bundled = /[\\/]arm-gcc-slim[\\/]?$/i.test(tool.root);
      return tool;
    }
  }
  return null;
}

function run(exe, args, opts) {
  return new Promise((resolve) => {
    let out = '', settled = false, child;
    try {
      child = spawn(exe, args, { cwd: opts.cwd, windowsHide: true, env: opts.env || process.env });
    } catch (err) {
      resolve({ ok: false, code: -1, out: '启动编译器失败：' + (err && err.message ? err.message : err) });
      return;
    }
    const timer = setTimeout(() => { try { child.kill(); } catch (err) { /* 已退出 */ } }, opts.timeoutMs || 60000);
    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.stderr.on('data', (d) => { out += d.toString('utf8'); });
    child.on('error', (err) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      resolve({ ok: false, code: -1, out: out + '启动编译器失败：' + (err && err.message ? err.message : err) });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      resolve({ ok: code === 0, code, out });
    });
  });
}

async function version(tool) {
  if (!tool) return null;
  const r = await run(tool.gcc, ['--version'], { cwd: os.tmpdir(), timeoutMs: 8000 });
  const first = String(r.out || '').split(/\r?\n/)[0].trim();
  return r.ok && first ? first : null;
}

/* files: [{ path, content }]（导出包那份清单）
   返回 { ok, hex?, log, size?, tool?, missing? } */
async function compile(files, opts) {
  const options = opts || {};
  const tool = options.tool || findArm(options.env, options);
  if (!tool) {
    return {
      ok: false,
      missing: true,
      log: '本机没有找到 ARM 编译器（arm-none-eabi-gcc）。'
    };
  }
  /* 子进程优先用这套工具链自己的 binutils，别被 PATH 里别的 as / ld 截胡 */
  const childEnv = Object.assign({}, process.env, {
    PATH: [path.dirname(tool.gcc), path.join(tool.root, 'arm-none-eabi', 'bin'), process.env.PATH || '']
      .filter(Boolean).join(path.delimiter)
  });
  const safe = [];
  for (const f of files || []) {
    const rel = path.normalize(String(f && f.path || '')).replace(/^([\\/])+/, '');
    if (!rel || rel.split(/[\\/]/).indexOf('..') >= 0) continue;
    safe.push({ rel, content: f.content == null ? '' : String(f.content) });
  }
  /* 导出包里的启动文件是 ARM 汇编器语法，gcc 编不了，换成同目录的 GNU 版本；
     源码里的 SystemInit 由 system_stm32f103.c 提供，缺了就没法链接。 */
  const srcs = safe.filter((f) => !/startup_.*\.s$/i.test(f.rel) && /\.(c|h|s)$/i.test(f.rel));
  if (!srcs.some((f) => /\.c$/i.test(f.rel))) {
    return { ok: false, log: '工程里没有 .c 文件，没什么可编译的。' };
  }
  if (!srcs.some((f) => /system_stm32f103\.c$/i.test(f.rel))) {
    return { ok: false, log: '工程里缺 system_stm32f103.c（提供 SystemInit），无法链接。' };
  }
  const dir = options.cwd || fs.mkdtempSync(path.join(os.tmpdir(), 'c51arm-'));
  const cleanup = !options.cwd;
  const elf = path.join(dir, 'firmware.elf');
  const hex = path.join(dir, 'firmware.hex');
  try {
    for (const f of srcs) {
      const dest = path.join(dir, f.rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, f.content, 'utf8');
    }
    fs.copyFileSync(path.join(ASSET_DIR, 'startup_gnu.s'), path.join(dir, 'startup_gnu.s'));
    fs.copyFileSync(path.join(ASSET_DIR, 'link.ld'), path.join(dir, 'link.ld'));

    const cs = srcs.filter((f) => /\.c$/i.test(f.rel)).map((f) => f.rel);
    const asm = ['startup_gnu.s'].concat(srcs.filter((f) => /\.s$/i.test(f.rel)).map((f) => f.rel));
    const includeFlags = [];
    const dirs = new Set(['.']);
    for (const f of srcs) {
      const d = path.dirname(f.rel);
      if (d && d !== '.') dirs.add(d);
    }
    for (const d of dirs) includeFlags.push('-I', d);

    const args = ['-mcpu=cortex-m3', '-mthumb', '-std=gnu11', options.opt || '-O0', '-g0',
      '-ffreestanding', '-fno-common', '-Wall', '-nostdlib',
      '-T', 'link.ld', '-Wl,--gc-sections',
      '-o', 'firmware.elf'].concat(includeFlags, cs, asm);
    const gcc = await run(tool.gcc, args, { cwd: dir, timeoutMs: options.timeoutMs || 60000, env: childEnv });
    let log = String(gcc.out || '').replace(new RegExp(dir.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&') + '[\\\\/]', 'g'), '');
    if (!gcc.ok) return { ok: false, log: (log || 'gcc 编译失败').trim(), tool: tool.gcc };

    const cp = await run(tool.objcopy, ['-O', 'ihex', 'firmware.elf', 'firmware.hex'], { cwd: dir, timeoutMs: 20000, env: childEnv });
    if (!cp.ok || !fs.existsSync(hex)) {
      return { ok: false, log: (log + '\n' + String(cp.out || 'objcopy 失败')).trim(), tool: tool.gcc };
    }
    const sz = await run(tool.size, ['firmware.elf'], { cwd: dir, timeoutMs: 10000, env: childEnv });
    const numbers = String(sz.out || '').trim().split(/\r?\n/).pop().trim().split(/\s+/).map(Number);
    return {
      ok: true,
      hex: fs.readFileSync(hex, 'utf8'),
      log: log.trim(),
      tool: tool.gcc,
      size: { text: numbers[0] || 0, data: numbers[1] || 0, bss: numbers[2] || 0 }
    };
  } finally {
    if (cleanup) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (err) { /* 删不掉不影响结果 */ }
    }
  }
}

module.exports = { findArm, compile, version, armRoots, gccIn };
