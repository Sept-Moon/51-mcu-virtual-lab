/* 2.1.0 第三批 STC15 外设板级验收：
   6/7 位 PWM、16 位软件 PWM、UART2 9 位帧、SPI 从机 / CPOL / CPHA、可编程时钟。 */
const puppeteer = require('puppeteer');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const SHOT = path.join(ROOT, 'docs', 'screenshots', 'stc15-batch3.png');
const SHOT_UART9 = path.join(ROOT, 'docs', 'screenshots', 'stc15-batch3-uart9.png');
const SHOT_CLOCK = path.join(ROOT, 'docs', 'screenshots', 'stc15-batch3-clock.png');
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0;
function ok(cond, msg) {
  if (!cond) throw new Error('FAIL: ' + msg);
  pass++;
  console.log('PASS ' + msg);
}

async function loadCode(page, lines) {
  await page.evaluate(src => {
    const el = document.getElementById('code');
    el.value = src;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, lines.join('\n'));
  await sleep(250);
  await page.evaluate(() => document.getElementById('btn-run').click());
  await sleep(900);
}

(async () => {
  const browser = await puppeteer.launch({ headless: 'new' });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 940, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => {
      if (m.type() !== 'error') return;
      const t = m.text();
      if (t.indexOf('manifest.webmanifest') >= 0 || t.indexOf('ERR_FAILED') >= 0) return;
      errors.push('console: ' + t);
    });

    await page.goto(URL + '#page=board', { waitUntil: 'load' });
    await sleep(900);
    await page.evaluate(() => {
      const b = document.querySelector('[data-page="board"]') || document.querySelector('a[href="#page=board"]');
      if (b) b.click();
    });
    await sleep(300);

    await page.click('#chip-btn');
    await sleep(160);
    await page.click('#chip-menu .chip-opt[data-chip-id="stc15f2k60s2"]');
    await sleep(320);
    await page.click('#chip-new');
    await sleep(600);

    const cards = await page.evaluate(() => ({
      soft: !!document.getElementById('dev-softpwm-card'),
      clock: !!document.getElementById('dev-clock-card'),
      uartMode: document.getElementById('uart2-mode').textContent,
      spiTiming: document.getElementById('spi-timing').textContent
    }));
    ok(cards.soft && cards.clock, '16 位软件 PWM 与可编程时钟两张卡都在');
    ok(/8 位帧/.test(cards.uartMode), 'UART2 默认显示 8 位帧，实际 ' + cards.uartMode);
    ok(/从机/.test(cards.spiTiming) && /CPOL=0/.test(cards.spiTiming)
      && /CPHA=1/.test(cards.spiTiming),
      'SPI 复位值显示从机/CPOL=0/CPHA=1，实际 ' + cards.spiTiming);

    /* 7 位 PWM：CCAP0H=0x20 -> 75%，周期 128 */
    await loadCode(page, [
      '#include <REGX52.H>',
      'void main() {',
      '  CMOD = 0x04; PCA_PWM0 = 0x40;',
      '  CCAP0L = 0x20; CCAP0H = 0x20;',
      '  CCAPM0 = 0x42; CR = 1;',
      '  while (1) { }',
      '}'
    ]);
    const pwm7 = await page.evaluate(() => ({
      value: document.getElementById('pwm-v0').textContent,
      out: document.getElementById('pwm-out').textContent
    }));
    ok(/7位 75\.0%/.test(pwm7.value), '7 位 PWM 卡片显示 7位 75.0%，实际 ' + pwm7.value);
    ok(pwm7.out === '输出中', '7 位 PWM 卡片状态为输出中，实际 ' + pwm7.out);

    /* 16 位软件 PWM：CCP0 高速输出，周期 0x1234，SYSclk/2 下约 643.8Hz */
    await loadCode(page, [
      '#include <REGX52.H>',
      'void main() {',
      '  CMOD = 0x02;',
      '  CCAP0L = 0x34; CCAP0H = 0x12;',
      '  CCAPM0 = 0x4C; CR = 1;',
      '  while (1) { }',
      '}'
    ]);
    const sw = await page.evaluate(() => ({
      out: document.getElementById('softpwm-out').textContent,
      ch: document.getElementById('softpwm-ch').textContent,
      period: document.getElementById('softpwm-period').textContent,
      hz: document.getElementById('softpwm-hz').textContent
    }));
    ok(sw.out === '输出中' && sw.ch === 'CCP0', '16 位软件 PWM 卡片显示 CCP0 输出中，实际 ' + JSON.stringify(sw));
    ok(sw.period === '周期 0x1234', '16 位软件 PWM 周期显示 0x1234，实际 ' + sw.period);
    ok(/643\.8 Hz/.test(sw.hz), '16 位软件 PWM 翻转频率约 643.8Hz，实际 ' + sw.hz);

    /* 可编程时钟：T0 模式 2 从 0 数到 256 -> 1.953kHz；SysClkO=12MHz
       同一段程序保留 16 位软件 PWM，截图可同框显示两张新卡 */
    await loadCode(page, [
      '#include <REGX52.H>',
      'void main() {',
      '  CMOD = 0x02;',
      '  CCAP0L = 0x34; CCAP0H = 0x12; CCAPM0 = 0x4C; CR = 1;',
      '  TMOD = 0x02; TH0 = 0x00; TL0 = 0x00;',
      '  INT_CLKO = 0x01; TR0 = 1;',
      '  CLK_DIV = 0x40;',
      '  while (1) { }',
      '}'
    ]);
    const clk = await page.evaluate(() => ({
      out: document.getElementById('clock-out').textContent,
      p0: document.getElementById('clock-p0').textContent,
      m0: document.getElementById('clock-m0').textContent,
      v0: document.getElementById('clock-v0').textContent,
      ps: document.getElementById('clock-ps').textContent,
      ms: document.getElementById('clock-ms').textContent,
      vs: document.getElementById('clock-vs').textContent
    }));
    ok(clk.out === '输出中', '可编程时钟卡片显示输出中，实际 ' + clk.out);
    ok(clk.p0 === 'P3.5' && clk.m0 === '输出', 'T0CLKO 在 P3.5 输出，实际 ' + clk.p0 + '/' + clk.m0);
    ok(/1\.953 kHz/.test(clk.v0), 'T0CLKO 频率约 1.953kHz，实际 ' + clk.v0);
    ok(clk.ps === 'P5.4' && clk.ms === '输出' && /12 MHz/.test(clk.vs),
      'SysClkO=P5.4/12MHz，实际 ' + clk.ps + '/' + clk.ms + '/' + clk.vs);

    /* 截图：滚到 16 位软件 PWM / 可编程时钟两张新卡 */
    await page.evaluate(() => {
      const side = document.querySelector('.side');
      const card = document.getElementById('dev-softpwm-card');
      if (side && card) {
        const top = card.getBoundingClientRect().top - side.getBoundingClientRect().top + side.scrollTop;
        side.scrollTop = Math.max(0, top - 12);
      }
    });
    await sleep(300);
    await page.screenshot({ path: SHOT_CLOCK });

    /* UART2 9 位帧：程序回显，卡片发送第 9 位=1 的字节 */
    await loadCode(page, [
      '#include <REGX52.H>',
      'unsigned char c;',
      'void main() {',
      '  S2CON = 0xD0;',
      '  while (1) {',
      '    if (S2RI) { c = S2BUF; S2RI = 0; S2BUF = c; while (!S2TI); S2TI = 0; }',
      '  }',
      '}'
    ]);
    await page.select('#uart2-bit8', '1');
    await page.evaluate(() => {
      const el = document.getElementById('uart2-tx');
      el.value = 'A';
      document.getElementById('btn-uart2-send').click();
    });
    await sleep(900);
    const u9 = await page.evaluate(() => ({
      mode: document.getElementById('uart2-mode').textContent,
      log: document.getElementById('uart2-log').textContent
    }));
    ok(/9 位帧/.test(u9.mode) && /RB8=1/.test(u9.mode),
      'UART2 卡片显示 9 位帧且 RB8=1，实际 ' + u9.mode);
    ok(u9.log === 'A', '9 位帧程序回显 A，实际 ' + JSON.stringify(u9.log));

    /* 截图：UART2 9 位帧与 RB8=1 */
    await page.evaluate(() => {
      const side = document.querySelector('.side');
      const log = document.getElementById('uart2-log');
      const card = log && log.closest ? log.closest('.dev-card') : null;
      if (side && card) {
        const top = card.getBoundingClientRect().top - side.getBoundingClientRect().top + side.scrollTop;
        side.scrollTop = Math.max(0, top - 8);
      }
    });
    await sleep(300);
    await page.screenshot({ path: SHOT_UART9 });

    /* SPI 从机：程序预装 0x5A，主机发 0x3C，卡片显示从机收 0x3C */
    await loadCode(page, [
      '#include <REGX52.H>',
      'void main() {',
      '  P1 = 0xFF; SPCTL = 0x40;',
      '  SPDAT = 0x5A;',
      '  while (1) { }',
      '}'
    ]);
    await page.evaluate(() => {
      const el = document.getElementById('spi-master-tx');
      el.value = '3C';
      document.getElementById('btn-spi-master').click();
    });
    await sleep(500);
    const sp = await page.evaluate(() => ({
      timing: document.getElementById('spi-timing').textContent,
      rx: document.getElementById('spi-slave-rx').textContent
    }));
    ok(/从机/.test(sp.timing) && /CPOL=0/.test(sp.timing) && /CPHA=0/.test(sp.timing)
      && /首边沿/.test(sp.timing),
      'SPI 卡片显示从机/CPOL=0/CPHA=0/首边沿，实际 ' + sp.timing);
    ok(sp.rx === '从机收 0x3C', 'SPI 从机卡片显示收到 0x3C，实际 ' + sp.rx);

    /* 截图：滚到 STC15 分组 */
    await page.evaluate(() => {
      const side = document.querySelector('.side');
      const group = document.getElementById('dev-group-stc15');
      if (side && group) {
        const top = group.getBoundingClientRect().top - side.getBoundingClientRect().top + side.scrollTop;
        side.scrollTop = Math.max(0, top - 56);
      }
    });
    await sleep(300);
    await page.screenshot({ path: SHOT });

    /* 390 宽：新增卡片不撑出横向滚动 */
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await sleep(300);
    const narrow = await page.evaluate(() => {
      const doc = document.documentElement;
      const group = document.getElementById('dev-group-stc15');
      const cards = Array.from(group.querySelectorAll('.dev-card'));
      return {
        doc: [doc.scrollWidth, doc.clientWidth],
        cards: cards.map(c => {
          const r = c.getBoundingClientRect();
          return [Math.round(r.left), Math.round(r.right)];
        })
      };
    });
    ok(narrow.doc[0] <= narrow.doc[1], '390 宽下页面没有横向溢出：'
      + narrow.doc[0] + '/' + narrow.doc[1]);
    ok(narrow.cards.every(c => c[0] >= 0 && c[1] <= 390), '390 宽下新增卡片都在屏幕内');

    ok(errors.length === 0, '全程无页面错误' + (errors.length ? '：' + errors.join(' | ') : ''));
    console.log('\nSTC15 第三批界面验收：' + pass + ' 项全过');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e.stack || String(e)); process.exit(1); });
