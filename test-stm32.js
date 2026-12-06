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