/* 2.0.0 第一批 STC15 UART2 / SPI 的浏览器验收：
   切芯 -> 板载器件卡 -> 程序收发 / Flash 读写 -> 引脚切换，整条链走一遍。 */
const puppeteer = require('puppeteer');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const SHOT = path.join(ROOT, 'docs', 'screenshots', 'stc15-uart2-spi.png');
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0;
function ok(cond, msg) {
  if (!cond) throw new Error('FAIL: ' + msg);
  pass++;
  console.log('PASS ' + msg);
}

async function setCode(page, lines) {
  await page.evaluate(src => {
    const el = document.getElementById('code');
    el.value = src;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, lines.join('\n'));
  await sleep(320);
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
    await sleep(400);

    const before = await page.evaluate(() => {
      const g = document.getElementById('dev-group-stc15');
      return { exists: !!g, hidden: g ? g.hidden : null };
    });
    ok(before.exists && before.hidden === true, '89C52 下 STC15 片内分组默认收起');

    /* 切到 STC15：自绘菜单 -> 新建空白工程 */
    await page.click('#chip-btn');
    await sleep(160);
    await page.click('#chip-menu .chip-opt[data-chip-id="stc15f2k60s2"]');
    await sleep(320);
    await page.click('#chip-new');
    await sleep(600);

    const cards = await page.evaluate(() => ({
      hidden: document.getElementById('dev-group-stc15').hidden,
      uartLog: !!document.getElementById('uart2-log'),
      uartPins: [document.getElementById('uart2-rx').textContent,
        document.getElementById('uart2-txpin').textContent],
      spiHex: !!document.getElementById('spi-hex'),
      spiPins: ['spi-ss', 'spi-mosi', 'spi-miso', 'spi-sclk'].map(id => document.getElementById(id).textContent),
      spiMode: document.getElementById('spi-mode').value,
      spiNote: document.getElementById('spi-note').textContent
    }));
    ok(cards.hidden === false, '切到 STC15 后分组展开');
    ok(cards.uartLog && cards.spiHex, 'UART2 与 SPI 两张卡都在');
    ok(cards.uartPins.join(',') === 'P1.0,P1.1', 'UART2 默认引脚是 P1.0/P1.1');
    ok(cards.spiPins.join(',') === 'P1.2,P1.3,P1.4,P1.5',
      'SPI 默认引脚组是 SS/MOSI/MISO/SCLK=P1.2/P1.3/P1.4/P1.5');
    ok(cards.spiMode === 'flash', 'SPI 虚拟从机默认是 Flash');
    ok(cards.spiNote.indexOf('EF 40 18') >= 0, 'SPI 卡显示 JEDEC ID EF 40 18');

    /* UART2：程序写两个字节，卡片应显示 Hi、波特率和切换后的引脚 */
    await setCode(page, [
      '#include <REGX52.H>',
      'void main() {',
      '  S2CON = 0x50; T2H = 0xFF; T2L = 0x00; AUXR = 0x14;',
      '  S2BUF = \'H\'; S2BUF = \'i\';',
      '  P_SW2 = 0x01;',
      '  while (1) { Delay(10); }',
      '}'
    ]);
    await page.evaluate(() => document.getElementById('btn-run').click());
    await sleep(1200);
    const u2tx = await page.evaluate(() => ({
      log: document.getElementById('uart2-log').textContent,
      out: document.getElementById('uart2-out').textContent,
      pins: [document.getElementById('uart2-rx').textContent,
        document.getElementById('uart2-txpin').textContent],
      baud: document.getElementById('uart2-baud').textContent
    }));
    ok(u2tx.log === 'Hi', 'UART2 程序写 S2BUF 后卡片显示 Hi，实际 ' + JSON.stringify(u2tx.log));
    ok(u2tx.out === '已发 2 B', 'UART2 卡状态显示已发 2 B，实际 ' + u2tx.out);
    ok(u2tx.pins.join(',') === 'P4.6,P4.7', 'P_SW2.0=1 后卡片引脚切到 P4.6/P4.7');
    ok(/11719/.test(u2tx.baud), 'UART2 卡显示 T2 波特率约 11719bps，实际 ' + u2tx.baud);

    /* UART2：从卡片输入框发 OK，程序轮询回显 */
    await setCode(page, [
      '#include <REGX52.H>',
      'unsigned char c;',
      'void main() {',
      '  S2CON = 0x50;',
      '  while (1) {',
      '    if (S2RI) { c = S2BUF; S2RI = 0; S2BUF = c; while (!S2TI); S2TI = 0; }',
      '  }',
      '}'
    ]);
    await page.evaluate(() => document.getElementById('btn-run').click());
    await sleep(700);
    await page.evaluate(() => {
      const el = document.getElementById('uart2-tx');
      el.value = 'OK';
      document.getElementById('btn-uart2-send').click();
    });
    await sleep(900);
    const u2rx = await page.evaluate(() => ({
      log: document.getElementById('uart2-log').textContent,
      out: document.getElementById('uart2-out').textContent
    }));
    ok(u2rx.log.indexOf('OK') >= 0, '从 UART2 卡发送 OK 后程序回显，实际 ' + JSON.stringify(u2rx.log));
    ok(u2rx.out.indexOf('已发') === 0, '回显后 UART2 卡状态仍是已发，实际 ' + u2rx.out);

    /* SPI：写 0x5A 到地址 0，再读回；卡片应显示 Flash 首字节 */
    await setCode(page, [
      '#include <REGX52.H>',
      'unsigned char got;',
      'void xfer(unsigned char d) { SPDAT = d; while (!(SPSTAT & 0x80)); SPSTAT = 0x80; }',
      'void main() {',
      '  P1 = 0xFF; SPCTL = 0xD0; SPSTAT = 0x80;',
      '  P1_2 = 0; xfer(0x06); P1_2 = 1;',
      '  P1_2 = 0; xfer(0x02); xfer(0x00); xfer(0x00); xfer(0x00); xfer(0x5A); P1_2 = 1;',
      '  P1_2 = 0; xfer(0x03); xfer(0x00); xfer(0x00); xfer(0x00); xfer(0x00); got = SPDAT; P1_2 = 1;',
      '  while (1) { Delay(20); }',
      '}'
    ]);
    await page.evaluate(() => document.getElementById('btn-run').click());
    await sleep(1200);
    const spiWrite = await page.evaluate(() => ({
      hex: document.getElementById('spi-hex').textContent,
      out: document.getElementById('spi-out').textContent,
      note: document.getElementById('spi-note').textContent
    }));
    ok(spiWrite.hex.indexOf('5A') === 0, 'SPI Flash 首字节显示 5A，实际 ' + spiWrite.hex);
    ok(spiWrite.out.indexOf('Flash') === 0, 'SPI 卡状态切到 Flash 读写，实际 ' + spiWrite.out);
    ok(/写 [1-9]/.test(spiWrite.note), 'SPI 卡记录到写次数，实际 ' + spiWrite.note);

    /* 合体程序：同一份代码里 UART2 回显 + SPI Flash 已写入，截图能看到两张卡同时有数据 */
    await setCode(page, [
      '#include <REGX52.H>',
      'unsigned char c;',
      'void xfer(unsigned char d) { SPDAT = d; while (!(SPSTAT & 0x80)); SPSTAT = 0x80; }',
      'void main() {',
      '  S2CON = 0x50; T2H = 0xFF; T2L = 0x00; AUXR = 0x14;',
      '  P1 = 0xFF; SPCTL = 0xD0; SPSTAT = 0x80;',
      '  P1_2 = 0; xfer(0x06); P1_2 = 1;',
      '  P1_2 = 0; xfer(0x02); xfer(0x00); xfer(0x00); xfer(0x00); xfer(0x5A); P1_2 = 1;',
      '  while (1) {',
      '    if (S2RI) { c = S2BUF; S2RI = 0; S2BUF = c; while (!S2TI); S2TI = 0; }',
      '  }',
      '}'
    ]);
    await page.evaluate(() => document.getElementById('btn-run').click());
    await sleep(600);
    await page.evaluate(() => {
      const el = document.getElementById('uart2-tx');
      el.value = 'OK';
      document.getElementById('btn-uart2-send').click();
    });
    await sleep(900);
    const combo = await page.evaluate(() => ({
      log: document.getElementById('uart2-log').textContent,
      hex: document.getElementById('spi-hex').textContent
    }));
    ok(combo.log === 'OK', '合体程序里 UART2 仍能回显 OK，实际 ' + JSON.stringify(combo.log));
    ok(combo.hex.indexOf('5A') === 0, '合体程序里 SPI Flash 仍保留 5A，实际 ' + combo.hex);

    /* 截图：侧栏滚到 STC15 分组，UART2 回显 OK、SPI 首字节 5A 同框 */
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

    /* 切成回环：不显示 Flash 内容，状态写明回环 */
    await page.select('#spi-mode', 'loop');
    await sleep(500);
    const loop = await page.evaluate(() => ({
      mode: document.getElementById('spi-mode').value,
      hex: document.getElementById('spi-hex').textContent,
      out: document.getElementById('spi-out').textContent
    }));
    ok(loop.mode === 'loop', 'SPI 从机可切到回环模式');
    ok(loop.hex.indexOf('回环') >= 0, '回环模式不显示 Flash 内容，实际 ' + loop.hex);
    ok(loop.out === '回环', '回环模式状态显示「回环」，实际 ' + loop.out);

    /* 切回 Flash 并擦除：首字节回到 FF */
    await page.select('#spi-mode', 'flash');
    await sleep(350);
    await page.evaluate(() => document.getElementById('btn-spi-clear').click());
    await sleep(500);
    const cleared = await page.evaluate(() => ({
      hex: document.getElementById('spi-hex').textContent,
      note: document.getElementById('spi-note').textContent
    }));
    ok(cleared.hex.indexOf('FF FF FF') === 0, '擦除后 SPI Flash 首字节回到 FF，实际 ' + cleared.hex);
    ok(/写 0 次/.test(cleared.note), '擦除后写次数归零，实际 ' + cleared.note);

    /* SPI 引脚组切换：P_SW1=0x04 -> P2 组；0x0C -> 无效 */
    await setCode(page, [
      '#include <REGX52.H>',
      'void main() { P_SW1 = 0x04; while (1) { Delay(10); } }'
    ]);
    await page.evaluate(() => document.getElementById('btn-run').click());
    await sleep(800);
    const group1 = await page.evaluate(() =>
      ['spi-ss', 'spi-mosi', 'spi-miso', 'spi-sclk'].map(id => document.getElementById(id).textContent));
    ok(group1.join(',') === 'P2.4,P2.3,P2.2,P2.1', 'P_SW1=0x04 时卡片引脚切到 P2 组，实际 ' + group1.join(','));

    await setCode(page, [
      '#include <REGX52.H>',
      'void main() { P_SW1 = 0x0C; while (1) { Delay(10); } }'
    ]);
    await page.evaluate(() => document.getElementById('btn-run').click());
    await sleep(800);
    const invalid = await page.evaluate(() =>
      ['spi-ss', 'spi-mosi', 'spi-miso', 'spi-sclk'].map(id => document.getElementById(id).textContent));
    ok(invalid.join(',') === '无效,无效,无效,无效', 'P_SW1=0x0C 时卡片提示引脚组无效');

    /* 切回 89C52，分组应重新收起 */
    await page.click('#chip-btn');
    await sleep(160);
    await page.click('#chip-menu .chip-opt[data-chip-id="stc89c52rc"]');
    await sleep(320);
    await page.click('#chip-new');
    await sleep(600);
    const back = await page.evaluate(() => document.getElementById('dev-group-stc15').hidden);
    ok(back === true, '切回 89C52 后分组重新收起');

    /* 390 宽：两张卡不能把页面撑出横向滚动 */
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await page.click('#chip-btn');
    await sleep(160);
    await page.click('#chip-menu .chip-opt[data-chip-id="stc15f2k60s2"]');
    await sleep(320);
    await page.click('#chip-new');
    await sleep(600);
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
    ok(narrow.cards.every(c => c[0] >= 0 && c[1] <= 390), '390 宽下 UART2/SPI 卡片都在屏幕内');

    ok(errors.length === 0, '全程无页面错误' + (errors.length ? '：' + errors.join(' | ') : ''));
    console.log('\nSTC15 UART2/SPI 界面验收：' + pass + ' 项全过');
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err.message || err); process.exit(1); });
