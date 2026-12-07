/* ==========================================================================
 * STM32F103 固件装载：Intel HEX / 裸 bin 解析、镜像校验、写进 Flash
 *
 * 只做装载与检查，不猜外设、不做反汇编。给面板的「载入固件」和回归共用。
 * 校验口径：
 *   - 向量表必须在 0x08000000 起连续 8 字节（SP + Reset）
 *   - SP 落在 SRAM 0x20000000..0x20005000，且 4 字节对齐
 *   - Reset 的 bit0 必须是 1（Thumb），清掉 bit0 后落在 64 KB Flash 内
 * 任何一条不满足都算失败，不静默放行。
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.STM32Firmware = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var FLASH_BASE = 0x08000000;
  var FLASH_SIZE = 0x10000;
  var SRAM_BASE = 0x20000000;
  var SRAM_SIZE = 0x5000;
  var SRAM_TOP = SRAM_BASE + SRAM_SIZE;

  function hex2(n) {
    var s = (n >>> 0).toString(16).toUpperCase();
    return s.length < 2 ? '0' + s : s;
  }

  function hx(n, width) {
    var s = (n >>> 0).toString(16).toUpperCase();
    while (s.length < (width || 8)) s = '0' + s;
    return '0x' + s;
  }

  /* ---------- Intel HEX ---------- */

  function parseHex(text) {
    var lines = String(text).split(/\r?\n/);
    var upper = 0;
    var entry = null;
    var map = {};
    var maxAddr = -1;
    var fileErrors = [];
    var records = 0;
    var dup = 0;
    var ended = false;

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].replace(/^\s+|\s+$/g, '');
      if (!line) continue;
      var no = i + 1;
      if (line.charAt(0) !== ':') {
        fileErrors.push('第 ' + no + ' 行不是 Intel HEX 记录（开头应为冒号）');
        continue;
      }
      var body = line.slice(1);
      if (!/^[0-9A-Fa-f]+$/.test(body) || body.length < 10 || (body.length % 2)) {
        fileErrors.push('第 ' + no + ' 行内容不是偶数个十六进制字符');
        continue;
      }
      var bytes = [];
      for (var j = 0; j < body.length; j += 2) bytes.push(parseInt(body.substr(j, 2), 16));
      var len = bytes[0];
      if (bytes.length !== len + 5) {
        fileErrors.push('第 ' + no + ' 行的长度字段（' + len + ' 字节）与实际数据不符');
        continue;
      }
      var sum = 0;
      for (var k = 0; k < bytes.length - 1; k++) sum += bytes[k];
      if (((sum + bytes[bytes.length - 1]) & 0xFF) !== 0) {
        fileErrors.push('第 ' + no + ' 行校验和不对（应为 0x' + hex2((256 - (sum & 0xFF)) & 0xFF) + '）');
        continue;
      }
      var off = (bytes[1] << 8) | bytes[2];
      var type = bytes[3];
      var data = bytes.slice(4, 4 + len);
      records++;
      if (type === 0) {
        var base = (upper + off) >>> 0;
        for (var d = 0; d < data.length; d++) {
          var a = (base + d) >>> 0;
          if (Object.prototype.hasOwnProperty.call(map, a)) dup++;
          map[a] = data[d];
          if (a > maxAddr) maxAddr = a;
        }
      } else if (type === 1) {
        ended = true;
        break;
      } else if (type === 2) {
        if (data.length !== 2) { fileErrors.push('第 ' + no + ' 行扩展段地址长度不对'); continue; }
        upper = (((data[0] << 8) | data[1]) << 4) >>> 0;
      } else if (type === 4) {
        if (data.length !== 2) { fileErrors.push('第 ' + no + ' 行扩展线性地址长度不对'); continue; }
        upper = (((data[0] << 8) | data[1]) << 16) >>> 0;
      } else if (type === 3) {
        /* 起始段地址：给 16 位段式程序用，这里不参与执行起点 */
      } else if (type === 5) {
        if (data.length !== 4) { fileErrors.push('第 ' + no + ' 行起始线性地址长度不对'); continue; }
        entry = (((data[0] << 24) | (data[1] << 16) | (data[2] << 8) | data[3]) >>> 0);
      } else {
        fileErrors.push('第 ' + no + ' 行的记录类型 0x' + hex2(type) + ' 不在 Intel HEX 规范里');
      }
    }

    var segs = mapToSegments(map);
    if (!records) fileErrors.push('文件里没有一条能读的 Intel HEX 记录');
    if (!ended) fileErrors.push('缺少结束记录（类型 01），文件可能被截断');
    return {
      format: 'hex',
      segments: segs,
      entry: entry,
      duplicates: dup,
      records: records,
      maxAddr: maxAddr,
      errors: fileErrors,
      warnings: dup ? ['有 ' + dup + ' 个地址被写了两次，后一条覆盖前一条'] : []
    };
  }

  /* ---------- 裸 bin ---------- */

  function parseBin(bytes) {
    var arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    var errors = [];
    if (!arr.length) errors.push('文件是空的');
    var warnings = [];
    return {
      format: 'bin',
      segments: arr.length ? [{ addr: FLASH_BASE, bytes: arr }] : [],
      entry: null,
      duplicates: 0,
      records: 0,
      maxAddr: FLASH_BASE + arr.length - 1,
      errors: errors,
      warnings: warnings
    };
  }

  /* ---------- 地址表 → 连续段 ---------- */

  function mapToSegments(map) {
    var addrs = [];
    for (var key in map) {
      if (Object.prototype.hasOwnProperty.call(map, key)) addrs.push(Number(key));
    }
    addrs.sort(function (a, b) { return a - b; });
    var segs = [];
    var cur = null;
    for (var i = 0; i < addrs.length; i++) {
      var a = addrs[i];
      if (cur && a === cur.addr + cur.bytes.length) {
        cur.bytes.push(map[a]);
      } else {
        cur = { addr: a, bytes: [map[a]] };
        segs.push(cur);
      }
    }
    for (i = 0; i < segs.length; i++) segs[i].bytes = new Uint8Array(segs[i].bytes);
    return segs;
  }

  /* ---------- 镜像检查 ---------- */

  function readAt(segs, addr, width) {
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      if (addr >= s.addr && addr + width <= s.addr + s.bytes.length) {
        var v = 0;
        for (var b = 0; b < width; b++) v |= s.bytes[addr - s.addr + b] << (8 * b);
        return v >>> 0;
      }
    }
    return null;
  }

  function inspect(parsed) {
    var errors = (parsed.errors || []).slice();
    var warnings = (parsed.warnings || []).slice();
    var segs = parsed.segments || [];
    var total = 0;
    var lo = Infinity;
    var hi = -1;
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      var end = s.addr + s.bytes.length;
      total += s.bytes.length;
      if (s.addr < lo) lo = s.addr;
      if (end - 1 > hi) hi = end - 1;
      if (end > FLASH_BASE + FLASH_SIZE && s.addr < FLASH_BASE + FLASH_SIZE) {
        errors.push('镜像越过 Flash 顶部（' + hx(FLASH_BASE + FLASH_SIZE) + '），最后一段到 ' + hx(end - 1));
      }
      if (s.addr < FLASH_BASE && end > SRAM_BASE) {
        errors.push('镜像落在 ' + hx(s.addr, 8) + '，既不在 Flash 也不在 SRAM');
      }
    }

    var sp = readAt(segs, FLASH_BASE, 4);
    var resetRaw = readAt(segs, FLASH_BASE + 4, 4);
    var vectorOk = sp !== null && resetRaw !== null;
    var reset = resetRaw === null ? null : (resetRaw & 0xFFFFFFFE) >>> 0;
    var entry = parsed.entry === null || parsed.entry === undefined
      ? (resetRaw === null ? null : (resetRaw & 0xFFFFFFFE) >>> 0)
      : (parsed.entry & 0xFFFFFFFE) >>> 0;

    if (!vectorOk) {
      errors.push('Flash 起始处没有完整的向量表（需要 0x08000000 起 8 字节），编译时别把起始地址改到别处');
    } else {
      if (sp < SRAM_BASE || sp > SRAM_TOP) {
        errors.push('向量表里的初始 SP 是 ' + hx(sp) + '，不在 SRAM（' + hx(SRAM_BASE) + '..' + hx(SRAM_TOP) + '）内');
      } else if (sp % 4) {
        errors.push('初始 SP ' + hx(sp) + ' 不是 4 字节对齐');
      } else if (sp !== SRAM_TOP) {
        warnings.push('初始 SP 是 ' + hx(sp) + '，不是 RAM 顶 ' + hx(SRAM_TOP) + '（由启动文件决定，能跑就行）');
      }
      if (!(resetRaw & 1)) {
        errors.push('Reset 向量 ' + hx(resetRaw) + ' 的 bit0 是 0，处理器会按 ARM 状态取指；正常应为 ' + hx(resetRaw | 1));
      }
      if (reset < FLASH_BASE || reset >= FLASH_BASE + FLASH_SIZE) {
        errors.push('Reset 指向 ' + hx(reset) + '，不在 64 KB Flash 内');
      } else if (reset === FLASH_BASE && total > 8) {
        warnings.push('Reset 直接指向 Flash 起始处，通常说明固件是第一段代码而不是链接脚本产物');
      }
    }

    return {
      ok: errors.length === 0,
      format: parsed.format,
      segments: segs,
      bytes: total,
      lo: lo === Infinity ? null : lo,
      hi: hi < 0 ? null : hi,
      sp: sp,
      reset: reset,
      resetRaw: resetRaw,
      entry: entry,
      records: parsed.records,
      errors: errors,
      warnings: warnings
    };
  }

  /* ---------- 入口：按文件名/内容判断格式 ---------- */

  function looksLikeHex(text) {
    var head = String(text).slice(0, 4096);
    var lines = head.split(/\r?\n/).slice(0, 3);
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i].replace(/^\s+|\s+$/g, '');
      if (l) return l.charAt(0) === ':';
    }
    return false;
  }

  function parse(name, data) {
    var lower = String(name || '').toLowerCase();
    var isText = typeof data === 'string';
    if (!isText && (lower.slice(-4) === '.hex' || lower.slice(-4) === '.ihx')) {
      var buf = data instanceof Uint8Array ? data : new Uint8Array(data);
      var s = '';
      for (var i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
      isText = true;
      data = s;
    }
    if (isText) {
      if (!looksLikeHex(data)) {
        return inspect({
          format: 'hex',
          segments: [],
          entry: null,
          duplicates: 0,
          records: 0,
          maxAddr: -1,
          errors: ['文件不是 Intel HEX（开头没有冒号），也不是裸 bin'],
          warnings: []
        });
      }
      return inspect(parseHex(data));
    }
    return inspect(parseBin(data));
  }

  /* ---------- 写进芯片 ---------- */

  function loadInto(vm, result) {
    if (!result || !result.ok) throw new Error('固件没有通过校验，不能装载');
    var flash = vm.cpu.flash;
    for (var i = 0; i < flash.length; i++) flash[i] = 0;
    var segs = result.segments;
    for (var s = 0; s < segs.length; s++) {
      var seg = segs[s];
      var bytes = seg.bytes;
      for (var b = 0; b < bytes.length; b++) {
        var a = seg.addr + b;
        if (a >= FLASH_BASE && a < FLASH_BASE + FLASH_SIZE) {
          flash[a - FLASH_BASE] = bytes[b];
        } else if (a >= SRAM_BASE && a < SRAM_BASE + SRAM_SIZE) {
          vm.cpu.sram[a - SRAM_BASE] = bytes[b];
        } else {
          throw new Error('地址 ' + hx(a) + ' 不在 Flash / SRAM 内');
        }
      }
    }
    vm.cpu.reset();
    return { sp: vm.cpu.r[13] >>> 0, pc: vm.cpu.r[15] >>> 0 };
  }

  /* 把一段内存导出成 Intel HEX，便于回归里造样本 */
  function toHex(addr, bytes) {
    var out = [];
    var base = addr >>> 0;
    var upper = (base >>> 16) & 0xFFFF;
    out.push(line(0, 4, [upper >> 8, upper & 0xFF]));
    for (var i = 0; i < bytes.length; i += 16) {
      var chunk = bytes.slice(i, Math.min(i + 16, bytes.length));
      var off = (base + i) & 0xFFFF;
      if (((base + i) >>> 16) !== upper) {
        upper = ((base + i) >>> 16) & 0xFFFF;
        out.push(line(0, 4, [upper >> 8, upper & 0xFF]));
        off = (base + i) & 0xFFFF;
      }
      out.push(line(off, 0, chunk));
    }
    out.push(line(0, 1, []));
    return out.join('\n') + '\n';

    function line(off, type, data) {
      var arr = [data.length, (off >> 8) & 0xFF, off & 0xFF, type].concat(Array.prototype.slice.call(data));
      var sum = 0;
      for (var k = 0; k < arr.length; k++) sum += arr[k];
      arr.push((256 - (sum & 0xFF)) & 0xFF);
      var s = ':';
      for (k = 0; k < arr.length; k++) s += hex2(arr[k]);
      return s;
    }
  }

  return {
    FLASH_BASE: FLASH_BASE,
    FLASH_SIZE: FLASH_SIZE,
    SRAM_BASE: SRAM_BASE,
    SRAM_SIZE: SRAM_SIZE,
    SRAM_TOP: SRAM_TOP,
    parseHex: parseHex,
    parseBin: parseBin,
    inspect: function (parsed) { return inspect(parsed); },
    parse: parse,
    loadInto: loadInto,
    toHex: toHex,
    mapToSegments: mapToSegments
  };
});
