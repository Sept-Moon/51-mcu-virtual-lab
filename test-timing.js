/* 2.3.8 时序内核回归：
   1) 语句时间不再按 50 µs 网格跳，落到 1 µs 级；
   2) UART1 发送按波特率逐位进行，TI 在停止位结束才置位；
   3) 串口波形记录起始位/数据位/停止位，供示波器画 U1/U2 泳道。 */
const fs = require('fs');
const path = require('path');
const vmPath = path.join(__dirname, 'src', 'vm.js');
const mod = { exports: {} };
new Function('module', 'exports', 'window', 'self', fs.readFileSync(vmPath, 'utf8'))(mod, mod.exports, {}, {});
const C51 = mod.exports;

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('PASS  ' + msg); }
  else { fail++; console.log('FAIL  ' + msg); }
}

function makeHw() {
  const trace = [];
  return {
    trace,
    onPortWrite() {}, readPort(p, v) { return v; }, service() {}, syncAll() {},
    uartTrace(unit, level, t) { trace.push({ unit, level, t }); }
  };
}

function pumpTo(vm, ms) {
  let guard = 0;
  while (vm.vtime < ms && !vm.done && !vm.error && guard++ < 5000) vm.pump(4000, 0.05);
}

/* ---------- 1. 语句时间：1 µs 级，不再全是 50 µs 的整数倍 ---------- */
{
  const vm = new C51.VM([
    'void main() {',
    '  unsigned char i;',
    '  for (i = 0; i < 80; i++) { P1 = i; }',
    '  while (1) { }',
    '}'
  ].join('\n'), makeHw(), null, 'stc12c5a60s2');
  const vals = [];
  for (let i = 0; i < 160; i++) {
    vm.pump(1, 1);
    if (vm.vtime > 0) vals.push(vm.vtime);
  }
  const offGrid = vals.filter(function (t) {
    const us = t * 1000;
    return Math.abs(us - Math.round(us)) < 1e-6 && Math.abs(us / 50 - Math.round(us / 50)) > 1e-9;
  });
  ok(offGrid.length > 0,
    '语句时间落到 1 µs 级，出现非 50 µs 整数倍的时刻（样本 ' + offGrid.slice(0, 3).join(', ') + '）');
  const avg = vals.length ? vals[vals.length - 1] * 1000 / vm.stepCount : 0;
  ok(avg > 2 && avg < 12, '平均每条语句约 5 µs，实际 ' + avg.toFixed(2) + ' µs');
}

/* ---------- 2. UART1 发送：0.3 ms 未完成，1.2 ms 后完成 ---------- */
{
  const hw = makeHw();
  const vm = new C51.VM([
    'void main() {',
    '  SCON = 0x50;',
    '  TMOD = 0x20;',
    '  TH1 = 0xFD;',
    '  TR1 = 1;',
    '  SBUF = 0x41;',
    '  while (1) { }',
    '}'
  ].join('\n'), hw, null, 'stc89c52rc');
  pumpTo(vm, 0.3);
  const early = { ti: !!(vm.sfr.SCON & 0x02), out: vm.serial };
  pumpTo(vm, 1.2);
  const late = { ti: !!(vm.sfr.SCON & 0x02), out: vm.serial };
  ok(early.ti === false && early.out === '',
    'UART1 一帧约 0.96 ms：0.3 ms 时 TI 仍为 0、串口还没输出');
  ok(late.ti === true && late.out === 'A',
    'UART1 1.2 ms 后 TI 置位并输出 A，实际 ' + JSON.stringify(late.out));
  const u1 = hw.trace.filter(function (e) { return e.unit === 'U1'; });
  ok(u1.length >= 5, 'UART1 发送记录到起始位/数据位/停止位边沿，实际 ' + u1.length + ' 条');
  ok(u1.length && u1[0].level === 0 && u1[u1.length - 1].level === 1,
    'UART1 帧从起始位 0 开始、停止位 1 结束');
  const span = u1.length ? u1[u1.length - 1].t - u1[0].t : 0;
  ok(span > 0.8 && span < 1.1, 'UART1 帧宽约 0.96 ms，实际 ' + span.toFixed(3) + ' ms');
}

/* ---------- 3. UART1 接收：一帧时间后才置 RI ---------- */
{
  const vm = new C51.VM([
    'unsigned char got;',
    'void main() {',
    '  SCON = 0x50;',
    '  TMOD = 0x20;',
    '  TH1 = 0xFD;',
    '  TR1 = 1;',
    '  while (1) { got = SBUF; }',
    '}'
  ].join('\n'), makeHw(), null, 'stc89c52rc');
  pumpTo(vm, 0.1);
  vm.receive(0x42);
  pumpTo(vm, 0.4);
  const early = !!(vm.sfr.SCON & 0x01);
  pumpTo(vm, 1.3);
  const late = !!(vm.sfr.SCON & 0x01);
  ok(early === false, 'UART1 接收 0.4 ms 时 RI 仍为 0');
  ok(late === true, 'UART1 接收 1.3 ms 后 RI 置位');
}

/* ---------- 4. UART2 发送也记录逐位波形 ---------- */
{
  const hw = makeHw();
  const vm = new C51.VM([
    'void main() {',
    '  S2CON = 0x50; T2H = 0xFF; T2L = 0x00; AUXR = 0x14;',
    '  S2BUF = 0x41;',
    '  while (1) { }',
    '}'
  ].join('\n'), hw, null, 'stc15f2k60s2');
  pumpTo(vm, 0.3);
  const early = { ti: !!(vm.sfr.S2CON & 0x02), out: vm.serial2 };
  pumpTo(vm, 1.2);
  const late = { ti: !!(vm.sfr.S2CON & 0x02), out: vm.serial2 };
  ok(early.ti === false && early.out === '',
    'UART2 一帧约 0.85 ms：0.3 ms 时 S2TI 仍为 0、串口还没输出');
  ok(late.ti === true && late.out === 'A',
    'UART2 1.2 ms 后 S2TI 置位并输出 A，实际 ' + JSON.stringify(late.out));
  const u2 = hw.trace.filter(function (e) { return e.unit === 'U2'; });
  ok(u2.length >= 5, 'UART2 发送记录到逐位边沿，实际 ' + u2.length + ' 条');
  const span = u2.length ? u2[u2.length - 1].t - u2[0].t : 0;
  ok(span > 0.7 && span < 0.95, 'UART2 帧宽约 0.85 ms，实际 ' + span.toFixed(3) + ' ms');
}

console.log('\n--- 时序内核：通过 ' + pass + ' 项，失败 ' + fail + ' 项 ---');
if (fail) process.exit(1);