/* ==========================================================================
 * 虚拟开发板硬件模型（纯逻辑，无 DOM）
 * 引脚对应讲义所用开发板：
 *   LED     ：P2.0~P2.7，低电平点亮
 *   独立按键：K1=P3.1  K2=P3.0  K3=P3.2  K4=P3.3，按下为低电平
 *   矩阵键盘：4×4，行 P1.7~P1.4，列 P1.3~P1.0；列拉低时按下的键把对应行也拉低
 *   数码管  ：P0 段选（共阴段码），位选 P2.4/P2.3/P2.2 经 74HC138 译码
 *   LCD1602 ：RS=P2.6  RW=P2.5  E=P2.7（下降沿执行），数据总线 P0
 *   蜂鸣器  ：P1.5，无源，靠电平翻转发声
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.C51HW = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var KEY_BITS = { K1: 1, K2: 0, K3: 2, K4: 3 };

  /* DS1302 的走时状态放在 createHardware 外面：重新编译/复位不该把时钟清零，
     就像板上那颗备用电池还在。 */
  var RTC = {
    base: Date.UTC(2026, 10, 28, 12, 0, 0),
    lastVtime: 0,
    battery: true,
    wp: 0
  };

  /* AT24C02 的 256 字节存储体放在 createHardware 外面：编译、复位、重新运行都不该丢，
     就像真正的 EEPROM 掉电还在。浏览器端再把它同步到 localStorage，刷新页面也保留。 */
  var EEPROM = {
    data: new Array(256).fill(0xFF),
    writes: 0
  };

  /* 片内 ADC 输入也放在外面：滑杆位置相当于板上的电位器，
     重新编译/复位不该把它拧回 0。STC15/12 用前 8 路 0~1023；STC8 为 16 路 0~4095。 */
  var ADC = { ch: new Array(16).fill(0) };

  /* 虚拟 SPI Flash 的内容放在外面：复位/重编译不清，像真的掉电保存。
     64KB 够跑 25 系列的命令演示；默认全 0xFF，和擦除后的 Flash 一样。 */
  var SPI_FLASH = { data: new Array(65536).fill(0xFF), writes: 0 };

  function createHardware() {
    var hw = {
      leds: [0, 0, 0, 0, 0, 0, 0, 0],          // 1 = 点亮
      nixie: [0, 0, 0, 0, 0, 0, 0, 0],          // 每位锁存的段码
      nixieTime: new Array(8).fill(-1e9),        // 每位最后一次被点亮的虚拟时间（视觉暂留）
      lcdActive: false,
      lcdSeenAt: -1e9,                           /* 最近一次 LCD 写操作的虚拟时间 */
      lcd: { ddram: new Array(80).fill(32), addr: 0, writes: 0 },
      /* LCD12864（ST7920）与 1602 共用 P0/P2 排针，用 kind 二选一。
         4 行 × 16 个半角位；汉字按 GBK 双字节写进来时占两个半角位。 */
      lcd64: {
        kind: '1602', on: false, writes: 0, basic: true, gfx: false,
        ac: 0, ddram: new Array(64).fill(32)
      },
      /* NRF24L01：默认不插，避免占用 P1.0~P1.4 影响矩阵键盘/蜂鸣器。
         插上后是 SPI 从机 + 一个固定配置的虚拟对端（同信道、自动回 ACK、回环）。 */
      nrf: {
        on: false, ce: 0, csn: 1, sck: 0, mosi: 0, miso: 1,
        phase: 'idle', bits: 0, cmd: 0, reg: 0, read: false,
        buf: [], out: [], outIdx: 0, payload: [], rx: [],
        regs: new Array(0x20).fill(0), status: 0x0E,
        txCount: 0, rxCount: 0
      },
      buzzer: { level: 1, flips: 0, lastFlip: -1e9, prevFlip: -1e9 },
      keys: { K1: 1, K2: 1, K3: 1, K4: 1 },     // 1 = 松开
      matrix: new Array(16).fill(0),             // 4×4 矩阵键盘，1 = 按下
      adc: ADC,                                  // 片内 ADC：最多 16 路，量程由核表位宽决定
      /* 片内 PCA/PWM：最多 4 路。VM 按寄存器算出状态后写这里，界面只读。 */
      pwm: [
        { on: false, duty: 0, hz: 0, pin: 'P1.1' },
        { on: false, duty: 0, hz: 0, pin: 'P1.0' },
        { on: false, duty: 0, hz: 0, pin: 'P3.7' },
        { on: false, duty: 0, hz: 0, pin: 'P1.4' }
      ],
      /* STC15 硬件 SPI 的虚拟从机：默认 GD25Q80 Flash，也可以切成逐字节回环。
         cmd/phase 由 VM 每次写 SPDAT 推进，SS 上升沿由 spiCsHigh 收尾。 */
      spi: {
        mode: 'flash', transfers: 0, lastTx: 0xFF, lastRx: 0xFF,
        status: 0, cmd: 0, phase: 'cmd', addr: 0, addrLeft: 0,
        out: [], outIdx: 0, writeMode: false, eraseMode: false, dummy: 0
      },
      /* 按键抖动：真实按键在按下/松开的 5~20ms 内电平会来回跳。
         默认关，打开后 readPort 在抖动窗口内返回抖动的值，用来演示消抖的必要性。 */
      bounce: { on: false, win: {} },
      scanCount: 0,
      /* 时序图用的电平记录：{ t: 虚拟毫秒, port, v } —— 只在电平真正变化时入队。
         全程视图要保留整次运行，所以上限给得大；到顶后按时间桶抽稀，不缩短时间范围。 */
      trace: [],
      traceCompacted: false,
      traceLimit: 60000
    };

    RTC.lastVtime = 0;      /* 每次构建从 0 开始计虚拟时间，时间基准由“电池”保留 */

    /* ---------------- DS1302 时钟 + XPT2046 模数 ----------------
       两台都是边沿驱动：CE/SCLK 或 CS/DCLK 一变就推进一位，
       不依赖微秒延时，所以不用改虚拟机的时间模型。 */
    hw.ds1302 = { ce: 0, sclk: 0, mode: 'idle', bits: 0, cmd: 0, data: 0, out: 0, outBit: 0 };
    hw.xpt = { pot: 50, ntc: 25, ldr: 500, ext: 2.5 };
    hw.xptBus = { phase: 'idle', bits: 0, cmd: 0, data16: 0, outIdx: 0, skip: 0 };
    hw.ds18b20 = {
      temp: 25, phase: 'idle', bits: 0, byte: 0, queue: [], outBit: 0,
      fallStep: 0, presenceUntil: 0, releaseAt: 0, matchBits: 0,
      rom: [0x28, 0xAA, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06]
    };
    /* 8×8 点阵：74HC595 列数据（SER=P3.4 / RCLK=P3.5 / SRCLK=P3.6），P0 行选低有效 */
    hw.dot8 = { ser: 1, shift: 0, latch: 0, seen: -1e9, fb: [0, 0, 0, 0, 0, 0, 0, 0] };
    /* LM358：P2.1 的 PWM 经低通后的平均值（只做测量，不影响程序） */
    hw.dac = { level: 1, riseAt: 0, high: 0, start: 0, duty: 0, vout: 0 };
    /* 红外：虚拟遥控器发的 NEC 帧，按虚拟时间在 P3.2 上输出 */
    hw.ir = { active: false, frame: [], start: 0, idx: 0, total: 0, code: 0 };

    /* ---------------- 直流电机 / 风扇 ----------------
       默认接法（面板里可改）：IN1=P3.0  IN2=P3.1  ENA 不接。
       默认避开 DS1302(P3.4~P3.6) 和 XPT2046(P3.5~P3.7)，这样时钟/光敏
       读写时不会误让风扇转；需要 L298N 时再把 ENA 接到实际引脚。
       两种驱动都认：
         ① L298N 标准接法：IN1/IN2 定方向，ENA 送 PWM；
         ② 两脚 PWM：正转脉冲送 IN1、反转脉冲送 IN2。
       占空比用 40ms 滚动窗口统计；长时间不翻转时按当前电平定性：
       常高 = 100%，常低 = 0%。 */
    hw.motor = {
      in1: 'P3.0', in2: 'P3.1', ena: '',
      p: {}, speed: 0, target: 0, dir: 0, lastCalc: -1e9
    };

    /* ---------------- AT24C02（I2C，256 字节） ----------------
       默认 SCL=P3.2  SDA=P3.3，面板里可改。只认 1010xxx 地址，
       支持字节写、页写（8 字节页内回卷）、当前地址读、随机读、连续读。 */
    hw.eeprom = {
      scl: 'P3.2', sda: 'P3.3',
      phase: 'idle', started: false,
      clk: 0, shift: 0, addr: 0, rw: 0,
      needAck: false, ackBit: 1, driveLow: false, ackOwner: '',
      readByte: 0, readBit: 0,
      prevScl: 1, prevSda: 1,
      writes: EEPROM.writes
    };

    function pinParts(pin) {
      if (typeof pin !== 'string' || !/^P[0-3]\.[0-7]$/.test(pin)) return null;
      return { port: pin.slice(0, 2), bit: +pin.slice(3) };
    }
    function newPinStat() {
      return { seen: false, level: 1, lastT: 0, start: 0, high: 0, duty: 0, edges: 0, lastEdge: -1e9 };
    }
    function motorResetPins() {
      hw.motor.p = { in1: newPinStat(), in2: newPinStat(), ena: newPinStat() };
      hw.motor.speed = 0; hw.motor.target = 0; hw.motor.dir = 0; hw.motor.lastCalc = -1e9;
    }
    motorResetPins();

    function motorFeed(st, level, t) {
      if (!st) return;
      if (!t) t = 0;
      if (!st.seen) {
        st.seen = true; st.start = t; st.lastT = t; st.level = level; st.lastEdge = t;
        return;
      }
      if (level === st.level) return;
      if (st.level === 1) st.high += Math.max(0, t - st.lastT);
      st.level = level;
      st.lastT = t;
      st.lastEdge = t;
      st.edges++;
      var total = t - st.start;
      if (total >= 40) {
        st.duty = st.high / total;
        st.start = t; st.high = 0;
      } else if (total > 0) {
        st.duty = (st.high + (level ? t - st.lastT : 0)) / total;
      }
    }

    function motorService(vm) {
      if (!vm) return;
      var m = hw.motor;
      if (vm.vtime - m.lastCalc < 4) return;
      m.lastCalc = vm.vtime;
      var t = vm.vtime;
      ['in1', 'in2', 'ena'].forEach(function (k) {
        var st = m.p[k];
        if (!st || !st.seen) return;
        /* 有翻转时用 motorFeed 算出的「上一个完整窗口」占空比；
           长时间不再翻转就按当前电平定性：常高 = 100%，常低 = 0%。 */
        if (t - st.lastEdge > 120) st.duty = st.level === 1 ? 1 : 0;
      });
      var d1 = m.p.in1.duty || 0, d2 = m.p.in2.duty || 0, de = m.p.ena.duty || 0;
      var target;
      if (m.ena && de > 0.02) {
        if (m.p.in1.level === 1 && m.p.in2.level === 0) target = de;
        else if (m.p.in1.level === 0 && m.p.in2.level === 1) target = -de;
        else target = d1 - d2;
      } else {
        target = d1 - d2;
      }
      if (target > 1) target = 1;
      if (target < -1) target = -1;
      m.target = target;
      m.speed += (target - m.speed) * 0.35;
      if (Math.abs(m.speed) < 0.01) m.speed = 0;
      m.dir = m.speed > 0.02 ? 1 : (m.speed < -0.02 ? -1 : 0);
    }

    function eepromResetBus() {
      var e = hw.eeprom;
      e.phase = 'idle'; e.started = false;
      e.clk = 0; e.shift = 0; e.needAck = false; e.ackBit = 1;
      e.driveLow = false; e.readByte = 0; e.readBit = 0; e.ackOwner = '';
      e.prevScl = 1; e.prevSda = 1;
      e.writes = EEPROM.writes;
    }

    /* ---------------- NRF24L01（SPI 从机 + 虚拟对端） ----------------
       引脚按引脚板：CE=P1.0 CSN=P1.1 SCK=P1.2 MOSI=P1.3 MISO=P1.4。
       默认不插；插上后主机用软件 SPI 发命令。为了能跑通常见例程，
       这里实现寄存器读写、TX/RX FIFO、STATUS 和“自己发给自己”的回环：
       写 TX_PAYLOAD 后拉 CE，虚拟对端收到同一包并放进 RX FIFO。 */
    function nrfReset() {
      var n = hw.nrf;
      n.on = !!n.on;
      n.ce = 0; n.csn = 1; n.sck = 0; n.mosi = 0; n.miso = 1;
      n.phase = 'idle'; n.bits = 0; n.cmd = 0; n.reg = 0; n.read = false;
      n.buf = []; n.out = []; n.outIdx = 0; n.payload = []; n.rx = [];
      n.regs = new Array(0x20).fill(0);
      n.regs[0x00] = 0x0E;       /* CONFIG: EN_CRC | PWR_UP | PRIM_RX=0 */
      n.regs[0x01] = 0x3F;
      n.regs[0x02] = 0x03;
      n.regs[0x03] = 0x03;
      n.regs[0x05] = 76;
      n.regs[0x06] = 0x0E;
      n.regs[0x11] = 32;
      n.status = 0x0E;
      n.txCount = 0; n.rxCount = 0;
    }
    function nrfMiso(vm, bit) {
      hw.nrf.miso = bit ? 1 : 0;
      if (vm) vm.setInputBit('P1', 4, bit ? 1 : 0);
    }
    function nrfReadReg(reg) {
      var n = hw.nrf;
      if (reg === 0x07) return n.status & 0xFF;
      if (reg === 0x17) {
        var st = 0;
        if (!n.rx.length) st |= 0x01;      /* RX_EMPTY */
        if (!n.payload.length) st |= 0x10; /* TX_EMPTY */
        return st;
      }
      return n.regs[reg] & 0xFF;
    }
    function nrfBeginCmd(cmd) {
      var n = hw.nrf;
      n.cmd = cmd & 0xFF;
      n.reg = cmd & 0x1F;
      n.read = !(cmd & 0x20);
      n.phase = 'data'; n.bits = 0; n.byte = 0;
      n.buf = []; n.out = []; n.outIdx = 0;
      if (n.cmd === 0x61) {                 /* R_RX_PAYLOAD */
        n.out = n.rx.slice();
        n.rx = [];
        n.status &= ~0x40;
        n.regs[0x07] = n.status;
      } else if (n.cmd === 0x60) {          /* R_RX_PL_WID */
        n.out = [n.regs[0x11] & 0x3F];
      } else if (n.cmd === 0xE1) {          /* FLUSH_TX */
        n.payload = [];
      } else if (n.cmd === 0xE2) {          /* FLUSH_RX */
        n.rx = [];
        n.status &= ~0x40;
        n.regs[0x07] = n.status;
      } else if (n.cmd === 0xFF) {          /* NOP */
        n.out = [n.status];
      } else if (n.read) {
        n.out = [nrfReadReg(n.reg)];
      }
    }
    function nrfWriteByte(byte) {
      var n = hw.nrf;
      if (n.cmd === 0xA0 || n.cmd === 0xB0) {   /* W_TX_PAYLOAD / NOACK */
        n.payload.push(byte & 0xFF);
        return;
      }
      if (n.cmd === 0x20 || (n.cmd & 0xE0) === 0x20) {   /* W_REGISTER */
        if (n.reg === 0x07) {
          n.status &= ~(byte & 0x70);
          n.regs[0x07] = n.status;
        } else {
          n.regs[n.reg] = byte & 0xFF;
        }
      }
      /* 其他命令（FLUSH/ACTIVATE/NOP）不需要数据字节 */
    }
    function nrfShiftOut(vm) {
      var n = hw.nrf;
      var bit = 1;
      if (n.outIdx < n.out.length * 8) {
        bit = (n.out[n.outIdx >> 3] >> (7 - (n.outIdx & 7))) & 1;
      }
      n.outIdx++;
      nrfMiso(vm, bit);
    }
    function nrfTransmit() {
      var n = hw.nrf;
      if (!n.payload.length) return;
      n.rx = n.payload.slice();
      n.payload = [];
      n.status |= 0x40 | 0x20;      /* RX_DR | TX_DS */
      n.regs[0x07] = n.status;
      n.txCount++;
      n.rxCount++;
    }
    function nrfEdge(oldV, newV, vm) {
      var n = hw.nrf;
      if (!n.on) return;
      var ce = (newV >> 0) & 1, csn = (newV >> 1) & 1;
      var sck = (newV >> 2) & 1, mosi = (newV >> 3) & 1;
      var oldSck = (oldV >> 2) & 1, oldCe = (oldV >> 0) & 1;
      n.ce = ce; n.csn = csn; n.sck = sck; n.mosi = mosi;
      if (csn) {
        n.phase = 'idle'; n.bits = 0;
        nrfMiso(vm, 1);
      } else if (sck && !oldSck) {
        if (n.phase === 'idle') { n.phase = 'cmd'; n.bits = 0; n.cmd = 0; }
        if (n.phase === 'cmd') {
          n.cmd = ((n.cmd << 1) | mosi) & 0xFF;
          n.bits++;
          if (n.bits === 8) nrfBeginCmd(n.cmd);
        } else if (n.phase === 'data') {
          if (n.read || n.cmd === 0x61 || n.cmd === 0x60 || n.cmd === 0xFF) {
            nrfShiftOut(vm);
          } else {
            n.byte = ((n.byte << 1) | mosi) & 0xFF;
            n.bits++;
            if (n.bits === 8) { nrfWriteByte(n.byte); n.byte = 0; n.bits = 0; }
          }
        }
      }
      if (ce && !oldCe) nrfTransmit();
    }
    hw.setNrf = function (on) {
      hw.nrf.on = !!on;
      nrfReset();
    };
    hw.nrfStatus = function () {
      var n = hw.nrf;
      return { on: n.on, status: n.status, tx: n.txCount, rx: n.rxCount,
               payload: n.payload.slice(), rxPayload: n.rx.slice() };
    };
    nrfReset();

    function eepromStart() {
      var e = hw.eeprom;
      e.started = true;
      e.phase = 'addr';
      e.clk = 0; e.shift = 0; e.needAck = false; e.driveLow = false; e.ackOwner = '';
    }
    function eepromStop() {
      var e = hw.eeprom;
      e.started = false; e.phase = 'idle'; e.clk = 0; e.driveLow = false;
    }
    function eepromRise(sda) {
      var e = hw.eeprom;
      if (!e.started || e.phase === 'idle') return;
      if (e.clk < 8) {
        if (e.phase !== 'read') e.shift = ((e.shift << 1) | sda) & 0xFF;
      } else if (e.clk === 8) {
        e.ackBit = sda;         /* 读模式下第 9 个时钟是主机的 ACK / NACK */
      }
      e.clk++;
    }
    function eepromOutput() {
      var e = hw.eeprom;
      var bit = (e.readByte >> (7 - e.readBit)) & 1;
      e.driveLow = bit === 0;
      e.readBit++;
    }
    function eepromFinish() {
      var e = hw.eeprom;
      if (e.phase === 'addr') {
        var b = e.shift; e.shift = 0;
        e.rw = b & 1;
        if ((b & 0xF0) === 0xA0) {
          e.needAck = true;
          if (e.rw) {
            e.phase = 'read';
            e.readByte = EEPROM.data[e.addr];
            e.readBit = 0;
          } else {
            e.phase = 'word';
          }
        } else {
          e.needAck = false;
          e.phase = 'idle';
        }
      } else if (e.phase === 'word') {
        e.addr = e.shift & 0xFF;
        e.shift = 0; e.needAck = true; e.phase = 'data';
      } else if (e.phase === 'data') {
        EEPROM.data[e.addr] = e.shift & 0xFF;
        EEPROM.writes++;
        e.shift = 0;
        /* 24C02 页写：一页 8 字节，写到页尾回到本页开头 */
        e.addr = (e.addr & 0xF8) | ((e.addr + 1) & 0x07);
        e.needAck = true;
        e.writes = EEPROM.writes;
      }
    }
    function eepromFall() {
      var e = hw.eeprom;
      if (!e.started || e.phase === 'idle') return;
      if (e.clk === 8) {
        /* 第 8 位之后的下降沿：先把字节处理完，才知道要不要拉低 ACK */
        if (e.phase === 'read') {
          e.driveLow = false;
          e.ackOwner = 'master';
        } else {
          eepromFinish();
          e.driveLow = !!e.needAck;
          e.ackOwner = 'slave';
        }
      } else if (e.clk >= 9) {
        /* 第 9 个时钟（ACK）之后的下降沿 */
        e.driveLow = false;
        e.clk = 0;
        if (e.ackOwner === 'slave') {
          if (e.phase === 'read') eepromOutput();
        } else if (e.ackOwner === 'master') {
          if (e.ackBit === 0 && e.phase === 'read') {
            e.addr = (e.addr + 1) & 0xFF;
            e.readByte = EEPROM.data[e.addr];
            e.readBit = 0;
            eepromOutput();
          } else {
            e.phase = 'idle';
          }
        }
        e.ackOwner = '';
      } else if (e.phase === 'read' && e.clk >= 1 && e.clk <= 7) {
        eepromOutput();
      }
    }
    function eepromEdges(port, oldV, newV, vm) {
      var e = hw.eeprom;
      var ps = pinParts(e.scl), pd = pinParts(e.sda);
      if (!ps || !pd || (ps.port !== port && pd.port !== port)) return;
      var newScl = (vm.ports[ps.port] >> ps.bit) & 1;
      var newSda = (vm.ports[pd.port] >> pd.bit) & 1;
      var busOld = e.prevSda & (e.driveLow ? 0 : 1);
      var busNew = newSda & (e.driveLow ? 0 : 1);
      if (e.prevScl === 1 && newScl === 1 && busOld !== busNew) {
        if (busOld === 1 && busNew === 0) eepromStart();
        else if (busOld === 0 && busNew === 1) eepromStop();
      } else if (e.prevScl !== newScl) {
        if (newScl === 1) eepromRise(busNew);
        else eepromFall();
      }
      e.prevScl = newScl;
      e.prevSda = newSda;
    }

    function ioExtras(port, oldV, newV, vm) {
      var t = vm ? vm.vtime : 0;
      ['in1', 'in2', 'ena'].forEach(function (k) {
        var ps = pinParts(hw.motor[k]);
        if (!ps || ps.port !== port) return;
        var a = (oldV >> ps.bit) & 1, b = (newV >> ps.bit) & 1;
        if (a !== b) motorFeed(hw.motor.p[k], b, t);
      });
      eepromEdges(port, oldV, newV, vm);
    }


    function bcd(n) { return ((n / 10 | 0) << 4) | (n % 10); }
    function unbcd(b) { return (b >> 4) * 10 + (b & 0x0F); }
    function rtcSync(vm) {
      if (!vm) return;
      var dt = vm.vtime - RTC.lastVtime;
      if (dt > 0 && RTC.battery) RTC.base += dt;
      RTC.lastVtime = vm.vtime;
    }
    function rtcFields() {
      var d = new Date(RTC.base);
      var wd = d.getUTCDay();
      return {
        year: d.getUTCFullYear() % 100,
        month: d.getUTCMonth() + 1,
        date: d.getUTCDate(),
        hour: d.getUTCHours(),
        minute: d.getUTCMinutes(),
        second: d.getUTCSeconds(),
        day: wd === 0 ? 7 : wd
      };
    }
    function rtcRead(reg, vm) {
      rtcSync(vm);
      var f = rtcFields();
      if (reg === 0) return bcd(f.second) & 0x7F;
      if (reg === 1) return bcd(f.minute);
      if (reg === 2) return bcd(f.hour);
      if (reg === 3) return bcd(f.date);
      if (reg === 4) return bcd(f.month);
      if (reg === 5) return f.day;
      if (reg === 6) return bcd(f.year);
      if (reg === 7) return RTC.wp ? 0x80 : 0x00;
      return 0;
    }
    function rtcWrite(reg, raw, vm) {
      if (reg === 7) { RTC.wp = raw & 0x80; return; }
      if (RTC.wp) return;
      rtcSync(vm);
      var f = rtcFields(), v = unbcd(raw & 0xFF);
      if (reg === 0) f.second = v & 0x7F;
      else if (reg === 1) f.minute = v & 0x7F;
      else if (reg === 2) f.hour = v & 0x3F;
      else if (reg === 3) f.date = v & 0x3F;
      else if (reg === 4) f.month = v & 0x1F;
      else if (reg === 5) f.day = (v & 7) || 1;
      else if (reg === 6) f.year = v & 0xFF;
      RTC.base = Date.UTC(2000 + f.year, f.month - 1, f.date, f.hour, f.minute, f.second);
      RTC.lastVtime = vm ? vm.vtime : RTC.lastVtime;
    }
    function dsEdge(oldV, newV, vm) {
      var ds = hw.ds1302;
      var ceOld = (oldV >> 5) & 1, ce = (newV >> 5) & 1;
      var clkOld = (oldV >> 6) & 1, clk = (newV >> 6) & 1;
      var io = (newV >> 4) & 1;
      if (ce && !ceOld) { ds.ce = 1; ds.mode = 'cmd'; ds.bits = 0; ds.cmd = 0; ds.data = 0; }
      if (!ce && ceOld) {
        ds.ce = 0;
        if (ds.mode === 'write' && ds.bits >= 8) rtcWrite((ds.cmd & 0x1E) >> 1, ds.data, vm);
        ds.mode = 'idle';
      }
      if (!ds.ce) return;
      if (clk && !clkOld) {
        if (ds.mode === 'cmd') {
          ds.cmd |= io << ds.bits;
          ds.bits++;
          if (ds.bits === 8) {
            if (ds.cmd & 1) {
              ds.mode = 'read';
              ds.out = rtcRead((ds.cmd & 0x1E) >> 1, vm);
              ds.outBit = 0;
            } else { ds.mode = 'write'; ds.bits = 0; ds.data = 0; }
          }
        } else if (ds.mode === 'write') {
          ds.data |= io << ds.bits;
          ds.bits++;
        }
      } else if (!clk && clkOld && ds.mode === 'read') {
        var bitv = ds.outBit < 8 ? ((ds.out >> ds.outBit) & 1) : 0;
        ds.outBit++;
        if (vm) vm.setInputBit('P3', 4, bitv);
      }
    }
    function xptValue(cmd) {
      var x = hw.xpt, ch = cmd & 0xF0;
      if (ch === 0x90) return Math.round(x.pot / 100 * 4095);
      if (ch === 0xA0) return Math.round(x.ldr / 1000 * 4095);
      if (ch === 0xD0) return Math.round((80 - x.ntc) / 100 * 4095);
      if (ch === 0xE0) return Math.round(x.ext / 5 * 4095);
      return 0;
    }
    function xptEdge(oldV, newV, vm) {
      var s = hw.xptBus;
      var csOld = (oldV >> 5) & 1, cs = (newV >> 5) & 1;
      var clkOld = (oldV >> 6) & 1, clk = (newV >> 6) & 1;
      var din = (newV >> 4) & 1;
      if (!cs && csOld) { s.phase = 'cmd'; s.bits = 0; s.cmd = 0; s.outIdx = 0; s.skip = 0; }
      if (cs && !csOld) { s.phase = 'idle'; if (vm) vm.setInputBit('P3', 7, 1); }
      if (cs) return;
      if (clk && !clkOld) {
        if (s.phase === 'cmd') {
          s.cmd |= din << (7 - s.bits);
          s.bits++;
          if (s.bits === 8) {
            s.phase = 'data';
            s.data16 = (xptValue(s.cmd) & 0x0FFF) << 4;
            s.outIdx = 0;
            s.skip = 1;       /* 命令字最后那个下降沿是转换间隙，不算数据位 */
          }
        }
      } else if (!clk && clkOld && s.phase === 'data') {
        if (s.skip > 0) { s.skip--; if (vm) vm.setInputBit('P3', 7, 1); return; }
        var bitv = s.outIdx < 16 ? ((s.data16 >> (15 - s.outIdx)) & 1) : 0;
        s.outIdx++;
        if (vm) vm.setInputBit('P3', 7, bitv);
      }
    }

    /* ---------------- DS18B20 单总线 ----------------
       忙等循环不推进虚拟时间，所以用“语句数”近似时序（按实测语句节拍折算）：
       复位低电平约 249 条、写 1 约 6 条、写 0 约 32 条、读时隙约 4 条。 */
    function ds18NextBit() {
      var d = hw.ds18b20;
      if (!d.queue.length) return 1;
      var b = (d.queue[0] >> d.outBit) & 1;
      d.outBit++;
      if (d.outBit >= 8) { d.queue.shift(); d.outBit = 0; }
      return b;
    }
    function ds18Scratchpad() {
      var t = Math.round((hw.ds18b20.temp || 0) * 16);
      return [t & 0xFF, (t >> 8) & 0xFF, 0x4B, 0x46, 0x7F, 0xFF, 0x0C, 0x10, 0x00];
    }
    function ds18Edge(oldV, newV, vm) {
      var d = hw.ds18b20;
      var a = (oldV >> 7) & 1, b = (newV >> 7) & 1;
      if (a === b) return;
      if (b === 0) { d.fallStep = vm ? vm.stepCount : 0; return; }
      var lowSteps = (vm ? vm.stepCount : 0) - d.fallStep;
      if (d.presenceUntil) return;
      if (lowSteps > 100) {
        /* 复位脉冲：拉低应答；主机约 40 条语句后采样，120 条后释放，赶在命令字节之前 */
        d.phase = 'rom'; d.bits = 0; d.byte = 0; d.queue = []; d.outBit = 0;
        d.presenceUntil = (vm ? vm.stepCount : 0) + 120;
        if (vm) vm.setInputBit('P3', 7, 0);
        return;
      }
      if (d.phase === 'read' || d.phase === 'readrom') {
        var bit = ds18NextBit();
        if (bit === 0) {
          if (vm) vm.setInputBit('P3', 7, 0);
          d.releaseAt = (vm ? vm.stepCount : 0) + 14;
        }
        return;
      }
      if (d.phase === 'match') {
        d.matchBits++;
        if (d.matchBits >= 64) { d.phase = 'func'; d.bits = 0; d.byte = 0; d.matchBits = 0; }
        return;
      }
      if (d.phase !== 'rom' && d.phase !== 'func') return;
      var v = lowSteps < 15 ? 1 : 0;
      d.byte |= v << d.bits;
      d.bits++;
      if (d.bits < 8) return;
      var cmd = d.byte;
      d.byte = 0; d.bits = 0;
      if (d.phase === 'rom') {
        if (cmd === 0xCC) d.phase = 'func';
        else if (cmd === 0x33) { d.phase = 'readrom'; d.queue = d.rom.slice(); d.outBit = 0; }
        else if (cmd === 0x55) { d.phase = 'match'; d.matchBits = 0; }
        else d.phase = 'idle';
      } else {
        if (cmd === 0x44) d.phase = 'convert';
        else if (cmd === 0xBE) { d.phase = 'read'; d.queue = ds18Scratchpad(); d.outBit = 0; }
        else d.phase = 'idle';
      }
    }
    hw.service = function (vm) {
      var d = hw.ds18b20;
      if (d.presenceUntil && vm.stepCount >= d.presenceUntil) {
        d.presenceUntil = 0;
        vm.setInputBit('P3', 7, 1);
      }
      if (d.releaseAt && vm.stepCount >= d.releaseAt) {
        d.releaseAt = 0;
        vm.setInputBit('P3', 7, 1);
      }
      if (hw.ir.active) {
        /* 帧表里的时间是微秒，vtime 是毫秒，先换算再比较 */
        var e = (vm.vtime - hw.ir.start) * 1000;
        if (e >= hw.ir.total) {
          hw.ir.active = false;
          vm.setInputBit('P3', 2, 1);
        } else {
          var seg = hw.ir.frame, k = 0;
          while (k < seg.length - 1 && seg[k + 1].t <= e) k++;
          /* 每拍都把电平写回去：帧开始那一刻 P3.2 可能刚被 syncAll 拉高，
             只按“段变化”写会丢掉引导码的第一个低电平 */
          hw.ir.idx = k;
          vm.setInputBit('P3', 2, seg[k].l);
        }
      }
      motorService(vm);
    };
    hw.setTemp = function (c) {
      hw.ds18b20.temp = Math.max(-55, Math.min(125, +c || 0));
    };

    /* 74HC595：SER 在 SRCLK 上升沿移入，RCLK 上升沿锁存到列输出 */
    function dotEdge(oldV, newV, vm) {
      var d = hw.dot8;
      var ser = (newV >> 4) & 1;
      var srOld = (oldV >> 6) & 1, sr = (newV >> 6) & 1;
      var rcOld = (oldV >> 5) & 1, rc = (newV >> 5) & 1;
      if (ser !== ((oldV >> 4) & 1)) d.ser = ser;
      if (sr && !srOld) { d.shift = ((d.shift << 1) | d.ser) & 0xFF; d.seen = vm ? vm.vtime : 0; }
      if (rc && !rcOld) { d.latch = d.shift; d.seen = vm ? vm.vtime : 0; }
    }
    /* LM358：P2.1 的 PWM 占空比 -> 0~5V，100ms 滚动窗口 */
    function dacEdge(level, vm) {
      var d = hw.dac;
      if (!vm) return;
      var t = vm.vtime;
      if (!d.start) { d.start = t; d.riseAt = t; }
      if (d.level === 1 && level === 0) d.high += Math.max(0, t - d.riseAt);
      if (level === 1) d.riseAt = t;
      d.level = level;
      var total = t - d.start;
      if (total >= 100) {
        d.duty = d.high / total;
        d.vout = d.duty * 5;
        d.high = 0; d.start = t; d.riseAt = level ? t : 0;
      } else if (total > 0) {
        d.duty = (d.high + (level ? t - d.riseAt : 0)) / total;
        d.vout = d.duty * 5;
      }
    }
    /* 红外遥控：NEC 帧（地址 0x00 + 命令），按虚拟时间输出到 P3.2 */
    hw.irSend = function (code, vm) {
      if (!vm) return false;
      var cmd = code & 0xFF;
      var bits = [];
      [0x00, 0xFF, cmd, (~cmd) & 0xFF].forEach(function (b) {
        for (var i = 0; i < 8; i++) bits.push((b >> i) & 1);
      });
      var seg = [{ l: 0, ms: 9000 }, { l: 1, ms: 4500 }];
      bits.forEach(function (bit) {
        seg.push({ l: 0, ms: 560 });
        seg.push({ l: 1, ms: bit ? 1690 : 560 });
      });
      seg.push({ l: 0, ms: 560 });
      seg.push({ l: 1, ms: 120000 });
      var t = 0;
      seg.forEach(function (s) { s.t = t; t += s.ms; });
      hw.ir.frame = seg;
      hw.ir.start = vm.vtime;
      hw.ir.idx = 0;
      hw.ir.total = t;
      hw.ir.code = cmd;
      hw.ir.active = true;
      vm.setInputBit('P3', 2, 0);
      return true;
    };

    hw.onP3 = function (oldV, newV, vm) {
      dsEdge(oldV, newV, vm);
      xptEdge(oldV, newV, vm);
      ds18Edge(oldV, newV, vm);
      dotEdge(oldV, newV, vm);
    };
    hw.setXpt = function (v) {
      if (!v) return;
      if (v.pot != null) hw.xpt.pot = Math.max(0, Math.min(100, +v.pot || 0));
      if (v.ntc != null) hw.xpt.ntc = Math.max(-20, Math.min(80, +v.ntc || 0));
      if (v.ldr != null) hw.xpt.ldr = Math.max(0, Math.min(1000, +v.ldr || 0));
      if (v.ext != null) hw.xpt.ext = Math.max(0, Math.min(5, +v.ext || 0));
    };
    hw.setRtc = function (f, vm) {
      if (!f) return;
      var cur = rtcFields();
      ['year', 'month', 'date', 'hour', 'minute', 'second', 'day'].forEach(function (k) {
        if (f[k] != null) cur[k] = +f[k];
      });
      RTC.base = Date.UTC(2000 + cur.year, cur.month - 1, cur.date, cur.hour, cur.minute, cur.second);
      RTC.wp = 0;             /* 手动设时间时顺手解除写保护 */
      RTC.lastVtime = vm ? vm.vtime : 0;
    };
    hw.setRtcBattery = function (on, vm) {
      rtcSync(vm);
      RTC.battery = !!on;
      RTC.lastVtime = vm ? vm.vtime : RTC.lastVtime;
    };
    hw.ds1302Now = function (vm) { rtcSync(vm); return rtcFields(); };
    hw.tickRtc = function (ms) {
      /* 程序没在跑的时候，时钟按真实时间走（真板上的 RTC 本来就不受 MCU 控制） */
      if (RTC.battery && ms > 0) RTC.base += ms;
    };
    hw.rtcBattery = function () { return RTC.battery; };

    /* 密集扫描（例如数码管 1ms 扫 8 位）几秒就能攒几万条。
       按时间桶压缩：同一桶内每个端口只留最后一次变化，整次运行的起止时刻和宏观波形都还在，
       而且每个端口自身的 t 依旧严格递增，绘制时不会左右回跳。 */
    hw.compactTrace = function () {
      var tr = hw.trace;
      if (tr.length < 2) return;
      var total = tr[tr.length - 1].t || 1;
      var bucket = Math.max(total / 3000, 1e-6);
      var out = [], map = {}, cur = -1;
      var ports = ['P0', 'P1', 'P2', 'P3', 'U1', 'U2'];
      function flush() {
        for (var j = 0; j < ports.length; j++) if (map[ports[j]]) out.push(map[ports[j]]);
        map = {};
      }
      for (var i = 0; i < tr.length; i++) {
        var e = tr[i];
        var b = Math.floor(e.t / bucket);
        if (b !== cur) { if (cur >= 0) flush(); cur = b; }
        map[e.port] = e;
      }
      flush();
      hw.trace = out;
      hw.traceCompacted = true;
    };

    hw.pushTrace = function (port, v, t) {
      var tr = hw.trace;
      tr.push({ t: t, port: port, v: v & 0xFF });
      if (tr.length > hw.traceLimit) hw.compactTrace();
    };
    /* 串口发送的逐位电平：U1 / U2 两条虚拟泳道，不占用真实 P3.0/P3.1。 */
    hw.uartTrace = function (unit, level, t) {
      hw.pushTrace(unit, level ? 1 : 0, t);
    };

    hw.reset = function () {
      hw.leds = [0, 0, 0, 0, 0, 0, 0, 0];
      hw.nixie = [0, 0, 0, 0, 0, 0, 0, 0];
      hw.nixieTime = new Array(8).fill(-1e9);
      hw.lcdActive = false;
      hw.lcdSeenAt = -1e9;
      hw.lcd = { ddram: new Array(80).fill(32), addr: 0, writes: 0 };
      hw.lcd64 = {
        kind: hw.lcd64.kind, on: false, writes: 0, basic: true, gfx: false,
        ac: 0, ddram: new Array(64).fill(32)
      };
      nrfReset();
      hw.buzzer = { level: 1, flips: 0, lastFlip: -1e9, prevFlip: -1e9 };
      hw.matrix = new Array(16).fill(0);
      hw.bounce.win = {};
      hw.scanCount = 0;
      hw.trace = [];
      hw.traceCompacted = false;
      hw.ds1302 = { ce: 0, sclk: 0, mode: 'idle', bits: 0, cmd: 0, data: 0, out: 0, outBit: 0 };
      hw.xptBus = { phase: 'idle', bits: 0, cmd: 0, data16: 0, outIdx: 0, skip: 0 };
      hw.ds18b20 = {
        temp: hw.ds18b20.temp, phase: 'idle', bits: 0, byte: 0, queue: [], outBit: 0,
        fallStep: 0, presenceUntil: 0, releaseAt: 0, matchBits: 0,
        rom: [0x28, 0xAA, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06]
      };
      hw.dot8 = { ser: 1, shift: 0, latch: 0, seen: -1e9, fb: [0, 0, 0, 0, 0, 0, 0, 0] };
      hw.dac = { level: 1, riseAt: 0, high: 0, start: 0, duty: 0, vout: 0 };
      hw.ir = { active: false, frame: [], start: 0, idx: 0, total: 0, code: 0 };
      motorResetPins();
      eepromResetBus();
      /* 时钟走时、XPT/DS18B20 的设置、EEPROM 内容都不清：
         时钟靠备用电池，旋钮是用户拧的，EEPROM 掉电本来就该保留 */
    };

    hw.syncAll = function (vm) {
      hw.updateLeds(vm);
    };

    hw.updateLeds = function (vm) {
      var p2 = vm.ports.P2;
      for (var i = 0; i < 8; i++) hw.leds[i] = ((p2 >> i) & 1) === 0 ? 1 : 0;
    };

    /* 片内 ADC：通道号由芯片描述表决定；这里只保存滑杆值，量程由 VM 按位数夹紧 */
    hw.adcRead = function (ch) {
      var v = hw.adc.ch[ch & 15] | 0;
      return v < 0 ? 0 : v;
    };
    hw.setAdc = function (ch, v) {
      hw.adc.ch[ch & 15] = Math.max(0, Math.min(4095, v | 0));
    };
    /* 片内 PCA/PWM：VM 按 CCAPnH 算出占空比后同步过来，界面只读 */
    hw.setPwm = function (i, on, duty, hz, pin, bits) {
      var p = hw.pwm[i];
      if (!p) return;
      p.on = !!on;
      p.duty = duty;
      p.hz = hz;
      p.bits = bits || 8;
      if (pin) p.pin = pin;
    };

    /* ---------------- STC15 硬件 SPI：虚拟 Flash / 回环 ----------------
       VM 写 SPDAT 时调用 spiTransfer 交换一字节；SS 上升沿调用 spiCsHigh，
       把一条命令的 phase 收回到 cmd。Flash 内容在 SPI_FLASH 里跨运行保留。 */
    hw.spiReset = function () {
      var st = hw.spi;
      st.cmd = 0;
      st.phase = 'cmd';
      st.addr = 0;
      st.addrLeft = 0;
      st.out = [];
      st.outIdx = 0;
      st.writeMode = false;
      st.eraseMode = false;
      st.dummy = 0;
    };
    hw.spiCsHigh = function () {
      hw.spiReset();
    };
    hw.setSpiMode = function (mode) {
      hw.spi.mode = mode === 'loop' ? 'loop' : 'flash';
      hw.spi.transfers = 0;
      hw.spiReset();
    };
    hw.spiTransfer = function (tx) {
      var st = hw.spi;
      tx = tx & 0xFF;
      st.transfers++;
      st.lastTx = tx;
      if (st.mode === 'loop') {
        st.lastRx = tx;
        return tx;
      }
      /* 先吐上一条命令排好的返回字节（JEDEC ID / 状态寄存器） */
      if (st.outIdx < st.out.length) {
        var rx = st.out[st.outIdx++];
        if (st.outIdx >= st.out.length) {
          st.out = [];
          st.outIdx = 0;
          if (st.phase === 'id' || st.phase === 'status') st.phase = 'cmd';
        }
        st.lastRx = rx;
        return rx;
      }
      if (st.phase === 'cmd') {
        st.cmd = tx;
        if (tx === 0x9F) {                    /* JEDEC ID */
          st.phase = 'id';
          st.out = [0xEF, 0x40, 0x18];
          st.outIdx = 0;
        } else if (tx === 0x05) {             /* RDSR */
          st.phase = 'status';
          st.out = [st.status & 0xFF];
          st.outIdx = 0;
        } else if (tx === 0x06) {             /* WREN */
          st.status |= 0x01;
          st.phase = 'cmd';
        } else if (tx === 0x04) {             /* WRDI */
          st.status &= ~0x01;
          st.phase = 'cmd';
        } else if (tx === 0x03 || tx === 0x0B) {  /* READ / FAST READ */
          st.phase = 'addr';
          st.addr = 0;
          st.addrLeft = 3;
          st.writeMode = false;
          st.eraseMode = false;
          st.dummy = tx === 0x0B ? 1 : 0;
        } else if (tx === 0x02) {             /* PAGE PROGRAM */
          st.phase = 'addr';
          st.addr = 0;
          st.addrLeft = 3;
          st.writeMode = true;
          st.eraseMode = false;
        } else if (tx === 0x20 || tx === 0xD8) {  /* SECTOR ERASE */
          st.phase = 'addr';
          st.addr = 0;
          st.addrLeft = 3;
          st.writeMode = false;
          st.eraseMode = true;
        } else if (tx === 0x01) {             /* WRSR */
          st.phase = 'wstatus';
        } else {
          st.phase = 'cmd';
        }
        st.lastRx = 0xFF;
        return 0xFF;
      }
      if (st.phase === 'addr') {
        st.addr = ((st.addr << 8) | tx) & 0xFFFFFF;
        st.addrLeft--;
        if (st.addrLeft === 0) {
          if (st.eraseMode) {
            var base = st.addr & ~0xFFF;
            for (var i = 0; i < 4096; i++) SPI_FLASH.data[(base + i) & 0xFFFF] = 0xFF;
            st.status &= ~0x01;
            SPI_FLASH.writes++;
            st.eraseMode = false;
            st.phase = 'cmd';
          } else if (st.writeMode) {
            st.phase = 'write';
          } else {
            st.phase = 'read';
          }
        }
        st.lastRx = 0xFF;
        return 0xFF;
      }
      if (st.phase === 'wstatus') {
        st.status = tx & 0xFF;
        st.phase = 'cmd';
        st.lastRx = 0xFF;
        return 0xFF;
      }
      if (st.phase === 'read') {
        if (st.dummy > 0) {
          st.dummy--;
          st.lastRx = 0xFF;
          return 0xFF;
        }
        var d = SPI_FLASH.data[st.addr & 0xFFFF];
        st.addr = (st.addr + 1) & 0xFFFFFF;
        st.lastRx = d;
        return d;
      }
      if (st.phase === 'write') {
        SPI_FLASH.data[st.addr & 0xFFFF] = tx;
        st.addr = (st.addr + 1) & 0xFFFFFF;
        SPI_FLASH.writes++;
        st.status &= ~0x01;                   /* 写完一字节就清 WEL */
        st.lastRx = 0xFF;
        return 0xFF;
      }
      st.lastRx = 0xFF;
      return 0xFF;
    };
    hw.spiFlashWrites = function () { return SPI_FLASH.writes; };
    hw.spiFlashHex = function (offset, count) {
      var out = [];
      for (var i = 0; i < (count || 16); i++) {
        var b = SPI_FLASH.data[((offset || 0) + i) & 0xFFFF];
        out.push((b < 16 ? '0' : '') + b.toString(16).toUpperCase());
      }
      return out.join(' ');
    };
    hw.spiClear = function () {
      for (var i = 0; i < SPI_FLASH.data.length; i++) SPI_FLASH.data[i] = 0xFF;
      SPI_FLASH.writes = 0;
      hw.spi.status = 0;
      hw.spi.transfers = 0;
      hw.spiReset();
    };

    /* 位选译码：P2.4/P2.3/P2.2 -> 74HC138 -> 第几位数码管 */
    hw.decodeLocation = function (vm) {
      var p2 = vm.ports.P2;
      var sel = (((p2 >> 4) & 1) << 2) | (((p2 >> 3) & 1) << 1) | ((p2 >> 2) & 1);
      return 8 - sel;   // 讲义 Nixie() 的 Location：1~8
    };

    hw.onBitWrite = function (port, bit, val, vm) {
      /* 程序一旦操作 LCD 控制线，P0 的写入就视为 LCD 数据，不再当作数码管段码 */
      if (port === 'P2' && (bit >= 5 && bit <= 7)) {
        hw.lcdActive = true;
        hw.lcdSeenAt = vm ? vm.vtime : 0;
      }
      if (port === 'P1' && bit === 5) {
        if (hw.buzzer.level !== val) {
          hw.buzzer.flips++;
          hw.buzzer.prevFlip = hw.buzzer.lastFlip;
          hw.buzzer.lastFlip = vm ? vm.vtime : 0;
        }
        hw.buzzer.level = val;
      }
    };

    hw.onPortWrite = function (port, oldV, newV, vm) {
      /* 电平真的变了才记一次，时序图用 */
      if (oldV !== newV) hw.pushTrace(port, newV, vm ? vm.vtime : 0);
      if (port === 'P2') {
        hw.updateLeds(vm);
        var enOld = (oldV >> 7) & 1, enNew = (newV >> 7) & 1;
        if (enOld === 1 && enNew === 0) {
          if (hw.lcd64.kind === '12864') hw.lcd64Latch(vm);
          else hw.lcdLatch(vm);
        }
        var daOld = (oldV >> 1) & 1, daNew = (newV >> 1) & 1;
        if (daOld !== daNew) dacEdge(daNew, vm);
      }
      if (port === 'P1') {
        var bOld = (oldV >> 5) & 1, bNew = (newV >> 5) & 1;
        /* 位写和整口写会先后各来一次，电平没真变就不要再记一遍，否则翻转间隔会被抹成 0 */
        if (bOld !== bNew && hw.buzzer.level !== bNew) {
          hw.buzzer.flips++;
          hw.buzzer.prevFlip = hw.buzzer.lastFlip;
          hw.buzzer.lastFlip = vm ? vm.vtime : 0;
        }
        hw.buzzer.level = bNew;
        nrfEdge(oldV, newV, vm);
      }
      if (port === 'P0') {
        /* 最近 20ms 动过 595，就把 P0 当点阵行选（低有效），不再当数码管段码 */
        if (hw.dot8.seen > -1e8 && vm && (vm.vtime - hw.dot8.seen) < 20) {
          for (var db = 0; db < 8; db++) {
            if (((newV >> db) & 1) === 0) hw.dot8.fb[7 - db] = hw.dot8.latch;
          }
          return;
        }
        /* LCD 不会一直占着 P0：20ms 内没有新的 LCD 写操作，就认为程序已经切回数码管扫描。
           以前 lcdActive 一旦置位永不恢复，用过 LCD 的程序再扫数码管会整片不亮。 */
        var fresh = hw.lcdActive && (vm ? (vm.vtime - hw.lcdSeenAt) : 0) < 20;
        if (!fresh) {
          hw.lcdActive = false;
          if (newV !== 0) {
            var loc = hw.decodeLocation(vm);
            if (loc >= 1 && loc <= 8) {
              hw.nixie[loc - 1] = newV & 0xFF;
              hw.nixieTime[loc - 1] = vm.vtime;
              hw.scanCount++;
            }
          }
        }
      }
      if (port === 'P3') hw.onP3(oldV, newV, vm);
      ioExtras(port, oldV, newV, vm);
    };

    /* LCD1602：E 下降沿锁存 */
    hw.lcdLatch = function (vm) {
      var rs = (vm.ports.P2 >> 6) & 1;
      var data = vm.ports.P0 & 0xFF;
      var lcd = hw.lcd;
      hw.lcdSeenAt = vm.vtime;
      lcd.writes++;
      if (rs === 1) {
        if (lcd.addr >= 0 && lcd.addr < 80) lcd.ddram[lcd.addr] = data;
        lcd.addr = lcd.addr === 0x27 ? 0x40 : (lcd.addr + 1) % 80;
      } else {
        if (data === 0x01) { lcd.ddram.fill(32); lcd.addr = 0; }
        else if (data === 0x02) { lcd.addr = 0; }
        else if (data & 0x80) { lcd.addr = data & 0x7F; }
      }
    };

    hw.lcdText = function () {
      function row(base) {
        var s = '';
        for (var i = 0; i < 16; i++) {
          var c = hw.lcd.ddram[base + i];
          s += (c >= 32 && c <= 126) ? String.fromCharCode(c) : ' ';
        }
        return s;
      }
      return [row(0x00), row(0x40)];
    };

    /* LCD12864（ST7920）8 位并口：RS=P2.6 RW=P2.5 E=P2.7 数据=P0。
       基础指令集只做教学里最常用的清屏、回 home、四行地址和字符写入；
       图形模式先保留状态位，避免初始化序列把屏判成 1602。 */
    hw.lcd64Latch = function (vm) {
      var rs = (vm.ports.P2 >> 6) & 1;
      var rw = (vm.ports.P2 >> 5) & 1;
      var data = vm.ports.P0 & 0xFF;
      var l = hw.lcd64;
      hw.lcdSeenAt = vm.vtime;
      l.writes++;
      if (rw) return;                       /* 读忙/读数据：本模型不阻塞 */
      if (rs) {
        l.ddram[l.ac & 0x3F] = data;
        l.ac = (l.ac + 1) & 0x3F;
        return;
      }
      if (data === 0x01) {
        l.ddram.fill(32); l.ac = 0; l.basic = true; l.gfx = false;
      } else if (data === 0x02) {
        l.ac = 0;
      } else if (data === 0x30 || data === 0x38) {
        l.basic = true; l.gfx = false;
      } else if (data === 0x34) {
        l.basic = false; l.gfx = false;
      } else if (data === 0x36) {
        l.basic = false; l.gfx = true;
      } else if ((data & 0xF8) === 0x80 || (data & 0xF8) === 0x90
        || (data & 0xF8) === 0x88 || (data & 0xF8) === 0x98) {
        /* ST7920 四行起始地址：0x80/0x90/0x88/0x98，每行 8 个 16 位字。
           本模型按半角位存 16 列，所以字列要乘 2。 */
        var a = data & 0x7F;
        var row = 0;
        if (a & 0x10) row = 1;
        if (a & 0x08) row += 2;
        l.ac = row * 16 + ((a & 0x07) * 2);
      }
    };
    hw.lcd64Text = function () {
      var rows = [];
      for (var r = 0; r < 4; r++) {
        var s = '';
        for (var c = 0; c < 16; c++) {
          var v = hw.lcd64.ddram[r * 16 + c];
          s += (v >= 32 && v <= 126) ? String.fromCharCode(v) : ' ';
        }
        rows.push(s);
      }
      return rows;
    };
    hw.setLcdKind = function (kind) {
      hw.lcd64.kind = kind === '12864' ? '12864' : '1602';
      hw.lcd64.on = hw.lcd64.kind === '12864';
      hw.lcd64.ac = 0;
      hw.lcd64.ddram.fill(32);
      hw.lcd64.writes = 0;
    };

    /* 按键输入：只改变 P3 电平，不触发程序写端口的动作 */
    hw.setKey = function (vm, key, pressed) {
      var bit = KEY_BITS[key];
      if (bit === undefined) return;
      hw.keys[key] = pressed ? 0 : 1;
      vm.setInputBit('P3', bit, pressed ? 0 : 1);
      if (hw.bounce.on) {
        var t0 = vm ? vm.vtime : 0;
        hw.bounce.win[key] = {
          from: t0 + Math.random() * 1.5,
          until: t0 + 6 + Math.random() * 14,
          stable: pressed ? 0 : 1,
          salt: Math.random() * 1000
        };
      }
      hw.pushTrace('P3', vm.ports.P3, vm.vtime);
    };

    /* ---------------- 4×4 矩阵键盘 ----------------
       行接 P1.7~P1.4，列接 P1.3~P1.0。键按下时，它所在的「行线」和「列线」
       被短接在一起，所以两种扫描写法都成立：
         ① 逐行拉低、读列（行列扫描的常见写法）；
         ② 行拉低、读列（很多教材/开发板例程的写法）。
       读操作不改端口本身，只影响"读回来的值"，这样时序图上看到的仍是程序写出去的电平。
       键码与讲义的 ScanKeypad() 一致：第 r 行第 c 列（行 P1.7 起、列 P1.3 起）= r*4 + c + 1。
    ------------------------------------------------------------------ */
    hw.readPort = function (port, written, t) {
      /* 抖动窗口内，P3 上的按键位按伪随机序列跳动 */
      if (port === 'P3' && hw.bounce.on) {
        var now = t || 0;
        Object.keys(hw.bounce.win).forEach(function (k) {
          var w = hw.bounce.win[k];
          if (!w || now > w.until) return;
          var kb = KEY_BITS[k];
          var v = w.stable;
          if (now >= w.from) {
            var step = Math.floor((now - w.from) / 0.6);
            var r = Math.abs(Math.sin((step + w.salt) * 12.9898) * 43758.5453) % 1;
            v = r < 0.55 ? w.stable : (w.stable ? 0 : 1);
          }
          written = v ? (written | (1 << kb)) : (written & ~(1 << kb));
        });
      }
      /* AT24C02 的 SDA 是开漏：它拉低时程序读到 0（ACK 或读出的 0 位） */
      var es = pinParts(hw.eeprom.sda);
      if (es && es.port === port && hw.eeprom.driveLow) written &= ~(1 << es.bit);
      if (port !== 'P1') return written;
      var v = written;
      for (var r = 0; r < 4; r++) {
        for (var c = 0; c < 4; c++) {
          if (!hw.matrix[r * 4 + c]) continue;
          /* 列拉低 → 这一列上按下的键把对应行拉低（列扫描） */
          if (((written >> (3 - c)) & 1) === 0) v &= ~(1 << (7 - r));
          /* 行拉低 → 这一行上按下的键同样把对应列拉低（行扫描） */
          if (((written >> (7 - r)) & 1) === 0) v &= ~(1 << (3 - c));
        }
      }
      return v & 0xFF;
    };
    hw.pressMatrix = function (r, c, down) {
      if (r < 0 || r > 3 || c < 0 || c > 3) return;
      hw.matrix[r * 4 + c] = down ? 1 : 0;
    };
    hw.keypadCodeOf = function (r, c) { return r * 4 + c + 1; };

    /* ---------------- 电机 / EEPROM 的对外接口（界面和测试用） ---------------- */
    hw.setMotorPins = function (in1, in2, ena) {
      hw.motor.in1 = pinParts(in1) ? in1 : '';
      hw.motor.in2 = pinParts(in2) ? in2 : '';
      hw.motor.ena = pinParts(ena) ? ena : '';
      motorResetPins();
    };
    hw.setEepromPins = function (scl, sda) {
      hw.eeprom.scl = pinParts(scl) ? scl : '';
      hw.eeprom.sda = pinParts(sda) ? sda : '';
      eepromResetBus();
    };
    hw.eepromBytes = function () { return EEPROM.data.slice(); };
    hw.eepromLoad = function (arr) {
      if (!arr || arr.length !== 256) return false;
      EEPROM.data = arr.slice(0, 256);
      eepromResetBus();
      return true;
    };
    hw.eepromClear = function () {
      EEPROM.data = new Array(256).fill(0xFF);
      EEPROM.writes++;
      eepromResetBus();
    };
    hw.eepromUsed = function () {
      var n = 0;
      for (var i = 0; i < 256; i++) if (EEPROM.data[i] !== 0xFF) n++;
      return n;
    };
    hw.eepromWrites = function () { return EEPROM.writes; };

    return hw;
  }

  return { createHardware: createHardware, KEY_BITS: KEY_BITS };
});
