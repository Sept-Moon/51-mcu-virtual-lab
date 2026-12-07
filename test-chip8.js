/* STC8A8K64S4A12 第四颗芯片回归（2.3.12 导出闭环 + ADC/PCA + SPI/UART2）：
   核表、P0~P7、T0/T1 模式 0 的 16 位自动重装、T2 自动重装/中断 12/时钟输出、
   UART1 的 T1/T2 两种波特率源和方式 0 的 /2 分频、16 路 12 位 ADC、4 路 PCA/CCP/PWM、
   硬件 SPI（四组引脚）与串口2（S2SM0 单选 8/9 位），以及 C51 / SDCC 导出。 */
const fs = require('fs');
const path = require('path');

function load(file) {
  const mod = { exports: {} };
  new Function('module', 'exports', 'window', 'self',
    fs.readFileSync(path.join(__dirname, 'src', file), 'utf8'))(mod, mod.exports, {}, {});
  return mod.exports;
}
const C51 = load('vm.js');
const C51HW = load('hw.js');
const EXPORT = load('toolchain-export.js');

const CHIP = 'stc8a8k64s4a12';
let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('PASS  ' + msg); }
  else { fail++; console.log('FAIL  ' + msg); }
}
function near(a, b, eps) {
  return Math.abs(a - b) <= (eps == null ? 1e-6 : eps);
}
function pumpTo(vm, ms) {
  let guard = 0;
  /* 逐步执行，才能把虚拟时间停在 1µs 级别；pump(2000, x) 在没有 Delay 时
     会一口气跑满 2000 条语句，900µs 的检查会直接冲过 1ms。 */
  while (vm.vtime < ms && !vm.error && !vm.done && guard++ < 200000) vm.pump(1, 0.02);
}
function runVm(code, ms, hw) {
  const vm = new C51.VM(code, hw || {
    onPortWrite() {}, onBitWrite() {}, readPort(p, v) { return v; }, service() {}, syncAll() {}
  }, null, CHIP);
  pumpTo(vm, ms);
  return vm;
}

/* ---------- 1. 核表 ---------- */
const core = C51.cores[CHIP];
ok(!!core && core.name === 'STC8A8K64S4A12', '核表里有 STC8A8K64S4A12');
ok(C51.coreList.length === 5 && C51.resolveCore(CHIP).id === CHIP, '注册表共五颗芯片（四颗 8051 + STM32），能按 id 解析');
ok(core.clockHz === 12000000 && near(core.usPerCycle, 1 / 12), '12 MHz、1T：一个时钟约 0.083µs');
ok(core.ports.join(',') === 'P0,P1,P2,P3', '40 脚预览板只画 P0~P3');
ok(['P4', 'P5', 'P6', 'P7'].every(p => core.sfrNames.indexOf(p) >= 0), 'P4~P7 在 SFR 表里可读写');
ok(['AUXR', 'IE2', 'AUXINTIF', 'INTCLKO', 'P_SW1', 'T2H', 'T2L'].every(n => core.sfrNames.indexOf(n) >= 0),
  'SFR 表有 AUXR / IE2 / AUXINTIF / INTCLKO / P_SW1 / T2H / T2L');
ok(core.timers.T0.mode0 === 'auto16' && core.timers.T1.mode0 === 'auto16',
  'T0/T1 模式 0 标记为 16 位自动重装');
ok(core.timers.T2.auto === 'always' && core.timers.T2.tfReg === 'AUXINTIF'
  && core.timers.T2.tfBit === 0x01 && core.timers.T2.vec === 12,
  'T2 16 位自动重装，T2IF 在 AUXINTIF.0，向量 12');
ok(core.uart1Clock === 't2' && core.uart1M0x6Div === 2 && core.auxrReset === 0x01,
  'UART1 可选 T2，方式 0 倍频为 /2，AUXR 复位值 0x01');
ok(core.adc && core.adc.channels === 16 && core.adc.bits === 12 && core.adc.vec === 5
  && core.adc.pins[0] === 'P1.0' && core.adc.pins[14] === 'P0.6' && core.adc.pins[15] === 'REF',
  'ADC 为 16 路 12 位，通道 0=P1.0、通道 14=P0.6、通道 15=内部 1.344V');
ok(core.pca && core.pca.modules.length === 4 && core.pca.groups.length === 4
  && core.pca.modules[0].pin === 'P1.7' && core.pca.modules[3].pin === 'P1.4',
  'PCA 有 4 个模块，默认 CCP0=P1.7、CCP3=P1.4');
ok(core.exportable === true, '2.3.10 起 STC8 可导出工程，外设仍标记预览');

/* ---------- 2. 复位状态 ---------- */
{
  const vm = runVm('void main(){}', 1);
  ok(vm.sfr.AUXR === 0x01, 'AUXR 复位为 0x01（S1ST2=1）');
  ok(vm.sfr.P4 === 0xFF && vm.sfr.P5 === 0xFF && vm.sfr.P6 === 0xFF && vm.sfr.P7 === 0xFF,
    'P4~P7 复位为高');
  ok(vm.ports.P0 === 0xFF && vm.ports.P1 === 0xFF && vm.ports.P2 === 0xFF && vm.ports.P3 === 0xFF,
    'P0~P3 复位为高');
  ok(near(vm.serialBaud(), 1000000), '复位后 UART1 方式 0 为 SYSclk/12 = 1 MHz');
}

/* ---------- 3. GPIO：P0~P7 与位寻址 ---------- */
{
  let lastP6 = 0;
  const hw = {
    onPortWrite(p, old, nv) { if (p === 'P6') lastP6 = nv; },
    onBitWrite() {}, readPort(p, v) { return v; }, service() {}, syncAll() {}
  };
  const vm = runVm('sbit LED = P4^0;\n'
    + 'void main(){ P0=0x12; P1=0x34; P2=0x56; P3=0x78;'
    + ' P4=0x9B; P5=0xBC; P6=0xDE; P7=0xF0; LED=0; P7_7=0; while(1){} }', 30, hw);
  ok(!vm.error, 'GPIO 程序无运行错误：' + vm.error);
  ok(vm.ports.P0 === 0x12 && vm.ports.P1 === 0x34 && vm.ports.P2 === 0x56 && vm.ports.P3 === 0x78,
    'P0~P3 字节写入读出正确');
  ok(vm.sfr.P4 === 0x9A, 'P4=0x9B 后 sbit P4^0 清零，得到 0x9A');
  ok(vm.sfr.P5 === 0xBC && lastP6 === 0xDE && vm.sfr.P7 === 0x70,
    'P5/P6/P7 可写；P6 触发端口回调；P7_7 清零');
}

/* ---------- 4. T0/T1：模式 0 是 16 位自动重装 ---------- */
{
  const vm = runVm('void main(){ TMOD=0x00; TH0=0xFC; TL0=0x18; TR0=1; while(1){} }', 0.9);
  ok(vm.timerSpan('T0') === 65536, 'STC8 T0 模式 0 的 span 是 65536');
  ok(vm.timers.T0.init === 64536, 'TH0/TL0 初值按 16 位拼成 64536');
  ok(!(vm.sfr.TCON & 0x20), '900µs 时 T0 还没溢出');
  pumpTo(vm, 1.1);
  ok(!!(vm.sfr.TCON & 0x20), '1.1ms 时 T0 溢出，TF0=1');
  vm.sfr.TCON &= ~0x20;
  pumpTo(vm, 2.2);
  ok(!!(vm.sfr.TCON & 0x20) && vm.timers.T0.init === 64536,
    '清 TF0 后第二个 1ms 周期再次溢出，初值仍从 TH0/TL0 重装');
}
{
  const vm = runVm('void main(){ TMOD=0x00; TH1=0xFC; TL1=0x18; TR1=1; while(1){} }', 1.1);
  ok(!!(vm.sfr.TCON & 0x80) && vm.timerSpan('T1') === 65536, 'T1 模式 0 同样是 16 位自动重装');
}
{
  const vm = runVm('void main(){ TMOD=0x20; TH1=0x00; TL1=0x00; TR1=1; while(1){} }', 1);
  ok(vm.timerSpan('T1') === 256, 'T1 模式 2 仍是 8 位自动重装');
}
{
  const vm = runVm('void main(){ TMOD=0x03; TH0=0xFC; TL0=0x18; TR0=1; while(1){} }', 1.1);
  ok(!!(vm.sfr.TCON & 0x20) && vm.timers.T0.init === 64536,
    'T0 模式 3 仍按 16 位自动重装，溢出后重装 64536');
}
{
  const vm = runVm('unsigned int n;\n'
    + 'void main(){ TMOD=0x03; TH0=0xFC; TL0=0x18; ET0=1; ET0=0; EA=0; TR0=1; while(1){} }\n'
    + 'void t0() interrupt 1 { n++; }', 3);
  ok(vm.t0Mode3Nmi && vm.globals.n > 0,
    'T0 模式 3 下 ET0 打开过就锁存 NMI：清 ET0、关 EA 后仍进中断，次数 ' + vm.globals.n);
}
{
  const vm = runVm('void main(){ TMOD=0x30; TH1=0xFC; TL1=0x18; TR1=1; while(1){} }', 2);
  ok(vm.timers.T1.on === false && !(vm.sfr.TCON & 0x80),
    'T1 模式 3 在 STC8 上停止计数，TR1=1 也不会溢出');
}
{
  const vm = new C51.VM('void main(){ TMOD=0x00; while(1){} }', {
    onPortWrite() {}, onBitWrite() {}, readPort(p, v) { return v; }, service() {}, syncAll() {}
  }, null, 'stc89c52rc');
  pumpTo(vm, 2);
  ok(vm.timerSpan('T0') === 8192, '89C52 的 T0 模式 0 仍是 13 位，未被 STC8 改掉');
}

/* ---------- 5. T2：自动重装、T2IF、中断 12、时钟输出 ---------- */
{
  const vm = runVm('void main(){ AUXR=0x14; T2H=0xFF; T2L=0x00; while(1){} }', 0.04);
  ok(vm.timerSpan('T2') === 65536 && vm.timerCountsPerUs('T2') === 12,
    'T2x12=1 时 12MHz 下 12 计数/µs');
  ok(!!(vm.sfr.AUXINTIF & 0x01), 'T2 溢出置 AUXINTIF.T2IF');
}
{
  const vm = runVm('void main(){ AUXR=0x10; T2H=0xFF; T2L=0x00; while(1){} }', 0.3);
  ok(vm.timerCountsPerUs('T2') === 1 && !!(vm.sfr.AUXINTIF & 0x01),
    'T2x12=0 时 12 分频，256µs 后溢出');
}
{
  const vm = runVm('unsigned int n;\n'
    + 'void main(){ AUXR=0x14; T2H=0xFF; T2L=0x00; ET2=1; EA=1; while(1){} }\n'
    + 'void t2() interrupt 12 { n++; }', 3);
  ok(!vm.error && vm.globals.n > 50, 'T2 中断 12 能进入，3ms 内计数 ' + vm.globals.n);
  ok(!(vm.sfr.AUXINTIF & 0x01), '进入 T2 中断后 T2IF 自动清 0');
}
{
  const vm = runVm('void main(){ INTCLKO=0x04; AUXR=0x14; T2H=0xFF; T2L=0x00; while(1){} }', 1);
  const info = vm.clockOutInfo('T2');
  ok(info && info.pin === 'P1.3' && info.on && near(info.hz, 23437.5, 1),
    'T2CLKO 在 P1.3，256 计数溢出时输出约 23.4 kHz');
}
{
  const vm = runVm('void main(){ INTCLKO=0x01; TMOD=0x00; TH0=0xFC; TL0=0x18; TR0=1; while(1){} }', 1);
  const info = vm.clockOutInfo('T0');
  ok(info && info.pin === 'P3.5' && info.on && near(info.hz, 500, 1),
    'T0CLKO 在 P3.5，1ms 溢出时输出 500 Hz');
}

/* ---------- 6. UART1：方式 0/2 与 T1/T2 两种波特率源 ---------- */
{
  const vm = runVm('void main(){ SCON=0x00; AUXR=0x20; while(1){} }', 1);
  ok(near(vm.serialBaud(), 6000000), 'UART_M0x6=1 时方式 0 为 SYSclk/2 = 6 MHz');
}
{
  const vm = runVm('void main(){ SCON=0x80; while(1){} }', 1);
  ok(near(vm.serialBaud(), 187500), '方式 2 为 SYSclk/64 = 187.5 kbps');
}
{
  const vm = runVm('void main(){ SCON=0x80; PCON=0x80; while(1){} }', 1);
  ok(near(vm.serialBaud(), 375000), '方式 2 + SMOD=1 为 SYSclk/32 = 375 kbps');
}
{
  const vm = runVm('void main(){ SCON=0x80; PCON=0x00; SMOD=1; while(1){} }', 1);
  ok(near(vm.serialBaud(), 375000) && !!(vm.sfr.PCON & 0x80),
    'STC8 的 SMOD 位别名可用：SMOD=1 后方式 2 为 SYSclk/32');
}
{
  const vm = runVm("void main(){ SCON=0x50; AUXR=0x00; TMOD=0x20; TH1=0xFD; TR1=1; SBUF='A'; while(1){} }", 3);
  ok(near(vm.serialBaud(), 10416.666667, 0.01),
    'S1ST2=0 时 UART1 用 T1，12MHz + TH1=0xFD 约 10417 bps');
  ok(vm.serial === 'A' && !!(vm.sfr.SCON & 0x02), 'T1 波特率下发送 A，帧结束置 TI');
}
{
  const vm = runVm("void main(){ SCON=0x50; AUXR=0x11; T2H=0xFF; T2L=0xE6; SBUF='B'; while(1){} }", 3);
  ok(near(vm.serialBaud(), 9615.384615, 0.01), 'S1ST2=1 且 T2R=1 时 UART1 用 T2，T2 重装 0xFFE6 约 9615 bps');
  ok(vm.serial === 'B' && !!(vm.sfr.SCON & 0x02), 'T2 波特率下发送 B，帧结束置 TI');
}
{
  const vm = runVm('void main(){ SCON=0x00; AUXR=0x00; SBUF=0x55; while(1){} }', 0.05);
  ok(vm.serial === 'U' && !!(vm.sfr.SCON & 0x02), '方式 0 发送 0x55，8 位同步帧结束置 TI');
}

/* ---------- 6b. ADC：12 位左/右对齐 ---------- */
function adcHw(value, ch) {
  return {
    onPortWrite() {}, onBitWrite() {}, readPort(p, v) { return v; },
    service() {}, syncAll() {},
    adcRead(c) { return c === ch ? value : 0; }
  };
}
{
  const vm = runVm('void main(){ ADCCFG=0; ADC_CONTR=0xC0; while(!(ADC_CONTR&0x20)){} while(1){} }', 2, adcHw(2048, 0));
  ok(!vm.error, 'ADC 左对齐程序无运行错误：' + vm.error);
  ok(vm.sfr.ADC_RES === 0x80 && vm.sfr.ADC_RESL === 0x00,
    '12 位左对齐：2048 拆成 RES=0x80、RESL=0x00');
  ok(vm.sfr.ADC_CONTR === 0xA0, 'START 清零、ADC_FLAG=1，通道 0 保留');
}
{
  const vm = runVm('void main(){ ADCCFG=0x20; ADC_CONTR=0xC0; while(!(ADC_CONTR&0x20)){} while(1){} }', 2, adcHw(2048, 0));
  ok(vm.sfr.ADC_RES === 0x08 && vm.sfr.ADC_RESL === 0x00,
    '12 位右对齐：2048 拆成 RES=0x08、RESL=0x00');
}
{
  const vm = runVm('void main(){ ADCCFG=0; ADC_CONTR=0xC5; while(!(ADC_CONTR&0x20)){} while(1){} }', 2, adcHw(3000, 5));
  ok(vm.sfr.ADC_RES === 0xBB && vm.sfr.ADC_RESL === 0x80,
    '通道 5 左对齐：3000 拆成 RES=0xBB、RESL=0x80');
}

/* ---------- 6b2. ADC 通道 15：片内 1.344V 基准，滑杆无效 ---------- */
{
  /* 故意把通道 15 的"滑杆"给满量程 4095，验证内核根本不采它。 */
  const vm = runVm('void main(){ ADCCFG=0; ADC_CONTR=0xCF; while(!(ADC_CONTR&0x20)){} while(1){} }',
    3, adcHw(4095, 15));
  ok(!vm.error, 'ADC 通道 15 程序无运行错误：' + vm.error);
  ok(vm.adcRawOf(15) === 1101, '通道 15 按 1.344V / 5.00V 折算成 1101，不受滑杆影响，实际 '
    + vm.adcRawOf(15));
  ok(vm.sfr.ADC_RES === 0x44 && vm.sfr.ADC_RESL === 0xD0,
    '12 位左对齐：1101 = 0x44D，拆成 RES=0x44、RESL=0xD0');
  ok(/通道 15 是片内 1\.344 V 基准/.test(vm.logs.join('\n')), '首次读通道 15 会提示这是内部基准');
}
{
  const vm = runVm('void main(){ ADCCFG=0x20; ADC_CONTR=0xCF; while(!(ADC_CONTR&0x20)){} while(1){} }',
    3, adcHw(4095, 15));
  ok(vm.sfr.ADC_RES === 0x04 && vm.sfr.ADC_RESL === 0x4D,
    '12 位右对齐：1101 拆成 RES=0x04、RESL=0x4D');
}
{
  const vm = runVm('void main(){ ADCCFG=0; ADC_CONTR=0xC0; while(!(ADC_CONTR&0x20)){} while(1){} }',
    3, adcHw(2048, 0));
  ok(vm.adcRawOf(0) === 2048, '通道 0 仍然是滑杆电压，没有被基准通道的换算带偏');
}

/* ---------- 6c. PCA：4 模块默认引脚、PWM 占空比与复用组 ---------- */
{
  const vm = runVm('void main(){ CMOD=0x00; CCAPM0=0x42; CCAP0H=0x80; CCAP0L=0x80; CCON=0x40; while(1){} }', 1.2);
  ok(!vm.error, 'PCA PWM 程序无运行错误：' + vm.error);
  const m0 = vm.pca.mods[0];
  ok(!!m0 && m0.on && m0.pin === 'P1.7' && near(m0.duty, 0.5, 1e-9),
    'CCP0 PWM 在 P1.7，8 位比较 0x80 对应 50% 占空比');
  ok(near(m0.hz, 3906.25, 1), 'SYSclk/12、256 回绕，PWM 约 3906 Hz');
  const snap = vm.pcaSnapshot();
  ok(snap.length === 4 && snap[3].pin === 'P1.4', 'PCA 快照有 4 个模块，CCP3=P1.4');
  vm.sfr.P_SW1 = 0x10;
  ok(vm.pcaPin(0) === 'P2.3' && vm.pcaEciPin() === 'P2.2',
    'P_SW1=01 切到第二组：CCP0=P2.3、ECI=P2.2');
}
{
  const vm2 = runVm('void main(){ P_SW1=0x20; while(1){} }', 1);
  ok(!vm2.error, 'P_SW1 程序无运行错误：' + vm2.error);
  ok(vm2.sfr.P_SW1 === 0x20 && vm2.pcaPin(0) === 'P7.0' && vm2.pcaEciPin() === 'P7.4',
    'P_SW1=10 经编译器写入 SFR，切到第三组：CCP0=P7.0、ECI=P7.4');
}

/* ---------- 6d. PCA：STC8 EBS=3 的 10 位 PWM ---------- */
{
  const vm = runVm('void main(){ CMOD=0x00; CCAPM0=0x42; PCA_PWM0=0xE8; CCAP0H=0x00; CCAP0L=0x00; CCON=0x40; while(1){} }', 1.2);
  ok(!vm.error, '10 位 PCA PWM 程序无运行错误：' + vm.error);
  const info = vm.pcaPwmInfo(0);
  ok(info.bits === 10 && info.period === 1024 && info.cmp === 0x200 && near(info.duty, 0.5, 1e-9),
    'EBS=3 按 10 位建模，比较值 0x200 对应 50% 占空比');
  const m0 = vm.pca.mods[0];
  ok(!!m0 && m0.bits === 10 && near(m0.hz, 976.5625, 1),
    '10 位 PWM 按 1024 回绕，SYSclk/12 下约 976.6 Hz');
  vm.sfr.PCA_PWM0 = 0xF0;
  vm.sfr.CCAP0H = 0x20;
  vm.pcaPwmReload(0);
  ok(vm.sfr.CCAP0L === 0x20 && ((vm.sfr.PCA_PWM0 >> 2) & 0x03) === 0x03,
    '10 位重装把 XCCAPnH 高位复制到 XCCAPnL 比较侧');
}

/* ---------- 6d2. PCA PWM 逐拍翻转 CCPn 引脚 ---------- */
/* 记录指定端口位每次跳变的虚拟时刻，用来还原高电平占比。 */
function pinEdges(port, bit) {
  const edges = [];
  const hw = {
    onPortWrite(p, old, nv, vm) {
      if (p !== port) return;
      const a = (old >> bit) & 1, b = (nv >> bit) & 1;
      if (a !== b) edges.push({ t: vm.vtime, level: b });
    },
    onBitWrite() {}, readPort(p, v) { return v; }, service() {}, syncAll() {}
  };
  return { edges, hw };
}
function highRatio(edges) {
  let hi = 0, all = 0;
  for (let i = 1; i < edges.length; i++) {
    const dt = edges[i].t - edges[i - 1].t;
    all += dt;
    if (edges[i - 1].level === 1) hi += dt;
  }
  return all > 0 ? hi / all : NaN;
}
{
  const { edges, hw } = pinEdges('P1', 7);
  const vm = runVm('void main(){ CMOD=0x00; CCAPM0=0x42; CCAP0H=0x80; CCAP0L=0x80; CCON=0x40; while(1){} }',
    30, hw);
  ok(!vm.error, '8 位 PWM 逐拍程序无运行错误：' + vm.error);
  ok(edges.length >= 100, 'P1.7 在 30ms 内翻转上百次，实际 ' + edges.length + ' 次边沿');
  ok(near(highRatio(edges), 0.5, 0.06), '比较值 0x80 时高电平约占 50%，实际 '
    + (highRatio(edges) * 100).toFixed(1) + '%');
  const first = edges[0];
  ok(!!first && first.level === 0, '计数从 0 开始，P1.7 先输出低电平');
}
{
  const { edges, hw } = pinEdges('P1', 7);
  const vm = runVm('void main(){ CMOD=0x00; CCAPM0=0x42; PCA_PWM0=0xE8; CCAP0H=0x00; CCAP0L=0x00; CCON=0x40; while(1){} }',
    20, hw);
  ok(!vm.error, '10 位 PWM 逐拍程序无运行错误：' + vm.error);
  ok(edges.length >= 18, '10 位 PWM 周期 1024µs，20ms 内约 19 个周期，实际 ' + edges.length + ' 次边沿');
  ok(near(highRatio(edges), 0.5, 0.06), '10 位比较值 0x200 时高电平约占 50%，实际 '
    + (highRatio(edges) * 100).toFixed(1) + '%');
}
{
  const { edges, hw } = pinEdges('P1', 7);
  const vm = runVm('void main(){ CMOD=0x00; CCAPM0=0x42; PCA_PWM0=0xE8; CCAP0H=0x00; CCAP0L=0x00;'
    + ' CCON=0x40; while(1){} }', 6, hw);
  const before = edges.length;
  /* EBS=3、EPC0H=EPC0L=1、CCAP0L=0：比较值 1024 正好等于周期，输出恒低。 */
  vm.sfr.PCA_PWM0 = 0xC3;
  vm.sfr.CCAP0H = 0x00;
  vm.sfr.CCAP0L = 0x00;
  pumpTo(vm, vm.vtime + 8);
  const after = edges.slice(before);
  ok(after.length > 0 && after.every(e => e.level === 0),
    '比较值等于周期时 P1.7 恒低，只剩下降沿，实际 ' + after.length + ' 次边沿');
  /* 再把比较值清 0（EPC0H=EPC0L=0、CCAP0L=0）：恒高，不应再有下降沿。
     注意 EPC0H 会在回绕时被复制到 EPC0L，所以这里两位都要清。 */
  const before2 = edges.length;
  vm.sfr.PCA_PWM0 = 0xC0;
  vm.sfr.CCAP0H = 0x00;
  vm.sfr.CCAP0L = 0x00;
  pumpTo(vm, vm.vtime + 8);
  const after2 = edges.slice(before2);
  ok(after2.length > 0 && after2.every(e => e.level === 1),
    '比较值清 0 后 P1.7 恒高，实际 ' + after2.length + ' 次边沿');
}
{
  const { edges, hw } = pinEdges('P1', 7);
  const vm = runVm('void main(){ CMOD=0x00; CCAPM0=0x02; CCAP0H=0x80; CCAP0L=0x80; CCON=0x40; while(1){} }',
    8, hw);
  ok(!vm.error, '只开 CCF 中断、不开 PWM 的程序无运行错误：' + vm.error);
  ok(edges.length === 0, '没进 PWM 模式时 P1.7 不会被硬件改写，实际 ' + edges.length + ' 次边沿');
}

/* ---------- 6e. UART2：S2SM0 单选 8/9 位、T2 波特率、P_SW2 引脚 ---------- */
{
  const vm = runVm('void main(){ while(1){} }', 1);
  ok(vm.sfr.S2CON === 0x40, 'S2CON 复位值 0x40（B6 保留位读 1）');
  ok(vm.uart2BitMode() === 8 && vm.uart2FrameBits() === 10,
    '复位后是 8 位方式：1 起始 + 8 数据 + 1 停止共 10 位');
  ok(vm.uart2Pins().join(',') === 'P1.0,P1.1', 'UART2 默认 RXD2=P1.0、TXD2=P1.1');
  ok(vm.serial2Baud() === 0, 'T2 还没装初值时不报假波特率');
}
{
  const vm = runVm("void main(){ AUXR=0x14; T2H=0xFF; T2L=0xE8; S2CON=0x10; S2BUF='A';"
    + ' while(S2TI==0){} while(1){} }', 3);
  ok(!vm.error, 'UART2 8 位方式程序无运行错误：' + vm.error);
  ok(near(vm.serial2Baud(), 125000, 1), '12 MHz + T2 重装 0xFFE8（1T）为 125 kbps');
  ok(vm.serial2 === 'A' && !!(vm.sfr.S2CON & 0x02), '按 10 位帧发完才置 S2TI，串口收到 A');
  ok(vm.uart2FrameBits() === 10, 'S2CON=0x10 仍是 10 位 UART 帧，不是 8 位移位寄存器帧');
}
{
  const vm = runVm("void main(){ AUXR=0x14; T2H=0xFF; T2L=0xE8; S2CON=0x90; S2TB8=1;"
    + " S2BUF='B'; while(S2TI==0){} S2TI=0; while(1){} }", 3);
  ok(vm.uart2BitMode() === 9 && vm.uart2FrameBits() === 11, 'S2SM0=1 为 9 位方式，一帧 11 位');
  ok(!!vm.serial2LastFrame && vm.serial2LastFrame.bit8 === 1 && vm.serial2LastFrame.mode === 9,
    '第 9 位取 S2TB8，随帧记录下来');
}
{
  const vm = runVm('void main(){ P_SW2=0x01; while(1){} }', 1);
  ok(vm.uart2Pins().join(',') === 'P4.0,P4.2',
    'P_SW2.0=1 切到第二组：RXD2_2=P4.0、TXD2_2=P4.2（不是 P4.1）');
}
{
  const vm = runVm('unsigned char got;\nvoid main(){ S2CON=0x50; while(!S2RI){} got=S2BUF; S2RI=0; while(1){} }', 1);
  vm.receive2(0x42);
  vm.pump(20000, 5);
  vm.pump(20000, 5);
  ok(vm.globals.got === 0x42 && (vm.sfr.S2CON & 0x01) === 0,
    'UART2 轮询收到 0x42，清 S2RI 后标志回 0');
}

/* ---------- 6f. UART1：P_SW1.B7:B6 四组引脚 ---------- */
{
  const vm = runVm('void main(){ while(1){} }', 1);
  ok(vm.core.uart1 && vm.core.uart1.groups.length === 4, 'UART1 有 P_SW1.B7:B6 四组引脚');
  const pins = vm.uart1Pins();
  ok(pins && pins.rxd === 'P3.0' && pins.txd === 'P3.1', '默认组：RxD=P3.0、TxD=P3.1');
  ok(vm.sfr.P_SW1 === 0, 'P_SW1 复位 0x00，UART1 留在第一组');
}
{
  const cases = [
    [0x40, 'P3.6', 'P3.7', '01'],
    [0x80, 'P1.6', 'P1.7', '10'],
    [0xC0, 'P4.3', 'P4.4', '11']
  ];
  for (const [val, rxd, txd, name] of cases) {
    const vm = runVm('void main(){ P_SW1=' + val + '; while(1){} }', 1);
    const pins = vm.uart1Pins();
    ok(pins.rxd === rxd && pins.txd === txd,
      'P_SW1=' + name + '（0x' + val.toString(16).toUpperCase() + '）：RxD=' + rxd + '、TxD=' + txd);
  }
}
{
  const vm = runVm('void main(){ P_SW1=0x4C; while(1){} }', 1);
  const u = vm.uart1Pins(), s = vm.spiPins();
  ok(u.rxd === 'P3.6' && u.txd === 'P3.7' && s.ss === 'P3.5' && s.sclk === 'P3.2',
    'P_SW1=0x4C 同时表达 UART1 第二组与 SPI 第四组，两组互不覆盖');
  vm.sfr.P_SW1 = 0x00;
  ok(vm.uart1Pins().rxd === 'P3.0' && vm.uart1Pins().txd === 'P3.1',
    'P_SW1 清回 0x00 后 UART1 回默认 P3.0/P3.1');
}
{
  const others = ['stc89c52rc', 'stc15f2k60s2', 'stc12c5a60s2'];
  for (const id of others) {
    const vm = new C51.VM('void main(){ while(1){} }', {
      onPortWrite() {}, onBitWrite() {}, readPort(p, v) { return v; }, service() {}, syncAll() {}
    }, null, id);
    ok(vm.uart1Pins() === null, id + ' 的 UART1 没有可选引脚组，uart1Pins() 返回 null');
  }
}

/* ---------- 6g. SPI：四组引脚、SPR 分频与虚拟 Flash ---------- */
{
  const vm = runVm('void main(){ while(1){} }', 1);
  ok(vm.core.spi && vm.core.spi.groups.length === 4 && vm.core.spi.vec === 9,
    'SPI 中断号 9，P_SW1 可选四组引脚');
  ok(vm.spiPins().ss === 'P1.2' && vm.spiPins().mosi === 'P1.3'
    && vm.spiPins().miso === 'P1.4' && vm.spiPins().sclk === 'P1.5',
    '默认组：SS=P1.2、MOSI=P1.3、MISO=P1.4、SCLK=P1.5');
  ok(vm.sfr.SPCTL === 0x04, 'SPCTL 复位 0x04：CPHA=1，SPI 未使能');
}
{
  const vm = runVm('void main(){ P_SW1=0x0C; while(1){} }', 1);
  const pins = vm.spiPins();
  ok(pins && pins.ss === 'P3.5' && pins.mosi === 'P3.4' && pins.miso === 'P3.3' && pins.sclk === 'P3.2',
    'P_SW1=11（0x0C）在 STC8 上是有效的第 4 组：SS=P3.5、SCLK=P3.2');
  vm.sfr.P_SW1 = 0x08;
  ok(vm.spiPins().sclk === 'P7.7', 'P_SW1=10 切到第 3 组：SCLK=P7.7');
}
{
  const hw = C51HW.createHardware();
  const vm = new C51.VM('unsigned char id1;\nunsigned char id2;\nvoid main(){'
    + ' P_SW1=0x0C; SPCTL=0xD0;'
    + ' SPDAT=0x9F; while(SPIF==0){} SPIF=0; id1=SPDAT;'
    + ' SPDAT=0xFF; while(SPIF==0){} SPIF=0; id2=SPDAT;'
    + ' while(1){} }', hw, null, CHIP);
  pumpTo(vm, 2);
  ok(!vm.error, 'SPI 主机程序无运行错误：' + vm.error);
  ok(near(vm.spiClockHz(), 3000000, 1), 'SPCTL 低两位 00 为 SYSclk/4 = 3 MHz');
  ok(vm.globals.id2 === 0xEF, '读 JEDEC 时第二个字节是 EF，实际 0x'
    + Number(vm.globals.id2 || 0).toString(16).toUpperCase());
  ok(vm.spi.transfers === 2 && !!(vm.sfr.SPSTAT & 0x80), '两次交换后 SPIF=1');
  const timing = vm.spiTiming();
  ok(timing && timing.enabled && timing.master && timing.cpha === 0 && timing.sampleEdge === 'leading'
    && near(timing.byteUs, 8 / 3, 1e-9), 'SPCTL=0xD0 是 CPOL=0/CPHA=0，3 MHz 下一字节约 2.67 µs');
}

/* ---------- 7. 导出闭环 ---------- */
{
  const prof = EXPORT.chipProfile(CHIP);
  ok(prof.id === CHIP && prof.exportable !== false, '导出 profile 能认出 STC8，且不再拦截');
  const keil = EXPORT.build({
    name: 'stc8-export',
    chipId: CHIP,
    files: [{ path: 'main.c', content: 'void main(){}' }]
  }, 'keil');
  const keilNames = keil.generated.map(x => x.name);
  ok(keil.chip.id === CHIP && keilNames.indexOf('include/STC8A8K64S4A12.H') >= 0
    && keilNames.indexOf('include/REGX52.H') >= 0, 'C51 包附带 STC8 芯片头与 REGX52 垫片');
  const keilHeader = keil.generated.find(x => x.name === 'include/STC8A8K64S4A12.H').content;
  ok(keilHeader.includes('sfr P4 = 0xC0;'), 'C51 芯片头包含 P4');
  ok(keilHeader.includes('sfr ADC_CONTR = 0xBC;') && keilHeader.includes('sfr CCAP0L = 0xEA;')
    && keilHeader.includes('sfr PCA_PWM3 = 0xF5;'), 'C51 头补 ADC 与 4 路 PCA SFR');
  ok(keilHeader.includes('sbit CR = CCON^6;') && keilHeader.includes('#define ADC_START 0x40'),
    'C51 头补 PCA 位别名与 ADC 控制位宏');
  ok(keilHeader.includes('sfr S2CON = 0x9A;') && keilHeader.includes('sfr S2BUF = 0x9B;')
    && keilHeader.includes('sfr SPCTL = 0xCE;') && keilHeader.includes('sfr SPSTAT = 0xCD;')
    && keilHeader.includes('sfr SPDAT = 0xCF;'), 'C51 头补 UART2 与 SPI 的 SFR');
  ok(keilHeader.includes('#define ESPI 0x02') && keilHeader.includes('#define ES2 0x01'),
    'C51 头补 IE2 的 ESPI / ES2 位宏');
  ok(keilHeader.includes('#include <absacc.h>') && keilHeader.includes('#define I2CCFG XBYTE[0xFE80]')
    && keilHeader.includes('#define I2CRXD XBYTE[0xFE87]'),
    'C51 头把扩展 SFR 写成 XBYTE 绝对地址宏');
  ok(!/sbit\s+SMOD0?\s*=/.test(keilHeader),
    'PCON 不在位寻址区，头里不再生成 SMOD / SMOD0 的 sbit');

  const sdcc = EXPORT.build({
    name: 'stc8-export',
    chipId: CHIP,
    files: [{ path: 'main.c', content: 'void main(){}' }]
  }, 'sdcc');
  const sdccHeader = sdcc.generated.find(x => x.name === 'include/STC8A8K64S4A12.H');
  ok(!!sdccHeader && sdccHeader.content.includes('__sfr __at (0xC0) P4;')
    && sdccHeader.content.includes('__sbit __at (0xFF) P77;'), 'SDCC 包生成 P4~P7 与位名');
  ok(sdccHeader.content.includes('__sfr __at (0xBC) ADC_CONTR;')
    && sdccHeader.content.includes('__sfr __at (0xED) CCAP3L;')
    && sdccHeader.content.includes('__sbit __at (0xDE) CR;'), 'SDCC 头补 ADC/PCA SFR 与 PCA 位名');
  ok(sdccHeader.content.includes('#define ADC_START 0x40'), 'SDCC 头补 ADC 控制位宏');
  ok(sdccHeader.content.includes('#define I2CCFG (*(unsigned char volatile __xdata *)0xFE80)'),
    'SDCC 头把扩展 SFR 写成绝对地址的 xdata 指针宏');
  ok(sdccHeader.content.includes('__sfr __at (0x9A) S2CON;')
    && sdccHeader.content.includes('__sfr __at (0xCE) SPCTL;')
    && sdccHeader.content.includes('__sfr __at (0xCF) SPDAT;'),
    'SDCC 头补 UART2 与 SPI 的 SFR');
  ok(EXPORT.chipProfile('stc12c5a60s2').exportable !== false, 'STC12 导出不受影响');
}

/* ---------- 8. 看门狗 / 片内 EEPROM / 比较器 ---------- */
{
  ok(['WDT_CONTR', 'IAP_DATA', 'IAP_ADDRH', 'IAP_ADDRL', 'IAP_CMD', 'IAP_TRIG', 'IAP_CONTR',
    'CMPCR1', 'CMPCR2'].every(n => core.sfrNames.indexOf(n) >= 0), 'SFR 表补看门狗、IAP 与比较器寄存器');
  ok(core.wdt && core.iap && core.cmp, '核表带 wdt / iap / cmp 描述块');
  ok(core.cmp.vec === 21 && core.vecList.indexOf(21) >= 0, '比较器向量 21 已登记');
  ok(core.iap.size === 1024 && core.iap.page === 512, 'EEPROM 1 KB，擦除按 512 字节页');
}

/* 8.1 看门狗：0x21 = EN + PS001 → 131.072 ms；溢出复位并置 WDT_FLAG */
{
  const off = runVm('void main(){ while(1); }', 200);
  ok(!off.done && off.wdt.resets === 0, 'WDT_CONTR 复位值为 0：不写就不会咬');

  const vm = runVm('void main(){ while(1); }', 1);
  vm.writeSfr('WDT_CONTR', 0x21);
  ok(vm.wdtInfo().enabled && vm.wdtLimitUs() === 131072, '0x21 开狗，PS=001 时窗口 131072 µs');
  vm.writeSfr('WDT_CONTR', 0xC1);
  ok(vm.sfr.WDT_CONTR & 0x80, 'WDT_FLAG 是只读状态位，写 0xC1 只是把 bit7 立起来，EN_WDT 仍为 0');
  vm.writeSfr('WDT_CONTR', 0x21);
  pumpTo(vm, 400);
  ok(vm.done && vm.resetBy === 'watchdog' && (vm.sfr.WDT_CONTR & 0x80) && vm.wdt.resets === 1,
    '不喂狗：131 ms 后溢出，done/resetBy=watchdog、WDT_FLAG=1');

  const fed = runVm('void main(){ while(1); }', 1);
  fed.writeSfr('WDT_CONTR', 0x21);
  for (let i = 0; i < 30; i += 1) {
    pumpTo(fed, fed.vtime + 50);
    fed.writeSfr('WDT_CONTR', 0x31);
  }
  ok(!fed.done && fed.wdt.count < fed.wdtLimitUs(), '每 50 ms 喂一次狗（写 CLR_WDT）：计数被清零，不溢出');
}

/* 8.2 片内 EEPROM：读/写/擦、触发序列与 IAPEN */
{
  const vm = runVm('void main(){ while(1); }', 1);
  ok(vm.iap.mem.length === 1024 && vm.iap.mem.every(v => v === 0xFF), 'EEPROM 初始全 0xFF');

  const iapWrite = (v, addr, val) => {
    v.writeSfr('IAP_CONTR', 0x80);
    v.writeSfr('IAP_CMD', 0x02);
    v.writeSfr('IAP_ADDRH', addr >> 8);
    v.writeSfr('IAP_ADDRL', addr & 0xFF);
    v.writeSfr('IAP_DATA', val);
    v.writeSfr('IAP_TRIG', 0x5A);
    v.writeSfr('IAP_TRIG', 0xA5);
  };
  iapWrite(vm, 0x0034, 0xA7);
  ok(vm.iap.mem[0x34] === 0xA7 && vm.iap.lastOp.cmd === 'write', '写：0x34 变成 0xA7，命令执行后 IAP_CMD 清 0');
  ok(vm.sfr.IAP_CMD === 0, 'IAP_CMD 执行完自动清零');

  vm.writeSfr('IAP_CMD', 0x01);
  vm.writeSfr('IAP_TRIG', 0x5A);
  vm.writeSfr('IAP_TRIG', 0xA5);
  ok(vm.sfr.IAP_DATA === 0xA7, '读：IAP_DATA 拿回 0xA7');

  vm.writeSfr('IAP_CMD', 0x03);
  vm.writeSfr('IAP_TRIG', 0x5A);
  vm.writeSfr('IAP_TRIG', 0xA5);
  ok(vm.iap.mem[0x34] === 0xFF && vm.iap.mem[0x00] === 0xFF, '擦：整页 512 字节回到 0xFF');

  const bad = runVm('void main(){ while(1); }', 1);
  bad.writeSfr('IAP_CMD', 0x02);
  bad.writeSfr('IAP_TRIG', 0xA5);
  ok(bad.sfr.IAP_CONTR & 0x10, '触发顺序反了（先 A5）：CMD_FAIL 置 1，操作丢弃');

  const noen = runVm('void main(){ while(1); }', 1);
  noen.writeSfr('IAP_CMD', 0x02);
  noen.writeSfr('IAP_TRIG', 0x5A);
  noen.writeSfr('IAP_TRIG', 0xA5);
  ok((noen.sfr.IAP_CONTR & 0x10) && noen.iap.lastOp.why === 'IAPEN=0' && noen.iap.mem[0] === 0xFF,
    'IAPEN=0 时操作被丢弃：CMD_FAIL=1，内容不变');

  const sw = runVm('void main(){ while(1); }', 1);
  sw.writeSfr('IAP_CONTR', 0xA0);
  ok(sw.done && sw.resetBy === 'software', 'IAP_CONTR 写 SWRST：软件复位，resetBy=software');
}

/* 8.3 比较器：CMP+ P3.7 对内部 1.344 V，CMPO 走 P3.4 / P4.1，向量 21 */
{
  const vm = runVm('void main(){ while(1); }', 1);
  vm.writePort('P3', 0x80);
  vm.writeSfr('CMPCR1', 0x80);
  pumpTo(vm, 5);
  const info = vm.cmpInfo();
  ok(info.enabled && info.result === 1 && info.plusMv === 5000 && info.minusMv === 1344,
    'CMPEN=1、P3.7 为高：CMPRES=1（5000 mV > 1344 mV）');
  ok(info.outPin === 'P3.4' && !info.output, 'CMPOE=0 时不输出，默认出口 P3.4');

  vm.writeSfr('CMPCR1', 0x82);
  pumpTo(vm, 12);
  ok((vm.portValue('P3') >> 4) & 1, 'CMPOE=1：结果送到 P3.4，且没有变化时也持续驱动');

  vm.writeSfr('P_SW2', 0x04);
  pumpTo(vm, 18);
  ok(vm.cmpInfo().outPin === 'P4.1' && ((vm.sfr.P4 >> 1) & 1) === 1, 'P_SW2.B2=1：出口改到 P4.1');

  vm.writePort('P3', 0x00);
  pumpTo(vm, 26);
  ok(vm.cmpInfo().result === 0 && ((vm.sfr.P4 >> 1) & 1) === 0, 'P3.7 拉低：CMPRES=0，P4.1 跟着回落');

  const irq = runVm('void cmp_isr() interrupt 21 { P1 = 0x00; } void main(){ P1 = 0xFF; while(1); }', 1);
  irq.writePort('P3', 0x80);
  irq.writeSfr('CMPCR1', 0x80 | 0x10);
  irq.writeSfr('IE', 0x80);
  pumpTo(irq, 8);
  irq.writePort('P3', 0x00);
  pumpTo(irq, 20);
  ok(irq.portValue('P1') === 0x00 && ((irq.sfr.CMPCR1 >> 6) & 1) === 1,
    '下降沿（NIE）进 interrupt 21：ISR 执行，CMPIF 置 1');

  const inv = runVm('void main(){ while(1); }', 1);
  inv.writePort('P3', 0x80);
  inv.writeSfr('CMPCR2', 0x80);
  inv.writeSfr('CMPCR1', 0x82);
  pumpTo(inv, 10);
  ok(((inv.portValue('P3') >> 4) & 1) === 0, 'CMPCR2.INVCMPO=1：结果反相后再送出（CMPRES 仍为 1）');
}

/* 8.4 C43 P4~P7 的 SFR 行为 + 导出头 */
{
  const vm = runVm('void main(){ while(1); }', 1);
  ok([vm.sfr.P4, vm.sfr.P5, vm.sfr.P6, vm.sfr.P7].every(v => v === 0xFF), 'P4~P7 复位全高');
  vm.writeSfr('P4', 0x0F);
  ok(vm.sfr.P4 === 0x0F && vm.portValue('P4') === 0x0F, 'P4 可按 SFR 字节单独写，不进 40 脚预览板');

  const h = EXPORT.build({
    name: 'stc8-l5',
    chipId: CHIP,
    files: [{ path: 'main.c', content: 'void main(){}' }]
  }, 'keil').generated.find(x => x.name === 'include/STC8A8K64S4A12.H').content;
  ok(h.includes('sfr WDT_CONTR = 0xC1;') && h.includes('sfr IAP_CONTR = 0xC7;')
    && h.includes('sfr CMPCR1 = 0xE6;') && h.includes('sfr CMPCR2 = 0xE7;'),
    'C51 头补 WDT_CONTR / IAP 六件套 / CMPCR1 / CMPCR2');

  const sd = EXPORT.build({
    name: 'stc8-l5',
    chipId: CHIP,
    files: [{ path: 'main.c', content: 'void main(){}' }]
  }, 'sdcc').generated.find(x => x.name === 'include/STC8A8K64S4A12.H').content;
  ok(sd.includes('__sfr __at (0xC6) IAP_TRIG;') && sd.includes('__sfr __at (0xE6) CMPCR1;'),
    'SDCC 头同样补 IAP 与比较器寄存器');
}

/* ---------- 引脚冲突 ---------- */
{
  const vm = runVm(`
#include <STC8A8K64S4A12.H>
void main(){
  P_SW1 = 0x00;
  SPCTL = 0x50;      /* SPEN=1，SPI 占 P1.2~P1.5 */
  CCAPM2 = 0x42;     /* CCP2 走 PWM，占 P1.5 */
  while(1){}
}
`, 2);
  const pc = vm.pinConflicts();
  const hit = pc.find(x => x.pin === 'P1.5');
  ok(!!hit && hit.users.length === 2 && hit.users.join('/').indexOf('SPI') >= 0,
    'SPI 与 PCA PWM 抢 P1.5 能被查出：' + JSON.stringify(pc));
  ok(!pc.some(x => x.pin === 'P1.2'), '没人抢的 P1.2 不误报');
}
{
  const vm = runVm(`
#include <STC8A8K64S4A12.H>
void main(){
  SCON = 0x50;
  while(1){}
}
`, 2);
  ok(vm.pinConflicts().length === 0, '只开串口时没有引脚冲突');
}

/* ---------- 硬件 I2C 主机 + 板载 AT24C02 ---------- */
{
  const vm = runVm(`
#include <STC8A8K64S4A12.H>
void main(){
  I2CCFG = 0xC0;                 /* ENI2C=1, MSSL=1 */
  I2CMSCR = 0x81;                /* START */
  I2CTXD = 0xA0; I2CMSCR = 0x82; /* 设备地址 + 写 */
  I2CTXD = 0x10; I2CMSCR = 0x82; /* 字地址 */
  I2CTXD = 0x5A; I2CMSCR = 0x82; /* 数据 */
  I2CMSCR = 0x86;                /* STOP */
  P3 = I2CMSST;
  I2CMSCR = 0x81;
  I2CTXD = 0xA0; I2CMSCR = 0x82; /* 再写一次字地址，读完会自动加 1 */
  I2CTXD = 0x10; I2CMSCR = 0x82;
  I2CMSCR = 0x86;
  I2CMSCR = 0x81;
  I2CTXD = 0xA1; I2CMSCR = 0x82; /* 设备地址 + 读 */
  I2CMSCR = 0x84;                /* 收一个字节 */
  P1 = I2CRXD;
  I2CMSCR = 0x86;
  while(1){}
}
`, 3);
  ok(vm.stc8Eeprom && vm.stc8Eeprom[0x10] === 0x5A, '硬件 I2C 写进 AT24C02 的 0x10 单元');
  ok(vm.ports.P1 === 0x5A, '硬件 I2C 读回 0x5A（P1=0x' + vm.ports.P1.toString(16) + '）');
  ok((vm.ports.P3 & 0x02) === 0, '从机应答时 MSACKI=0');
}
{
  const vm = runVm(`
#include <STC8A8K64S4A12.H>
void main(){
  I2CCFG = 0xC0;
  I2CMSCR = 0x81;
  I2CTXD = 0xA2; I2CMSCR = 0x82;   /* 板上没有这个地址 */
  P1 = I2CMSST;
  while(1){}
}
`, 2);
  ok((vm.ports.P1 & 0x02) === 0x02, '不存在的从机地址：MSACKI=1（无应答）');
}
/* ---------- I2C 板级面板读数（i2cInfo） ---------- */
{
  const vm = runVm(`
#include <STC8A8K64S4A12.H>
void main(){
  I2CCFG = 0xC0;
  I2CMSCR = 0x81;
  I2CTXD = 0xA0; I2CMSCR = 0x82;
  I2CTXD = 0x20; I2CMSCR = 0x82;
  I2CTXD = 0x33; I2CMSCR = 0x82;
  I2CMSCR = 0x86;
  while(1){}
}
`, 2);
  const info = vm.i2cInfo();
  ok(info && info.enabled === true && info.busy === false, 'i2cInfo：ENI2C+MSSL 打开后报空闲');
  ok(info && info.wordAddr === 0x20 && info.cell === 0x33,
    'i2cInfo：显示刚写过的 0x20 单元与其中的 0x33（不是加 1 之后的下一格）');
  ok(info && info.lastCmd === 6 && info.ack === 0, 'i2cInfo：最近一条命令是 STOP、从机有应答');
  const vm15 = new C51.VM('void main(){while(1){}}', {
    onPortWrite() {}, onBitWrite() {}, readPort(p, v) { return v; }, service() {}, syncAll() {}
  }, null, 'stc15f2k60s2');
  ok(vm15.i2cInfo() === null, 'i2cInfo：非 STC8 芯片返回 null（界面不画 I2C 卡片）');
}
/* 工程菜单里的 I2C 示例必须真的能跑：源码直接从 app.js 里取，避免测试和界面各写一份 */
{
  const appSrc = fs.readFileSync(path.join(__dirname, 'src', 'app.js'), 'utf8');
  const m = appSrc.match(/var I2C_DEMO_CODE = \[([\s\S]*?)\]\.join\('\\n'\);/);
  ok(!!m, 'app.js 里有 I2C_DEMO_CODE');
  let demo = '';
  try { demo = new Function('return [' + m[1] + ']')().join('\n'); } catch (e) { demo = ''; }
  const vm = runVm(demo, 30);
  ok(!vm.error && String(vm.serial || '').indexOf('I2C:5A') >= 0,
    'I2C 示例跑通：串口打印 I2C:5A（实际 ' + JSON.stringify(String(vm.serial || '')) + '）');
  ok(vm.stc8Eeprom && vm.stc8Eeprom[0x10] === 0x5A, 'I2C 示例把 0x5A 写进了 AT24C02 的 0x10');
  ok(vm.ports.P2 === 0xA5, 'I2C 示例把读回的值取反送到 P2（P2=0x' + vm.ports.P2.toString(16) + '）');
}

/* ---------- 绝对地址寻址：扩展 SFR 区与普通 XRAM ---------- */
{
  const vm = runVm(`
void main(){
  unsigned char xdata *p;
  p = (unsigned char xdata *)0x0100;
  *p = 0x3C;
  P2 = *p;
  *(unsigned char xdata *)0xFE80 = 0xC0;   /* ENI2C=1、MSSL=1 */
  *(unsigned char xdata *)0xFE86 = 0xA0;
  *(unsigned char xdata *)0xFE81 = 0x09;   /* START + 发 + 收 ACK */
  P1 = *(unsigned char xdata *)0xFE82;
  while(1){}
}
`, 3);
  ok(vm.ports.P2 === 0x3C, '绝对地址指针读写普通 XRAM（P2=0x' + vm.ports.P2.toString(16) + '）');
  ok(vm.sfr.I2CCFG === 0xC0, '写 0xFE80 落到 I2CCFG，不是普通 XRAM');
  ok((vm.ports.P1 & 0x40) === 0x40, '写 0xFE81 触发 I2C 命令，读 0xFE82 拿到 MSIF=1');
  ok(vm.stc8Eeprom && vm.xdata.get(0x100) === 0x3C, '扩展 SFR 不会占用普通 XRAM 的 0x0100');
}
{
  const vm = runVm(`
void main(){
  unsigned char xdata *p;
  p = (unsigned char xdata *)0xFFFF;
  p = p + 1;
  while(1){}
}
`, 2);
  ok(/0x0000~0xFFFF/.test(vm.error || ''), '绝对地址指针越过 0xFFFF 报错');
}

/* ---------- 增强型 PWM（手册第 19 章） ---------- */
{
  ok(core.pwm && core.pwm.channels === 8 && core.pwm.vec === 22 && core.pwm.groups.join(',') === 'P2,P1,P6',
    '核表有 8 通道增强型 PWM，向量 22，引脚组 P2/P1/P6');
  ok(['PWMCFG', 'PWMIF', 'PWMFDCR', 'PWMCR'].every(n => core.sfrNames.indexOf(n) >= 0),
    'PWMCFG/PWMIF/PWMFDCR/PWMCR 在普通 SFR 表里');
}
{
  /* 手册 19.2.1 的例程：周期 0x1000、T1=0x0100、T2=0x0500、PWM0CR=0x80 */
  const vm = runVm(`
sfr P_SW2 = 0xBA;
sfr PWMCR = 0xFE;
#define PWMCKS (*(unsigned char volatile xdata *)0xFFF2)
#define PWMCH  (*(unsigned char volatile xdata *)0xFFF0)
#define PWMCL  (*(unsigned char volatile xdata *)0xFFF1)
#define PWM0T1H (*(unsigned char volatile xdata *)0xFF00)
#define PWM0T1L (*(unsigned char volatile xdata *)0xFF01)
#define PWM0T2H (*(unsigned char volatile xdata *)0xFF02)
#define PWM0T2L (*(unsigned char volatile xdata *)0xFF03)
#define PWM0CR  (*(unsigned char volatile xdata *)0xFF04)
void main(void) {
  P_SW2 = 0x80;
  PWMCKS = 0x00;
  PWMCH = 0x10;
  PWMCL = 0x00;
  PWM0T1H = 0x01; PWM0T1L = 0x00;
  PWM0T2H = 0x05; PWM0T2L = 0x00;
  PWM0CR = 0x80;
  P_SW2 = 0x00;
  PWMCR = 0x80;
  while (1) { }
}
`, 400);
  const info = vm.pwmInfo();
  ok(!vm.error && info.period === 0x1000, 'PWMCH/PWMCL 组成 15 位周期（0x' + info.period.toString(16) + '）');
  ok(info.ch[0].t1 === 0x0100 && info.ch[0].t2 === 0x0500, 'PWM0T1/T2 两个翻转点按高低字节拼回');
  ok(near(info.freq, 12000000 / 0x1001, 1), '频率 = SYSclk/(周期+1)（实际 ' + info.freq.toFixed(1) + ' Hz）');
  ok(near(info.ch[0].duty, (0x1001 - 0x500) / 0x1001, 0.001),
    'PWM0 占空比按 T2 翻高算（实际 ' + (info.ch[0].duty * 100).toFixed(1) + '%）');
  ok(info.ch[0].pin === 'P2.0' && info.ch[0].on, 'PWM0CR.ENC0O=1 后 P2.0 由 PWM0 驱动');
  ok(vm.pwm.wraps > 0 && (vm.sfr.PWMCFG & 0x80), '计数器归零会置 CBIF，并累计周期数');
}
{
  /* T1 == T2：第二个翻转点被忽略，只翻低；CnINI=1 时占空比只剩开头一段 */
  const vm = runVm(`
sfr P_SW2 = 0xBA;
sfr PWMCR = 0xFE;
void main(void) {
  P_SW2 = 0x80;
  *(unsigned char volatile xdata *)0xFFF0 = 0x00;
  *(unsigned char volatile xdata *)0xFFF1 = 0xFF;
  *(unsigned char volatile xdata *)0xFF10 = 0x00;
  *(unsigned char volatile xdata *)0xFF11 = 0x40;
  *(unsigned char volatile xdata *)0xFF12 = 0x00;
  *(unsigned char volatile xdata *)0xFF13 = 0x40;
  *(unsigned char volatile xdata *)0xFF14 = 0xC0;
  P_SW2 = 0x00;
  PWMCR = 0x80;
  while (1) { }
}
`, 60);
  const c = vm.pwmInfo().ch[1];
  ok(c.t1 === 0x40 && c.t2 === 0x40, 'T1==T2 的通道两个翻转点都读得回来');
  ok(near(c.duty, 0x40 / 0x100, 0.002), 'T1==T2 时只翻低，占空比只算初始高电平段（实际 ' + (c.duty * 100).toFixed(1) + '%）');
}
{
  /* Cn_S 引脚切换 + HLD 强制电平 */
  const vm = runVm(`
sfr P_SW2 = 0xBA;
sfr PWMCR = 0xFE;
void main(void) {
  P_SW2 = 0x80;
  *(unsigned char volatile xdata *)0xFFF0 = 0x00;
  *(unsigned char volatile xdata *)0xFFF1 = 0x7F;
  *(unsigned char volatile xdata *)0xFF04 = 0x88;   /* PWM0 → P1.0 */
  *(unsigned char volatile xdata *)0xFF14 = 0x90;   /* PWM1 → P6.1 */
  *(unsigned char volatile xdata *)0xFF24 = 0x80;   /* PWM2 留在 P2.2 */
  *(unsigned char volatile xdata *)0xFF25 = 0x02;   /* HC2H：强制高 */
  *(unsigned char volatile xdata *)0xFF35 = 0x01;   /* PWM3 强制低 */
  *(unsigned char volatile xdata *)0xFF34 = 0x80;
  P_SW2 = 0x00;
  PWMCR = 0x80;
  while (1) { }
}
`, 20);
  const inf = vm.pwmInfo();
  ok(inf.ch[0].pin === 'P1.0' && inf.ch[1].pin === 'P6.1' && inf.ch[2].pin === 'P2.2',
    'Cn_S=01/10/00 分别切到 P1.n / P6.n / P2.n');
  ok(inf.ch[2].level === 1 && inf.ch[3].level === 0, 'PWMnHLD 的 HCnH/HCnL 强制输出高/低');
  ok((vm.ports.P6 & 0x02) === 0x00, '切到 P6.1 的通道真的写到了 P6 端口（初始低）');
}
{
  /* 归零中断：向量 22，ECBI=1 时每个周期进一次 */
  const vm = runVm(`
sfr P_SW2 = 0xBA;
sfr PWMCR = 0xFE;
volatile unsigned int g_n = 0;
void pwm_isr(void) interrupt 22 { g_n++; PWMCFG = 0x80; }
void main(void) {
  P_SW2 = 0x80;
  *(unsigned char volatile xdata *)0xFFF0 = 0x00;
  *(unsigned char volatile xdata *)0xFFF1 = 0xFF;
  *(unsigned char volatile xdata *)0xFF04 = 0x80;
  P_SW2 = 0x00;
  EA = 1;
  PWMCR = 0xC0;
  while (1) { }
}
`, 300);
  ok(!vm.error && vm.globals.g_n > 0, 'PWMCR.ECBI=1 时归零进 interrupt 22（' + vm.globals.g_n + ' 次）');
  ok(vm.globals.g_n <= vm.pwm.wraps, '中断次数不超过实际归零次数（' + vm.pwm.wraps + '）');
}
{
  /* T2 溢出作 PWM 时钟：PWMCKS.SELT2=1 */
  const vm = runVm(`
sfr P_SW2 = 0xBA;
sfr PWMCR = 0xFE;
void main(void) {
  P_SW2 = 0x80;
  *(unsigned char volatile xdata *)0xFFF2 = 0x10;   /* SELT2=1 */
  *(unsigned char volatile xdata *)0xFFF0 = 0x00;
  *(unsigned char volatile xdata *)0xFFF1 = 0x1F;
  *(unsigned char volatile xdata *)0xFF04 = 0x80;
  P_SW2 = 0x00;
  T2H = 0xFF; T2L = 0xE0; T2R = 1;
  PWMCR = 0x80;
  while (1) { }
}
`, 500);
  ok(!vm.error && vm.pwm.wraps > 0, 'PWMCKS.SELT2=1 时 PWM 计数由 T2 溢出推进（' + vm.pwm.wraps + ' 个周期）');
}
{
  /* 故障检测：FDIO 选 P3.5，默认高电平，FLTFLIO=1 时输出转高阻 */
  const vm = runVm(`
sfr P_SW2 = 0xBA;
sfr PWMCR = 0xFE;
void main(void) {
  P_SW2 = 0x80;
  *(unsigned char volatile xdata *)0xFFF0 = 0x00;
  *(unsigned char volatile xdata *)0xFFF1 = 0xFF;
  *(unsigned char volatile xdata *)0xFF04 = 0x80;
  P_SW2 = 0x00;
  PWMFDCR = 0x32;          /* ENFD=1、FLTFLIO=1、FDIO=1 */
  PWMCR = 0x80;
  while (1) { }
}
`, 30);
  const fd = vm.sfr.PWMFDCR;
  ok(!!(fd & 0x01), 'P3.5 高电平触发 FDIF');
  ok(vm.pwmInfo().fault && !vm.pwmInfo().ch[0].on, 'FLTFLIO=1 时通道输出转高阻、卡片显示故障');
}
{
  /* 计数速率：vtime 是毫秒，12 MHz、SYSclk/1 下每毫秒应走 12000 个计数 */
  const vm = runVm(`
sfr P_SW2 = 0xBA;
sfr PWMCR = 0xFE;
void main(void) {
  P_SW2 = 0x80;
  *(unsigned char volatile xdata *)0xFFF0 = 0x7F;   /* 周期 0x7FFF，1 ms 内不归零 */
  *(unsigned char volatile xdata *)0xFFF1 = 0xFF;
  P_SW2 = 0x00;
  PWMCR = 0x80;
  while (1) { }
}
`, 1);
  const inf = vm.pwmInfo();
  ok(vm.vtime >= 0.95 && inf.counter > 10000 && inf.counter < 12600,
    '12 MHz、SYSclk/1：1 ms 走 ' + inf.counter + ' 个计数（应为 12000 上下，不是 12）');
}
{
  /* ETADC：PWMCFG.B6=1 且 ADC 已上电，计数走到 TADC 由硬件置 START */
  const vm = runVm(`
sfr P_SW2 = 0xBA;
sfr PWMCR = 0xFE;
void main(void) {
  P_SW2 = 0x80;
  *(unsigned char volatile xdata *)0xFFF0 = 0x03;   /* 周期 0x03FF */
  *(unsigned char volatile xdata *)0xFFF1 = 0xFF;
  *(unsigned char volatile xdata *)0xFFF3 = 0x02;   /* TADC = 0x0200 */
  *(unsigned char volatile xdata *)0xFFF4 = 0x00;
  *(unsigned char volatile xdata *)0xFF04 = 0x80;
  P_SW2 = 0x00;
  ADC_CONTR = 0x80;          /* 只上电，软件不写 START */
  PWMCFG = 0x40;             /* ETADC=1 */
  PWMCR = 0x80;
  while (1) { }
}
`, 200, {
    onPortWrite() {}, onBitWrite() {}, readPort(p, v) { return v; },
    service() {}, syncAll() {}, adcRead() { return 0x200; }
  });
  const inf = vm.pwmInfo();
  ok(inf.etadc && inf.tadc === 0x200 && inf.adcTrig > 0,
    'ETADC=1：计数每跨过 TADC 触发一次 ADC（' + inf.adcTrig + ' 次）');
  ok(((vm.sfr.ADC_CONTR >> 5) & 1) === 1, '硬件触发后 ADC_FLAG 置 1，软件全程没写 START');
  ok(vm.sfr.ADC_RES !== 0 || vm.sfr.ADC_RESL !== 0, '触发后的转换结果写进了 ADC_RES/ADC_RESL');
}
{
  /* ETADC=0：同样的 TADC 设置也不该有任何触发 */
  const vm = runVm(`
sfr P_SW2 = 0xBA;
sfr PWMCR = 0xFE;
void main(void) {
  P_SW2 = 0x80;
  *(unsigned char volatile xdata *)0xFFF0 = 0x03;
  *(unsigned char volatile xdata *)0xFFF1 = 0xFF;
  *(unsigned char volatile xdata *)0xFFF3 = 0x02;
  *(unsigned char volatile xdata *)0xFFF4 = 0x00;
  *(unsigned char volatile xdata *)0xFF04 = 0x80;
  P_SW2 = 0x00;
  ADC_CONTR = 0x80;
  PWMCR = 0x80;
  while (1) { }
}
`, 200, {
    onPortWrite() {}, onBitWrite() {}, readPort(p, v) { return v; },
    service() {}, syncAll() {}, adcRead() { return 0x200; }
  });
  ok(vm.pwm.adcTrig === 0 && vm.sfr.ADC_RES === 0 && ((vm.sfr.ADC_CONTR >> 5) & 1) === 0,
    'ETADC=0 时不触发 ADC，ADC_FLAG 与结果都保持 0');
}
{
  /* 中断 22 的来源计数：归零（ECBI）与通道 T1 翻转（ECnI+ECnT1SI）分开记 */
  const vm = runVm(`
sfr P_SW2 = 0xBA;
sfr PWMCR = 0xFE;
void main(void) {
  P_SW2 = 0x80;
  *(unsigned char volatile xdata *)0xFFF0 = 0x00;   /* 周期 0x00FF */
  *(unsigned char volatile xdata *)0xFFF1 = 0xFF;
  *(unsigned char volatile xdata *)0xFF00 = 0x00;   /* PWM0T1=0x0080 */
  *(unsigned char volatile xdata *)0xFF01 = 0x80;
  *(unsigned char volatile xdata *)0xFF04 = 0x85;   /* ENC0O + EC0I + EC0T1SI */
  P_SW2 = 0x00;
  PWMCR = 0xC0;             /* ENPWM + ECBI */
  while (1) { }
}
`, 300);
  const inf = vm.pwmInfo();
  ok(inf.irqWrap > 0 && inf.irqCh[0] > 0,
    '中断 22 来源分开计数：归零 ' + inf.irqWrap + ' 次、PWM0 翻转 ' + inf.irqCh[0] + ' 次');
  ok(inf.irqCh[1] === 0 && inf.irqCh[7] === 0, '没开的通道不计数');
}
{
  /* 板级故障注入：模拟 P3.5 拉高，ENFD+FLTFLIO+FDIO 时八路停驱动 */
  const vm = runVm(`
sfr P_SW2 = 0xBA;
sfr PWMCR = 0xFE;
void main(void) {
  P_SW2 = 0x80;
  *(unsigned char volatile xdata *)0xFFF0 = 0x00;
  *(unsigned char volatile xdata *)0xFFF1 = 0xFF;
  *(unsigned char volatile xdata *)0xFF04 = 0xC0;
  P_SW2 = 0x00;
  PWMFDCR = 0x72;           /* ENFD=1、FLTFLIO=1、INVIO=1（低有效）、FDIO=1 */
  PWMCR = 0x80;
  while (1) { }
}
`, 10);
  ok(!vm.pwmInfo().fault, 'P3.5 松开（高电平、低有效）时不算故障');
  ok(vm.pwmFaultInject(true) === true, '按住故障注入后进入故障高阻');
  ok(vm.pwmInfo().fault && !vm.pwmInfo().ch[0].on && vm.pwmInfo().faults === 1,
    '故障计数 1 次、通道输出停止驱动');
  ok(vm.pwmFaultInject(false) === false && vm.pwmInfo().ch[0].on,
    '松开后故障解除，通道恢复驱动');
  vm.sfr.PWMFDCR = 0x52;    /* 关掉 ENFD，注入不该生效 */
  ok(!vm.pwmFaultInject(true) && !vm.pwmInfo().fault, 'ENFD=0 时注入被忽略');
}
{
  /* 互补 + 死区预设：主通道 CnINI=1、从通道 CnINI=0，两个换向沿各留 dt 个计数 */
  const vm = runVm(`
sfr P_SW2 = 0xBA;
sfr PWMCR = 0xFE;
void main(void) {
  P_SW2 = 0x80;
  *(unsigned char volatile xdata *)0xFFF0 = 0x0F;   /* 周期 0x0FFF */
  *(unsigned char volatile xdata *)0xFFF1 = 0xFF;
  *(unsigned char volatile xdata *)0xFF04 = 0x80;   /* PWM0 输出使能 */
  P_SW2 = 0x00;
  PWMCR = 0x80;
  while (1) { }
}
`, 20);
  const r = vm.pwmApplyComplementary(0, 1);           /* 12 MHz、SYSclk/1 → 1 µs = 12 计数 */
  ok(r.ok && r.dt === 12 && r.high === 2036, '互补预设：1 µs 死区=12 计数，高电平 2036/4096');
  ok(vm.pwm.ch[0].t1 === 2036 && vm.pwm.ch[0].t2 === 0 && (vm.pwm.ch[0].cr & 0xC0) === 0xC0,
    '主通道 PWM0：CnINI=1、T1=2036、T2=0');
  ok(vm.pwm.ch[1].t1 === 4084 && vm.pwm.ch[1].t2 === 2048 && (vm.pwm.ch[1].cr & 0xC0) === 0x80,
    '从通道 PWM1：CnINI=0、T2=2048、T1=4084');
  ok(vm.pwm.ch[1].t2 - vm.pwm.ch[0].t1 === 12 && 4096 - vm.pwm.ch[1].t1 === 12,
    '两个换向沿的死区都是 12 个计数');
  const cInf = vm.pwmInfo();
  ok(near(cInf.ch[0].duty, 2036 / 4096, 0.001) && near(cInf.ch[1].duty, 2036 / 4096, 0.001),
    '互补两路占空比相等（49.7%），合计约一个周期减两段死区');
  ok(!vm.pwmApplyComplementary(1, 1).ok, '奇数通道不能当主通道');
  ok(!vm.pwmApplyComplementary(0, 200).ok, '死区超过周期时明确拒绝');
  const ra = vm.pwmApplyComplementaryAll(1);
  ok(ra.ok && ra.all && ra.pairs === 4,
    '四组一起套互补：一次返回四组结果');
  ok([0, 2, 4, 6].every(b => vm.pwm.ch[b].t1 === 2036 && vm.pwm.ch[b].t2 === 0
      && vm.pwm.ch[b + 1].t1 === 4084 && vm.pwm.ch[b + 1].t2 === 2048),
    '四组翻转点一致：主 2036/0、从 2048/4084');
  const allInf = vm.pwmInfo();
  ok([0, 1, 2, 3, 4, 5, 6, 7].every(i => near(allInf.ch[i].duty, 2036 / 4096, 0.001)),
    '八路占空比都是 49.7%');
  const rt = vm.pwmApplyThreePhase(1);
  ok(rt.ok && rt.mode === 'three' && rt.phases.join(',') === '0,1365,2731',
    '三相预设：三组相位 0/1365/2731，差约 1/3 周期');
  const tInf = vm.pwmInfo();
  ok([0, 1, 2, 3, 4, 5].every(i => near(tInf.ch[i].duty, 2036 / 4096, 0.001)),
    '三相互补六路占空比一致');
  ok(tInf.ch[2].t2 === 1365 && tInf.ch[4].t2 === 2731 && tInf.ch[4].t1 === 671,
    '第二、三组高边从 1365 / 2731 起跳，跨零那组换成低窗口写法');
}
{
  /* 导出头：C51 用 XBYTE + unsigned int 指针，SDCC 只给字节宏（int 小端） */
  const hdrSnap = { name: 'stc8-pwm', chipId: CHIP, files: [{ path: 'main.c', content: 'void main(){}' }] };
  const c51 = EXPORT.build(hdrSnap, 'keil').generated.find(x => x.name === 'include/STC8A8K64S4A12.H').content;
  ok(/sfr PWMCR = 0xFE;/.test(c51) && /#define PWM0CR XBYTE\[0xFF04\]/.test(c51),
    'C51 头有 PWMCR 与 PWM0CR 的 XBYTE 宏');
  ok(/#define PWM0T1 \(\*\(unsigned int volatile xdata \*\)0xFF00\)/.test(c51),
    'C51 头把 PWM0T1 导出成 16 位 xdata 指针宏');
  const sdcc = EXPORT.build(hdrSnap, 'sdcc').generated.find(x => x.name === 'include/STC8A8K64S4A12.H').content;
  ok(/__sfr __at \(0xFE\) PWMCR;/.test(sdcc) && /PWM0T1H/.test(sdcc) && /PWM7HLD/.test(sdcc),
    'SDCC 头有 PWM SFR 与 8 通道 H/L 字节宏');
  ok(!/#define PWM0T1 /.test(sdcc), 'SDCC 不导出 16 位 PWM0T1（int 小端会与 {H,L} 相反）');
}
{
  /* 示例工程：从 app.js 里抽出 EPWM_DEMO_CODE 真跑一遍 */
  const appSrc = fs.readFileSync(path.join(__dirname, 'src', 'app.js'), 'utf8');
  const m = /var EPWM_DEMO_CODE = \[([\s\S]*?)\]\.join\('\\n'\);/.exec(appSrc);
  ok(!!m, 'app.js 里有 EPWM_DEMO_CODE');
  if (m) {
    const code = m[1].split('\n').map(s => {
      const t = /^\s*'(.*)',?\s*$/.exec(s);
      return t ? t[1].replace(/\\'/g, "'") : null;
    }).filter(s => s !== null).join('\n');
    const vm = runVm(code, 300);
    const inf = vm.pwmInfo();
    ok(!vm.error && inf.enabled && inf.period === 0x0FFF, 'PWM 示例跑起来，周期 0x0FFF');
    ok(near(inf.ch[0].duty, 0.625, 0.002) && near(inf.ch[1].duty, 0.75, 0.002),
      'PWM 示例的 PWM0=62.5%、PWM1=75%');
    ok(inf.ch[4].pin === 'P1.4' && inf.ch[5].pin === 'P6.5', 'PWM 示例把 PWM4/PWM5 切到 P1.4 / P6.5');
    ok(appSrc.indexOf("id: 'proj-epwm-demo'") >= 0, '工程菜单有「打开增强型 PWM 示例工程」');
  }
  /* ETADC 示例：PWM 自己发 START，主循环读 FLAG 并把 12 位结果打上串口 */
  const ma = /var EPWM_ADC_DEMO_CODE = \[([\s\S]*?)\]\.join\('\\n'\);/.exec(appSrc);
  ok(!!ma, 'app.js 里有 EPWM_ADC_DEMO_CODE');
  if (ma) {
    const code = ma[1].split('\n').map(s => {
      const t = /^\s*'(.*)',?\s*$/.exec(s);
      return t ? t[1].replace(/\\'/g, "'") : null;
    }).filter(s => s !== null).join('\n');
    const vm = runVm(code, 600);
    const inf = vm.pwmInfo();
    ok(!vm.error && inf && inf.etadc && inf.tadc === 0x0200, 'ETADC 示例：ETADC=1、TADC=0x0200');
    ok(inf.adcTrig > 0 && inf.ch[0].on, 'ETADC 示例由 PWM 硬件触发 ' + (inf ? inf.adcTrig : 0) + ' 次');
    ok(/ADC:([0-9A-F]{4})/.test(vm.serial), 'ETADC 示例从串口打出 12 位采样值：'
      + (vm.serial.split('\n')[0] || '').trim());
    ok(appSrc.indexOf("id: 'proj-epwm-adc-demo'") >= 0, '工程菜单有「打开 PWM 触发 ADC 示例工程」');
  }
}
{
  const vm = new C51.VM('void main(){ while(1){} }', {
    onPortWrite() {}, onBitWrite() {}, readPort(p, v) { return v; }, service() {}, syncAll() {}
  }, null, 'stc15f2k60s2');
  ok(vm.pwm === null && vm.pwmInfo() === null, '非 STC8 芯片没有增强型 PWM 状态');
}

console.log('\n' + (fail ? '失败 ' + fail + ' 项' : '全部通过（' + pass + ' 项）'));
process.exit(fail ? 1 : 0);
