/* ==========================================================================
 * STM32F103 示例固件生成器（手写 Thumb 机器码，供预览面板与回归使用）
 *
 * 只覆盖演示需要的几条指令：LDR 字面量、STR/LDR 寄存器偏移、MOVS/SUBS、
 * ADD/CMP/BNE、B、BX LR。生成的镜像带向量表，可直接喂给 STM32F103。
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.STM32DEMO = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var FLASH_BASE = 0x08000000;
  var STACK_TOP = 0x20005000;
  var CODE_BASE = 0x08000100;
  var HANDLER_BASE = 0x08000400;

  function Prog(base) {
    this.base = base || 0x08000100;
    this.items = [];
  }

  Prog.prototype.label = function (name) {
    this.items.push({ k: 'label', name: name });
  };

  Prog.prototype.raw = function (hw) {
    this.items.push({ k: 'raw', hw: hw & 0xFFFF });
  };

  /* LDR rd,[pc,#imm]：字面量统一放在代码之后、4 字节对齐 */
  Prog.prototype.ldr = function (rd, value) {
    this.items.push({ k: 'ldr', rd: rd & 7, value: value >>> 0 });
  };

  /* STR rd,[rn,#imm]（imm 为 0..124，4 的倍数） */
  Prog.prototype.str = function (rd, rn, imm) {
    this.raw(0x6000 | (((imm || 0) / 4) << 6) | ((rn & 7) << 3) | (rd & 7));
  };

  /* LDR rd,[rn,#imm] */
  Prog.prototype.ldrReg = function (rd, rn, imm) {
    this.raw(0x6800 | (((imm || 0) / 4) << 6) | ((rn & 7) << 3) | (rd & 7));
  };

  Prog.prototype.movs = function (rd, imm) {
    this.raw(0x2000 | ((rd & 7) << 8) | (imm & 0xFF));
  };

  Prog.prototype.subs = function (rd, imm) {
    this.raw(0x3800 | ((rd & 7) << 8) | (imm & 0xFF));
  };

  Prog.prototype.adds = function (rd, imm) {
    this.raw(0x3000 | ((rd & 7) << 8) | (imm & 0xFF));
  };

  Prog.prototype.cmp = function (rd, imm) {
    this.raw(0x2800 | ((rd & 7) << 8) | (imm & 0xFF));
  };

  /* 移位立即数（MOVS/LSL/LSR/ASR 的 T1 形式）：amount 为 1..31 */
  Prog.prototype.lsls = function (rd, rm, amount) {
    this.raw(0x0000 | (((amount || 0) & 0x1F) << 6) | ((rm & 7) << 3) | (rd & 7));
  };

  Prog.prototype.lsrs = function (rd, rm, amount) {
    this.raw(0x0800 | (((amount || 0) & 0x1F) << 6) | ((rm & 7) << 3) | (rd & 7));
  };

  Prog.prototype.eors = function (rd, rm) {
    this.raw(0x4040 | ((rm & 7) << 3) | (rd & 7));
  };

  Prog.prototype.bx = function (reg) {
    this.raw(0x4700 | ((reg & 0xF) << 3));
  };

  Prog.prototype.b = function (label) {
    this.items.push({ k: 'b', label: label });
  };

  Prog.prototype.bne = function (label) {
    this.items.push({ k: 'bne', label: label });
  };

  Prog.prototype.assemble = function () {
    var addr = this.base;
    var i, it;
    for (i = 0; i < this.items.length; i++) {
      it = this.items[i];
      if (it.k === 'label') { it.addr = addr; continue; }
      it.addr = addr;
      addr += 2;
    }
    var byName = {};
    for (i = 0; i < this.items.length; i++) {
      it = this.items[i];
      if (it.k === 'label') byName[it.name] = it.addr;
    }
    var litStart = (addr + 3) & ~3;
    var lits = [];
    var words = [];
    for (i = 0; i < this.items.length; i++) {
      it = this.items[i];
      if (it.k === 'label') continue;
      if (it.k === 'raw') { words.push(it.hw & 0xFFFF); continue; }
      if (it.k === 'ldr') {
        var litAddr = litStart + lits.length * 4;
        var base = (it.addr + 4) & ~3;
        var off = litAddr - base;
        if (off < 0 || off > 1020 || off % 4) throw new Error('字面量超出 LDR 范围：' + off);
        words.push(0x4800 | (it.rd << 8) | (off / 4));
        lits.push(it.value);
        continue;
      }
      var target = byName[it.label];
      if (target === undefined) throw new Error('未定义标号：' + it.label);
      var delta = target - (it.addr + 4);
      if (delta % 2) throw new Error('分支目标未对齐：' + it.label);
      var half = delta / 2;
      if (it.k === 'b') {
        if (half < -2048 || half > 2047) throw new Error('B 超出范围');
        words.push(0xE000 | (half & 0x7FF));
      } else {
        if (half < -256 || half > 255) throw new Error('BNE 超出范围');
        words.push(0xD100 | (half & 0xFF));
      }
    }
    var total = litStart + lits.length * 4;
    var bytes = new Uint8Array(total - this.base);
    var self = this;
    function putAt(a, v) {
      var o = a - self.base;
      bytes[o] = v & 0xFF;
      bytes[o + 1] = (v >>> 8) & 0xFF;
    }
    for (i = 0; i < words.length; i++) putAt(this.base + i * 2, words[i]);
    for (i = 0; i < lits.length; i++) {
      putAt(litStart + i * 4, lits[i]);
      putAt(litStart + i * 4 + 2, (lits[i] >>> 16) & 0xFFFF);
    }
    return bytes;
  };

  /* 把若干段代码拼成完整 Flash 镜像，并填向量表。
     vectors：{ 异常号: 处理函数地址 }，例如 { 15: 0x08000400, 44: 0x08000400 } */
  function image(reset, vectors, chunks) {
    var flash = new Uint8Array(0x10000);
    for (var i = 0; i < chunks.length; i++) {
      flash.set(chunks[i].bytes, chunks[i].base - FLASH_BASE);
    }
    function put(a, v) {
      var o = a - FLASH_BASE;
      flash[o] = v & 0xFF;
      flash[o + 1] = (v >>> 8) & 0xFF;
      flash[o + 2] = (v >>> 16) & 0xFF;
      flash[o + 3] = (v >>> 24) & 0xFF;
    }
    put(FLASH_BASE, STACK_TOP);
    put(FLASH_BASE + 4, reset | 1);
    for (var num in vectors) {
      if (!Object.prototype.hasOwnProperty.call(vectors, num)) continue;
      put(FLASH_BASE + Number(num) * 4, vectors[num] | 1);
    }
    return flash;
  }

  function chunk(base, prog) {
    return { base: base, bytes: prog.assemble() };
  }

  /* 时钟初始化：HSE 8 MHz → PLL ×9 → SYSCLK 72 MHz，APB1 二分频 36 MHz。
     真机上这里要轮询 HSERDY/PLLRDY；模型里就绪位即时置起，只用一小段
     延时循环代替等待，保持指令形态和真实启动代码接近。
     APB1 不得超过 36 MHz；APB1 分频≠1 时定时器时钟翻倍，所以 TIM2CLK 仍是 72 MHz。 */
  function setupClock(p) {
    p.ldr(0, 0x40021000);       /* RCC_CR */
    p.ldr(1, 0x01010000);       /* HSEON | PLLON */
    p.str(1, 0);
    p.ldr(0, 0x40021004);       /* RCC_CFGR */
    p.ldr(1, 0x001D0402);       /* PLLSRC=HSE, PLLMUL=×9, PPRE1=/2, SW=PLL */
    p.str(1, 0);
    p.ldr(3, 200);
    p.label('pllwait');
    p.subs(3, 1);
    p.bne('pllwait');
  }

  /* 时钟 + PC13 推挽输出 */
  function setupLed(p) {
    setupClock(p);
    p.ldr(0, 0x40021018);       /* RCC_APB2ENR */
    p.ldr(1, 1 << 4);           /* IOPCEN */
    p.str(1, 0);
    p.ldr(0, 0x40011004);       /* GPIOC_CRH */
    p.ldr(1, 0x44244444);       /* PC13 推挽输出 2 MHz */
    p.str(1, 0);
  }

  /* 主循环延时翻转 PC13（72 MHz 下默认约 0.1 s 翻转一次） */
  function buildBlink(delay) {
    var wait = delay || 600000;
    var p = new Prog();
    setupLed(p);
    p.ldr(0, 0x40011010);       /* GPIOC_BSRR */
    p.ldr(1, 1 << 13);          /* 置位：PC13 高 → 灭 */
    p.ldr(2, 1 << 29);          /* 复位：PC13 低 → 亮 */
    p.label('loop');
    p.str(1, 0);
    p.ldr(3, wait);
    p.label('w1');
    p.subs(3, 1);
    p.bne('w1');
    p.str(2, 0);
    p.ldr(3, wait);
    p.label('w2');
    p.subs(3, 1);
    p.bne('w2');
    p.b('loop');
    return {
      name: '点灯',
      flash: image(CODE_BASE, {}, [chunk(CODE_BASE, p)])
    };
  }

  /* 串口 Hello：72 MHz、开 GPIOA/USART1 时钟、配 PA9 复用推挽、115200 8N1 */
  function buildHello() {
    var text = 'Hello STM32\r\n';
    var p = new Prog();
    setupClock(p);
    p.ldr(0, 0x40021018);
    p.ldr(1, (1 << 2) | (1 << 14));
    p.str(1, 0);
    p.ldr(0, 0x40010804);       /* GPIOA_CRH */
    p.ldr(1, 0x444444B4);       /* PA9：复用推挽 50 MHz */
    p.str(1, 0);
    p.ldr(0, 0x4001380C);       /* USART1_CR1 */
    p.ldr(1, 0x2008);           /* UE | TE */
    p.str(1, 0);
    p.ldr(0, 0x40013808);       /* USART1_BRR */
    p.ldr(1, 0x271);            /* 72 MHz / 115200 */
    p.str(1, 0);
    p.ldr(0, 0x40013804);       /* USART1_DR */
    for (var i = 0; i < text.length; i++) {
      p.movs(1, text.charCodeAt(i));
      p.str(1, 0);
    }
    p.label('end');
    p.b('end');
    return {
      name: '串口',
      flash: image(CODE_BASE, {}, [chunk(CODE_BASE, p)])
    };
  }

  /* SysTick 1 ms 中断（72 MHz）：处理函数给 0x20000000 的计数加一 */
  function buildSystick() {
    var p = new Prog();
    setupClock(p);
    p.ldr(0, 0xE000E010);
    p.ldr(1, 71999);            /* 72 MHz / 72000 = 1 ms */
    p.str(1, 0, 4);             /* LOAD */
    p.movs(1, 0);
    p.str(1, 0, 8);             /* VAL */
    p.movs(1, 7);               /* ENABLE | TICKINT | CLKSOURCE */
    p.str(1, 0, 0);             /* CTRL */
    p.label('loop');
    p.b('loop');

    var h = new Prog(HANDLER_BASE);
    h.ldr(0, 0x20000000);
    h.ldrReg(1, 0, 0);
    h.adds(1, 1);
    h.str(1, 0, 0);
    h.bx(14);
    return {
      name: 'SysTick',
      flash: image(CODE_BASE, { 15: HANDLER_BASE }, [chunk(CODE_BASE, p), chunk(HANDLER_BASE, h)])
    };
  }

  /* TIM2 PWM：PA1/PA2/PA3 分别输出 25% / 50% / 75%，1 kHz，
     同时开更新中断（异常 44），处理函数清 UIF 并给 0x20000000 计数加一。
     PA0 留给按键，所以不用 CH1。 */
  function buildPwm() {
    var p = new Prog();
    setupClock(p);
    p.ldr(0, 0x40021018);       /* RCC_APB2ENR */
    p.ldr(1, 1 << 2);           /* IOPAEN */
    p.str(1, 0);
    p.ldr(0, 0x4002101C);       /* RCC_APB1ENR */
    p.ldr(1, 1 << 0);           /* TIM2EN */
    p.str(1, 0);
    p.ldr(0, 0x40010800);       /* GPIOA_CRL */
    p.ldr(1, 0x4444BBB8);       /* PA0 上拉输入；PA1~PA3 复用推挽 50 MHz */
    p.str(1, 0);

    p.ldr(0, 0x40000000);       /* TIM2 基址 */
    p.ldr(1, 71);
    p.str(1, 0, 0x28);          /* PSC：72 MHz / 72 = 1 MHz */
    p.ldr(1, 999);
    p.str(1, 0, 0x2C);          /* ARR：1 MHz / 1000 = 1 kHz */
    p.ldr(1, 250);
    p.str(1, 0, 0x38);          /* CCR2：25% */
    p.ldr(1, 500);
    p.str(1, 0, 0x3C);          /* CCR3：50% */
    p.ldr(1, 750);
    p.str(1, 0, 0x40);          /* CCR4：75% */
    p.ldr(1, 0x6800);
    p.str(1, 0, 0x18);          /* CCMR1：OC2M=PWM1、OC2PE */
    p.ldr(1, 0x6868);
    p.str(1, 0, 0x1C);          /* CCMR2：OC3M/OC4M=PWM1、OC3PE/OC4PE */
    p.ldr(1, 0x1110);
    p.str(1, 0, 0x20);          /* CCER：CC2E、CC3E、CC4E */
    p.ldr(1, 1);
    p.str(1, 0, 0x14);          /* EGR：UG 装载影子寄存器 */
    p.ldr(1, 1);
    p.str(1, 0, 0x0C);          /* DIER：UIE */
    p.ldr(1, 0x0081);
    p.str(1, 0, 0x00);          /* CR1：CEN | ARPE */

    p.ldr(0, 0xE000E100);       /* NVIC_ISER */
    p.ldr(1, 1 << 28);          /* TIM2_IRQn */
    p.str(1, 0);
    p.label('loop');
    p.b('loop');

    var h = new Prog(HANDLER_BASE);
    h.ldr(0, 0x40000010);       /* TIM2_SR */
    h.movs(1, 0);
    h.str(1, 0, 0);             /* 写 0 清 UIF 与 CCxIF */
    h.ldr(0, 0x20000000);
    h.ldrReg(1, 0, 0);
    h.adds(1, 1);
    h.str(1, 0, 0);
    h.bx(14);
    return {
      name: 'PWM',
      flash: image(CODE_BASE, { 44: HANDLER_BASE }, [chunk(CODE_BASE, p), chunk(HANDLER_BASE, h)])
    };
  }

  /* EXTI：PA0 上拉输入走 EXTI0（下降沿＝按下、上升沿＝松开），开 AFIO 时钟、
     配 EXTICR1，两沿都置位，NVIC 使能 IRQ 6。处理函数清 PR、翻转 PC13、计数加一。 */
  function buildExti() {
    var p = new Prog();
    setupClock(p);
    p.ldr(0, 0x40021018);       /* RCC_APB2ENR */
    p.ldr(1, (1 << 0) | (1 << 2) | (1 << 4));   /* AFIOEN | IOPAEN | IOPCEN */
    p.str(1, 0);
    p.ldr(0, 0x40010800);       /* GPIOA_CRL */
    p.ldr(1, 0x44444448);       /* PA0 上拉输入，其余浮空输入 */
    p.str(1, 0);
    p.ldr(0, 0x40011004);       /* GPIOC_CRH */
    p.ldr(1, 0x44244444);       /* PC13 推挽输出 2 MHz */
    p.str(1, 0);
    p.ldr(0, 0x40010008);       /* AFIO_EXTICR1 */
    p.movs(1, 0);               /* EXTI0 选端口 A */
    p.str(1, 0);
    p.ldr(0, 0x40010400);       /* EXTI_IMR */
    p.ldr(1, 1);
    p.str(1, 0, 0x14);          /* 先清一次残留挂起（配引脚时产生的边沿） */
    p.str(1, 0);                /* 开线 0 中断 */
    p.str(1, 0, 0x08);          /* RTSR：上升沿 */
    p.str(1, 0, 0x0C);          /* FTSR：下降沿 */
    p.ldr(0, 0xE000E100);       /* NVIC_ISER0 */
    p.ldr(1, 1 << 6);           /* EXTI0_IRQn = 6 */
    p.str(1, 0);
    p.label('loop');
    p.b('loop');

    var h = new Prog(HANDLER_BASE);
    h.ldr(0, 0x40010414);       /* EXTI_PR：写 1 清挂起 */
    h.ldr(1, 1);
    h.str(1, 0);
    h.ldr(0, 0x4001100C);       /* GPIOC_ODR */
    h.ldrReg(1, 0, 0);
    h.ldr(2, 1 << 13);          /* PC13 翻转 */
    h.eors(1, 2);
    h.str(1, 0);
    h.ldr(0, 0x20000000);       /* 中断计数 */
    h.ldrReg(1, 0, 0);
    h.adds(1, 1);
    h.str(1, 0);
    h.bx(14);
    return {
      name: 'EXTI',
      flash: image(CODE_BASE, { 22: HANDLER_BASE }, [chunk(CODE_BASE, p), chunk(HANDLER_BASE, h)])
    };
  }

  /* ADC1：PA4 模拟输入（ADC_IN4）接板上电位器，ADCCLK = 72/6 = 12 MHz。
     规则序列 1 个通道、55.5 周期采样、连续 + 软件触发，主循环轮询 EOC 取 DR，
     结果存 0x20000004、次数存 0x20000008；转换值过半量程就点亮 PC13。 */
  function buildAdc() {
    var p = new Prog();
    p.ldr(0, 0x40021000);       /* RCC_CR */
    p.ldr(1, 0x01010000);       /* HSEON | PLLON */
    p.str(1, 0);
    p.ldr(0, 0x40021004);       /* RCC_CFGR */
    p.ldr(1, 0x001D8402);       /* 同默认时钟，但 ADCPRE=10 → ADCCLK = PCLK2/6 */
    p.str(1, 0);
    p.ldr(3, 200);              /* 等 PLL 锁定（模型里就绪位立即可用，留延时形态） */
    p.label('pllwait');
    p.subs(3, 1);
    p.bne('pllwait');
    p.ldr(0, 0x40021018);       /* RCC_APB2ENR */
    p.ldr(1, (1 << 2) | (1 << 4) | (1 << 9));   /* IOPAEN | IOPCEN | ADC1EN */
    p.str(1, 0);
    p.ldr(0, 0x40010800);       /* GPIOA_CRL */
    p.ldr(1, 0x44404444);       /* PA4 模拟输入（MODE=00 CNF=00），其余浮空输入 */
    p.str(1, 0);
    p.ldr(0, 0x40011004);       /* GPIOC_CRH */
    p.ldr(1, 0x44244444);       /* PC13 推挽输出 2 MHz */
    p.str(1, 0);

    p.ldr(0, 0x40012400);       /* r0 固定为 ADC1 基址 */
    p.movs(1, 1);
    p.str(1, 0, 8);             /* CR2 = ADON，给 ADC 上电 */
    p.ldr(3, 60);               /* tSTAB ≈ 1 µs */
    p.label('stabwait');
    p.subs(3, 1);
    p.bne('stabwait');

    p.ldr(1, 0x9);              /* ADON | RSTCAL：复位校准 */
    p.str(1, 0, 8);
    p.ldr(1, 0x5);              /* ADON | CAL：启动校准，位由硬件自清 */
    p.str(1, 0, 8);
    p.label('calwait');         /* 等 CAL 自清，校准没完不能启动转换 */
    p.ldrReg(1, 0, 8);
    p.lsrs(1, 1, 2);            /* CAL 挪到 bit0 */
    p.lsls(1, 1, 31);
    p.cmp(1, 0);
    p.bne('calwait');

    p.ldr(1, 5 << 12);          /* SMPR2：通道 4 采样 55.5 周期 */
    p.str(1, 0, 0x10);
    p.movs(1, 0);
    p.str(1, 0, 0x2C);          /* SQR1：L=0，规则序列 1 个通道 */
    p.movs(1, 4);
    p.str(1, 0, 0x34);          /* SQR3：SQ1 = 通道 4 */
    p.ldr(1, 0x4E0003);         /* ADON | CONT | EXTSEL=111 | SWSTART */
    p.str(1, 0, 8);

    p.label('loop');
    p.ldrReg(1, 0, 0);          /* SR */
    p.lsrs(1, 1, 1);            /* EOC 挪到 bit0 */
    p.lsls(1, 1, 31);           /* 再推到最高位，用 Z 标志判 EOC */
    p.cmp(1, 0);
    p.bne('sample');
    p.b('loop');

    p.label('sample');
    p.ldrReg(2, 0, 0x4C);       /* DR：读走就清 EOC */
    p.ldr(3, 0x20000004);
    p.str(2, 3, 0);             /* 存最近一次转换值 */
    p.ldr(3, 0x20000008);
    p.ldrReg(4, 3, 0);
    p.adds(4, 1);
    p.str(4, 3, 0);             /* 转换次数加一 */

    p.lsrs(2, 2, 11);           /* 取 bit11：是否过半量程（空载 1.65 V） */
    p.lsls(2, 2, 31);
    p.cmp(2, 0);
    p.bne('lit');
    p.ldr(3, 0x40011010);       /* GPIOC_BSRR */
    p.ldr(4, 1 << 13);          /* 置位 ODR → PC13 灭 */
    p.str(4, 3, 0);
    p.b('loop');

    p.label('lit');
    p.ldr(3, 0x40011010);
    p.ldr(4, 1 << 29);          /* 复位 ODR → PC13 亮 */
    p.str(4, 3, 0);
    p.b('loop');
    return {
      name: 'ADC',
      flash: image(CODE_BASE, {}, [chunk(CODE_BASE, p)])
    };
  }

  /* SPI1：主机、软件管理 NSS、模式 0、8 位、SCK = 72/128 = 562.5 kHz。
     PA5 复用推挽当 SCK、PA7 复用推挽当 MOSI、PA6 浮空输入当 MISO。
     主循环交替发 0xA5 / 0x5A，等到 RXNE 读 DR（虚拟从机回环），
     收到的字节存 0x20000000、帧数存 0x20000004。 */
  function buildSpi() {
    var p = new Prog();
    setupClock(p);
    p.ldr(0, 0x40021018);       /* RCC_APB2ENR */
    p.ldr(1, (1 << 2) | (1 << 4) | (1 << 12));   /* IOPAEN | IOPCEN | SPI1EN */
    p.str(1, 0);
    p.ldr(0, 0x40010800);       /* GPIOA_CRL */
    p.ldr(1, 0xB4B44444);       /* PA5/PA7 复用推挽 50 MHz，其余浮空输入 */
    p.str(1, 0);
    p.ldr(0, 0x40011004);       /* GPIOC_CRH */
    p.ldr(1, 0x44244444);       /* PC13 推挽输出 2 MHz */
    p.str(1, 0);

    p.ldr(0, 0x40013000);       /* r0 固定为 SPI1 基址 */
    p.ldr(1, 0x374);            /* MSTR | SSM | SSI | SPE | BR=110（/128） */
    p.str(1, 0, 0);
    p.ldr(3, 0x40011010);       /* GPIOC_BSRR：亮灯表示在跑 */
    p.ldr(4, 1 << 29);
    p.str(4, 3, 0);

    p.label('loop');
    p.label('txwait');          /* 等 TXE（SR.bit1） */
    p.ldrReg(1, 0, 8);
    p.lsrs(1, 1, 1);
    p.lsls(1, 1, 31);
    p.cmp(1, 0);
    p.bne('txok');
    p.b('txwait');
    p.label('txok');

    p.ldr(3, 0x2000000C);       /* 发送字节在 A5 / 5A 之间交替 */
    p.ldrReg(4, 3, 0);
    p.adds(4, 1);
    p.str(4, 3, 0);
    p.lsls(4, 4, 31);
    p.cmp(4, 0);
    p.bne('odd');
    p.movs(2, 0x5A);
    p.b('send');
    p.label('odd');
    p.movs(2, 0xA5);
    p.label('send');
    p.str(2, 0, 0xC);           /* DR：写进去就开一帧 */

    p.label('rxwait');          /* 等 RXNE（SR.bit0） */
    p.ldrReg(1, 0, 8);
    p.lsls(1, 1, 31);
    p.cmp(1, 0);
    p.bne('rxok');
    p.b('rxwait');
    p.label('rxok');
    p.ldrReg(2, 0, 0xC);        /* 读 DR：清 RXNE */
    p.ldr(3, 0x20000000);
    p.str(2, 3, 0);             /* 存收到的字节 */
    p.ldr(3, 0x20000004);
    p.ldrReg(4, 3, 0);
    p.adds(4, 1);
    p.str(4, 3, 0);             /* 帧数加一 */
    p.b('loop');
    return {
      name: 'SPI',
      flash: image(CODE_BASE, {}, [chunk(CODE_BASE, p)])
    };
  }

  return {
    buildBlink: buildBlink,
    buildHello: buildHello,
    buildSystick: buildSystick,
    buildPwm: buildPwm,
    buildExti: buildExti,
    buildAdc: buildAdc,
    buildSpi: buildSpi
  };
});