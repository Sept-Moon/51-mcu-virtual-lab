/* STM32F103 独立预览面板浏览器验收：
   切芯菜单入口 -> 面板打开 -> 点灯示例 LED 翻转 -> 串口 Hello -> SysTick 计数
   -> 按键 -> 复位 -> 关闭，全程不改当前工程。 */
const puppeteer = require('puppeteer');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const PAGE_URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const SHOT = path.join(ROOT, 'docs', 'screenshots', 'stm32-preview.png');
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0;
function ok(cond, msg) {
  if (!cond) throw new Error('FAIL: ' + msg);
  pass++;
  console.log('PASS ' + msg);
}

async function armState(page) {
  return page.evaluate(() => {
    const el = id => document.getElementById(id);
    return {
      open: !!document.querySelector('#dlg-arm.on'),
      cycles: Number((el('arm-cycles').textContent || '0').replace(/,/g, '')),
      irq: Number((el('arm-irq').textContent || '0').replace(/,/g, '')),
      led: el('arm-led').classList.contains('on'),
      ledText: el('arm-led-state').textContent,
      state: el('arm-state').textContent,
      log: el('arm-log').textContent,
      clock: el('arm-clk').textContent,
      baud: el('arm-baud').textContent,
      key: el('arm-key-state').textContent,
      pwmFreq: el('arm-pwm-freq').textContent,
      pwmUpd: el('arm-pwm-upd').textContent,
      duty1: el('arm-pwm-duty1').textContent,
      duty2: el('arm-pwm-duty2').textContent,
      duty3: el('arm-pwm-duty3').textContent,
      setv: el('arm-pwm-setv').textContent,
      slider: el('arm-pwm-slider').value,
      sliderDisabled: el('arm-pwm-slider').disabled,
      pwmIdle: !!document.querySelector('#dlg-arm .arm-pwm.idle'),
      badge: (document.querySelector('#dlg-arm .arm-tag') || {}).textContent || '',
      board: (() => {
        const cells = Array.from(document.querySelectorAll('#arm-pins .arm-pin-cell'));
        return {
          count: cells.length,
          order: cells.slice(0, 3).map(c => c.getAttribute('data-pin')).join(','),
          last: (cells[cells.length - 1] || { getAttribute: () => '' }).getAttribute('data-pin'),
          bars: cells.filter(c => parseFloat(c.lastChild.style.width) > 0).map(c => ({
            pin: c.getAttribute('data-pin'),
            w: c.lastChild.style.width
          })),
          hi: cells.filter(c => c.classList.contains('hi')).map(c => c.getAttribute('data-pin')),
          lit: cells.filter(c => !c.classList.contains('off')).length,
          sel: (document.querySelector('#arm-pins .arm-pin-cell.sel') || { getAttribute: () => '' })
            .getAttribute('data-pin'),
          spi: cells.filter(c => c.classList.contains('spi')).map(c => c.getAttribute('data-pin')),
          detail: el('arm-pin-detail').textContent
        };
      })(),
      wavePixels: (() => {
        const cv = el('arm-pwm-wave');
        const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
        let n = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++;
        return n;
      })(),
      exti: {
        count: el('arm-exti-count').textContent,
        sum: el('arm-exti-sum').textContent,
        tip: el('arm-exti-tip').textContent,
        lines: Array.from(document.querySelectorAll('#arm-exti-lines .arm-exti-line')).map(r => ({
          pin: (r.querySelector('.arm-exti-pin') || {}).textContent || '',
          edge: (r.querySelector('.arm-exti-edge') || {}).textContent || '',
          irq: (r.querySelector('.arm-exti-irq') || {}).textContent || '',
          flag: (r.querySelector('.arm-exti-flag') || {}).textContent || ''
        }))
      },
      adc: {
        count: el('arm-adc-count').textContent,
        chan: el('arm-adc-chan').textContent,
        code: el('arm-adc-code').textContent,
        mv: el('arm-adc-mv').textContent,
        setv: el('arm-adc-setv').textContent,
        tip: el('arm-adc-tip').textContent,
        slider: el('arm-adc-slider').value,
        sliderDisabled: el('arm-adc-slider').disabled,
        fill: el('arm-adc-fill').style.width,
        idle: !!document.querySelector('#dlg-arm .arm-adc.idle'),
        ana: (() => {
          const c = document.querySelector('#arm-pins .arm-pin-cell.ana');
          return c ? { pin: c.getAttribute('data-pin'), w: c.lastChild.style.width } : null;
        })()
      },
      spi: {
        frames: el('arm-spi-frames').textContent,
        rate: el('arm-spi-rate').textContent,
        tx: el('arm-spi-tx').textContent,
        rx: el('arm-spi-rx').textContent,
        flag: el('arm-spi-flag').textContent,
        mode: el('arm-spi-mode').textContent,
        pins: el('arm-spi-pins').textContent,
        tip: el('arm-spi-tip').textContent,
        idle: !!document.querySelector('#dlg-arm .arm-spi.idle'),
        bits: Array.from(document.querySelectorAll('#arm-spi-bits .arm-spi-bit')).map(b => b.textContent),
        hi: Array.from(document.querySelectorAll('#arm-spi-bits .arm-spi-bit.hi')).length
      }
    };
  });
}

(async () => {
  const browser = await puppeteer.launch({ headless: 'new' });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 960, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => {
      if (m.type() !== 'error') return;
      const t = m.text();
      if (t.indexOf('manifest.webmanifest') >= 0 || t.indexOf('ERR_FAILED') >= 0) return;
      errors.push('console: ' + t);
    });

    await page.goto(PAGE_URL, { waitUntil: 'load' });
    await sleep(900);

    const before = await page.evaluate(() => {
      const projects = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.indexOf('c51lab.project.v1.') !== 0) continue;
        projects[k] = localStorage.getItem(k);
      }
      return { chip: document.getElementById('chip-btn-label').textContent, projects: projects };
    });

    await page.evaluate(() => document.getElementById('chip-btn').click());
    await sleep(220);
    const hasEntry = await page.evaluate(() => !!document.querySelector('#chip-menu [data-arm-preview]'));
    ok(hasEntry, '切芯菜单里有 STM32F103C8T6 预览入口');

    await page.evaluate(() => document.querySelector('#chip-menu [data-arm-preview]').click());
    await sleep(500);
    let st = await armState(page);
    ok(st.open, '预览面板已打开');
    ok(st.state === '运行中', '打开后点灯示例自动运行');
    ok(st.badge === 'M3 预览', '右上角徽标是 M3 预览，实际 ' + st.badge);
    ok(errors.length === 0, '无脚本错误：' + errors.join(' | '));

    /* 等几个虚拟周期，确认周期在走、LED 至少亮过一次 */
    let sawLedOn = st.led;
    let sawLedOff = !st.led;
    const startCycles = st.cycles;
    for (let i = 0; i < 30; i++) {
      await sleep(160);
      st = await armState(page);
      if (st.led) sawLedOn = true; else sawLedOff = true;
      if (sawLedOn && sawLedOff && st.cycles > startCycles + 1000) break;
    }
    ok(st.cycles > startCycles + 1000, '点灯示例在推进内核周期，当前 ' + st.cycles);
    ok(sawLedOn && sawLedOff, 'LED 状态随 PC13 翻转（亮与灭都出现过）');
    ok(st.clock.indexOf('MHz') > 0, '系统时钟读数可见：' + st.clock);
    const geom = await page.evaluate(() => {
      const d = document.querySelector('#dlg-arm .dlg');
      const stats = document.querySelector('#dlg-arm .arm-stats');
      return { w: d.getBoundingClientRect().width, stats: stats.getBoundingClientRect().width };
    });
    ok(geom.w > 760, '面板宽度正常：' + Math.round(geom.w) + 'px');
    ok(geom.stats > 380, '状态区宽度正常：' + Math.round(geom.stats) + 'px');
    ok(st.clock.indexOf('72') === 0, '示例固件把 SYSCLK 配到 72 MHz，读数为 ' + st.clock);

    /* 串口示例 */
    await page.evaluate(() => document.querySelector('[data-arm-demo="hello"]').click());
    await sleep(900);
    st = await armState(page);
    ok(st.log.indexOf('Hello STM32') >= 0, '串口示例输出 Hello STM32');
    ok(st.baud.indexOf('8N1') > 0, 'USART1 波特率读数可见：' + st.baud);

    /* SysTick 示例 */
    await page.evaluate(() => document.querySelector('[data-arm-demo="systick"]').click());
    await sleep(1400);
    st = await armState(page);
    ok(st.irq > 0, 'SysTick 示例产生中断，计数 ' + st.irq);

    /* TIM2 PWM 示例 */
    await page.evaluate(() => document.querySelector('[data-arm-demo="pwm"]').click());
    await sleep(1200);
    st = await armState(page);
    ok(st.pwmFreq.indexOf('1 kHz') === 0, 'PWM 卡片显示 1 kHz：' + st.pwmFreq);
    ok(st.duty1 === '25.0%' && st.duty2 === '50.0%' && st.duty3 === '75.0%',
      '三路占空比 25% / 50% / 75%：' + st.duty1 + ' ' + st.duty2 + ' ' + st.duty3);
    ok(st.wavePixels > 400, '波形画布有内容，非透明像素 ' + st.wavePixels);
    ok(st.slider === '25' && st.setv === '25%',
      '滑杆跟随示例初始占空比 25%：滑杆 ' + st.slider + ' / 读数 ' + st.setv);
    ok(st.pwmUpd.indexOf('更新') === 0 && Number(st.pwmUpd.replace(/[^\d]/g, '')) > 0,
      '更新事件计数在增长：' + st.pwmUpd);
    const updBefore = Number(st.pwmUpd.replace(/[^\d]/g, ''));

    /* 开发板引脚图：格数、顺序、占空比条、高电平针脚 */
    ok(st.board.count === 35, '开发板引脚图 35 格（PA0-A15 / PB0-B15 / PC13-C15），实际 ' + st.board.count);
    ok(st.board.order === 'A0,A1,A2' && st.board.last === 'C15',
      '引脚顺序按端口排列：' + st.board.order + ' … ' + st.board.last);
    const barMap = {};
    st.board.bars.forEach(b => { barMap[b.pin] = b.w; });
    ok(barMap.A1 === '25%' && barMap.A2 === '50%' && barMap.A3 === '75%',
      '引脚占空比条对齐三路 PWM：' + JSON.stringify(barMap));
    ok(Object.keys(barMap).length === 3, '只有三路 PWM 引脚带占空比条，实际 ' + JSON.stringify(barMap));
    ok(st.board.hi.indexOf('A0') >= 0 && st.board.hi.indexOf('A1') >= 0, 'PA0/PA1 显示高电平：' + st.board.hi);
    ok(st.board.lit === 16, 'GPIOA 时钟已开、PB/PC 未开时亮显 16 格，实际 ' + st.board.lit);

    /* 点引脚看读数 */
    await page.evaluate(() => document.querySelector('#arm-pins [data-pin="A1"]').click());
    await sleep(320);
    st = await armState(page);
    ok(st.board.sel === 'A1', '点 PA1 后该格进入选中态，实际 ' + st.board.sel);
    ok(st.board.detail.indexOf('PA1 · 复用推挽输出 · 50 MHz') === 0,
      'PA1 详情显示复用推挽输出 50 MHz：' + st.board.detail);
    ok(st.board.detail.indexOf('TIM2_CH2 占空比 25.0%') > 0,
      'PA1 详情带 TIM2_CH2 占空比：' + st.board.detail);

    /* 拖滑杆改 PA1 占空比 */
    await page.evaluate(() => {
      const s = document.getElementById('arm-pwm-slider');
      s.value = '60';
      s.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await sleep(600);
    st = await armState(page);
    ok(st.setv === '60%', '滑杆读数跟随到 60%：' + st.setv);
    ok(st.duty1 === '60.0%', 'PA1 占空比改成 60%：' + st.duty1);
    ok(st.duty2 === '50.0%', 'PA2 不受影响：' + st.duty2);
    ok(Number(st.pwmUpd.replace(/[^\d]/g, '')) > updBefore, '改占空比后定时器继续跑');
    ok(st.log.indexOf('告警') < 0, 'PWM 示例没有未建模告警');
    await page.screenshot({ path: SHOT });

    /* EXTI 外部中断示例 */
    await page.evaluate(() => document.querySelector('[data-arm-demo="exti"]').click());
    await sleep(1000);
    st = await armState(page);
    ok(st.exti.lines.length === 1 && st.exti.lines[0].pin === 'PA0',
      'EXTI 卡片列出 1 条线并落在 PA0：' + JSON.stringify(st.exti.lines));
    ok(st.exti.lines[0].edge === '双边沿', 'PA0 线配置为双边沿：' + st.exti.lines[0].edge);
    ok(st.exti.lines[0].irq === 'IRQ 6 · 异常 22', 'PA0 线映射 IRQ 6 / 异常 22：' + st.exti.lines[0].irq);
    ok(st.exti.lines[0].flag === '已开', 'NVIC 已使能时标记「已开」：' + st.exti.lines[0].flag);
    ok(st.exti.sum.indexOf('1 条线') === 0, '卡片汇总显示 1 条线：' + st.exti.sum);
    ok(st.exti.tip.indexOf('PA0') >= 0, '提示文案指向 PA0 按键：' + st.exti.tip);
    ok(st.pwmIdle && st.sliderDisabled && st.setv === '—',
      'EXTI 示例没开 TIM2 时 PWM 滑杆禁用、读数让位给「—」');
    ok(st.adc.idle && st.adc.sliderDisabled && st.adc.code === '—' && st.adc.setv === '—',
      'EXTI 示例没给 ADC 上电时采样卡片灰化、滑杆禁用');
    ok(st.log.indexOf('告警') < 0, 'EXTI 示例没有未建模告警');
    await page.screenshot({ path: SHOT });

    /* 点 PA0 引脚：详情应标出 EXTI 归属 */
    await page.evaluate(() => document.querySelector('#arm-pins [data-pin="A0"]').click());
    await sleep(320);
    st = await armState(page);
    ok(st.board.detail.indexOf('EXTI0 双边沿') > 0, 'PA0 详情带 EXTI0 双边沿：' + st.board.detail);

    /* 真实按键：按下走一次中断，松开再走一次 */
    const irqBefore = st.irq;
    const ledBefore = st.led;
    const keyBtn = await page.$('#arm-key');
    const keyBox = await keyBtn.boundingBox();
    await page.mouse.move(keyBox.x + keyBox.width / 2, keyBox.y + keyBox.height / 2);
    await page.mouse.down();
    await sleep(400);
    st = await armState(page);
    ok(st.key === '按下', 'EXTI 示例下 PA0 按键按下时状态为「按下」');
    ok(st.irq === irqBefore + 1, '按下进了一次异常 22，中断计数 ' + st.irq);
    ok(st.exti.count === '1 次', '边沿计数 1 次：' + st.exti.count);
    ok(st.exti.lines[0].flag === '已开', '处理函数清掉 PR 后回到「已开」：' + st.exti.lines[0].flag);
    ok(st.led !== ledBefore, '中断里翻转了 PC13，LED 状态由 ' + ledBefore + ' 变 ' + st.led);
    await page.mouse.up();
    await sleep(400);
    st = await armState(page);
    ok(st.key === '未按下', '松开后状态回到「未按下」');
    ok(st.irq === irqBefore + 2, '松开又一次异常 22，中断计数 ' + st.irq);
    ok(st.exti.count === '2 次', '上、下沿各记一次：' + st.exti.count);
    ok(st.exti.sum.indexOf('上 1 / 下 1') > 0, '汇总区分上沿与下沿：' + st.exti.sum);

    /* 软件触发：SWIER 置 PR，同样进中断 */
    await page.evaluate(() => document.getElementById('arm-exti-swi').click());
    await sleep(400);
    st = await armState(page);
    ok(st.irq === irqBefore + 3, '软件触发也走了一次异常 22，中断计数 ' + st.irq);
    ok(st.exti.count === '3 次', '软件触发计入边沿次数：' + st.exti.count);
    await page.screenshot({ path: SHOT });
    console.log('截图：' + SHOT);

    /* 按键：按下与松开 */
    const key = await page.$('#arm-key');
    const box = await key.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await sleep(150);
    st = await armState(page);
    ok(st.key === '按下', 'PA0 按键按下时状态为「按下」');
    await page.mouse.up();
    await sleep(150);
    st = await armState(page);
    ok(st.key === '未按下', '松开后状态回到「未按下」');

    /* ADC 采样示例：电位器 → 规则通道 → 卡片读数 */
    await page.evaluate(() => document.querySelector('[data-arm-demo="adc"]').click());
    await sleep(1200);
    st = await armState(page);
    ok(st.adc.chan === 'ADC_IN4 · PA4 · 连续',
      'ADC 卡片标出 ADC_IN4 / PA4 / 连续模式：' + st.adc.chan);
    ok(Number(st.adc.count.replace(/[^\d]/g, '')) > 0, 'ADC 已在持续转换：' + st.adc.count);
    ok(st.adc.code === '2048', '半量程电压对应码值 2048：' + st.adc.code);
    ok(st.adc.mv === '1.650 V', '卡片报出引脚电压 1.650 V：' + st.adc.mv);
    ok(st.adc.slider === '1650' && st.adc.setv === '1.650 V' && !st.adc.sliderDisabled,
      '滑杆跟随引脚电压 1650 mV：' + st.adc.slider + ' / ' + st.adc.setv);
    ok(!st.adc.idle, 'ADC 已上电时采样卡片不灰化');
    ok(Math.abs(parseFloat(st.adc.fill) - 50) < 0.6, '电压条画到半格：' + st.adc.fill);
    ok(st.adc.tip.indexOf('55.5 周期') > 0 && st.adc.tip.indexOf('12 MHz') > 0,
      '卡片标出采样时间与 ADCCLK：' + st.adc.tip);
    ok(st.adc.ana && st.adc.ana.pin === 'A4', '开发板上 PA4 标注为模拟采样口：' + JSON.stringify(st.adc.ana));
    ok(st.adc.ana && parseFloat(st.adc.ana.w) > 40, 'PA4 引脚条显示当前电压幅度：' + (st.adc.ana || {}).w);
    ok(st.led === true, '半量程（≥2048）时机上 PC13 点亮');
    ok(st.pwmIdle, 'ADC 示例没开 TIM2，PWM 卡片仍灰化');
    ok(st.log.indexOf('告警') < 0, 'ADC 示例没有未建模告警');
    await page.screenshot({ path: SHOT });

    /* 点 PA4：详情应带 ADC 通道与电压 */
    await page.evaluate(() => document.querySelector('#arm-pins [data-pin="A4"]').click());
    await sleep(320);
    st = await armState(page);
    ok(st.board.detail.indexOf('ADC_IN4 1.650 V') > 0, 'PA4 详情带 ADC_IN4 与电压：' + st.board.detail);
    ok(st.board.detail.indexOf('模拟输入') > 0, 'PA4 详情显示模拟输入模式：' + st.board.detail);

    /* 拧电位器：滑杆拖到 0.30 V */
    await page.evaluate(() => {
      const s = document.getElementById('arm-adc-slider');
      s.value = '300';
      s.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await sleep(700);
    st = await armState(page);
    ok(st.adc.setv === '0.300 V', '滑杆读数跟到 0.300 V：' + st.adc.setv);
    ok(st.adc.code === '372', '0.30 V 换算成码值 372：' + st.adc.code);
    ok(st.adc.mv === '0.300 V', '卡片电压跟着变：' + st.adc.mv);
    ok(parseFloat(st.adc.fill) < 12, '电压条缩到一成以内：' + st.adc.fill);
    ok(st.led === false, '低于半量程时 PC13 熄灭');
    ok(parseFloat(st.adc.ana.w) < 12, 'PA4 引脚条同步缩到一成以内：' + st.adc.ana.w);

    /* 再拧到满量程 */
    await page.evaluate(() => {
      const s = document.getElementById('arm-adc-slider');
      s.value = '3300';
      s.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await sleep(700);
    st = await armState(page);
    ok(st.adc.code === '4095', '3.3 V 打满 4095：' + st.adc.code);
    ok(st.adc.fill === '100%', '电压条画满：' + st.adc.fill);
    ok(st.led === true, '满量程时 PC13 重新点亮');
    ok(st.log.indexOf('告警') < 0, '拧动电位器后仍无告警');
    await page.screenshot({ path: SHOT });

    /* SPI1 主机示例：交替发字节、位流条、回环读回 */
    await page.evaluate(() => document.querySelector('[data-arm-demo="spi"]').click());
    await sleep(1500);
    st = await armState(page);
    ok(Number(st.spi.frames.replace(/[^\d]/g, '')) > 3, 'SPI1 已完成 ' + st.spi.frames);
    ok(st.spi.rate.indexOf('562.5 kHz') >= 0 && st.spi.rate.indexOf('/128') >= 0,
      '卡片标出 SCK 562.5 kHz、128 分频：' + st.spi.rate);
    ok(st.spi.mode === '主机 · 模式 0 · 8 位', '卡片标出主机 / 模式 0 / 8 位：' + st.spi.mode);
    ok(st.spi.pins.indexOf('SCK PA5') >= 0 && st.spi.pins.indexOf('MISO PA6') >= 0 &&
      st.spi.pins.indexOf('MOSI PA7') >= 0, '卡片标出三根默认引脚：' + st.spi.pins);
    ok(!st.spi.idle, 'SPI1 使能后卡片不灰化');
    ok(st.spi.flag === '无', '没有溢出与模式错：' + st.spi.flag);
    ok(st.spi.bits.length === 8, '位流条按 8 位帧宽画 8 格，实测 ' + st.spi.bits.length);
    ok(/^0x[0-9A-F]{2}$/.test(st.spi.tx) && /^0x[0-9A-F]{2}$/.test(st.spi.rx),
      '收发字节按两位十六进制显示：' + st.spi.tx + ' / ' + st.spi.rx);
    ok(st.spi.rx === st.spi.tx, '虚拟从机回环，收到的就是发出去的：' + st.spi.tx);
    const ones = (parseInt(st.spi.tx.slice(2), 16).toString(2).padStart(8, '0')
      .split('').filter(c => c === '1').length);
    ok(st.spi.hi === ones, '位流条高电平格数与字节里 1 的个数一致：' + st.spi.hi + ' / ' + ones);
    ok(st.spi.bits.join('') === (parseInt(st.spi.tx.slice(2), 16).toString(2).padStart(8, '0')),
      '位流条按 MSB 在前排出整字节：' + st.spi.bits.join(''));
    ok(st.spi.tip.indexOf('回环') >= 0 && st.spi.tip.indexOf('1024') >= 0,
      '卡片说明回环与一帧 1024 个内核周期：' + st.spi.tip);
    ok(st.led === true, 'SPI 示例点亮 PC13 表示在跑');
    ok(st.adc.idle, 'SPI 示例没开 ADC，ADC 卡片仍灰化');
    ok(st.log.indexOf('告警') < 0, 'SPI 示例没有未建模告警');
    await page.screenshot({ path: SHOT });

    /* 点 PA5：详情应带 SPI1_SCK 角色 */
    await page.evaluate(() => document.querySelector('#arm-pins [data-pin="A5"]').click());
    await sleep(320);
    st = await armState(page);
    ok(st.board.detail.indexOf('SPI1_SCK') > 0, 'PA5 详情带 SPI1_SCK 角色：' + st.board.detail);
    ok(st.board.spi.join(',') === 'A5,A6,A7', '开发板上三根 SPI 信号脚被标出来：' + st.board.spi.join(','));

    /* 导出 MDK-ARM 工程：真的下载一个 zip 下来，解出来看内容 */
    const dlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'c51arm-'));
    const cdp = await page.target().createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir });
    const exportBtn = await page.evaluate(() => {
      const b = document.getElementById('arm-export');
      return { text: b.textContent, aria: b.getAttribute('aria-label') || '', disabled: !!b.disabled };
    });
    ok(exportBtn.text === '导出工程' && !exportBtn.disabled, '面板底部有可点的「导出工程」按钮');
    ok(exportBtn.aria.indexOf('MDK-ARM') > 0, '按钮 aria 说明写清导出的是 MDK-ARM 工程：' + exportBtn.aria);

    const footBefore = await page.evaluate(() => {
      const n = document.querySelector('#dlg-arm .arm-note').getBoundingClientRect();
      const f = document.querySelector('#dlg-arm .arm-foot').getBoundingClientRect();
      return { noteH: Math.round(n.height), footH: Math.round(f.height), noteW: Math.round(n.width) };
    });
    const noteWidth = await page.evaluate(() => {
      const n = document.querySelector('#dlg-arm .arm-note');
      return { client: Math.round(n.getBoundingClientRect().width), scroll: n.scrollWidth };
    });
    await page.evaluate(() => document.getElementById('arm-export').click());
    await sleep(400);
    const btnState = await page.evaluate(() => {
      const n = document.querySelector('#dlg-arm .arm-note').getBoundingClientRect();
      const f = document.querySelector('#dlg-arm .arm-foot').getBoundingClientRect();
      const noteEl = document.querySelector('#dlg-arm .arm-note');
      return {
        text: document.getElementById('arm-export').textContent,
        title: document.getElementById('arm-export').title || '',
        noteH: Math.round(n.height), footH: Math.round(f.height), noteW: Math.round(n.width),
        noteSW: noteEl.scrollWidth,
      };
    });
    ok(btnState.text.indexOf('已导出') === 0, '点完按钮当场给出反馈：' + btnState.text);
    ok(btnState.title.indexOf('8 个文件') > 0, '按钮 title 补出文件数：' + btnState.title);
    /* 说明内容是整段单行放得下：高度不变，且没溢出到需要横向滚动 */
    ok(btnState.noteH === footBefore.noteH && btnState.noteSW <= btnState.noteW + 1,
      '导出反馈不把底部说明挤到第二行（前 ' + footBefore.noteH + 'px / 后 ' + btnState.noteH + 'px，'
      + '文本 ' + btnState.noteSW + 'px 放进 ' + btnState.noteW + 'px）');
    ok(btnState.footH === footBefore.footH, '底部整行高度不跳：' + btnState.footH + 'px');

    let zipName = '';
    for (let i = 0; i < 40; i++) {
      const files = fs.readdirSync(dlDir).filter(f => f.endsWith('.zip'));
      if (files.length) { zipName = files[0]; break; }
      await sleep(120);
    }
    ok(zipName === 'stm32f103c8-spi.zip', '下载文件名带示例：' + zipName);
    const buf = fs.readFileSync(path.join(dlDir, zipName));
    ok(buf.slice(0, 2).toString('hex') === '504b', '下下来的是真 zip（PK 头）');
    const raw = buf.toString('latin1');
    ['stm32f103c8-spi.uvprojx', 'main.c', 'system_stm32f103.c', 'stm32f103_regs.h',
     'startup_stm32f103c8.s', 'readme.md'].forEach(function (name) {
      ok(raw.indexOf(name) >= 0, 'zip 里带 ' + name);
    });
    ok(raw.indexOf('<Device>STM32F103C8</Device>') >= 0, 'zip 里的工程文件器件是 STM32F103C8');
    ok(raw.indexOf('#define SPI1     ((SPI_TypeDef *)   0x40013000UL)') >= 0, 'zip 里的头文件 SPI1 基址正确');
    ok(raw.indexOf('SPI_CR1_BR_DIV128') >= 0, 'zip 里的 main.c 是 SPI 那份（/128 分频）');
    ok(raw.indexOf('0x5A') >= 0 && raw.indexOf('0xA5') >= 0, 'zip 里的 main.c 仍交替发 0xA5 / 0x5A');
    ok(raw.indexOf('DCD     SPI1_IRQHandler') >= 0, 'zip 里的启动文件带 SPI1 向量');

    /* 切到 ADC 再导一次：文件名和内容都应跟着示例换 */
    await page.evaluate(() => document.querySelector('[data-arm-demo="adc"]').click());
    await sleep(1200);
    await page.evaluate(() => document.getElementById('arm-export').click());
    let zip2 = '';
    for (let i = 0; i < 40; i++) {
      const files = fs.readdirSync(dlDir).filter(f => f.endsWith('.zip') && f.indexOf('adc') >= 0);
      if (files.length) { zip2 = files[0]; break; }
      await sleep(120);
    }
    ok(zip2 === 'stm32f103c8-adc.zip', '换示例后文件名跟着换：' + zip2);
    const raw2 = fs.readFileSync(path.join(dlDir, zip2)).toString('latin1');
    ok(raw2.indexOf('ADC1->SQR3 = 4;') >= 0, 'ADC 那份 main.c 采样通道 4');
    ok(raw2.indexOf('SPI1->DR = tx') < 0, 'ADC 那份 main.c 不再夹带 SPI 收发代码');
    ok(errors.length === 0, '导出过程无脚本错误：' + errors.join(' | '));

    /* 载入真实编译器产物：把 docs/firmware/blink.hex 塞进文件选择器 */
    const loadBtn = await page.evaluate(() => {
      const b = document.getElementById('arm-load');
      return { text: b.textContent, aria: b.getAttribute('aria-label') || '', disabled: !!b.disabled };
    });
    ok(loadBtn.text === '载入固件' && !loadBtn.disabled, '面板上点的到「载入固件」按钮');
    ok(/hex/i.test(loadBtn.aria), '按钮 aria 说明接收 .hex / .bin：' + loadBtn.aria);

    const fwFile = path.join(ROOT, 'docs', 'firmware', 'blink.hex');
    const fileInput = await page.$('#arm-fw-file');
    await fileInput.uploadFile(fwFile);
    await sleep(1500);
    const fw = await page.evaluate(() => ({
      hidden: document.getElementById('arm-fw').hidden,
      bad: document.getElementById('arm-fw').classList.contains('bad'),
      name: document.getElementById('arm-fw-name').textContent,
      meta: document.getElementById('arm-fw-meta').textContent,
      demoOn: Array.from(document.querySelectorAll('[data-arm-demo]')).filter(b => b.classList.contains('on')).length
    }));
    ok(!fw.hidden, '载入后状态条出现');
    ok(!fw.bad && fw.name === 'blink.hex', '状态条显示文件名：' + fw.name);
    ok(/20005000/.test(fw.meta) && /\d+ B/.test(fw.meta), '状态条写明字节数与 SP：' + fw.meta);
    ok(fw.demoOn === 0, '外部固件下示例按钮不再高亮');
    st = await armState(page);
    ok(st.led, '载入的 GCC 产物真的把 PC13 点亮了');
    ok(/72/.test(st.clock), '时钟卡片跟随固件切到 72 MHz：' + st.clock);

    /* 换一份产物：串口固件真的从 USART1 打出字符 */
    await (await page.$('#arm-fw-file')).uploadFile(path.join(ROOT, 'docs', 'firmware', 'uart.hex'));
    await sleep(2000);
    st = await armState(page);
    const uartFw = await page.evaluate(() => ({
      name: document.getElementById('arm-fw-name').textContent,
      hidden: document.getElementById('arm-fw').hidden
    }));
    ok(!uartFw.hidden && uartFw.name === 'uart.hex', '换一份固件后状态条跟着换：' + uartFw.name);
    ok(/Hello STM32/.test(st.log), '载入的串口固件真的打出了 Hello STM32');

    /* 外部固件没有可导出的工程源码 */
    await page.evaluate(() => document.getElementById('arm-export').click());
    await sleep(300);
    st = await armState(page);
    ok(/外部固件/.test(st.log), '外部固件下点导出被明确拒绝');

    /* 坏固件：校验不过不许装载，状态条转红 */
    st = await armState(page);
    const cycBeforeBad = st.cycles;
    const badFile = path.join(dlDir, 'broken.hex');
    fs.writeFileSync(badFile, ':020000040800F2\n:00000001FF\n');
    await (await page.$('#arm-fw-file')).uploadFile(badFile);
    await sleep(700);
    const badState = await page.evaluate(() => ({
      bad: document.getElementById('arm-fw').classList.contains('bad'),
      meta: document.getElementById('arm-fw-meta').textContent,
      name: document.getElementById('arm-fw-name').textContent,
      stillFw: document.getElementById('arm-fw').hidden === false
    }));
    ok(badState.bad, '坏固件让状态条进入错误态');
    ok(/向量表|校验和|缺少|记录/.test(badState.meta), '状态条写清拒绝原因：' + badState.meta);
    st = await armState(page);
    ok(st.cycles > cycBeforeBad, '坏固件被拒绝后上一份镜像还在跑（周期继续涨）');

    /* 清除：回到点灯示例 */
    await page.evaluate(() => document.getElementById('arm-fw-clear').click());
    await sleep(500);
    const cleared = await page.evaluate(() => ({
      hidden: document.getElementById('arm-fw').hidden,
      on: (document.querySelector('[data-arm-demo="blink"]') || {}).className || ''
    }));
    ok(cleared.hidden, '清除后状态条收起');
    ok(/\bon\b/.test(cleared.on), '清除后自动回到点灯示例');

    /* 切回 SPI 继续后续断言 */
    await page.evaluate(() => document.querySelector('[data-arm-demo="spi"]').click());
    await sleep(900);


    /* 切回点灯：SPI 卡片应回到灰化、帧数清零 */
    await page.evaluate(() => document.querySelector('[data-arm-demo="blink"]').click());
    await sleep(400);
    st = await armState(page);
    ok(st.spi.idle, '点灯示例下 SPI1 没使能，卡片灰化');
    ok(st.spi.frames === '0 帧', '切走后帧数清零：' + st.spi.frames);
    ok(st.spi.tx === '—' && st.spi.rx === '—', '切走后收发字节回到占位符');

    /* 复位：周期归零并暂停 */
    await page.evaluate(() => document.getElementById('arm-reset').click());
    await sleep(300);
    st = await armState(page);
    ok(st.cycles < 5000, '复位后内核周期回到起点，当前 ' + st.cycles);
    ok(st.state === '已暂停', '复位后停在暂停状态');

    await page.evaluate(() => document.getElementById('arm-close').click());
    await sleep(250);
    st = await armState(page);
    ok(!st.open, '面板已关闭');

    const after = await page.evaluate(() => {
      const projects = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.indexOf('c51lab.project.v1.') !== 0) continue;
        projects[k] = localStorage.getItem(k);
      }
      return { chip: document.getElementById('chip-btn-label').textContent, projects: projects };
    });
    ok(after.chip === before.chip, '当前工程芯片未被改动：' + after.chip);
    ok(JSON.stringify(after.projects) === JSON.stringify(before.projects), '工程存储未被写入');
    ok(errors.length === 0, '全程无脚本错误');

    console.log('\nSTM32 预览面板：' + pass + ' 项通过');
  } finally {
    await browser.close();
  }
})().catch(e => {
  console.error(e.message || e);
  process.exit(1);
});