/* STC8A8K64S4A12 第四颗芯片回归（2.3.10 导出闭环）：
   核表、P0~P7、T0/T1 模式 0 的 16 位自动重装、T2 自动重装/中断 12/时钟输出、
   UART1 的 T1/T2 两种波特率源和方式 0 的 /2 分频，以及 C51 / SDCC 导出。 */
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
ok(C51.coreList.length === 4 && C51.resolveCore(CHIP).id === CHIP, '注册表共四颗芯片，能按 id 解析');
ok(core.clockHz === 12000000 && near(core.usPerCycle, 1 / 12), '12 MHz、1T：一个时钟约 0.083µs');
ok(core.ports.join(',') === 'P0,P1,P2,P3', '40 脚预览板只画 P0~P3');
ok(['P4', 'P5', 'P6', 'P7'].every(p => core.sfrNames.indexOf(p) >= 0), 'P4~P7 在 SFR 表里可读写');
ok(['AUXR', 'IE2', 'AUXINTIF', 'INTCLKO', 'T2H', 'T2L'].every(n => core.sfrNames.indexOf(n) >= 0),
  'SFR 表有 AUXR / IE2 / AUXINTIF / INTCLKO / T2H / T2L');
ok(core.timers.T0.mode0 === 'auto16' && core.timers.T1.mode0 === 'auto16',
  'T0/T1 模式 0 标记为 16 位自动重装');
ok(core.timers.T2.auto === 'always' && core.timers.T2.tfReg === 'AUXINTIF'
  && core.timers.T2.tfBit === 0x01 && core.timers.T2.vec === 12,
  'T2 16 位自动重装，T2IF 在 AUXINTIF.0，向量 12');
ok(core.uart1Clock === 't2' && core.uart1M0x6Div === 2 && core.auxrReset === 0x01,
  'UART1 可选 T2，方式 0 倍频为 /2，AUXR 复位值 0x01');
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
  ok(keil.generated.find(x => x.name === 'include/STC8A8K64S4A12.H').content.includes('sfr P4 = 0xC0;'),
    'C51 芯片头包含 P4');

  const sdcc = EXPORT.build({
    name: 'stc8-export',
    chipId: CHIP,
    files: [{ path: 'main.c', content: 'void main(){}' }]
  }, 'sdcc');
  const sdccHeader = sdcc.generated.find(x => x.name === 'include/STC8A8K64S4A12.H');
  ok(!!sdccHeader && sdccHeader.content.includes('__sfr __at (0xC0) P4;')
    && sdccHeader.content.includes('__sbit __at (0xFF) P77;'), 'SDCC 包生成 P4~P7 与位名');
  ok(EXPORT.chipProfile('stc12c5a60s2').exportable !== false, 'STC12 导出不受影响');
}

console.log('\n' + (fail ? '失败 ' + fail + ' 项' : '全部通过（' + pass + ' 项）'));
process.exit(fail ? 1 : 0);