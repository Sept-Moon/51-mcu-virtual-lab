/* 讲义里的 UART2 + SPI Flash 例程：直接跑源码，验证上电参数、查询、写入和掉电保持。 */
const fs = require('fs');
const path = require('path');

global.window = {};
require('./src/lessons.js');

const C51 = (() => {
  const mod = { exports: {} };
  new Function('module', 'exports', 'window', 'self', fs.readFileSync(path.join(__dirname, 'src/vm.js'), 'utf8'))(mod, mod.exports, {}, {});
  return mod.exports;
})();
const C51HW = (() => {
  const mod = { exports: {} };
  new Function('module', 'exports', 'window', 'self', fs.readFileSync(path.join(__dirname, 'src/hw.js'), 'utf8'))(mod, mod.exports, {}, {});
  return mod.exports;
})();

let passed = 0;
let failed = 0;
function ok(cond, msg) {
  if (cond) { passed++; console.log('  PASS  ' + msg); }
  else { failed++; console.log('  FAIL  ' + msg); }
}
function pump(vm, ms) {
  const target = vm.vtime + ms;
  let guard = 0;
  while (vm.vtime < target && !vm.error && guard++ < 1000) vm.pump(20000, 5);
}
function boot(hw) {
  const vm = new C51.VM(lesson.code, hw, null, 'stc15f2k60s2');
  pump(vm, 6);        /* UART2 按 11719 bps 发 4 字节约 3.4 ms */
  return vm;
}
function bootCode(code, hw, ms) {
  const vm = new C51.VM(code, hw, null, 'stc15f2k60s2');
  pump(vm, ms || 30);
  return vm;
}
function bootChip(code, hw, chip, ms) {
  const vm = new C51.VM(code, hw, null, chip);
  pump(vm, ms || 30);
  return vm;
}

const lesson = window.LESSONS.filter(x => x.id === 'uart2-spi-param')[0];
ok(!!lesson, '讲义里存在 uart2-spi-param');
ok(!!lesson && /S2CON\s*=\s*0x50/.test(lesson.code), '例程配置 S2CON=0x50');
ok(!!lesson && /SPCTL\s*=\s*0xD0/.test(lesson.code), '例程配置 SPCTL=0xD0');
ok(!!lesson && /FlashRead\s*\(/.test(lesson.code) && /FlashWrite\s*\(/.test(lesson.code), '例程包含 FlashRead / FlashWrite');
ok(!!lesson && (lesson.code.match(/SpiXfer\(0x00\);/g) || []).length >= 2, '24 位地址高字节 0x00 至少出现两次');

const hw = C51HW.createHardware();
hw.spiClear();
let vm = boot(hw);
ok(!vm.error, '上电无运行错误' + (vm.error ? '：' + vm.error : ''));
ok(vm.serial2 === 'R=0\r\n', '上电输出 R=0，实际 ' + JSON.stringify(vm.serial2));
ok(hw.spiFlashHex(0, 1) === '00', '默认参数 0 写入 Flash 首字节，实际 ' + hw.spiFlashHex(0, 1));
ok(vm.globals.param === 0, '上电参数为 0，实际 ' + vm.globals.param);

vm.receive2(0x3F); pump(vm, 8);
ok(vm.serial2 === 'R=0\r\nP=0\r\n', '发 ? 返回 P=0，实际 ' + JSON.stringify(vm.serial2));

vm.receive2(0x57); pump(vm, 8);
ok(vm.serial2.indexOf('W=1\r\n') >= 0, '发 W 返回 W=1，实际 ' + JSON.stringify(vm.serial2));
ok(hw.spiFlashHex(0, 1) === '01', '参数 1 写入 Flash 首字节，实际 ' + hw.spiFlashHex(0, 1));
ok(vm.globals.param === 1, '内存参数变为 1，实际 ' + vm.globals.param);

vm.receive2(0x41); pump(vm, 5);
ok(vm.serial2.endsWith('A'), '其他字节原样回显 A，实际 ' + JSON.stringify(vm.serial2));

vm.receive2(0x57); pump(vm, 8);
ok(vm.serial2.indexOf('W=2\r\n') >= 0, '第二次发 W 返回 W=2，实际 ' + JSON.stringify(vm.serial2));
ok(hw.spiFlashHex(0, 1) === '02', '参数 2 写入 Flash 首字节，实际 ' + hw.spiFlashHex(0, 1));

const hw2 = C51HW.createHardware();
vm = boot(hw2);
ok(!vm.error, '重新上电无运行错误' + (vm.error ? '：' + vm.error : ''));
ok(vm.serial2 === 'R=2\r\n', '重新上电读出 R=2，实际 ' + JSON.stringify(vm.serial2));
ok(vm.globals.param === 2, '重新上电参数保持 2，实际 ' + vm.globals.param);
ok(hw2.spiFlashHex(0, 1) === '02', '重新上电 Flash 首字节仍是 02，实际 ' + hw2.spiFlashHex(0, 1));

const pwmLesson = window.LESSONS.filter(x => x.id === 'softpwm16-irq')[0];
ok(!!pwmLesson, '讲义里存在 softpwm16-irq');
ok(!!pwmLesson && /interrupt\s+7/.test(pwmLesson.code), '软件 PWM 例程使用 PCA 中断 7');
ok(!!pwmLesson && /CCAPM0\s*=\s*0x4D/.test(pwmLesson.code), '例程配置 ECOM+MAT+TOG+ECCF');
ok(!!pwmLesson && /PWM_PERIOD\s+0x4000/.test(pwmLesson.code)
  && /PWM_HIGH\s+0x1000/.test(pwmLesson.code), '例程周期 0x4000、高电平 0x1000');

let pwmVm = bootCode(pwmLesson.code, C51HW.createHardware(), 30);
ok(!pwmVm.error, '软件 PWM 例程无运行错误' + (pwmVm.error ? '：' + pwmVm.error : ''));
const pwmSnap = pwmVm.softwarePwmSnapshot();
ok(pwmSnap && pwmSnap.measured, '板级快照从边沿测出软件 PWM，边沿数 ' + (pwmSnap ? pwmSnap.edgeCount : 0));
ok(pwmSnap && pwmSnap.period === 0x4000,
  '实测周期 0x4000，实际 0x' + (pwmSnap ? pwmSnap.period.toString(16).toUpperCase() : '-'));
ok(pwmSnap && Math.abs(pwmSnap.duty - 0.25) < 1e-9,
  '实测占空比 25%，实际 ' + (pwmSnap ? (pwmSnap.duty * 100).toFixed(1) : '-') + '%');
ok(pwmSnap && Math.abs(pwmSnap.hz - 6000000 / 2 / 0x4000) < 0.5,
  '实测频率约 183.1Hz，实际 ' + (pwmSnap ? pwmSnap.hz.toFixed(1) : '-') + 'Hz');

const pwm50Code = pwmLesson.code.replace('#define PWM_HIGH   0x1000', '#define PWM_HIGH   0x2000');
const pwm50Vm = bootCode(pwm50Code, C51HW.createHardware(), 30);
const pwm50Snap = pwm50Vm.softwarePwmSnapshot();
ok(!pwm50Vm.error && pwm50Snap && Math.abs(pwm50Snap.duty - 0.5) < 1e-9
  && pwm50Snap.period === 0x4000,
  '改 PWM_HIGH=0x2000 后占空比 50%、周期不变，实际 '
  + (pwm50Snap ? (pwm50Snap.duty * 100).toFixed(1) + '%/0x' + pwm50Snap.period.toString(16) : '-'));

const capLesson = window.LESSONS.filter(x => x.id === 'pca-capture-width')[0];
ok(!!capLesson, '讲义里存在 pca-capture-width');
ok(!!capLesson && /interrupt\s+7/.test(capLesson.code), 'PCA 捕获例程使用中断 7');
ok(!!capLesson && /CCAPM0\s*=\s*0x31/.test(capLesson.code), '例程配置 CAPP+CAPN+ECCF');
ok(!!capLesson && /P_SW1/.test(capLesson.code) && /INT_CLKO/.test(capLesson.code)
  && /P3\s*&\s*0x20/.test(capLesson.code), '例程把 CCP0 切到 P3.5 并打开 T0CLKO');

const capVm = bootCode(capLesson.code, C51HW.createHardware(), 30);
ok(!capVm.error, 'PCA 捕获例程无运行错误' + (capVm.error ? '：' + capVm.error : ''));
ok(capVm.pcaPins()[0] === 'P3.5', 'CCP0 已切到 P3.5，实际 ' + capVm.pcaPins()[0]);
ok(capVm.globals.edges >= 20, '捕获中断累计边沿数，实际 ' + capVm.globals.edges);
ok(capVm.globals.highCnt >= 250 && capVm.globals.highCnt <= 270,
  '高电平约 0x0100（12 MHz 理论 256），实际 ' + capVm.globals.highCnt);
ok(capVm.globals.periodCnt >= 500 && capVm.globals.periodCnt <= 530
  && capVm.globals.periodCnt > capVm.globals.highCnt,
  '完整周期约 0x0200（12 MHz 理论 512），实际 ' + capVm.globals.periodCnt);
const capSnap = capVm.pcaSnapshot()[0];
ok(capSnap && capSnap.capture === true && capSnap.pin === 'P3.5',
  '板级快照识别 P3.5 捕获模式，实际 ' + JSON.stringify(capSnap && { pin: capSnap.pin, capture: capSnap.capture }));

const u9Lesson = window.LESSONS.filter(x => x.id === 'uart2-9bit-address')[0];
ok(!!u9Lesson, '讲义里存在 uart2-9bit-address');
ok(!!u9Lesson && /S2CON\s*=\s*0xB0/.test(u9Lesson.code), '例程配置 9 位 + REN + SM2');
ok(!!u9Lesson && /S2CON\s*&\s*0x04/.test(u9Lesson.code)
  && /S2CON\s*&=\s*~0x20/.test(u9Lesson.code)
  && /S2CON\s*\|=\s*0x20/.test(u9Lesson.code), '例程用掩码读写 RB8 / SM2');
ok(!!u9Lesson && /bit\s+selected/.test(u9Lesson.code), '例程用 bit selected 记录本机是否被选中');

const u9Vm = bootCode(u9Lesson.code, C51HW.createHardware(), 5);
ok(!u9Vm.error, 'UART2 9 位例程无运行错误' + (u9Vm.error ? '：' + u9Vm.error : ''));
ok(u9Vm.serial2 === 'R\r\n', '上电先输出 R，实际 ' + JSON.stringify(u9Vm.serial2));
ok(u9Vm.uart2BitMode() === 9, 'S2CON=0xB0 进入 9 位帧，实际 ' + u9Vm.uart2BitMode());
ok((u9Vm.sfr.S2CON & 0x20) !== 0 && !u9Vm.globals.selected,
  '上电 SM2=1 且未选中本机');

const beforeAddr = u9Vm.serial2;
u9Vm.receive2(0x41, 0); pump(u9Vm, 6);
ok(u9Vm.serial2 === beforeAddr, '地址匹配前的数据帧被硬件丢弃，实际 ' + JSON.stringify(u9Vm.serial2));

u9Vm.receive2(0x32, 1); pump(u9Vm, 6);
ok(u9Vm.serial2.endsWith('OK\r\n') && (u9Vm.sfr.S2CON & 0x20) === 0
  && !!u9Vm.globals.selected, '地址 0x32 命中后回 OK 并清 SM2，实际 ' + JSON.stringify(u9Vm.serial2));

u9Vm.receive2(0x41, 0); pump(u9Vm, 6);
ok(u9Vm.serial2.endsWith('DA\r\n'), '命中后数据帧 A 回显 DA，实际 ' + JSON.stringify(u9Vm.serial2));

u9Vm.receive2(0x33, 1); pump(u9Vm, 6);
ok(u9Vm.serial2.endsWith('NO\r\n') && (u9Vm.sfr.S2CON & 0x20) !== 0
  && !u9Vm.globals.selected, '地址 0x33 不命中后回 NO 并恢复 SM2，实际 ' + JSON.stringify(u9Vm.serial2));

const beforeMissData = u9Vm.serial2;
u9Vm.receive2(0x42, 0); pump(u9Vm, 6);
ok(u9Vm.serial2 === beforeMissData, '地址不命中后的数据帧继续被硬件丢弃，实际 ' + JSON.stringify(u9Vm.serial2));

u9Vm.receive2(0x32, 1); pump(u9Vm, 6);
u9Vm.receive2(0x43, 0); pump(u9Vm, 6);
ok(u9Vm.serial2.endsWith('OK\r\nDC\r\n'), '重新命中 0x32 后数据帧 C 回显 DC，实际 ' + JSON.stringify(u9Vm.serial2));
ok(u9Vm.serial2LastRxFrame && u9Vm.serial2LastRxFrame.byte === 0x43
  && u9Vm.serial2LastRxFrame.bit8 === 0 && u9Vm.serial2LastRxFrame.mode === 9,
  '最后一次接收记录为 9 位数据帧，实际 ' + JSON.stringify(u9Vm.serial2LastRxFrame));

const u20Lesson = window.LESSONS.filter(x => x.id === 'pca-compare-timer')[0];
ok(!!u20Lesson, '讲义里存在 pca-compare-timer');
ok(!!u20Lesson && /CCAPM0\s*=\s*0x49/.test(u20Lesson.code), '例程配置 ECOM+MAT+ECCF');
ok(!!u20Lesson && /CMOD\s*=\s*0x02/.test(u20Lesson.code), '例程选 SYSclk/2 的 PCA 时钟');
ok(!!u20Lesson && /#define\s+PERIOD\s+0xEA60/.test(u20Lesson.code), '例程周期 0xEA60 = 60000 计数');
ok(!!u20Lesson && /interrupt\s+7/.test(u20Lesson.code), '例程使用 PCA 中断 7');
ok(!!u20Lesson && /next\s*\+=\s*PERIOD/.test(u20Lesson.code)
  && /CCAP0L\s*=\s*next/.test(u20Lesson.code)
  && /CCAP0H\s*=\s*next\s*>>\s*8/.test(u20Lesson.code), 'ISR 先写低字节再写高字节重装比较值');
ok(!!u20Lesson && /CCF0\s*=\s*0/.test(u20Lesson.code), 'ISR 软件清 CCF0');

const u20Vm = bootCode(u20Lesson.code, C51HW.createHardware(), 5);
ok(!u20Vm.error, 'PCA 比较例程无运行错误' + (u20Vm.error ? '：' + u20Vm.error : ''));
ok(u20Vm.globals.total === 0 && u20Vm.rawPin('P2.0') === 1,
  '上电 5ms 内还没有比较中断，实际 total=' + u20Vm.globals.total + ' P2.0=' + u20Vm.rawPin('P2.0'));
ok(u20Vm.sfr.CCAP0H === 0xEA && u20Vm.sfr.CCAP0L === 0x60,
  '首个比较值为 0xEA60，实际 0x' + u20Vm.sfr.CCAP0H.toString(16) + u20Vm.sfr.CCAP0L.toString(16));

pump(u20Vm, 500);
ok(u20Vm.globals.total >= 48 && u20Vm.globals.total <= 52
  && u20Vm.globals.ticks === 0 && u20Vm.rawPin('P2.0') === 0,
  '约 500 ms 累计 50 次中断并翻转 P2.0，实际 total=' + u20Vm.globals.total
  + ' ticks=' + u20Vm.globals.ticks + ' P2.0=' + u20Vm.rawPin('P2.0'));

pump(u20Vm, 600);
ok(u20Vm.globals.total >= 100 && u20Vm.globals.total <= 120
  && u20Vm.rawPin('P2.0') === 1,
  '约 1.1 s 累计约 110 次中断并再次翻转，实际 total=' + u20Vm.globals.total
  + ' P2.0=' + u20Vm.rawPin('P2.0'));
ok((u20Vm.sfr.CCON & 0x01) === 0, '每次 ISR 清 CCF0 后没有残留中断标志');
const u20Snap = u20Vm.pcaSnapshot()[0];
ok(u20Snap && u20Snap.compare === true && u20Snap.capture === false
  && u20Snap.pin === 'P1.1',
  '板级快照识别为 P1.1 比较模式，实际 ' + JSON.stringify(u20Snap && {
    pin: u20Snap.pin, compare: u20Snap.compare, capture: u20Snap.capture
  }));

const u21Lesson = window.LESSONS.filter(x => x.id === 'spi-master-wcol')[0];
ok(!!u21Lesson, '讲义里存在 spi-master-wcol');
ok(!!u21Lesson && /SPCTL\s*=\s*0xD3/.test(u21Lesson.code), '例程把 SPI 时钟放到 /32 的 375 kHz');
ok(!!u21Lesson && /SPDAT\s*=\s*0x9F/.test(u21Lesson.code)
  && /SPDAT\s*=\s*0x00/.test(u21Lesson.code), '例程连续写两次 SPDAT 制造写冲突');
ok(!!u21Lesson && /SPSTAT\s*&\s*WCOL/.test(u21Lesson.code), '例程读取 WCOL 判断是否碰撞');
ok(!!u21Lesson && /SPSTAT\s*=\s*SPIF\s*\|\s*WCOL/.test(u21Lesson.code), '例程写 1 清 SPIF/WCOL');
ok(!!u21Lesson && /0x9F/.test(u21Lesson.code), '例程用 JEDEC ID 0x9F 作为当前传输');

const u21Hw = C51HW.createHardware();
const u21Vm = bootCode(u21Lesson.code, u21Hw, 5);
ok(!u21Vm.error, 'SPI WCOL 例程无运行错误' + (u21Vm.error ? '：' + u21Vm.error : ''));
ok(u21Vm.spiByteTicks() >= 4, '慢时钟下 8 位传输跨多个语句节拍，实际 ' + u21Vm.spiByteTicks() + ' 拍');
ok(u21Vm.globals.wcol === 1, '传输中再写 SPDAT 后 WCOL=1，实际 ' + u21Vm.globals.wcol);
ok(u21Vm.globals.cleared === 0, '写 SPSTAT=0xC0 后 WCOL 清 0，实际 ' + u21Vm.globals.cleared);
ok(u21Vm.globals.first === 0xFF, '当前 0x9F 继续发完，第一次读回 0xFF，实际 0x'
  + Number(u21Vm.globals.first || 0).toString(16).toUpperCase());
ok(u21Vm.globals.second === 0xEF, '清标志后下一字节读回 EF，实际 0x'
  + Number(u21Vm.globals.second || 0).toString(16).toUpperCase());
ok(u21Hw.spi.transfers === 2 && u21Vm.spi.transfers === 2,
  '碰撞字节被丢弃，只发生 2 次真实交换，实际 ' + u21Hw.spi.transfers);
ok(u21Vm.sfr.SPSTAT === 0x80, '第二次传输完成后只剩 SPIF，实际 0x'
  + u21Vm.sfr.SPSTAT.toString(16).toUpperCase());

const u22Lesson = window.LESSONS.filter(x => x.id === 'uart2-parity')[0];
ok(!!u22Lesson, '讲义里存在 uart2-parity');
ok(!!u22Lesson && /S2CON\s*=\s*0x90/.test(u22Lesson.code), '例程配置 9 位 + REN，SM2=0');
ok(!!u22Lesson && /unsigned char\s+Parity\s*\(/.test(u22Lesson.code)
  && /p\s*\^=\s*\(b\s*&\s*0x01\)/.test(u22Lesson.code), '例程用逐位异或计算偶校验位');
ok(!!u22Lesson && /S2CON\s*\|=\s*0x08/.test(u22Lesson.code)
  && /S2CON\s*&=\s*~0x08/.test(u22Lesson.code), '例程用掩码写 S2TB8');
ok(!!u22Lesson && /S2CON\s*&\s*0x04/.test(u22Lesson.code), '例程用掩码读 S2RB8');

const u22Vm = bootCode(u22Lesson.code, C51HW.createHardware(), 5);
ok(!u22Vm.error, 'UART2 奇偶校验例程无运行错误' + (u22Vm.error ? '：' + u22Vm.error : ''));
ok(u22Vm.serial2 === 'R\r\n', '上电先输出 R，实际 ' + JSON.stringify(u22Vm.serial2));
ok(u22Vm.uart2BitMode() === 9, 'S2CON=0x90 进入 9 位帧，实际 ' + u22Vm.uart2BitMode());
ok((u22Vm.sfr.S2CON & 0x20) === 0, 'SM2=0 时所有 9 位帧都进 S2BUF');

u22Vm.receive2(0x55, 0); pump(u22Vm, 8);
ok(u22Vm.serial2.endsWith('DU\r\n') && u22Vm.globals.okCount === 1
  && u22Vm.globals.errCount === 0,
  '0x55 的偶校验位为 0，合法帧回 DU，实际 ' + JSON.stringify(u22Vm.serial2));

u22Vm.receive2(0x55, 1); pump(u22Vm, 8);
ok(u22Vm.serial2.endsWith('EU\r\n') && u22Vm.globals.okCount === 1
  && u22Vm.globals.errCount === 1 && (u22Vm.sfr.S2CON & 0x04) !== 0,
  '同一字节第 9 位翻成 1 后判为错误帧回 EU，实际 ' + JSON.stringify(u22Vm.serial2));

u22Vm.receive2(0x01, 1); pump(u22Vm, 8);
ok(u22Vm.serial2.endsWith('D\u0001\r\n') && u22Vm.globals.okCount === 2
  && u22Vm.globals.errCount === 1,
  '0x01 的偶校验位为 1，合法帧回 D + 数据，实际 ' + JSON.stringify(u22Vm.serial2));
ok((u22Vm.sfr.S2CON & 0x01) === 0, '每次处理完都清 S2RI，接收没有被锁死');
ok(u22Vm.serial2LastRxFrame && u22Vm.serial2LastRxFrame.byte === 0x01
  && u22Vm.serial2LastRxFrame.bit8 === 1 && u22Vm.serial2LastRxFrame.mode === 9,
  '最后一帧记录为 9 位、第 9 位 1，实际 ' + JSON.stringify(u22Vm.serial2LastRxFrame));

/* STC12 三讲：讲义结构 + 真实寄存器语义 */
const s23 = window.LESSONS.filter(x => x.id === 'stc12-adc')[0];
ok(!!s23 && s23.chipId === 'stc12c5a60s2', '讲义里存在 stc12-adc，芯片为 STC12C5A60S2');
ok(!!s23 && /P1ASF\s*=\s*0x01/.test(s23.code), '第 23 讲把 P1.0 配成模拟输入');
ok(!!s23 && /ADC_CONTR\s*\|=\s*0x08/.test(s23.code)
  && /ADC_CONTR\s*&\s*0x10/.test(s23.code), '第 23 讲启动转换并轮询 ADC_FLAG');
ok(!!s23 && /ADC_CONTR\s*&=\s*~0x10/.test(s23.code), '第 23 讲转换后清 ADC_FLAG');
if (s23) {
  const hw23 = C51HW.createHardware();
  const v23 = bootChip(s23.code, hw23, 'stc12c5a60s2', 8);
  ok(!v23.error, '第 23 讲例程无运行错误' + (v23.error ? '：' + v23.error : ''));
  ok(v23.ports.P2 === 0xFF, '输入 0 时 8 灯全灭，实际 P2=0x' + v23.ports.P2.toString(16).toUpperCase());
  hw23.setAdc(0, 640); pump(v23, 8);
  ok(v23.sfr.ADC_RES === 160 && v23.ports.P2 === 0xE0,
    '输入 640 → ADC_RES=160、P2=0xE0，实际 ' + v23.sfr.ADC_RES + ' / 0x' + v23.ports.P2.toString(16).toUpperCase());
  hw23.setAdc(0, 512); pump(v23, 8);
  ok(v23.ports.P2 === 0xF0, '输入 512 → P2=0xF0（亮 4 颗），实际 0x' + v23.ports.P2.toString(16).toUpperCase());
  hw23.setAdc(0, 1023); pump(v23, 8);
  ok(v23.ports.P2 === 0x80, '满量程 1023 → P2=0x80（只亮 D8），实际 0x' + v23.ports.P2.toString(16).toUpperCase());
}

const s24 = window.LESSONS.filter(x => x.id === 'stc12-pca-pwm')[0];
ok(!!s24 && s24.chipId === 'stc12c5a60s2', '讲义里存在 stc12-pca-pwm，芯片为 STC12C5A60S2');
ok(!!s24 && /CMOD\s*=\s*0x08/.test(s24.code) && /CCAPM0\s*=\s*0x42/.test(s24.code)
  && /CR\s*=\s*1/.test(s24.code), '第 24 讲配置 CMOD/CCAPM0/CR');
ok(!!s24 && /CCAP0L\s*=\s*d/.test(s24.code) && /CCAP0H\s*=\s*d/.test(s24.code),
  '第 24 讲同时写 CCAP0L 与 CCAP0H');
if (s24) {
  const hw24 = C51HW.createHardware();
  const v24 = bootChip(s24.code, hw24, 'stc12c5a60s2', 120);
  ok(!v24.error, '第 24 讲例程无运行错误' + (v24.error ? '：' + v24.error : ''));
  const p24 = hw24.pwm[0];
  ok(!!p24 && p24.on && p24.pin === 'P1.3', 'PWM 输出在 P1.3，实际 ' + (p24 && p24.pin));
  ok(!!p24 && p24.bits === 9, 'CCP0 工作在 9 位 PWM，实际 ' + (p24 && p24.bits) + ' 位');
  ok(!!p24 && Math.abs(p24.hz - 46875) < 1, 'PWM 频率 46875 Hz，实际 ' + (p24 && p24.hz));
  const d1 = p24 ? p24.duty : 0;
  pump(v24, 240);
  const d2 = p24 ? p24.duty : 0;
  ok(Math.abs(d1 - d2) > 0.05, '占空比在呼吸变化，两次采样 ' + d1.toFixed(3) + ' → ' + d2.toFixed(3));
}

const s25 = window.LESSONS.filter(x => x.id === 'stc12-uart2-brt')[0];
ok(!!s25 && s25.chipId === 'stc12c5a60s2', '讲义里存在 stc12-uart2-brt，芯片为 STC12C5A60S2');
ok(!!s25 && /S2CON\s*=\s*0x50/.test(s25.code) && /BRT\s*=\s*0xD9/.test(s25.code)
  && /AUXR\s*=\s*0x14/.test(s25.code), '第 25 讲配置 S2CON=0x50、BRT=0xD9、AUXR=0x14');
ok(!!s25 && /interrupt\s+8/.test(s25.code) && /IE2\s*=\s*0x01/.test(s25.code),
  '第 25 讲使用中断 8 且整字节写 IE2');
if (s25) {
  const hw25 = C51HW.createHardware();
  const v25 = bootChip(s25.code, hw25, 'stc12c5a60s2', 20);
  ok(!v25.error, '第 25 讲例程无运行错误' + (v25.error ? '：' + v25.error : ''));
  ok(v25.serial2.indexOf('UART2 BRT 9615') >= 0, 'UART2 打印启动行，实际 ' + JSON.stringify(v25.serial2));
  ok(Math.abs(v25.serial2Baud() - 9615.38) < 1, 'BRT 波特率 9615 bps，实际 ' + v25.serial2Baud().toFixed(2));
  v25.receive2(0x41); pump(v25, 6);
  ok(v25.serial2.indexOf('[A]') >= 0, '收到 0x41 回显 [A]，实际 ' + JSON.stringify(v25.serial2));
  v25.receive2(0x5A); pump(v25, 6);
  ok(v25.serial2.indexOf('[Z]') >= 0, '第二帧 0x5A 回显 [Z]，实际 ' + JSON.stringify(v25.serial2));
}

/* STC12 新增四讲：SPI / LVD / PCA 比较 / 时钟输出 + FE */
const s26 = window.LESSONS.filter(x => x.id === 'stc12-spi-master')[0];
ok(!!s26 && s26.chipId === 'stc12c5a60s2', '讲义里存在 stc12-spi-master，芯片为 STC12C5A60S2');
ok(!!s26 && /SPCTL\s*=\s*0xD0/.test(s26.code) && /SPSTAT\s*=\s*0xC0/.test(s26.code),
  '第 26 讲配置 SPCTL=0xD0 并写 1 清 SPSTAT');
ok(!!s26 && /0x9F/.test(s26.code) && /SpiXfer\(0x00\)/.test(s26.code), '第 26 讲用 0x9F + 空字节读 JEDEC ID');
if (s26) {
  const hw26 = C51HW.createHardware();
  const v26 = bootChip(s26.code, hw26, 'stc12c5a60s2', 30);
  ok(!v26.error, '第 26 讲例程无运行错误' + (v26.error ? '：' + v26.error : ''));
  ok(v26.serial.indexOf('SPI MASTER') >= 0, 'SPI 打印启动行，实际 ' + JSON.stringify(v26.serial));
  ok(v26.serial.indexOf('ID EF 40 18') >= 0, '读回 JEDEC ID EF 40 18，实际 ' + JSON.stringify(v26.serial));
  ok(v26.spi.transfers >= 4, 'SPI 共交换 4 次以上，实际 ' + v26.spi.transfers);
  ok((v26.sfr.SPCTL & 0x50) === 0x50, 'SPEN 与 MSTR 都已置 1，实际 SPCTL=0x' + v26.sfr.SPCTL.toString(16).toUpperCase());
}

const s27 = window.LESSONS.filter(x => x.id === 'stc12-lvd-int')[0];
ok(!!s27 && s27.chipId === 'stc12c5a60s2', '讲义里存在 stc12-lvd-int，芯片为 STC12C5A60S2');
ok(!!s27 && /interrupt\s+6/.test(s27.code) && /ELVD\s*=\s*1/.test(s27.code),
  '第 27 讲使用中断 6 并打开 ELVD');
ok(!!s27 && /PCON\s*&=\s*~0x20/.test(s27.code) && /LVDF\s*=\s*0/.test(s27.code),
  '第 27 讲先清上电 LVDF，ISR 内再清 LVDF');
if (s27) {
  const v27 = bootChip(s27.code, C51HW.createHardware(), 'stc12c5a60s2', 20);
  ok(!v27.error, '第 27 讲例程无运行错误' + (v27.error ? '：' + v27.error : ''));
  ok(v27.serial.indexOf('LVD READY') >= 0, 'LVD 打印启动行，实际 ' + JSON.stringify(v27.serial));
  ok((v27.sfr.PCON & 0x20) === 0, '启动后 LVDF 已清，实际 PCON=0x' + v27.sfr.PCON.toString(16).toUpperCase());
  v27.setLvd(true); pump(v27, 8);
  ok(v27.serial.indexOf('LVD 1') >= 0 && v27.globals.lvdCnt === 1,
    '第一次注入进中断 6 并打印 LVD 1，实际 ' + JSON.stringify(v27.serial));
  ok((v27.sfr.PCON & 0x20) === 0, 'ISR 返回后 LVDF 保持 0，实际 PCON=0x' + v27.sfr.PCON.toString(16).toUpperCase());
  v27.setLvd(true); pump(v27, 8);
  ok(v27.serial.indexOf('LVD 2') >= 0 && v27.globals.lvdCnt === 2,
    '第二次注入继续进中断并打印 LVD 2，实际 ' + JSON.stringify(v27.serial));
}

const s28 = window.LESSONS.filter(x => x.id === 'stc12-pca-compare')[0];
ok(!!s28 && s28.chipId === 'stc12c5a60s2', '讲义里存在 stc12-pca-compare，芯片为 STC12C5A60S2');
ok(!!s28 && /CMOD\s*=\s*0x00/.test(s28.code) && /CCAPM0\s*=\s*0x31/.test(s28.code)
  && /interrupt\s+7/.test(s28.code), '第 28 讲配置 CMOD=0x00、CCAPM0=0x31 捕获、中断 7');
ok(!!s28 && /CCAPM0\s*=\s*0x31/.test(s28.code) && !/CCAPM0\s*=\s*0x49/.test(s28.code),
  '第 28 讲用捕获模式，不再把比较模式 0x49 当主例程');
if (s28) {
  const hw28 = C51HW.createHardware();
  const v28 = new C51.VM(s28.code, hw28, null, { chipId: 'stc12c5a60s2' });
  v28.setPcaSignal({ channel: 0, hz: 100, on: true });
  pump(v28, 140);
  ok(!v28.error, '第 28 讲例程无运行错误' + (v28.error ? '：' + v28.error : ''));
  ok(v28.serial.indexOf('PCA CAP') >= 0, 'PCA 打印捕获启动行，实际 ' + JSON.stringify(v28.serial));
  ok(v28.serial.indexOf('H 05000') >= 0 && v28.serial.indexOf('P 10000') >= 0,
    '串口打印高电平 5000、周期 10000，实际 ' + JSON.stringify(v28.serial));
  ok(Math.abs(v28.pcaClockHz() - 1e6) < 1, 'PCA 时钟 1 MHz，实际 ' + v28.pcaClockHz());
  ok(v28.globals.edges >= 20, '140 ms 内捕获到至少 20 个边沿，实际 ' + v28.globals.edges);
  ok(v28.globals.highCnt === 5000 && v28.globals.periodCnt === 10000,
    '实测高电平 5000、周期 10000，实际 ' + v28.globals.highCnt + ' / ' + v28.globals.periodCnt);
  const s28snap = v28.pcaSnapshot()[0];
  ok(s28snap && s28snap.capture === true && s28snap.compare === false && s28snap.pin === 'P1.3',
    '板级快照识别 P1.3 捕获模式，实际 ' + JSON.stringify(s28snap && { pin: s28snap.pin, capture: s28snap.capture }));
  const sig28 = v28.pcaSignalInfo();
  ok(sig28 && sig28.on && sig28.pin === 'P1.3' && sig28.hz === 100,
    '波形源接在 P1.3、100 Hz，实际 ' + JSON.stringify(sig28));
  const e28 = v28.globals.edges;
  v28.setPcaSignal({ channel: 0, hz: 100, on: true });
  pump(v28, 30);
  ok(v28.globals.edges > e28, '重复写入同一波形设置不会把定时事件清掉，实际 '
    + e28 + '→' + v28.globals.edges);

  const v28off = bootChip(s28.code, C51HW.createHardware(), 'stc12c5a60s2', 40);
  ok(!v28off.error && v28off.globals.edges === 0,
    '不打开波形源时捕获不到边沿（不会凭空造信号），实际 ' + v28off.globals.edges);
}

const s29 = window.LESSONS.filter(x => x.id === 'stc12-clkout-fe')[0];
ok(!!s29 && s29.chipId === 'stc12c5a60s2', '讲义里存在 stc12-clkout-fe，芯片为 STC12C5A60S2');
ok(!!s29 && /WAKE_CLKO\s*\|=\s*0x01/.test(s29.code) && /TH0\s*=\s*0x38/.test(s29.code),
  '第 29 讲打开 T0CLKO 并把 T0 初值设为 0x38');
ok(!!s29 && /PCON\s*\|=\s*0x40/.test(s29.code) && /if\s*\(FE\)/.test(s29.code),
  '第 29 讲置 SMOD0 并轮询 FE');
if (s29) {
  const v29 = bootChip(s29.code, C51HW.createHardware(), 'stc12c5a60s2', 20);
  ok(!v29.error, '第 29 讲例程无运行错误' + (v29.error ? '：' + v29.error : ''));
  ok(v29.serial.indexOf('CLK 2500') >= 0, '时钟输出例程打印 CLK 2500，实际 ' + JSON.stringify(v29.serial));
  const co29 = v29.clockOutInfo('T0');
  ok(co29 && co29.on && co29.pin === 'P3.4' && Math.abs(co29.hz - 2500) < 1,
    'T0 在 P3.4 输出 2500 Hz，实际 ' + JSON.stringify(co29));
  v29.receive(0x00, { fe: true }); pump(v29, 8);
  ok(v29.serial.indexOf('FE') >= 0, '注入错误帧后打印 FE，实际 ' + JSON.stringify(v29.serial));
  ok((v29.sfr.SCON & 0x80) === 0 && (v29.sfr.SCON & 0x01) === 0,
    'FE 与 RI 都已清 0，实际 SCON=0x' + v29.sfr.SCON.toString(16).toUpperCase());
}

const s30 = window.LESSONS.filter(x => x.id === 'stc8-spi-uart2')[0];
ok(!!s30 && s30.chipId === 'stc8a8k64s4a12', '讲义里存在 stc8-spi-uart2，芯片为 STC8A8K64S4A12');
ok(!!s30 && s30.code.indexOf('(P_SW1 & 0xF3) | 0x0C') >= 0, '第 30 讲用读-改-写把 P_SW1 的 bit3:2 置成 11');
ok(!!s30 && /S2CON\s*=\s*0x50/.test(s30.code) && /T2L\s*=\s*0xE6/.test(s30.code),
  '第 30 讲写 S2CON=0x50、T2 重装 0xFFE6');
if (s30) {
  const hw30 = C51HW.createHardware();
  if (hw30.spiClear) hw30.spiClear();
  const v30 = bootChip(s30.code, hw30, 'stc8a8k64s4a12', 60);
  ok(!v30.error, '第 30 讲例程无运行错误' + (v30.error ? '：' + v30.error : ''));
  ok(v30.serial2.indexOf('SPI+U2') >= 0, '串口2 打印启动行 SPI+U2，实际 ' + JSON.stringify(v30.serial2));
  ok(v30.serial2.indexOf('ID EF 40 18') >= 0, '串口2 打印 JEDEC ID EF 40 18，实际 ' + JSON.stringify(v30.serial2));
  const p30 = v30.spiPins();
  ok(!!p30 && p30.ss === 'P3.5' && p30.mosi === 'P3.4' && p30.miso === 'P3.3' && p30.sclk === 'P3.2',
    'P_SW1=11 时 SPI 走 P3.5/P3.4/P3.3/P3.2，实际 ' + JSON.stringify(p30));
  ok(Math.abs(v30.serial2Baud() - 115384.6) < 1, '串口2 波特率约 115385 bps，实际 ' + Math.round(v30.serial2Baud()));
  ok(v30.uart2Pins().join(',') === 'P1.0,P1.1', '串口2 仍在默认 P1.0/P1.1');
  ok(v30.spi && v30.spi.transfers === 4, 'SPI 共交换 4 次，实际 ' + (v30.spi ? v30.spi.transfers : 0));
  v30.receive2(0x41);
  pump(v30, 4);
  ok(v30.serial2.indexOf('[A]') >= 0, '串口2 收到 0x41 后回显 [A]，实际 ' + JSON.stringify(v30.serial2));
  ok(!(v30.sfr.S2CON & 0x01), '读走 S2BUF 后 S2RI 已清 0');
}

/* 第 31 讲：看门狗 + 片内 EEPROM */
const s31 = window.LESSONS.filter(x => x.id === 'stc8-wdt-eeprom')[0];
ok(!!s31 && s31.chipId === 'stc8a8k64s4a12', '讲义里存在 stc8-wdt-eeprom，芯片为 STC8A8K64S4A12');
ok(!!s31 && /WDT_CONTR\s*=\s*0x21/.test(s31.code) && /WDT_CONTR\s*=\s*0x31/.test(s31.code),
  '第 31 讲用 0x21 开狗（EN + PS=001）、0x31 喂狗');
ok(!!s31 && /IAP_TRIG\s*=\s*0x5A/.test(s31.code) && /IAP_TRIG\s*=\s*0xA5/.test(s31.code)
  && s31.code.indexOf('EepromErase(0x0000);') < s31.code.indexOf('EepromWrite(0x0000, n);'),
  '第 31 讲按 5A→A5 触发，擦页在写回之前');
if (s31) {
  const hw31 = C51HW.createHardware();
  const v31 = bootChip(s31.code, hw31, 'stc8a8k64s4a12', 60);
  ok(!v31.error, '第 31 讲例程无运行错误' + (v31.error ? '：' + v31.error : ''));
  ok(v31.serial.indexOf('BOOT') >= 0 && v31.serial.indexOf('CNT 01') >= 0,
    '第 31 讲打印 BOOT 与 CNT 01，实际 ' + JSON.stringify(v31.serial));
  const wd31 = v31.wdtInfo();
  ok(wd31.enabled && wd31.limitUs === 131072, '看门狗已开，PS=001 窗口 131072 µs');
  ok(v31.iap.mem[0] === 1, 'EEPROM 第 0 字节写入 01，实际 0x' + v31.iap.mem[0].toString(16));
  pump(v31, 200);
  ok(!v31.done && v31.wdt.count < v31.wdtLimitUs(), '50 ms 喂一次狗，200 ms 内不溢出');
}

/* 第 32 讲：片内比较器 */
const s32 = window.LESSONS.filter(x => x.id === 'stc8-comparator')[0];
ok(!!s32 && s32.chipId === 'stc8a8k64s4a12', '讲义里存在 stc8-comparator，芯片为 STC8A8K64S4A12');
ok(!!s32 && /CMPCR1\s*=\s*0x80\s*\|\s*0x20\s*\|\s*0x10\s*\|\s*0x08\s*\|\s*0x02/.test(s32.code)
  && /P_SW2\s*\|=\s*0x04/.test(s32.code), '第 32 讲开 CMPEN/PIE/NIE/CMPOE，并把 CMPO 切到 P4.1');
ok(!!s32 && /ADC_CONTR\s*=\s*0x00/.test(s32.code) && /interrupt\s+21/.test(s32.code),
  '第 32 讲把 CMP+ 指到 ADC 通道 0，中断函数写 interrupt 21');
if (s32) {
  const hw32 = C51HW.createHardware();
  hw32.setAdc(0, 0);
  const v32 = bootChip(s32.code, hw32, 'stc8a8k64s4a12', 40);
  ok(!v32.error, '第 32 讲例程无运行错误' + (v32.error ? '：' + v32.error : ''));
  ok(v32.serial.indexOf('CMP') >= 0 && v32.serial.indexOf('LO') >= 0,
    '上电先打印 CMP 与 LO，实际 ' + JSON.stringify(v32.serial));
  hw32.setAdc(0, 4095);
  pump(v32, 40);
  ok(v32.serial.indexOf('HI') >= 0, '通道 0 拉到 5.00 V 后打印 HI，实际 ' + JSON.stringify(v32.serial));
  ok(((v32.sfr.P4 >> 1) & 1) === 1, 'CMPO 从 P4.1 输出高电平');
  hw32.setAdc(0, 0);
  pump(v32, 40);
  ok(((v32.sfr.P4 >> 1) & 1) === 0, '拉回 0 V 后 P4.1 同步回落到低电平');
  ok(v32.cmpInfo().result === 0 && v32.sfr.CMPCR1 & 0x02, 'CMPRES=0 且 CMPOE 仍开着');
}

/* 讲义数据：字段完整、不再带题目，四颗芯片都有课 */
const missing = [];
window.LESSONS.forEach(ls => {
  ['id', 'title', 'chapter', 'goal', 'fileName', 'chipId', 'check'].forEach(k => {
    if (!ls[k]) missing.push(ls.id + ' 缺 ' + k);
  });
  if (!Array.isArray(ls.points) || ls.points.length < 3) missing.push(ls.id + ' 要点少于 3 条');
  if (typeof ls.code !== 'string' || !ls.code.trim()) missing.push(ls.id + ' 缺配套代码');
});
ok(missing.length === 0, window.LESSONS.length + ' 讲字段完整' + (missing.length ? '：' + missing.join('；') : ''));
ok(window.LESSONS.every(ls => !('quiz' in ls)), '讲义数据不再包含题目字段');

const lessonChips = Array.from(new Set(window.LESSONS.map(ls => ls.chipId)));
ok(lessonChips.length === 4, '讲义覆盖 4 颗芯片：' + lessonChips.join(' / '));

const titles = window.LESSONS.map(ls => ls.title);
ok(new Set(titles).size === titles.length, '讲义标题没有重复（' + titles.length + ' 讲）');

console.log('\n' + (failed ? '失败 ' + failed + ' 项' : '全部通过（' + passed + ' 项）'));
process.exit(failed ? 1 : 0);
