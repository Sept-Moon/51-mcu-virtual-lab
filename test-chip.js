/* STC15F2K60S2 第二颗芯片回归：
   默认 12T / AUXR 1T、T2 自动重装、IE2.ET2、P4，以及 89C52 上不能误用 T2。 */
const fs = require('fs');
const vmPath = require('path').join(__dirname, 'src', 'vm.js');
const mod = { exports: {} };
new Function('module', 'exports', 'window', 'self', fs.readFileSync(vmPath, 'utf8'))(mod, mod.exports, {}, {});
const C51 = mod.exports;
const hwMod = { exports: {} };
new Function('module', 'exports', 'window', 'self',
  fs.readFileSync(require('path').join(__dirname, 'src', 'hw.js'), 'utf8'))(hwMod, hwMod.exports, {}, {});
const C51HW = hwMod.exports;

let pass = 0, fail = 0;
function lv(r) { return r.fan / r.vt; }   // 每毫秒翻转次数，扣掉虚拟时间超跑
function ok(cond, msg) { if (cond) { pass++; console.log('PASS  ' + msg); } else { fail++; console.log('FAIL  ' + msg); } }

/* 跑 ms 毫秒虚拟时间，返回 P1 翻转次数与 vtime */
function pao(code, xinPian, ms, extra) {
  let fan = 0;
  const hw = {
    onPortWrite(p) { if (p === 'P1' || p === 'P4') fan++; },
    readPort(p, v) { return v; },
    service() {}, syncAll() {}
  };
  const vm = new C51.VM(code, hw, null, xinPian);
  if (extra) extra(vm);
  while (vm.vtime < ms && !vm.error) vm.pump(20000, 5);
  return { fan, vt: vm.vtime, vm, err: vm.error };
}

const base = [
  '#include <reg52.h>',
  'void T0ISR() interrupt 1 { P1 = P1 ^ 0x01; }',
  'void main() {',
  '  TMOD = 0x02; TH0 = 0x9C; TL0 = 0x9C;',
  '  ET0 = 1; EA = 1; TR0 = 1;',
  '  while (1) { Delay(50); }',
  '}'
].join('\n');

/* 1. 默认仍是 STC89：12T，100µs → 每 100µs 翻一次 */
const a = pao(base, null, 50);
ok(Math.abs(a.vm.timerCountsPerUs('T0') - 1) < 1e-9, 'STC89 默认 12T：每微秒 1 个计数');
ok(lv(a) >= 9.6 && lv(a) <= 10.4, 'STC89 100µs 中断：每毫秒约 10 次翻转，实际 ' + lv(a).toFixed(2));

/* 2. STC15 默认也是 12T，行为与 STC89 一致 */
const b = pao(base, 'stc15f2k60s2', 50);
ok(Math.abs(b.vm.timerCountsPerUs('T0') - 1) < 1e-9, 'STC15 复位后 T0 仍按 12 分频');
ok(lv(b) >= 9.6 && lv(b) <= 10.4, 'STC15 12T 下同为每毫秒 10 次，实际 ' + lv(b).toFixed(2));

/* 3. STC15 打开 AUXR.T0x12（1T）后，计数快 12 倍 */
const yi = base.replace('TR0 = 1;', 'AUXR |= 0x80; TR0 = 1;');
const c = pao(yi, 'stc15f2k60s2', 50);
ok(Math.abs(c.vm.timerCountsPerUs('T0') - 12) < 1e-9, 'AUXR.T0x12=1 后每微秒 12 个计数');
ok(lv(c) >= 115 && lv(c) <= 125, '1T 下每毫秒约 120 次翻转，实际 ' + lv(c).toFixed(1));

/* 4. T2 固定 16 位自动重装：T2H=0xFF, T2L=0x00 → 256 个计数 */
const t2 = [
  '#include <REGX52.H>',
  'sfr T2H = 0xD6; sfr T2L = 0xD7;',
  'void T2ISR() interrupt 12 { P1 = P1 ^ 0x01; }',
  'void main() {',
  '  T2H = 0xFF; T2L = 0x00;',
  '  IE2 |= 0x04; EA = 1; AUXR |= 0x10;',
  '  while (1) { Delay(50); }',
  '}'
].join('\n');
const d = pao(t2, 'stc15f2k60s2', 50);
ok(d.err === null, 'T2 程序能跑起来（错误：' + d.err + '）');
ok(lv(d) >= 3.7 && lv(d) <= 4.1, '12T 下 256 计数 = 256µs，每毫秒约 3.9 次，实际 ' + lv(d).toFixed(2));

/* 5. T2 切 1T：AUXR.T2x12 置位后应快 12 倍 */
const t2yi = t2.replace('AUXR |= 0x10;', 'AUXR |= 0x10; AUXR |= 0x04;');
const e = pao(t2yi, 'stc15f2k60s2', 50);
ok(lv(e) >= 45 && lv(e) <= 49, '1T 下 T2 每毫秒约 47 次，实际 ' + lv(e).toFixed(1));

/* 6. STC89 上没有 T2：写 T2H 应报"没有定义"，而不是默默算错 */
let stc89T2 = '';
try { stc89T2 = (pao(t2, null, 5) || {}).err || ''; } catch (err) { stc89T2 = err.message; }
ok(/IE2|没有定义/.test(stc89T2), 'STC89 上没有 IE2，T2 程序会明确报错：' + stc89T2);

/* 7. P4 作为普通 SFR 可用（STC15 程序常写 sfr P4 = 0xC0） */
const p4 = [
  '#include <REGX52.H>',
  'sfr P4 = 0xC0;',
  'void main() {',
  '  P4 = 0x55;',
  '  while (1) { P1 = P4; Delay(10); }',
  '}'
].join('\n');
const f = pao(p4, 'stc15f2k60s2', 5);
ok(f.err === null && f.vm.sfr.P4 === 0x55, 'sfr P4 = 0xC0 可写，读出 0x55');

/* 7b. STC15 端口模式寄存器内置，标准 P1M0/P1M1 写法不用再自己 sfr */
const pm = [
  '#include <REGX52.H>',
  'void main() {',
  '  P1M0 = 0x55;',
  '  P1M1 = 0xAA;',
  '  while (1) { P1 = P1M0; Delay(10); }',
  '}'
].join('\n');
const fp = pao(pm, 'stc15f2k60s2', 2);
ok(fp.err === null && fp.vm.sfr.P1M0 === 0x55 && fp.vm.sfr.P1M1 === 0xAA,
  'STC15 内置 P1M0/P1M1，可写 0x55/0xAA');
['P0M0', 'P0M1', 'P2M0', 'P2M1', 'P3M0', 'P3M1', 'P4M0', 'P4M1', 'P5M0', 'P5M1']
  .forEach(function (n) {
    ok(C51.cores.stc15f2k60s2.sfrNames.indexOf(n) >= 0, 'STC15 核表包含 ' + n);
  });

/* 8. 位别名 ET2 等价于 IE2 |= 0x04 */
const et2 = t2.replace('IE2 |= 0x04;', 'ET2 = 1;');
const g = pao(et2, 'stc15f2k60s2', 50);
ok(lv(g) >= 3.7 && lv(g) <= 4.1, 'ET2 = 1 与 IE2 |= 0x04 等效，实际 ' + lv(g).toFixed(2));

/* 9. 芯片信息对得上 */
ok(C51.cores.stc15f2k60s2.name === 'STC15F2K60S2', '核表里有 STC15F2K60S2');
ok(C51.cores.stc15f2k60s2.timers.T2.vec === 12, 'T2 中断号是 12');
ok(C51.cores.stc89c52rc.timers.T2 === undefined, 'STC89 核表里没有 T2');

/* ---------- STC15 片内 ADC ---------- */
function paoAdc(code, adcCh, ms) {
  const hw = {
    onPortWrite() {}, readPort(p, v) { return v; }, service() {}, syncAll() {},
    adcRead(ch) { return adcCh[ch] || 0; }
  };
  const vm = new C51.VM(code, hw, null, 'stc15f2k60s2');
  while (vm.vtime < ms && !vm.error && !vm.done) vm.pump(20000, 5);
  return vm;
}

/* 10. ADRJ=0：ADC_RES 存高 8 位，ADC_RESL 存低 2 位 */
const adc = paoAdc([
  '#include <REGX52.H>',
  'void main() {',
  '  P1ASF = 0x04;',
  '  ADC_CONTR = 0x8A;',
  '  while (!(ADC_CONTR & 0x10));',
  '  while (1) { }',
  '}'
].join('\n'), [0, 0, 683, 0, 0, 0, 0, 0], 2);
ok(adc.error === null, 'ADC 程序能跑起来（错误：' + adc.error + '）');
ok(adc.sfr.ADC_RES === 0xAA && adc.sfr.ADC_RESL === 0x03,
  'ADRJ=0 时 683 拆成 RES=0xAA / RESL=0x03，实际 0x'
  + adc.sfr.ADC_RES.toString(16) + '/0x' + adc.sfr.ADC_RESL.toString(16));
ok((adc.sfr.ADC_CONTR & 0x10) !== 0 && (adc.sfr.ADC_CONTR & 0x08) === 0,
  '转换结束 ADC_FLAG=1、ADC_START 自动清零');

/* 11. ADRJ=1：ADC_RES 存高 2 位，ADC_RESL 存低 8 位 */
const adc2 = paoAdc([
  '#include <REGX52.H>',
  'void main() {',
  '  P1ASF = 0x04;',
  '  CLK_DIV = 0x20;',
  '  ADC_CONTR = 0x8A;',
  '  while (!(ADC_CONTR & 0x10));',
  '  while (1) { }',
  '}'
].join('\n'), [0, 0, 683, 0, 0, 0, 0, 0], 2);
ok(adc2.sfr.ADC_RES === 0x02 && adc2.sfr.ADC_RESL === 0xAB,
  'ADRJ=1 时 683 拆成 RES=0x02 / RESL=0xAB，实际 0x'
  + adc2.sfr.ADC_RES.toString(16) + '/0x' + adc2.sfr.ADC_RESL.toString(16));

/* 12. 没开 ADC_POWER 时写 START 不转换 */
const adcOff = paoAdc([
  '#include <REGX52.H>',
  'void main() {',
  '  P1ASF = 0x01;',
  '  ADC_CONTR = 0x09;',
  '  while (1) { }',
  '}'
].join('\n'), [1023], 2);
ok(adcOff.sfr.ADC_RES === 0 && (adcOff.sfr.ADC_CONTR & 0x10) === 0,
  'ADC_POWER=0 时 START 无效，结果寄存器保持 0');

/* 13. EADC + EA 打开后，转换完成进 interrupt 5 */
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
ok(adcIsr.sfr.ADC_RES === 0x80, '512 在 ADRJ=0 下 RES=0x80，实际 0x'
  + adcIsr.sfr.ADC_RES.toString(16));

/* ---------- STC15 PCA / PWM ---------- */
function paoPwm(code, ms) {
  const seen = [];
  const hw = {
    onPortWrite() {}, readPort(p, v) { return v; }, service() {}, syncAll() {},
    setPwm(i, on, duty, hz, pin, bits) { seen[i] = { on, duty, hz, pin, bits, t: 0 }; }
  };
  const vm = new C51.VM(code, hw, null, 'stc15f2k60s2');
  while (vm.vtime < ms && !vm.error) vm.pump(20000, 5);
  return { vm, seen, err: vm.error };
}

/* 14. 8 位 PWM：CCAP0H=0x80 → 50%，频率 = 1MHz/256 */
const pwm = paoPwm([
  '#include <REGX52.H>',
  'void main() {',
  '  CMOD = 0x00;',
  '  CCAPM0 = 0x42;',
  '  CCAP0L = 0x80; CCAP0H = 0x80;',
  '  CR = 1;',
  '  while (1) { }',
  '}'
].join('\n'), 2);
ok(pwm.err === null, 'PWM 程序能跑起来（错误：' + pwm.err + '）');
ok(pwm.seen[0] && pwm.seen[0].on === true, 'CCAPM0=0x42 且 CR=1 后 CCP0 输出打开');
ok(pwm.seen[0] && Math.abs(pwm.seen[0].duty - 0.5) < 1e-9,
  'CCAP0H=0x80 占空比 50%，实际 ' + (pwm.seen[0] ? (pwm.seen[0].duty * 100).toFixed(1) : '-') + '%');
ok(pwm.seen[0] && Math.abs(pwm.seen[0].hz - 3906.25) < 1,
  'Fosc/12 下 PWM 约 3906Hz，实际 ' + (pwm.seen[0] ? pwm.seen[0].hz.toFixed(1) : '-'));
ok(pwm.seen[0] && pwm.seen[0].pin === 'P1.1', '默认引脚 CCP0=P1.1');

/* 14b. 7/6 位 PWM：EBS=01/10，周期分别 128/64，重装值按低位宽截断 */
const pwm76 = paoPwm([
  '#include <REGX52.H>',
  'void main() {',
  '  CMOD = 0x04;',                 /* SYSclk = 12MHz */
  '  PCA_PWM0 = 0x40;',             /* 7 位 */
  '  CCAP0L = 0x20; CCAP0H = 0x20;',
  '  CCAPM0 = 0x42;',
  '  PCA_PWM1 = 0x80;',             /* 6 位 */
  '  CCAP1L = 0x20; CCAP1H = 0x20;',
  '  CCAPM1 = 0x42;',
  '  CR = 1;',
  '  while (1) { }',
  '}'
].join('\n'), 2);
ok(pwm76.err === null, '7/6 位 PWM 程序能跑起来（错误：' + pwm76.err + '）');
ok(pwm76.seen[0] && pwm76.seen[0].bits === 7,
  'PCA_PWM0=0x40 进入 7 位 PWM，实际 ' + (pwm76.seen[0] ? pwm76.seen[0].bits : '-'));
ok(pwm76.seen[0] && Math.abs(pwm76.seen[0].duty - 0.75) < 1e-9,
  '7 位 CCAP0H=0x20 占空比 75%，实际 '
  + (pwm76.seen[0] ? (pwm76.seen[0].duty * 100).toFixed(1) : '-') + '%');
ok(pwm76.seen[0] && Math.abs(pwm76.seen[0].hz - 93750) < 1,
  '7 位 PWM 频率 = 12MHz/128 = 93750Hz，实际 '
  + (pwm76.seen[0] ? pwm76.seen[0].hz.toFixed(0) : '-') + 'Hz');
ok(pwm76.seen[1] && pwm76.seen[1].bits === 6,
  'PCA_PWM1=0x80 进入 6 位 PWM，实际 ' + (pwm76.seen[1] ? pwm76.seen[1].bits : '-'));
ok(pwm76.seen[1] && Math.abs(pwm76.seen[1].duty - 0.5) < 1e-9,
  '6 位 CCAP1H=0x20 占空比 50%，实际 '
  + (pwm76.seen[1] ? (pwm76.seen[1].duty * 100).toFixed(1) : '-') + '%');
ok(pwm76.seen[1] && Math.abs(pwm76.seen[1].hz - 187500) < 1,
  '6 位 PWM 频率 = 12MHz/64 = 187500Hz，实际 '
  + (pwm76.seen[1] ? pwm76.seen[1].hz.toFixed(0) : '-') + 'Hz');

/* 14c. 7 位 PWM 在 128 计数回绕时把 CCAP0H 低 7 位重装到 CCAP0L */
const pwm7Reload = paoPwm([
  '#include <REGX52.H>',
  'void main() {',
  '  CMOD = 0x04; PCA_PWM0 = 0x40;',
  '  CCAP0L = 0x00; CCAP0H = 0x40;',
  '  CCAPM0 = 0x42; CR = 1;',
  '  while (1) { }',
  '}'
].join('\n'), 3);
ok(pwm7Reload.vm.sfr.CCAP0L === 0x40,
  '7 位 PWM 回绕后 CCAP0L 重装为 0x40，实际 0x'
  + pwm7Reload.vm.sfr.CCAP0L.toString(16).toUpperCase());

/* 14d. 8 位 PWM 的 EPCnL=1 把比较值抬高到 0x1FF，输出固定低 */
const pwm8Low = paoPwm([
  '#include <REGX52.H>',
  'void main() {',
  '  CMOD = 0x04; PCA_PWM0 = 0x03;',   /* EPCnH=1、EPCnL=1：固定低 */
  '  CCAP0L = 0xFF; CCAP0H = 0xFF;',
  '  CCAPM0 = 0x42; CR = 1;',
  '  while (1) { }',
  '}'
].join('\n'), 2);
ok(pwm8Low.seen[0] && pwm8Low.seen[0].duty === 0,
  '8 位 EPCnH/L=1/CCAP0L=0xFF 输出固定低，实际 '
  + (pwm8Low.seen[0] ? pwm8Low.seen[0].duty : '-'));

/* 14e. 16 位软件 PWM：ECOM+MAT+TOG 高速输出，板级快照给出周期与翻转频率 */
const swPwm = paoPwm([
  '#include <REGX52.H>',
  'void main() {',
  '  CMOD = 0x02;',                 /* SYSclk/2 = 6MHz */
  '  CCAP0L = 0x34; CCAP0H = 0x12;',
  '  CCAPM0 = 0x4C;',               /* ECOM+MAT+TOG */
  '  CR = 1;',
  '  while (1) { }',
  '}'
].join('\n'), 2);
const swSnap = swPwm.vm.softwarePwmSnapshot();
ok(swSnap && swSnap.name === 'CCP0', '16 位软件 PWM 快照识别高速输出');
ok(swSnap && swSnap.period === 0x1234,
  '16 位软件 PWM 周期为 0x1234，实际 0x' + (swSnap ? swSnap.period.toString(16) : '-'));
ok(swSnap && Math.abs(swSnap.hz - 6000000 / 2 / 0x1234) < 0.5,
  '16 位软件 PWM 翻转频率约 ' + (swSnap ? swSnap.hz.toFixed(1) : '-') + 'Hz');

/* 14f. 可编程时钟输出：T0 模式 2 从 0 数到 256，溢出率 3906.25Hz，输出二分频 */
const clkOut = paoPwm([
  '#include <REGX52.H>',
  'void main() {',
  '  TMOD = 0x02; TH0 = 0x00; TL0 = 0x00;',
  '  INT_CLKO = 0x01; TR0 = 1;',
  '  CLK_DIV = 0x40;',             /* SysClkO = SYSclk/1，P5.4 */
  '  while (1) { }',
  '}'
].join('\n'), 2);
const clkInfo = clkOut.vm.clockOutInfo('T0');
ok(clkInfo && clkInfo.on && Math.abs(clkInfo.hz - 1953.125) < 0.5,
  'T0CLKO 输出约 1953Hz，实际 ' + (clkInfo ? clkInfo.hz.toFixed(1) : '-'));
const clkSnap = clkOut.vm.clockOutSnapshot();
const sysInfo = clkSnap[3];
ok(sysInfo && sysInfo.pin === 'P5.4' && Math.abs(sysInfo.hz - 12000000) < 1,
  'CLK_DIV=0x40 时 SysClkO=P5.4/12MHz，实际 ' + (sysInfo ? sysInfo.pin + '/' + sysInfo.hz : '-'));

/* 14g. T2CLKO：T2 从 0xFF00 自动重装，256 计数溢出，1T 下输出 23437.5Hz */
const clkT2 = paoPwm([
  '#include <REGX52.H>',
  'void main() {',
  '  T2H = 0xFF; T2L = 0x00;',
  '  INT_CLKO = 0x04; AUXR = 0x14;',
  '  while (1) { }',
  '}'
].join('\n'), 2);
const t2Info = clkT2.vm.clockOutInfo('T2');
ok(t2Info && t2Info.on && Math.abs(t2Info.hz - 23437.5) < 1,
  'T2CLKO 输出约 23437.5Hz，实际 ' + (t2Info ? t2Info.hz.toFixed(1) : '-'));

/* 15. 停掉 CR 后 PWM 关闭 */
const pwmStop = paoPwm([
  '#include <REGX52.H>',
  'void main() {',
  '  CMOD = 0x00; CCAPM0 = 0x42;',
  '  CCAP0L = 0x40; CCAP0H = 0x40;',
  '  CR = 1; Delay(1); CR = 0;',
  '  while (1) { }',
  '}'
].join('\n'), 3);
ok(pwmStop.seen[0] && pwmStop.seen[0].on === false, 'CR=0 后 CCP0 停输出');
ok(pwmStop.seen[0] && Math.abs(pwmStop.seen[0].duty - 0.75) < 1e-9,
  'CCAP0H=0x40 占空比 75%，实际 ' + (pwmStop.seen[0] ? (pwmStop.seen[0].duty * 100).toFixed(1) : '-') + '%');

/* 16. 模块 1 走 P1.0，CCAP1H=0xC0 → 25% */
const pwm1 = paoPwm([
  '#include <REGX52.H>',
  'void main() {',
  '  CMOD = 0x04;',
  '  CCAPM1 = 0x42;',
  '  CCAP1L = 0xC0; CCAP1H = 0xC0;',
  '  CR = 1;',
  '  while (1) { }',
  '}'
].join('\n'), 2);
ok(pwm1.seen[1] && pwm1.seen[1].pin === 'P1.0' && pwm1.seen[1].on === true,
  '模块 1 默认引脚是 P1.0');
ok(pwm1.seen[1] && Math.abs(pwm1.seen[1].duty - 0.25) < 1e-9,
  'CCAP1H=0xC0 占空比 25%，实际 ' + (pwm1.seen[1] ? (pwm1.seen[1].duty * 100).toFixed(1) : '-') + '%');
ok(pwm1.seen[1] && Math.abs(pwm1.seen[1].hz - 46875) < 1,
  'CMOD=0x04（SYSclk）下 PWM 约 46.9kHz，实际 '
  + (pwm1.seen[1] ? pwm1.seen[1].hz.toFixed(0) : '-') + 'Hz');

/* 17. 89C52 上没有片内 ADC：写 ADC_CONTR 应明确报错 */
let stc89Adc = '';
try {
  const vm = new C51.VM([
    '#include <REGX52.H>',
    'void main() { ADC_CONTR = 0x80; }'
  ].join('\n'), { onPortWrite() {}, readPort(p, v) { return v; }, service() {}, syncAll() {} }, null, null);
  while (!vm.done && !vm.error) vm.pump(2000, 2);
  stc89Adc = vm.error || '';
} catch (err) { stc89Adc = err.message; }
ok(/ADC_CONTR/.test(stc89Adc) && /没有定义/.test(stc89Adc),
  'STC89 上写 ADC_CONTR 会报没有定义：' + stc89Adc);

/* ---------- STC15 UART1 帧错误 FE ---------- */
ok(!!C51.cores.stc15f2k60s2.uart1Fe && !!C51.cores.stc15f2k60s2.bitAlias.FE
  && !!C51.cores.stc15f2k60s2.bitAlias.SMOD0,
  'STC15 核表有 UART1 FE / SMOD0');
const u1fe = paoHw([
  '#include <REGX52.H>',
  'unsigned char got;',
  'unsigned int fecnt;',
  'bit sawFe;',
  'void U1_ISR() interrupt 4 {',
  '  if (RI) { got = SBUF; if (FE) { fecnt++; sawFe = 1; FE = 0; } RI = 0; }',
  '}',
  'void main(){',
  '  SMOD0 = 1; SCON = 0x50; TMOD = 0x20; TH1 = 0xFD; TR1 = 1;',
  '  ES = 1; EA = 1; while(1){}',
  '}'
].join('\n'), 5);
ok(u1fe.err === null, 'UART1 FE 程序能跑起来（错误：' + u1fe.err + '）');
ok(u1fe.vm.uart1Mode === 1 && Math.abs(u1fe.vm.serialBaud() - 10417) < 2,
  'SMOD0=1 后整字节写 SCON 仍按方式 1 计算波特率：' + u1fe.vm.serialBaud().toFixed(0));
u1fe.vm.receive(0x41, { fe: true });
while (u1fe.vm.vtime < 15 && !u1fe.vm.error) u1fe.vm.pump(2000, 5);
ok(u1fe.vm.globals.got === 0x41, 'FE 帧的数据仍进 SBUF，got=' + u1fe.vm.globals.got);
ok((u1fe.vm.globals.fecnt | 0) === 1 && u1fe.vm.globals.sawFe === 1,
  'ISR 看到 SCON.7(FE)=1 并计数，fecnt=' + (u1fe.vm.globals.fecnt | 0));
ok((u1fe.vm.sfr.SCON & 0x80) === 0, 'ISR 写 FE=0 后帧错误标志清 0');
ok(Math.abs(u1fe.vm.serialBaud() - 10417) < 2,
  'FE 置位/清零不改变方式 1 的波特率，实际 ' + u1fe.vm.serialBaud().toFixed(0));

/* ---------- STC15 UART2 / SPI ---------- */
function paoHw(code, ms) {
  const hw = C51HW.createHardware();
  const vm = new C51.VM(code, hw, null, 'stc15f2k60s2');
  while (vm.vtime < ms && !vm.error && !vm.done) vm.pump(20000, 5);
  return { vm, hw, err: vm.error };
}

/* 18. 核表里 UART2 / SPI 的向量、SFR 与引脚组 */
ok(C51.cores.stc15f2k60s2.uart2.vec === 8, 'UART2 中断号是 8');
ok(C51.cores.stc15f2k60s2.spi.vec === 9, 'SPI 中断号是 9');
ok(C51.cores.stc15f2k60s2.vecList.indexOf(8) >= 0 && C51.cores.stc15f2k60s2.vecList.indexOf(9) >= 0,
  'vecList 包含 8/9');
['S2CON', 'S2BUF', 'SPCTL', 'SPSTAT', 'SPDAT', 'P_SW1', 'P_SW2', 'INT_CLKO'].forEach(function (n) {
  ok(C51.cores.stc15f2k60s2.sfrNames.indexOf(n) >= 0, 'STC15 核表包含 ' + n);
});

/* 19. UART2 写 S2BUF 即发送完成，S2TI 可查询并软件清零 */
const u2tx = paoHw([
  '#include <REGX52.H>',
  'void main() {',
  '  S2CON = 0x50;',
  '  S2BUF = \'A\';',
  '  while (!S2TI);',
  '  S2TI = 0;',
  '  while (1) { }',
  '}'
].join('\n'), 3);
ok(u2tx.err === null, 'UART2 发送程序能跑起来（错误：' + u2tx.err + '）');
ok(u2tx.vm.serial2 === 'A', '写 S2BUF 后 serial2 收到 A，实际 ' + JSON.stringify(u2tx.vm.serial2));
ok((u2tx.vm.sfr.S2CON & 0x02) === 0, 'S2TI 软件清零后发送标志为 0');

/* 20. UART2 波特率：T2 溢出率 / 4，1T 与 12T 差 12 倍 */
const u2baud = new C51.VM('void main() { }', C51HW.createHardware(), null, 'stc15f2k60s2');
u2baud.sfr.S2CON = 0x50;
u2baud.sfr.T2H = 0xFF; u2baud.sfr.T2L = 0x00;
u2baud.sfr.AUXR = 0x04;
const baud1t = u2baud.serial2Baud();
u2baud.sfr.AUXR = 0x00;
const baud12t = u2baud.serial2Baud();
ok(Math.abs(baud1t - 11718.75) < 0.01, 'T2 1T / 256 时 UART2 约 11718.75bps，实际 ' + baud1t);
ok(Math.abs(baud12t - 976.5625) < 0.01, 'T2 12T / 256 时 UART2 约 976.56bps，实际 ' + baud12t);

/* 21. UART2 引脚：P_SW2.0=0 在 P1.0/P1.1，=1 切到 P4.6/P4.7 */
u2baud.sfr.P_SW2 = 0x00;
ok(u2baud.uart2Pins().join(',') === 'P1.0,P1.1', 'UART2 默认引脚 P1.0/P1.1');
u2baud.sfr.P_SW2 = 0x01;
ok(u2baud.uart2Pins().join(',') === 'P4.6,P4.7', 'P_SW2.0=1 时 UART2 切到 P4.6/P4.7');

/* 22. UART2 接收进 interrupt 8，ISR 里读 S2BUF 并清 S2RI */
const u2rx = paoHw([
  '#include <REGX52.H>',
  'unsigned char got;',
  'void U2ISR() interrupt 8 {',
  '  if (S2RI) { got = S2BUF; S2RI = 0; }',
  '  if (S2TI) S2TI = 0;',
  '}',
  'void main() {',
  '  S2CON = 0x50; IE2 = 0x01; EA = 1;',
  '  while (1) { }',
  '}'
].join('\n'), 2);
u2rx.vm.receive2(0x42);
u2rx.vm.pump(20000, 5);
u2rx.vm.pump(20000, 5);
ok(u2rx.vm.error === null, 'UART2 接收中断程序能跑起来（错误：' + u2rx.vm.error + '）');
ok(u2rx.vm.globals.got === 0x42, 'UART2 中断里读到 0x42，实际 0x'
  + Number(u2rx.vm.globals.got || 0).toString(16));
ok((u2rx.vm.sfr.S2CON & 0x01) === 0, 'ISR 清 S2RI 后接收标志为 0');

/* 23. UART2 轮询接收：不开 ES2 也能从 S2BUF 读走字节 */
const u2poll = paoHw([
  '#include <REGX52.H>',
  'unsigned char got;',
  'void main() {',
  '  S2CON = 0x50;',
  '  while (!S2RI);',
  '  got = S2BUF; S2RI = 0;',
  '  while (1) { }',
  '}'
].join('\n'), 1);
u2poll.vm.receive2(0x37);
u2poll.vm.pump(20000, 5);
u2poll.vm.pump(20000, 5);
ok(u2poll.vm.globals.got === 0x37, '轮询方式读到 0x37，实际 0x'
  + Number(u2poll.vm.globals.got || 0).toString(16));

/* 23a. UART2 帧时序：按 T2 波特率计时，而不是写完立即完成 */
const u2t = new C51.VM([
  '#include <REGX52.H>',
  'void main() {',
  '  S2CON = 0x50; T2H = 0xFF; T2L = 0x00; AUXR = 0x14;',
  '  S2BUF = 0x41;',
  '  while (1) { }',
  '}'
].join('\n'), C51HW.createHardware(), null, 'stc15f2k60s2');
function pumpTo(vm, ms) {
  let guard = 0;
  while (vm.vtime < ms && !vm.error && guard++ < 2000) vm.pump(2000, 0.05);
}
pumpTo(u2t, 0.4);
const u2tEarly = { ti: (u2t.sfr.S2CON & 0x02), out: u2t.serial2 };
pumpTo(u2t, 1.1);
const u2tLate = { ti: (u2t.sfr.S2CON & 0x02), out: u2t.serial2 };
ok(u2tEarly.ti === 0 && u2tEarly.out === '',
  'UART2 一帧约 0.85 ms：0.4 ms 时 S2TI 仍为 0、串口还没输出');
ok(u2tLate.ti !== 0 && u2tLate.out === 'A',
  'UART2 1.1 ms 后 S2TI 置位并输出 A，实际 ' + JSON.stringify(u2tLate.out));

const u2r = new C51.VM([
  '#include <REGX52.H>',
  'void main() {',
  '  S2CON = 0x50; T2H = 0xFF; T2L = 0x00; AUXR = 0x14;',
  '  while (1) { }',
  '}'
].join('\n'), C51HW.createHardware(), null, 'stc15f2k60s2');
pumpTo(u2r, 0.1);
u2r.receive2(0x42);
pumpTo(u2r, 0.5);
const u2rEarly = (u2r.sfr.S2CON & 0x01);
pumpTo(u2r, 1.2);
const u2rLate = { ri: (u2r.sfr.S2CON & 0x01), buf: u2r.sfr.S2BUF };
ok(u2rEarly === 0, 'UART2 接收按波特率计时：0.4 ms 时 S2RI 还没置位');
ok(u2rLate.ri !== 0 && u2rLate.buf === 0x42,
  'UART2 1.2 ms 后收到 0x42，实际 S2BUF=0x' + Number(u2rLate.buf).toString(16));

/* 23b. UART2 9 位帧：发送带 S2TB8，接收把第 9 位写回 S2RB8 */
const u2nine = paoHw([
  '#include <REGX52.H>',
  'unsigned char got;',
  'void main() {',
  '  S2CON = 0xD0;',              /* 9 位 + REN */
  '  S2TB8 = 1; S2BUF = \'A\';',
  '  while (!S2RI);',
  '  got = S2BUF; S2RI = 0;',
  '  while (1) { }',
  '}'
].join('\n'), 2);
u2nine.vm.receive2(0x42, 1);
u2nine.vm.pump(20000, 5);
u2nine.vm.pump(20000, 5);
ok(u2nine.vm.error === null, 'UART2 9 位帧程序能跑起来（错误：' + u2nine.vm.error + '）');
ok(u2nine.vm.serial2LastFrame && u2nine.vm.serial2LastFrame.mode === 9
  && u2nine.vm.serial2LastFrame.bit8 === 1,
  '9 位发送帧带 S2TB8=1，实际 ' + JSON.stringify(u2nine.vm.serial2LastFrame));
ok(u2nine.vm.globals.got === 0x42 && (u2nine.vm.sfr.S2CON & 0x04) !== 0,
  '9 位接收帧写回 S2RB8=1，实际 0x' + Number(u2nine.vm.globals.got || 0).toString(16));

/* 23c. 9 位多机通信：S2SM2=1 只收第 9 位为 1 的地址帧 */
const u2mp = paoHw([
  '#include <REGX52.H>',
  'unsigned char got, n;',
  'void main() {',
  '  S2CON = 0xB0;',              /* 9 位 + S2SM2 + REN */
  '  while (1) {',
  '    if (S2RI) { got = S2BUF; S2RI = 0; n++; }',
  '  }',
  '}'
].join('\n'), 2);
u2mp.vm.receive2(0x11, 0);       /* 数据帧，丢弃 */
u2mp.vm.receive2(0x22, 1);       /* 地址帧，接收 */
u2mp.vm.pump(20000, 5);
u2mp.vm.pump(20000, 5);
ok(u2mp.vm.globals.n === 1 && u2mp.vm.globals.got === 0x22,
  'S2SM2=1 只收地址帧，收到 0x' + Number(u2mp.vm.globals.got || 0).toString(16)
  + '，次数 ' + Number(u2mp.vm.globals.n || 0));

/* 24. SPI 主机读 JEDEC ID：EF 40 18 */
const spiId = paoHw([
  '#include <REGX52.H>',
  'unsigned char a, b, c, d;',
  'unsigned char xfer(unsigned char v) {',
  '  unsigned char r;',
  '  SPDAT = v; while (!(SPSTAT & 0x80)); SPSTAT = 0x80;',
  '  r = SPDAT;              /* 接收双缓冲：每传一字节立刻读走，别让哑字节占着缓冲 */',
  '  return r;',
  '}',
  'void main() {',
  '  P1 = 0xFF; SPCTL = 0xD0; SPSTAT = 0x80;',
  '  P1_2 = 0;',
  '  a = xfer(0x9F);         /* 命令字节的回应是哑字节 0xFF */',
  '  b = xfer(0x00);         /* JEDEC 第 1 字节 EF */',
  '  c = xfer(0x00);         /* 40 */',
  '  d = xfer(0x00);         /* 18 */',
  '  P1_2 = 1;',
  '  while (1) { }',
  '}'
].join('\n'), 3);
ok(spiId.err === null, 'SPI 读 ID 程序能跑起来（错误：' + spiId.err + '）');
ok(spiId.vm.globals.a === 0xFF, 'JEDEC 命令字节的回应是哑字节 0xFF，实际 0x'
  + Number(spiId.vm.globals.a || 0).toString(16).toUpperCase());
ok(spiId.vm.globals.b === 0xEF && spiId.vm.globals.c === 0x40 && spiId.vm.globals.d === 0x18,
  'JEDEC ID 读到 EF 40 18，实际 '
  + [spiId.vm.globals.b, spiId.vm.globals.c, spiId.vm.globals.d].map(function (x) {
    return Number(x || 0).toString(16).toUpperCase();
  }).join(' '));
ok(spiId.hw.spi.phase === 'cmd', 'SS 上升沿后虚拟 Flash 回到命令态');

/* 25. SPI 写使能 + 页编程 + 读回 */
const spiWr = paoHw([
  '#include <REGX52.H>',
  'unsigned char got;',
  'unsigned char xfer(unsigned char v) {',
  '  unsigned char r;',
  '  SPDAT = v; while (!(SPSTAT & 0x80)); SPSTAT = 0x80;',
  '  r = SPDAT;              /* 每字节读走，接收双缓冲才不会被上一个哑字节占住 */',
  '  return r;',
  '}',
  'void main() {',
  '  P1 = 0xFF; SPCTL = 0xD0; SPSTAT = 0x80;',
  '  P1_2 = 0; xfer(0x06); P1_2 = 1;',
  '  P1_2 = 0; xfer(0x02); xfer(0x00); xfer(0x00); xfer(0x00); xfer(0x5A); P1_2 = 1;',
  '  P1_2 = 0; xfer(0x03); xfer(0x00); xfer(0x00); xfer(0x00); got = xfer(0x00); P1_2 = 1;',
  '  while (1) { }',
  '}'
].join('\n'), 4);
ok(spiWr.err === null, 'SPI Flash 写读程序能跑起来（错误：' + spiWr.err + '）');
ok(spiWr.vm.globals.got === 0x5A, '页编程后读回 0x5A，实际 0x'
  + Number(spiWr.vm.globals.got || 0).toString(16));
ok(spiWr.hw.spiFlashHex(0, 1) === '5A', '虚拟 Flash 首字节变成 5A，实际 ' + spiWr.hw.spiFlashHex(0, 1));
ok(spiWr.hw.spiFlashWrites() >= 1, '虚拟 Flash 记录到至少 1 次写');

/* 26. SPI 引脚组：P_SW1.3:2 选三组，11 无效 */
const spiPinVm = new C51.VM('void main() { }', C51HW.createHardware(), null, 'stc15f2k60s2');
spiPinVm.sfr.P_SW1 = 0x00;
ok(spiPinVm.spiPins().ss === 'P1.2', 'SPI 默认组 SS=P1.2');
spiPinVm.sfr.P_SW1 = 0x04;
ok(spiPinVm.spiPins().ss === 'P2.4' && spiPinVm.spiPins().sclk === 'P2.1',
  'P_SW1=0x04 时 SPI 切到 P2 组');
spiPinVm.sfr.P_SW1 = 0x08;
ok(spiPinVm.spiPins().ss === 'P5.4' && spiPinVm.spiPins().mosi === 'P4.0',
  'P_SW1=0x08 时 SPI 切到 P5/P4 组');
spiPinVm.sfr.P_SW1 = 0x0C;
ok(spiPinVm.spiPins() === null, 'P_SW1=0x0C（11）时 SPI 引脚组无效');

/* 27. SPI 时钟：SPR1:SPR0 = 00/01/10/11 -> /4、/8、/16、/32 */
spiPinVm.sfr.SPCTL = 0xD0;
ok(Math.abs(spiPinVm.spiClockHz() - 3000000) < 1, 'SPCTL.SPR=00 时 SCLK=3MHz');
spiPinVm.sfr.SPCTL = 0xD3;
ok(Math.abs(spiPinVm.spiClockHz() - 375000) < 1, 'SPCTL.SPR=11 时 SCLK=375kHz');

/* 28. SPI 中断 9：SPIF 置位后进 ISR，写 1 清 SPIF */
const spiIsr = paoHw([
  '#include <REGX52.H>',
  'unsigned char n;',
  'void SPIISR() interrupt 9 { SPSTAT = 0x80; n++; }',
  'void main() {',
  '  P1 = 0xFF; SPCTL = 0xD0; ESPI = 1; EA = 1;',
  '  P1_2 = 0; SPDAT = 0x9F;',
  '  while (1) { }',
  '}'
].join('\n'), 2);
ok(spiIsr.err === null && spiIsr.vm.globals.n >= 1,
  'SPI 中断 9 能触发，次数 ' + (spiIsr.vm.globals.n || 0));
ok((spiIsr.vm.sfr.SPSTAT & 0x80) === 0, 'ISR 写 SPSTAT=0x80 后 SPIF 清零');

/* 29. SPI 回环模式：MISO 回读 MOSI 同一字节 */
const loopHw = C51HW.createHardware();
loopHw.setSpiMode('loop');
const spiLoop = new C51.VM([
  '#include <REGX52.H>',
  'unsigned char got;',
  'void main() {',
  '  P1 = 0xFF; SPCTL = 0xD0;',
  '  SPDAT = 0xA5;',
  '  while (!(SPSTAT & 0x80)); SPSTAT = 0x80;',
  '  got = SPDAT;',
  '  while (1) { }',
  '}'
].join('\n'), loopHw, null, 'stc15f2k60s2');
while (spiLoop.vtime < 2 && !spiLoop.error) spiLoop.pump(20000, 5);
ok(spiLoop.globals.got === 0xA5, '回环模式读回 0xA5，实际 0x'
  + Number(spiLoop.globals.got || 0).toString(16));

/* 29a. SPI 接收双缓冲：连续三字节未读，先读第一字节，第三字节覆盖暂存的第二字节 */
const rxHw = C51HW.createHardware();
rxHw.setSpiMode('loop');
const spiRxBuf = new C51.VM([
  '#include <REGX52.H>',
  'unsigned char a, b;',
  'void main() {',
  '  P1 = 0xFF; SPCTL = 0xD3;',
  '  SPDAT = 0x11;',
  '  while (!(SPSTAT & 0x80)); SPSTAT = 0x80;',
  '  SPDAT = 0x22;',
  '  while (!(SPSTAT & 0x80)); SPSTAT = 0x80;',
  '  SPDAT = 0x33;',
  '  while (!(SPSTAT & 0x80)); SPSTAT = 0x80;',
  '  a = SPDAT;',
  '  b = SPDAT;',
  '  while (1) { }',
  '}'
].join('\n'), rxHw, null, 'stc15f2k60s2');
while (spiRxBuf.vtime < 4 && !spiRxBuf.error) spiRxBuf.pump(20000, 5);
ok(spiRxBuf.globals.a === 0x11 && spiRxBuf.globals.b === 0x33,
  'SPI 接收双缓冲先读 0x' + Number(spiRxBuf.globals.a || 0).toString(16)
  + '、再读 0x' + Number(spiRxBuf.globals.b || 0).toString(16) + '（期望 0x11 / 0x33）');
ok(spiRxBuf.spi.transfers === 3 && spiRxBuf.spi.rx.length === 0,
  'SPI 双缓冲读空后队列归零，实际 transfers=' + spiRxBuf.spi.transfers
  + ' rx=' + spiRxBuf.spi.rx.length);

/* 29b. SPI 从模式：外部主机 8 个时钟，SPDAT 预装值从 MISO 移出 */
const spiSlave = paoHw([
  '#include <REGX52.H>',
  'void main() {',
  '  P1 = 0xFF; SPCTL = 0x40;',    /* SPEN=1, MSTR=0, CPOL=0, CPHA=0 */
  '  SPDAT = 0x5A;',
  '  while (1) { }',
  '}'
].join('\n'), 1);
const slaveRx = spiSlave.vm.spiSlaveExchange(0x3C);
ok(slaveRx === 0x5A, 'SPI 从机把预装的 0x5A 移出，主机读到 0x'
  + Number(slaveRx).toString(16).toUpperCase());
ok(spiSlave.vm.sfr.SPDAT === 0x3C,
  'SPI 从机收到主机 0x3C，SPDAT=0x' + spiSlave.vm.sfr.SPDAT.toString(16).toUpperCase());
ok((spiSlave.vm.sfr.SPSTAT & 0x80) !== 0, 'SPI 从机交换完置 SPIF');
ok(spiSlave.vm.spi.lastSlave && spiSlave.vm.spi.lastSlave.cpol === 0
  && spiSlave.vm.spi.lastSlave.cpha === 0
  && spiSlave.vm.spi.lastSlave.sampleEdge === 'leading',
  'CPOL=0/CPHA=0 在首边沿采样，实际 ' + JSON.stringify(spiSlave.vm.spi.lastSlave));

/* 29c. CPHA=1 / CPOL=1：从机在次边沿采样，时序元数据跟着寄存器走 */
const spiSlave2 = paoHw([
  '#include <REGX52.H>',
  'void main() {',
  '  P1 = 0xFF; SPCTL = 0x4C;',    /* SPEN=1, MSTR=0, CPOL=1, CPHA=1 */
  '  SPDAT = 0xA5;',
  '  while (1) { }',
  '}'
].join('\n'), 1);
const slaveRx2 = spiSlave2.vm.spiSlaveExchange(0x81);
ok(slaveRx2 === 0xA5, 'CPOL/CPHA=11 时从机仍移出 0xA5，实际 0x'
  + Number(slaveRx2).toString(16).toUpperCase());
ok(spiSlave2.vm.spi.lastSlave && spiSlave2.vm.spi.lastSlave.cpol === 1
  && spiSlave2.vm.spi.lastSlave.cpha === 1
  && spiSlave2.vm.spi.lastSlave.sampleEdge === 'trailing',
  'CPOL=1/CPHA=1 在次边沿采样，实际 ' + JSON.stringify(spiSlave2.vm.spi.lastSlave));

/* 29d. 主机侧 CPOL/CPHA 也写进 lastMaster，供板级卡片显示 */
const spiMasterVm = new C51.VM('void main() { }', C51HW.createHardware(), null, 'stc15f2k60s2');
spiMasterVm.sfr.P1 = 0xFF;
spiMasterVm.sfr.SPCTL = 0xDC;    /* SPEN+MSTR+CPOL+CPHA */
spiMasterVm.sfr.SPSTAT = 0;
spiMasterVm.spiWrite(0x5A);
ok(spiMasterVm.spi.lastMaster && spiMasterVm.spi.lastMaster.cpol === 1
  && spiMasterVm.spi.lastMaster.cpha === 1,
  '主机 CPOL=1/CPHA=1 时序记录正确，实际 ' + JSON.stringify(spiMasterVm.spi.lastMaster));

/* 29e. SPI 主机单缓冲：慢时钟传输中再写 SPDAT，WCOL=1、新字节丢弃、当前传输继续 */
const spiWcol = paoHw([
  '#include <REGX52.H>',
  'unsigned char first, second, wcol, cleared;',
  'void main() {',
  '  P1 = 0xFF; SPCTL = 0xD3;',       /* 主机、SPI/32：375 kHz，一字节跨 5 个语句节拍 */
  '  SPSTAT = 0xC0;',
  '  P1_2 = 0;',
  '  SPDAT = 0x9F;',                  /* 第 1 次传输开始 */
  '  SPDAT = 0x00;',                  /* 传输中再写：WCOL=1，0x00 丢弃 */
  '  wcol = (SPSTAT & 0x40) ? 1 : 0;',
  '  while (!(SPSTAT & 0x80));',
  '  first = SPDAT;',                /* 0xFF：当前传输继续完成 */
  '  SPSTAT = 0xC0;',
  '  cleared = (SPSTAT & 0x40) ? 1 : 0;',
  '  SPDAT = 0x00;',                  /* 正常发下一个字节 */
  '  while (!(SPSTAT & 0x80));',
  '  second = SPDAT;',               /* 0xEF：JEDEC ID 第 1 字节 */
  '  P1_2 = 1;',
  '  while (1) { }',
  '}'
].join('\n'), 3);
ok(spiWcol.err === null, 'SPI WCOL 程序能跑起来（错误：' + spiWcol.err + '）');
ok(spiWcol.vm.globals.wcol === 1 && spiWcol.vm.globals.cleared === 0,
  '传输中再写 SPDAT 置 WCOL，写 0xC0 后清 0');
ok(spiWcol.vm.globals.first === 0xFF && spiWcol.vm.globals.second === 0xEF,
  'WCOL 不取消当前传输：先收到 FF，下一字节正常收到 EF');
ok(spiWcol.hw.spi.transfers === 2 && spiWcol.vm.spi.transfers === 2,
  '碰撞字节被丢弃，只发生 2 次真实交换，实际 ' + spiWcol.hw.spi.transfers);

/* 29f. SPI 从机在 SS 有效时写 SPDAT 也置 WCOL，预装的字节不被覆盖 */
const spiSlaveWcol = paoHw([
  '#include <REGX52.H>',
  'void main() { P1 = 0xFF; SPCTL = 0x40; SPDAT = 0x5A; while (1) { } }'
].join('\n'), 1);
spiSlaveWcol.vm.writeRawPin('P1.2', 0);
spiSlaveWcol.vm.spiWrite(0xA5);
ok((spiSlaveWcol.vm.sfr.SPSTAT & 0x40) !== 0, '从机 SS 有效时写 SPDAT 置 WCOL');
ok(spiSlaveWcol.vm.spi.slaveTx === 0x5A, '从机碰撞后仍发送预装的 0x5A，实际 0x'
  + Number(spiSlaveWcol.vm.spi.slaveTx).toString(16).toUpperCase());
const slaveWcolRx = spiSlaveWcol.vm.spiSlaveExchange(0x3C);
ok(slaveWcolRx === 0x5A, '从机碰撞后交换仍移出 0x5A，主机读到 0x'
  + Number(slaveWcolRx).toString(16).toUpperCase());

/* 29g. SPI 主机位级时序：375 kHz 下 16 个 SCLK 边沿带精确时间戳 */
const spiEdgeHw = C51HW.createHardware();
const spiEdgeVm = new C51.VM([
  '#include <REGX52.H>',
  'void main() {',
  '  P1 = 0xFF; SPCTL = 0xD3;',
  '  P1_2 = 0;',
  '  SPDAT = 0x9F;',
  '  while (!(SPSTAT & 0x80));',
  '  P1_2 = 1;',
  '  while (1) { }',
  '}'
].join('\n'), spiEdgeHw, null, 'stc15f2k60s2');
while (spiEdgeVm.vtime < 0.2 && !spiEdgeVm.error) spiEdgeVm.pump(20000, 5);
const edgeMaster = spiEdgeVm.spi.lastMaster || {};
ok(edgeMaster.edges === 16 && Math.abs(edgeMaster.frameUs - 21.333) < 0.1,
  '375 kHz 下 SPI 一字节排 16 个边沿、21.3 µs，实际 ' + edgeMaster.edges + ' / '
  + Number(edgeMaster.frameUs || 0).toFixed(2) + ' µs');
const edgeTimes = spiEdgeHw.trace.filter(function (t) {
  return t.port === 'P1' && t.t > 0 && t.t <= 0.03;
}).map(function (t) { return t.t; });
const edgeSpan = edgeTimes.length
  ? Math.max.apply(null, edgeTimes) - Math.min.apply(null, edgeTimes) : 0;
ok(edgeSpan >= 0.019, 'SCLK 边沿时间戳跨约 21 µs，实际 ' + edgeSpan.toFixed(3) + ' ms');
const edgeUniq = {};
edgeTimes.forEach(function (t) { edgeUniq[t.toFixed(4)] = 1; });
ok(Object.keys(edgeUniq).length >= 8, 'P1 上至少 8 个不同边沿时刻，实际 ' + Object.keys(edgeUniq).length);
ok((spiMasterVm.spi.lastMaster.edges || 0) === 0,
  '快时钟（SPI/4、2.7 µs）不到一条语句，不排边沿');

/* 30. SPSTAT 的 SPIF/WCOL 是写 1 清零 */
const statVm = new C51.VM('void main() { }', C51HW.createHardware(), null, 'stc15f2k60s2');
statVm.sfr.SPSTAT = 0xC0;
statVm.writeSfr('SPSTAT', 0x80);
ok(statVm.sfr.SPSTAT === 0x40, '写 0x80 只清 SPIF，WCOL 保留');
statVm.writeBitAlias('SPIF', 1);
ok(statVm.sfr.SPSTAT === 0x40, 'SPIF 位别名写 1 不会把标志重新置起来');
statVm.writeSfr('SPSTAT', 0x40);
ok(statVm.sfr.SPSTAT === 0x00, '写 0x40 清 WCOL');

/* 31. 89C52 上没有 UART2/SPI：写 S2CON 应明确报错 */
let stc89S2 = '';
try {
  const vm = new C51.VM([
    '#include <REGX52.H>',
    'void main() { S2CON = 0x50; }'
  ].join('\n'), { onPortWrite() {}, readPort(p, v) { return v; }, service() {}, syncAll() {} }, null, null);
  while (!vm.done && !vm.error) vm.pump(2000, 2);
  stc89S2 = vm.error || '';
} catch (err) { stc89S2 = err.message; }
ok(/S2CON/.test(stc89S2) && /没有定义/.test(stc89S2),
  'STC89 上写 S2CON 会报没有定义：' + stc89S2);

/* ---------- STC15 CCP：16 位捕获 / ECOM+MAT 比较 / 中断 7 ---------- */
const ccpHw = { onPortWrite() {}, readPort(p, v) { return v; }, service() {}, syncAll() {} };

/* 32. CAPP+CAPN：上升沿和下降沿都把 CH:CL 锁存到 CCAP0H:CCAP0L */
const capVm = new C51.VM([
  '#include <REGX52.H>',
  'void main() {',
  '  CMOD = 0x00; CCAPM0 = 0x30;',
  '  CL = 0x34; CH = 0x12;',
  '  CR = 1;',
  '  while (1) { }',
  '}'
].join('\n'), ccpHw, null, 'stc15f2k60s2');
capVm.pump(20000, 5);
ok(capVm.error === null, 'CCP 捕获程序能跑起来（错误：' + capVm.error + '）');
ok(capVm.pcaPins() && capVm.pcaPins()[0] === 'P1.1', 'CCP0 默认引脚 P1.1');
const capBefore = ((capVm.sfr.CH & 0xFF) << 8) | (capVm.sfr.CL & 0xFF);
capVm.ports.P1 |= 0x02;
capVm.setInputBit('P1', 1, 0);                        /* 下降沿 */
ok(((capVm.sfr.CCAP0H << 8) | capVm.sfr.CCAP0L) === capBefore,
  '下降沿捕获到 0x' + capBefore.toString(16).toUpperCase());
ok((capVm.sfr.CCON & 0x01) === 1, '捕获后 CCF0=1');
capVm.setInputBit('P1', 1, 1);                        /* 上升沿 */
ok(((capVm.sfr.CCAP0H << 8) | capVm.sfr.CCAP0L) === capBefore,
  '上升沿再次捕获到同一计数值');
const capSnap = capVm.pcaSnapshot()[0];
ok(capSnap.capture === true && capSnap.value === capBefore, '板级快照识别为捕获模式');

/* 33. ECOM+MAT：16 位比较命中置 CCF0，且 256 计数回绕不重装 CCAP0L */
const cmpVm = new C51.VM([
  '#include <REGX52.H>',
  'void main() {',
  '  CMOD = 0x00; CCAPM0 = 0x48;',
  '  CCAP0L = 0x34; CCAP0H = 0x12;',
  '  CR = 1;',
  '  while (1) { Delay(1); }',
  '}'
].join('\n'), ccpHw, null, 'stc15f2k60s2');
cmpVm.pump(20000, 6);
ok(cmpVm.error === null, '16 位比较程序能跑起来（错误：' + cmpVm.error + '）');
ok(cmpVm.sfr.CCAP0L === 0x34 && cmpVm.sfr.CCAP0H === 0x12,
  '256 计数回绕不会把比较值低字节重装成高字节');
cmpVm.sfr.CL = 0x33; cmpVm.sfr.CH = 0x12;
cmpVm.pump(20000, 2);
ok((cmpVm.sfr.CCON & 0x01) === 1, '计数到 0x1234 后 CCF0=1');
ok(cmpVm.pcaSnapshot()[0].compare === true, '板级快照识别为比较模式');

/* 34. ECOM+MAT+TOG：比较命中翻转 CCP0 引脚 */
const togVm = new C51.VM([
  '#include <REGX52.H>',
  'void main() {',
  '  P1 = 0xFF; CMOD = 0x00; CCAPM0 = 0x4C;',
  '  CCAP0L = 0x10; CCAP0H = 0x00;',
  '  CL = 0x0D; CH = 0x00;',
  '  CR = 1;',
  '  while (1) { Delay(1); }',
  '}'
].join('\n'), ccpHw, null, 'stc15f2k60s2');
togVm.pump(20000, 2);
ok(togVm.error === null, 'TOG 程序能跑起来（错误：' + togVm.error + '）');
ok(togVm.rawPin('P1.1') === 0, '比较命中后 CCP0/P1.1 翻转成低电平');

/* 35. CCAPM0.ECCF + EA：PCA 中断 7 能进入并清 CCF0 */
const pcaIsr = new C51.VM([
  '#include <REGX52.H>',
  'unsigned char n;',
  'void PCAISR() interrupt 7 { CCF0 = 0; n++; }',
  'void main() {',
  '  CMOD = 0x00; CCAPM0 = 0x49;',
  '  CCAP0L = 0x10; CCAP0H = 0x00;',
  '  CL = 0x0D; CH = 0x00;',
  '  EA = 1; CR = 1;',
  '  while (1) { Delay(1); }',
  '}'
].join('\n'), ccpHw, null, 'stc15f2k60s2');
pcaIsr.pump(20000, 3);
ok(pcaIsr.error === null && pcaIsr.globals.n >= 1,
  'PCA 中断 7 能触发，次数 ' + (pcaIsr.globals.n || 0));
ok((pcaIsr.sfr.CCON & 0x01) === 0, 'ISR 清 CCF0 后标志为 0');

/* 36. CMOD.ECF：CF 溢出也能进中断 7 */
const cfIsr = new C51.VM([
  '#include <REGX52.H>',
  'unsigned char n;',
  'void PCAISR() interrupt 7 { CF = 0; n++; }',
  'void main() {',
  '  CMOD = 0x01; CL = 0xFF; CH = 0xFF;',
  '  EA = 1; CR = 1;',
  '  while (1) { Delay(1); }',
  '}'
].join('\n'), ccpHw, null, 'stc15f2k60s2');
cfIsr.pump(20000, 2);
ok(cfIsr.error === null && cfIsr.globals.n >= 1,
  'PCA 溢出中断 7 能触发，次数 ' + (cfIsr.globals.n || 0));

/* 37. P_SW1 三组 CCP 引脚；11 组合无效 */
const pinVm = new C51.VM('void main() { }', ccpHw, null, 'stc15f2k60s2');
pinVm.sfr.P_SW1 = 0x10;
ok(pinVm.pcaPins().join(',') === 'P3.5,P3.6,P3.7', 'P_SW1=01 时 CCP 切到 P3.5/P3.6/P3.7');
pinVm.sfr.P_SW1 = 0x20;
ok(pinVm.pcaPins().join(',') === 'P2.5,P2.6,P2.7', 'P_SW1=10 时 CCP 切到 P2.5/P2.6/P2.7');
pinVm.sfr.P_SW1 = 0x30;
ok(pinVm.pcaPins() === null, 'P_SW1=11 时 CCP 引脚组无效');
const pwmGroup = paoPwm([
  '#include <REGX52.H>',
  'void main() {',
  '  P_SW1 = 0x10; CMOD = 0x00; CCAPM0 = 0x42;',
  '  CCAP0H = 0x80; CR = 1;',
  '  while (1) { }',
  '}'
].join('\n'), 2);
ok(pwmGroup.seen[0] && pwmGroup.seen[0].pin === 'P3.5',
  'PWM 引脚随 P_SW1=01 切到 P3.5');

console.log('\n--- STC15 批次：通过 ' + pass + ' 项，失败 ' + fail + ' 项 ---');
process.exit(fail ? 1 : 0);
