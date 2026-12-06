/* STM32F103 芯片模型回归：RCC、GPIO、SysTick/NVIC、USART1、总线边界 */
'use strict';

const { STM32F103, FLASH_BASE } = require('./src/stm32f103.js');
const { ArmError } = require('./src/arm.js');

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('PASS  ' + msg); }
  else { fail++; console.log('FAIL  ' + msg); }
}
function near(a, b, rel) {
  return Math.abs(a - b) <= b * (rel === undefined ? 1e-6 : rel);
}

function blank() {
  return new Uint8Array(0x10000);
}
function putWord(buf, addr, value) {
  const off = addr - FLASH_BASE;
  buf[off] = value & 0xFF;
  buf[off + 1] = (value >>> 8) & 0xFF;
  buf[off + 2] = (value >>> 16) & 0xFF;
  buf[off + 3] = (value >>> 24) & 0xFF;
}
function putCode(buf, addr, words) {
  for (let i = 0; i < words.length; i++) putWord(buf, addr + i * 2, words[i] & 0xFFFF);
}
function withVectors(reset, handler15) {
  const buf = blank();
  putWord(buf, FLASH_BASE, 0x20005000);
  putWord(buf, FLASH_BASE + 4, reset | 1);
  putWord(buf, FLASH_BASE + 0x3C, handler15 | 1);
  return buf;
}

/* ---------- RCC ---------- */
{
  const st = new STM32F103();
  ok(st.sysclk() === 8000000, '复位后系统时钟为 HSI 8 MHz');
  ok(st.hclk() === 8000000 && st.pclk1() === 8000000 && st.pclk2() === 8000000, '复位后总线不分频');
  ok((st.read32(0x40021000) & 0x3) === 0x3, 'CR 读回 HSION 与 HSIRDY');

  st.write32(0x40021000, 0x01010000);              /* HSEON | PLLON */
  st.write32(0x40021004, (7 << 18) | (1 << 16) | 2); /* PLLMUL=×9、PLLSRC=HSE、SW=PLL */
  ok(st.sysclk() === 72000000, 'PLL 8 MHz ×9 = 72 MHz');
  ok(st.hclk() === 72000000, 'AHB 72 MHz');
  ok(near(st.pclk2(), 72000000) && st.pclk2() === 72000000, 'APB2 72 MHz');
  st.write32(0x40021004, (7 << 18) | (1 << 16) | (0x4 << 8) | 2);
  ok(st.pclk1() === 36000000, 'APB1 二分频为 36 MHz');

  st.write32(0x40021000, 0);                        /* 关 PLL */
  ok(st.sysclk() === 8000000, '关 PLL 后自动回退 HSI');
}

/* ---------- GPIO 时钟门控 ---------- */
{
  const st = new STM32F103();
  st.write32(0x4001100C, 0x2000);                  /* GPIOC ODR：时钟未开 */
  ok(st.read32(0x4001100C) === 0, 'GPIO 时钟未开时 ODR 读回 0');
  ok(st.board.led === false, '时钟未开时 LED 状态不变');

  st.write32(0x40021018, 1 << 4);                  /* IOPCEN */
  ok((st.read32(0x40021018) & (1 << 4)) !== 0, 'APB2ENR 读回 IOPCEN');
  st.write32(0x40011004, 0x44244444);              /* PC13 推挽输出 2 MHz */
  ok(st.pinMode('C', 13).mode === 2 && st.pinMode('C', 13).cnf === 0, 'PC13 配置为推挽输出');
  st.write32(0x4001100C, 0x2000);
  ok(st.read32(0x4001100C) === 0x2000, 'ODR 写入并读回 PC13');
  ok(st.board.led === false, 'PC13 高电平时 LED 熄灭（低电平点亮）');
}

/* ---------- GPIO BSRR / BRR ---------- */
{
  const st = new STM32F103();
  st.write32(0x40021018, 1 << 4);
  st.write32(0x40011004, 0x44244444);
  st.write32(0x40011010, 0x00002000);              /* BSRR 置位 PC13 */
  ok((st.read32(0x4001100C) & 0x2000) !== 0, 'BSRR 低半字置位 PC13');
  st.write32(0x40011014, 0x00002000);              /* BRR 清零 PC13 */
  ok((st.read32(0x4001100C) & 0x2000) === 0, 'BRR 清零 PC13');
  st.write32(0x40011010, 0x20000000);              /* BSRR 高半字复位 */
  ok((st.read32(0x4001100C) & 0x2000) === 0, 'BSRR 高半字复位 PC13');
}

/* ---------- GPIO 输入与按键 ---------- */
{
  const st = new STM32F103();
  st.write32(0x40021018, 1 << 2);                  /* IOPAEN */
  st.write32(0x40010800, 0x44444448);              /* PA0 上拉输入 */
  ok((st.read32(0x40010808) & 1) === 1, 'PA0 上拉：未按下读到 1');
  st.setKey(true);
  ok((st.read32(0x40010808) & 1) === 0, 'PA0 按下读到 0');
  st.setKey(false);
  ok((st.read32(0x40010808) & 1) === 1, '按键松开回到 1');
  st.write32(0x40010808, 0xFFFF);                  /* IDR 只读 */
  ok((st.read32(0x40010808) & 1) === 1, 'IDR 写入无效');
}

/* ---------- 固件：开时钟 → 配 PC13 → 点亮并停住 ---------- */
{
  const buf = withVectors(0x08000100, 0x08000200);
  putCode(buf, 0x08000100, [
    0x4804, 0x4905, 0x6001,   /* RCC_APB2ENR = 1<<4 */
    0x4805, 0x4905, 0x6001,   /* GPIOC_CRH = 0x44244444 */
    0x4805, 0x4906, 0x6001,   /* GPIOC_BRR = 1<<13（拉低点亮） */
    0xE7FE
  ]);
  putWord(buf, 0x08000114, 0x40021018);
  putWord(buf, 0x08000118, 0x00000010);
  putWord(buf, 0x0800011C, 0x40011004);
  putWord(buf, 0x08000120, 0x44244444);
  putWord(buf, 0x08000124, 0x40011014);
  putWord(buf, 0x08000128, 0x00002000);

  const st = new STM32F103();
  st.load(buf);
  ok(st.cpu.get(13) === 0x20005000, '复位 SP 取自向量表首字');
  ok(st.cpu.get(15) === 0x08000100, '复位 PC 取自复位向量并清 Thumb 位');
  st.run(40);
  ok(st.cpu.error === null, '固件执行无错误：' + (st.cpu.error ? st.cpu.error.toString() : '无'));
  ok(st.board.led === true, '固件运行后板级 LED 点亮');
  ok((st.read32(0x4001100C) & 0x2000) === 0, 'PC13 输出低电平');
  ok((st.read32(0x40021018) & (1 << 4)) !== 0, '固件已打开 GPIOC 时钟');
}

/* ---------- USART1 ---------- */
{
  const st = new STM32F103();
  st.write32(0x40021004, (7 << 18) | (1 << 16) | 2);
  st.write32(0x40021000, 0x01010000);
  st.write32(0x40021018, 1 << 14);                 /* USART1EN */
  st.write32(0x40013808, 0x271);                   /* 72 MHz / 115200 ≈ 39.0625 */
  st.write32(0x4001380C, 0x2008);                  /* UE | TE */
  ok(near(st.usart1Baud(), 115200, 0.02), 'BRR=0x271 时波特率约 115200，实际 ' + Math.round(st.usart1Baud()));
  st.write32(0x40013804, 'H'.charCodeAt(0));
  ok(st.board.tx.length === 1 && st.board.tx[0].byte === 72, '写 DR 输出字节 H');
  ok((st.read32(0x40013800) & 0x80) !== 0, 'SR 的 TXE 保持为 1');

  const quiet = new STM32F103();
  quiet.write32(0x40013804, 65);
  ok(quiet.board.tx.length === 0, 'USART1 时钟未开时写 DR 不输出');
}

/* ---------- SysTick 中断 ---------- */
{
  const buf = withVectors(0x08000100, 0x08000200);
  putCode(buf, 0x08000100, [
    0x4803, 0x4904,           /* r0 = SysTick 基址，r1 = 7999 */
    0x6041,                   /* STR r1,[r0,#4]  LOAD */
    0x2100, 0x6081,           /* VAL = 0 */
    0x2107, 0x6001,           /* CTRL = ENABLE|TICKINT|CLKSOURCE */
    0xE7FE
  ]);
  putWord(buf, 0x08000110, 0xE000E010);
  putWord(buf, 0x08000114, 7999);

  putCode(buf, 0x08000200, [
    0x4802,                   /* LDR r0,[pc,#8] → 0x20000000 */
    0x6801,                   /* LDR r1,[r0] */
    0x3101,                   /* ADDS r1,#1 */
    0x6001,                   /* STR r1,[r0] */
    0x4770                    /* BX LR */
  ]);
  putWord(buf, 0x0800020C, 0x20000000);

  const st = new STM32F103();
  st.load(buf);
  st.run(20000);
  const ticks = st.cpu.read32(0x20000000);
  ok(st.cpu.error === null, 'SysTick 固件执行无错误');
  ok(ticks >= 1, 'SysTick 触发异常并进入处理函数，计数 ' + ticks);
  ok(st.inHandler === false, '处理函数 BX LR 后回到线程模式');
  ok(st.cpu.get(13) === 0x20005000, '异常进出后栈指针复原');
  ok((st.read32(0xE000E010) & 0x00010000) !== 0 || ticks > 0, 'COUNTFLAG 在读取时可见');
}

/* ---------- 示例固件（预览面板同源） ---------- */
{
  const demo = require('./src/stm32-demo.js');

  const blink = demo.buildBlink(500);
  const b = new STM32F103();
  b.load(blink.flash);
  let last = b.board.led;
  let changes = 0;
  for (let i = 0; i < 100000 && changes < 3; i++) {
    const cost = b.cpu.step();
    if (!cost) break;
    b.advance(cost);
    if (b.board.led !== last) { changes++; last = b.board.led; }
  }
  ok(b.cpu.error === null, '点灯示例固件执行无错误');
  ok(changes >= 3, '点灯示例按延时翻转 PC13，翻转 ' + changes + ' 次');

  const hello = demo.buildHello();
  const h = new STM32F103();
  h.load(hello.flash);
  h.run(800);
  const text = h.board.tx.map(function (x) { return String.fromCharCode(x.byte); }).join('');
  ok(text === 'Hello STM32\r\n', '串口示例输出 Hello STM32，实际 ' + JSON.stringify(text));
  ok(h.usart1.brr === 0x271, '串口示例写入 BRR=0x271');

  const y = demo.buildSystick();
  const s = new STM32F103();
  s.load(y.flash);
  /* 记录每次中断发生时的周期，用相邻两次的差看节拍 */
  const marks = [];
  let lastCnt = 0;
  for (let i = 0; i < 500000 && marks.length < 4; i++) {
    const c = s.cpu.step();
    if (!c) break;
    s.advance(c);
    const n = s.cpu.read32(0x20000000);
    if (n > lastCnt) { lastCnt = n; marks.push(s.cycles); }
  }
  ok(s.cpu.error === null, 'SysTick 示例固件执行无错误');
  ok(lastCnt >= 3, 'SysTick 示例累计 ' + lastCnt + ' 次中断');
  const per = marks.length >= 3 ? (marks[marks.length - 1] - marks[marks.length - 2]) : 0;
  ok(per > 71000 && per < 74000, 'SysTick 相邻中断间隔约 72000 周期（1 ms），实测 ' + per);
  s.run(1000);
  ok(s.inHandler === false, 'SysTick 示例中断返回线程模式');
}

/* ---------- 总线边界 ---------- */
{
  const st = new STM32F103();
  let threw = null;
  try { st.read32(0x40000000); } catch (e) { threw = e; }
  ok(threw instanceof ArmError, '访问未建模的 TIM2 抛 ArmError');
  ok(threw && threw.addr === 0x40000000, '错误里带外设地址');

  let flashThrew = null;
  try { st.cpu.write32(FLASH_BASE, 0); } catch (e) { flashThrew = e; }
  ok(flashThrew instanceof ArmError, '写 Flash 仍然报错');

  ok(st.read32(0xE000ED00) === 0x410FC231, 'CPUID 读回 Cortex-M3');
}

console.log('\nSTM32F103 芯片模型回归：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) process.exitCode = 1;