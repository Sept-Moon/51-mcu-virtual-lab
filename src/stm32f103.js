/* ==========================================================================
 * STM32F103C8T6 芯片模型（预览版 M1）
 *
 * 依赖 src/arm.js 的 ThumbCore，通过 periph 接口接收外设访问。
 * 已建模：RCC 时钟树、GPIOA/B/C、SysTick、NVIC 最小异常、USART1 发送。
 * 未建模：TIM、ADC、SPI、CAN、USB、DMA、位带、低功耗。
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
  var GPIO_BASE = { A: 0x40010800, B: 0x40010C00, C: 0x40011000 };
  var USART1_BASE = 0x40013800;
  var SYSTICK_BASE = 0xE000E010;
  var NVIC_BASE = 0xE000E100;
  var SCB_BASE = 0xE000ED00;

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
    this.keyPort = o.keyPort || 'A';
    this.keyPin = o.keyPin === undefined ? 0 : o.keyPin;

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
      tx: [],
      faults: []
    };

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
    this.systick = { ctrl: 0x00000004, load: 0, val: 0, countflag: false };
    this.nvic = { iser: 0, ispr: 0, ipr: {} };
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
    if (inRange(addr, AFIO_BASE, 0x400)) return 0;
    if (inRange(addr, SYSTICK_BASE, 0x10)) return this.readSystick(addr - SYSTICK_BASE);
    if (inRange(addr, NVIC_BASE, 0x300)) return this.readNvic(addr - NVIC_BASE);
    if (inRange(addr, SCB_BASE, 0x100)) return this.readScb(addr - SCB_BASE);
    throw new ARM.ArmError('访问未建模外设（M1 只有 RCC/GPIO/SysTick/NVIC/USART1）', addr);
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
    if (inRange(addr, AFIO_BASE, 0x400)) return undefined;
    if (inRange(addr, SYSTICK_BASE, 0x10)) return this.writeSystick(addr - SYSTICK_BASE, value);
    if (inRange(addr, NVIC_BASE, 0x300)) return this.writeNvic(addr - NVIC_BASE, value);
    if (inRange(addr, SCB_BASE, 0x100)) return this.writeScb(addr - SCB_BASE, value);
    throw new ARM.ArmError('访问未建模外设（M1 只有 RCC/GPIO/SysTick/NVIC/USART1）', addr);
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
        return (this.rcc.cr & 0x01000000) |
          (this.pllReady() ? 0x02000000 : 0) |
          (this.hseReady() ? 0x00020000 : 0) | 0x00000083;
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
        this.rcc.cr = (value & 0x03010000) | 0x00000083;
        return;
      case 0x04:
        this.rcc.cfgr = value & 0x3FFFFFF3;
        return;
      case 0x18:
        this.rcc.apb2enr = value & 0x007FFFFF;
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

  STM32F103.prototype.readGpio = function (port, off) {
    var g = this.gpio[port];
    if (!this.gpioClockOn(port)) return 0;
    switch (off) {
      case 0x00: return g.crl >>> 0;
      case 0x04: return g.crh >>> 0;
      case 0x08: {
        var idr = 0;
        for (var pin = 0; pin < 16; pin++) {
          var m = this.pinMode(port, pin);
          if (m.mode === 0) {
            var level = 0;
            if (port === this.keyPort && pin === this.keyPin) level = this.board.key ? 0 : 1;
            else if (m.cnf === 2) level = 1;   /* 上拉 */
            else if (m.cnf === 1) level = 0;   /* 下拉 */
            if (level) idr |= 1 << pin;
          } else if (g.odr & (1 << pin)) {
            idr |= 1 << pin;
          }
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
  };

  STM32F103.prototype.updateLed = function () {
    var g = this.gpio[this.ledPort];
    var m = this.pinMode(this.ledPort, this.ledPin);
    if (!g || !this.gpioClockOn(this.ledPort) || m.mode === 0) {
      this.board.led = false;
      return;
    }
    var high = (g.odr & (1 << this.ledPin)) !== 0;
    this.board.led = this.ledActiveLow ? !high : high;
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

  /* ---------- NVIC / SCB ---------- */

  STM32F103.prototype.readNvic = function (off) {
    if (off < 0x100) return this.nvic.iser >>> 0;
    if (off < 0x200) return 0;
    if (off < 0x300) return this.nvic.ispr >>> 0;
    return this.nvic.ipr[off] || 0;
  };

  STM32F103.prototype.writeNvic = function (off, value) {
    if (off < 0x100) { this.nvic.iser |= value; return; }
    if (off < 0x180) { this.nvic.iser &= ~value; return; }
    if (off < 0x200) { this.nvic.ispr |= value; return; }
    if (off < 0x280) { this.nvic.ispr &= ~value; return; }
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
    this.checkInterrupt();
  };

  STM32F103.prototype.checkInterrupt = function () {
    if (this.inHandler) return;
    if (this.pendingSysTick && (this.systick.ctrl & 2)) {
      this.pendingSysTick = false;
      this.enterException(15);
    }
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
  };

  return {
    STM32F103: STM32F103,
    FLASH_BASE: FLASH_BASE,
    SRAM_BASE: SRAM_BASE,
    RCC_BASE: RCC_BASE,
    GPIO_BASE: GPIO_BASE,
    USART1_BASE: USART1_BASE,
    SYSTICK_BASE: SYSTICK_BASE,
    HSE_HZ: HSE_HZ,
    HSI_HZ: HSI_HZ
  };
});