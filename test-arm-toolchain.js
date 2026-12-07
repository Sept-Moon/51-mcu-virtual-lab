/* 本机 ARM 工具链通道回归：找 gcc → 编 7 套示例 → hex 能被虚拟芯片装载并跑满 2 万步。
   找不到工具链时不算失败（换台机器照样能跑测试），只跳过真编译部分。 */
'use strict';

const path = require('path');
const { findArm, compile, version } = require('./desktop/arm-toolchain.js');
const { build } = require('./src/stm32-export.js');
const { STM32F103 } = require('./src/stm32f103.js');
const fw = require('./src/stm32-firmware.js');

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('PASS  ' + msg); }
  else { fail++; console.log('FAIL  ' + msg); }
}

(async function main() {
  const tool = findArm(process.env);
  if (!tool) {
    console.log('SKIP  本机没有 arm-none-eabi-gcc，跳过真编译');
    console.log('--- ARM 工具链通道：跳过 ---');
    return;
  }
  console.log('工具链：' + tool.gcc);
  const ver = await version(tool);
  ok(!!ver && /arm-none-eabi/i.test(ver), '版本号可读：' + ver);

  const ids = ['blink', 'uart', 'systick', 'pwm', 'exti', 'adc', 'spi'];
  for (const id of ids) {
    const pack = build(id);
    const files = pack.files.filter((f) => f && typeof f.content === 'string' && !/readme\.md$/i.test(f.name))
      .map((f) => ({ path: f.name, content: f.content }));
    const r = await compile(files, { tool: tool });
    if (!r.ok) {
      fail++;
      console.log('FAIL  ' + id + ' 编译失败：' + String(r.log || '').split('\n').slice(0, 3).join(' | '));
      continue;
    }
    ok(/^:020000040800F2/m.test(r.hex), id + '：hex 从 0x0800 段开始');
    const img = fw.parse(id + '.hex', r.hex);
    ok(img.ok, id + '：hex 通过校验' + (img.ok ? '' : '（' + img.errors[0] + '）'));
    if (!img.ok) continue;
    ok(img.bytes > 100, id + '：镜像 ' + img.bytes + ' 字节');
    const chip = new STM32F103();
    const res = fw.loadInto(chip, img);
    ok(res && res.sp === 0x20005000, id + '：向量表 SP 取到 0x20005000');
    chip.run(20000);
    ok(!chip.cpu.error, id + '：跑满 2 万步零错（' + r.size.text + ' text / ' + r.size.data + ' data / ' + r.size.bss + ' bss）' +
      (chip.cpu.error ? '：' + chip.cpu.error.message : ''));
  }

  console.log('\n--- ARM 工具链通道：' + pass + ' 通过 / ' + fail + ' 失败 ---');
  process.exitCode = fail ? 1 : 0;
})();
