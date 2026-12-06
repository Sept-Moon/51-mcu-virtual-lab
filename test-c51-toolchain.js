/* 本机编译器通道：找编译器 → 写临时目录 → 真编译 → 收日志。
   本机没装编译器时只跑“找不到”的分支，不把别人的机器判成失败。 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const TOOL = require('./desktop/c51-toolchain');

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('PASS  ' + msg); }
  else { fail++; console.log('FAIL  ' + msg); }
}

(async function main() {
  const tool = TOOL.findC51();
  ok(!!tool && fs.existsSync(tool.exe), '找到本机编译器：' + (tool ? tool.exe : '未安装'));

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
  }

  console.log('\n本机编译器通道：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();