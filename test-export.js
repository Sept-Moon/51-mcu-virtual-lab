/* 校验 C51 / SDCC 导出包的结构，不依赖浏览器或 IDE 本体 */
const assert = require('assert');
const builder = require('./src/toolchain-export.js');

let pass = 0;
function ok(name, fn) {
  try {
    fn();
    pass += 1;
    console.log('PASS  ' + name);
  } catch (e) {
    console.log('FAIL  ' + name + ': ' + (e && e.message ? e.message : e));
    process.exitCode = 1;
  }
}

function generated(result, name) {
  const item = result.generated.find(x => x.name === name);
  assert.ok(item, '缺少生成文件：' + name);
  return item.content;
}

const project = {
  name: '电机/实验',
  files: [
    { path: 'main.c', content: '#include <REGX52.H>\nvoid main() {}\n' },
    { path: 'user/led.c', content: 'void led() {}\n' },
    { path: 'user/led.h', content: 'void led(void);\n' }
  ],
  groups: [
    { name: 'Source Group 1', files: ['main.c', 'user/led.c', 'user/led.h'] }
  ]
};

ok('工程名转成安全目录名', () => {
  assert.strictEqual(builder.safeBase('电机/实验'), '电机_实验');
  assert.strictEqual(builder.safeBase('   '), 'mcu-lab-project');
});

ok('C51 包包含 uvproj、说明和全部源码', () => {
  const result = builder.build(project, 'keil');
  assert.strictEqual(result.base, '电机_实验');
  assert.strictEqual(result.sources.length, 3);
  assert.deepStrictEqual(result.generated.map(x => x.name), ['电机_实验.uvproj', 'README-导入C51工程.md']);
  const xml = result.generated[0].content;
  assert.ok(xml.includes('<Project '));
  assert.ok(xml.includes('<TargetName>电机_实验</TargetName>'));
  assert.ok(xml.includes('<GroupName>Source Group 1</GroupName>'));
  assert.ok(xml.includes('<FilePath>main.c</FilePath>'));
  assert.ok(xml.includes('<FilePath>user\\led.c</FilePath>'));
  assert.ok(xml.includes('<CreateHexFile>1</CreateHexFile>'));
  assert.ok(xml.indexOf('<FilePath>README') < 0);
  assert.ok(result.generated[1].content.includes('STC89C52RC'));
  assert.ok(result.generated[1].content.includes('串口下载工具'));
  assert.ok(result.generated[1].content.includes('STARTUP.A51'));
});

ok('STC15 C51 按芯片生成器件、存储器和头文件', () => {
  const result = builder.build({ ...project, chipId: 'stc15f2k60s2' }, 'keil');
  assert.strictEqual(result.chip.id, 'stc15f2k60s2');
  assert.deepStrictEqual(result.generated.map(x => x.name), [
    '电机_实验.uvproj', 'include/REGX52.H', 'README-导入C51工程.md'
  ]);
  const xml = result.generated[0].content;
  assert.ok(xml.includes('<Device>STC15F2K60S2</Device>'));
  assert.ok(xml.includes('<Vendor>STC</Vendor>'));
  assert.ok(xml.includes('<Cpu>IRAM(0-0xFF) XRAM(0-0x6FF) IROM(0-0xEFFF) CLOCK(12000000)</Cpu>'));
  assert.ok(xml.includes('<RegisterFile>STC15F2K60S2.H</RegisterFile>'));
  assert.ok(xml.includes('<IncludePath>.\\include</IncludePath>'));
  assert.ok(xml.includes('<HadXRAM>1</HadXRAM>'));
  assert.ok(xml.includes('<RCB><Type>0</Type><StartAddress>0x0</StartAddress><Size>0xEFFF</Size></RCB>'));
  assert.ok(xml.includes('<XRAM><Type>0</Type><StartAddress>0x0</StartAddress><Size>0x6FF</Size></XRAM>'));
  assert.ok(result.generated[1].content.includes('#include <STC15.H>'));
  const readme = result.generated[2].content;
  assert.ok(readme.includes('STC15F2K60S2'));
  assert.ok(readme.includes('STC15.H'));
  assert.ok(readme.includes('目标 IDE 的器件支持包'));
  assert.ok(readme.includes('芯片头文件目录'));
  assert.ok(!readme.includes('STC-ISP'));
  assert.ok(!readme.includes('Keil'));
  assert.ok(readme.includes('REGX52.H'));
  assert.ok(readme.indexOf('默认器件是 `AT89C52`') < 0);
});

ok('STC8 C51 导出自带芯片头与 REGX52 垫片', () => {
  const result = builder.build({ ...project, chipId: 'stc8a8k64s4a12' }, 'keil');
  assert.strictEqual(result.chip.id, 'stc8a8k64s4a12');
  assert.deepStrictEqual(result.generated.map(x => x.name), [
    '电机_实验.uvproj', 'include/STC8A8K64S4A12.H', 'include/REGX52.H', 'README-导入C51工程.md'
  ]);
  const xml = result.generated[0].content;
  assert.ok(xml.includes('<Device>STC8A8K64S4A12</Device>'));
  assert.ok(xml.includes('<Vendor>STC</Vendor>'));
  assert.ok(xml.includes('<Cpu>IRAM(0-0xFF) XRAM(0-0x1FFF) IROM(0-0xFFFF) CLOCK(12000000)</Cpu>'));
  assert.ok(xml.includes('<RegisterFile>STC8A8K64S4A12.H</RegisterFile>'));
  assert.ok(xml.includes('<IncludePath>.\\include</IncludePath>'));
  assert.ok(xml.includes('<HadXRAM>1</HadXRAM>'));
  const header = result.generated[1].content;
  assert.ok(header.includes('#include <intrins.h>'));
  assert.ok(header.includes('sfr P4 = 0xC0;'));
  assert.ok(header.includes('sfr P7M0 = 0xE2;'));
  assert.ok(header.includes('sfr AUXR2 = 0x97;'));
  assert.ok(header.includes('sbit P40 = P4^0;'));
  assert.ok(header.includes('sbit P77 = P7^7;'));
  assert.ok(header.includes('sbit EA = IE^7;'));
  assert.ok(header.includes('#define T2R 0x10'));
  assert.ok(result.generated[2].content.includes('#include <STC8A8K64S4A12.H>'));
  const readme = result.generated[3].content;
  assert.ok(readme.includes('STC8A8K64S4A12.H'));
  assert.ok(readme.includes('包内已附带'));
  assert.ok(readme.indexOf('2.3.9 是 STC8A8K64S4A12 的可切换预览版') < 0);
});

ok('STC8 SDCC 导出生成 P4/P5/P6/P7 与扩展 SFR 头', () => {
  const result = builder.build({ ...project, chipId: 'stc8a8k64s4a12' }, 'sdcc');
  assert.strictEqual(result.chip.name, 'STC8A8K64S4A12');
  const header = generated(result, 'include/STC8A8K64S4A12.H');
  assert.ok(header.includes('#include <8051.h>'));
  assert.ok(header.includes('__sfr __at (0x8E) AUXR;'));
  assert.ok(header.includes('__sfr __at (0x97) AUXR2;'));
  assert.ok(header.includes('__sfr __at (0xC0) P4;'));
  assert.ok(header.includes('__sfr __at (0xF8) P7;'));
  assert.ok(header.includes('__sfr __at (0xEF) AUXINTIF;'));
  assert.ok(header.includes('__sbit __at (0xFF) P77;'));
  assert.ok(header.includes('__sbit __at (0xAE) ELVD;'));
  assert.ok(header.includes('#define T0L TL0'));
  const readme = generated(result, 'README-SDCC.md');
  assert.ok(readme.includes('目标芯片：`STC8A8K64S4A12`'));
  assert.ok(readme.includes('STC8 芯片头'));
  assert.ok(readme.includes('P4`～`P7'));
  assert.ok(readme.includes('AUXR2'));
  assert.ok(readme.includes('P00`～`P77'));
});

ok('STC15 SDCC 说明目标芯片与芯片头', () => {
  const result = builder.build({ ...project, chipId: 'stc15f2k60s2' }, 'sdcc');
  const readme = generated(result, 'README-SDCC.md');
  assert.strictEqual(result.chip.name, 'STC15F2K60S2');
  assert.ok(readme.includes('目标芯片：`STC15F2K60S2`'));
  assert.ok(readme.includes('60 KB Flash'));
  assert.ok(readme.includes('STC15F2K60S2.H'));
  assert.ok(readme.includes('芯片资料中的寄存器地址表'));
  assert.ok(!readme.includes('STC-ISP'));
  assert.ok(readme.includes('__sfr'));
});

ok('SDCC 按芯片生成 STC12/STC15 SFR 头', () => {
  const stc12 = builder.build({ ...project, chipId: 'stc12c5a60s2' }, 'sdcc');
  const h12 = generated(stc12, 'include/STC12C5A60S2.H');
  assert.ok(h12.includes('#include <8051.h>'));
  assert.ok(h12.includes('__sfr __at (0x8E) AUXR;'));
  assert.ok(h12.includes('__sfr __at (0xC0) P4;'));
  assert.ok(h12.includes('__sfr __at (0x9C) BRT;'));
  assert.ok(h12.includes('__sbit __at (0xC0) P40;'));
  assert.ok(h12.includes('__sbit __at (0xAE) ELVD;'));
  assert.ok(h12.includes('__sbit __at (0xD8) CCF0;'));
  assert.ok(generated(stc12, 'include/STC12.H').includes('#include <STC12C5A60S2.H>'));

  const stc15 = builder.build({ ...project, chipId: 'stc15f2k60s2' }, 'sdcc');
  const h15 = generated(stc15, 'include/STC15F2K60S2.H');
  assert.ok(h15.includes('#include <8051.h>'));
  assert.ok(h15.includes('__sfr __at (0x8E) AUXR;'));
  assert.ok(h15.includes('__sfr __at (0xC8) P5;'));
  assert.ok(h15.includes('__sfr __at (0xD6) T2H;'));
  assert.ok(h15.includes('__sfr __at (0xBA) P_SW2;'));
  assert.ok(h15.includes('#define P_SW1 AUXR1'));
  assert.ok(h15.includes('#define T3T4M T4T3M'));
  assert.ok(h15.includes('__sbit __at (0xCC) P54;'));
  assert.ok(h15.includes('__sbit __at (0xAE) ELVD;'));
  assert.ok(h15.includes('#define PWMC (*(unsigned int volatile __xdata *)0xFFF0)'));
  assert.ok(h15.includes('#define PWMCL (*(unsigned char volatile __xdata *)0xFFF1)'));
  assert.ok(h15.includes('#define PWM2T1 (*(unsigned int volatile __xdata *)0xFF00)'));
  assert.ok(h15.includes('#define PWM7CR (*(unsigned char volatile __xdata *)0xFF54)'));
  assert.ok(generated(stc15, 'include/STC15.H').includes('#include <STC15F2K60S2.H>'));
});

ok('未知 chipId 回退 STC89 默认导出', () => {
  const result = builder.build({ ...project, chipId: 'unknown-chip' }, 'keil');
  assert.strictEqual(result.chip.id, 'stc89c52rc');
  assert.ok(result.generated[0].content.includes('<Device>AT89C52</Device>'));
  assert.deepStrictEqual(result.generated.map(x => x.name), ['电机_实验.uvproj', 'README-导入C51工程.md']);
});

ok('SDCC 包包含 Makefile、兼容头和说明', () => {
  const result = builder.build(project, 'sdcc');
  assert.deepStrictEqual(result.generated.map(x => x.name), [
    'Makefile', 'include/REGX52.H', 'include/reg52.h', 'README-SDCC.md'
  ]);
  const makefile = result.generated[0].content;
  assert.ok(makefile.includes('SRCS = main.c user/led.c'));
  assert.ok(makefile.includes('\t$(SDCC) $(CFLAGS) -c $< -o $@'));
  assert.ok(makefile.includes('$(PACKIHX) $< > $@'));
  assert.ok(result.generated[1].content.includes('#include <8051.h>'));
  assert.ok(result.generated[2].content.includes('#include <8051.h>'));
  assert.ok(result.generated[3].content.includes('__sfr'));
  assert.ok(result.generated[3].content.includes('__sbit'));
});

ok('SDCC 包自动转换 C51 关键字，C51 包保留原源码', () => {
  const source = [
    '#include <REGX52.H>',
    'sfr AUXR = 0x8E;',
    'sbit LED = P1^0;',
    'sbit P50 = P5^0;',
    'void timer0(void) interrupt 1 using 2 {',
    '  code unsigned char a = 1;',
    '  data char b = 2;',
    '  xdata int c = 3;',
    '  bit flag = 0;',
    '  // sfr FAKE = 0x80; interrupt 9',
    '  char *s = "interrupt 1 code data";',
    '}',
    ''
  ].join('\n');
  const sdcc = builder.build({
    name: '转换',
    files: [{ path: 'main.c', content: source }],
    groups: [{ name: 'Source Group 1', files: ['main.c'] }]
  }, 'sdcc');
  const out = sdcc.sources[0].content;
  assert.ok(out.includes('__sfr __at (0x8E) AUXR;'));
  assert.ok(out.includes('__sbit __at (0x90) LED;'));
  assert.ok(out.includes('__sbit __at (0xC8) P50;'));
  assert.ok(out.includes('void timer0(void) __interrupt (1) __using (2)'));
  assert.ok(out.includes('__code unsigned char a'));
  assert.ok(out.includes('__data char b'));
  assert.ok(out.includes('__xdata int c'));
  assert.ok(out.includes('__bit flag'));
  assert.ok(out.includes('// sfr FAKE = 0x80; interrupt 9'));
  assert.ok(out.includes('"interrupt 1 code data"'));
  assert.ok(out.indexOf('interrupt 1 using 2') < 0);

  const keil = builder.build({
    name: '转换',
    files: [{ path: 'main.c', content: source }],
    groups: [{ name: 'Source Group 1', files: ['main.c'] }]
  }, 'keil');
  assert.strictEqual(keil.sources[0].content, source);
});

ok('SDCC 转换 sfr16 与宏体里的 C51 存储类型', () => {
  const source = [
    '#include <STC15F2K60S2.H>',
    'sfr16 DPTR = 0x82;',
    'sfr16 T2 = 0xCC;',
    '#define PWM2T1 (*(unsigned int volatile xdata *)0xFF00)',
    '#define CODE_SEG code',
    '// sfr16 FAKE = 0xCC;',
    'char *s = "sfr16 T2 = 0xCC; xdata";',
    'void main(void) {',
    '  DPTR = 0x1234;',
    '  T2 = 0x5678;',
    '}'
  ].join('\n');
  const sdcc = builder.build({
    name: '转换16',
    files: [{ path: 'main.c', content: source }],
    groups: [{ name: 'Source Group 1', files: ['main.c'] }]
  }, 'sdcc');
  const out = sdcc.sources[0].content;
  assert.ok(out.includes('__sfr16 __at (0x8382) DPTR;'));
  assert.ok(out.includes('__sfr16 __at (0xCDCC) T2;'));
  assert.ok(out.includes('#define PWM2T1 (*(unsigned int volatile __xdata *)0xFF00)'));
  assert.ok(out.includes('#define CODE_SEG __code'));
  assert.ok(out.includes('// sfr16 FAKE = 0xCC;'));
  assert.ok(out.includes('"sfr16 T2 = 0xCC; xdata"'));
  assert.ok(out.indexOf('sfr16 DPTR') < 0);
  assert.ok(out.indexOf('volatile xdata') < 0);
});

ok('SDCC 转换不碰汇编文件', () => {
  const asm = 'MOV A, #0\n; interrupt 1\n';
  const result = builder.build({
    name: '汇编',
    files: [{ path: 'boot.a51', content: asm }],
    groups: [{ name: 'Source Group 1', files: ['boot.a51'] }]
  }, 'sdcc');
  assert.strictEqual(result.sources[0].content, asm);
});

ok('没进组的源码自动补进 Source Group 1', () => {
  const result = builder.build({
    name: '补组',
    files: [
      { path: 'main.c', content: 'void main() {}' },
      { path: 'extra.c', content: 'void extra() {}' }
    ],
    groups: [{ name: 'Source Group 1', files: ['main.c'] }]
  }, 'keil');
  const xml = result.generated[0].content;
  assert.ok(xml.includes('<FilePath>main.c</FilePath>'));
  assert.ok(xml.includes('<FilePath>extra.c</FilePath>'));
});

ok('空工程明确报错', () => {
  assert.throws(() => builder.build({ name: '空', files: [], groups: [] }, 'keil'), /没有可导出/);
});

ok('未知类型明确报错', () => {
  assert.throws(() => builder.build(project, 'iar'), /未知的导出类型/);
});

console.log('\n导出构建测试通过：' + pass + ' 组');
