/* ==========================================================================
 * STM32F103C8T6 芯片模型（预览版 M1）
 *
 * 依赖 src/arm.js 的 ThumbCore，通过 periph 接口接收外设访问。
 * 已建模：RCC 时钟树、GPIOA/B/C、SysTick、NVIC 最小异常、USART1 发送、TIM2（计数/PWM/更新中断）、EXTI 外部中断、ADC1（规则通道）、SPI1（主机帧级收发）。
 * 未建模：TIM1/3/4、CAN、USB、DMA、ADC 注入通道、SPI 从机/半双工/CRC/I2S、位带、低功耗。
 * 未建模的外设地址一律抛 ArmError，不静默返回 0。
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./arm.js'));
  else root.STM32F103 = factory(root.ARM);
})(typeof self !== 'undefined' ? self : this, function (ARM) {
  'use strict';

  var FLASH_BASE = 0x08000000;
  var SRAM_BASE = 0x20000000;
  var RCC_BASE = 0x40021000;
  var AFIO_BASE = 0x40010000;
  var EXTI_BASE = 0x40010400;
  var GPIO_BASE = { A: 0x40010800, B: 0x40010C00, C: 0x40011000 };
  var USART1_BASE = 0x40013800;
  var TIM2_BASE = 0x40000000;
  var ADC1_BASE = 0x40012400;
  var FLASH_R_BASE = 0x40022000;
  var SYSTICK_BASE = 0xE000E010;
  var NVIC_BASE = 0xE000E100;
  var SCB_BASE = 0xE000ED00;

  var TIM2_IRQN = 28;          /* NVIC ISER 第 28 位 */
  var TIM2_EXCEPTION = 44;     /* 异常号 = IRQn + 16 */
  /* ADC1_2 共用一根中断线，异常 34 */
  var ADC_IRQN = 18;
  var ADC_EXCEPTION = 34;
  /* ADC 时钟 = PCLK2 / ADCPRE，ADCPRE 两位在 RCC_CFGR 的 15:14 */
  var ADCPRE = [2, 4, 6, 8];
  /* 采样时间编码 000~111，单位 ADC 时钟周期；采样 + 12.5 就是一次转换 */
  var ADC_SMP_CYCLES = [1.5, 7.5, 13.5, 28.5, 41.5, 55.5, 71.5, 239.5];
  /* 通道 → 引脚：0~7 是 PA0~PA7，8/9 是 PB0/PB1；10~15 在 48 脚封装上没引出 */
  var ADC_CH_PIN = [
    ['A', 0], ['A', 1], ['A', 2], ['A', 3], ['A', 4], ['A', 5], ['A', 6], ['A', 7],
    ['B', 0], ['B', 1]
  ];
  var VREF_MV = 3300;
  /* 内部通道：16 温度传感器（25 °C 典型 1.43 V）、17 内部参考（1.20 V），都要 TSVREFE */
  var ADC_INTERNAL_MV = { 16: 1430, 17: 1200 };
  /* SPI1：APB2 上的主机。默认 NSS/SCK/MISO/MOSI = PA4~PA7，重映射后到 PA15/PB3/PB4/PB5 */
  var SPI1_BASE = 0x40013000;
  var SPI_IRQN = 35;
  var SPI_EXCEPTION = 51;      /* 异常号 = IRQn + 16 */
  /* BR[2:0] → SCK = PCLK2 / 2 / 4 / 8 / 16 / 32 / 64 / 128 / 256 */
  var SPI_BR_DIV = [2, 4, 8, 16, 32, 64, 128, 256];
  var SPI1_PINS = [
    { nss: ['A', 4], sck: ['A', 5], miso: ['A', 6], mosi: ['A', 7] },
    { nss: ['A', 15], sck: ['B', 3], miso: ['B', 4], mosi: ['B', 5] }
  ];
  /* EXTI 线 → [IRQn, 异常号]：0~4 各占一根，5~9 共用 23，10~15 共用 40 */
  var EXTI_IRQ = [
    [6, 22], [7, 23], [8, 24], [9, 25], [10, 26],
    [23, 39], [23, 39], [23, 39], [23, 39], [23, 39],
    [40, 56], [40, 56], [40, 56], [40, 56], [40, 56], [40, 56]
  ];
  /* TIM2_REMAP（AFIO_MAPR bit9:8）：00 不重映射 / 01 部分 / 10 完全 / 11 保留 */
  var TIM2_REMAP_PINS = [
    [['A', 0], ['A', 1], ['A', 2], ['A', 3]],
    [['A', 15], ['B', 3], ['A', 2], ['A', 3]],
    [['A', 15], ['B', 3], ['B', 10], ['B', 11]]
  ];

  var APB2_BIT = { A: 2, B: 3, C: 4 };
  var HSE_HZ = 8000000;
  var HSI_HZ = 8000000;

  function inRange(addr, base, size) {
    return addr >= base && addr < base + size;
  }

  var HPRE = [1, 1, 1, 1, 1, 1, 1, 1, 2, 4, 8, 16, 64, 128, 256, 512];
  var PPRE = [1, 1, 1, 1, 2, 4, 8, 16];
  var PLLMUL = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 16];

  function STM32F103(options) {
    var o = options || {};
    this.ledPort = o.ledPort || 'C';
    this.ledPin = o.ledPin === undefined ? 13 : o.ledPin;
    this.ledActiveLow = o.ledActiveLow !== false;
    /* 板级按键：一组 4×4 矩阵（行/列各 4 脚）加若干独立按键，一律「按下接地」。
       行列表由板卡层给出，内核只按表算电平，不写死某一块板。 */
    this.keyRows = o.keyRows || [['B', 0], ['B', 1], ['B', 2], ['B', 3]];
    this.keyCols = o.keyCols || [['B', 4], ['B', 5], ['B', 6], ['B', 7]];
    this.padKeys = o.padKeys || [['A', 0], ['B', 8], ['B', 9], ['B', 10]];
    this.keyPort = o.keyPort || this.padKeys[0][0];
    this.keyPin = o.keyPin === undefined ? this.padKeys[0][1] : o.keyPin;

    var self = this;
    this.cpu = new ARM.ThumbCore({
      flashSize: 0x10000,
      sramSize: 0x5000,
      periph: this,
      onExceptionReturn: function (value) { self.leaveException(value); }
    });

    this.board = {
      led: false,
      key: false,
      /* 独立按键：'A0' → true 表示按下；矩阵键：matrix[行][列] */
      keys: {},
      matrix: [],
      tx: [],
      faults: [],
      pwm: []
    };
    for (var mr = 0; mr < this.keyRows.length; mr++) {
      var mline = [];
      for (var mc = 0; mc < this.keyCols.length; mc++) mline.push(false);
      this.board.matrix.push(mline);
    }

    this.reset();
  }

  /* ---------- 复位 ---------- */

  STM32F103.prototype.reset = function () {
    this.rcc = {
      cr: 0x00000083,      /* HSION=1、HSITRIM=16、HSIRDY=1 */
      cfgr: 0x00000000,
      apb2enr: 0x00000000,
      apb1enr: 0x00000000,
      bdcr: 0x00000000,
      csr: 0x0C000000
    };
    this.gpio = {};
    for (var p in GPIO_BASE) {
      if (!Object.prototype.hasOwnProperty.call(GPIO_BASE, p)) continue;
      this.gpio[p] = { crl: 0x44444444, crh: 0x44444444, odr: 0, lckr: 0 };
    }
    this.usart1 = { sr: 0x000000C0, dr: 0, brr: 0, cr1: 0, cr2: 0, cr3: 0 };
    /* FLASH 接口：只模拟 ACR 的预取与等待周期，SR 恒为「不忙」。
       真实固件开 72 MHz 前都会写 LATENCY_2，不认这个寄存器就跑不下去。 */
    this.flashIf = { acr: 0x00000030, keyr: 0, sr: 0, cr: 0, ar: 0 };
    this.systick = { ctrl: 0x00000004, load: 0, val: 0, countflag: false };
    this.afio = { mapr: 0, exticr: [0, 0, 0, 0] };
    /* EXTI：IMR/EMR/RTSR/FTSR/PR 各 16 位；last 是上一次采样到的引脚电平 */
    this.exti = {
      imr: 0, emr: 0, rtsr: 0, ftsr: 0, pr: 0,
      last: [], count: 0, rises: 0, falls: 0, edges: []
    };
    /* 复用输出引脚：由外设（目前只有 TIM2）驱动的掩码与电平 */
    this.afMask = { A: 0, B: 0, C: 0 };
    this.afLevel = { A: 0, B: 0, C: 0 };
    /* 引脚上的模拟电压（mV）：ADC 读这里，与 GPIO 的数字模式无关。
       板上 PA4 接电位器，默认停在中点 1.65 V。 */
    this.analog = {};
    for (var ap in GPIO_BASE) {
      if (!Object.prototype.hasOwnProperty.call(GPIO_BASE, ap)) continue;
      this.analog[ap] = [];
      for (var an = 0; an < 16; an++) this.analog[ap].push(0);
    }
    this.analog.A[4] = 1650;
    /* ADC1：SR/CR1/CR2/SMPR/SQR/DR；时序按 ADC 半时钟累计，remain 也是半周期单位 */
    this.adc = {
      sr: 0, cr1: 0, cr2: 0, smpr1: 0, smpr2: 0,
      sqr1: 0, sqr2: 0, sqr3: 0, htr: 0x0FFF, ltr: 0, dr: 0,
      acc: 0, phase: 0, remain: 0,     /* phase：0 空闲 / 1 上电稳定 / 2 校准 / 3 转换 */
      seqPos: 0, seqLen: 1, calibrated: false,
      conversions: 0, eocCount: 0, awdCount: 0, ticks: 0
    };
    /* SPI1：CR1/CR2/SR/DR；复位时 TX 缓冲是空的（SR.TXE=1）。
       busy 表示一帧正在移位（BSY），bitLeft 是还剩几个 SCK 位。 */
    this.spi = {
      cr1: 0, cr2: 0, sr: 0x02, dr: 0, crcpr: 0,
      tx: 0, rx: 0, busy: false, bitLeft: 0, acc: 0, ovrPend: false,
      frames: 0, txCount: 0, rxCount: 0, overruns: 0, modfCount: 0,
      log: []
    };
    this.tim2 = {
      cr1: 0, cr2: 0, smcr: 0, dier: 0, sr: 0, ccmr1: 0, ccmr2: 0, ccer: 0,
      cnt: 0, psc: 0, arr: 0xFFFF, ccr: [0, 0, 0, 0],
      /* 影子寄存器：PSC 总是下个更新生效；ARR 看 ARPE；CCR 看 OCxPE */
      pscAct: 0, arrAct: 0xFFFF, ccrAct: [0, 0, 0, 0],
      pscCnt: 0, updates: 0, level: [0, 0, 0, 0],
      /* CCMR / CCER 的派生缓存，逐拍计数时直接读数组 */
      ccs: [0, 0, 0, 0], ocm: [0, 0, 0, 0], ope: [false, false, false, false],
      pol: [0, 0, 0, 0], cce: [0, 0, 0, 0],
      unsupported: false
    };
    this.tim2Fraction = 0;
    this.pendingTim2 = false;
    this.tickTime = null;
    this.board.pwm = [];
    for (var ch = 0; ch < 4; ch++) {
      this.board.pwm.push({
        ch: ch + 1, port: 'A', pin: ch, level: 0, driven: false, base: 0, edges: []
      });
    }
    this.nvic = { iser: 0, iser1: 0, ispr: 0, ispr1: 0, ipr: {} };
    this.vtor = FLASH_BASE;
    this.pendingSysTick = false;
    this.interrupts = 0;
    this.inHandler = false;
    this.activeException = -1;
    this.systickFraction = 0;
    this.cycles = 0;
    this.board.led = false;
    this.board.tx.length = 0;
    this.board.faults.length = 0;
    this.cpu.reset();
  };

  STM32F103.prototype.load = function (bytes, addr) {
    this.cpu.loadImage(bytes, addr === undefined ? FLASH_BASE : addr);
    this.reset();
  };

  STM32F103.prototype.read32 = function (addr) {
    addr = addr >>> 0;
    if (inRange(addr, GPIO_BASE.A, 0x400) || inRange(addr, GPIO_BASE.B, 0x400) ||
      inRange(addr, GPIO_BASE.C, 0x400)) {
      var port = inRange(addr, GPIO_BASE.A, 0x400) ? 'A' :
        inRange(addr, GPIO_BASE.B, 0x400) ? 'B' : 'C';
      return this.readGpio(port, addr - GPIO_BASE[port]);
    }
    if (inRange(addr, RCC_BASE, 0x400)) return this.readRcc(addr - RCC_BASE);
    if (inRange(addr, USART1_BASE, 0x400)) return this.readUsart1(addr - USART1_BASE);
    if (inRange(addr, TIM2_BASE, 0x400)) return this.readTim2(addr - TIM2_BASE);
    if (inRange(addr, AFIO_BASE, 0x400)) return this.readAfio(addr - AFIO_BASE);
    if (inRange(addr, EXTI_BASE, 0x400)) return this.readExti(addr - EXTI_BASE);
    if (inRange(addr, ADC1_BASE, 0x400)) return this.readAdc(addr - ADC1_BASE);
    if (inRange(addr, SPI1_BASE, 0x400)) return this.readSpi(addr - SPI1_BASE);
    if (inRange(addr, SYSTICK_BASE, 0x10)) return this.readSystick(addr - SYSTICK_BASE);
    if (inRange(addr, NVIC_BASE, 0x300)) return this.readNvic(addr - NVIC_BASE);
    if (inRange(addr, SCB_BASE, 0x100)) return this.readScb(addr - SCB_BASE);
    if (inRange(addr, FLASH_R_BASE, 0x400)) return this.readFlashIf(addr - FLASH_R_BASE);
    throw new ARM.ArmError('访问未建模外设（当前只有 RCC/AFIO/EXTI/GPIO/SysTick/NVIC/USART1/TIM2/ADC1/SPI1/FLASH 接口）', addr);
  };

  STM32F103.prototype.write32 = function (addr, value) {
    addr = addr >>> 0;
    value = value >>> 0;
    if (inRange(addr, GPIO_BASE.A, 0x400) || inRange(addr, GPIO_BASE.B, 0x400) ||
      inRange(addr, GPIO_BASE.C, 0x400)) {
      var port = inRange(addr, GPIO_BASE.A, 0x400) ? 'A' :
        inRange(addr, GPIO_BASE.B, 0x400) ? 'B' : 'C';
      return this.writeGpio(port, addr - GPIO_BASE[port], value);
    }
    if (inRange(addr, RCC_BASE, 0x400)) return this.writeRcc(addr - RCC_BASE, value);
    if (inRange(addr, USART1_BASE, 0x400)) return this.writeUsart1(addr - USART1_BASE, value);
    if (inRange(addr, TIM2_BASE, 0x400)) return this.writeTim2(addr - TIM2_BASE, value);
    if (inRange(addr, AFIO_BASE, 0x400)) return this.writeAfio(addr - AFIO_BASE, value);
    if (inRange(addr, EXTI_BASE, 0x400)) return this.writeExti(addr - EXTI_BASE, value);
    if (inRange(addr, ADC1_BASE, 0x400)) return this.writeAdc(addr - ADC1_BASE, value);
    if (inRange(addr, SPI1_BASE, 0x400)) return this.writeSpi(addr - SPI1_BASE, value);
    if (inRange(addr, SYSTICK_BASE, 0x10)) return this.writeSystick(addr - SYSTICK_BASE, value);
    if (inRange(addr, NVIC_BASE, 0x300)) return this.writeNvic(addr - NVIC_BASE, value);
    if (inRange(addr, SCB_BASE, 0x100)) return this.writeScb(addr - SCB_BASE, value);
    if (inRange(addr, FLASH_R_BASE, 0x400)) return this.writeFlashIf(addr - FLASH_R_BASE, value);
    throw new ARM.ArmError('访问未建模外设（当前只有 RCC/AFIO/EXTI/GPIO/SysTick/NVIC/USART1/TIM2/ADC1/SPI1/FLASH 接口）', addr);
  };

  /* FLASH 接口：ACR 按位存（LATENCY 三位 + PRFTBE），SR 恒 0（不忙、无错误），
     KEYR/CR/AR 只是寄存，不模拟真实擦写——虚拟 Flash 走装载器写入。 */
  STM32F103.prototype.readFlashIf = function (off) {
    switch (off) {
      case 0x00: return this.flashIf.acr >>> 0;
      case 0x04: return this.flashIf.keyr >>> 0;
      case 0x0C: return 0;
      case 0x10: return this.flashIf.cr >>> 0;
      case 0x14: return this.flashIf.ar >>> 0;
      case 0x1C: return 0x03FF03FF;
      case 0x20: return 0;
      default: return 0;
    }
  };

  STM32F103.prototype.writeFlashIf = function (off, value) {
    switch (off) {
      case 0x00: this.flashIf.acr = value & 0x3F; return;
      case 0x04: this.flashIf.keyr = value >>> 0; return;
      case 0x10: this.flashIf.cr = value & 0xFFFF; return;
      case 0x14: this.flashIf.ar = value >>> 0; return;
      default: return;
    }
  };

  STM32F103.prototype.read8 = function (addr) {
    var word = this.read32(addr & 0xFFFFFFFC);
    return (word >>> ((addr & 3) * 8)) & 0xFF;
  };

  STM32F103.prototype.write8 = function (addr, value) {
    var base = addr & 0xFFFFFFFC;
    var shift = (addr & 3) * 8;
    var word = this.read32(base);
    word = (word & ~(0xFF << shift)) | ((value & 0xFF) << shift);
    this.write32(base, word >>> 0);
  };

  STM32F103.prototype.read16 = function (addr) {
    var word = this.read32(addr & 0xFFFFFFFC);
    return (addr & 2) ? (word >>> 16) & 0xFFFF : word & 0xFFFF;
  };

  STM32F103.prototype.write16 = function (addr, value) {
    var base = addr & 0xFFFFFFFC;
    var word = this.read32(base);
    word = (addr & 2) ? ((word & 0xFFFF) | ((value & 0xFFFF) << 16)) :
      ((word & 0xFFFF0000) | (value & 0xFFFF));
    this.write32(base, word >>> 0);
  };

  /* ---------- RCC ---------- */

  STM32F103.prototype.hseReady = function () { return true; };
  STM32F103.prototype.pllReady = function () {
    return (this.rcc.cr & 0x01000000) !== 0;
  };

  STM32F103.prototype.sysclk = function () {
    var sw = this.rcc.cfgr & 3;
    if (sw === 1) return this.hseReady() ? HSE_HZ : HSI_HZ;
    if (sw === 2) {
      if (!this.pllReady()) return HSI_HZ;
      var mul = PLLMUL[(this.rcc.cfgr >>> 18) & 0xF];
      var src = (this.rcc.cfgr & 0x00010000) ? HSE_HZ : HSI_HZ / 2;
      return src * mul;
    }
    return HSI_HZ;
  };

  STM32F103.prototype.hclk = function () {
    return this.sysclk() / HPRE[(this.rcc.cfgr >>> 4) & 0xF];
  };

  STM32F103.prototype.pclk1 = function () {
    return this.hclk() / PPRE[(this.rcc.cfgr >>> 8) & 7];
  };

  STM32F103.prototype.pclk2 = function () {
    return this.hclk() / PPRE[(this.rcc.cfgr >>> 11) & 7];
  };

  STM32F103.prototype.readRcc = function (off) {
    switch (off) {
      case 0x00:
        /* cr 里只存命令位（HSION/HSIRDY/HSEON/PLLON），就绪位在读的时候合成，
           免得把 PLLRDY 写回 cr 又把 PLLON 的判定搅乱。 */
        return ((this.rcc.cr & 0x0101FFFF) |
          (this.pllReady() ? 0x02000000 : 0) |
          (this.hseReady() ? 0x00020000 : 0) | 0x00000083) >>> 0;
      case 0x04: {
        var sw = this.rcc.cfgr & 3;
        var sws = (sw === 2 && this.pllReady()) ? 2 : (sw === 1 && this.hseReady() ? 1 : 0);
        return ((this.rcc.cfgr & 0x3FFFFFF3) | (sws << 2)) >>> 0;
      }
      case 0x08: return 0;                    /* CIR */
      case 0x18: return this.rcc.apb2enr >>> 0;
      case 0x1C: return this.rcc.apb1enr >>> 0;
      case 0x20: return this.rcc.bdcr >>> 0;
      case 0x24: return this.rcc.csr >>> 0;
      default: return 0;
    }
  };

  STM32F103.prototype.writeRcc = function (off, value) {
    switch (off) {
      case 0x00:
        this.rcc.cr = (value & 0x01010000) | 0x00000083;
        return;
      case 0x04:
        this.rcc.cfgr = value & 0x3FFFFFF3;
        return;
      case 0x18:
        this.rcc.apb2enr = value & 0x007FFFFF;
        /* 开关 GPIO 时钟会让引脚电平口径变化，只校准基准、不报边沿 */
        this.extiSample(true);
        return;
      case 0x1C:
        this.rcc.apb1enr = value & 0x1FFFFFFF;
        return;
      case 0x20:
        this.rcc.bdcr = value & 0x00018300;
        return;
      case 0x24:
        this.rcc.csr = value & 0x01FF0000;
        return;
      default:
        return;
    }
  };

  STM32F103.prototype.gpioClockOn = function (port) {
    return (this.rcc.apb2enr & (1 << APB2_BIT[port])) !== 0;
  };

  /* ---------- GPIO ---------- */

  STM32F103.prototype.pinMode = function (port, pin) {
    var g = this.gpio[port];
    var word = pin < 8 ? g.crl : g.crh;
    var shift = (pin & 7) * 4;
    return {
      mode: (word >>> shift) & 3,
      cnf: (word >>> (shift + 2)) & 3
    };
  };

  /* 引脚「本来」的电平：输出脚看 ODR / 复用，输入脚只看上下拉。
     按键短接是在这之上再算的，见 pinLevel。 */
  STM32F103.prototype.driveLevel = function (port, pin) {
    var g = this.gpio[port];
    if (!g || !this.gpioClockOn(port)) return 0;
    var m = this.pinMode(port, pin);
    if (m.mode === 0) {
      if (m.cnf === 2) return 1;                 /* 上拉 */
      return 0;                                  /* 下拉 / 浮空 */
    }
    if (this.afMask[port] & (1 << pin)) return (this.afLevel[port] & (1 << pin)) ? 1 : 0;
    return (g.odr & (1 << pin)) ? 1 : 0;
  };

  /* 矩阵键：按下的键把行脚与列脚短接，哪一侧被拉低另一侧就读 0（真板就这样扫描） */
  STM32F103.prototype.keypadIndex = function (port, pin) {
    var i;
    for (i = 0; i < this.keyRows.length; i++) {
      if (this.keyRows[i][0] === port && this.keyRows[i][1] === pin) return ['row', i];
    }
    for (i = 0; i < this.keyCols.length; i++) {
      if (this.keyCols[i][0] === port && this.keyCols[i][1] === pin) return ['col', i];
    }
    return null;
  };

  /* 单引脚的有效电平：与 IDR 同一口径，EXTI 采样也走这里 */
  STM32F103.prototype.pinLevel = function (port, pin) {
    if (!this.gpio[port] || !this.gpioClockOn(port)) return 0;
    /* 独立按键按下就是把这一脚接地 */
    if (this.board.keys[port + pin]) return 0;
    var level = this.driveLevel(port, pin);
    var at = this.keypadIndex(port, pin);
    if (!at) return level;
    var i, mate;
    if (at[0] === 'row') {
      for (i = 0; i < this.keyCols.length; i++) {
        if (!this.board.matrix[at[1]][i]) continue;
        mate = this.keyCols[i];
        if (this.gpioClockOn(mate[0]) && this.driveLevel(mate[0], mate[1]) === 0) return 0;
      }
    } else {
      for (i = 0; i < this.keyRows.length; i++) {
        if (!this.board.matrix[i][at[1]]) continue;
        mate = this.keyRows[i];
        if (this.gpioClockOn(mate[0]) && this.driveLevel(mate[0], mate[1]) === 0) return 0;
      }
    }
    return level;
  };

  STM32F103.prototype.readGpio = function (port, off) {
    var g = this.gpio[port];
    if (!this.gpioClockOn(port)) return 0;
    switch (off) {
      case 0x00: return g.crl >>> 0;
      case 0x04: return g.crh >>> 0;
      case 0x08: {
        var idr = 0;
        for (var pin = 0; pin < 16; pin++) {
          if (this.pinLevel(port, pin)) idr |= 1 << pin;
        }
        return idr >>> 0;
      }
      case 0x0C: return g.odr >>> 0;
      case 0x10: return 0;
      case 0x14: return 0;
      case 0x18: return g.lckr >>> 0;
      default: return 0;
    }
  };

  STM32F103.prototype.writeGpio = function (port, off, value) {
    var g = this.gpio[port];
    if (!this.gpioClockOn(port)) return;
    switch (off) {
      case 0x00: g.crl = value >>> 0; break;
      case 0x04: g.crh = value >>> 0; break;
      case 0x0C: g.odr = value & 0xFFFF; break;
      case 0x10:
        g.odr = (g.odr | (value & 0xFFFF)) & ~((value >>> 16) & 0xFFFF);
        break;
      case 0x14:
        g.odr = g.odr & ~(value & 0xFFFF);
        break;
      case 0x18: g.lckr = value >>> 0; break;
      default: break;
    }
    g.odr &= 0xFFFF;
    this.updateLed();
    this.extiSample();
  };

  STM32F103.prototype.updateLed = function () {
    var g = this.gpio[this.ledPort];
    var m = this.pinMode(this.ledPort, this.ledPin);
    if (!g || !this.gpioClockOn(this.ledPort) || m.mode === 0) {
      this.board.led = false;
      return;
    }
    var bit = 1 << this.ledPin;
    var high = (this.afMask[this.ledPort] & bit)
      ? (this.afLevel[this.ledPort] & bit) !== 0
      : (g.odr & bit) !== 0;
    this.board.led = this.ledActiveLow ? !high : high;
  };

  /* 复用推挽输出：MODE≠00 且 CNF=10 */
  STM32F103.prototype.isAfOutput = function (port, pin) {
    var m = this.pinMode(port, pin);
    return m.mode !== 0 && m.cnf === 2;
  };

  /* ---------- AFIO ---------- */

  STM32F103.prototype.readAfio = function (off) {
    if (off === 0x04) return this.afio.mapr >>> 0;
    if (off >= 0x08 && off <= 0x14 && (off & 3) === 0) {
      return this.afio.exticr[(off - 0x08) >>> 2] >>> 0;
    }
    return 0;
  };

  STM32F103.prototype.writeAfio = function (off, value) {
    if (off === 0x04) {
      this.afio.mapr = value & 0x00007FFF;
      this.tim2Drive();
      return;
    }
    if (off >= 0x08 && off <= 0x14 && (off & 3) === 0) {
      this.afio.exticr[(off - 0x08) >>> 2] = value & 0xFFFF;
      /* 换源后 EXTI 的输入电平可能就变了，按新源重新采样 */
      this.extiSample();
    }
  };

  /* ---------- EXTI（M2 第二步） ----------
     语义对齐手册：IMR/EMR/RTSR/FTSR 位 0~15 有效；PR 写 1 清；
     SWIER 写 1 相当于软件产生一次请求。EEP 类事件（EMR）只置事件不置中断。 */

  STM32F103.prototype.readExti = function (off) {
    var ex = this.exti;
    switch (off) {
      case 0x00: return ex.imr >>> 0;
      case 0x04: return ex.emr >>> 0;
      case 0x08: return ex.rtsr >>> 0;
      case 0x0C: return ex.ftsr >>> 0;
      case 0x10: return 0;                       /* SWIER 只写不读 */
      case 0x14: return ex.pr >>> 0;
      default: return 0;
    }
  };

  STM32F103.prototype.writeExti = function (off, value) {
    var ex = this.exti;
    value = value & 0xFFFF;
    switch (off) {
      case 0x00: ex.imr = value; break;
      case 0x04: ex.emr = value; break;
      case 0x08: ex.rtsr = value; break;
      case 0x0C: ex.ftsr = value; break;
      case 0x10:
        ex.pr |= value;
        ex.count += popCount(value);
        break;
      case 0x14: ex.pr &= ~value; break;
      default: break;
    }
  };

  function popCount(v) {
    var n = 0;
    while (v) { v &= v - 1; n++; }
    return n;
  }

  /* EXTI 线的信号源：EXTICR 每 4 位选端口，线号就是引脚号 */
  STM32F103.prototype.extiSource = function (line) {
    var nibble = (this.afio.exticr[line >>> 2] >>> ((line & 3) * 4)) & 0xF;
    if (nibble > 2) return null;               /* 3 起保留 */
    return { port: 'ABC'.charAt(nibble), pin: line };
  };

  /* 采样 16 条线；出现符合条件的边沿就置 PR。last 为空时只记基准，不报边沿。 */
  STM32F103.prototype.extiSample = function (silent) {
    var ex = this.exti;
    for (var line = 0; line < 16; line++) {
      var src = this.extiSource(line);
      var level = src ? this.pinLevel(src.port, src.pin) : 0;
      var prev = ex.last[line];
      if (prev === undefined) { ex.last[line] = level; continue; }
      if (level === prev) continue;
      ex.last[line] = level;
      if (silent) continue;
      var rising = level === 1;
      /* PR 只由边沿置位；IMR 决定要不要送 NVIC（手册里挂起与屏蔽是两件事） */
      if (rising ? !(ex.rtsr & (1 << line)) : !(ex.ftsr & (1 << line))) continue;
      ex.pr |= 1 << line;
      ex.count++;
      if (rising) ex.rises++; else ex.falls++;
      ex.edges.push({ line: line, rising: rising, cycles: this.cycles });
      if (ex.edges.length > 64) ex.edges.shift();
    }
  };

  /* 界面「软件触发」：等价于往 SWIER 写 1，只置 PR，能不能进中断仍看 IMR/NVIC */
  STM32F103.prototype.extiTrigger = function (line) {
    if (!(this.exti.imr & (1 << line))) return false;
    this.writeExti(0x10, 1 << line);
    return true;
  };

  /* 给界面用的只读快照：哪几条线被启用、上/下沿、走哪根引脚、进哪个异常 */
  STM32F103.prototype.extiInfo = function () {
    var ex = this.exti;
    var out = [];
    for (var line = 0; line < 16; line++) {
      if (!(ex.imr & (1 << line))) continue;
      var src = this.extiSource(line);
      out.push({
        line: line,
        port: src ? src.port : null,
        pin: line,
        rising: !!(ex.rtsr & (1 << line)),
        falling: !!(ex.ftsr & (1 << line)),
        irq: EXTI_IRQ[line][0],
        exception: EXTI_IRQ[line][1],
        pending: !!(ex.pr & (1 << line)),
        enabled: this.nvicEnabled(EXTI_IRQ[line][0])
      });
    }
    return out;
  };

  /* ---------- ADC1（M2 第三步） ----------
     语义对齐 RM0008：CR2.ADON 上电、CAL/RSTCAL 校准、EXTSEL=111 时 SWSTART 才有效、
     SR 的 EOC/AWD 是 rc_w0（写 0 清、读 DR 也清 EOC）、ALIGN 决定左对齐。
     每通道采样时间取 SMPRx，转换耗时 = 采样 + 12.5 个 ADC 时钟。
     未建模：注入通道、DMA、间断模式、扫描+DMA —— 写入时记 board.faults，不静默。 */

  STM32F103.prototype.adcClockHz = function () {
    return this.pclk2() / ADCPRE[(this.rcc.cfgr >>> 14) & 3];
  };

  STM32F103.prototype.adcOn = function () {
    return (this.rcc.apb2enr & (1 << 9)) !== 0 && (this.adc.cr2 & 1) !== 0;
  };

  /* 采样时间：通道 0~9 在 SMPR2，10~17 在 SMPR1，每个通道 3 位 */
  STM32F103.prototype.adcSampleCode = function (ch) {
    var word = ch < 10 ? this.adc.smpr2 : this.adc.smpr1;
    var shift = (ch % 10) * 3;
    return (word >>> shift) & 7;
  };

  /* 一次转换的时长，单位「半个 ADC 时钟」（采样时间都带 .5，用半周期正好整除） */
  STM32F103.prototype.adcCycles = function (ch) {
    return Math.round((ADC_SMP_CYCLES[this.adcSampleCode(ch)] + 12.5) * 2);
  };

  STM32F103.prototype.adcSeqLen = function () {
    return ((this.adc.sqr1 >>> 20) & 0xF) + 1;
  };

  /* 第 i 个（从 0 起）规则通道：SQ1~SQ6 在 SQR3，SQ7~SQ12 在 SQR2，SQ13~SQ16 在 SQR1 */
  STM32F103.prototype.adcSeqChannel = function (i) {
    var word, shift;
    if (i < 6) { word = this.adc.sqr3; shift = i * 5; }
    else if (i < 12) { word = this.adc.sqr2; shift = (i - 6) * 5; }
    else { word = this.adc.sqr1; shift = (i - 12) * 5; }
    return (word >>> shift) & 0x1F;
  };

  STM32F103.prototype.adcChannelPin = function (ch) {
    if (ch < 0 || ch >= ADC_CH_PIN.length) return null;
    return { port: ADC_CH_PIN[ch][0], pin: ADC_CH_PIN[ch][1] };
  };

  /* 引脚上现在有多少毫伏；内部通道要 TSVREFE 才通 */
  STM32F103.prototype.adcPinMv = function (ch) {
    if (ch <= 9) {
      var p = ADC_CH_PIN[ch];
      return this.analog[p[0]][p[1]];
    }
    if (ADC_INTERNAL_MV[ch] !== undefined) {
      return (this.adc.cr2 & 0x00800000) ? ADC_INTERNAL_MV[ch] : 0;
    }
    return 0;
  };

  /* 电压 → 12 位码：VREF+ 取 3.3 V，满量程 4095 */
  STM32F103.prototype.adcCounts = function (mv) {
    var n = Math.round(mv * 4095 / VREF_MV);
    return n < 0 ? 0 : (n > 4095 ? 4095 : n);
  };

  STM32F103.prototype.adcRaw = function (ch) {
    return this.adcCounts(this.adcPinMv(ch));
  };

  STM32F103.prototype.analogSet = function (port, pin, mv) {
    var arr = this.analog[port];
    if (!arr || pin < 0 || pin > 15) return;
    arr[pin] = Math.max(0, Math.min(VREF_MV, Math.round(mv)));
  };

  STM32F103.prototype.analogGet = function (port, pin) {
    var arr = this.analog[port];
    return arr && pin >= 0 && pin <= 15 ? arr[pin] : 0;
  };

  STM32F103.prototype.adcFault = function (msg) {
    if (this.board.faults.indexOf(msg) < 0) this.board.faults.push(msg);
  };

  STM32F103.prototype.adcStart = function () {
    var a = this.adc;
    if (!this.adcOn()) return;
    if (a.phase === 1 || a.phase === 2) return;  /* 上电稳定/校准期间忽略启动请求 */
    a.seqLen = this.adcSeqLen();
    a.seqPos = 0;
    a.remain = this.adcCycles(this.adcSeqChannel(0));
    a.phase = 3;
    a.sr |= 0x10;                                 /* STRT：规则组开始转换 */
  };

  STM32F103.prototype.adcWatchdog = function (ch, raw) {
    var a = this.adc;
    if (!(a.cr1 & 0x00800000)) return;            /* AWDEN */
    if (!(a.cr1 & 0x00000200) && ch !== (a.cr1 & 0x1F)) return;  /* 单通道模式要通道对上 */
    if (raw < (a.ltr & 0xFFF) || raw > (a.htr & 0xFFF)) {
      a.sr |= 0x01;
      a.awdCount++;
    }
  };

  /* 一次转换落地：写 DR、置 EOC、按 CONT/扫描决定下一步 */
  STM32F103.prototype.adcConvert = function () {
    var a = this.adc;
    var ch = this.adcSeqChannel(a.seqPos);
    var raw = this.adcRaw(ch);
    a.dr = (a.cr2 & 0x800) ? ((raw << 4) & 0xFFFF) : raw;   /* ALIGN=1 左对齐 */
    a.sr |= 0x02;
    a.conversions++;
    a.eocCount++;
    this.adcWatchdog(ch, raw);
    a.seqPos++;
    if (a.seqPos >= a.seqLen) {
      a.seqPos = 0;
      if (!(a.cr2 & 0x2)) {                       /* 单次：这一组结束就停 */
        a.phase = 0;
        a.sr &= ~0x10;
        return;
      }
    }
    a.remain = this.adcCycles(this.adcSeqChannel(a.seqPos));
  };

  /* 半个 ADC 时钟走一步：上电稳定 → 校准 → 采样/转换 */
  STM32F103.prototype.adcHalfStep = function () {
    var a = this.adc;
    a.ticks++;
    if (a.phase === 1) {
      if (--a.remain <= 0) a.phase = 0;           /* tSTAB 结束 */
      return;
    }
    if (a.phase === 2) {
      if (--a.remain <= 0) {
        a.cr2 &= ~0x4;                            /* CAL 由硬件自清 */
        a.calibrated = true;
        a.phase = 0;
      }
      return;
    }
    if (a.phase !== 3) return;
    if (--a.remain > 0) return;
    this.adcConvert();
  };

  STM32F103.prototype.readAdc = function (off) {
    var a = this.adc;
    switch (off) {
      case 0x00: return a.sr >>> 0;
      case 0x04: return a.cr1 >>> 0;
      case 0x08: return a.cr2 >>> 0;
      case 0x0C: return a.smpr1 >>> 0;
      case 0x10: return a.smpr2 >>> 0;
      case 0x24: return a.htr >>> 0;
      case 0x28: return a.ltr >>> 0;
      case 0x2C: return a.sqr1 >>> 0;
      case 0x30: return a.sqr2 >>> 0;
      case 0x34: return a.sqr3 >>> 0;
      case 0x4C:
        a.sr &= ~0x02;                            /* 读 DR 清 EOC */
        return a.dr >>> 0;
      default: return 0;
    }
  };

  STM32F103.prototype.writeAdc = function (off, value) {
    var a = this.adc;
    value = value >>> 0;
    switch (off) {
      case 0x00:
        a.sr = (a.sr & value) & 0x1F;             /* rc_w0：写 0 清、写 1 保持 */
        return;
      case 0x04:
        a.cr1 = value & 0x00C00B3F;
        if (a.cr1 & 0x00000800) this.adcFault('ADC 间断模式未建模（DISCEN）');
        if (a.cr1 & 0x00000400) this.adcFault('ADC 自动注入未建模（JAUTO）');
        return;
      case 0x08: {
        var wasOn = a.cr2 & 1;
        a.cr2 = (a.cr2 & ~0x00DE090F) | (value & 0x00DE090F);
        if (value & 0x8) a.calibrated = false;    /* RSTCAL */
        if (value & 0x4) {                        /* CAL：83 个 ADC 时钟后自清 */
          a.cr2 &= ~0x8;
          a.phase = 2;
          a.remain = 166;
        }
        if ((value & 0x1) && !wasOn) {            /* ADON 0→1：上电 + tSTAB */
          if (!(a.cr2 & 0x2)) a.phase = 1;
          a.remain = 24;
        } else if (!(value & 0x1)) {
          a.phase = 0;                            /* 关 ADC 会把进行中的转换停掉 */
          a.sr &= ~0x10;
        } else if (!a.phase && ((a.cr2 >>> 17) & 7) === 7) {
          this.adcStart();                        /* EXTSEL=111 时再写一次 ADON 也能启动 */
        }
        if (value & 0x00800000) this.adcFault('ADC 内部通道 TSVREFE 只给固定读数');
        if (value & 0x100) this.adcFault('ADC + DMA 未建模（只有 DR，没有循环搬运）');
        if (value & 0x400000) {                   /* SWSTART */
          a.cr2 &= ~0x400000;
          if (((a.cr2 >>> 17) & 7) === 7) this.adcStart();
          else this.adcFault('ADC 软件触发要求 EXTSEL=111');
        }
        if ((a.cr2 & 0x100000) && ((a.cr2 >>> 17) & 7) !== 7) {
          this.adcFault('ADC 外部触发源未建模（只有 EXTSEL=111 软件触发）');
        }
        return;
      }
      case 0x0C: a.smpr1 = value & 0x00FFFFFF; return;
      case 0x10: a.smpr2 = value & 0x00FFFFFF; return;
      case 0x24: a.htr = value & 0xFFF; return;
      case 0x28: a.ltr = value & 0xFFF; return;
      case 0x2C: a.sqr1 = value & 0x00FFFFFF; return;
      case 0x30: a.sqr2 = value & 0x00FFFFFF; return;
      case 0x34: a.sqr3 = value & 0x00FFFFFF; return;
      case 0x38:
        if (value) this.adcFault('ADC 注入通道未建模（JSQR）');
        return;
      default:
        if (off >= 0x3C && off <= 0x48 && value) this.adcFault('ADC 注入通道未建模（JDR）');
        return;
    }
  };

  /* 给界面用的只读快照：启用的通道、引脚电压、最近一次转换值与次数 */
  STM32F103.prototype.adcInfo = function () {
    var a = this.adc;
    var on = this.adcOn();
    var ch = this.adcSeqChannel(0);
    var pin = this.adcChannelPin(ch);
    return {
      enabled: on,
      calibrated: a.calibrated,
      channel: ch,
      port: pin ? pin.port : null,
      pin: pin ? pin.pin : null,
      mv: this.adcPinMv(ch),
      counts: this.adcRaw(ch),
      dr: a.dr,
      aligned: !!(a.cr2 & 0x800),
      continuous: !!(a.cr2 & 0x2),
      conversions: a.conversions,
      eoc: !!(a.sr & 0x02),
      awd: !!(a.sr & 0x01),
      awdCount: a.awdCount,
      seqLen: a.seqLen,
      sampleTime: ADC_SMP_CYCLES[this.adcSampleCode(ch)],
      clockHz: this.adcClockHz(),
      vref: VREF_MV / 1000
    };
  };

  STM32F103.prototype.adcIrqPending = function () {
    var a = this.adc;
    return !!(((a.sr & 0x01) && (a.cr1 & 0x40)) || ((a.sr & 0x02) && (a.cr1 & 0x20)));
  };

  /* ---------- SPI1（M2 第四步） ----------
     语义对齐 RM0008：CR1 的 MSTR/SPE/BR/CPOL/CPHA/LSBFIRST/DFF/SSM/SSI，
     CR2 的 SSOE/RXNEIE/TXEIE/ERRIE，SR 的 TXE/RXNE/BSY/OVR/MODF/CRCERR。
     时序只做帧级：一帧 = 8 位（DFF=1 时 16 位）× 1 个 SCK，SCK = PCLK2 / BR 分频。
     MISO 用「虚拟从机把 MOSI 回环」代替：读回的字节就是刚发出去的那个。
     未建模：从机模式、半双工（BIDIMODE）、只收（RXONLY）、硬件 CRC、I2S、
     逐位驱动 SCK/MOSI 电平 —— 写进去时记 board.faults，不静默。 */

  STM32F103.prototype.spiClockOn = function () {
    return (this.rcc.apb2enr & (1 << 12)) !== 0;
  };

  /* 默认 PA4~PA7；AFIO_MAPR bit0 = 1 时整组挪到 PA15/PB3/PB4/PB5 */
  STM32F103.prototype.spiPins = function () {
    return SPI1_PINS[(this.afio.mapr & 1) ? 1 : 0];
  };

  STM32F103.prototype.spiBaud = function () {
    return this.pclk2() / SPI_BR_DIV[(this.spi.cr1 >>> 3) & 7];
  };

  STM32F103.prototype.spiBits = function () {
    return (this.spi.cr1 & 0x0800) ? 16 : 8;
  };

  /* 模式 0~3 = CPOL×2 + CPHA；只用于显示，模型不做边沿级时序 */
  STM32F103.prototype.spiMode = function () {
    var s = this.spi;
    return ((s.cr1 & 0x2) ? 2 : 0) + ((s.cr1 & 0x1) ? 1 : 0);
  };

  /* 真能收发的前提：APB2 时钟 + SPE + MSTR（从机模式不走这里） */
  STM32F103.prototype.spiEnabled = function () {
    var s = this.spi;
    return this.spiClockOn() && (s.cr1 & 0x40) !== 0 && (s.cr1 & 0x4) !== 0;
  };

  STM32F103.prototype.spiFault = function (msg) {
    if (this.board.faults.indexOf(msg) < 0) this.board.faults.push(msg);
  };

  /* 一帧走完：TXE 回来、RXNE 置起；上一次没读走就置 OVR（新数据丢、旧数据留） */
  STM32F103.prototype.spiComplete = function () {
    var s = this.spi;
    s.busy = false;
    s.bitLeft = 0;
    s.sr &= ~0x80;                                    /* BSY */
    s.sr |= 0x02;                                     /* TXE */
    var ovr = (s.sr & 0x01) !== 0;
    if (ovr) {
      s.sr |= 0x40;
      s.overruns++;
    } else {
      s.rx = s.tx;                                    /* 虚拟从机：MOSI 回环到 MISO */
      s.sr |= 0x01;
      s.rxCount++;
    }
    s.txCount++;
    s.frames++;
    s.log.push({ tx: s.tx, rx: s.rx, ovr: ovr, cycles: this.cycles });
    if (s.log.length > 24) s.log.shift();
  };

  /* 一个 SCK 周期走完，位计数器减一；减到 0 就收一帧 */
  STM32F103.prototype.spiBitStep = function () {
    var s = this.spi;
    if (s.bitLeft <= 0) return;
    s.bitLeft--;
    if (s.bitLeft === 0) this.spiComplete();
  };

  /* SCK 比内核慢，按「位」累计：累计够 PCLK2/SCK 才走一位 */
  STM32F103.prototype.tickSpi = function (cycles) {
    var s = this.spi;
    if (!s.busy) { s.acc = 0; return; }
    if (!this.spiEnabled()) {
      s.busy = false;
      s.bitLeft = 0;
      s.acc = 0;
      s.sr |= 0x02;
      s.sr &= ~0x80;
      return;
    }
    var hz = this.hclk();
    var baud = this.spiBaud();
    if (!hz || !baud) return;
    s.acc += cycles * baud;
    while (s.acc >= hz) {
      s.acc -= hz;
      this.spiBitStep();
      if (!s.busy) { s.acc = 0; break; }
    }
  };

  /* 主机模式下 NSS 被拉低（不是软件管理、也没配成 NSS 输出）→ MODF，SPE/MSTR 被硬件清 */
  STM32F103.prototype.spiCheckModf = function () {
    var s = this.spi;
    if (!this.spiClockOn()) return false;
    if (!(s.cr1 & 0x40) || !(s.cr1 & 0x4)) return false;
    if (s.cr1 & 0x200) return false;                  /* SSM=1：NSS 由软件管 */
    if (s.cr2 & 0x4) return false;                    /* SSOE=1：NSS 是输出 */
    var p = this.spiPins().nss;
    if (this.pinLevel(p[0], p[1]) !== 0) return false;
    s.sr |= 0x20;
    s.modfCount++;
    s.cr1 &= ~(0x40 | 0x4);
    s.busy = false;
    s.bitLeft = 0;
    s.sr |= 0x02;
    s.sr &= ~0x80;
    return true;
  };

  /* 写 DR：TXE=1 才能进缓冲；进缓冲后 BSY 立刻置起，一帧走完才回落 */
  STM32F103.prototype.spiWriteDr = function (value) {
    var s = this.spi;
    if (!this.spiEnabled()) return;
    if (!(s.sr & 0x02)) {
      this.spiFault('SPI 在 TXE=0 时写 DR：模型按缓冲未空丢弃（真机会覆盖）');
      return;
    }
    s.tx = (s.cr1 & 0x0800) ? (value & 0xFFFF) : (value & 0xFF);
    s.sr &= ~0x02;
    if (!s.busy) {
      s.busy = true;
      s.bitLeft = this.spiBits();
      s.acc = 0;
      s.sr |= 0x80;
    }
  };

  STM32F103.prototype.readSpi = function (off) {
    var s = this.spi;
    switch (off) {
      case 0x00: return s.cr1 >>> 0;
      case 0x04: return s.cr2 >>> 0;
      case 0x08: {
        if (s.ovrPend) {                              /* 读 DR 之后再读 SR 才清 OVR */
          s.sr &= ~0x40;
          s.ovrPend = false;
        }
        return s.sr >>> 0;
      }
      case 0x0C: {
        var data = (s.cr1 & 0x0800) ? (s.rx & 0xFFFF) : (s.rx & 0xFF);
        s.sr &= ~0x01;                                /* 读 DR 清 RXNE */
        s.ovrPend = true;
        return data >>> 0;
      }
      case 0x10: return s.crcpr >>> 0;
      default: return 0;
    }
  };

  STM32F103.prototype.writeSpi = function (off, value) {
    var s = this.spi;
    value = value >>> 0;
    switch (off) {
      case 0x00: {
        s.cr1 = value & 0xFFFF;                       /* bit4 是 BR[1]，不是保留位 */
        if (!(s.cr1 & 0x40)) {                        /* SPE=0：关外设，进行中的传输作废 */
          s.busy = false;
          s.bitLeft = 0;
          s.acc = 0;
          s.sr |= 0x02;
          s.sr &= ~0x80;
        }
        if (s.cr1 & 0x8000) this.spiFault('SPI 半双工未建模（BIDIMODE）');
        if (s.cr1 & 0x0400) this.spiFault('SPI 只收模式未建模（RXONLY）');
        if (s.cr1 & 0x2000) this.spiFault('SPI 硬件 CRC 未建模（CRCEN）');
        if ((s.cr1 & 0x40) && !(s.cr1 & 0x4)) this.spiFault('SPI 从机模式未建模（只做主机的帧级收发）');
        this.spiCheckModf();
        return;
      }
      case 0x04: s.cr2 = value & 0x00E7; return;
      case 0x08:
        if (!(value & 0x10)) s.sr &= ~0x10;           /* CRCERR 是 rc_w0 */
        return;
      case 0x0C: this.spiWriteDr(value); return;
      case 0x10: s.crcpr = value & 0xFFFF; return;
      case 0x1C:
        if (value) this.spiFault('SPI 的 I2S 模式未建模（I2SCFGR）');
        return;
      case 0x20:
        if (value) this.spiFault('SPI 的 I2S 预分频未建模（I2SPR）');
        return;
      default: return;
    }
  };

  /* 给界面用的只读快照 */
  STM32F103.prototype.spiInfo = function () {
    var s = this.spi;
    var pins = this.spiPins();
    return {
      clock: this.spiClockOn(),
      enabled: this.spiEnabled(),
      master: (s.cr1 & 0x4) !== 0,
      slave: (s.cr1 & 0x40) !== 0 && (s.cr1 & 0x4) === 0,
      clockHz: this.spiBaud(),
      prescaler: SPI_BR_DIV[(s.cr1 >>> 3) & 7],
      mode: this.spiMode(),
      lsbFirst: (s.cr1 & 0x80) !== 0,
      bits: this.spiBits(),
      remap: (this.afio.mapr & 1) !== 0,
      pins: { sck: pins.sck, miso: pins.miso, mosi: pins.mosi, nss: pins.nss },
      frames: s.frames,
      tx: s.tx,
      rx: s.rx,
      txe: (s.sr & 0x02) !== 0,
      rxne: (s.sr & 0x01) !== 0,
      bsy: (s.sr & 0x80) !== 0,
      ovr: (s.sr & 0x40) !== 0,
      modf: (s.sr & 0x20) !== 0,
      overruns: s.overruns,
      log: s.log.slice(-8)
    };
  };

  STM32F103.prototype.spiIrqPending = function () {
    var s = this.spi;
    if ((s.sr & 0x01) && (s.cr2 & 0x40)) return true;  /* RXNEIE */
    if ((s.sr & 0x02) && (s.cr2 & 0x80)) return true;  /* TXEIE */
    if ((s.sr & 0x60) && (s.cr2 & 0x20)) return true;  /* OVR/MODF + ERRIE */
    return false;
  };

  /* ---------- USART1 ---------- */

  STM32F103.prototype.usart1On = function () {
    return (this.rcc.apb2enr & (1 << 14)) !== 0;
  };

  STM32F103.prototype.usart1Baud = function () {
    var brr = this.usart1.brr;
    if (!brr) return 0;
    var mantissa = brr >>> 4;
    var fraction = brr & 0xF;
    var div = mantissa + fraction / 16;
    if (!div) return 0;
    return this.pclk2() / (16 * div);
  };

  STM32F103.prototype.readUsart1 = function (off) {
    if (!this.usart1On()) return 0;
    switch (off) {
      case 0x00: return this.usart1.sr >>> 0;
      case 0x04: return this.usart1.dr >>> 0;
      case 0x08: return this.usart1.brr >>> 0;
      case 0x0C: return this.usart1.cr1 >>> 0;
      case 0x10: return this.usart1.cr2 >>> 0;
      case 0x14: return this.usart1.cr3 >>> 0;
      case 0x18: return 0;
      default: return 0;
    }
  };

  STM32F103.prototype.writeUsart1 = function (off, value) {
    if (!this.usart1On()) return;
    switch (off) {
      case 0x00: this.usart1.sr = (this.usart1.sr & 0xC0) | (value & 0x3F); break;
      case 0x04:
        this.usart1.dr = value & 0x1FF;
        if ((this.usart1.cr1 & 0x2000) && (this.usart1.cr1 & 0x0008)) {
          this.board.tx.push({ byte: value & 0xFF, cycles: this.cycles });
          this.usart1.sr |= 0x40;
        }
        break;
      case 0x08: this.usart1.brr = value & 0xFFFF; break;
      case 0x0C: this.usart1.cr1 = value & 0x3FFF; break;
      case 0x10: this.usart1.cr2 = value & 0x3FFF; break;
      case 0x14: this.usart1.cr3 = value & 0x07FF; break;
      default: break;
    }
  };

  /* ---------- SysTick ---------- */

  STM32F103.prototype.readSystick = function (off) {
    switch (off) {
      case 0x00: {
        var v = this.systick.ctrl & 7;
        if (this.systick.countflag) v |= 0x00010000;
        this.systick.countflag = false;
        return v >>> 0;
      }
      case 0x04: return this.systick.load & 0xFFFFFF;
      case 0x08: return this.systick.val & 0xFFFFFF;
      case 0x0C: return 0x1D99CB;
      default: return 0;
    }
  };

  STM32F103.prototype.writeSystick = function (off, value) {
    switch (off) {
      case 0x00:
        this.systick.ctrl = value & 7;
        if ((value & 1) && this.systick.val === 0) this.systick.val = this.systick.load;
        return;
      case 0x04:
        this.systick.load = value & 0xFFFFFF;
        return;
      case 0x08:
        this.systick.val = 0;
        this.systick.countflag = false;
        return;
      default:
        return;
    }
  };

  /* ---------- TIM2（M2：向上计数 / 输出比较 / PWM / 更新中断） ---------- */

  STM32F103.prototype.tim2On = function () {
    return (this.rcc.apb1enr & 0x00000001) !== 0;
  };

  /* APB1 分频≠1 时定时器时钟翻倍 */
  STM32F103.prototype.tim2Clock = function () {
    var ppre1 = PPRE[(this.rcc.cfgr >>> 8) & 7];
    return ppre1 === 1 ? this.pclk1() : this.pclk1() * 2;
  };

  STM32F103.prototype.tim2Running = function () {
    return this.tim2On() && (this.tim2.cr1 & 1) === 1 && !this.tim2.unsupported;
  };

  STM32F103.prototype.tim2PeriodCounts = function () {
    return (this.tim2.pscAct + 1) * (this.tim2.arrAct + 1);
  };

  STM32F103.prototype.tim2Freq = function () {
    if (!this.tim2Running()) return 0;
    var counts = this.tim2PeriodCounts();
    return counts ? this.tim2Clock() / counts : 0;
  };

  /* 一个完整周期折合多少 HCLK 周期（波形窗口用） */
  STM32F103.prototype.tim2PeriodCycles = function () {
    var hclk = this.hclk();
    var clk = this.tim2Clock();
    if (!hclk || !clk) return 0;
    return this.tim2PeriodCounts() * hclk / clk;
  };

  /* 引脚高电平占比 0..1；不是 PWM 模式返回 -1 */
  STM32F103.prototype.tim2Duty = function (i) {
    var t = this.tim2;
    if (t.ccs[i] !== 0) return -1;
    var mode = t.ocm[i];
    if (mode !== 6 && mode !== 7) return -1;
    var total = t.arrAct + 1;
    if (!total) return -1;
    var ratio = Math.min(1, Math.max(0, t.ccrAct[i] / total));
    var high = mode === 6 ? ratio : 1 - ratio;
    return t.pol[i] ? 1 - high : high;
  };

  /* 面板与测试用的通道快照 */
  STM32F103.prototype.tim2Channel = function (i) {
    var w = this.board.pwm[i];
    return {
      ch: i + 1,
      port: w.port,
      pin: w.pin,
      name: w.port + w.pin,
      enabled: this.tim2.cce[i] === 1,
      mode: this.tim2.ocm[i],
      pwm: this.tim2Duty(i) >= 0,
      duty: this.tim2Duty(i),
      level: w.level,
      driven: w.driven,
      ccr: this.tim2.ccrAct[i],
      arr: this.tim2.arrAct
    };
  };

  STM32F103.prototype.tim2Fault = function (msg) {
    if (this.board.faults.indexOf(msg) < 0) this.board.faults.push(msg);
  };

  STM32F103.prototype.tim2Field = function (i) {
    return { word: i < 2 ? this.tim2.ccmr1 : this.tim2.ccmr2, shift: (i & 1) * 8 };
  };

  /* CCMR / CCER 变化后刷新派生缓存，并检查是否落在未建模的模式上 */
  STM32F103.prototype.tim2Refresh = function () {
    var t = this.tim2;
    var bad = [];
    for (var i = 0; i < 4; i++) {
      var f = this.tim2Field(i);
      t.ccs[i] = (f.word >>> f.shift) & 3;
      t.ocm[i] = (f.word >>> (f.shift + 4)) & 7;
      t.ope[i] = ((f.word >>> (f.shift + 3)) & 1) === 1;
      t.pol[i] = (t.ccer >>> (i * 4 + 1)) & 1;
      t.cce[i] = (t.ccer >>> (i * 4)) & 1;
      if (t.ccs[i] !== 0) bad.push('CH' + (i + 1) + ' 输入捕获');
    }
    if (t.cr1 & 0x10) bad.push('向下计数');
    if ((t.cr1 >>> 5) & 3) bad.push('中央对齐');
    if (t.smcr & 7) bad.push('从模式');
    t.unsupported = bad.length > 0;
    if (bad.length) this.tim2Fault('TIM2 尚未建模：' + bad.join('、'));
  };

  STM32F103.prototype.readTim2 = function (off) {
    if (!this.tim2On()) return 0;
    var t = this.tim2;
    switch (off) {
      case 0x00: return t.cr1 >>> 0;
      case 0x04: return t.cr2 >>> 0;
      case 0x08: return t.smcr >>> 0;
      case 0x0C: return t.dier >>> 0;
      case 0x10: return t.sr >>> 0;
      case 0x14: return 0;                      /* EGR 只写 */
      case 0x18: return t.ccmr1 >>> 0;
      case 0x1C: return t.ccmr2 >>> 0;
      case 0x20: return t.ccer >>> 0;
      case 0x24: return t.cnt & 0xFFFF;
      case 0x28: return t.psc & 0xFFFF;
      case 0x2C: return t.arr & 0xFFFF;
      case 0x30: return 0;                      /* RCR：通用定时器没有 */
      case 0x34: case 0x38: case 0x3C: case 0x40:
        return t.ccr[(off - 0x34) / 4] & 0xFFFF;
      default: return 0;
    }
  };

  STM32F103.prototype.writeTim2 = function (off, value) {
    if (!this.tim2On()) return;
    var t = this.tim2;
    switch (off) {
      case 0x00:
        t.cr1 = value & 0x03FF;
        this.tim2Refresh();
        this.tim2Drive();
        return;
      case 0x04: t.cr2 = value & 0xFFFF; return;
      case 0x08:
        t.smcr = value & 0xFFFF;
        this.tim2Refresh();
        return;
      case 0x0C: t.dier = value & 0x7FFF; return;
      case 0x10: t.sr = t.sr & (value & 0x1FFF); return;   /* 写 0 清除 */
      case 0x14: this.tim2Egr(value & 0x7F); return;
      case 0x18: case 0x1C:
        if (off === 0x18) t.ccmr1 = value & 0xFFFF; else t.ccmr2 = value & 0xFFFF;
        this.tim2Refresh();
        this.tim2Drive();
        return;
      case 0x20:
        t.ccer = value & 0x3333;
        this.tim2Refresh();
        this.tim2Drive();
        return;
      case 0x24:
        t.cnt = value & 0xFFFF;
        this.tim2Drive();
        return;
      case 0x28: t.psc = value & 0xFFFF; return;          /* 影子，下个更新生效 */
      case 0x2C:
        t.arr = value & 0xFFFF;
        if (!(t.cr1 & 0x80)) t.arrAct = t.arr;            /* ARPE=0 立即生效 */
        return;
      case 0x34: case 0x38: case 0x3C: case 0x40: {
        var i = (off - 0x34) / 4;
        t.ccr[i] = value & 0xFFFF;
        if (!t.ope[i]) t.ccrAct[i] = t.ccr[i];             /* OCxPE=0 立即生效 */
        this.tim2Drive();
        return;
      }
      default: return;
    }
  };

  STM32F103.prototype.tim2LoadShadows = function () {
    var t = this.tim2;
    t.pscAct = t.psc;
    if (t.cr1 & 0x80) t.arrAct = t.arr;
    for (var i = 0; i < 4; i++) if (t.ope[i]) t.ccrAct[i] = t.ccr[i];
  };

  STM32F103.prototype.tim2Egr = function (value) {
    var t = this.tim2;
    if (value & 1) {                                   /* UG：强制更新 */
      t.cnt = 0;
      t.pscCnt = 0;
      this.tim2LoadShadows();
      t.sr |= 1;
      if (t.dier & 1) this.pendingTim2 = true;
    }
    for (var i = 0; i < 4; i++) {
      if (value & (2 << i)) {                          /* CCxG */
        t.sr |= 2 << i;
        if (t.dier & (2 << i)) this.pendingTim2 = true;
      }
    }
    if (value & 0x40) {                                /* TG */
      t.sr |= 0x40;
      if (t.dier & 0x40) this.pendingTim2 = true;
    }
    this.tim2Drive();
  };

  /* 计数溢出产生的更新事件 */
  STM32F103.prototype.tim2Update = function () {
    var t = this.tim2;
    t.updates++;
    if (t.cr1 & 0x02) return;                          /* UDIS：屏蔽更新事件 */
    this.tim2LoadShadows();
    t.sr |= 1;
    if (t.dier & 1) this.pendingTim2 = true;
  };

  STM32F103.prototype.tim2Active = function (i) { return this.tim2.pol[i] ? 0 : 1; };
  STM32F103.prototype.tim2Inact = function (i) { return this.tim2.pol[i] ? 1 : 0; };

  STM32F103.prototype.tim2Pins = function () {
    var remap = (this.afio.mapr >>> 8) & 3;
    return TIM2_REMAP_PINS[remap] || TIM2_REMAP_PINS[0];
  };

  /* 把通道电平落到引脚；只有 CCxE=1 且引脚配成复用推挽才真正驱动 */
  STM32F103.prototype.tim2Output = function (i, level) {
    var p = this.tim2Pins()[i];
    var w = this.board.pwm[i];
    w.port = p[0];
    w.pin = p[1];
    var bit = 1 << p[1];
    var on = this.tim2.cce[i] === 1 && this.gpioClockOn(p[0]) && this.isAfOutput(p[0], p[1]);
    if (!on) {
      if (w.driven) {
        this.afMask[p[0]] &= ~bit;
        this.afLevel[p[0]] &= ~bit;
        this.updateLed();
        this.extiSample();
      }
      w.driven = false;
      return;
    }
    w.driven = true;
    this.afMask[p[0]] |= bit;
    if (level) this.afLevel[p[0]] |= bit; else this.afLevel[p[0]] &= ~bit;
    if (w.level !== level) {
      w.level = level;
      w.edges.push({ t: this.tickTime === null ? this.cycles : this.tickTime, v: level });
      if (w.edges.length > 512) {
        w.base = w.edges[0].v;
        w.edges.shift();
      }
    }
    this.updateLed();
    this.extiSample();
  };

  /* 寄存器写入后重算连续型输出模式（强制电平、PWM）的电平 */
  STM32F103.prototype.tim2Drive = function () {
    var t = this.tim2;
    for (var i = 0; i < 4; i++) {
      if (t.ccs[i] !== 0) continue;
      var mode = t.ocm[i];
      var level = t.level[i];
      if (mode === 4) level = this.tim2Inact(i);
      else if (mode === 5) level = this.tim2Active(i);
      else if (mode === 6) level = t.cnt < t.ccrAct[i] ? this.tim2Active(i) : this.tim2Inact(i);
      else if (mode === 7) level = t.cnt < t.ccrAct[i] ? this.tim2Inact(i) : this.tim2Active(i);
      t.level[i] = level;
      this.tim2Output(i, level);
    }
  };

  /* 推进一个 TIM2 时钟节拍 */
  STM32F103.prototype.stepTim2 = function () {
    var t = this.tim2;
    if (t.pscCnt < t.pscAct) { t.pscCnt++; return; }
    t.pscCnt = 0;
    t.cnt++;
    if (t.cnt > t.arrAct) {
      t.cnt = 0;
      this.tim2Update();
    }
    var cnt = t.cnt;
    for (var i = 0; i < 4; i++) {
      if (t.ccs[i] !== 0) continue;
      var mode = t.ocm[i];
      var ccr = t.ccrAct[i];
      var match = cnt === ccr;
      if (match) {
        t.sr |= 2 << i;
        if (t.dier & (2 << i)) this.pendingTim2 = true;
      }
      var level = t.level[i];
      if (mode === 6) level = cnt < ccr ? this.tim2Active(i) : this.tim2Inact(i);
      else if (mode === 7) level = cnt < ccr ? this.tim2Inact(i) : this.tim2Active(i);
      else if (match && mode === 1) level = this.tim2Active(i);
      else if (match && mode === 2) level = this.tim2Inact(i);
      else if (match && mode === 3) level = level ? 0 : 1;
      else if (mode === 4) level = this.tim2Inact(i);
      else if (mode === 5) level = this.tim2Active(i);
      if (level !== t.level[i]) {
        t.level[i] = level;
        this.tim2Output(i, level);
      }
    }
  };

  STM32F103.prototype.tickTim2 = function (cycles) {
    if (!this.tim2Running()) return;
    var hclk = this.hclk();
    if (!hclk) return;
    this.tim2Fraction += cycles * this.tim2Clock() / hclk;
    var ticks = Math.floor(this.tim2Fraction);
    this.tim2Fraction -= ticks;
    if (!ticks) return;
    /* advance() 可能一次推进很多周期，边沿要落在各自的节拍上，
       否则波形会塌成一条竖线 */
    var start = this.cycles - cycles;
    var per = cycles / ticks;
    for (var i = 0; i < ticks; i++) {
      this.tickTime = start + (i + 1) * per;
      this.stepTim2();
    }
    this.tickTime = null;
  };

  /* ---------- NVIC / SCB ---------- */

  /* ISER 两组共 64 根线，够 EXTI15_10（IRQ 40）用 */
  STM32F103.prototype.nvicEnabled = function (irqn) {
    if (irqn < 32) return ((this.nvic.iser >>> irqn) & 1) === 1;
    if (irqn < 64) return ((this.nvic.iser1 >>> (irqn - 32)) & 1) === 1;
    return false;
  };

  STM32F103.prototype.readNvic = function (off) {
    if (off < 0x100) {
      if (off === 0x00) return this.nvic.iser >>> 0;
      if (off === 0x04) return this.nvic.iser1 >>> 0;
      return 0;
    }
    if (off < 0x200) return 0;
    if (off < 0x300) {
      if (off === 0x100) return this.nvic.ispr >>> 0;
      if (off === 0x104) return this.nvic.ispr1 >>> 0;
      return 0;
    }
    return this.nvic.ipr[off] || 0;
  };

  STM32F103.prototype.writeNvic = function (off, value) {
    if (off < 0x80) {                            /* ISER0/ISER1 */
      if (off === 0x00) this.nvic.iser |= value;
      else if (off === 0x04) this.nvic.iser1 |= value;
      return;
    }
    if (off < 0x100) {                           /* ICER0/ICER1 */
      if (off === 0x80) this.nvic.iser &= ~value;
      else if (off === 0x84) this.nvic.iser1 &= ~value;
      return;
    }
    if (off < 0x180) {                           /* ISPR0/ISPR1 */
      if (off === 0x100) this.nvic.ispr |= value;
      else if (off === 0x104) this.nvic.ispr1 |= value;
      return;
    }
    if (off < 0x200) {                           /* ICPR0/ICPR1 */
      if (off === 0x180) this.nvic.ispr &= ~value;
      else if (off === 0x184) this.nvic.ispr1 &= ~value;
      return;
    }
    if (off < 0x300) return;
    this.nvic.ipr[off] = value & 0xFF;
  };

  STM32F103.prototype.readScb = function (off) {
    if (off === 0x00) return 0x410FC231;        /* CPUID：Cortex-M3 r2p1 */
    if (off === 0x04) return 0;                  /* ICSR */
    if (off === 0x08) return this.vtor >>> 0;    /* VTOR */
    if (off === 0x0C) return 0xFA050000;         /* AIRCR */
    return 0;
  };

  STM32F103.prototype.writeScb = function (off, value) {
    if (off === 0x08) this.vtor = value & 0xFFFFFF80;
    if (off === 0x0C && (value & 0xFFFF0000) === 0x05FA0000) {
      if (value & 4) this.reset();
    }
  };

  /* ---------- 异常 ---------- */

  STM32F103.prototype.vectorOf = function (num) {
    return this.cpu.read32((this.vtor + num * 4) >>> 0) & 0xFFFFFFFE;
  };

  STM32F103.prototype.enterException = function (num) {
    var cpu = this.cpu;
    this.interrupts++;
    var sp = (cpu.get(13) - 32) >>> 0;
    cpu.write32(sp + 0x00, cpu.get(0));
    cpu.write32(sp + 0x04, cpu.get(1));
    cpu.write32(sp + 0x08, cpu.get(2));
    cpu.write32(sp + 0x0C, cpu.get(3));
    cpu.write32(sp + 0x10, cpu.get(12));
    cpu.write32(sp + 0x14, cpu.r[14]);
    cpu.write32(sp + 0x18, cpu.get(15));
    cpu.write32(sp + 0x1C, 0x01000000);
    cpu.set(13, sp);
    cpu.r[14] = 0xFFFFFFF9;
    cpu.r[15] = this.vectorOf(num);
    this.inHandler = true;
    this.activeException = num;
  };

  STM32F103.prototype.leaveException = function (value) {
    var cpu = this.cpu;
    var sp = cpu.get(13);
    cpu.set(0, cpu.read32(sp + 0x00));
    cpu.set(1, cpu.read32(sp + 0x04));
    cpu.set(2, cpu.read32(sp + 0x08));
    cpu.set(3, cpu.read32(sp + 0x0C));
    cpu.set(12, cpu.read32(sp + 0x10));
    cpu.r[14] = cpu.read32(sp + 0x14);
    var pc = cpu.read32(sp + 0x18);
    cpu.set(13, (sp + 32) >>> 0);
    cpu.r[15] = pc & 0xFFFFFFFE;
    this.inHandler = false;
    this.activeException = -1;
    if (value !== 0xFFFFFFF9 && value !== 0xFFFFFFF1) {
      this.board.faults.push('异常的 EXC_RETURN 0x' + value.toString(16));
    }
  };

  /* ---------- 时间推进 ---------- */

  STM32F103.prototype.advance = function (cycles) {
    this.cycles += cycles;
    var st = this.systick;
    if ((st.ctrl & 1) && st.load > 0) {
      var ticks = cycles;
      if (!(st.ctrl & 4)) {
        this.systickFraction += cycles;
        ticks = Math.floor(this.systickFraction / 8);
        this.systickFraction -= ticks * 8;
      }
      if (st.val === 0) st.val = st.load;
      while (ticks > 0) {
        var d = Math.min(ticks, st.val);
        st.val -= d;
        ticks -= d;
        if (st.val === 0) {
          st.countflag = true;
          st.val = st.load;
          if (st.ctrl & 2) this.pendingSysTick = true;
        }
      }
    }
    this.tickTim2(cycles);
    this.tickAdc(cycles);
    this.tickSpi(cycles);
    this.checkInterrupt();
  };

  /* ADC 时钟由 PCLK2 分频而来，和内核不在同一个频率上：
     先把 hclk 周期换算成「半个 ADC 时钟」的累计量，够一格才走一步。 */
  STM32F103.prototype.tickAdc = function (cycles) {
    var a = this.adc;
    if (!this.adcOn()) { a.acc = 0; return; }
    var hz = this.hclk();
    var clk = this.adcClockHz();
    if (!hz || !clk) return;
    a.acc += cycles * clk * 2;
    while (a.acc >= hz) {
      a.acc -= hz;
      this.adcHalfStep();
    }
  };

  /* 按异常号从小到大挑一条：
     15 SysTick → 22~26 EXTI0~4 → 34 ADC → 39 EXTI5~9 → 44 TIM2 → 51 SPI1 → 56 EXTI15_10 */
  STM32F103.prototype.extiPending = function (from, to) {
    for (var line = from; line <= to; line++) {
      if (!(this.exti.pr & this.exti.imr & (1 << line))) continue;
      if (!this.nvicEnabled(EXTI_IRQ[line][0])) continue;
      return line;
    }
    return -1;
  };

  STM32F103.prototype.checkInterrupt = function () {
    if (this.inHandler) return;
    var line;
    if (this.pendingSysTick && (this.systick.ctrl & 2)) {
      this.pendingSysTick = false;
      this.enterException(15);
      return;
    }
    line = this.extiPending(0, 4);
    if (line >= 0) { this.enterException(EXTI_IRQ[line][1]); return; }
    if (this.adcIrqPending() && this.nvicEnabled(ADC_IRQN)) {
      this.enterException(ADC_EXCEPTION);
      return;
    }
    line = this.extiPending(5, 9);
    if (line >= 0) { this.enterException(EXTI_IRQ[line][1]); return; }
    if (this.pendingTim2 && (this.tim2.dier & 0x1F) && this.nvicEnabled(TIM2_IRQN)) {
      this.pendingTim2 = false;
      this.enterException(TIM2_EXCEPTION);
      return;
    }
    if (this.spiIrqPending() && this.nvicEnabled(SPI_IRQN)) {
      this.enterException(SPI_EXCEPTION);
      return;
    }
    line = this.extiPending(10, 15);
    if (line >= 0) { this.enterException(EXTI_IRQ[line][1]); return; }
  };

  STM32F103.prototype.run = function (maxSteps) {
    var n = 0;
    var limit = maxSteps || 100000;
    while (!this.cpu.error && !this.cpu.halted && n < limit) {
      var cost = this.cpu.step();
      if (!cost) break;
      this.advance(cost);
      n++;
    }
    return n;
  };

  STM32F103.prototype.runMicros = function (micros) {
    var target = this.cycles + Math.round(micros * this.hclk() / 1e6);
    var n = 0;
    while (!this.cpu.error && !this.cpu.halted && this.cycles < target && n < 2000000) {
      var cost = this.cpu.step();
      if (!cost) break;
      this.advance(cost);
      n++;
    }
    return n;
  };

  STM32F103.prototype.setKey = function (pressed) {
    this.board.key = !!pressed;
    this.setPadKey(this.keyPort, this.keyPin, pressed);
  };

  /* 单个独立按键：port/pin 就是它接的那只脚 */
  STM32F103.prototype.setPadKey = function (port, pin, pressed) {
    var k = String(port) + String(pin);
    if (pressed) this.board.keys[k] = true;
    else delete this.board.keys[k];
    this.extiSample();
  };

  /* 矩阵键：行列下标从 0 起，键码 = 行 * 4 + 列 + 1（和 8051 板一致） */
  STM32F103.prototype.setMatrix = function (row, col, pressed) {
    if (!this.board.matrix[row] || this.board.matrix[row][col] === undefined) return false;
    this.board.matrix[row][col] = !!pressed;
    this.extiSample();
    return true;
  };

  STM32F103.prototype.padKeyDown = function (port, pin) {
    return !!this.board.keys[port + pin];
  };

  STM32F103.prototype.matrixDown = function () {
    var list = [], i, j;
    for (i = 0; i < this.board.matrix.length; i++) {
      for (j = 0; j < this.board.matrix[i].length; j++) {
        if (this.board.matrix[i][j]) list.push({ row: i, col: j, code: i * 4 + j + 1 });
      }
    }
    return list;
  };

  return {
    STM32F103: STM32F103,
    FLASH_BASE: FLASH_BASE,
    SRAM_BASE: SRAM_BASE,
    RCC_BASE: RCC_BASE,
    GPIO_BASE: GPIO_BASE,
    USART1_BASE: USART1_BASE,
    TIM2_BASE: TIM2_BASE,
    EXTI_BASE: EXTI_BASE,
    ADC1_BASE: ADC1_BASE,
    SPI1_BASE: SPI1_BASE,
    TIM2_IRQN: TIM2_IRQN,
    TIM2_EXCEPTION: TIM2_EXCEPTION,
    ADC_IRQN: ADC_IRQN,
    ADC_EXCEPTION: ADC_EXCEPTION,
    SPI_IRQN: SPI_IRQN,
    SPI_EXCEPTION: SPI_EXCEPTION,
    SPI_BR_DIV: SPI_BR_DIV,
    SPI1_PINS: SPI1_PINS,
    ADC_SMP_CYCLES: ADC_SMP_CYCLES,
    VREF_MV: VREF_MV,
    EXTI_IRQ: EXTI_IRQ,
    SYSTICK_BASE: SYSTICK_BASE,
    HSE_HZ: HSE_HZ,
    HSI_HZ: HSI_HZ
  };
});