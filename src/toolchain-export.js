/* 把浏览器内工程整理成 C51（.uvproj）/ SDCC 可打开的工程包。
   这里只生成文本文件，不依赖 DOM；Node 测试和页面共用同一份规则。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.C51ToolchainExport = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SOURCE_EXT = /\.(c|h|inc|s|asm|a51)$/i;

  /* 导出器只依赖工程快照里的 chipId，不依赖 DOM 或 VM。
     器件、存储器和头文件按芯片分表；未知 chipId 回退到 89C52，保持旧工程可导出。 */
  var CHIP_PROFILES = {
    stc89c52rc: {
      id: 'stc89c52rc',
      name: 'STC89C52RC',
      device: 'AT89C52',
      vendor: 'Atmel',
      cpu: 'IRAM(0-0xFF) XRAM(0-0x0) IROM(0-0x1FFF) CLOCK(12000000)',
      registerFile: 'REG52.H',
      includePath: '.',
      startup: '"LIB\\STARTUP.A51" ("Standard 8051 Startup Code")',
      rom: 0x1FFF,
      xram: 0,
      flash: '8 KB',
      sram: '512 B',
      downloader: '串口下载工具',
      compatHeader: false,
      keilHint: '默认器件是 `AT89C52`（8 KB Flash、12 MHz），用来先验证工程能编译；'
        + '目标板是 STC89C52RC 时，在 `Project → Options for Target → Device` 里改成 '
        + '对应型号（需要装配套器件包），或者直接用配套的串口下载工具选同型号。',
      sdccHint: 'SDCC 包只提供 8051 兼容头；STC89C52RC 的 SFR 与 C51 扩展关键字仍需按项目说明处理。'
    },
    stc15f2k60s2: {
      id: 'stc15f2k60s2',
      name: 'STC15F2K60S2',
      device: 'STC15F2K60S2',
      vendor: 'STC',
      cpu: 'IRAM(0-0xFF) XRAM(0-0x6FF) IROM(0-0xEFFF) CLOCK(12000000)',
      registerFile: 'STC15F2K60S2.H',
      includePath: '.\\include',
      startup: '"LIB\\STARTUP.A51" ("Standard 8051 Startup Code")',
      rom: 0xEFFF,
      xram: 0x6FF,
      flash: '60 KB',
      sram: '2 KB',
      downloader: '串口下载工具',
      compatHeader: true,
      compatInclude: 'STC15.H',
      keilHint: '工程器件已设为 `STC15F2K60S2`（60 KB Flash、2 KB SRAM、12 MHz）。'
        + '需要目标 IDE 的器件支持包；如果打开时提示找不到器件，先在配套工具里安装器件包，'
        + '或在 Device 里选同系列型号。芯片头文件默认装在 C51 的头文件子目录，'
        + 'IDE 默认只查 `C51\\INC`；如果编译报 `C318: can\'t open file \'STC15.H\'`，'
        + '把芯片头文件目录加入 `Include Paths`，'
        + '或把该目录里的 `STC15.H` / `STC15F2K60S2.H` 复制到 `C51\\INC`。'
        + '包内 `include/REGX52.H` 只是把常见的 `REGX52.H` 转到 `STC15.H` 的垫片。',
      sdccHint: 'SDCC 包附带 `include/STC15F2K60S2.H` 和 `include/STC15.H`，按芯片资料中的寄存器地址表提供 STC15 扩展 SFR、常用位名和扩展 RAM 的 PWM 宏；标准 8051 SFR 仍来自 `<8051.h>`。'
        + '访问扩展 RAM 宏前需置 `P_SW2 |= 0x80`；16 位宏沿用芯片资料的 `unsigned int` 写法，SDCC 为小端，需要固定字节顺序时请改用对应的 H/L 宏。'
        + '源码可直接 `#include <STC15F2K60S2.H>`；不要同时手动重复声明同名 `sfr` / `sbit`。'
    },
    stc12c5a60s2: {
      id: 'stc12c5a60s2',
      name: 'STC12C5A60S2',
      device: 'STC12C5A60S2',
      vendor: 'STC',
      cpu: 'IRAM(0-0xFF) XRAM(0-0x3FF) IROM(0-0xEFFF) CLOCK(12000000)',
      registerFile: 'STC12C5A60S2.H',
      includePath: '.',
      startup: '"LIB\\STARTUP.A51" ("Standard 8051 Startup Code")',
      rom: 0xEFFF,
      xram: 0x3FF,
      flash: '60 KB',
      sram: '1280 B',
      downloader: '串口下载工具',
      compatHeader: false,
      keilHint: '工程器件已设为 `STC12C5A60S2`（60 KB Flash、1280 B SRAM、12 MHz）。'
        + '需要目标 IDE 的器件支持包；如果打开时提示找不到器件，先在配套工具里安装器件包，'
        + '或在 Device 里选同系列型号。芯片头文件默认装在 C51 的头文件子目录，'
        + 'IDE 默认只查 `C51\\INC`；如果编译报 `C318: can\'t open file \'STC12C5A60S2.H\'`，'
        + '把芯片头文件目录加入 `Include Paths`，'
        + '或把该头文件复制到 `C51\\INC`。',
      sdccHint: 'SDCC 包附带 `include/STC12C5A60S2.H` 和 `include/STC12.H`，按芯片资料中的寄存器地址表提供 STC12 扩展 SFR 与常用位名；标准 8051 SFR 仍来自 `<8051.h>`。'
        + '源码可直接 `#include <STC12C5A60S2.H>`；不要同时手动重复声明同名 `sfr` / `sbit`。'
    },
    stc8a8k64s4a12: {
      id: 'stc8a8k64s4a12',
      name: 'STC8A8K64S4A12',
      device: 'STC8A8K64S4A12',
      vendor: 'STC',
      cpu: 'IRAM(0-0xFF) XRAM(0-0x1FFF) IROM(0-0xFFFF) CLOCK(12000000)',
      registerFile: 'STC8A8K64S4A12.H',
      includePath: '.\\include',
      startup: '"LIB\\STARTUP.A51" ("Standard 8051 Startup Code")',
      rom: 0xFFFF,
      xram: 0x1FFF,
      flash: '64 KB',
      sram: '8 KB XRAM + 256 B IRAM',
      downloader: '串口下载工具',
      compatHeader: true,
      compatInclude: 'STC8A8K64S4A12.H',
      c51Header: true,
      keilHint: '工程器件已设为 `STC8A8K64S4A12`（64 KB Flash、8 KB XRAM、256 B IRAM、12 MHz）。'
        + '包内 `include/STC8A8K64S4A12.H` 提供 P0～P7、端口模式、T0/T1/T2、UART1/UART2、SPI、ADC、PCA/CCP/PWM、'
        + '`AUXR`/`IE2`/`AUXINTIF` 等常用 SFR 与位名；`include/REGX52.H` 只是转到这个头的垫片。'
        + '如果目标 IDE 仍提示找不到器件，先安装对应器件支持包，或在 Device 里选同系列型号；'
        + '若编译报 `C318`，把包内 `include` 目录加入 `Include Paths`。',
      sdccHint: 'SDCC 包附带 `include/STC8A8K64S4A12.H`，按芯片资料中的寄存器地址表提供 STC8 扩展 SFR'
        + '（`P4`～`P7`、`P0M0/P0M1`～`P7M0/P7M1`、`AUXR`、`AUXR2`、`IE2`、`IP2`、`AUXINTIF`、`INTCLKO`、`T2H/T2L`、'
        + '`S2CON/S2BUF`、`SPCTL/SPSTAT/SPDAT`、ADC 与 PCA 等）'
        + '和 `P00`～`P77` 位名；标准 8051 SFR 仍来自 `<8051.h>`。'
        + '源码可直接 `#include <STC8A8K64S4A12.H>`；不要同时手动重复声明同名 `sfr` / `sbit`。'
    }
  };

  function chipProfile(id) {
    var key = text(id).toLowerCase();
    return CHIP_PROFILES[key] || CHIP_PROFILES.stc89c52rc;
  }

  function hexValue(n) {
    return '0x' + (Number(n) || 0).toString(16).toUpperCase();
  }

  function stc15CompatHeader() {
    return '/* MCU 实验台导出垫片：把常见的 REGX52.H 转到 STC15 器件头。\n'
      + '   芯片资料里的 STC15.H 默认在 C51 的头文件子目录；\n'
      + '   IDE 默认只查 C51\\INC。若报 C318，把芯片头文件目录加入 Include Paths，\n'
      + '   或把该目录里的 STC15.H / STC15F2K60S2.H 复制到 C51\\INC。 */\n'
      + '#ifndef C51LAB_STC15_REGX52_H\n'
      + '#define C51LAB_STC15_REGX52_H\n'
      + '#include <STC15.H>\n'
      + '#endif\n';
  }

  var STC8_C51_SFRS = [
    ['P0', 0x80], ['SP', 0x81], ['DPL', 0x82], ['DPH', 0x83], ['PCON', 0x87],
    ['TCON', 0x88], ['TMOD', 0x89], ['TL0', 0x8A], ['TL1', 0x8B], ['TH0', 0x8C], ['TH1', 0x8D],
    ['AUXR', 0x8E], ['INTCLKO', 0x8F], ['P1', 0x90], ['AUXR2', 0x97],
    ['SCON', 0x98], ['SBUF', 0x99], ['S2CON', 0x9A], ['S2BUF', 0x9B],
    ['P2', 0xA0], ['P_SW1', 0xA2], ['IE', 0xA8],
    ['SADDR', 0xA9], ['IE2', 0xAF], ['P3', 0xB0], ['IP', 0xB8], ['IP2', 0xB5],
    ['IP2H', 0xB6], ['IPH', 0xB7], ['SADEN', 0xB9], ['P_SW2', 0xBA],
    ['P4', 0xC0], ['WDT_CONTR', 0xC1], ['P5', 0xC8], ['T2H', 0xD6], ['T2L', 0xD7],
    ['PSW', 0xD0], ['ACC', 0xE0], ['P6', 0xE8], ['AUXINTIF', 0xEF], ['B', 0xF0],
    ['P7', 0xF8],
    ['ADC_CONTR', 0xBC], ['ADC_RES', 0xBD], ['ADC_RESL', 0xBE], ['ADCCFG', 0xDE],
    ['CCON', 0xD8], ['CMOD', 0xD9], ['CCAPM0', 0xDA], ['CCAPM1', 0xDB],
    ['CCAPM2', 0xDC], ['CCAPM3', 0xDD], ['CL', 0xE9], ['CH', 0xF9],
    ['CCAP0L', 0xEA], ['CCAP0H', 0xFA], ['CCAP1L', 0xEB], ['CCAP1H', 0xFB],
    ['CCAP2L', 0xEC], ['CCAP2H', 0xFC], ['CCAP3L', 0xED], ['CCAP3H', 0xFD],
    ['PCA_PWM0', 0xF2], ['PCA_PWM1', 0xF3], ['PCA_PWM2', 0xF4], ['PCA_PWM3', 0xF5],
    ['SPSTAT', 0xCD], ['SPCTL', 0xCE], ['SPDAT', 0xCF],
    ['IAP_DATA', 0xC2], ['IAP_ADDRH', 0xC3], ['IAP_ADDRL', 0xC4],
    ['IAP_CMD', 0xC5], ['IAP_TRIG', 0xC6], ['IAP_CONTR', 0xC7],
    ['CMPCR1', 0xE6], ['CMPCR2', 0xE7],
    ['PWMCFG', 0xF1], ['PWMIF', 0xF6], ['PWMFDCR', 0xF7], ['PWMCR', 0xFE],
    ['P0M1', 0x93], ['P0M0', 0x94], ['P1M1', 0x91], ['P1M0', 0x92],
    ['P2M1', 0x95], ['P2M0', 0x96], ['P3M1', 0xB1], ['P3M0', 0xB2],
    ['P4M1', 0xB3], ['P4M0', 0xB4], ['P5M1', 0xC9], ['P5M0', 0xCA],
    ['P6M1', 0xCB], ['P6M0', 0xCC], ['P7M1', 0xE1], ['P7M0', 0xE2]
  ];

  var STC8_C51_BITS = [
    ['TF1', 'TCON', 7], ['TR1', 'TCON', 6], ['TF0', 'TCON', 5], ['TR0', 'TCON', 4],
    ['IE1', 'TCON', 3], ['IT1', 'TCON', 2], ['IE0', 'TCON', 1], ['IT0', 'TCON', 0],
    ['SM0', 'SCON', 7], ['SM1', 'SCON', 6], ['SM2', 'SCON', 5], ['REN', 'SCON', 4],
    ['TB8', 'SCON', 3], ['RB8', 'SCON', 2], ['TI', 'SCON', 1], ['RI', 'SCON', 0],
    ['EA', 'IE', 7], ['ELVD', 'IE', 6], ['EADC', 'IE', 5], ['ES', 'IE', 4],
    ['CF', 'CCON', 7], ['CR', 'CCON', 6], ['CCF3', 'CCON', 3], ['CCF2', 'CCON', 2],
    ['CCF1', 'CCON', 1], ['CCF0', 'CCON', 0],
    ['ET1', 'IE', 3], ['EX1', 'IE', 2], ['ET0', 'IE', 1], ['EX0', 'IE', 0],
    ['PPCA', 'IP', 7], ['PLVD', 'IP', 6], ['PADC', 'IP', 5], ['PS', 'IP', 4],
    ['PT1', 'IP', 3], ['PX1', 'IP', 2], ['PT0', 'IP', 1], ['PX0', 'IP', 0],
    ['CY', 'PSW', 7], ['AC', 'PSW', 6], ['F0', 'PSW', 5], ['RS1', 'PSW', 4],
    ['RS0', 'PSW', 3], ['OV', 'PSW', 2], ['F1', 'PSW', 1], ['P', 'PSW', 0]
    /* PCON 在 0x87，不是位寻址区（地址要能被 8 整除），
       所以 SMOD / SMOD0 不能写成 sbit，真编译会报 ERROR C146。
       代码里请用 PCON |= 0x40 / PCON &= ~0x80 这种整字节写法。 */
  ];

  var STC8_C51_MACROS = [
    ['T0x12', '0x80'], ['T1x12', '0x40'], ['UART_M0x6', '0x20'],
    ['T2R', '0x10'], ['T2_CT', '0x08'], ['T2x12', '0x04'], ['EXTRAM', '0x02'], ['S1ST2', '0x01'],
    ['ET2', '0x04'], ['ESPI', '0x02'], ['ES2', '0x01'], ['T2IF', '0x01'],
    ['T0CLKO', '0x01'], ['T1CLKO', '0x02'], ['T2CLKO', '0x04'],
    ['ADC_POWER', '0x80'], ['ADC_START', '0x40'], ['ADC_FLAG', '0x20'],
    /* PWMCFG/PWMIF/PWMFDCR/PWMCR 的地址不是 8 的倍数，写不了 sbit，只能按位与 */
    ['CBIF', '0x80'], ['ETADC', '0x40'],
    ['C0IF', '0x01'], ['C1IF', '0x02'], ['C2IF', '0x04'], ['C3IF', '0x08'],
    ['C4IF', '0x10'], ['C5IF', '0x20'], ['C6IF', '0x40'], ['C7IF', '0x80'],
    ['INVCMP', '0x80'], ['INVIO', '0x40'], ['ENFD', '0x20'], ['FLTFLIO', '0x10'],
    ['EFDI', '0x08'], ['FDCMP', '0x04'], ['FDIO', '0x02'], ['FDIF', '0x01'],
    ['ENPWM', '0x80'], ['ECBI', '0x40']
  ];

  /* 扩展 SFR（XSFR）在 0xFE00 之后，C51 的 sfr 关键字只认 80H~FFH，
     只能用绝对地址访问。XBYTE 来自 <absacc.h>，等价于
     *(unsigned char xdata *)addr。 */
  var STC8_C51_XSFRS = [
    ['I2CCFG', 0xFE80], ['I2CMSCR', 0xFE81], ['I2CMSST', 0xFE82],
    ['I2CTXD', 0xFE86], ['I2CRXD', 0xFE87],
    ['PWMCH', 0xFFF0], ['PWMCL', 0xFFF1], ['PWMCKS', 0xFFF2],
    ['TADCPH', 0xFFF3], ['TADCPL', 0xFFF4]
  ];
  /* 增强型 PWM 的通道寄存器：每通道基址 0xFFn0，n=0~7 */
  (function () {
    for (var n = 0; n < 8; n += 1) {
      var base = 0xFF00 + n * 0x10;
      STC8_C51_XSFRS.push(['PWM' + n + 'T1H', base]);
      STC8_C51_XSFRS.push(['PWM' + n + 'T1L', base + 1]);
      STC8_C51_XSFRS.push(['PWM' + n + 'T2H', base + 2]);
      STC8_C51_XSFRS.push(['PWM' + n + 'T2L', base + 3]);
      STC8_C51_XSFRS.push(['PWM' + n + 'CR', base + 4]);
      STC8_C51_XSFRS.push(['PWM' + n + 'HLD', base + 5]);
    }
  })();
  /* 16 位合并访问：C51 的 sfr 关键字不接受 16 位地址，但绝对地址的
     unsigned int 指针可以，芯片资料里的例程就是这么写的。 */
  var STC8_C51_XSFRS16 = [['PWMC', 0xFFF0], ['TADCP', 0xFFF3]];
  (function () {
    for (var n = 0; n < 8; n += 1) {
      STC8_C51_XSFRS16.push(['PWM' + n + 'T1', 0xFF00 + n * 0x10]);
      STC8_C51_XSFRS16.push(['PWM' + n + 'T2', 0xFF00 + n * 0x10 + 2]);
    }
  })();

  function stc8C51Header() {
    var out = '/* MCU 实验台导出：STC8A8K64S4A12 的 C51 寄存器头。\n'
      + '   覆盖内置预览已建模的 P0～P7、端口模式、T0/T1/T2、UART1/UART2、SPI 和常用中断位；\n'
      + '   地址按芯片资料整理。源码可直接 #include <STC8A8K64S4A12.H>。 */\n'
      + '#ifndef C51LAB_STC8A8K64S4A12_H\n'
      + '#define C51LAB_STC8A8K64S4A12_H\n\n'
      + '#include <intrins.h>\n'
      + '#include <absacc.h>      /* XBYTE：扩展 SFR 的绝对地址访问 */\n\n';
    STC8_C51_SFRS.forEach(function (item) {
      out += 'sfr ' + item[0] + ' = ' + hexValue(item[1]) + ';\n';
    });
    out += '\nsfr16 DPTR = 0x82;\n\n';
    for (var port = 0; port < 8; port += 1) {
      for (var bit = 0; bit < 8; bit += 1) {
        out += 'sbit P' + port + bit + ' = P' + port + '^' + bit + ';\n';
      }
    }
    out += '\n';
    STC8_C51_BITS.forEach(function (item) {
      out += 'sbit ' + item[0] + ' = ' + item[1] + '^' + item[2] + ';\n';
    });
    out += '\n';
    STC8_C51_MACROS.forEach(function (item) {
      out += '#define ' + item[0] + ' ' + item[1] + '\n';
    });
    out += '\n/* 扩展 SFR 区（0xFE00 起）：sfr 关键字写不了 16 位地址，\n'
      + '   这里用绝对地址宏，读写等价于 (unsigned char xdata *)0xFE80 这类指针。 */\n';
    STC8_C51_XSFRS.forEach(function (item) {
      out += '#define ' + item[0] + ' XBYTE[' + hexValue(item[1]) + ']\n';
    });
    out += '\n/* 增强型 PWM 的 16 位寄存器：按芯片资料的 unsigned int 指针写法，\n'
      + '   读写前先 P_SW2 |= 0x80 打开扩展 SFR 区。 */\n';
    STC8_C51_XSFRS16.forEach(function (item) {
      out += '#define ' + item[0] + ' (*(unsigned int volatile xdata *)'
        + hexValue(item[1]) + ')\n';
    });
    out += '\n#endif\n';
    return out;
  }

  function compatHeader(chip) {
    if (!chip || !chip.compatHeader) return '';
    if (chip.id === 'stc8a8k64s4a12') {
      return '/* MCU 实验台导出垫片：把常见的 REGX52.H 转到 STC8 器件头。 */\n'
        + '#ifndef C51LAB_STC8_REGX52_H\n'
        + '#define C51LAB_STC8_REGX52_H\n'
        + '#include <STC8A8K64S4A12.H>\n'
        + '#endif\n';
    }
    return stc15CompatHeader();
  }

  function text(value) {
    return String(value == null ? '' : value);
  }

  function safeBase(name) {
    var base = text(name).replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim();
    return base || 'mcu-lab-project';
  }

  function xml(value) {
    return text(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function pathOf(file) {
    return text(file && file.path).replace(/\\/g, '/').replace(/^\/+/, '');
  }

  function sourceFiles(snapshot) {
    return ((snapshot && snapshot.files) || []).filter(function (file) {
      return file && pathOf(file) && SOURCE_EXT.test(pathOf(file))
        && typeof file.content === 'string';
    });
  }

  function groupList(snapshot, files) {
    var byPath = {};
    files.forEach(function (file) { byPath[pathOf(file)] = true; });
    var groups = ((snapshot && snapshot.groups) || []).map(function (group) {
      return {
        name: text(group && group.name).trim() || 'Source Group 1',
        files: ((group && group.files) || []).map(pathOf).filter(function (path) {
          return !!byPath[path];
        })
      };
    }).filter(function (group) { return group.files.length; });

    var seen = {};
    groups.forEach(function (group) {
      group.files.forEach(function (path) { seen[path] = true; });
    });
    var rest = files.map(pathOf).filter(function (path) { return !seen[path]; });
    if (rest.length) {
      var def = groups.filter(function (group) { return group.name === 'Source Group 1'; })[0];
      if (!def) {
        def = { name: 'Source Group 1', files: [] };
        groups.push(def);
      }
      rest.forEach(function (path) { def.files.push(path); });
    }
    if (!groups.length) {
      groups = [{ name: 'Source Group 1', files: files.map(pathOf) }];
    }
    return groups;
  }

  function fileType(path) {
    if (/\.(c|cpp)$/i.test(path)) return 1;
    if (/\.(a51|asm|s)$/i.test(path)) return 2;
    return 5;
  }

  function baseName(path) {
    var parts = path.split('/');
    return parts[parts.length - 1] || path;
  }

  function keilFileXml(path) {
    return '<File>'
      + '<FileName>' + xml(baseName(path)) + '</FileName>'
      + '<FileType>' + fileType(path) + '</FileType>'
      + '<FilePath>' + xml(path.replace(/\//g, '\\')) + '</FilePath>'
      + '</File>';
  }

  function keilProject(snapshot, base, chip) {
    chip = chip || chipProfile(snapshot && snapshot.chipId);
    var files = sourceFiles(snapshot);
    var groups = groupList(snapshot, files);
    var groupsXml = groups.map(function (group) {
      return '<Group><GroupName>' + xml(group.name) + '</GroupName><Files>'
        + group.files.map(keilFileXml).join('') + '</Files></Group>';
    }).join('');

    return '<?xml version="1.0" encoding="UTF-8" standalone="no" ?>\n'
      + '<Project xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="project_proj.xsd">\n'
      + '<SchemaVersion>1.1</SchemaVersion>\n'
      + '<Header>### C51 Project (.uvproj)</Header>\n'
      + '<Targets><Target>\n'
      + '<TargetName>' + xml(base) + '</TargetName>\n'
      + '<ToolsetNumber>0x0</ToolsetNumber>\n'
      + '<ToolsetName>MCS-51</ToolsetName>\n'
      + '<uAC6>0</uAC6>\n'
      + '<TargetOption>\n'
      + '<TargetCommonOption>\n'
      + '<Device>' + xml(chip.device) + '</Device>\n'
      + '<Vendor>' + xml(chip.vendor) + '</Vendor>\n'
      + '<Cpu>' + xml(chip.cpu) + '</Cpu>\n'
      + '<FlashUtilSpec></FlashUtilSpec>\n'
      + '<StartupFile>' + xml(chip.startup) + '</StartupFile>\n'
      + '<FlashDriverDll></FlashDriverDll>\n'
      + '<DeviceId>0</DeviceId>\n'
      + '<RegisterFile>' + xml(chip.registerFile) + '</RegisterFile>\n'
      + '<MemoryEnv></MemoryEnv>\n'
      + '<Cmp></Cmp><Asm></Asm><Linker></Linker><OHString></OHString>\n'
      + '<InfinionOptionDll></InfinionOptionDll><SLE66CMisc></SLE66CMisc><SLE66LinkerMisc></SLE66LinkerMisc>\n'
      + '<SFDFile></SFDFile><bCustSvd>0</bCustSvd><UseEnv>0</UseEnv><BinPath></BinPath><LibPath></LibPath>\n'
      + '<RegisterFilePath></RegisterFilePath><DBRegisterFilePath></DBRegisterFilePath>\n'
      + '<TargetStatus><Error>0</Error><ExitCodeStop>0</ExitCodeStop><ButtonStop>0</ButtonStop>'
      + '<NotGenerated>0</NotGenerated><InvalidFlash>1</InvalidFlash></TargetStatus>\n'
      + '<OutputDirectory>.\\build\\</OutputDirectory><OutputName>' + xml(base) + '</OutputName>'
      + '<CreateExecutable>1</CreateExecutable><CreateLib>0</CreateLib><CreateHexFile>1</CreateHexFile>'
      + '<DebugInformation>1</DebugInformation><BrowseInformation>1</BrowseInformation>'
      + '<ListingPath>.\\build\\</ListingPath><HexFormatSelection>0</HexFormatSelection>'
      + '<CreateBatchFile>0</CreateBatchFile>\n'
      + '</TargetCommonOption>\n'
      + '<CommonProperty><UseCPPCompiler>0</UseCPPCompiler><StopOnExitCode>3</StopOnExitCode>'
      + '<ComprImg>1</ComprImg><BankNo>65535</BankNo></CommonProperty>\n'
      + '<DllOption><SimDllName>S8051.DLL</SimDllName><SimDllArguments></SimDllArguments>'
      + '<SimDlgDll>DP51.DLL</SimDlgDll><SimDlgDllArguments>-pDP8051</SimDlgDllArguments>'
      + '<TargetDllName>S8051.DLL</TargetDllName><TargetDllArguments></TargetDllArguments>'
      + '<TargetDlgDll>TP51.DLL</TargetDlgDll><TargetDlgDllArguments>-p51</TargetDlgDllArguments></DllOption>\n'
      + '<DebugOption>\n'
      + '<OPTHX><HexSelection>0</HexSelection><HexRangeLowAddress>0</HexRangeLowAddress>'
      + '<HexRangeHighAddress>0</HexRangeHighAddress><HexOffset>0</HexOffset><Oh166RecLen>16</Oh166RecLen></OPTHX>\n'
      + '<Simulator><UseSimulator>1</UseSimulator><LoadApplicationAtStartup>1</LoadApplicationAtStartup>'
      + '<RunToMain>1</RunToMain><RestoreBreakpoints>1</RestoreBreakpoints><RestoreWatchpoints>1</RestoreWatchpoints>'
      + '<RestoreMemoryDisplay>1</RestoreMemoryDisplay><RestoreFunctions>1</RestoreFunctions>'
      + '<RestoreToolbox>1</RestoreToolbox><LimitSpeedToRealTime>0</LimitSpeedToRealTime>'
      + '<RestoreSysVw>1</RestoreSysVw></Simulator>\n'
      + '<Target><UseTarget>0</UseTarget><LoadApplicationAtStartup>1</LoadApplicationAtStartup>'
      + '<RunToMain>1</RunToMain><RestoreBreakpoints>1</RestoreBreakpoints><RestoreWatchpoints>1</RestoreWatchpoints>'
      + '<RestoreMemoryDisplay>1</RestoreMemoryDisplay><RestoreFunctions>0</RestoreFunctions>'
      + '<RestoreToolbox>1</RestoreToolbox><RestoreTracepoints>0</RestoreTracepoints>'
      + '<RestoreSysVw>1</RestoreSysVw></Target>\n'
      + '<RunDebugAfterBuild>0</RunDebugAfterBuild><TargetSelection>12</TargetSelection>\n'
      + '<SimDlls><CpuDll></CpuDll><CpuDllArguments></CpuDllArguments><PeripheralDll></PeripheralDll>'
      + '<PeripheralDllArguments></PeripheralDllArguments><InitializationFile></InitializationFile></SimDlls>\n'
      + '<TargetDlls><CpuDll></CpuDll><CpuDllArguments></CpuDllArguments><PeripheralDll></PeripheralDll>'
      + '<PeripheralDllArguments></PeripheralDllArguments><InitializationFile></InitializationFile>'
      + '<Driver></Driver></TargetDlls>\n'
      + '</DebugOption>\n'
      + '<Utilities><Flash1><UseTargetDll>0</UseTargetDll><UseExternalTool>0</UseExternalTool>'
      + '<RunIndependent>0</RunIndependent><UpdateFlashBeforeDebugging>0</UpdateFlashBeforeDebugging>'
      + '<Capability>0</Capability></Flash1><bUseTDR>0</bUseTDR><Flash2></Flash2><Flash3></Flash3>'
      + '<Flash4></Flash4><pFcarmOut></pFcarmOut><pFcarmGrp></pFcarmGrp><pFcArmRoot></pFcArmRoot>'
      + '<FcArmLst>0</FcArmLst></Utilities>\n'
      + '<Target51><Target51Misc>\n'
      + '<MemoryModel>2</MemoryModel><RTOS>0</RTOS><RomSize>2</RomSize><DataHold>0</DataHold>'
      + '<XDataHold>0</XDataHold><UseOnchipRom>0</UseOnchipRom><UseOnchipArithmetic>0</UseOnchipArithmetic>'
      + '<UseMultipleDPTR>0</UseMultipleDPTR><UseOnchipXram>' + (chip.xram ? 1 : 0) + '</UseOnchipXram><HadIRAM>1</HadIRAM>'
      + '<HadXRAM>' + (chip.xram ? 1 : 0) + '</HadXRAM><HadIROM>1</HadIROM><Moda2>0</Moda2><Moddp2>0</Moddp2><Modp2>0</Modp2>'
      + '<Mod517dp>0</Mod517dp><Mod517au>0</Mod517au><Mode2>0</Mode2><useCB>0</useCB><useXB>0</useXB>'
      + '<useL251>0</useL251><useA251>0</useA251><Mx51>0</Mx51><ModC812>0</ModC812><ModCont>0</ModCont>'
      + '<Lp51>0</Lp51><useXBS>0</useXBS><ModDA>0</ModDA><ModAB2>0</ModAB2><Mx51P>0</Mx51P>'
      + '<hadXRAM2>0</hadXRAM2><uocXram2>0</uocXram2><hadXRAM3>0</hadXRAM3><ModC2>0</ModC2>'
      + '<ModH2>0</ModH2><Mdu_R515>0</Mdu_R515><Mdu_F120>0</Mdu_F120><Psoc>0</Psoc>'
      + '<hadIROM2>0</hadIROM2><hadIROM3>0</hadIROM3><ModSmx2>0</ModSmx2><cBanks>0</cBanks>'
      + '<xBanks>0</xBanks><OnChipMemories>'
      + '<RCB><Type>0</Type><StartAddress>0x0</StartAddress><Size>' + hexValue(chip.rom) + '</Size></RCB>'
      + '<RXB><Type>0</Type><StartAddress>0x0</StartAddress><Size>0x0</Size></RXB>'
      + '<IRAM><Type>0</Type><StartAddress>0x0</StartAddress><Size>0xFF</Size></IRAM>'
      + '<XRAM><Type>0</Type><StartAddress>0x0</StartAddress><Size>' + hexValue(chip.xram) + '</Size></XRAM>'
      + '</OnChipMemories></Target51Misc>\n'
      + '<C51><VariousControls><MiscControls></MiscControls><Define></Define><Undefine></Undefine>'
      + '<IncludePath>' + xml(chip.includePath) + '</IncludePath></VariousControls></C51>\n'
      + '<Ax51><VariousControls><MiscControls></MiscControls><Define></Define><Undefine></Undefine>'
      + '<IncludePath>' + xml(chip.includePath) + '</IncludePath></VariousControls></Ax51>\n'
      + '<BL51><VariousControls><MiscControls></MiscControls><Define></Define><Undefine></Undefine>'
      + '<IncludePath>' + xml(chip.includePath) + '</IncludePath></VariousControls></BL51>\n'
      + '<LX51><VariousControls><MiscControls></MiscControls><Define></Define><Undefine></Undefine>'
      + '<IncludePath>' + xml(chip.includePath) + '</IncludePath></VariousControls></LX51>\n'
      + '<Ohx51><VariousControls><MiscControls></MiscControls><Define></Define><Undefine></Undefine>'
      + '<IncludePath>' + xml(chip.includePath) + '</IncludePath></VariousControls></Ohx51>\n'
      + '</Target51>\n'
      + '</TargetOption>\n'
      + '<Groups>' + groupsXml + '</Groups>\n'
      + '</Target></Targets>\n'
      + '</Project>\n';
  }

  /* SDCC 不认 C51 扩展关键字。这里只在 SDCC 导出时生成一份改写副本，
     C51 工程仍保留原源码，避免把 Keil 能编译的代码改坏。
     地址表只用于 sbit 的位地址换算；标准 8051 SFR 与常见 STC 外设。 */
  var SDCC_SFR_ADDR = {
    P0: 0x80, SP: 0x81, DPL: 0x82, DPH: 0x83, PCON: 0x87,
    TCON: 0x88, TMOD: 0x89, TL0: 0x8A, TL1: 0x8B, TH0: 0x8C, TH1: 0x8D,
    AUXR: 0x8E, INT_CLKO: 0x8F, P1: 0x90, SCON: 0x98, SBUF: 0x99,
    S2CON: 0x9A, S2BUF: 0x9B, BRT: 0x9C, P1ASF: 0x9D,
    P2: 0xA0, AUXR1: 0xA2, IE: 0xA8, IE2: 0xAF, P3: 0xB0, IP: 0xB8,
    ADC_CONTR: 0xBC, ADC_RES: 0xBD, ADC_RESL: 0xBE,
    P4: 0xC0, SPSTAT: 0xCD, SPCTL: 0xCE, SPDAT: 0xCF,
    PSW: 0xD0, CCON: 0xD8, CMOD: 0xD9, CCAPM0: 0xDA, CCAPM1: 0xDB, CCAPM2: 0xDC,
    ACC: 0xE0, CL: 0xE9, CCAP0L: 0xEA, CCAP1L: 0xEB, CCAP2L: 0xEC,
    B: 0xF0, PCA_PWM0: 0xF2, PCA_PWM1: 0xF3, PCA_PWM2: 0xF4,
    CH: 0xF9, CCAP0H: 0xFA, CCAP1H: 0xFB, CCAP2H: 0xFC,
    P5: 0xC8, P6: 0xE8, P7: 0xF8, P4SW: 0xBB,
    P0M0: 0x94, P0M1: 0x93, P1M0: 0x92, P1M1: 0x91,
    P2M0: 0x96, P2M1: 0x95, P3M0: 0xB2, P3M1: 0xB1,
    P4M0: 0xB4, P4M1: 0xB3, P5M0: 0xCA, P5M1: 0xC9,
    P6M0: 0xCC, P6M1: 0xCB, P7M0: 0xE2, P7M1: 0xE1,
    AUXR2: 0x97, INTCLKO: 0x8F, IP2: 0xB5, AUXINTIF: 0xEF,
    SADDR: 0xA9, SADEN: 0xB9, S3CON: 0xAC, S3BUF: 0xAD, S4CON: 0x84, S4BUF: 0x85,
    T2H: 0xD6, T2L: 0xD7, T3H: 0xD4, T3L: 0xD5, T4H: 0xD2, T4L: 0xD3, T4T3M: 0xD1,
    WKTCL: 0xAA, WKTCH: 0xAB, WDT_CONTR: 0xC1, IPH: 0xB7, IPH2: 0xB6,
    P_SW1: 0xA2, P_SW2: 0xBA, CMPCR1: 0xE6, CMPCR2: 0xE7,
    PWMCFG: 0xF1, PWMCR: 0xF5, PWMIF: 0xF6, PWMFDCR: 0xF7,
    IAP_DATA: 0xC2, IAP_ADDRH: 0xC3, IAP_ADDRL: 0xC4,
    IAP_CMD: 0xC5, IAP_TRIG: 0xC6, IAP_CONTR: 0xC7,
    BUS_SPEED: 0xA1, WAKE_CLKO: 0x8F
  };

  /* 芯片资料里位于扩展 RAM 的 PWM 宏。它们不是 SFR，不能写成 __sfr，
     但宏体是“强制类型转换 + volatile 指针”，直接带入生成头才能让用户源码里的
     PWM2T1 / PWM7CR 等名字继续可用。 */
  var STC15_XDATA_MACROS = [
    ['PWMC', 'unsigned int', 0xFFF0],
    ['PWMCH', 'unsigned char', 0xFFF0],
    ['PWMCL', 'unsigned char', 0xFFF1],
    ['PWMCKS', 'unsigned char', 0xFFF2],
    ['PWM2T1', 'unsigned int', 0xFF00], ['PWM2T1H', 'unsigned char', 0xFF00],
    ['PWM2T1L', 'unsigned char', 0xFF01], ['PWM2T2', 'unsigned int', 0xFF02],
    ['PWM2T2H', 'unsigned char', 0xFF02], ['PWM2T2L', 'unsigned char', 0xFF03],
    ['PWM2CR', 'unsigned char', 0xFF04],
    ['PWM3T1', 'unsigned int', 0xFF10], ['PWM3T1H', 'unsigned char', 0xFF10],
    ['PWM3T1L', 'unsigned char', 0xFF11], ['PWM3T2', 'unsigned int', 0xFF12],
    ['PWM3T2H', 'unsigned char', 0xFF12], ['PWM3T2L', 'unsigned char', 0xFF13],
    ['PWM3CR', 'unsigned char', 0xFF14],
    ['PWM4T1', 'unsigned int', 0xFF20], ['PWM4T1H', 'unsigned char', 0xFF20],
    ['PWM4T1L', 'unsigned char', 0xFF21], ['PWM4T2', 'unsigned int', 0xFF22],
    ['PWM4T2H', 'unsigned char', 0xFF22], ['PWM4T2L', 'unsigned char', 0xFF23],
    ['PWM4CR', 'unsigned char', 0xFF24],
    ['PWM5T1', 'unsigned int', 0xFF30], ['PWM5T1H', 'unsigned char', 0xFF30],
    ['PWM5T1L', 'unsigned char', 0xFF31], ['PWM5T2', 'unsigned int', 0xFF32],
    ['PWM5T2H', 'unsigned char', 0xFF32], ['PWM5T2L', 'unsigned char', 0xFF33],
    ['PWM5CR', 'unsigned char', 0xFF34],
    ['PWM6T1', 'unsigned int', 0xFF40], ['PWM6T1H', 'unsigned char', 0xFF40],
    ['PWM6T1L', 'unsigned char', 0xFF41], ['PWM6T2', 'unsigned int', 0xFF42],
    ['PWM6T2H', 'unsigned char', 0xFF42], ['PWM6T2L', 'unsigned char', 0xFF43],
    ['PWM6CR', 'unsigned char', 0xFF44],
    ['PWM7T1', 'unsigned int', 0xFF50], ['PWM7T1H', 'unsigned char', 0xFF50],
    ['PWM7T1L', 'unsigned char', 0xFF51], ['PWM7T2', 'unsigned int', 0xFF52],
    ['PWM7T2H', 'unsigned char', 0xFF52], ['PWM7T2L', 'unsigned char', 0xFF53],
    ['PWM7CR', 'unsigned char', 0xFF54]
  ];

  /* 芯片资料里的 STC12C5A60S2.H / STC15F2K60S2.H 地址表。
     标准 8051 SFR 由 SDCC 的 <8051.h> 提供，这里只列扩展 SFR。 */
  var SDCC_CHIP_HEADERS = {
    stc12c5a60s2: {
      name: 'STC12C5A60S2',
      guard: 'C51LAB_SDCC_STC12C5A60S2_H',
      sfrs: [
        ['AUXR', 0x8E], ['AUXR1', 0xA2], ['WAKE_CLKO', 0x8F], ['CLK_DIV', 0x97],
        ['BUS_SPEED', 0xA1], ['P1ASF', 0x9D], ['IE2', 0xAF], ['IPH', 0xB7],
        ['IP2', 0xB5], ['IPH2', 0xB6],
        ['P4', 0xC0], ['P5', 0xC8], ['P4SW', 0xBB],
        ['P0M0', 0x94], ['P0M1', 0x93], ['P1M0', 0x92], ['P1M1', 0x91],
        ['P2M0', 0x96], ['P2M1', 0x95], ['P3M0', 0xB2], ['P3M1', 0xB1],
        ['P4M0', 0xB4], ['P4M1', 0xB3], ['P5M0', 0xCA], ['P5M1', 0xC9],
        ['S2CON', 0x9A], ['S2BUF', 0x9B], ['BRT', 0x9C],
        ['SADDR', 0xA9], ['SADEN', 0xB9], ['WDT_CONTR', 0xC1],
        ['CCON', 0xD8], ['CMOD', 0xD9], ['CL', 0xE9], ['CH', 0xF9],
        ['CCAPM0', 0xDA], ['CCAPM1', 0xDB],
        ['CCAP0L', 0xEA], ['CCAP0H', 0xFA], ['CCAP1L', 0xEB], ['CCAP1H', 0xFB],
        ['PCA_PWM0', 0xF2], ['PCA_PWM1', 0xF3],
        ['ADC_CONTR', 0xBC], ['ADC_RES', 0xBD], ['ADC_RESL', 0xBE],
        ['SPCTL', 0xCE], ['SPSTAT', 0xCD], ['SPDAT', 0xCF],
        ['IAP_DATA', 0xC2], ['IAP_ADDRH', 0xC3], ['IAP_ADDRL', 0xC4],
        ['IAP_CMD', 0xC5], ['IAP_TRIG', 0xC6], ['IAP_CONTR', 0xC7]
      ],
      aliases: [],
      bits: [
        ['P40', 0xC0], ['P41', 0xC1], ['P42', 0xC2], ['P43', 0xC3],
        ['P44', 0xC4], ['P45', 0xC5], ['P46', 0xC6], ['P47', 0xC7],
        ['P50', 0xC8], ['P51', 0xC9], ['P52', 0xCA], ['P53', 0xCB],
        ['ELVD', 0xAE], ['EADC', 0xAD],
        ['PPCA', 0xBF], ['PLVD', 0xBE], ['PADC', 0xBD],
        ['CF', 0xDF], ['CR', 0xDE], ['CCF1', 0xD9], ['CCF0', 0xD8]
      ]
    },
    stc15f2k60s2: {
      name: 'STC15F2K60S2',
      guard: 'C51LAB_SDCC_STC15F2K60S2_H',
      sfrs: [
        ['AUXR', 0x8E], ['AUXR1', 0xA2], ['P_SW2', 0xBA], ['CLK_DIV', 0x97],
        ['BUS_SPEED', 0xA1], ['P1ASF', 0x9D], ['IE2', 0xAF], ['IP2', 0xB5],
        ['INT_CLKO', 0x8F], ['T2H', 0xD6], ['T2L', 0xD7],
        ['T4T3M', 0xD1], ['T4H', 0xD2], ['T4L', 0xD3], ['T3H', 0xD4], ['T3L', 0xD5],
        ['WKTCL', 0xAA], ['WKTCH', 0xAB], ['WDT_CONTR', 0xC1],
        ['P4', 0xC0], ['P5', 0xC8], ['P6', 0xE8], ['P7', 0xF8],
        ['P0M0', 0x94], ['P0M1', 0x93], ['P1M0', 0x92], ['P1M1', 0x91],
        ['P2M0', 0x96], ['P2M1', 0x95], ['P3M0', 0xB2], ['P3M1', 0xB1],
        ['P4M0', 0xB4], ['P4M1', 0xB3], ['P5M0', 0xCA], ['P5M1', 0xC9],
        ['P6M0', 0xCC], ['P6M1', 0xCB], ['P7M0', 0xE2], ['P7M1', 0xE1],
        ['S2CON', 0x9A], ['S2BUF', 0x9B], ['S3CON', 0xAC], ['S3BUF', 0xAD],
        ['S4CON', 0x84], ['S4BUF', 0x85], ['SADDR', 0xA9], ['SADEN', 0xB9],
        ['ADC_CONTR', 0xBC], ['ADC_RES', 0xBD], ['ADC_RESL', 0xBE],
        ['SPSTAT', 0xCD], ['SPCTL', 0xCE], ['SPDAT', 0xCF],
        ['IAP_DATA', 0xC2], ['IAP_ADDRH', 0xC3], ['IAP_ADDRL', 0xC4],
        ['IAP_CMD', 0xC5], ['IAP_TRIG', 0xC6], ['IAP_CONTR', 0xC7],
        ['CCON', 0xD8], ['CMOD', 0xD9], ['CL', 0xE9], ['CH', 0xF9],
        ['CCAPM0', 0xDA], ['CCAPM1', 0xDB], ['CCAPM2', 0xDC],
        ['CCAP0L', 0xEA], ['CCAP1L', 0xEB], ['CCAP2L', 0xEC],
        ['PCA_PWM0', 0xF2], ['PCA_PWM1', 0xF3], ['PCA_PWM2', 0xF4],
        ['CCAP0H', 0xFA], ['CCAP1H', 0xFB], ['CCAP2H', 0xFC],
        ['CMPCR1', 0xE6], ['CMPCR2', 0xE7],
        ['PWMCFG', 0xF1], ['PWMCR', 0xF5], ['PWMIF', 0xF6], ['PWMFDCR', 0xF7]
      ],
      aliases: [['P_SW1', 'AUXR1'], ['T3T4M', 'T4T3M']],
      bits: [
        ['P40', 0xC0], ['P41', 0xC1], ['P42', 0xC2], ['P43', 0xC3],
        ['P44', 0xC4], ['P45', 0xC5], ['P46', 0xC6], ['P47', 0xC7],
        ['P50', 0xC8], ['P51', 0xC9], ['P52', 0xCA], ['P53', 0xCB],
        ['P54', 0xCC], ['P55', 0xCD], ['P56', 0xCE], ['P57', 0xCF],
        ['P60', 0xE8], ['P61', 0xE9], ['P62', 0xEA], ['P63', 0xEB],
        ['P64', 0xEC], ['P65', 0xED], ['P66', 0xEE], ['P67', 0xEF],
        ['P70', 0xF8], ['P71', 0xF9], ['P72', 0xFA], ['P73', 0xFB],
        ['P74', 0xFC], ['P75', 0xFD], ['P76', 0xFE], ['P77', 0xFF],
        ['ELVD', 0xAE], ['EADC', 0xAD],
        ['PPCA', 0xBF], ['PLVD', 0xBE], ['PADC', 0xBD],
        ['CF', 0xDF], ['CR', 0xDE], ['CCF2', 0xDA], ['CCF1', 0xD9], ['CCF0', 0xD8]
      ],
      xdataMacros: STC15_XDATA_MACROS
    },
    stc8a8k64s4a12: {
      name: 'STC8A8K64S4A12',
      guard: 'C51LAB_SDCC_STC8A8K64S4A12_H',
      sfrs: [
        ['AUXR', 0x8E], ['AUXR2', 0x97], ['INTCLKO', 0x8F],
        ['P4', 0xC0], ['P5', 0xC8], ['P6', 0xE8], ['P7', 0xF8],
        ['P0M0', 0x94], ['P0M1', 0x93], ['P1M0', 0x92], ['P1M1', 0x91],
        ['P2M0', 0x96], ['P2M1', 0x95], ['P3M0', 0xB2], ['P3M1', 0xB1],
        ['P4M0', 0xB4], ['P4M1', 0xB3], ['P5M0', 0xCA], ['P5M1', 0xC9],
        ['P6M0', 0xCC], ['P6M1', 0xCB], ['P7M0', 0xE2], ['P7M1', 0xE1],
        ['IE2', 0xAF], ['IP2', 0xB5], ['IP2H', 0xB6], ['IPH', 0xB7], ['AUXINTIF', 0xEF],
        ['P_SW1', 0xA2], ['P_SW2', 0xBA], ['T2H', 0xD6], ['T2L', 0xD7],
        ['SADDR', 0xA9], ['SADEN', 0xB9], ['WDT_CONTR', 0xC1],
        ['ADC_CONTR', 0xBC], ['ADC_RES', 0xBD], ['ADC_RESL', 0xBE], ['ADCCFG', 0xDE],
        ['CCON', 0xD8], ['CMOD', 0xD9], ['CCAPM0', 0xDA], ['CCAPM1', 0xDB],
        ['CCAPM2', 0xDC], ['CCAPM3', 0xDD], ['CL', 0xE9], ['CH', 0xF9],
        ['CCAP0L', 0xEA], ['CCAP0H', 0xFA], ['CCAP1L', 0xEB], ['CCAP1H', 0xFB],
        ['CCAP2L', 0xEC], ['CCAP2H', 0xFC], ['CCAP3L', 0xED], ['CCAP3H', 0xFD],
        ['PCA_PWM0', 0xF2], ['PCA_PWM1', 0xF3], ['PCA_PWM2', 0xF4], ['PCA_PWM3', 0xF5],
        ['S2CON', 0x9A], ['S2BUF', 0x9B], ['SPSTAT', 0xCD], ['SPCTL', 0xCE], ['SPDAT', 0xCF],
        ['IAP_DATA', 0xC2], ['IAP_ADDRH', 0xC3], ['IAP_ADDRL', 0xC4],
        ['IAP_CMD', 0xC5], ['IAP_TRIG', 0xC6], ['IAP_CONTR', 0xC7],
        ['CMPCR1', 0xE6], ['CMPCR2', 0xE7],
        ['PWMCFG', 0xF1], ['PWMIF', 0xF6], ['PWMFDCR', 0xF7], ['PWMCR', 0xFE]
      ],
      aliases: [['T0L', 'TL0'], ['T0H', 'TH0'], ['T1L', 'TL1'], ['T1H', 'TH1']],
      macros: [['ADC_POWER', '0x80'], ['ADC_START', '0x40'], ['ADC_FLAG', '0x20'],
        ['ET2', '0x04'], ['ESPI', '0x02'], ['ES2', '0x01'],
        ['CBIF', '0x80'], ['ETADC', '0x40'],
        ['C0IF', '0x01'], ['C1IF', '0x02'], ['C2IF', '0x04'], ['C3IF', '0x08'],
        ['C4IF', '0x10'], ['C5IF', '0x20'], ['C6IF', '0x40'], ['C7IF', '0x80'],
        ['INVCMP', '0x80'], ['INVIO', '0x40'], ['ENFD', '0x20'], ['FLTFLIO', '0x10'],
        ['EFDI', '0x08'], ['FDCMP', '0x04'], ['FDIO', '0x02'], ['FDIF', '0x01'],
        ['ENPWM', '0x80'], ['ECBI', '0x40']],
      /* STC8 的扩展 SFR 在 0xFE00 之后，__sfr __at 同样只支持 80H~FFH */
      xdataComment: '\n/* 扩展 SFR 区（0xFE00 起）：__sfr __at 只支持 80H~FFH，\n'
        + '   这里用绝对地址的 xdata 指针宏代替。 */\n',
      xdataMacros: [
        ['I2CCFG', 'unsigned char', 0xFE80], ['I2CMSCR', 'unsigned char', 0xFE81],
        ['I2CMSST', 'unsigned char', 0xFE82], ['I2CTXD', 'unsigned char', 0xFE86],
        ['I2CRXD', 'unsigned char', 0xFE87],
        ['PWMCH', 'unsigned char', 0xFFF0], ['PWMCL', 'unsigned char', 0xFFF1],
        ['PWMCKS', 'unsigned char', 0xFFF2], ['TADCPH', 'unsigned char', 0xFFF3],
        ['TADCPL', 'unsigned char', 0xFFF4],
        /* SDCC 的 unsigned int 是小端，和硬件 {H,L} 顺序相反，
           这里只给字节宏；要 16 位访问请自己组合 H/L。 */
        ['PWM0T1H', 'unsigned char', 0xFF00], ['PWM0T1L', 'unsigned char', 0xFF01],
        ['PWM0T2H', 'unsigned char', 0xFF02], ['PWM0T2L', 'unsigned char', 0xFF03],
        ['PWM1T1H', 'unsigned char', 0xFF10], ['PWM1T1L', 'unsigned char', 0xFF11],
        ['PWM1T2H', 'unsigned char', 0xFF12], ['PWM1T2L', 'unsigned char', 0xFF13],
        ['PWM2T1H', 'unsigned char', 0xFF20], ['PWM2T1L', 'unsigned char', 0xFF21],
        ['PWM2T2H', 'unsigned char', 0xFF22], ['PWM2T2L', 'unsigned char', 0xFF23],
        ['PWM3T1H', 'unsigned char', 0xFF30], ['PWM3T1L', 'unsigned char', 0xFF31],
        ['PWM3T2H', 'unsigned char', 0xFF32], ['PWM3T2L', 'unsigned char', 0xFF33],
        ['PWM4T1H', 'unsigned char', 0xFF40], ['PWM4T1L', 'unsigned char', 0xFF41],
        ['PWM4T2H', 'unsigned char', 0xFF42], ['PWM4T2L', 'unsigned char', 0xFF43],
        ['PWM5T1H', 'unsigned char', 0xFF50], ['PWM5T1L', 'unsigned char', 0xFF51],
        ['PWM5T2H', 'unsigned char', 0xFF52], ['PWM5T2L', 'unsigned char', 0xFF53],
        ['PWM6T1H', 'unsigned char', 0xFF60], ['PWM6T1L', 'unsigned char', 0xFF61],
        ['PWM6T2H', 'unsigned char', 0xFF62], ['PWM6T2L', 'unsigned char', 0xFF63],
        ['PWM7T1H', 'unsigned char', 0xFF70], ['PWM7T1L', 'unsigned char', 0xFF71],
        ['PWM7T2H', 'unsigned char', 0xFF72], ['PWM7T2L', 'unsigned char', 0xFF73],
        ['PWM0CR', 'unsigned char', 0xFF04], ['PWM0HLD', 'unsigned char', 0xFF05],
        ['PWM1CR', 'unsigned char', 0xFF14], ['PWM1HLD', 'unsigned char', 0xFF15],
        ['PWM2CR', 'unsigned char', 0xFF24], ['PWM2HLD', 'unsigned char', 0xFF25],
        ['PWM3CR', 'unsigned char', 0xFF34], ['PWM3HLD', 'unsigned char', 0xFF35],
        ['PWM4CR', 'unsigned char', 0xFF44], ['PWM4HLD', 'unsigned char', 0xFF45],
        ['PWM5CR', 'unsigned char', 0xFF54], ['PWM5HLD', 'unsigned char', 0xFF55],
        ['PWM6CR', 'unsigned char', 0xFF64], ['PWM6HLD', 'unsigned char', 0xFF65],
        ['PWM7CR', 'unsigned char', 0xFF74], ['PWM7HLD', 'unsigned char', 0xFF75]
      ],
      bits: [
        ['P00', 0x80], ['P01', 0x81], ['P02', 0x82], ['P03', 0x83],
        ['P04', 0x84], ['P05', 0x85], ['P06', 0x86], ['P07', 0x87],
        ['P10', 0x90], ['P11', 0x91], ['P12', 0x92], ['P13', 0x93],
        ['P14', 0x94], ['P15', 0x95], ['P16', 0x96], ['P17', 0x97],
        ['P20', 0xA0], ['P21', 0xA1], ['P22', 0xA2], ['P23', 0xA3],
        ['P24', 0xA4], ['P25', 0xA5], ['P26', 0xA6], ['P27', 0xA7],
        ['P30', 0xB0], ['P31', 0xB1], ['P32', 0xB2], ['P33', 0xB3],
        ['P34', 0xB4], ['P35', 0xB5], ['P36', 0xB6], ['P37', 0xB7],
        ['P40', 0xC0], ['P41', 0xC1], ['P42', 0xC2], ['P43', 0xC3],
        ['P44', 0xC4], ['P45', 0xC5], ['P46', 0xC6], ['P47', 0xC7],
        ['P50', 0xC8], ['P51', 0xC9], ['P52', 0xCA], ['P53', 0xCB],
        ['P54', 0xCC], ['P55', 0xCD], ['P56', 0xCE], ['P57', 0xCF],
        ['P60', 0xE8], ['P61', 0xE9], ['P62', 0xEA], ['P63', 0xEB],
        ['P64', 0xEC], ['P65', 0xED], ['P66', 0xEE], ['P67', 0xEF],
        ['P70', 0xF8], ['P71', 0xF9], ['P72', 0xFA], ['P73', 0xFB],
        ['P74', 0xFC], ['P75', 0xFD], ['P76', 0xFE], ['P77', 0xFF],
        ['ELVD', 0xAE], ['EADC', 0xAD],
        ['PPCA', 0xBF], ['PLVD', 0xBE], ['PADC', 0xBD],
        ['CF', 0xDF], ['CR', 0xDE], ['CCF3', 0xDB], ['CCF2', 0xDA],
        ['CCF1', 0xD9], ['CCF0', 0xD8]
      ]
    }
  };

  function sdccChipHeader(chipId) {
    var spec = SDCC_CHIP_HEADERS[String(chipId || '').toLowerCase()];
    if (!spec) return '';
    var out = '/* MCU 实验台导出：' + spec.name + ' 的 SDCC SFR 头。\n'
      + '   地址取自芯片资料里的 ' + spec.name + '.H；标准 8051 SFR 由 <8051.h> 提供。\n'
      + '   源码可直接 #include <' + spec.name + '.H>，不要重复声明同名 sfr/sbit。 */\n'
      + '#ifndef ' + spec.guard + '\n'
      + '#define ' + spec.guard + '\n\n'
      + '#include <8051.h>\n\n';
    spec.sfrs.forEach(function (item) {
      out += '__sfr __at (' + hexValue(item[1]) + ') ' + item[0] + ';\n';
    });
    if (spec.aliases.length) out += '\n';
    spec.aliases.forEach(function (item) {
      out += '#define ' + item[0] + ' ' + item[1] + '\n';
    });
    if (spec.macros && spec.macros.length) {
      if (spec.aliases.length) out += '\n';
      spec.macros.forEach(function (item) {
        out += '#define ' + item[0] + ' ' + item[1] + '\n';
      });
    }
    if (spec.bits.length) out += '\n';
    spec.bits.forEach(function (item) {
      out += '__sbit __at (' + hexValue(item[1]) + ') ' + item[0] + ';\n';
    });
    if (spec.xdataMacros && spec.xdataMacros.length) {
      out += spec.xdataComment || ('\n/* 扩展 RAM 里的 PWM 寄存器；访问前需置 P_SW2 |= 0x80。\n'
        + '   16 位宏沿用芯片资料的 unsigned int 写法；SDCC 的 int 为小端，\n'
        + '   需要固定字节顺序时请用对应的 H/L 宏。 */\n');
      spec.xdataMacros.forEach(function (item) {
        out += '#define ' + item[0] + ' (*(' + item[1] + ' volatile __xdata *)'
          + hexValue(item[2]) + ')\n';
      });
    }
    out += '\n#endif\n';
    return out;
  }

  function sdccAddress(raw) {
    var s = text(raw).trim();
    return /^0x/i.test(s) ? parseInt(s, 16) : parseInt(s, 10);
  }

  function sdccSfrMap(content) {
    var map = {};
    var name;
    for (name in SDCC_SFR_ADDR) {
      if (Object.prototype.hasOwnProperty.call(SDCC_SFR_ADDR, name)) {
        map[name] = SDCC_SFR_ADDR[name];
      }
    }
    sdccMapCode(content, function (chunk) {
      var re = /\bsfr(?:16)?\s+([A-Za-z_]\w*)\s*=\s*(0x[0-9A-Fa-f]+|\d+)\s*;/g;
      var m;
      while ((m = re.exec(chunk))) {
        var addr = sdccAddress(m[2]);
        if (isFinite(addr)) map[m[1]] = addr;
      }
      return chunk;
    });
    return map;
  }

  /* 只对正常代码片段做替换，注释、字符串和字符常量原样保留。 */
  function sdccMapCode(source, fn) {
    var out = '';
    var chunk = '';
    var i = 0;
    var state = 'code';
    function flush() {
      if (chunk) {
        out += fn(chunk);
        chunk = '';
      }
    }
    while (i < source.length) {
      var ch = source.charAt(i);
      var next = source.charAt(i + 1);
      if (state === 'code') {
        if (ch === '/' && next === '/') {
          flush();
          out += '//';
          i += 2;
          state = 'line';
        } else if (ch === '/' && next === '*') {
          flush();
          out += '/*';
          i += 2;
          state = 'block';
        } else if (ch === '"') {
          flush();
          out += ch;
          i += 1;
          state = 'string';
        } else if (ch === "'") {
          flush();
          out += ch;
          i += 1;
          state = 'char';
        } else {
          chunk += ch;
          i += 1;
        }
      } else if (state === 'line') {
        out += ch;
        i += 1;
        if (ch === '\n') state = 'code';
      } else if (state === 'block') {
        out += ch;
        i += 1;
        if (ch === '*' && next === '/') {
          out += '/';
          i += 1;
          state = 'code';
        }
      } else if (state === 'string' || state === 'char') {
        out += ch;
        i += 1;
        if (ch === '\\' && i < source.length) {
          out += source.charAt(i);
          i += 1;
        } else if ((state === 'string' && ch === '"') || (state === 'char' && ch === "'")) {
          state = 'code';
        }
      }
    }
    flush();
    return out;
  }

  function sdccConvertSource(content) {
    var source = text(content);
    var sfrMap = sdccSfrMap(source);
    return sdccMapCode(source, function (chunk) {
      chunk = chunk.replace(/\bsfr16\s+([A-Za-z_]\w*)\s*=\s*(0x[0-9A-Fa-f]+|\d+)\s*;/g,
        function (all, name, raw) {
          var addr = sdccAddress(raw);
          if (!isFinite(addr) || addr < 0x80 || addr > 0xFE) return all;
          return '__sfr16 __at (' + hexValue(((addr + 1) << 8) | addr) + ') ' + name + ';';
        });
      chunk = chunk.replace(/\bsfr\s+([A-Za-z_]\w*)\s*=\s*(0x[0-9A-Fa-f]+|\d+)\s*;/g,
        function (all, name, raw) {
          var addr = sdccAddress(raw);
          return isFinite(addr) ? '__sfr __at (' + hexValue(addr) + ') ' + name + ';' : all;
        });
      chunk = chunk.replace(/\bsbit\s+([A-Za-z_]\w*)\s*=\s*([A-Za-z_]\w*)\s*\^\s*(\d+)\s*;/g,
        function (all, name, base, bit) {
          var addr = sfrMap[base];
          var bitNo = Number(bit);
          if (!isFinite(addr) || bitNo < 0 || bitNo > 7) return all;
          return '__sbit __at (' + hexValue(addr + bitNo) + ') ' + name + ';';
        });
      chunk = chunk.replace(/\binterrupt\s+(\d+)/g, '__interrupt ($1)');
      chunk = chunk.replace(/\busing\s+(\d+)/g, '__using ($1)');
      chunk = chunk.replace(/\b_at_\s+(0x[0-9A-Fa-f]+|\d+)/g, '__at ($1)');
      chunk = chunk.replace(/\b(code|data|xdata|idata|pdata|bdata)\b/g, '__$1');
      chunk = chunk.replace(/\bbit\b/g, '__bit');
      chunk = chunk.replace(/\breentrant\b/g, '__reentrant');
      return chunk;
    });
  }

  function sdccMakefile(snapshot) {
    var cFiles = sourceFiles(snapshot).filter(function (file) {
      return /\.c$/i.test(pathOf(file));
    }).map(pathOf);
    var sources = cFiles.length ? cFiles.join(' ') : 'main.c';
    return '# McuLab 导出：SDCC 8051 工程\n'
      + '# 需要 sdcc、packihx 和 GNU make；Windows 推荐在 MSYS2 / WSL 里运行。\n'
      + 'SDCC ?= sdcc\n'
      + 'PACKIHX ?= packihx\n'
      + 'CFLAGS = -mmcs51 --model-small -Iinclude\n'
      + 'SRCS = ' + sources + '\n'
      + 'RELS = $(SRCS:.c=.rel)\n\n'
      + 'all: firmware.hex\n\n'
      + '%.rel: %.c\n'
      + '\t$(SDCC) $(CFLAGS) -c $< -o $@\n\n'
      + 'firmware.ihx: $(RELS)\n'
      + '\t$(SDCC) $(CFLAGS) $(RELS) -o $@\n\n'
      + 'firmware.hex: firmware.ihx\n'
      + '\t$(PACKIHX) $< > $@\n\n'
      + 'clean:\n'
      + '\trm -f $(RELS) firmware.ihx firmware.hex firmware.lk firmware.map firmware.mem firmware.rst firmware.sym firmware.asm\n';
  }

  function keilReadme(base, chip) {
    chip = chip || CHIP_PROFILES.stc89c52rc;
    var compat = chip.compatHeader
      ? '\n5. 包内 `include/REGX52.H` 是兼容垫片：它只做 `#include <'
        + (chip.compatInclude || chip.registerFile) + '>`。'
        + (chip.id === 'stc8a8k64s4a12'
          ? '包内已附带 `include/' + chip.registerFile + '`，并在工程 Include Paths 里加入了 `include`；'
            + '如果仍提示找不到这个头，检查 `Options for Target → C51 → Include Paths` 是否包含 `.\\include`。'
          : '芯片资料里的头文件默认在 C51 的头文件子目录，而 IDE 默认只查 `C51\\INC`；'
            + '如果编译报 `C318: can\'t open file \'' + (chip.compatInclude || chip.registerFile) + '\'`，'
            + '把芯片头文件目录加入 `Include Paths`，'
            + '或把该目录里的 `' + (chip.compatInclude || chip.registerFile) + '` / `' + chip.registerFile
            + '` 复制到 `C51\\INC`。')
        + '\n'
      : '';
    return '# ' + base + ' · C51 工程（.uvproj）\n\n'
      + '这是 MCU 实验台从「' + chip.name + '」工程导出的 C51 工程，源码按原路径放在本目录下。\n\n'
      + '## 打开与编译\n\n'
      + '1. 双击 `' + base + '.uvproj`，用兼容该格式的 51 集成开发环境（配 C51 工具链）打开。\n'
      + '2. ' + chip.keilHint + '\n'
      + '3. `Project → Build Target`（F7）编译，勾选 `Create HEX File`，'
      + 'HEX 默认在 `build/` 目录下。\n'
      + '4. 如果 IDE 提示缺少 `STARTUP.A51`，在 `Options for Target → Device` 里'
      + '复制启动代码，或从工具链的 `C51\\LIB` 目录把 `STARTUP.A51` 加进工程。\n'
      + compat + '\n'
      + '## 烧录\n\n'
      + '本工程只生成工程文件和 HEX，不包含烧录器。' + chip.name
      + ' 用配套的串口下载工具：'
      + '选 HEX → 选串口 → 点下载 → 给板子重新上电。没有真板时不要期待软件内直接烧录。\n\n'
      + '## 编码\n\n'
      + '源码按 MCU 实验台里记录的编码导出；如果 IDE 里中文注释乱码，'
      + '在 `Edit → Configuration → Encoding` 里选 GBK 或 UTF-8。\n';
  }

  function sdccReadme(chip) {
    chip = chip || CHIP_PROFILES.stc89c52rc;
    var chipHeaderText = '';
    if (chip.id === 'stc15f2k60s2') {
      chipHeaderText = '## STC15 芯片头\n\n'
        + '本包附带 `include/STC15F2K60S2.H` 和 `include/STC15.H`，按芯片资料中的寄存器地址表'
        + '提供 STC15 扩展 SFR（`AUXR`、`IE2`、`P4`/`P5`、`S2CON`、`SPCTL`、`ADC_CONTR`、`CCAPM0` 等）'
        + '和常用位名（`P40`~`P47`、`ELVD`、`CCF0` 等），以及 `PWMC`、`PWMCH`、`PWMCL`、`PWMCKS`'
        + ' 和 `PWM2T1`~`PWM7CR` 等扩展 RAM 宏（宏体已用 `__xdata`）。这些扩展 RAM 宏在读写前需置 `P_SW2 |= 0x80`；'
        + '16 位宏沿用芯片资料的 `unsigned int` 写法，SDCC 为小端，需要固定字节顺序时请改用对应的 H/L 宏。'
        + '源码可直接 `#include <STC15F2K60S2.H>`；'
        + '`REGX52.H` 仍只包含标准 8051 SFR。不要同时手动重复声明同名 `sfr` / `sbit`。\n\n';
    } else if (chip.id === 'stc12c5a60s2') {
      chipHeaderText = '## STC12 芯片头\n\n'
        + '本包附带 `include/STC12C5A60S2.H` 和 `include/STC12.H`，按芯片资料中的寄存器地址表'
        + '提供 STC12 扩展 SFR（`AUXR`、`AUXR1`、`P4`、`S2CON`、`BRT`、`SPCTL`、`ADC_CONTR`、`CCAPM0` 等）'
        + '和常用位名（`P40`~`P47`、`ELVD`、`CCF0` 等）。源码可直接 `#include <STC12C5A60S2.H>`；'
        + '`REGX52.H` 仍只包含标准 8051 SFR。不要同时手动重复声明同名 `sfr` / `sbit`。\n\n';
    } else if (chip.id === 'stc8a8k64s4a12') {
      chipHeaderText = '## STC8 芯片头\n\n'
        + '本包附带 `include/STC8A8K64S4A12.H`，按芯片资料中的寄存器地址表提供 STC8 扩展 SFR'
        + '（`P4`～`P7`、`P0M0/P0M1`～`P7M0/P7M1`、`AUXR`、`AUXR2`、`IE2`、`IP2`、`IP2H`、'
        + '`AUXINTIF`、`INTCLKO`、`T2H/T2L`、`P_SW1`、`P_SW2` 等）和 `P00`～`P77` 位名。'
        + '标准 8051 SFR 仍来自 `<8051.h>`。源码可直接 `#include <STC8A8K64S4A12.H>`；'
        + '`REGX52.H` 仍只包含标准 8051 SFR，不会带入 P4～P7 或端口模式寄存器。'
        + '不要同时手动重复声明同名 `sfr` / `sbit`。\n\n';
    }
    return '# SDCC 8051 工程（实验性）\n\n'
      + '目标芯片：`' + chip.name + '`（' + chip.flash + ' Flash、' + chip.sram + ' SRAM、12 MHz）。\n\n'
      + '这是 MCU 实验台导出的 SDCC 工程骨架，适合想把代码带到免费工具链里继续实验的人。\n\n'
      + '## 编译\n\n'
      + '需要 `sdcc`、`packihx` 和 GNU make。Windows 推荐在 MSYS2 或 WSL 里运行：\n\n'
      + '```sh\nmake\n```\n\n'
      + '生成 `firmware.hex`。没有 `make` 时，可以手动执行 `Makefile` 里的三条命令。\n\n'
      + chipHeaderText
      + '## 和 C51 源码的差异\n\n'
      + '`include/REGX52.H` 和 `include/reg52.h` 只是把 SDCC 自带的 `<8051.h>` 包一层，'
      + '所以 `#include <REGX52.H>` 的标准 C51 子集可以直接编译。\n\n'
      + '导出 SDCC 包时会自动把源码里的 C51 扩展写法改成 SDCC 写法（C51 工程包不受影响）：\n\n'
      + '- `sfr P1 = 0x90;` → `__sfr __at (0x90) P1;`\n'
      + '- `sfr16 T2 = 0xCC;` → `__sfr16 __at (0xCDCC) T2;`（按低字节地址 + 高字节地址打包）\n'
      + '- `sbit LED = P1^0;` → `__sbit __at (0x90) LED;`（按 SFR 地址 + 位号换算）\n'
      + '- `void timer0() interrupt 1` → `void timer0() __interrupt (1)`\n'
      + '- `using 1` / `_at_ 0x20` → `__using (1)` / `__at (0x20)`\n'
      + '- `code` / `data` / `xdata` / `idata` / `pdata` / `bdata` / `bit` → '
      + '`__code` / `__data` / `__xdata` / `__idata` / `__pdata` / `__bdata` / `__bit`\n\n'
      + '注释和字符串里的同名文字不会被改写。`sfr16` 会按上面的规则转成 `__sfr16`；'
      + '项目头文件里的 `#define` 宏体也会经过同一套关键字转换，例如扩展 RAM 宏里的 `xdata` 会变成 `__xdata`。'
      + 'STC15 芯片头还会带入 `PWMC`、`PWMCH`、`PWMCL`、`PWMCKS` 和 `PWM2T1`~`PWM7CR` 等常用扩展 RAM 宏；'
      + '访问这些宏前需置 `P_SW2 |= 0x80`。16 位宏沿用芯片资料写法，而 SDCC 的 `int` 为小端，'
      + '需要固定字节顺序时请改用对应的 H/L 宏。'
      + '芯片资料里的其它自定义宏不会逐条搬运；如果源码没有包含芯片头、又依赖 STC12/STC15 专有 SFR，'
      + '可按上面的 `__sfr` 写法补声明。\n\n'
      + '## 验证范围\n\n'
      + '在 SDCC 4.4.0 上，带芯片头的 STC12 / STC15 / STC8 三套实际导出包已经跑通 `sdcc -c`、`sdcc` 链接和 `packihx`，'
      + '分别生成 440 B / 448 B / 414 B 的 `firmware.hex`。这验证的是导出器改写后的关键字、芯片头地址和 Makefile 链路；'
      + '芯片头覆盖芯片资料里的 SFR 地址，但不代表仿真器已建模所有对应外设。\n\n'
      + '## 目标芯片说明\n\n' + chip.sdccHint + '\n\n'
      + '## 烧录\n\n'
      + '本工程只生成 SDCC 工程和 HEX，不包含烧录器；' + chip.name
      + ' 请用配套的串口下载工具冷启动下载。\n';
  }

  function build(snapshot, kind) {
    var files = sourceFiles(snapshot);
    if (!files.length) throw new Error('工程里没有可导出的 .c / .h / .inc / .s / .asm / .a51 文件');
    var base = safeBase(snapshot && snapshot.name);
    var chip = chipProfile(snapshot && snapshot.chipId);
    if (kind === 'keil') {
      var keilFiles = [
        { name: base + '.uvproj', content: keilProject(snapshot, base, chip) },
        { name: 'README-导入C51工程.md', content: keilReadme(base, chip) }
      ];
      if (chip.c51Header) {
        keilFiles.splice(1, 0, {
          name: 'include/' + chip.registerFile,
          content: stc8C51Header()
        });
      }
      if (chip.compatHeader) {
        keilFiles.splice(chip.c51Header ? 2 : 1, 0, {
          name: 'include/REGX52.H',
          content: compatHeader(chip)
        });
      }
      return {
        kind: 'keil',
        base: base,
        chip: chip,
        sources: files.map(function (file) {
          return { path: pathOf(file), content: file.content, record: file };
        }),
        generated: keilFiles
      };
    }
    if (kind === 'sdcc') {
      var generated = [
        { name: 'Makefile', content: sdccMakefile(snapshot) },
        { name: 'include/REGX52.H', content: '#ifndef C51LAB_REGX52_H\n#define C51LAB_REGX52_H\n#include <8051.h>\n#endif\n' },
        { name: 'include/reg52.h', content: '#ifndef C51LAB_REG52_H\n#define C51LAB_REG52_H\n#include <8051.h>\n#endif\n' }
      ];
      if (SDCC_CHIP_HEADERS[chip.id]) {
        generated.push({ name: 'include/' + chip.name + '.H', content: sdccChipHeader(chip.id) });
        if (chip.id === 'stc15f2k60s2') {
          generated.push({
            name: 'include/STC15.H',
            content: '#ifndef C51LAB_STC15_ALIAS_H\n#define C51LAB_STC15_ALIAS_H\n#include <STC15F2K60S2.H>\n#endif\n'
          });
        } else if (chip.id === 'stc12c5a60s2') {
          generated.push({
            name: 'include/STC12.H',
            content: '#ifndef C51LAB_STC12_ALIAS_H\n#define C51LAB_STC12_ALIAS_H\n#include <STC12C5A60S2.H>\n#endif\n'
          });
        }
      }
      generated.push({ name: 'README-SDCC.md', content: sdccReadme(chip) });
      return {
        kind: 'sdcc',
        base: base,
        chip: chip,
        sources: files.map(function (file) {
          var path = pathOf(file);
          var content = /\.(c|h|inc)$/i.test(path) ? sdccConvertSource(file.content) : file.content;
          return { path: path, content: content, record: file };
        }),
        generated: generated
      };
    }
    throw new Error('未知的导出类型：' + kind);
  }

  return {
    build: build,
    keilProject: keilProject,
    sdccMakefile: sdccMakefile,
    sdccConvertSource: sdccConvertSource,
    safeBase: safeBase,
    chipProfile: chipProfile,
    CHIP_PROFILES: CHIP_PROFILES
  };
}));
