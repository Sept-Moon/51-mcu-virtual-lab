/* 本机编译器通道：找编译器 → 写临时目录 → 真编译 → 收日志。
   本机没装编译器时只跑“找不到”的分支，不把别人的机器判成失败。 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const TOOL = require('./desktop/c51-toolchain');

function loadSrc(file) {
  const mod = { exports: {} };
  new Function('module', 'exports', 'window', 'self',
    fs.readFileSync(path.join(__dirname, 'src', file), 'utf8'))(mod, mod.exports, {}, {});
  return mod.exports;
}
const EXPORT = loadSrc('toolchain-export.js');

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('PASS  ' + msg); }
  else { fail++; console.log('FAIL  ' + msg); }
}

(async function main() {
  const tool = TOOL.findC51();
  /* 本机没装编译器（CI 的 Linux 机器就没有）不算失败：下面只跑“未安装”分支 */
  if (tool) ok(fs.existsSync(tool.exe), '找到本机编译器：' + tool.exe);
  else console.log('SKIP  本机没装 C51 编译器，只跑“未安装”分支');

  const missing = await TOOL.compileFiles([{ path: 'main.c', content: 'void main(){}' }],
    { env: { PATH: 'C:\\nowhere' }, tool: null });
  const realMissing = !TOOL.findC51({ PATH: 'C:\\nowhere' });
  if (realMissing) {
    ok(missing.ok === false && missing.missing === true, '没装编译器时返回 missing 而不是崩溃');
  } else {
    console.log('SKIP  本机确实装了编译器，跳过“未安装”分支');
  }

  if (tool) {
    const good = await TOOL.compileFiles([
      { path: 'main.c', content: '#include <REGX52.H>\nvoid main(){ P2 = 0xFE; while(1){} }\n' }
    ]);
    ok(good.ok === true && /0 ERROR/.test(good.log), '正确源码通过真编译（' + good.log.split('\n').pop().trim() + '）');

    const bad = await TOOL.compileFiles([
      { path: 'main.c', content: 'void main(){ P2 = nope; }\n' }
    ]);
    ok(bad.ok === false && /ERROR C/.test(bad.log), '未定义标识符被真编译器抓到');
    ok(/main\.c/.test(bad.log) && /LINE/.test(bad.log), '错误日志带文件名与行号');

    const trail = await TOOL.compileFiles([
      { path: '../evil.c', content: 'void main(){}' },
      { path: 'main.c', content: 'void main(){}\n' }
    ]);
    ok(trail.ok === true && trail.files === 1, '路径跳出临时目录的文件被跳过，只编剩下的 1 个 .c');
    const escaped = fs.existsSync(path.join(os.tmpdir(), 'evil.c'));
    ok(!escaped, '临时目录外没有被写文件');

    /* 导出的 STC8 工程要能原样真编译：头在 include/ 下，扩展 SFR 靠 XBYTE */
    const src = [
      '#include <STC8A8K64S4A12.H>',
      'void main() {',
      '  unsigned char xdata *p;',
      '  p = (unsigned char xdata *)0x0100;',
      '  *p = 0x5A;',
      '  p[1] = 0x77;',
      '  I2CCFG = 0x80;',
      '  I2CMSCR = 0x01;',
      '  I2CTXD = 0xA0;',
      '  while (1) {}',
      '}'
    ].join('\n');
    const proj = EXPORT.build({
      name: 'stc8-xdata', chipId: 'stc8a8k64s4a12',
      files: [{ path: 'main.c', content: src }]
    }, 'keil');
    const files = proj.generated
      .filter((f) => /\.(c|h|inc)$/i.test(f.name))
      .map((f) => ({ path: f.name, content: f.content }));
    files.push({ path: 'main.c', content: src });
    const exported = await TOOL.compileFiles(files);
    ok(exported.ok === true && /0 ERROR/.test(exported.log),
      '导出的 STC8 头 + 绝对地址 xdata 代码通过真编译（' + String(exported.log || '').split('\n').pop().trim() + '）');
  }

  console.log('\n本机编译器通道：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();