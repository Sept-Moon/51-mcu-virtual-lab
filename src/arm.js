/* ==========================================================================
 * ARM Cortex-M3 / Thumb 最小核（纯逻辑，无 DOM 依赖，可在浏览器或 Node 中运行）
 *
 * 定位：给 STM32F103C8T6 预览版打地基，不冒充完整 ARMv7-M。
 * 已实现：存储器映射读写、复位向量、Thumb 16 位常用指令、BL、
 *         CBZ/CBNZ、PUSH/POP、LDM/STM、条件分支、位带之外的普通内存。
 * 未实现：32 位 Thumb-2 大部分编码、异常/NVIC、SysTick、外设寄存器
 *         （下一阶段由 stm32 芯片模型接入）。
 *
 * 时间基准：cycles 为指令周期估算，后续由芯片模型换算成虚拟毫秒。
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ARM = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var FLASH_BASE = 0x08000000;
  var SRAM_BASE = 0x20000000;

  function ArmError(message, addr) {
    this.name = 'ArmError';
    this.message = message;
    this.addr = addr >>> 0;
  }
  ArmError.prototype = Object.create(Error.prototype);
  ArmError.prototype.toString = function () {
    return (this.addr ? '0x' + this.addr.toString(16) + '：' : '') + this.message;
  };

  function signExtend(value, bits) {
    var shift = 32 - bits;
    return (value << shift) >> shift;
  }

  /* 32 位 Thumb-2 的高半字前缀：11101 / 11110 / 11111 */
  function isThumb32(hw) {
    var top = hw & 0xF800;
    return top === 0xE800 || top === 0xF000 || top === 0xF800;
  }

  function ThumbCore(options) {
    var o = options || {};
    this.flashBase = FLASH_BASE;
    this.flash = new Uint8Array(o.flashSize || 0x10000);
    this.sramBase = SRAM_BASE;
    this.sram = new Uint8Array(o.sramSize || 0x5000);
    this.periph = o.periph || null;
    this.onExceptionReturn = o.onExceptionReturn || null;
    this.r = new Uint32Array(16);
    this.n = false;
    this.z = false;
    this.c = false;
    this.v = false;
    this.cycles = 0;
    this.error = null;
    this.halted = false;
    this.svcPending = false;
    this.it = 0;
    this.reset();
  }

  /* ---------- 存储器 ---------- */

  ThumbCore.prototype.loadImage = function (bytes, addr) {
    var base = (addr === undefined ? this.flashBase : addr) >>> 0;
    for (var i = 0; i < bytes.length; i++) {
      var a = base + i;
      if (a >= this.flashBase && a < this.flashBase + this.flash.length) {
        this.flash[a - this.flashBase] = bytes[i] & 0xFF;
      } else if (a >= this.sramBase && a < this.sramBase + this.sram.length) {
        this.sram[a - this.sramBase] = bytes[i] & 0xFF;
      } else {
        throw new ArmError('装载地址不在 Flash/SRAM 内', a);
      }
    }
  };

  ThumbCore.prototype.regionOf = function (addr) {
    if (addr >= this.flashBase && addr < this.flashBase + this.flash.length) return this.flash;
    if (addr >= this.sramBase && addr < this.sramBase + this.sram.length) return this.sram;
    return null;
  };

  ThumbCore.prototype.read8 = function (addr) {
    var m = this.regionOf(addr);
    if (!m) {
      if (this.periph) return this.periph.read8(addr) & 0xFF;
      throw new ArmError('读未映射地址（外设尚未建模）', addr);
    }
    return m[addr - (m === this.flash ? this.flashBase : this.sramBase)];
  };

  ThumbCore.prototype.write8 = function (addr, value) {
    var m = this.regionOf(addr);
    if (!m) {
      if (this.periph) { this.periph.write8(addr, value & 0xFF); return; }
      throw new ArmError('写未映射地址（外设尚未建模）', addr);
    }
    if (m === this.flash) throw new ArmError('Flash 只读', addr);
    m[addr - this.sramBase] = value & 0xFF;
  };

  ThumbCore.prototype.read16 = function (addr) {
    if (!this.regionOf(addr) && this.periph) return this.periph.read16(addr) & 0xFFFF;
    return (this.read8(addr) | (this.read8(addr + 1) << 8)) >>> 0;
  };

  ThumbCore.prototype.read32 = function (addr) {
    if (!this.regionOf(addr) && this.periph) return this.periph.read32(addr) >>> 0;
    return (this.read8(addr) | (this.read8(addr + 1) << 8) |
      (this.read8(addr + 2) << 16) | (this.read8(addr + 3) << 24)) >>> 0;
  };

  ThumbCore.prototype.write16 = function (addr, value) {
    if (!this.regionOf(addr) && this.periph) { this.periph.write16(addr, value & 0xFFFF); return; }
    this.write8(addr, value & 0xFF);
    this.write8(addr + 1, (value >>> 8) & 0xFF);
  };

  ThumbCore.prototype.write32 = function (addr, value) {
    if (!this.regionOf(addr) && this.periph) { this.periph.write32(addr, value >>> 0); return; }
    this.write8(addr, value & 0xFF);
    this.write8(addr + 1, (value >>> 8) & 0xFF);
    this.write8(addr + 2, (value >>> 16) & 0xFF);
    this.write8(addr + 3, (value >>> 24) & 0xFF);
  };

  /* ---------- 寄存器与标志 ---------- */

  ThumbCore.prototype.get = function (i) {
    return i === 15 ? this.r[15] >>> 0 : this.r[i] >>> 0;
  };

  ThumbCore.prototype.set = function (i, value) {
    value = value >>> 0;
    if (i === 15) this.r[15] = value & 0xFFFFFFFE;
    else this.r[i] = value;
  };

  ThumbCore.prototype.setNZ = function (value) {
    value = value >>> 0;
    this.n = (value & 0x80000000) !== 0;
    this.z = value === 0;
  };

  /* a + b + carry，返回 {value, carry, overflow} */
  ThumbCore.prototype.addWithCarry = function (a, b, carryIn) {
    var unsigned = a + b + (carryIn ? 1 : 0);
    var value = unsigned >>> 0;
    var carry = unsigned > 0xFFFFFFFF;
    var sa = a >>> 31, sb = b >>> 31, sr = value >>> 31;
    var overflow = (sa === sb) && (sa !== sr);
    return { value: value, carry: carry, overflow: overflow };
  };

  ThumbCore.prototype.condPass = function (cond) {
    switch (cond) {
      case 0x0: return this.z;
      case 0x1: return !this.z;
      case 0x2: return this.c;
      case 0x3: return !this.c;
      case 0x4: return this.n;
      case 0x5: return !this.n;
      case 0x6: return this.v;
      case 0x7: return !this.v;
      case 0x8: return this.c && !this.z;
      case 0x9: return !this.c || this.z;
      case 0xA: return this.n === this.v;
      case 0xB: return this.n !== this.v;
      case 0xC: return !this.z && this.n === this.v;
      case 0xD: return this.z || this.n !== this.v;
      default: return false;
    }
  };

  /* ---------- 复位与执行 ---------- */

  ThumbCore.prototype.reset = function () {
    for (var i = 0; i < 16; i++) this.r[i] = 0;
    this.r[13] = this.read32(this.flashBase);
    this.r[15] = this.read32(this.flashBase + 4) & 0xFFFFFFFE;
    this.r[14] = 0xFFFFFFFF;
    this.n = this.z = this.c = this.v = false;
    this.cycles = 0;
    this.error = null;
    this.halted = false;
    this.svcPending = false;
    this.it = 0;
  };

  ThumbCore.prototype.fetch16 = function (addr) {
    return this.read16(addr);
  };

  ThumbCore.prototype.step = function () {
    if (this.error || this.halted) return 0;
    var addr = this.r[15] >>> 0;
    var hw;
    try {
      hw = this.fetch16(addr);
    } catch (e) {
      this.error = e;
      return 0;
    }
    this.r[15] = addr + 2;

    /* IT 块里按当时的状态决定这条执行不执行 */
    var itCond = -1;
    if ((this.it & 0xF) !== 0) {
      itCond = (this.it >>> 4) & 0xF;
      if ((this.it & 7) === 0) itCond ^= 1;
    }

    var cost;
    try {
      if (itCond >= 0 && !this.condPass(itCond)) {
        cost = 1;
        if (isThumb32(hw)) this.r[15] = (addr + 4) >>> 0;
      } else {
        cost = this.exec(hw, addr);
      }
    } catch (e) {
      this.error = e;
      return 0;
    }
    if (itCond >= 0) this.itAdvance();
    this.cycles += cost || 1;
    return cost || 1;
  };

  ThumbCore.prototype.itAdvance = function () {
    if ((this.it & 7) === 0) this.it &= 0xF0;
    else this.it = ((this.it & 0xE0) | ((this.it << 1) & 0x1F)) & 0xFF;
  };

  /* 执行一条 16 位 Thumb 指令；返回估算周期数 */
  ThumbCore.prototype.exec = function (hw, addr) {
    var rd, rn, rm, imm, val, res, shift, amount;

    /* 000xx：移位立即数（00011 是 ADD/SUB，单独走下一支） */
    if ((hw & 0xE000) === 0x0000 && (hw & 0x1800) !== 0x1800) {
      shift = (hw >>> 11) & 3;
      amount = (hw >>> 6) & 0x1F;
      rm = hw & 7;
      rd = (hw >>> 3) & 7;
      val = this.get(rm);
      res = this.shiftValue(val, shift, amount);
      this.set(rd, res.value);
      this.setNZ(res.value);
      return 1;
    }

    /* 00011：ADD/SUB 寄存器或 3 位立即数 */
    if ((hw & 0xF800) === 0x1800) {
      var sub = (hw >>> 9) & 1;
      var immForm = (hw >>> 10) & 1;
      rn = (hw >>> 3) & 7;
      rd = hw & 7;
      var operand = immForm ? ((hw >>> 6) & 7) : this.get((hw >>> 6) & 7);
      if (sub) {
        val = this.get(rn);
        res = this.addWithCarry(val, (~operand) >>> 0, true);
        this.set(rd, res.value);
        this.n = (res.value & 0x80000000) !== 0;
        this.z = res.value === 0;
        this.c = res.carry;
        this.v = res.overflow;
      } else {
        res = this.addWithCarry(this.get(rn), operand >>> 0, false);
        this.set(rd, res.value);
        this.n = (res.value & 0x80000000) !== 0;
        this.z = res.value === 0;
        this.c = res.carry;
        this.v = res.overflow;
      }
      return 1;
    }

    /* 001xx：MOV/CMP/ADD/SUB 8 位立即数 */
    if ((hw & 0xE000) === 0x2000) {
      var op2 = (hw >>> 11) & 3;
      rd = (hw >>> 8) & 7;
      imm = hw & 0xFF;
      val = this.get(rd);
      if (op2 === 0) {
        this.set(rd, imm);
        this.setNZ(imm);
      } else if (op2 === 1) {
        res = this.addWithCarry(val, (~imm) >>> 0, true);
        this.n = (res.value & 0x80000000) !== 0;
        this.z = res.value === 0;
        this.c = res.carry;
        this.v = res.overflow;
      } else if (op2 === 2) {
        res = this.addWithCarry(val, imm, false);
        this.set(rd, res.value);
        this.n = (res.value & 0x80000000) !== 0;
        this.z = res.value === 0;
        this.c = res.carry;
        this.v = res.overflow;
      } else {
        res = this.addWithCarry(val, (~imm) >>> 0, true);
        this.set(rd, res.value);
        this.n = (res.value & 0x80000000) !== 0;
        this.z = res.value === 0;
        this.c = res.carry;
        this.v = res.overflow;
      }
      return 1;
    }

    /* 010000：数据处理 */
    if ((hw & 0xFC00) === 0x4000) {
      return this.execAlu(hw);
    }

    /* 010001：高寄存器 ADD/CMP/MOV、BX */
    if ((hw & 0xFC00) === 0x4400) {
      var op3 = (hw >>> 8) & 3;
      rn = (hw >>> 3) & 7;
      rd = (hw & 7) | ((hw >>> 4) & 8);
      if (op3 === 0) {
        res = this.addWithCarry(this.get(rd), this.get(rn), false);
        this.set(rd, res.value);
        this.n = (res.value & 0x80000000) !== 0;
        this.z = res.value === 0;
        this.c = res.carry;
        this.v = res.overflow;
        return 1;
      }
      if (op3 === 1) {
        res = this.addWithCarry(this.get(rd), (~this.get(rn)) >>> 0, true);
        this.n = (res.value & 0x80000000) !== 0;
        this.z = res.value === 0;
        this.c = res.carry;
        this.v = res.overflow;
        return 1;
      }
      if (op3 === 2) {
        this.set(rd, this.get(rn));
        return 1;
      }
      val = this.get((hw >>> 3) & 0xF);
      if (val >= 0xFFFFFFF0 && this.onExceptionReturn) {
        this.onExceptionReturn(val);
        return 3;
      }
      this.r[15] = val & 0xFFFFFFFE;
      return 3;
    }

    /* 01001：LDR 字面量 */
    if ((hw & 0xF800) === 0x4800) {
      rd = (hw >>> 8) & 7;
      imm = (hw & 0xFF) * 4;
      val = this.read32(((addr + 4) & 0xFFFFFFFC) + imm);
      this.set(rd, val);
      return 2;
    }

    /* 0101：寄存器偏移寻址 */
    if ((hw & 0xF000) === 0x5000) {
      var op5 = (hw >>> 9) & 7;
      rm = (hw >>> 6) & 7;
      rn = (hw >>> 3) & 7;
      rd = hw & 7;
      var scale = (op5 === 0 || op5 === 4) ? 4 : (op5 === 1 || op5 === 5) ? 2 : 1;
      var ea = (this.get(rn) + this.get(rm) * scale) >>> 0;
      return this.loadStore(op5, rd, ea);
    }

    /* 0110/0111/1000：5 位立即数偏移 */
    if ((hw & 0xE000) === 0x6000) {
      var kind = (hw >>> 11) & 3;
      imm = (hw >>> 6) & 0x1F;
      rn = (hw >>> 3) & 7;
      rd = hw & 7;
      ea = this.get(rn);
      if (kind === 0) return this.loadStore(0, rd, (ea + imm * 4) >>> 0);
      if (kind === 1) return this.loadStore(4, rd, (ea + imm * 4) >>> 0);
      if (kind === 2) return this.loadStore(2, rd, (ea + imm) >>> 0);
      return this.loadStore(6, rd, (ea + imm) >>> 0);
    }

    /* 1000：半字立即数 */
    if ((hw & 0xF000) === 0x8000) {
      imm = (hw >>> 6) & 0x1F;
      rn = (hw >>> 3) & 7;
      rd = hw & 7;
      ea = (this.get(rn) + imm * 2) >>> 0;
      return this.loadStore((hw & 0x0800) ? 5 : 1, rd, ea);
    }

    /* 1001：SP 相对 */
    if ((hw & 0xF000) === 0x9000) {
      rd = (hw >>> 8) & 7;
      imm = (hw & 0xFF) * 4;
      ea = (this.get(13) + imm) >>> 0;
      return this.loadStore((hw & 0x0800) ? 4 : 0, rd, ea);
    }

    /* 1010：ADR（0xA000..0xA7FF）与 ADD Rd, SP, #imm8（0xA800..0xAFFF） */
    if ((hw & 0xF000) === 0xA000) {
      rd = (hw >>> 8) & 7;
      imm = (hw & 0xFF) * 4;
      if (hw & 0x0800) {
        this.set(rd, (this.get(13) + imm) >>> 0);
      } else {
        this.set(rd, ((addr + 4) & 0xFFFFFFFC) + imm);
      }
      return 1;
    }

    /* 1011：SP 调整、PUSH/POP、CBZ/CBNZ、IT */
    if ((hw & 0xF000) === 0xB000) {
      if ((hw & 0xFF00) === 0xBF00) {
        var itMask = hw & 0xF;
        var itFirst = (hw >>> 4) & 0xF;
        if (itMask === 0) return 1;                 /* NOP / hint */
        if (itFirst >= 0xE) throw new ArmError('IT 指令的条件码非法 0x' + hw.toString(16), addr);
        this.it = ((itFirst << 4) | itMask) & 0xFF;
        return 1;
      }
      if ((hw & 0xFF00) === 0xB000) {
        imm = (hw & 0x7F) * 4;
        this.set(13, (hw & 0x80) ? this.get(13) - imm : this.get(13) + imm);
        return 1;
      }
      if ((hw & 0xFE00) === 0xB400) {
        var list = hw & 0xFF;
        var extra = (hw & 0x0100) ? 1 : 0;
        var count = 0;
        for (var i = 0; i < 8; i++) if (list & (1 << i)) count++;
        count += extra;
        var sp = (this.get(13) - count * 4) >>> 0;
        var cursor = sp;
        for (i = 0; i < 8; i++) {
          if (list & (1 << i)) {
            this.write32(cursor, this.get(i));
            cursor += 4;
          }
        }
        if (extra) this.write32(cursor, this.get(14));
        this.set(13, sp);
        return 2 + count;
      }
      if ((hw & 0xFE00) === 0xBC00) {
        list = hw & 0xFF;
        var popPc = (hw & 0x0100) !== 0;
        sp = this.get(13);
        cursor = sp;
        for (i = 0; i < 8; i++) {
          if (list & (1 << i)) {
            this.set(i, this.read32(cursor));
            cursor += 4;
          }
        }
        if (popPc) {
          this.r[15] = this.read32(cursor) & 0xFFFFFFFE;
          cursor += 4;
        }
        this.set(13, cursor);
        return 2 + (popPc ? 1 : 0);
      }
      if ((hw & 0xF500) === 0xB100) {
        imm = ((hw >>> 3) & 0x1F) * 2;
        rn = hw & 7;
        var nonzero = (hw & 0x0800) !== 0;
        val = this.get(rn);
        if ((val !== 0) === nonzero) {
          this.r[15] = (addr + 4 + imm) >>> 0;
          return 2;
        }
        return 1;
      }
      throw new ArmError('未实现的 1011 类指令 0x' + hw.toString(16), addr);
    }

    /* 1100：LDM/STM */
    if ((hw & 0xF000) === 0xC000) {
      var load = (hw & 0x0800) !== 0;
      rn = (hw >>> 8) & 7;
      list = hw & 0xFF;
      var base = this.get(rn);
      var ptr = base;
      var wrote = 0;
      for (i = 0; i < 8; i++) {
        if (list & (1 << i)) {
          if (load) this.set(i, this.read32(ptr));
          else this.write32(ptr, this.get(i));
          ptr += 4;
          wrote++;
        }
      }
      if (!(load && (list & (1 << rn)))) {
        this.set(rn, (base + wrote * 4) >>> 0);
      }
      return 2 + wrote;
    }

    /* 1101：条件分支 / SVC */
    if ((hw & 0xF000) === 0xD000) {
      var cond = (hw >>> 8) & 0xF;
      if (cond === 0xF) {
        this.svcPending = true;
        this.halted = true;
        return 2;
      }
      if (cond === 0xE) throw new ArmError('UDF 未定义指令', addr);
      imm = signExtend(hw & 0xFF, 8) * 2;
      if (this.condPass(cond)) {
        this.r[15] = (addr + 4 + imm) >>> 0;
        return 3;
      }
      return 1;
    }

    /* 11100：无条件跳转 */
    if ((hw & 0xF800) === 0xE000) {
      imm = signExtend(hw & 0x7FF, 11) * 2;
      this.r[15] = (addr + 4 + imm) >>> 0;
      return 3;
    }

    /* 11101 / 11110 / 11111：32 位 Thumb-2，先取第二个半字 */
    if ((hw & 0xF800) === 0xE800 || (hw & 0xF800) === 0xF000 || (hw & 0xF800) === 0xF800) {
      var hw2 = this.fetch16(addr + 2);
      this.r[15] = (addr + 4) >>> 0;
      return this.exec32(hw, hw2, addr);
    }

    throw new ArmError('未实现的 Thumb 指令 0x' + hw.toString(16), addr);
  };

  /* ---------- 32 位 Thumb-2 ---------- */

  function ror32(v, n) {
    n = n & 31;
    if (n === 0) return v >>> 0;
    return ((v >>> n) | (v << (32 - n))) >>> 0;
  }

  /* 数据处理立即数的 12 位编码展开（ThumbExpandImm） */
  /* ThumbExpImm：立即数编码 imm12 = i:imm3:imm8。
     i=0 且 imm3<4 时 imm8 按 imm3 复制的字节数直接铺开（1/2/3/4 字节），
     否则把 0x80|imm8<6:0> 按旋转量 imm12<11:7> 右旋——
     旋转量含 imm8 的最高位，所以是 (i<<4)|(imm3<<1)|imm8<7>。 */
  function thumbExpandImm(i, imm3, imm8) {
    if (i === 0 && imm3 < 4) {
      if (imm3 === 0) return imm8 >>> 0;
      if (imm3 === 1) return ((imm8 << 8) | imm8) >>> 0;
      if (imm3 === 2) return ((imm8 << 16) | (imm8 << 8) | imm8) >>> 0;
      return ((imm8 << 24) | (imm8 << 16) | (imm8 << 8) | imm8) >>> 0;
    }
    var rot = (i << 4) | (imm3 << 1) | ((imm8 >>> 7) & 1);
    return ror32(0x80 | (imm8 & 0x7F), rot);
  }

  /* 32 位数据处理共用算术逻辑：op 与 16 位 ALU 的编码一致 */
  function dpCompute(core, op, a, b, carryIn, addr) {
    switch (op) {
      case 0x0: return { value: (a & b) >>> 0, carry: core.c, overflow: core.v };
      case 0x1: return { value: (a & (~b)) >>> 0, carry: core.c, overflow: core.v };
      case 0x2: return { value: (a | b) >>> 0, carry: core.c, overflow: core.v };
      case 0x3: return { value: (a | (~b)) >>> 0, carry: core.c, overflow: core.v };
      case 0x4: return { value: (a ^ b) >>> 0, carry: core.c, overflow: core.v };
      case 0x8: return core.addWithCarry(a, b, false);
      case 0xA: return core.addWithCarry(a, b, carryIn);
      case 0xB: return core.addWithCarry(a, (~b) >>> 0, carryIn);
      case 0xD: return core.addWithCarry(a, (~b) >>> 0, true);
      case 0xE: return core.addWithCarry(b, (~a) >>> 0, true);
      default: throw new ArmError('不支持的 32 位数据处理 op=' + op, addr);
    }
  }

  /* 执行一条 32 位 Thumb-2 指令；hw 是高半字，hw2 是低半字。
     覆盖范围：MOVW/MOVT、数据处理（立即数/寄存器）、单寄存器加载存储、
     LDM/STM 含 PUSH/POP.W、MUL/SDIV/UDIV、UXTB/UXTH、CLZ、B.W / B<c>.W / BL。 */
  ThumbCore.prototype.exec32 = function (hw, hw2, addr) {
    var rd, rn, rm, imm, op, value, carry, overflow, i, n, cursor, ea, a, b;
    var got, shiftCarry, amount, type;

    /* 分支与 BL */
    if ((hw & 0xF800) === 0xF000 && (hw2 & 0x8000)) {
      var kind = hw2 & 0xD000;
      var sbit = (hw >>> 10) & 1;
      var j1 = (hw2 >>> 13) & 1;
      var j2 = (hw2 >>> 11) & 1;
      var i1 = (j1 ^ sbit ^ 1) & 1;
      var i2 = (j2 ^ sbit ^ 1) & 1;
      if (kind === 0xD000 || kind === 0x9000) {
        var off = (sbit << 24) | (i1 << 23) | (i2 << 22) |
          ((hw & 0x3FF) << 12) | ((hw2 & 0x7FF) << 1);
        off = signExtend(off, 25);
        if (kind === 0xD000) this.r[14] = (addr + 4) | 1;
        this.r[15] = (addr + 4 + off) >>> 0;
        return kind === 0xD000 ? 4 : 3;
      }
      if (kind === 0x8000) {
        var coff = (sbit << 20) | (j2 << 19) | (j1 << 18) |
          ((hw & 0x3F) << 12) | ((hw2 & 0x7FF) << 1);
        coff = signExtend(coff, 21);
        if (this.condPass((hw2 >>> 6) & 0xF)) this.r[15] = (addr + 4 + coff) >>> 0;
        return 2;
      }
      throw new ArmError('不支持的 32 位分支', addr);
    }

    /* MOVW / MOVT：imm16 = imm4:i:imm3:imm8，i 是 hw 的 bit10，不能漏 */
    if ((hw & 0xFB00) === 0xF200) {
      imm = ((hw & 0xF) << 12) | ((hw & 0x0400) << 1) |
        ((hw2 & 0x7000) >>> 4) | (hw2 & 0xFF);
      if ((hw & 0x0080) === 0) {
        this.set((hw2 >>> 8) & 0xF, imm);
      } else {
        rd = (hw2 >>> 8) & 0xF;
        this.set(rd, ((this.get(rd) & 0xFFFF) | (imm << 16)) >>> 0);
      }
      return 1;
    }

    /* 数据处理（修改立即数）：11110 i 0 op S Rn */
    if ((hw & 0xFA00) === 0xF000 && (hw2 & 0x8000) === 0) {
      op = (hw >>> 5) & 0xF;
      rn = hw & 0xF;
      rd = (hw2 >>> 8) & 0xF;
      imm = thumbExpandImm((hw >>> 10) & 1, (hw2 >>> 12) & 7, hw2 & 0xFF);
      a = rn === 15 ? 0 : this.get(rn);
      b = imm;
      got = dpCompute(this, op, a, b, this.c, addr);
      value = got.value;
      carry = got.carry;
      overflow = got.overflow;
      if (rn === 15 && (op === 0x2 || op === 0x3)) value = op === 0x2 ? imm : (~imm) >>> 0;
      if (hw & 0x10) {
        this.n = (value & 0x80000000) !== 0;
        this.z = value === 0;
        this.c = carry;
        this.v = overflow;
      }
      if (rd !== 15) this.set(rd, value);
      return 1;
    }

    /* 数据处理（寄存器）：1110 1010 op S Rn */
    if ((hw & 0xFE00) === 0xEA00 && (hw2 & 0x8000) === 0) {
      op = (hw >>> 5) & 0xF;
      rn = hw & 0xF;
      rd = (hw2 >>> 8) & 0xF;
      rm = hw2 & 0xF;
      amount = (((hw2 >>> 12) & 7) << 2) | ((hw2 >>> 6) & 3);
      type = (hw2 >>> 4) & 3;
      b = this.get(rm);
      shiftCarry = null;
      if (amount !== 0 || type !== 0) {
        if (amount === 0) amount = 32;
        var sh = this.shiftValue(b, type, amount);
        b = sh.value;
        shiftCarry = sh.carry;
      }
      a = rn === 15 ? 0 : this.get(rn);
      got = dpCompute(this, op, a, b, this.c, addr);
      value = got.value;
      carry = shiftCarry === null ? got.carry : shiftCarry;
      overflow = got.overflow;
      if (rn === 15 && (op === 0x2 || op === 0x3)) value = op === 0x2 ? b : (~b) >>> 0;
      if (hw & 0x10) {
        this.n = (value & 0x80000000) !== 0;
        this.z = value === 0;
        this.c = carry;
        this.v = overflow;
      }
      if (rd !== 15) this.set(rd, value);
      return 1;
    }

    /* 单寄存器加载/存储（正偏移 12 位立即数） */
    var opc = hw & 0xFFF0;
    if (opc === 0xF8D0 || opc === 0xF8C0 || opc === 0xF890 || opc === 0xF880 ||
        opc === 0xF8B0 || opc === 0xF8A0 || opc === 0xF990 || opc === 0xF9B0) {
      rn = hw & 0xF;
      rd = (hw2 >>> 12) & 0xF;
      ea = (this.get(rn) + (hw2 & 0xFFF)) >>> 0;
      if (opc === 0xF8D0) this.set(rd, this.read32(ea));
      else if (opc === 0xF8C0) this.write32(ea, this.get(rd));
      else if (opc === 0xF890) this.set(rd, this.read8(ea));
      else if (opc === 0xF880) this.write8(ea, this.get(rd) & 0xFF);
      else if (opc === 0xF8B0) this.set(rd, this.read16(ea));
      else if (opc === 0xF8A0) this.write16(ea, this.get(rd) & 0xFFFF);
      else if (opc === 0xF990) this.set(rd, signExtend(this.read8(ea), 8) >>> 0);
      else this.set(rd, signExtend(this.read16(ea), 16) >>> 0);
      return 2;
    }

    /* 单寄存器加载/存储（8 位立即数，含前/后索引写回） */
    if ((hw & 0xFE00) === 0xF800) {
      rn = hw & 0xF;
      rd = (hw2 >>> 12) & 0xF;
      var pBit = (hw2 >>> 10) & 1;
      var uBit = (hw2 >>> 9) & 1;
      var wBit = (hw2 >>> 8) & 1;
      imm = hw2 & 0xFF;
      var rbase = this.get(rn);
      var delta = uBit ? imm : (-imm) >>> 0;
      ea = pBit ? (rbase + delta) >>> 0 : rbase;
      var sub = hw & 0x00F0;
      if (sub === 0x00) this.write8(ea, this.get(rd) & 0xFF);
      else if (sub === 0x10) this.set(rd, this.read8(ea));
      else if (sub === 0x20) this.write16(ea, this.get(rd) & 0xFFFF);
      else if (sub === 0x30) this.set(rd, this.read16(ea));
      else if (sub === 0x40) this.write32(ea, this.get(rd));
      else if (sub === 0x50) this.set(rd, this.read32(ea));
      else if (sub === 0x90) this.set(rd, signExtend(this.read8(ea), 8) >>> 0);
      else if (sub === 0xB0) this.set(rd, signExtend(this.read16(ea), 16) >>> 0);
      else throw new ArmError('不支持的 32 位加载存储 0x' + hw.toString(16), addr);
      if (!pBit || wBit) this.set(rn, (rbase + delta) >>> 0);
      return 2;
    }

    /* LDM / STM，含 PUSH.W / POP.W */
    if ((hw & 0xFE00) === 0xE800) {
      var load = (hw & 0x10) !== 0;
      var db = (hw & 0x0100) !== 0;
      rn = hw & 0xF;
      n = 0;
      for (i = 0; i < 16; i++) if (hw2 & (1 << i)) n++;
      var base = this.get(rn);
      cursor = db ? (base - n * 4) >>> 0 : base;
      for (i = 0; i < 16; i++) {
        if (hw2 & (1 << i)) {
          if (load) {
            if (i === 15) this.r[15] = this.read32(cursor) & 0xFFFFFFFE;
            else this.set(i, this.read32(cursor));
          } else {
            this.write32(cursor, this.get(i));
          }
          cursor += 4;
        }
      }
      if (rn === 13 || (hw & 0x20)) this.set(rn, cursor);
      return 2 + n;
    }

    /* MUL / MLA */
    if ((hw & 0xFFF0) === 0xFB00) {
      rn = hw & 0xF;
      rd = (hw2 >>> 8) & 0xF;
      rm = hw2 & 0xF;
      var ra = (hw2 >>> 12) & 0xF;
      value = (Math.imul(this.get(rn) | 0, this.get(rm) | 0) >>> 0);
      if (ra !== 15) value = (value + this.get(ra)) >>> 0;
      this.set(rd, value);
      return 1;
    }

    /* SDIV / UDIV */
    if ((hw & 0xFFF0) === 0xFB90 || (hw & 0xFFF0) === 0xFBB0) {
      rn = hw & 0xF;
      rd = (hw2 >>> 8) & 0xF;
      rm = hw2 & 0xF;
      var x = this.get(rn), y = this.get(rm);
      if ((hw & 0xFFF0) === 0xFB90) {
        var sx = x | 0, sy = y | 0;
        if (sy === 0) this.set(rd, 0);
        else if (sx === -2147483648 && sy === -1) this.set(rd, x);
        else this.set(rd, ((sx / sy) | 0) >>> 0);
      } else {
        this.set(rd, y === 0 ? 0 : Math.floor(x / y) >>> 0);
      }
      return 1;
    }

    /* UXTB.W / UXTH.W */
    if ((hw & 0xFFFF) === 0xFA5F || (hw & 0xFFFF) === 0xFA1F) {
      rd = (hw2 >>> 8) & 0xF;
      rm = hw2 & 0xF;
      this.set(rd, (hw & 0xFFFF) === 0xFA5F ? (this.get(rm) & 0xFF) : (this.get(rm) & 0xFFFF));
      return 1;
    }

    /* SBFX / UBFX：lsb = imm3:imm2，width = widthm1 + 1 */
    if ((hw & 0xFFF0) === 0xF3C0 || (hw & 0xFFF0) === 0xF340) {
      var signed = (hw & 0xFFF0) === 0xF340;
      rn = hw & 0xF;
      rd = (hw2 >>> 8) & 0xF;
      var lsb = (((hw2 >>> 12) & 7) << 2) | ((hw2 >>> 6) & 3);
      var width = (hw2 & 0x1F) + 1;
      if (lsb + width > 32) throw new ArmError('SBFX/UBFX 位宽越界', addr);
      var field = (this.get(rn) >>> lsb) >>> 0;
      if (width < 32) field = field & ((1 << width) - 1);
      if (signed && (field & (1 << (width - 1)))) field = (field - Math.pow(2, width)) >>> 0;
      this.set(rd, field >>> 0);
      return 1;
    }

    /* CLZ */
    if ((hw & 0xFFF0) === 0xFAB0) {
      rd = (hw2 >>> 8) & 0xF;
      rm = hw2 & 0xF;
      value = this.get(rm);
      n = 0;
      while (n < 32 && (value & 0x80000000) === 0) { value = (value << 1) >>> 0; n++; }
      this.set(rd, n);
      return 1;
    }

    throw new ArmError('未实现的 Thumb-2 指令 0x' + hw.toString(16) + ' 0x' +
      hw2.toString(16).replace(/^/, ''), addr);
  };

  /* 移位：type 0=LSL 1=LSR 2=ASR 3=保留 */
  ThumbCore.prototype.shiftValue = function (value, type, amount) {
    var carry;
    if (amount === 0) return { value: value >>> 0, carry: this.c };
    if (type === 0) {
      if (amount < 32) {
        carry = ((value >>> (32 - amount)) & 1) !== 0;
        return { value: (value << amount) >>> 0, carry: carry };
      }
      carry = amount === 32 ? (value & 1) !== 0 : false;
      return { value: 0, carry: carry };
    }
    if (type === 1) {
      if (amount < 32) {
        carry = ((value >>> (amount - 1)) & 1) !== 0;
        return { value: (value >>> amount) >>> 0, carry: carry };
      }
      carry = amount === 32 ? (value & 0x80000000) !== 0 : false;
      return { value: 0, carry: carry };
    }
    /* ASR */
    if (amount < 32) {
      carry = ((value >> (amount - 1)) & 1) !== 0;
      return { value: (value >> amount) >>> 0, carry: carry };
    }
    carry = (value & 0x80000000) !== 0;
    return { value: (value >> 31) >>> 0, carry: carry };
  };

  /* 010000 数据处理 */
  ThumbCore.prototype.execAlu = function (hw) {
    var op = (hw >>> 6) & 0xF;
    var rm = (hw >>> 3) & 7;
    var rd = hw & 7;
    var a = this.get(rd);
    var b = this.get(rm);
    var res;
    switch (op) {
      case 0x0:
        this.set(rd, a & b);
        this.setNZ(a & b);
        return 1;
      case 0x1:
        this.set(rd, a ^ b);
        this.setNZ(a ^ b);
        return 1;
      case 0x2:
        res = this.shiftValue(a, 0, b & 0xFF);
        this.set(rd, res.value);
        this.setNZ(res.value);
        this.c = res.carry;
        return 1;
      case 0x3:
        res = this.shiftValue(a, 1, b & 0xFF);
        this.set(rd, res.value);
        this.setNZ(res.value);
        this.c = res.carry;
        return 1;
      case 0x4:
        res = this.shiftValue(a, 2, b & 0xFF);
        this.set(rd, res.value);
        this.setNZ(res.value);
        this.c = res.carry;
        return 1;
      case 0x5:
        res = this.addWithCarry(a, b, this.c);
        this.set(rd, res.value);
        this.n = (res.value & 0x80000000) !== 0;
        this.z = res.value === 0;
        this.c = res.carry;
        this.v = res.overflow;
        return 1;
      case 0x6:
        res = this.addWithCarry(a, (~b) >>> 0, this.c);
        this.set(rd, res.value);
        this.n = (res.value & 0x80000000) !== 0;
        this.z = res.value === 0;
        this.c = res.carry;
        this.v = res.overflow;
        return 1;
      case 0x7:
        res = this.shiftValue(a, 3, b & 0xFF);
        this.set(rd, res.value);
        this.setNZ(res.value);
        this.c = res.carry;
        return 1;
      case 0x8:
        this.n = (a & b & 0x80000000) !== 0;
        this.z = (a & b) === 0;
        return 1;
      case 0x9:
        res = this.addWithCarry(0, (~b) >>> 0, true);
        this.set(rd, res.value);
        this.n = (res.value & 0x80000000) !== 0;
        this.z = res.value === 0;
        this.c = res.carry;
        this.v = res.overflow;
        return 1;
      case 0xA:
        res = this.addWithCarry(a, (~b) >>> 0, true);
        this.n = (res.value & 0x80000000) !== 0;
        this.z = res.value === 0;
        this.c = res.carry;
        this.v = res.overflow;
        return 1;
      case 0xB:
        res = this.addWithCarry(a, b, false);
        this.n = (res.value & 0x80000000) !== 0;
        this.z = res.value === 0;
        this.c = res.carry;
        this.v = res.overflow;
        return 1;
      case 0xC:
        this.set(rd, a | b);
        this.setNZ(a | b);
        return 1;
      case 0xD:
        res = Math.imul(a, b) >>> 0;
        this.set(rd, res);
        this.setNZ(res);
        return 2;
      case 0xE:
        this.set(rd, a & (~b));
        this.setNZ(a & (~b));
        return 1;
      default:
        this.set(rd, (~b) >>> 0);
        this.setNZ((~b) >>> 0);
        return 1;
    }
  };

  /* 装载/存储：kind 0=STR 1=STRH 2=STRB 4=LDR 5=LDRH 6=LDRB */
  ThumbCore.prototype.loadStore = function (kind, rd, addr) {
    var v;
    if (kind === 0) {
      this.write32(addr, this.get(rd));
      return 2;
    }
    if (kind === 1) {
      this.write16(addr, this.get(rd));
      return 2;
    }
    if (kind === 2) {
      this.write8(addr, this.get(rd));
      return 2;
    }
    if (kind === 4) {
      v = this.read32(addr);
    } else if (kind === 5) {
      v = this.read16(addr);
    } else if (kind === 6) {
      v = this.read8(addr);
    } else {
      throw new ArmError('暂不支持有符号字节/半字装载', addr);
    }
    this.set(rd, v);
    return 2;
  };

  ThumbCore.prototype.run = function (maxSteps) {
    var n = 0;
    while (!this.error && !this.halted && n < (maxSteps || 100000)) {
      this.step();
      n++;
    }
    return n;
  };

  return {
    ThumbCore: ThumbCore,
    ArmError: ArmError,
    FLASH_BASE: FLASH_BASE,
    SRAM_BASE: SRAM_BASE
  };
});