/* STC12C5A60S2 第三颗芯片回归（L1/L2 + UART1）：
   GPIO、T0/T1 默认 12T 与 AUXR 切 1T、INT0/INT1、UART1，
   以及“没建模的外设不提前声明”和导出器件描述。 */
const fs = require('fs');
const path = require('path');
const vmPath = path.join(__dirname, 'src', 'vm.js');
const mod = { exports: {} };
new Function('module', 'exports', 'window', 'self', fs.readFileSync(vmPath, 'utf8'))(mod, mod.exports, {}, {});
const C51 = mod.exports;
const hwMod = { exports: {} };
new Function('module', 'exports', 'window', 'self',
  fs.readFileSync(path.join(__dirname, 'src', 'hw.js'), 'utf8'))(hwMod, hwMod.exports, {}, {});
const C51HW = hwMod.exports;
const tbMod = { exports: {} };
new Function('module', 'exports', 'window', 'self',
  fs.readFileSync(path.join(__dirname, 'src', 'toolchain-export.js'), 'utf8'))(tbMod, tbMod.exports, {}, {});
const EXPORT = tbMod.exports;

const CHIP = 'stc12c5a60s2';
let pass = 0, fail = 0;
function lv(r) { return r.fan / r.vt; }   // 每毫秒翻转次数
function ok(cond, msg) { if (cond) { pass++; console.log('PASS  ' + msg); } else { fail++; console.log('FAIL  ' + msg); } }

function pump(vm, ms) {
  const t0 = vm.vtime;
  while (vm.vtime - t0 < ms && !vm.done && !vm.error) vm.pump(20000, 5);
}

/* 跑 ms 毫秒虚拟时间，返回 P1 翻转次数与 vtime */
function pao(code, ms, extra) {
  let fan = 0;
  const hw = {
    onPortWrite(p) { if (p === 'P1') fan++; },
    readPort(p, v) { return v; },
    service() {}, syncAll() {}
  };
  const vm = new C51.VM(code, hw, null, CHIP);
  if (extra) extra(vm);
  while (vm.vtime < ms && !vm.error) vm.pump(20000, 5);
  return { fan, vt: vm.vtime, vm, err: vm.error };
}

function runVm(code, ms) {
  const vm = new C51.VM(code, {
    onPortWrite() {}, readPort(p, v) { return v; }, service() {}, syncAll() {}
  }, null, CHIP);
  pump(vm, ms);
  return vm;
}

function paoHw(code, ms) {
  const hw = C51HW.createHardware();
  const vm = new C51.VM(code, hw, null, CHIP);
  while (vm.vtime < ms && !vm.error && !vm.done) vm.pump(20000, 5);
  return { vm, hw, err: vm.error };
}

function paoAdc(code, adcCh, ms) {
  const hw = {
    onPortWrite() {}, readPort(p, v) { return v; }, service() {}, syncAll() {},
    adcRead(ch) { return adcCh[ch] || 0; }
  };
  const vm = new C51.VM(code, hw, null, CHIP);
  while (vm.vtime < ms && !vm.error && !vm.done) vm.pump(20000, 5);
  return vm;
}

function paoPwm12(code, ms) {
  const seen = [];
  const hw = {
    onPortWrite() {}, readPort(p, v) { return v; }, service() {}, syncAll() {},
    setPwm(i, on, duty, hz, pin, bits) { seen[i] = { on, duty, hz, pin, bits }; }
  };
  const vm = new C51.VM(code, hw, null, CHIP);
  while (vm.vtime < ms && !vm.error) vm.pump(20000, 5);
  return { vm, seen, err: vm.error };
}

function pumpTo(vm, ms) {
  let guard = 0;
  while (vm.vtime < ms && !vm.error && guard++ < 2000) vm.pump(2000, 0.05);
}

/* ---------- 1. 核表边界 ---------- */
const core = C51.cores[CHIP];
ok(!!core && core.name === 'STC12C5A60S2', '核表里有 STC12C5A60S2');
ok(C51.coreList.length === 5 && C51.resolveCore(CHIP).id === CHIP, '注册表共五颗芯片（四颗 8051 + STM32），能按 id 解析');
ok(core.clockHz === 12000000 && core.usPerCycle === 1, '按 12 MHz、复位 12T 建模');
ok(core.ports.join(',') === 'P0,P1,P2,P3', '端口只有 P0~P3（40 脚板）');
ok(core.timers.T0.divBit === 0x80 && core.timers.T1.divBit === 0x40, 'T0x12/T1x12 位对应 AUXR.7/6');
ok(core.timers.T2 === undefined, 'STC12 核表里没有 T2');
ok(core.vecList.join(',') === '0,1,2,3,4,5,6,7,8,9', '中断向量 0~9（LVD 6 已建模）');
ok(!!core.lvd && core.lvd.vec === 6 && core.lvd.flagBit === 0x20 && core.lvd.enableBit === 0x40,
  'LVD 向量 6，PCON.LVDF=bit5，IE.ELVD=bit6');
ok(!!core.uart2 && !!core.spi && !!core.adc && !!core.pca, 'PCA/ADC/SPI/UART2 描述已接入');
ok(core.pca.modules.length === 2 && core.pca.fixedPwmBits === 9, 'PCA 只有 2 路，固定 9 位 PWM（EPCnH:CCAPnH）');
ok(core.uart2.baud === 'brt', 'UART2 用 BRT 独立波特率发生器');
ok(core.spi.groups[0].ss === 'P1.4' && core.spi.groups[0].sclk === 'P1.7',
  'SPI 默认引脚 P1.4/SS ~ P1.7/SCLK');
ok(core.adc.adrjReg === 'AUXR1' && core.adc.adrjBit === 0x04, 'ADRJ 在 AUXR1.2');
ok(core.sfrNames.indexOf('AUXR') >= 0 && core.sfrNames.indexOf('S2CON') >= 0
  && core.sfrNames.indexOf('SPCTL') >= 0 && core.sfrNames.indexOf('ADC_CONTR') >= 0,
  'SFR 表有 AUXR / S2CON / SPCTL / ADC_CONTR');

/* ---------- 2. GPIO ---------- */
{
  const hw = C51HW.createHardware();
  const vm = new C51.VM('#include <REGX52.H>\nvoid main(){ P2 = 0xFE; P1 = 0x0F; while(1){} }',
    hw, null, CHIP);
  pump(vm, 20);
  ok(vm.ports.P2 === 0xFE && hw.leds[0] === 1 && hw.leds[1] === 0,
    'P2=0xFE 点亮 P2.0，leds=' + hw.leds.join(''));
  ok(vm.ports.P1 === 0x0F, 'P1 字节写入读出 0x0F');
  ok(!vm.error, 'GPIO 程序无运行错误：' + vm.error);
}

/* ---------- 2b. 端口模式寄存器只保存方向值 ---------- */
{
  const r = pao('#include <REGX52.H>\nvoid main(){ P1M0 = 0x55; P1M1 = 0xAA; while(1){} }', 2);
  ok(r.err === null && r.vm.sfr.P1M0 === 0x55 && r.vm.sfr.P1M1 === 0xAA,
    'STC12 内置 P1M0/P1M1，可写 0x55/0xAA');
}

/* ---------- 3. T0 默认 12T / AUXR.T0x12 切 1T ---------- */
const t0 = [
  '#include <REGX52.H>',
  'void T0ISR() interrupt 1 { P1 = P1 ^ 0x01; }',
  'void main() {',
  '  TMOD = 0x02; TH0 = 0x9C; TL0 = 0x9C;',
  '  ET0 = 1; EA = 1; TR0 = 1;',
  '  while (1) { Delay(50); }',
  '}'
].join('\n');
{
  const a = pao(t0, 50);
  ok(Math.abs(a.vm.timerCountsPerUs('T0') - 1) < 1e-9, 'STC12 复位后 T0 每微秒 1 个计数（12T）');
  ok(a.vm.sfr.AUXR === 0, 'AUXR 复位值为 0');
  ok(lv(a) >= 9.6 && lv(a) <= 10.4, '12T 下 100µs 中断每毫秒约 10 次，实际 ' + lv(a).toFixed(2));

  const b = pao(t0.replace('TR0 = 1;', 'AUXR |= 0x80; TR0 = 1;'), 50);
  ok(Math.abs(b.vm.timerCountsPerUs('T0') - 12) < 1e-9, 'AUXR.T0x12=1 后每微秒 12 个计数');
  ok(lv(b) >= 115 && lv(b) <= 125, '1T 下每毫秒约 120 次翻转，实际 ' + lv(b).toFixed(1));
}

/* ---------- 4. T1 自动重装与 T1x12 ---------- */
const t1 = t0
  .replace('interrupt 1', 'interrupt 3')
  .replace('TMOD = 0x02; TH0 = 0x9C; TL0 = 0x9C;', 'TMOD = 0x20; TH1 = 0x9C; TL1 = 0x9C;')
  .replace('ET0 = 1', 'ET1 = 1')
  .replace('TR0 = 1', 'TR1 = 1');
{
  const a = pao(t1, 50);
  ok(a.err === null && lv(a) >= 9.6 && lv(a) <= 10.4,
    'T1 方式 2 自动重装：12T 下每毫秒约 10 次，实际 ' + lv(a).toFixed(2));
  const b = pao(t1.replace('TR1 = 1;', 'AUXR |= 0x40; TR1 = 1;'), 50);
  ok(Math.abs(b.vm.timerCountsPerUs('T1') - 12) < 1e-9 && lv(b) >= 115 && lv(b) <= 125,
    'AUXR.T1x12=1 后 T1 同样快 12 倍，实际 ' + lv(b).toFixed(1));
}

/* ---------- 5. 位别名 T0x12 / T1x12 ---------- */
{
  const r = pao('#include <REGX52.H>\nvoid main(){ T0x12 = 1; T1x12 = 1; while(1){} }', 2);
  ok(r.err === null && r.vm.sfr.AUXR === 0xC0,
    'T0x12=1 / T1x12=1 等价于 AUXR |= 0xC0，实际 0x' + (r.vm.sfr.AUXR || 0).toString(16));
}

/* ---------- 6. INT0 下降沿 / INT1 低电平 ---------- */
{
  const vm = runVm([
    'unsigned int cnt;',
    'void main(){ IT0 = 1; EX0 = 1; EA = 1; while(1){} }',
    'void Int0_Routine(void) interrupt 0 { cnt++; }'
  ].join('\n'), 10);
  const cnt = function () { return vm.globals.cnt | 0; };
  ok(cnt() === 0, '未按 K3 时 INT0 计数为 0');
  vm.setInputBit('P3', 2, 0);
  pump(vm, 10);
  ok(cnt() === 1, 'K3 下降沿触发 INT0 一次，cnt=' + cnt());
  pump(vm, 10);
  ok(cnt() === 1, '按住不重复触发（边沿模式）');
  vm.setInputBit('P3', 2, 1);
  pump(vm, 5);
  vm.setInputBit('P3', 2, 0);
  pump(vm, 10);
  ok(cnt() === 2, '第二次按下再触发一次，cnt=' + cnt());
}
{
  const vm = runVm([
    'unsigned int cnt;',
    'void main(){ IT1 = 0; EX1 = 1; EA = 1; while(1){} }',
    'void Int1_Routine(void) interrupt 2 { cnt++; }'
  ].join('\n'), 10);
  vm.setInputBit('P3', 3, 0);
  pump(vm, 20);
  const c1 = vm.globals.cnt | 0;
  vm.setInputBit('P3', 3, 1);
  pump(vm, 20);
  const c2 = vm.globals.cnt | 0;
  ok(c1 >= 2, 'INT1 低电平按住反复触发，cnt=' + c1);
  ok(c2 === c1, 'INT1 松开后停止触发，c1=' + c1 + ' c2=' + c2);
}

/* ---------- 6b. LVD：PCON.LVDF / IE.ELVD / 向量 6 ---------- */
{
  const reset = new C51.VM('void main(){}', null, null, CHIP);
  ok((reset.sfr.PCON & 0x20) !== 0, 'STC12 复位后 PCON.LVDF=1（需软件清零）');
}
{
  const vm = runVm([
    '#include <REGX52.H>',
    'unsigned int cnt;',
    'void LVD_ISR() interrupt 6 { cnt++; LVDF = 0; }',
    'void main(){ PCON &= ~0x20; ELVD = 1; EA = 1; while(1){} }'
  ].join('\n'), 5);
  vm.setLvd(true);
  pump(vm, 20);
  ok(vm.error === null, 'LVD 程序能跑起来（错误：' + vm.error + '）');
  ok((vm.globals.cnt | 0) === 1, 'LVD 低电压事件进中断 6 一次，cnt=' + (vm.globals.cnt | 0));
  ok((vm.sfr.PCON & 0x20) === 0, 'ISR 写 LVDF=0 后请求标志清 0');
  vm.setLvd(true);
  pump(vm, 10);
  ok((vm.globals.cnt | 0) === 2, '再次低电压再进一次中断，cnt=' + (vm.globals.cnt | 0));
}
{
  const vm = runVm([
    '#include <REGX52.H>',
    'unsigned int cnt;',
    'void LVD_ISR() interrupt 6 { cnt++; LVDF = 0; }',
    'void main(){ PCON &= ~0x20; ELVD = 0; EA = 1; while(1){} }'
  ].join('\n'), 5);
  vm.setLvd(true);
  pump(vm, 10);
  ok((vm.globals.cnt | 0) === 0 && (vm.sfr.PCON & 0x20) !== 0,
    'ELVD=0 时只置 LVDF，不进中断');
}

/* ---------- 7. UART1：轮询回显与 interrupt 4 ---------- */
{
  const vm = runVm([
    'void main()',
    '{',
    '  unsigned char c;',
    '  SCON = 0x50;',
    '  while (1)',
    '  {',
    '    if (RI) { c = SBUF; RI = 0; SBUF = c; while (TI == 0); TI = 0; }',
    '  }',
    '}'
  ].join('\n'), 20);
  vm.receive(65);
  pump(vm, 30);
  ok(vm.serial === 'A', 'UART1 收到 A 并回显，serial=' + JSON.stringify(vm.serial));
}
{
  const vm = runVm([
    'unsigned int cnt;',
    'void main(){ SCON = 0x50; TMOD = 0x20; TH1 = 0xFD; TR1 = 1; ES = 1; EA = 1; while(1){} }',
    'void Uart_Routine(void) interrupt 4',
    '{',
    '  unsigned char c;',
    '  if (RI) { c = SBUF; RI = 0; cnt = cnt + c; }',
    '}'
  ].join('\n'), 20);
  vm.receive(65); vm.receive(66);
  pump(vm, 40);
  ok((vm.globals.cnt | 0) === 131, 'interrupt 4 收到两字节并累加，cnt=' + (vm.globals.cnt | 0));
  ok(Math.abs(vm.serialBaud() - 10417) < 2, 'UART1 12T 波特率按 TH1 计算：' + vm.serialBaud().toFixed(0));
}

/* ---------- 8. UART1 波特率受 T1x12 影响 ---------- */
{
  const src = [
    '#include <REGX52.H>',
    'void main(){ SCON = 0x50; TMOD = 0x20; TH1 = 0xFD;',
    '  BRT_ON',
    '  TR1 = 1; while(1){} }'
  ].join('\n');
  const r12 = runVm(src.replace('BRT_ON', ''), 5).serialBaud();
  const r1t = runVm(src.replace('BRT_ON', 'AUXR |= 0x40;'), 5).serialBaud();
  ok(Math.abs(r1t / r12 - 12) < 0.01,
    'T1x12=1 时 UART1 波特率快 12 倍：' + r12.toFixed(0) + ' → ' + r1t.toFixed(0));
}

/* ---------- 9. ADC：结果对齐由 AUXR1.2（ADRJ）控制 ---------- */
const adcSrc = [
  '#include <REGX52.H>',
  'void main() {',
  '  P1ASF = 0x04;',
  '  ADC_CONTR = 0x8A;',
  '  while (!(ADC_CONTR & 0x10));',
  '  while (1) { }',
  '}'
].join('\n');
{
  const adc = paoAdc(adcSrc, [0, 0, 683, 0, 0, 0, 0, 0], 2);
  ok(adc.error === null, 'ADC 程序能跑起来（错误：' + adc.error + '）');
  ok(adc.sfr.ADC_RES === 0xAA && adc.sfr.ADC_RESL === 0x03,
    'ADRJ=0 时 683 拆成 RES=0xAA / RESL=0x03，实际 0x'
    + adc.sfr.ADC_RES.toString(16) + '/0x' + adc.sfr.ADC_RESL.toString(16));
  ok((adc.sfr.ADC_CONTR & 0x10) !== 0 && (adc.sfr.ADC_CONTR & 0x08) === 0,
    '转换结束 ADC_FLAG=1、ADC_START 自动清零');

  const adc2 = paoAdc(adcSrc.replace('  ADC_CONTR = 0x8A;',
    '  AUXR1 = 0x04;\n  ADC_CONTR = 0x8A;'), [0, 0, 683, 0, 0, 0, 0, 0], 2);
  ok(adc2.sfr.ADC_RES === 0x02 && adc2.sfr.ADC_RESL === 0xAB,
    'AUXR1.2=1（ADRJ=1）时 683 拆成 RES=0x02 / RESL=0xAB，实际 0x'
    + adc2.sfr.ADC_RES.toString(16) + '/0x' + adc2.sfr.ADC_RESL.toString(16));

  const adcIsr = paoAdc([
    '#include <REGX52.H>',
    'unsigned int g;',
    'void adcISR() interrupt 5 { g++; ADC_CONTR &= ~0x10; }',
    'void main() {',
    '  P1ASF = 0x01;',
    '  ADC_CONTR = 0x80;',
    '  EADC = 1; EA = 1;',
    '  while (1) { ADC_CONTR |= 0x08; Delay(1); }',
    '}'
  ].join('\n'), [512], 6);
  ok(adcIsr.error === null && adcIsr.globals.g >= 2,
    'ADC 中断 5 能连续触发，6ms 内次数 ' + (adcIsr.globals.g || 0));
}

/* ---------- 10. PCA：2 路 9 位 PWM、捕获、比较与中断 7 ---------- */
{
  const pwm = paoPwm12([
    '#include <REGX52.H>',
    'void main() {',
    '  CMOD = 0x08;',                 /* STC12 CPS=100：SYSclk/1 */
    '  CCAPM0 = 0x42;',
    '  CCAP0L = 0x80; CCAP0H = 0x80;',
    '  CCAPM1 = 0x42;',
    '  CCAP1L = 0xC0; CCAP1H = 0xC0;',
    '  CR = 1;',
    '  while (1) { }',
    '}'
  ].join('\n'), 2);
  ok(pwm.err === null, 'PWM 程序能跑起来（错误：' + pwm.err + '）');
  ok(pwm.seen[0] && pwm.seen[0].on === true, 'CCAPM0=0x42 且 CR=1 后 CCP0 输出打开');
  ok(pwm.seen[0] && Math.abs(pwm.seen[0].duty - 0.5) < 1e-9,
    'CCAP0H=0x80 占空比 50%，实际 ' + (pwm.seen[0] ? (pwm.seen[0].duty * 100).toFixed(1) : '-') + '%');
  ok(pwm.seen[0] && Math.abs(pwm.seen[0].hz - 46875) < 1,
    'STC12 CPS=100 是 SYSclk/1，8 位 PWM 约 46875Hz，实际 '
    + (pwm.seen[0] ? pwm.seen[0].hz.toFixed(0) : '-') + 'Hz');
  ok(pwm.seen[0] && pwm.seen[0].pin === 'P1.3', '默认引脚 CCP0=P1.3');
  ok(pwm.seen[1] && Math.abs(pwm.seen[1].duty - 0.25) < 1e-9 && pwm.seen[1].pin === 'P1.4',
    'CCP1 在 P1.4，CCAP1H=0xC0 占空比 25%');
  ok(pwm.vm.pcaSnapshot().length === 2, 'PCA 快照只有 2 路');

  const pwmBits = paoPwm12([
    '#include <REGX52.H>',
    'void main() {',
    '  CMOD = 0x08; PCA_PWM0 = 0x40;',
    '  CCAP0L = 0x20; CCAP0H = 0x20;',
    '  CCAPM0 = 0x42; CR = 1;',
    '  while (1) { }',
    '}'
  ].join('\n'), 2);
  ok(pwmBits.seen[0] && pwmBits.seen[0].bits === 9,
    'STC12 固定 9 位 PWM，PCA_PWM0 的高位不会选位宽，实际 '
    + (pwmBits.seen[0] ? pwmBits.seen[0].bits : '-') + ' 位');

  const p9 = new C51.VM('void main() { }', C51HW.createHardware(), null, CHIP);
  p9.sfr.CCAP0L = 0x00;
  p9.sfr.PCA_PWM0 = 0x01;                 /* EPC0L=1：比较值 0x100 */
  const p9info = p9.pcaPwmInfo(0);
  ok(p9info.bits === 9 && p9info.cmp === 0x100 && p9info.duty === 0,
    'EPC0L=1、CCAP0L=0 时 9 位比较值 0x100，占空比 0');
  p9.sfr.CCAP0H = 0x00;
  p9.sfr.PCA_PWM0 = 0x02;                 /* EPC0H=1：回绕后重装到 EPC0L */
  p9.pcaPwmReload(0);
  ok(p9.sfr.CCAP0L === 0x00 && (p9.sfr.PCA_PWM0 & 0x01) === 0x01,
    'CL 回绕时 EPC0H 重装进 EPC0L，比较值保持 0x100');

  const pwm9 = paoPwm12([
    '#include <REGX52.H>',
    'void main() {',
    '  CMOD = 0x08; PCA_PWM0 = 0x02;',
    '  CCAP0L = 0x00; CCAP0H = 0x00;',
    '  CCAPM0 = 0x42; CR = 1;',
    '  while (1) { }',
    '}'
  ].join('\n'), 2);
  ok(pwm9.seen[0] && pwm9.seen[0].bits === 9 && pwm9.seen[0].duty === 0,
    'EPC0H=1、CCAP0H=0 时 9 位 PWM 输出常低，实际 '
    + (pwm9.seen[0] ? (pwm9.seen[0].duty * 100).toFixed(1) + '%' : '-'));

  /* 9 位 PWM 逐拍翻转引脚：比较值 0x40 -> 高电平占 75% */
  {
    const edges = [];
    const hw = {
      onPortWrite() {}, readPort(p, v) { return v; }, service() {}, syncAll() {},
      setPwm() {}
    };
    const vm = new C51.VM([
      '#include <REGX52.H>',
      'void main() {',
      '  CMOD = 0x00; PCA_PWM0 = 0x00;',
      '  CCAP0L = 0x40; CCAP0H = 0x40;',
      '  CCAPM0 = 0x42; CR = 1;',
      '  while (1) { }',
      '}'
    ].join('\n'), hw, null, CHIP);
    /* 端口变化在 setPortValue 里通知，这里直接挂到 vm 上抓 P1.3 边沿。 */
    const orig = vm.setPortValue.bind(vm);
    vm.setPortValue = function (port, nv) {
      const old = this.portValue(port);
      orig(port, nv);
      if (port === 'P1' && (((old >> 3) & 1) !== ((nv >> 3) & 1))) {
        edges.push({ t: this.vtime, level: (nv >> 3) & 1 });
      }
    };
    while (vm.vtime < 12 && !vm.error) vm.pump(1, 0.02);
    let hi = 0, all = 0;
    for (let i = 1; i < edges.length; i++) {
      const dt = edges[i].t - edges[i - 1].t;
      all += dt;
      if (edges[i - 1].level === 1) hi += dt;
    }
    const ratio = all > 0 ? hi / all : NaN;
    ok(edges.length >= 60, 'STC12 9 位 PWM 在 P1.3 上逐拍翻转，12ms 内 ' + edges.length + ' 次边沿');
    ok(Math.abs(ratio - 0.75) < 0.05, 'EPC0L=0、CCAP0L=0x40 时高电平约占 75%，实际 '
      + (ratio * 100).toFixed(1) + '%');
  }

  const cap = paoPwm12([
    '#include <REGX52.H>',
    'void main() { CMOD = 0x00; CCAPM0 = 0x31; CR = 1; while (1) { } }'
  ].join('\n'), 2);
  cap.vm.setInputBit('P1', 3, 0);
  pump(cap.vm, 1);
  ok((cap.vm.sfr.CCON & 0x01) !== 0, 'CCP0/P1.3 下降沿捕获置 CCF0');
  ok((((cap.vm.sfr.CCAP0H & 0xFF) << 8) | (cap.vm.sfr.CCAP0L & 0xFF)) > 0,
    '捕获值写入 CCAP0H:CCAP0L');

  const capP4 = paoPwm12([
    '#include <REGX52.H>',
    'void main() { AUXR1 = 0x40; CMOD = 0x00; CCAPM0 = 0x31; CR = 1; while (1) { } }'
  ].join('\n'), 2);
  capP4.vm.setInputBit('P4', 2, 0);
  pump(capP4.vm, 1);
  ok(capP4.vm.pcaPins().join(',') === 'P4.2,P4.3'
    && (capP4.vm.sfr.CCON & 0x01) !== 0,
    'PCA_P4=1 时 CCP0 切到 P4.2，P4.2 下降沿仍能置 CCF0');

  const cmp = paoPwm12([
    '#include <REGX52.H>',
    'unsigned int n;',
    'void PCA_ISR() interrupt 7 { CCF0 = 0; n++; }',
    'void main() {',
    '  CMOD = 0x00; CCAP0L = 0x10; CCAP0H = 0x00;',
    '  CCAPM0 = 0x49; CR = 1; EA = 1;',
    '  while (1) { }',
    '}'
  ].join('\n'), 2);
  ok(cmp.err === null && (cmp.vm.globals.n | 0) >= 1,
    'PCA 比较命中进中断 7，2ms 内次数 ' + (cmp.vm.globals.n | 0));

  const pcaT0 = paoPwm12([
    '#include <REGX52.H>',
    'void main() {',
    '  TMOD = 0x01; TH0 = 0xFC; TL0 = 0x18; TR0 = 1;',
    '  CMOD = 0x04; CCAPM0 = 0x42; CCAP0H = 0x80; CR = 1;',
    '  while (1) { }',
    '}'
  ].join('\n'), 2);
  ok(Math.abs(pcaT0.vm.pcaClockHz() - 1000) < 0.01,
    'CPS=010 时 PCA 时钟 = T0 溢出率；1000 个 12T 计数约 1000Hz，实际 '
    + pcaT0.vm.pcaClockHz().toFixed(0) + 'Hz');
  ok(pcaT0.vm.pcaPins().join(',') === 'P1.3,P1.4', 'PCA 默认引脚 CCP0/CCP1 = P1.3/P1.4');

  const pcaT0off = paoPwm12([
    '#include <REGX52.H>',
    'void main() { TMOD = 0x01; TH0 = 0xFC; TL0 = 0x18; CMOD = 0x04; CR = 1; while (1) { } }'
  ].join('\n'), 1);
  ok(pcaT0off.vm.pcaClockHz() === 0,
    'CPS=010 但 TR0=0 时 PCA 时钟为 0（不会拿 SYSclk/12 假跑）');
  ok(pcaT0off.vm.logs.some(function (s) { return s.indexOf('T0 没在运行') >= 0; }),
    'T0 没运行就选它当 PCA 时钟会给出提示');

  const pcaT0fast = paoPwm12([
    '#include <REGX52.H>',
    'void main() {',
    '  AUXR = 0x80; TMOD = 0x02; TH0 = 0x9C; TR0 = 1;',
    '  CMOD = 0x04; CCAPM0 = 0x42; CCAP0H = 0x80; CR = 1;',
    '  while (1) { }',
    '}'
  ].join('\n'), 1);
  ok(Math.abs(pcaT0fast.vm.pcaClockHz() - 120000) < 0.01,
    'T0x12=1 时 PCA 的 T0 溢出率快 12 倍：' + pcaT0fast.vm.pcaClockHz().toFixed(0) + 'Hz');

  const pcaEci = paoPwm12([
    '#include <REGX52.H>',
    'void main() { CMOD = 0x07; CR = 1; CL = 0; CH = 0; while (1) { } }'
  ].join('\n'), 1);
  pcaEci.vm.setInputBit('P1', 2, 0);
  pcaEci.vm.setInputBit('P1', 2, 1);          /* 第 1 个 ECI 上升沿 */
  pcaEci.vm.setInputBit('P1', 2, 0);
  pcaEci.vm.setInputBit('P1', 2, 1);          /* 第 2 个 ECI 上升沿 */
  pump(pcaEci.vm, 1);
  ok(pcaEci.vm.sfr.CL === 2 && pcaEci.vm.sfr.CH === 0,
    'CPS=011 时 ECI 每个上升沿让 PCA 计数器 +1，CL=' + pcaEci.vm.sfr.CL);

  const pcaEciP4 = paoPwm12([
    '#include <REGX52.H>',
    'void main() { AUXR1 = 0x40; CMOD = 0x06; CR = 1; CL = 0; CH = 0; while (1) { } }'
  ].join('\n'), 1);
  pcaEciP4.vm.setInputBit('P4', 1, 0);
  pcaEciP4.vm.setInputBit('P4', 1, 1);
  pump(pcaEciP4.vm, 1);
  ok(pcaEciP4.vm.sfr.CL === 1,
    'PCA_P4=1 时 ECI 切到 P4.1，P1.2 的边沿不再计数');
}

/* ---------- 11. 硬件 SPI：默认 P1.4~P1.7、Flash、回环、中断 9 ---------- */
{
  const spiId = paoHw([
    '#include <REGX52.H>',
    'unsigned char a, b, c, d;',
    'unsigned char xfer(unsigned char v) {',
    '  unsigned char r;',
    '  SPDAT = v; while (!(SPSTAT & 0x80)); SPSTAT = 0x80;',
    '  r = SPDAT;',
    '  return r;',
    '}',
    'void main() {',
    '  P1 = 0xFF; SPCTL = 0xD0; SPSTAT = 0x80;',
    '  P1_4 = 0;',
    '  a = xfer(0x9F);',
    '  b = xfer(0x00);',
    '  c = xfer(0x00);',
    '  d = xfer(0x00);',
    '  P1_4 = 1;',
    '  while (1) { }',
    '}'
  ].join('\n'), 3);
  ok(spiId.err === null, 'SPI 读 ID 程序能跑起来（错误：' + spiId.err + '）');
  const spPins = spiId.vm.spiPins();
  ok(spPins && spPins.ss === 'P1.4' && spPins.mosi === 'P1.5'
    && spPins.miso === 'P1.6' && spPins.sclk === 'P1.7',
    'SPI 默认引脚 SS/MOSI/MISO/SCLK = P1.4~P1.7');
  ok(spiId.vm.globals.a === 0xFF, 'JEDEC 命令字节的回应是哑字节 0xFF');
  ok(spiId.vm.globals.b === 0xEF && spiId.vm.globals.c === 0x40 && spiId.vm.globals.d === 0x18,
    'JEDEC ID 读到 EF 40 18，实际 '
    + [spiId.vm.globals.b, spiId.vm.globals.c, spiId.vm.globals.d].map(function (x) {
      return Number(x || 0).toString(16).toUpperCase();
    }).join(' '));
  ok(spiId.hw.spi.phase === 'cmd', 'SS 上升沿后虚拟 Flash 回到命令态');

  const hwLoop = C51HW.createHardware();
  hwLoop.setSpiMode('loop');
  const vmLoop = new C51.VM([
    '#include <REGX52.H>',
    'unsigned char got;',
    'void main() { SPCTL = 0xD0; SPDAT = 0xA5;',
    '  while (!(SPSTAT & 0x80)); SPSTAT = 0x80; got = SPDAT;',
    '  while (1) { } }'
  ].join('\n'), hwLoop, null, CHIP);
  pump(vmLoop, 2);
  ok(vmLoop.globals.got === 0xA5, 'SPI 回环模式读回 0xA5');

  const spiIsr = paoHw([
    '#include <REGX52.H>',
    'unsigned int n;',
    'void SPI_ISR() interrupt 9 { SPSTAT = 0x80; n++; }',
    'void main() {',
    '  P1 = 0xFF; SPCTL = 0xD0; IE2 = 0x02; EA = 1;',
    '  SPDAT = 0x9F;',
    '  while (1) { Delay(1); }',
    '}'
  ].join('\n'), 3);
  ok(spiIsr.err === null && (spiIsr.vm.globals.n | 0) >= 1,
    'SPI 中断 9 在 SPIF 置位后触发，次数 ' + (spiIsr.vm.globals.n | 0));
}

/* ---------- 12. UART2：BRT 波特率、引脚、中断 8、9 位帧 ---------- */
{
  const u2 = new C51.VM('void main() { }', C51HW.createHardware(), null, CHIP);
  u2.sfr.S2CON = 0x50;
  u2.sfr.BRT = 0xFD;
  u2.sfr.AUXR = 0x14;                  /* BRTR=1 + BRTx12=1 */
  const baud1t = u2.serial2Baud();
  u2.sfr.AUXR = 0x10;                  /* BRTR=1 + 12T */
  const baud12t = u2.serial2Baud();
  u2.sfr.AUXR = 0x18;                  /* BRTR=1 + S2SMOD=1 + 12T */
  const baudSm = u2.serial2Baud();
  u2.sfr.AUXR = 0x00;
  ok(Math.abs(baud1t - 125000) < 0.01, 'BRT 1T / (256-0xFD) / 32 = 125000bps，实际 ' + baud1t);
  ok(Math.abs(baud12t - 10416.67) < 0.1, 'BRT 12T / 3 / 32 ≈ 10416.67bps，实际 ' + baud12t.toFixed(2));
  ok(Math.abs(baudSm / baud12t - 2) < 0.01, 'AUXR.S2SMOD=1 时 UART2 波特率加倍');
  ok(u2.serial2Baud() === 0, 'AUXR.BRTR=0 时按未配置波特率处理');
  ok(u2.uart2Pins().join(',') === 'P1.2,P1.3', 'UART2 默认 RxD2/TxD2 = P1.2/P1.3');

  /* 方式 0 / 2 是固定波特率，不应被 BRTR=0 拦住 */
  u2.sfr.S2CON = 0x90; u2.sfr.AUXR = 0x00;       /* 方式 2：9 位固定 */
  ok(u2.uart2BitMode() === 9 && Math.abs(u2.serial2Baud() - 187500) < 0.01,
    'UART2 方式 2 / S2SMOD=0 = Fosc/64 = 187500bps，实际 ' + u2.serial2Baud());
  u2.sfr.AUXR = 0x08;                            /* S2SMOD=1 */
  ok(Math.abs(u2.serial2Baud() - 375000) < 0.01,
    'UART2 方式 2 / S2SMOD=1 = Fosc/32 = 375000bps，实际 ' + u2.serial2Baud());
  u2.sfr.S2CON = 0x00; u2.sfr.AUXR = 0x00;       /* 方式 0：S2CON 复位值也是合法 8 位移位 */
  ok(u2.uart2BitMode() === 8 && Math.abs(u2.serial2Baud() - 1000000) < 0.01,
    'UART2 方式 0 且 S2CON=0 仍按 Fosc/12 = 1000000bps，实际 ' + u2.serial2Baud());
  u2.sfr.S2CON = 0x10; u2.sfr.AUXR = 0x00;       /* 方式 0：8 位移位 */
  ok(u2.uart2BitMode() === 8 && Math.abs(u2.serial2Baud() - 1000000) < 0.01,
    'UART2 方式 0 = Fosc/12 = 1000000bps，实际 ' + u2.serial2Baud());

  /* AUXR1 的 P4 切脚：S2_P4 / SPI_P4 / PCA_P4 */
  u2.sfr.AUXR1 = 0x10;
  ok(u2.uart2Pins().join(',') === 'P4.2,P4.3', 'AUXR1.S2_P4=1 时 UART2 切到 P4.2/P4.3');
  u2.sfr.AUXR1 = 0x20;
  ok(u2.spiPins().ss === 'P4.0' && u2.spiPins().sclk === 'P4.3',
    'AUXR1.SPI_P4=1 时 SPI 切到 P4.0~P4.3');
  u2.sfr.AUXR1 = 0x40;
  ok(u2.pcaPins().join(',') === 'P4.2,P4.3', 'AUXR1.PCA_P4=1 时 PCA 切到 P4.2/P4.3');
  u2.sfr.AUXR1 = 0x00;
  ok(u2.uart2Pins().join(',') === 'P1.2,P1.3' && u2.spiPins().ss === 'P1.4'
    && u2.pcaPins().join(',') === 'P1.3,P1.4', 'AUXR1 清 0 后三组引脚都回 P1');
  u2.sfr.AUXR1 = 0x04;
  ok((u2.sfr.P4 & 0xFF) === 0xFF && u2.portValue('P4') === 0xFF,
    'P4 复位为 0xFF，不在 ports 表时按 SFR 读写');
  u2.writePortBit('P4', 0, 0);
  ok(u2.portValue('P4') === 0xFE && u2.rawPin('P4.0') === 0,
    'P4.0 位写 0 后端口值为 0xFE');
  u2.writePortBit('P4', 0, 1);
  ok(u2.portValue('P4') === 0xFF && u2.rawPin('P4.0') === 1,
    'P4.0 位写 1 后端口值回到 0xFF');
  const p4prog = new C51.VM([
    'void main() {',
    '  P4 = 0xFE;',
    '  P4_0 = 1;',
    '  while (1) { }',
    '}'
  ].join('\n'), C51HW.createHardware(), null, CHIP);
  pumpTo(p4prog, 0.02);
  ok(p4prog.error === null && p4prog.sfr.P4 === 0xFF,
    'C51 源码里的 P4 / P4_0 能直接读写，错误：' + p4prog.error);

  /* UART1：S1BRS=1 选 BRT；UART_M0x6=1 让方式 0 从 Fosc/12 变 Fosc/6 */
  const u1 = new C51.VM('void main() { }', C51HW.createHardware(), null, CHIP);
  u1.sfr.SCON = 0x50; u1.uart1Mode = 1;
  u1.sfr.BRT = 0xE6; u1.sfr.AUXR = 0x11;         /* BRTR=1 + S1BRS=1，12T */
  ok(Math.abs(u1.serialBaud() - 1201.92) < 0.02,
    'UART1 S1BRS=1 / 12T / BRT=0xE6 ≈ 1201.92bps，实际 ' + u1.serialBaud().toFixed(2));
  u1.sfr.AUXR = 0x15;                            /* + BRTx12=1 */
  ok(Math.abs(u1.serialBaud() - 14423.08) < 0.02,
    'UART1 S1BRS=1 / 1T / BRT=0xE6 ≈ 14423.08bps，实际 ' + u1.serialBaud().toFixed(2));
  u1.sfr.SCON = 0x00; u1.uart1Mode = 0;          /* 方式 0 */
  u1.sfr.AUXR = 0x20;                            /* UART_M0x6=1 */
  ok(Math.abs(u1.serialBaud() - 2000000) < 0.01,
    'UART1 方式 0 / UART_M0x6=1 = Fosc/6 = 2000000bps，实际 ' + u1.serialBaud());
  u1.sfr.SCON = 0x50; u1.uart1Mode = 1;
  u1.sfr.AUXR = 0x01;                            /* S1BRS=1 但 BRTR=0 */
  ok(u1.serialBaud() === 0, 'UART1 S1BRS=1 但 BRTR=0 时按未配置处理');
  u1.sfr.AUXR = 0x00; u1.sfr.TH1 = 0xFD;          /* 回到 T1 */
  ok(Math.abs(u1.serialBaud() - 10416.67) < 0.1,
    'UART1 S1BRS=0 时仍按 TH1 算 ≈ 10416.67bps，实际 ' + u1.serialBaud().toFixed(2));

  const u2t = new C51.VM([
    '#include <REGX52.H>',
    'void main() {',
    '  S2CON = 0x50; BRT = 0xFD; AUXR = 0x14;',
    '  S2BUF = 0x41;',
    '  while (1) { }',
    '}'
  ].join('\n'), C51HW.createHardware(), null, CHIP);
  pumpTo(u2t, 0.03);
  const u2tEarly = { ti: (u2t.sfr.S2CON & 0x02), out: u2t.serial2 };
  pumpTo(u2t, 0.15);
  const u2tLate = { ti: (u2t.sfr.S2CON & 0x02), out: u2t.serial2 };
  ok(u2tEarly.ti === 0 && u2tEarly.out === '',
    'UART2 一帧约 0.08 ms：0.03 ms 时 S2TI 仍为 0、串口还没输出');
  ok(u2tLate.ti !== 0 && u2tLate.out === 'A',
    'UART2 0.15 ms 后 S2TI 置位并输出 A，实际 ' + JSON.stringify(u2tLate.out));

  const u2rx = paoHw([
    '#include <REGX52.H>',
    'unsigned char got;',
    'void U2ISR() interrupt 8 {',
    '  if (S2RI) { got = S2BUF; S2RI = 0; }',
    '  if (S2TI) S2TI = 0;',
    '}',
    'void main() { S2CON = 0x50; IE2 = 0x01; EA = 1; while (1) { } }'
  ].join('\n'), 2);
  u2rx.vm.receive2(0x42);
  pump(u2rx.vm, 2);
  ok(u2rx.vm.error === null && u2rx.vm.globals.got === 0x42,
    'UART2 中断 8 里读到 0x42，实际 0x' + Number(u2rx.vm.globals.got || 0).toString(16));
  ok((u2rx.vm.sfr.S2CON & 0x01) === 0, 'ISR 清 S2RI 后接收标志为 0');

  const u2nine = paoHw([
    '#include <REGX52.H>',
    'unsigned char got;',
    'void main() {',
    '  S2CON = 0xD0;',
    '  S2TB8 = 1; S2BUF = \'A\';',
    '  while (!S2RI);',
    '  got = S2BUF; S2RI = 0;',
    '  while (1) { }',
    '}'
  ].join('\n'), 2);
  u2nine.vm.receive2(0x42, 1);
  pump(u2nine.vm, 2);
  ok(u2nine.vm.error === null, 'UART2 9 位帧程序能跑起来（错误：' + u2nine.vm.error + '）');
  ok(u2nine.vm.serial2LastFrame && u2nine.vm.serial2LastFrame.mode === 9
    && u2nine.vm.serial2LastFrame.bit8 === 1,
    '9 位发送帧带 S2TB8=1，实际 ' + JSON.stringify(u2nine.vm.serial2LastFrame));
  ok(u2nine.vm.globals.got === 0x42 && (u2nine.vm.sfr.S2CON & 0x04) !== 0,
    '9 位接收帧写回 S2RB8=1');

  const u2mp = paoHw([
    '#include <REGX52.H>',
    'unsigned char got, n;',
    'void main() {',
    '  S2CON = 0xB0;',
    '  while (1) { if (S2RI) { got = S2BUF; S2RI = 0; n++; } }',
    '}'
  ].join('\n'), 2);
  u2mp.vm.receive2(0x11, 0);
  u2mp.vm.receive2(0x22, 1);
  pump(u2mp.vm, 2);
  ok(u2mp.vm.globals.n === 1 && u2mp.vm.globals.got === 0x22,
    'S2SM2=1 只收地址帧，收到 0x' + Number(u2mp.vm.globals.got || 0).toString(16));
}

/* ---------- 13. 可编程时钟输出：WAKE_CLKO、T0=P3.4 / T1=P3.5 ---------- */
{
  const clk = paoHw([
    '#include <REGX52.H>',
    'void main() {',
    '  TMOD = 0x02; TH0 = 0x9C; TL0 = 0x9C;',
    '  WAKE_CLKO = 0x01; TR0 = 1;',
    '  while (1) { Delay(50); }',
    '}'
  ].join('\n'), 5);
  const snap = clk.vm.clockOutSnapshot();
  ok(snap.length === 2, 'STC12 时钟输出只有 T0/T1 两路，实际 ' + snap.length);
  ok(snap[0] && snap[0].name === 'T0' && snap[0].pin === 'P3.4' && snap[0].on,
    'T0CLKO 输出在 P3.4');
  ok(snap[0] && Math.abs(snap[0].hz - 5000) < 5,
    'T0 100µs 溢出 → 输出约 5kHz，实际 ' + (snap[0] ? snap[0].hz.toFixed(0) : '-') + 'Hz');
  ok(snap[1] && snap[1].name === 'T1' && snap[1].pin === 'P3.5', 'T1CLKO 对应 P3.5');
}

/* ---------- 15. UART1 帧错误 FE：SMOD0=1 时 SCON.7 ---------- */
{
  ok(!!C51.cores.stc12c5a60s2.uart1Fe && !!C51.cores.stc12c5a60s2.bitAlias.FE
    && !!C51.cores.stc12c5a60s2.bitAlias.SMOD0, 'STC12 核表有 UART1 FE / SMOD0');
  const fe = paoHw([
    '#include <REGX52.H>',
    'unsigned char got;',
    'unsigned int fecnt;',
    'void U1_ISR() interrupt 4 {',
    '  if (RI) { got = SBUF; if (FE) { fecnt++; FE = 0; } RI = 0; }',
    '}',
    'void main(){',
    '  SMOD0 = 1; SCON = 0x50; TMOD = 0x20; TH1 = 0xFD; TR1 = 1;',
    '  ES = 1; EA = 1; while(1){}',
    '}'
  ].join('\n'), 5);
  ok(fe.err === null, 'STC12 UART1 FE 程序能跑起来（错误：' + fe.err + '）');
  fe.vm.receive(0x42, { fe: true });
  while (fe.vm.vtime < 15 && !fe.vm.error) fe.vm.pump(2000, 5);
  ok(fe.vm.globals.got === 0x42 && (fe.vm.globals.fecnt | 0) === 1,
    'STC12 FE 帧数据进 SBUF、ISR 计数 1，got=' + fe.vm.globals.got
    + ' fecnt=' + (fe.vm.globals.fecnt | 0));
  ok((fe.vm.sfr.SCON & 0x80) === 0, 'STC12 ISR 写 FE=0 后帧错误标志清 0');
}

/* ---------- 16. 导出器件描述 ---------- */
{
  const p = EXPORT.chipProfile(CHIP);
  ok(p.name === 'STC12C5A60S2' && p.device === 'STC12C5A60S2', '导出 profile 是 STC12C5A60S2 器件');
  ok(p.rom === 0xEFFF && p.xram === 0x3FF && p.registerFile === 'STC12C5A60S2.H',
    '导出内存 60KB Flash / 1KB XRAM 与 STC12C5A60S2.H');
  const uv = EXPORT.keilProject({
    name: 't', chipId: CHIP, groups: [],
    files: [{ path: 'main.c', content: 'void main(){}' }]
  }, 't');
  ok(uv.indexOf('<Device>STC12C5A60S2</Device>') >= 0
    && uv.indexOf('<RegisterFile>STC12C5A60S2.H</RegisterFile>') >= 0,
    '.uvproj 写入 STC12 器件与寄存器头');
}

console.log('\n--- STC12 批次：通过 ' + pass + ' 项，失败 ' + fail + ' 项 ---');
if (fail) process.exit(1);
