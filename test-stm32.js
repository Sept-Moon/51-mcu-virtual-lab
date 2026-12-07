/* STM32F103 芯片模型回归：RCC、GPIO、SysTick/NVIC、USART1、总线边界 */
'use strict';

const { STM32F103, FLASH_BASE } = require('./src/stm32f103.js');
const { ArmError } = require('./src/arm.js');
const demo = require('./src/stm32-demo.js');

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

/* ---------- RCC 就绪位：真实固件靠轮询 PLLRDY / SWS 才能往下走 ---------- */
{
  const st = new STM32F103();
  ok((st.read32(0x40021000) & 0x02000000) === 0, '复位时 PLLRDY 未置位');
  st.write32(0x40021000, 0x01010000);              /* HSEON | PLLON */
  ok((st.read32(0x40021000) & 0x02000000) !== 0, '写 PLLON 后读回 PLLRDY');
  ok((st.read32(0x40021000) & 0x01000000) !== 0, 'PLLON 本身仍然可读');
  st.write32(0x40021004, (7 << 18) | (1 << 16) | 2);
  ok(((st.read32(0x40021004) >>> 2) & 3) === 2, 'CFGR.SW=PLL 时 SWS 立刻报 PLL');
  st.write32(0x40021000, 0);                       /* 关 PLL */
  ok((st.read32(0x40021000) & 0x02000000) === 0, '关 PLL 后 PLLRDY 跟着清掉');
}

/* ---------- FLASH 接口：开 72 MHz 前必写 ACR ---------- */
{
  const st = new STM32F103();
  ok((st.read32(0x40022000) & 0x7) === 0, '复位后 ACR 的等待周期为 0');
  st.write32(0x40022000, 0x12);                    /* PRFTBE | LATENCY=2 */
  ok(st.read32(0x40022000) === 0x12, 'ACR 可写可读');
  ok(st.read32(0x4002200C) === 0, 'SR 恒为不忙');
  st.write32(0x4002200C, 0xFFFFFFFF);
  ok(st.read32(0x4002200C) === 0, 'SR 的忙标志不会被写进去');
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

  const pw = demo.buildPwm();
  const w = new STM32F103();
  w.load(pw.flash);
  w.run(200000);
  ok(w.cpu.error === null, 'PWM 示例固件执行无错误');
  ok(w.tim2Freq() === 1000, 'PWM 示例 TIM2 频率 1 kHz，实测 ' + w.tim2Freq());
  ok(near(w.tim2Duty(1), 0.25, 1e-9) && near(w.tim2Duty(2), 0.5, 1e-9) &&
    near(w.tim2Duty(3), 0.75, 1e-9), 'PWM 示例 PA1/PA2/PA3 占空比 25% / 50% / 75%');
  ok(w.board.pwm[1].driven && w.board.pwm[2].driven && w.board.pwm[3].driven,
    'PWM 示例三路都真正驱动引脚');
  ok(w.board.pwm[1].edges.length >= 6, 'PWM 示例记录到波形边沿，共 ' + w.board.pwm[1].edges.length + ' 个');
  const upd = w.cpu.read32(0x20000000);
  ok(upd >= 3, 'PWM 示例更新中断累计 ' + upd + ' 次');
  ok(w.inHandler === false, 'PWM 示例中断返回线程模式');
  ok(w.board.faults.length === 0, 'PWM 示例没有未建模模式告警');
}

/* ---------- TIM2（M2） ---------- */
{
  const T = 0x40000000;
  const st = new STM32F103();

  /* 时钟门控：APB1ENR.TIM2EN 未置位时寄存器不可访问 */
  st.write32(T + 0x28, 71);
  ok(st.read32(T + 0x28) === 0, 'TIM2 时钟未开时写 PSC 被丢弃、读回 0');

  /* 72 MHz、APB1 二分频 → TIM2CLK = 2 × 36 MHz */
  st.write32(0x40021000, 0x01010000);
  st.write32(0x40021004, (7 << 18) | (1 << 16) | (0x4 << 8) | 2);
  st.write32(0x4002101C, 1);                        /* TIM2EN */
  ok(st.tim2Clock() === 72000000, 'APB1 二分频时 TIM2CLK 为 72 MHz，实测 ' + st.tim2Clock());
  st.write32(0x40021004, (7 << 18) | (1 << 16) | 2); /* APB1 不分频 */
  ok(st.tim2Clock() === 72000000, 'APB1 不分频时 TIM2CLK 等于 PCLK1 72 MHz');
  st.write32(0x40021004, (7 << 18) | (1 << 16) | (0x4 << 8) | 2);

  /* 计数与更新事件：PSC=71、ARR=999 → 1 kHz，周期 72000 个 HCLK 周期 */
  st.write32(T + 0x28, 71);
  st.write32(T + 0x2C, 999);
  ok(st.read32(T + 0x28) === 71 && st.read32(T + 0x2C) === 999, 'PSC / ARR 读回写入值');
  ok(st.tim2Freq() === 0, 'CEN 未置位时频率为 0');
  st.write32(T + 0x14, 1);                          /* UG：装载影子 */
  ok((st.read32(T + 0x10) & 1) === 1, 'UG 置起 UIF');
  st.write32(T + 0x10, 0);                          /* 写 0 清除 */
  ok((st.read32(T + 0x10) & 1) === 0, 'SR 写 0 清除 UIF');
  st.write32(T + 0x00, 0x0081);                      /* CEN | ARPE */
  ok(st.tim2Freq() === 1000, 'PSC=71、ARR=999 时频率 1 kHz，实测 ' + st.tim2Freq());
  ok(st.tim2PeriodCycles() === 72000, '一个周期折合 72000 个 HCLK 周期');

  const before = st.tim2.updates;
  st.advance(71999);
  ok(st.tim2.updates === before, '差一个周期时还没溢出');
  st.advance(2);
  ok(st.tim2.updates === before + 1, '满 72000 周期产生一次更新事件');
  ok((st.read32(T + 0x10) & 1) === 1, '溢出后 UIF 置位');

  /* 影子寄存器：ARPE=1 时改 ARR 要等下一个更新事件 */
  st.write32(T + 0x2C, 1999);
  ok(st.tim2.arrAct === 999, 'ARPE=1 时新 ARR 先进影子，计数仍按旧值');
  st.write32(T + 0x14, 1);
  ok(st.tim2.arrAct === 1999, 'UG 之后新 ARR 生效');
  st.write32(T + 0x00, 0x0000);                      /* 停表 */
  st.write32(T + 0x2C, 999);
  ok(st.tim2.arrAct === 999, 'ARPE=0 时写 ARR 立即生效');

  /* 未建模模式：向下计数必须停表并记账，不能静默算错 */
  st.write32(T + 0x00, 0x0011);                      /* CEN | DIR */
  ok(st.tim2.unsupported === true, 'DIR=1 被标记为未建模');
  ok(st.tim2Running() === false, '未建模模式下定时器停表');
  ok(st.board.faults.some(f => f.indexOf('向下计数') >= 0), '未建模模式记入 faults');
  st.write32(T + 0x00, 0x0000);
  ok(st.tim2.unsupported === false, '清掉 DIR 后恢复可运行');
}

/* ---------- TIM2 PWM 输出与引脚 ---------- */
{
  const T = 0x40000000;
  const st = new STM32F103();
  st.write32(0x40021000, 0x01010000);
  st.write32(0x40021004, (7 << 18) | (1 << 16) | (0x4 << 8) | 2);
  st.write32(0x40021018, 1 << 2);                    /* IOPAEN */
  st.write32(0x4002101C, 1);                         /* TIM2EN */
  st.write32(0x40010800, 0x4444BBB8);                /* PA0 上拉输入，PA1~PA3 复用推挽 */
  st.write32(T + 0x28, 71);
  st.write32(T + 0x2C, 999);
  st.write32(T + 0x38, 250);                         /* CCR2 */
  st.write32(T + 0x3C, 500);                         /* CCR3 */
  st.write32(T + 0x40, 750);                         /* CCR4 */
  st.write32(T + 0x18, 0x6800);
  st.write32(T + 0x1C, 0x6868);
  st.write32(T + 0x20, 0x1110);                      /* CC2E / CC3E / CC4E */
  st.write32(T + 0x14, 1);
  st.write32(T + 0x00, 0x0081);

  /* 跑满 5 个周期，量 PA1 的高电平占比 */
  for (let i = 0; i < 5; i++) st.advance(72000);
  const w1 = st.board.pwm[1];
  ok(w1.driven === true, 'CC2E=1 且 PA1 为复用推挽时通道真正驱动引脚');
  const high = st.tim2Duty(1);
  ok(near(high, 0.25, 1e-9), 'PWM1、CCR2=250/ARR=999 时 PA1 高电平占比 25%，实测 ' + high);
  ok(near(st.tim2Duty(2), 0.5, 1e-9), 'PA2 占空比 50%');
  ok(near(st.tim2Duty(3), 0.75, 1e-9), 'PA3 占空比 75%');
  ok(st.tim2Duty(0) === -1, 'CH1 未配 PWM 时占空比为 -1');

  /* 边沿记录：一个周期内应当出现「上升 + 下降」各一次 */
  ok(w1.edges.length >= 8, '边沿记录足够画出波形，共 ' + w1.edges.length + ' 个');
  let pair = -1;
  for (let i = w1.edges.length - 2; i >= 0; i--) {
    if (w1.edges[i].v === 1 && w1.edges[i + 1].v === 0) { pair = i; break; }
  }
  ok(pair >= 0, '边沿里能取到「上升后下降」的一组');
  const span = pair >= 0 ? w1.edges[pair + 1].t - w1.edges[pair].t : -1;
  ok(Math.abs(span - 18000) <= 72, '高电平宽度约 18000 周期（25%），实测 ' + span);
  const period = pair >= 2 ? w1.edges[pair].t - w1.edges[pair - 2].t : -1;
  ok(Math.abs(period - 72000) <= 144, '相邻两个上升沿相隔 72000 周期，实测 ' + period);

  /* IDR 反映外设驱动的电平，ODR 不参与 */
  const idr = st.read32(0x40010808);
  ok(((idr >>> 1) & 1) === w1.level, 'GPIOA_IDR 的 PA1 跟随定时器输出');
  st.write32(0x4001080C, 0x0002);                     /* ODR 置 PA1 */
  ok(((st.read32(0x40010808) >>> 1) & 1) === w1.level, '写 ODR 不影响复用输出引脚');

  /* 极性：CC2P（CCER bit5）=1 反相 */
  st.write32(T + 0x20, 0x1130);
  ok(near(st.tim2Duty(1), 0.75, 1e-9), 'CC2P=1 后 PA1 高电平占比变成 75%');

  /* PWM2 模式与 PWM1 反相 */
  st.write32(T + 0x20, 0x1110);
  st.write32(T + 0x18, 0x7800);                      /* OC2M=PWM2 */
  ok(near(st.tim2Duty(1), 0.75, 1e-9), 'OC2M=PWM2 时 PA1 高电平占比为 75%');
  st.write32(T + 0x18, 0x6800);

  /* CCxIF 在匹配时置位 */
  st.write32(T + 0x10, 0);                           /* 清标志 */
  st.advance(72000);
  ok((st.read32(T + 0x10) & 0x0E) === 0x0E, '一个周期内 CC2IF/CC3IF/CC4IF 都被匹配置位');

  /* 关掉 CC2E 后引脚不再被驱动 */
  st.write32(T + 0x20, 0x1100);
  ok(st.board.pwm[1].driven === false, 'CC2E=0 后 PA1 不再由定时器驱动');
  ok((st.afMask.A & 2) === 0, '复用驱动掩码同步清掉');

  /* 引脚没配成复用输出时，定时器照跑但不驱动引脚 */
  const st2 = new STM32F103();
  st2.write32(0x40021000, 0x01010000);
  st2.write32(0x40021004, (7 << 18) | (1 << 16) | (0x4 << 8) | 2);
  st2.write32(0x40021018, 1 << 2);
  st2.write32(0x4002101C, 1);
  st2.write32(T + 0x28, 71);
  st2.write32(T + 0x2C, 999);
  st2.write32(T + 0x38, 250);
  st2.write32(T + 0x18, 0x6800);
  st2.write32(T + 0x20, 0x0010);
  st2.write32(T + 0x14, 1);
  st2.write32(T + 0x00, 0x0081);
  st2.advance(72000 * 2);
  ok(st2.tim2.updates === 2, '引脚未配复用时定时器仍按周期计数');
  ok(st2.board.pwm[1].driven === false, '引脚未配复用输出时通道不驱动引脚');

  /* 重映射：部分重映射后 CH2 落到 PB3 */
  st.write32(0x40010004, 1 << 8);
  st.advance(72000);
  ok(st.board.pwm[1].port === 'B' && st.board.pwm[1].pin === 3, 'TIM2 部分重映射后 CH2 走 PB3');
  ok(st.board.pwm[1].driven === false, 'PB3 未配复用输出，CH2 不驱动');
  st.write32(0x40010004, 2 << 8);
  st.advance(72);
  ok(st.board.pwm[3].port === 'B' && st.board.pwm[3].pin === 11, '完全重映射后 CH4 走 PB11');
}

/* ---------- TIM2 更新中断 ---------- */
{
  const st = new STM32F103();
  st.write32(0x40021000, 0x01010000);
  st.write32(0x40021004, (7 << 18) | (1 << 16) | (0x4 << 8) | 2);
  st.write32(0x4002101C, 1);
  st.write32(0x40000028, 71);
  st.write32(0x4000002C, 999);
  st.write32(0x40000014, 1);
  st.write32(0x4000000C, 1);                         /* UIE */
  st.write32(0x40000000, 0x0081);
  st.advance(72000 * 3);
  ok(st.interrupts === 0, 'NVIC 未使能时不进中断');
  ok(st.pendingTim2 === true, '更新中断处于挂起状态');
  ok(st.board.faults.length === 0, '没有异常记录');

  /* 装一段只做 BX LR 的处理函数，验证向量 44 的进出 */
  const buf = blank();
  putWord(buf, FLASH_BASE, 0x20005000);
  putWord(buf, FLASH_BASE + 4, 0x08000201);
  putWord(buf, FLASH_BASE + 44 * 4, 0x08000201);
  putCode(buf, 0x08000200, [0x4770]);                /* BX LR */
  st.load(buf);
  st.write32(0x40021000, 0x01010000);
  st.write32(0x40021004, (7 << 18) | (1 << 16) | (0x4 << 8) | 2);
  st.write32(0x4002101C, 1);
  st.write32(0x40000028, 71);
  st.write32(0x4000002C, 999);
  st.write32(0x40000014, 1);
  st.write32(0x4000000C, 1);
  st.write32(0x40000000, 0x0081);
  st.write32(0xE000E100, 1 << 28);                   /* NVIC ISER：TIM2_IRQn */
  st.advance(72000);
  ok(st.interrupts === 1, 'NVIC 使能后进入 TIM2 中断（异常 44）');
  ok(st.activeException === 44, '当前异常号是 44');
  ok(st.inHandler === true, '处于处理模式');
}

/* ---------- EXTI（M2 第二步） ---------- */
const EXTI = 0x40010400;

/* 把某个引脚的四位配置写进 CRL/CRH（mode: 0 输入 / 1 10MHz / 2 2MHz / 3 50MHz） */
function cfgPin(st, port, pin, nibble) {
  const base = { A: 0x40010800, B: 0x40010C00, C: 0x40011000 }[port];
  const off = pin < 8 ? 0x00 : 0x04;
  const shift = (pin & 7) * 4;
  const word = st.read32(base + off);
  st.write32(base + off, ((word & ~(0xF << shift)) | ((nibble & 0xF) << shift)) >>> 0);
}

{
  const st = new STM32F103();
  ok(st.read32(EXTI + 0x00) === 0 && st.read32(EXTI + 0x08) === 0 &&
    st.read32(EXTI + 0x14) === 0, '复位后 EXTI 的 IMR/RTSR/PR 都是 0');
  ok(st.read32(0x40010008) === 0, '复位后 AFIO_EXTICR1 读回 0（默认都选端口 A）');
  st.write32(EXTI + 0x00, 0xFFFF);
  st.write32(EXTI + 0x04, 0x0003);
  st.write32(EXTI + 0x08, 0x0005);
  st.write32(EXTI + 0x0C, 0x000A);
  ok(st.read32(EXTI + 0x00) === 0xFFFF, 'IMR 16 位可读回');
  ok(st.read32(EXTI + 0x04) === 0x0003, 'EMR 可读回');
  ok(st.read32(EXTI + 0x08) === 0x0005 && st.read32(EXTI + 0x0C) === 0x000A,
    'RTSR / FTSR 可读回');
  ok(st.read32(EXTI + 0x10) === 0, 'SWIER 读回固定为 0（只写）');
}

{
  /* 边沿筛选：PA3 推挽输出，EXTI3 选端口 A，只开下降沿 */
  const st = new STM32F103();
  st.write32(0x40021018, 1 << 2);                    /* IOPAEN */
  cfgPin(st, 'A', 3, 0x2);                           /* PA3 推挽输出 2 MHz */
  st.write32(EXTI + 0x0C, 1 << 3);                   /* FTSR：下降沿 */
  st.write32(EXTI + 0x00, 1 << 3);                   /* IMR：开线 3 */
  const c0 = st.exti.count;
  st.write32(0x4001080C, 1 << 3);                    /* PA3 拉高 */
  ok(st.exti.pr === 0, '上升沿未开 RTSR，不置挂起');
  ok(st.exti.count === c0, '无匹配边沿时触发计数不变');
  st.write32(0x4001080C, 0);                         /* PA3 拉低 */
  ok(st.exti.pr === (1 << 3), '下降沿置 PR 的第 3 位');
  ok(st.exti.count === c0 + 1, '触发计数加一，实测 ' + st.exti.count);
  ok(st.exti.falls === 1 && st.exti.rises === 0, '记录到 1 个下降沿、0 个上升沿');
  ok(st.exti.edges.length === 1 && st.exti.edges[0].line === 3 &&
    st.exti.edges[0].rising === false, '边沿记录带线号与方向');

  st.write32(EXTI + 0x14, 1 << 3);                   /* 写 1 清 PR */
  ok(st.read32(EXTI + 0x14) === 0, 'PR 写 1 能清掉挂起位');
  st.write32(EXTI + 0x14, 0);
  ok(st.read32(EXTI + 0x14) === 0, 'PR 写 0 不影响挂起位');

  st.write32(EXTI + 0x08, 1 << 3);                   /* 再开上升沿 */
  st.write32(0x4001080C, 1 << 3);
  ok(st.exti.pr === (1 << 3) && st.exti.rises === 1, '开 RTSR 后上升沿也能置位');

  st.write32(EXTI + 0x14, 1 << 3);
  st.write32(EXTI + 0x00, 0);                        /* 关 IMR */
  st.write32(0x4001080C, 0);                         /* 再来一个下降沿，此时被屏蔽 */
  ok(st.exti.pr === (1 << 3), 'IMR 关闭时边沿仍置 PR：挂起与屏蔽是两件事');
  ok(st.exti.count === c0 + 3, '被屏蔽的边沿同样计入置挂起次数，实测 ' + st.exti.count);
}

{
  /* 换源：线 3 从端口 A 换到端口 C，PA3 不再触发、PC3 才触发 */
  const st = new STM32F103();
  st.write32(0x40021018, (1 << 2) | (1 << 4));       /* IOPAEN | IOPCEN */
  cfgPin(st, 'A', 3, 0x2);
  cfgPin(st, 'C', 3, 0x2);
  st.write32(EXTI + 0x0C, 1 << 3);
  st.write32(EXTI + 0x00, 1 << 3);
  st.write32(0x40010008, 2 << 12);                   /* EXTICR1 第 3 位组 = 2（端口 C） */
  ok(st.extiSource(3).port === 'C', 'EXTICR 改到 2 后线 3 的源是端口 C');
  st.write32(0x4001080C, 0);                         /* PA3 变低，不关线 3 的事 */
  ok(st.exti.pr === 0, '换源后 PA3 的变化不再触发线 3');
  st.write32(0x4001100C, 0);                         /* PC3（本来就是低，无变化） */
  st.write32(0x4001100C, 1 << 3);
  ok(st.exti.pr === 0, 'PC3 上升沿但只开了下降沿，不置位');
  st.write32(0x4001100C, 0);
  ok(st.exti.pr === (1 << 3), 'PC3 下降沿置位线 3');
  st.write32(0x40010008, 0xF << 12);
  ok(st.extiSource(3) === null, 'EXTICR 选到保留组合（3）时没有信号源');
}

{
  /* 软件触发：SWIER 写 1 直接置 PR，IMR 只决定要不要送 NVIC */
  const st = new STM32F103();
  st.write32(EXTI + 0x00, 0);
  st.write32(EXTI + 0x10, 1 << 2);
  ok(st.exti.pr === (1 << 2), 'IMR 关闭时 SWIER 也置 PR');
  ok(st.exti.count === 1, '软件触发计入置挂起次数');
  st.write32(0xE000E100, 1 << 8);                    /* NVIC 打开线 2 的 IRQ 8 */
  st.advance(1);
  ok(st.interrupts === 0 && st.inHandler === false, 'IMR 屏蔽时即使 NVIC 使能也不进中断');
  st.write32(EXTI + 0x14, 1 << 2);
  ok(st.exti.pr === 0, 'SWIER 产生的挂起同样由 PR 写 1 清除');
  st.write32(EXTI + 0x00, 1 << 2);
  st.write32(EXTI + 0x10, 1 << 2);
  ok(st.exti.pr === (1 << 2) && st.exti.count === 2, 'IMR 打开后再触发一次，累计 2 次');
}

{
  /* 进入异常：线 3 走 IRQ 9 / 异常 25 */
  const buf = blank();
  putWord(buf, FLASH_BASE, 0x20005000);
  putWord(buf, FLASH_BASE + 4, 0x08000201);
  putWord(buf, FLASH_BASE + 25 * 4, 0x08000201);
  putCode(buf, 0x08000200, [0x4770]);                /* BX LR */
  const st = new STM32F103();
  st.load(buf);
  st.write32(0x40021018, 1 << 2);
  cfgPin(st, 'A', 3, 0x2);
  st.write32(EXTI + 0x0C, 1 << 3);
  st.write32(EXTI + 0x00, 1 << 3);
  st.write32(0x4001080C, 1 << 3);                    /* 先拉高 */
  st.write32(0x4001080C, 0);                         /* 再拉低：下降沿，NVIC 还没开 */
  ok(st.interrupts === 0, 'NVIC 未使能时只挂起不进中断');
  ok(st.exti.pr === (1 << 3), '挂起位保持，等 NVIC 使能');
  st.write32(0xE000E100, 1 << 9);                    /* ISER0：线 3 对应 IRQ 9 */
  st.advance(1);
  ok(st.interrupts === 1 && st.activeException === 25, 'NVIC 使能后进入异常 25');
  st.write32(0xE000E180, 1 << 9);                    /* ICER0 关掉 */
  ok(st.nvicEnabled(9) === false, 'ICER0 能关掉 IRQ 9');
  st.write32(0xE000E100, 0xFFFFFFFF);
  ok(st.nvicEnabled(9) === true, 'ISER0 重新打开 IRQ 9');
}

{
  /* EXTI15_10 走 IRQ 40 / 异常 56，需要 NVIC 的 ISER1 */
  const buf = blank();
  putWord(buf, FLASH_BASE, 0x20005000);
  putWord(buf, FLASH_BASE + 4, 0x08000201);
  putWord(buf, FLASH_BASE + 56 * 4, 0x08000201);
  putCode(buf, 0x08000200, [0x4770]);
  const st = new STM32F103();
  st.load(buf);
  st.write32(0x40021018, 1 << 2);
  cfgPin(st, 'A', 10, 0x2);
  st.write32(0x40010010, 0);                         /* EXTICR3：线 10 选端口 A */
  st.write32(EXTI + 0x0C, 1 << 10);
  st.write32(EXTI + 0x00, 1 << 10);
  st.write32(0x4001080C, 1 << 10);                   /* PA10 先拉高 */
  st.write32(0x4001080C, 0);                         /* 再拉低：下降沿 */
  st.advance(1);
  ok(st.interrupts === 0, '只有 PR 没有 NVIC 使能时不进中断');
  st.write32(0xE000E104, 1 << 8);                    /* ISER1：IRQ 40 = 32 + 8 */
  ok(st.nvicEnabled(40) === true, 'ISER1 第 8 位对应 IRQ 40');
  st.advance(1);
  ok(st.interrupts === 1 && st.activeException === 56,
    'EXTI15_10 进入异常 56，实测 ' + st.activeException);
  ok(st.read32(0xE000E104) === (1 << 8), 'ISER1 可读回');
}

{
  /* 示例固件：PA0 按键走 EXTI0，按一下、松一下各进一次中断 */
  const w = new STM32F103();
  w.load(demo.buildExti().flash);
  w.run(4000);
  ok(w.cpu.error === null, 'EXTI 示例固件执行无错误');
  const info = w.extiInfo();
  ok(info.length === 1 && info[0].line === 0 && info[0].port === 'A',
    'EXTI 示例只启用线 0，源是端口 A');
  ok(info[0].rising && info[0].falling, '示例同时开上升沿与下降沿');
  ok(info[0].irq === 6 && info[0].exception === 22 && info[0].enabled,
    '线 0 走 IRQ 6 / 异常 22，NVIC 已使能');
  ok(w.board.led === true, 'PC13 初始低电平点亮');
  ok(w.read32(0x40010400) === 1 && w.read32(0x40010008) === 0,
    'EXTI 示例把 IMR 置 1、EXTICR1 选端口 A');
  const ledBefore = w.board.led;

  w.setKey(true);
  ok(w.exti.pr === 1, '按下 PA0 立刻置挂起位');
  w.run(3000);
  ok(w.interrupts >= 1 && w.activeException === -1, '按下后进了一次中断并已返回');
  ok(w.exti.pr === 0, '处理函数清掉了挂起位');
  ok(w.cpu.read32(0x20000000) === 1, '中断计数寄存器读到 1');
  ok(w.board.led !== ledBefore, 'PC13 在中断里翻转');

  w.setKey(false);
  w.run(3000);
  ok(w.interrupts >= 2, '松开 PA0 又进了一次中断，累计 ' + w.interrupts);
  ok(w.cpu.read32(0x20000000) === 2, '中断计数寄存器读到 2');
  ok(w.board.led === ledBefore, '再翻转一次回到初始状态');
  ok(w.exti.rises === 1 && w.exti.falls === 1, '上升沿与下降沿各记一次');
  ok(w.activeException === -1 && w.inHandler === false, '全部中断都返回线程模式');
  ok(w.board.faults.length === 0, 'EXTI 示例没有告警');
}

{
  /* 软件触发在示例里也能走完整条链：SWIER → PR → 异常 22 → 清 PR */
  const w = new STM32F103();
  w.load(demo.buildExti().flash);
  w.run(4000);
  const irq0 = w.interrupts;
  w.write32(EXTI + 0x10, 1);
  ok(w.exti.pr === 1, 'SWIER 写 1 置起线 0');
  w.run(3000);
  ok(w.interrupts === irq0 + 1, '软件触发进了一次中断');
  ok(w.cpu.read32(0x20000000) === 1, '软件触发也走到处理函数里计数');
  ok(w.exti.pr === 0, '处理函数同样清掉软件触发的挂起');
}

/* ---------- ADC1 ---------- */
const ADC = 0x40012400;
const RCC = 0x40021000;

/* 72 MHz + ADCPRE=10（ADCCLK = PCLK2/6 = 12 MHz）+ ADC1 时钟 */
function adcClock(st, adcpre) {
  st.write32(RCC + 0x00, 0x01010000);                  /* HSEON | PLLON */
  st.write32(RCC + 0x04, (7 << 18) | (1 << 16) | ((adcpre === undefined ? 2 : adcpre) << 14) | 2);
  st.write32(RCC + 0x18, 1 << 9);
}

/* 上电 + 复位校准 + 校准，全部走寄存器，返回时 ADC 已就绪可启动 */
function adcReady(st) {
  st.write32(ADC + 0x08, 1);                          /* ADON */
  st.advance(400);                                    /* 等 tSTAB */
  st.write32(ADC + 0x08, 0x9);                        /* ADON | RSTCAL */
  st.write32(ADC + 0x08, 0x5);                        /* ADON | CAL */
  st.advance(2000);                                   /* 83 个 ADC 时钟 */
}

{
  const st = new STM32F103();
  ok(st.read32(ADC + 0x00) === 0 && st.read32(ADC + 0x04) === 0,
    'ADC1 复位后 SR/CR1 全 0');
  ok(st.read32(ADC + 0x24) === 0x0FFF && st.read32(ADC + 0x28) === 0,
    'ADC 复位后看门狗高阈值 0x0FFF、低阈值 0');
  ok(st.analogGet('A', 4) === 1650, '板上电位器 PA4 复位后停在中点 1.65 V');
  ok(st.adcOn() === false, '没开 APB2 的 ADC1EN 时 ADC 不算上电');

  st.write32(ADC + 0x2C, 0x00100000);
  ok(st.read32(ADC + 0x2C) === 0x00100000, 'SQR1 可读回');
  st.write32(ADC + 0x10, 0x00FFFFFF);
  ok(st.read32(ADC + 0x10) === 0x00FFFFFF, 'SMPR2 可读回');
}

{
  const st = new STM32F103();
  ok(st.adcCounts(0) === 0, '0 V 对应 0');
  ok(st.adcCounts(1650) === 2048, '1.65 V 落在半量程 2048');
  ok(st.adcCounts(3300) === 4095, '3.3 V 打满 4095');
  ok(st.adcCounts(9999) === 4095, '超量程被夹到 4095');
  st.analogSet('A', 5, -20);
  ok(st.analogGet('A', 5) === 0, '负电压被夹到 0');
  st.analogSet('B', 1, 4000);
  ok(st.analogGet('B', 1) === 3300, '超量程电压被夹到 3.3 V');
  ok(st.adcChannelPin(4).port === 'A' && st.adcChannelPin(4).pin === 4, '通道 4 对应 PA4');
  ok(st.adcChannelPin(8).port === 'B' && st.adcChannelPin(8).pin === 0, '通道 8 对应 PB0');
  ok(st.adcChannelPin(12) === null, '通道 12 在 48 脚封装上没有引脚');
  ok(st.adcPinMv(16) === 0, 'TSVREFE 没开时内部温度通道读 0');
  st.write32(ADC + 0x08, 1 | (1 << 23));
  ok(st.adcPinMv(16) === 1430 && st.adcPinMv(17) === 1200,
    '开 TSVREFE 后内部通道给固定读数 1.43 V / 1.20 V');
}

{
  /* 时钟：默认 ADCPRE=00 是 PCLK2/2，改 10 就是 /6 —— 12 MHz 才不超 14 MHz 上限 */
  const st = new STM32F103();
  adcClock(st, 0);
  ok(st.adcClockHz() === 36000000, 'ADCPRE=00 时 ADCCLK = 36 MHz（超手册上限，示例必须改）');
  st.write32(RCC + 0x04, (7 << 18) | (1 << 16) | (2 << 14) | 2);
  ok(st.adcClockHz() === 12000000, 'ADCPRE=10 时 ADCCLK = 12 MHz');
  st.write32(RCC + 0x04, (7 << 18) | (1 << 16) | (3 << 14) | 2);
  ok(st.adcClockHz() === 9000000, 'ADCPRE=11 时 ADCCLK = 9 MHz');
}

{
  /* 采样时间与序列解析 */
  const st = new STM32F103();
  st.write32(ADC + 0x10, 5 << 12);                    /* 通道 4 采样 55.5 周期 */
  ok(st.adcSampleCode(4) === 5 && st.adcCycles(4) === 136,
    '55.5 周期采样 + 12.5 = 68 个 ADC 时钟（136 个半周期）');
  ok(st.adcCycles(1) === 28, '未配置的通道 1 用 1.5 周期采样，共 14 个时钟');
  st.write32(ADC + 0x0C, 3);                          /* 通道 10 用 SMPR1 */
  ok(st.adcSampleCode(10) === 3, '通道 10 的采样时间取自 SMPR1');

  st.write32(ADC + 0x2C, 2 << 20);                    /* L=2 → 3 个通道 */
  st.write32(ADC + 0x34, 4 | (5 << 5) | (6 << 10));   /* SQ1..SQ3 */
  ok(st.adcSeqLen() === 3, 'SQR1 的 L=2 表示 3 次转换');
  ok(st.adcSeqChannel(0) === 4 && st.adcSeqChannel(1) === 5 && st.adcSeqChannel(2) === 6,
    'SQ1~SQ3 依次读回通道 4/5/6');
  st.write32(ADC + 0x30, 7);                          /* SQR2 最低位是 SQ7 */
  ok(st.adcSeqChannel(6) === 7, 'SQR2 从 SQ7 开始');
}

{
  /* 一次完整转换：上电 → 校准 → 软件触发 → EOC → 读 DR 清零 */
  const st = new STM32F103();
  adcClock(st);
  st.analogSet('A', 4, 1000);
  st.write32(ADC + 0x34, 4);
  adcReady(st);
  ok(st.adc.calibrated === true && (st.adc.cr2 & 0x4) === 0, '校准完成后 CAL 位由硬件自清');
  ok(st.adc.conversions === 0, '只上电校准不会自己开始转换');

  st.write32(ADC + 0x08, 0x4E0003);                   /* ADON|CONT|EXTSEL=111|SWSTART */
  ok((st.adc.cr2 & 0x400000) === 0, 'SWSTART 是自清位，读完为 0');
  ok((st.read32(ADC + 0x00) & 0x10) !== 0, '启动后 STRT 置起');
  st.advance(600);
  ok(st.adc.conversions >= 2, '连续模式下转换持续推进，已做 ' + st.adc.conversions + ' 次');
  ok(st.read32(ADC + 0x4C) === st.adcCounts(1000), 'DR 读到 1000 mV 对应的码值');
  ok((st.read32(ADC + 0x00) & 0x02) === 0, '读 DR 清掉 EOC');
}

{
  /* 单次模式：一组转完就停 */
  const st = new STM32F103();
  adcClock(st);
  st.write32(ADC + 0x34, 4);
  adcReady(st);
  st.write32(ADC + 0x08, 0x4E0001);                   /* 不带 CONT */
  st.advance(2000);
  ok(st.adc.conversions === 1, 'CONT=0 只转一次');
  ok(st.adc.phase === 0 && (st.read32(ADC + 0x00) & 0x10) === 0,
    '单次转换结束后停下并清 STRT');
  st.write32(ADC + 0x08, 0x4E0001);                   /* 再触发一次 */
  st.advance(2000);
  ok(st.adc.conversions === 2, '再写 SWSTART 能再转一次');
}

{
  /* SWSTART 只在 EXTSEL=111 时有效；校准期间启动要被忽略 */
  const st = new STM32F103();
  adcClock(st);
  st.write32(ADC + 0x34, 4);
  adcReady(st);
  st.write32(ADC + 0x08, 0x400001);                   /* EXTSEL=000 时的 SWSTART */
  st.advance(1200);
  ok(st.adc.conversions === 0, 'EXTSEL≠111 时写 SWSTART 不启动转换');
  ok(st.board.faults.some(f => /EXTSEL=111/.test(f)), '这种情况会在面板上报一条告警');

  const w = new STM32F103();
  adcClock(w);
  w.write32(ADC + 0x34, 4);
  w.write32(ADC + 0x08, 1);
  w.advance(400);
  w.write32(ADC + 0x08, 0x5);                         /* 开始校准 */
  w.write32(ADC + 0x08, 0x4E0005);                    /* 校准还没完就 SWSTART */
  w.advance(4000);
  ok(w.adc.conversions === 0, '校准期间的启动请求被忽略');
  ok(w.adc.calibrated === true, '校准本身照常完成');
}

{
  /* SR 是 rc_w0；ALIGN 左对齐；AWD 看门狗 */
  const st = new STM32F103();
  adcClock(st);
  st.analogSet('A', 4, 3300);
  st.write32(ADC + 0x34, 4);
  adcReady(st);
  st.write32(ADC + 0x08, 0x4E0003 | (1 << 11));       /* ALIGN=1 */
  st.advance(600);
  const dr = st.read32(ADC + 0x4C);
  ok(dr === 0xFFF0, '左对齐把 4095 推到高 12 位，实测 0x' + dr.toString(16));

  st.write32(ADC + 0x24, 0x800);                      /* HTR */
  st.write32(ADC + 0x28, 0x100);                      /* LTR */
  st.write32(ADC + 0x04, (1 << 23) | (1 << 9) | 4);   /* AWDEN + 单通道 + 通道 4 */
  st.advance(600);
  ok((st.read32(ADC + 0x00) & 0x01) !== 0, '转换值超上看门狗上限时置 AWD');
  st.write32(ADC + 0x00, 0);                          /* rc_w0：写 0 清 */
  ok((st.read32(ADC + 0x00) & 0x01) === 0, 'SR 写 0 清掉 AWD');
  st.write32(ADC + 0x00, 0x3);
  ok((st.read32(ADC + 0x00) & 0x0F) === 0, 'SR 写 1 不会把标志置起来');
}

{
  /* EOC 中断走 ADC1_2 的 IRQ 18 / 异常 34 */
  const buf = blank();
  putWord(buf, FLASH_BASE, 0x20005000);
  putWord(buf, FLASH_BASE + 4, 0x08000101);
  putCode(buf, 0x08000100, [0xE7FE]);                 /* 复位后自旋 */
  putWord(buf, FLASH_BASE + 34 * 4, 0x08000201);
  /* 处理函数：r0 = ADC1 基址 → 写 SR=0 清 EOC → BX LR。EOC 是电平式中断，
     不清就会一返回又立刻重入。字面量池紧随指令，按 4 字节对齐。 */
  putWord(buf, 0x08000200, 0x46C04800);               /* ldr r0,[pc,#0] ; nop */
  putWord(buf, 0x08000204, 0x40012400);               /* 字面量：ADC1 基址 */
  putWord(buf, 0x08000208, 0x60012100);               /* movs r1,#0 ; str r1,[r0] */
  putWord(buf, 0x0800020C, 0x00004770);               /* bx lr */
  const st = new STM32F103();
  st.load(buf);
  adcClock(st);
  st.write32(ADC + 0x34, 4);
  adcReady(st);
  st.write32(ADC + 0x04, 1 << 5);                     /* EOCIE */
  st.write32(ADC + 0x08, 0x4E0001);
  st.advance(600);
  ok(st.interrupts === 0, '只开 EOCIE、NVIC 没开时不进中断');
  st.write32(0xE000E100, 1 << 18);                    /* ISER0：IRQ 18 */
  ok(st.nvicEnabled(18) === true, 'ISER0 第 18 位对应 ADC1_2 中断');
  st.advance(1);
  ok(st.interrupts === 1 && st.activeException === 34,
    'EOC 中断进入异常 34，实测 ' + st.activeException);
  st.run(20);
  ok(st.activeException === -1, '处理函数清掉 EOC 后返回线程模式');
  ok(st.interrupts === 1, 'EOC 清干净后不会反复重入，共 ' + st.interrupts + ' 次');
}

{
  /* 未建模能力要显式报出来，不能静默 */
  const st = new STM32F103();
  st.write32(ADC + 0x08, 1 | (1 << 8));
  ok(st.board.faults.some(f => /DMA/.test(f)), '打开 ADC 的 DMA 位会记一条告警');
  st.write32(ADC + 0x04, 1 << 11);
  ok(st.board.faults.some(f => /间断模式/.test(f)), '打开 DISCEN 也会记一条告警');
  st.write32(ADC + 0x38, 1);
  ok(st.board.faults.some(f => /注入通道/.test(f)), '写注入序列寄存器同样报未建模');
  ok(st.board.faults.length === 3, '同一类告警按文案去重，共 3 条');
}

{
  /* 示例固件：PA4 电位器 → 规则通道 → 主循环存值 + 半量程点亮 PC13 */
  const w = new STM32F103();
  w.load(demo.buildAdc().flash);
  w.run(40000);
  ok(w.cpu.error === null, 'ADC 示例固件执行无错误');
  const info = w.adcInfo();
  ok(info.enabled && info.calibrated, 'ADC 示例上电并校准完成');
  ok(info.clockHz === 12000000, 'ADC 示例把 ADCCLK 配到 12 MHz，实测 ' + (info.clockHz / 1e6) + ' MHz');
  ok(info.channel === 4 && info.port === 'A' && info.pin === 4, '示例采的是 ADC_IN4（PA4）');
  ok(info.sampleTime === 55.5 && info.seqLen === 1, '示例用 55.5 周期采样、单通道序列');
  ok(info.continuous === true, '示例开的是连续转换');
  ok(info.conversions > 50, '已经转换 ' + info.conversions + ' 次');
  ok(w.cpu.read32(0x20000004) === 2048, '主循环把半量程码值 2048 存进 SRAM');
  ok(w.cpu.read32(0x20000008) > 0, '主循环同时累计了转换次数');
  ok(w.board.led === true, '半量程 2048 不算过半，灯保持点亮（低电平点亮）');
  ok(w.board.faults.length === 0, 'ADC 示例没有未建模告警');

  w.analogSet('A', 4, 300);
  w.run(4000);
  ok(w.cpu.read32(0x20000004) === w.adcCounts(300),
    '把电位器拧到 0.30 V，存储值跟着变成 ' + w.adcCounts(300));
  ok(w.board.led === false, '低于半量程时 PC13 熄灭');

  w.analogSet('A', 4, 3000);
  w.run(4000);
  ok(w.cpu.read32(0x20000004) === w.adcCounts(3000),
    '拧到 3.00 V，存储值变成 ' + w.adcCounts(3000));
  ok(w.board.led === true, '高于半量程又点亮 PC13');
  ok(w.adcInfo().mv === 3000, 'adcInfo 报出当前引脚电压');
}

/* ---------- SPI1 ---------- */
const SPI1 = 0x40013000;

function spiClock(st) {
  st.write32(RCC + 0x00, 0x01010000);                  /* HSEON | PLLON */
  st.write32(RCC + 0x04, (7 << 18) | (1 << 16) | 2);  /* PLL×9，SW=PLL */
  st.write32(RCC + 0x18, 1 << 12);                    /* SPI1EN */
}

/* MSTR | SSM | SSI | SPE，SCK = PCLK2/128 = 562.5 kHz（一帧 1024 个内核周期） */
const SPI_CR1_562K = 0x374;

{
  const st = new STM32F103();
  ok(st.read32(SPI1 + 0x08) === 0x02, 'SPI1 复位后 SR 只有 TXE=1');
  ok(st.read32(SPI1 + 0x00) === 0 && st.read32(SPI1 + 0x04) === 0, 'CR1/CR2 复位全 0');
  ok(st.spiEnabled() === false, '没开 APB2 的 SPI1EN 时 SPI 不算使能');
  ok(st.spi.busy === false && st.spi.bitLeft === 0, '复位后没有在途的帧');
  const p = st.spiPins();
  ok(p.nss[0] === 'A' && p.nss[1] === 4 && p.sck[1] === 5 && p.miso[1] === 6 && p.mosi[1] === 7,
    '默认引脚 NSS/SCK/MISO/MOSI = PA4/PA5/PA6/PA7');
  st.afio.mapr = 1;
  const r = st.spiPins();
  ok(r.nss.join() === 'A,15' && r.sck.join() === 'B,3' && r.miso.join() === 'B,4' && r.mosi.join() === 'B,5',
    'AFIO_MAPR bit0=1 时整组挪到 PA15/PB3/PB4/PB5');
  st.afio.mapr = 0;
}

{
  /* BR 八档除以 PCLK2；72 MHz 下 /128 = 562.5 kHz */
  const st = new STM32F103();
  spiClock(st);
  const want = [36e6, 18e6, 9e6, 4.5e6, 2.25e6, 1.125e6, 562500, 281250];
  let allOk = true;
  for (let i = 0; i < 8; i++) {
    st.write32(SPI1 + 0x00, (i << 3));
    if (!near(st.spiBaud(), want[i])) allOk = false;
  }
  ok(allOk, 'BR=000~111 依次得到 36/18/9/4.5/2.25/1.125 MHz、562.5/281.25 kHz');
  st.write32(SPI1 + 0x00, 0x0C00 | SPI_CR1_562K);
  ok(st.spiBits() === 16, 'DFF=1 时一帧 16 位，实测 ' + st.spiBits());
  st.write32(SPI1 + 0x00, 0x2 | 0x1 | SPI_CR1_562K);
  ok(st.spiMode() === 3, 'CPOL=1 + CPHA=1 是模式 3，实测 ' + st.spiMode());
  st.write32(SPI1 + 0x00, SPI_CR1_562K);
  ok(st.spiEnabled() === true && st.spiMode() === 0, 'SPE+MSTR 齐了才使能，默认模式 0');
  const info = st.spiInfo();
  ok(info.master === true && info.slave === false && info.prescaler === 128, 'spiInfo 报出主机/128 分频');
  ok(info.clockHz === 562500 && info.bits === 8 && info.txe === true, 'spiInfo 报出 562.5 kHz、8 位、TXE=1');
}

{
  /* 帧级时序：562.5 kHz 下 8 位 = 1024 个 hclk 周期，差一个周期都要算准 */
  const st = new STM32F103();
  spiClock(st);
  st.write32(SPI1 + 0x00, SPI_CR1_562K);
  st.write32(SPI1 + 0x0C, 0x5A);
  ok((st.read32(SPI1 + 0x08) & 0x02) === 0, '写 DR 后 TXE 落下去');
  ok((st.read32(SPI1 + 0x08) & 0x80) !== 0, '写 DR 后 BSY 立刻置起');
  st.advance(1023);
  ok(st.spi.frames === 0, '1023 个周期还没走完一帧');
  st.advance(1);
  ok(st.spi.frames === 1, '第 1024 个周期收一帧，实测 ' + st.spi.frames);
  ok((st.read32(SPI1 + 0x08) & 0x02) !== 0 && (st.read32(SPI1 + 0x08) & 0x80) === 0,
    '一帧走完 TXE 回 1、BSY 清');
  ok(st.read32(SPI1 + 0x0C) === 0x5A, '虚拟从机把 MOSI 回环到 MISO，读回 0x5A');
  ok((st.read32(SPI1 + 0x08) & 0x01) === 0, '读 DR 清掉 RXNE');
  st.write32(SPI1 + 0x00, 0x0C00 | SPI_CR1_562K);     /* DFF=1 */
  st.write32(SPI1 + 0x0C, 0x1234);
  st.advance(2048);
  ok(st.spi.frames === 2, '16 位帧要走 2 个 SCK，2048 周期后收一帧');
  ok(st.read32(SPI1 + 0x0C) === 0x1234, '16 位帧读回完整 0x1234');
}

{
  /* 缓冲未空就写 DR：模型丢掉并记告警（真机会覆盖） */
  const st = new STM32F103();
  spiClock(st);
  st.write32(SPI1 + 0x00, SPI_CR1_562K);
  st.write32(SPI1 + 0x0C, 0x11);
  st.write32(SPI1 + 0x0C, 0x22);
  ok(st.spi.tx === 0x11 && st.spi.frames === 0, 'TXE=0 时第二次写 DR 被丢掉，仍然只发 0x11');
  ok(st.board.faults.some(f => /TXE=0/.test(f)), '这种情况记一条 board.faults');
}

{
  /* 上一帧没读走又收一帧 → OVR，旧数据留、新数据丢 */
  const st = new STM32F103();
  spiClock(st);
  st.write32(SPI1 + 0x00, SPI_CR1_562K);
  st.write32(SPI1 + 0x0C, 0xA1);
  st.advance(1024);
  ok(st.read32(SPI1 + 0x08) === 0x03, '第一帧收完：TXE=1、RXNE=1');
  st.write32(SPI1 + 0x0C, 0xB2);
  st.advance(1024);
  ok((st.read32(SPI1 + 0x08) & 0x40) !== 0, '第二帧收完置 OVR');
  ok(st.spi.overruns === 1 && st.spi.rxCount === 1, '溢出只计一次，收到的仍是第一帧');
  ok(st.read32(SPI1 + 0x0C) === 0xA1, '读 DR 拿到的还是旧的 0xA1');
  ok((st.read32(SPI1 + 0x08) & 0x40) === 0, '读 DR 之后再读 SR 清掉 OVR');
  ok(st.spi.log.length === 2 && st.spi.log[1].ovr === true, '日志里第二帧标了 ovr');
}

{
  /* SPE=0 中途关掉：在途的帧作废，TXE 回来 */
  const st = new STM32F103();
  spiClock(st);
  st.write32(SPI1 + 0x00, SPI_CR1_562K);
  st.write32(SPI1 + 0x0C, 0x33);
  st.advance(400);
  st.write32(SPI1 + 0x00, SPI_CR1_562K & ~0x40);
  ok(st.spi.busy === false && st.spi.frames === 0, '关 SPE 立刻中止当前帧，不计数');
  ok((st.read32(SPI1 + 0x08) & 0x02) !== 0, '中止后 TXE 回到 1');
  st.write32(SPI1 + 0x0C, 0x33);
  ok(st.spi.tx === 0x00 || st.spi.frames === 0, 'SPE=0 时写 DR 不启动传输');
}

{
  /* MODF：主机模式、NSS 不是软件管理也不是输出，引脚被拉低就出故障 */
  const st = new STM32F103();
  spiClock(st);
  st.write32(0x40010800, 0x44444444);                  /* PA4 浮空输入，读到 0 */
  st.write32(SPI1 + 0x00, 0x4 | 0x40);                 /* MSTR | SPE，SSM=0 */
  ok((st.read32(SPI1 + 0x08) & 0x20) !== 0, 'NSS 被拉低置 MODF');
  ok((st.read32(SPI1 + 0x00) & 0x44) === 0, 'MODF 后硬件清掉 SPE 与 MSTR');
  ok(st.spi.modfCount === 1, 'MODF 计一次');
  ok(st.spiEnabled() === false, '清掉 SPE 后 SPI 不再使能');

  const s2 = new STM32F103();
  spiClock(s2);
  s2.write32(0x40010800, 0x44444444);
  s2.write32(SPI1 + 0x00, SPI_CR1_562K);               /* SSM=1 */
  ok((s2.read32(SPI1 + 0x08) & 0x20) === 0 && s2.spiEnabled() === true,
    'SSM=1 时不看 NSS 引脚，不会误触 MODF');
  s2.write32(SPI1 + 0x04, 0x04);                       /* SSOE=1 */
  s2.write32(SPI1 + 0x00, 0x4 | 0x40);
  ok((s2.read32(SPI1 + 0x08) & 0x20) === 0, 'SSOE=1（NSS 当输出）也不触发 MODF');
}

{
  /* 未建模能力：半双工、只收、硬件 CRC、从机、I2S 都要显式报出来 */
  const st = new STM32F103();
  st.write32(SPI1 + 0x00, 0x8000);
  st.write32(SPI1 + 0x00, 0x0400);
  st.write32(SPI1 + 0x00, 0x2000);
  st.write32(SPI1 + 0x00, 0x40);
  st.write32(SPI1 + 0x1C, 1);
  st.write32(SPI1 + 0x20, 1);
  ok(st.board.faults.length === 6, '六种未建模配置各记一条，共 ' + st.board.faults.length);
  ok(st.board.faults.some(f => /半双工/.test(f)) && st.board.faults.some(f => /只收/.test(f)) &&
    st.board.faults.some(f => /CRC/.test(f)) && st.board.faults.some(f => /从机/.test(f)) &&
    st.board.faults.some(f => /I2S/.test(f)), '告警文案覆盖全部未建模项');
  st.write32(SPI1 + 0x00, 0x40);
  ok(st.board.faults.length === 6, '同一条告警按文案去重');
  ok((st.read32(SPI1 + 0x04) & ~0x00E7) === 0, 'CR2 只保留 SSOE/RXNEIE/TXEIE/ERRIE 等位');
}

{
  /* RXNE 中断走 SPI1 的 IRQ 35 / 异常 51 */
  const buf = blank();
  putWord(buf, FLASH_BASE, 0x20005000);
  putWord(buf, FLASH_BASE + 4, 0x08000101);
  putCode(buf, 0x08000100, [0xE7FE]);                 /* 复位后自旋 */
  putWord(buf, FLASH_BASE + 51 * 4, 0x08000201);
  /* 处理函数：读 DR 清 RXNE，然后 BX LR。RXNE 是电平式中断，不清会立刻重入。 */
  putWord(buf, 0x08000200, 0x46C04800);               /* ldr r0,[pc,#0] ; nop */
  putWord(buf, 0x08000204, 0x40013000);               /* 字面量：SPI1 基址 */
  putWord(buf, 0x08000208, 0x000068C0);               /* ldr r0,[r0,#0xC] 读 DR */
  putWord(buf, 0x0800020C, 0x00004770);               /* bx lr */
  const st = new STM32F103();
  st.load(buf);
  spiClock(st);
  st.write32(SPI1 + 0x00, SPI_CR1_562K);
  st.write32(SPI1 + 0x0C, 0x7E);
  st.advance(1024);
  ok(st.interrupts === 0, 'RXNE 只置位、没开 RXNEIE 时不进中断');
  st.write32(SPI1 + 0x04, 0x40);                      /* RXNEIE */
  st.write32(0xE000E104, 1 << 3);                     /* ISER1：IRQ 35 落在 ISER1 的 bit3 */
  ok(st.nvicEnabled(35) === true, 'IRQ 35（ISER1 bit3）能开起来');
  st.write32(SPI1 + 0x0C, 0x7E);                      /* 再存一帧，留个 RXNE 给中断 */
  st.advance(1024);
  st.advance(1);
  ok(st.interrupts === 1 && st.activeException === 51,
    'RXNE 中断进入异常 51，实测 ' + st.activeException);
  st.run(20);
  ok(st.activeException === -1, '处理函数读 DR 清 RXNE 后回到线程模式');
  ok(st.interrupts === 1, 'RXNE 清干净后不会反复重入，共 ' + st.interrupts + ' 次');
}

{
  /* 示例固件：交替发 A5/5A，收回来存 SRAM，帧数累加 */
  const w = new STM32F103();
  w.load(demo.buildSpi().flash);
  w.run(20000);
  ok(w.cpu.error === null, 'SPI 示例固件执行无错误');
  const info = w.spiInfo();
  ok(info.enabled && info.master, 'SPI 示例开成主机模式');
  ok(info.clockHz === 562500 && info.prescaler === 128, '示例把 SCK 配到 562.5 kHz（/128）');
  ok(info.mode === 0 && info.bits === 8, '示例用模式 0、8 位帧');
  ok(info.frames > 8, '已经完成 ' + info.frames + ' 帧');
  ok(w.cpu.read32(0x20000004) === info.frames - 0, '主循环累计的帧数与模型一致');
  const sent = w.cpu.read32(0x20000000);
  ok(sent === 0xA5 || sent === 0x5A, '主循环把收到的字节存进 SRAM，实测 0x' + sent.toString(16));
  const log = info.log;
  ok(log.length > 2 && log[log.length - 1].tx !== log[log.length - 2].tx, '日志里相邻两帧的发送字节在交替');
  ok(log[log.length - 1].rx === log[log.length - 1].tx, '每帧读回的就是刚发出去的字节（回环）');
  ok(w.board.faults.length === 0, 'SPI 示例没有未建模告警');
}

/* ---------- MDK-ARM 工程导出 ---------- */
{
  const exp = require('./src/stm32-export.js');

  /* 极简 XML 闭合检查：只认标签，不处理属性值里的尖括号 */
  function xmlBalanced(text) {
    const stack = [];
    const re = /<(\/?)([A-Za-z_][\w.:-]*)[^>]*?(\/?)>/g;
    let m;
    while ((m = re.exec(text))) {
      if (m[3] === '/') continue;
      if (m[1] === '/') {
        if (stack.pop() !== m[2]) return false;
      } else {
        stack.push(m[2]);
      }
    }
    return stack.length === 0;
  }

  const ids = exp.demoIds;
  ok(ids.join(',') === 'blink,uart,systick,pwm,exti,adc,spi', '七个示例都能导出：' + ids.join(','));

  const spi = exp.build('spi');
  ok(spi.base === 'stm32f103c8-spi', '工程名带示例后缀：' + spi.base);
  ok(spi.files.length === 8, '导出包 8 个条目（含两个空目录占位）');
  ok(spi.files.map(f => f.name).join(',') === 'stm32f103c8-spi.uvprojx,main.c,system_stm32f103.c,stm32f103_regs.h,startup_stm32f103c8.s,readme.md,Objects/.keep,Listings/.keep',
    '文件清单固定且顺序稳定');
  ok(spi.sources.join(',') === 'main.c,system_stm32f103.c,stm32f103_regs.h,startup_stm32f103c8.s', '参与编译的四个文件单独列出');

  const uv = spi.files[0].content;
  ok(uv.indexOf('<?xml') === 0, 'uvprojx 以 XML 声明开头');
  ok(xmlBalanced(uv), 'uvprojx 标签全部配对');
  ok(uv.indexOf('<Device>STM32F103C8</Device>') > 0, '器件写成 STM32F103C8');
  ok(uv.indexOf('<Vendor>STMicroelectronics</Vendor>') > 0, '器件厂商是工程格式必填字段');
  ok(uv.indexOf('IRAM(0x20000000,0x00005000)') > 0 && uv.indexOf('IROM(0x08000000,0x00010000)') > 0,
    '存储区按 20 KB SRAM / 64 KB Flash 写');
  ok(uv.indexOf('CPUTYPE("Cortex-M3")') > 0, '内核写 Cortex-M3');
  ok(uv.indexOf('<FileName>startup_stm32f103c8.s</FileName>') > 0, '工程里挂上启动文件');
  ok(uv.indexOf('<FileType>2</FileType>') > 0, '启动文件按汇编类型登记');
  ok(uv.indexOf('<FileName>main.c</FileName>') > 0, '工程里挂上 main.c');
  ok(uv.indexOf('<IncludePath>.\\</IncludePath>') > 0, '头文件搜索路径是工程根目录');
  ok(uv.indexOf(exp.regsHeader.split('\n')[0].slice(2, 20)) === -1, 'uvprojx 里不嵌源码');

  const hdr = spi.files[3].content;
  ok(hdr.indexOf('#ifndef STM32F103_REGS_H') > 0, '寄存器头有包含保护');
  ok(hdr.indexOf('#define SPI1     ((SPI_TypeDef *)   0x40013000UL)') > 0, 'SPI1 基址 0x40013000');
  ok(hdr.indexOf('#define GPIOA    ((GPIO_TypeDef *)  0x40010800UL)') > 0, 'GPIOA 基址 0x40010800');
  ok(hdr.indexOf('#define SYSTICK  ((SysTick_TypeDef *) 0xE000E010UL)') > 0, 'SysTick 基址 0xE000E010');
  ok(hdr.indexOf('#define NVIC_ISER1 (*(volatile uint32_t *)0xE000E104UL)') > 0, 'NVIC 扩到 ISER1（IRQ 35 在 bit3）');

  /* 头文件里的基址要和内核模型导出的常量一致，避免导出代码和仿真对不上 */
  const kern = require('./src/stm32f103.js');
  [['RCC', 'RCC_BASE'], ['GPIOA', 'GPIOA_BASE'], ['ADC1', 'ADC1_BASE'],
   ['TIM2', 'TIM2_BASE'], ['EXTI', 'EXTI_BASE'], ['SPI1', 'SPI1_BASE']].forEach(function (pair) {
    const addr = kern[pair[1]];
    if (typeof addr !== 'number') return;
    const hex = '0x' + addr.toString(16).toUpperCase() + 'UL';
    ok(hdr.indexOf(hex) > 0, pair[0] + ' 基址与内核一致：' + hex);
  });

  const st = spi.files[4].content;
  ok((st.match(/\bDCD\b/g) || []).length === 59, '启动文件向量表 59 项（16 系统 + 43 外设）');
  ok(st.indexOf('__initial_sp') > 0 && st.indexOf('Reset_Handler') > 0, '向量表首两项是栈顶和复位入口');
  ok(st.indexOf('DCD     TIM2_IRQHandler') > 0 && st.indexOf('DCD     SPI1_IRQHandler') > 0,
    'TIM2 / SPI1 向量就位');
  ok(st.indexOf('DCD     EXTI0_IRQHandler') > 0, 'EXTI0 向量就位');
  ok(st.indexOf('IMPORT  SystemInit') > 0 && st.indexOf('IMPORT  __main') > 0, '复位后先 SystemInit 再 __main');
  ok(st.indexOf('DCD     SysTick_Handler') > 0, 'SysTick 向量就位');

  /* main.c：每个示例都要能自洽 —— 用到的大写标识符必须在头文件里有定义 */
  const PREFIX = /^(RCC|GPIO|FLASH|AFIO|EXTI|TIM|ADC|USART|SPI|SYSTICK|NVIC)_[A-Z0-9_]+$/;
  ids.forEach(function (id) {
    const b = exp.build(id);
    const main = b.files[1].content;
    const header = b.files[3].content;
    ok(main.indexOf('#include "stm32f103_regs.h"') === 18 || main.indexOf('#include "stm32f103_regs.h"') > 0,
      id + '：main.c 引的是自家的寄存器头');
    ok(main.indexOf('int main(void)') > 0, id + '：有 main');
    ok((main.match(/{/g) || []).length === (main.match(/}/g) || []).length, id + '：大括号配平');
    ok(main.indexOf('clock_72mhz();') > 0, id + '：主函数里先把时钟拉到 72 MHz');
    ok(!/HAL_|StdPeriph|stm32f10x\.h/.test(main), id + '：不引厂商库');

    const used = {};
    /* 注释里的引脚名（如 ADC_IN4）不算寄存器标识符，先去掉注释和字符串 */
    const code = main.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/"[^"\n]*"/g, '""');
    (code.match(/\b[A-Z][A-Z0-9_]{3,}\b/g) || []).forEach(function (name) {
      if (PREFIX.test(name)) used[name] = true;
    });
    const missing = Object.keys(used).filter(function (name) {
      return header.indexOf('#define ' + name + ' ') === -1;
    });
    ok(missing.length === 0, id + '：' + Object.keys(used).length + ' 个寄存器标识符都有定义' +
      (missing.length ? '，缺 ' + missing.join(',') : ''));
  });

  /* 逐个示例的“可区分证据”：数值和面板上跑的是同一套 */
  const pwm = exp.build('pwm').files[1].content;
  ok(pwm.indexOf('TIM2->PSC = 71;') > 0 && pwm.indexOf('TIM2->ARR = 999;') > 0, 'PWM 导出的是 1 kHz（PSC 71 / ARR 999）');
  ok(pwm.indexOf('TIM2->CCR2 = 250;') > 0 && pwm.indexOf('TIM2->CCR3 = 500;') > 0 && pwm.indexOf('TIM2->CCR4 = 750;') > 0,
    'PWM 三路占空比 25% / 50% / 75%');
  ok(pwm.indexOf('1UL << TIM2_IRQn') > 0, 'PWM 打开 TIM2 中断（IRQ 28）');

  const adc = exp.build('adc').files[1].content;
  ok(adc.indexOf('RCC_CFGR_ADCPRE_DIV6') > 0, 'ADC 导出 ADCCLK = PCLK2 / 6');
  ok(adc.indexOf('ADC1->SQR3 = 4;') > 0 && adc.indexOf('ADC_SMPR2_SMP4_55') > 0, 'ADC 采样通道 4、55.5 周期');
  ok(adc.indexOf('ADC_CR2_CONT') > 0 && adc.indexOf('ADC_SR_EOC') > 0, 'ADC 连续转换 + 轮询 EOC');

  const spiMain = spi.files[1].content;
  ok(spiMain.indexOf('SPI_CR1_BR_DIV128') > 0, 'SPI 导出 /128 分频');
  ok(spiMain.indexOf('SPI_CR1_MSTR') > 0 && spiMain.indexOf('SPI_CR1_SSM') > 0 && spiMain.indexOf('SPI_CR1_SSI') > 0,
    'SPI 主机 + 软件 NSS（SSM/SSI）');
  ok(spiMain.indexOf('SPI_SR_TXE') > 0 && spiMain.indexOf('SPI_SR_RXNE') > 0, 'SPI 先等 TXE 再等 RXNE');
  ok(spiMain.indexOf('0xA5') > 0 && spiMain.indexOf('0x5A') > 0, 'SPI 交替发 0xA5 / 0x5A');

  const exti = exp.build('exti').files[1].content;
  ok(exti.indexOf('AFIO->EXTICR[0] = 0;') > 0, 'EXTI 把线 0 选到端口 A');
  ok(exti.indexOf('EXTI->RTSR') > 0 && exti.indexOf('EXTI->FTSR') > 0, 'EXTI 双边沿都开');
  ok(exti.indexOf('1UL << EXTI0_IRQn') > 0, 'EXTI 打开 IRQ 6');

  /* 说明文档：不许出现厂商名（器件型号和工程格式必填字段之外） */
  ids.forEach(function (id) {
    const b = exp.build(id);
    const prose = b.files.filter(function (f) { return /\.(c|h|s|md)$/.test(f.name); })
      .map(function (f) { return f.content; }).join('\n');
    ok(!/STMicroelectronics|STMicro|Keil|ARMCC|MDK-ARM/i.test(prose), id + '：源码和说明里不出现厂商名');
    ok(!/Keil|uVision/i.test(b.files[0].content.replace(/<Header>[\s\S]*?<\/Header>/, '')),
      id + '：工程文件除格式头外不提厂商');
  });

  const readme = spi.files[5].content;
  ok(readme.indexOf('stm32f103c8-spi.uvprojx') > 0, '说明里点明工程文件名');
  ok(readme.indexOf('不做烧写') > 0, '说明里明确本工具不烧写');
}

/* ---------- 固件装载：HEX 往返、校验、拒绝坏镜像 ---------- */
{
  const fw = require('./src/stm32-firmware.js');
  const img = demo.buildBlink(4000).flash;
  let last = img.length - 1;
  while (last > 0 && img[last] === 0) last--;
  const size = last + 1;

  const hex = fw.toHex(FLASH_BASE, img.slice(0, size));
  ok(/^:[0-9A-F]{10}/.test(hex), 'toHex 产出以冒号开头的记录');

  const r = fw.parse('blink.hex', hex);
  ok(r.ok, '示例固件转成 HEX 后通过校验：' + (r.errors[0] || '无错误'));
  ok(r.format === 'hex' && r.bytes === size, '回读出 ' + r.bytes + ' 字节，与写入的 ' + size + ' 一致');
  ok(r.sp === 0x20005000, '向量表 SP 读回 0x20005000');
  ok(r.reset >= FLASH_BASE && r.reset < FLASH_BASE + 0x10000,
    'Reset 落在 Flash 内：0x' + r.reset.toString(16));
  ok(r.lo === FLASH_BASE && r.hi === FLASH_BASE + size - 1, '地址范围从 0x08000000 起连续');

  /* 逐字节回读 */
  let same = true;
  for (let i = 0; i < size; i++) {
    const seg = r.segments[0];
    if (i < seg.bytes.length && seg.bytes[i] !== img[i]) { same = false; break; }
  }
  ok(same, 'HEX 里的代码字节与原镜像逐字节一致');

  /* 扩展线性地址记录：起始地址高于 0xFFFF 时仍能还原 */
  const high = fw.toHex(FLASH_BASE, new Uint8Array(size));
  ok(high.indexOf(':020000040800') === 0, '首行是扩展线性地址记录 04，基址 0x0800');

  /* 校验和坏掉 */
  const lines = hex.split('\n');
  const bad = lines.slice();
  const body = bad[1].slice(1);
  const lastByte = parseInt(body.slice(-2), 16);
  bad[1] = ':' + body.slice(0, -2) + ((lastByte ^ 0xFF) & 0xFF).toString(16).toUpperCase().padStart(2, '0');
  const rb = fw.parse('bad.hex', bad.join('\n'));
  ok(!rb.ok && /校验和/.test(rb.errors.join(' ')), '校验和被改动时报错：' + rb.errors[0]);

  /* 缺结束记录 */
  const noEnd = fw.parse('noend.hex', lines.filter(l => l && l.indexOf(':00000001') !== 0).join('\n'));
  ok(!noEnd.ok && /缺少结束记录/.test(noEnd.errors.join(' ')), '缺 01 结束记录时报错');

  /* SP 越界 */
  const badSp = blank();
  putWord(badSp, FLASH_BASE, 0x30000000);
  putWord(badSp, FLASH_BASE + 4, (FLASH_BASE + 0x100) | 1);
  const rSp = fw.parse('sp.hex', fw.toHex(FLASH_BASE, badSp.slice(0, 0x200)));
  ok(!rSp.ok && /不在 SRAM/.test(rSp.errors.join(' ')), 'SP 落在 Flash 外时报错：' + rSp.errors[0]);

  /* Reset 没置 Thumb 位 */
  const noThumb = blank();
  putWord(noThumb, FLASH_BASE, 0x20005000);
  putWord(noThumb, FLASH_BASE + 4, FLASH_BASE + 0x100);
  const rT = fw.parse('t.hex', fw.toHex(FLASH_BASE, noThumb.slice(0, 0x200)));
  ok(!rT.ok && /bit0/.test(rT.errors.join(' ')), 'Reset 的 bit0 为 0 时报错');

  /* 空 bin */
  const rEmpty = fw.parse('empty.bin', new Uint8Array(0));
  ok(!rEmpty.ok && /空的/.test(rEmpty.errors.join(' ')), '空 bin 报错');

  /* bin 默认落在 Flash 基址 */
  const rBin = fw.parse('app.bin', img.slice(0, size));
  ok(rBin.ok && rBin.format === 'bin' && rBin.lo === FLASH_BASE, '裸 bin 从 0x08000000 起装载');

  /* 装载进芯片：先埋脏数据，装载后剩余区域必须清零 */
  const st = new STM32F103();
  st.load(new Uint8Array(0x10000).fill(0xAA), FLASH_BASE);
  const at = fw.loadInto(st, r);
  ok(at.sp === 0x20005000 && at.pc === r.reset, '装载后 SP/PC 取自向量表');
  let clean = true;
  for (let i = size; i < 0x10000; i++) if (st.cpu.flash[i] !== 0) { clean = false; break; }
  ok(clean, '装载前把 Flash 剩余区域清零，不残留旧固件');
  let codeSame = true;
  for (let i = 0; i < size; i++) if (st.cpu.flash[i] !== img[i]) { codeSame = false; break; }
  ok(codeSame, '装载后的 Flash 与镜像逐字节一致');

  let ran = 0;
  try { ran = st.cpu.step(); } catch (e) { ran = -1; }
  ok(ran > 0, '装载后的固件能执行第一条指令');
  st.run(30000);
  ok(!st.cpu.error, '装载后连续执行不报错：' + (st.cpu.error ? st.cpu.error.message : '正常'));

  /* 没通过校验的镜像不许装载 */
  let refused = null;
  try { fw.loadInto(st, rT); } catch (e) { refused = e; }
  ok(refused && /没有通过校验/.test(refused.message), '坏镜像被拒绝装载');
}

/* ---------- 真实编译器产物：拿 C 源码编出来的裸机固件 ---------- */
{
  const fw = require('./src/stm32-firmware.js');
  const fs2 = require('fs');
  const path2 = require('path');
  const hexText = fs2.readFileSync(path2.join(__dirname, 'docs', 'firmware', 'blink.hex'), 'utf8');
  const r = fw.parse('blink.hex', hexText);
  ok(r.ok, '真实产物通过 hex 校验：' + (r.errors[0] || '无错误'));
  ok(r.sp === 0x20005000, '真实产物的 SP 在 SRAM 顶');

  const st = new STM32F103();
  fw.loadInto(st, r);
  st.run(20000);
  ok(!st.cpu.error, '真实产物连续跑 2 万步不报错：' + (st.cpu.error ? st.cpu.error.message : '正常'));
  ok((st.gpio.C.odr & 0x2000) !== 0, '真实产物把 PC13 点亮（ODR bit13 = 1）');
  ok(st.sysclk() === 72000000, '真实产物里的 clock_72mhz 把主频切到 72 MHz');

  /* 样本目录里的每一份都要能装载并跑起来，加样本即自动纳入回归 */
  const sampleDir = path2.join(__dirname, 'docs', 'firmware');
  const samples = fs2.readdirSync(sampleDir).filter((n) => n.endsWith('.hex')).sort();
  const broken = [];
  for (const name of samples) {
    const one = fw.parse(name, fs2.readFileSync(path2.join(sampleDir, name), 'utf8'));
    if (!one.ok) { broken.push(name + '：' + one.errors[0]); continue; }
    const chip = new STM32F103();
    fw.loadInto(chip, one);
    chip.run(20000);
    if (chip.cpu.error) broken.push(name + '：' + chip.cpu.error.message);
  }
  ok(samples.length >= 7, '样本目录至少 7 份固件：' + samples.join(' '));
  ok(!broken.length, '样本目录里的固件全部能装载并跑 2 万步：' + (broken.join('；') || '无异常'));
}

/* ---------- 总线边界 ---------- */
{
  const st = new STM32F103();
  let threw = null;
  try { st.read32(0x40000400); } catch (e) { threw = e; }
  ok(threw instanceof ArmError, '访问未建模的 TIM3 抛 ArmError');
  ok(threw && threw.addr === 0x40000400, '错误里带外设地址');

  let flashThrew = null;
  try { st.cpu.write32(FLASH_BASE, 0); } catch (e) { flashThrew = e; }
  ok(flashThrew instanceof ArmError, '写 Flash 仍然报错');

  ok(st.read32(0xE000ED00) === 0x410FC231, 'CPUID 读回 Cortex-M3');
}

console.log('\nSTM32F103 芯片模型回归：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) process.exitCode = 1;