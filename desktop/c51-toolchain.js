/* 本机 C51 编译器调用：找安装位置 → 临时目录写源码 → 逐个 .c 真编译 → 收日志。
   只编译不链接，目的是把语法/类型/未定义标识符这类错用真编译器报出来。
   单独成模块，既能被 Electron 主进程 require，也能在 Node 里直接测。 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

function c51Roots(env) {
  const e = env || process.env;
  const roots = [];
  if (e.C51_DIR) roots.push(e.C51_DIR);
  roots.push('D:\\Keil5\\C51', 'C:\\Keil_v5\\C51', 'C:\\Keil\\C51',
    'C:\\Program Files\\Keil\\C51', 'C:\\Program Files (x86)\\Keil\\C51');
  if (e.PATH) {
    for (const dir of e.PATH.split(path.delimiter)) {
      if (/[\\/]C51[\\/]BIN[\\/]?$/i.test(dir)) roots.push(path.dirname(dir.replace(/[\\/]$/, '')));
    }
  }
  return roots;
}

function findC51(env) {
  for (const root of c51Roots(env)) {
    if (!root) continue;
    const exe = path.join(root, 'BIN', process.platform === 'win32' ? 'C51.exe' : 'c51');
    if (fs.existsSync(exe)) return { exe, inc: path.join(root, 'INC') };
  }
  return null;
}

/* 头文件散在 INC 的厂商子目录里（REGX52.H 在 INC\Atmel），必须一串都带上；
   而 INCDIR 只能写一次，多个 path 用分号连起来。 */
function incList(inc) {
  /* 除当前目录外还要带 include：导出的工程把头文件放在 include/ 下，
     不写这一条，main.c 里 #include <STC8A8K64S4A12.H> 会找不到。 */
  const list = ['.', 'include'];
  if (inc && fs.existsSync(inc)) {
    list.push(inc);
    try {
      for (const ent of fs.readdirSync(inc, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        const sub = path.join(inc, ent.name);
        if (fs.readdirSync(sub).some((n) => /\.h$/i.test(n))) list.push(sub);
        if (list.length > 32) break;
      }
    } catch (err) { /* 读不到就只用根目录 */ }
  }
  return list;
}

function runOne(tool, cwd, rel, timeoutMs) {
  return new Promise((resolve) => {
    const args = [rel, 'INCDIR(' + incList(tool.inc).join(';') + ')'];
    let out = '', settled = false, child;
    try {
      child = spawn(tool.exe, args, { cwd, windowsHide: true });
    } catch (err) {
      resolve({ ok: false, out: '启动编译器失败：' + (err && err.message ? err.message : err) });
      return;
    }
    const timer = setTimeout(() => { try { child.kill(); } catch (err) { /* 已退出 */ } }, timeoutMs || 20000);
    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.stderr.on('data', (d) => { out += d.toString('utf8'); });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, out: out + '启动编译器失败：' + (err && err.message ? err.message : err) });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: code === 0, code, out });
    });
  });
}

/* files: [{ path, content }]，返回 { ok, missing?, log, compiler?, files? } */
async function compileFiles(files, opts) {
  const options = opts || {};
  const tool = options.tool || findC51(options.env);
  if (!tool) {
    return {
      ok: false,
      missing: true,
      log: '本机没有找到 C51 编译器。装好后把它的 C51 目录写进环境变量 C51_DIR（例如 D:\\Keil5\\C51）。'
    };
  }
  const srcs = (files || []).filter((f) => f && /\.(c|h|inc)$/i.test(String(f.path || '')));
  /* 先把路径过滤做干净：跳出临时目录的、名字里带 .. 的一律不算参与编译 */
  const safe = [];
  for (const f of srcs) {
    const rel = path.normalize(String(f.path)).replace(/^([\\/])+/, '');
    if (rel.split(/[\\/]/).indexOf('..') >= 0) continue;
    safe.push({ rel, content: f.content });
  }
  const cs = safe.filter((f) => /\.c$/i.test(f.rel)).map((f) => f.rel);
  if (!cs.length) return { ok: false, log: '工程里没有 .c 文件，没什么可编译的。' };
  const dir = options.cwd || fs.mkdtempSync(path.join(os.tmpdir(), 'c51lab-'));
  const cleanup = !options.cwd;
  try {
    for (const f of safe) {
      const dest = path.join(dir, f.rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, String(f.content == null ? '' : f.content), 'utf8');
    }
    let log = '', ok = true;
    for (const rel of cs) {
      const r = await runOne(tool, dir, rel, options.timeoutMs);
      log += String(r.out || '').replace(/\r\n/g, '\n');
      if (!r.ok) ok = false;
    }
    return { ok, log: log.trim(), compiler: tool.exe, files: cs.length };
  } finally {
    if (cleanup) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (err) { /* 删不掉不影响结果 */ }
    }
  }
}

module.exports = { findC51, compileFiles, incList, c51Roots };