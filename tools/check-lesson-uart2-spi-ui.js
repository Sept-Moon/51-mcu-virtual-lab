/* 2.2.0 讲义验收：UART2 + SPI Flash 例程在讲义页可见、可复制，并能直接在 STC15 板级跑通。 */
const puppeteer = require('puppeteer');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const SHOT_LESSON = path.join(ROOT, 'docs', 'screenshots', 'stc15-uart2-spi-lesson.png');
const SHOT_RUN = path.join(ROOT, 'docs', 'screenshots', 'stc15-uart2-spi-lesson-run.png');
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0;
function ok(cond, msg) {
  if (!cond) throw new Error('FAIL: ' + msg);
  pass++;
  console.log('PASS ' + msg);
}
async function setCode(page, src) {
  await page.evaluate(s => {
    const el = document.getElementById('code');
    el.value = s;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, src);
  await sleep(320);
}
async function openBoard(page) {
  await page.evaluate(() => {
    const b = document.querySelector('[data-page="board"]') || document.querySelector('a[href="#page=board"]');
    if (b) b.click();
  });
  await sleep(350);
}
async function sendUart2(page, text) {
  await page.evaluate(t => {
    const el = document.getElementById('uart2-tx');
    el.value = t;
    document.getElementById('btn-uart2-send').click();
  }, text);
  await sleep(900);
}

(async () => {
  const browser = await puppeteer.launch({ headless: 'new' });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 940, deviceScaleFactor: 1 });
    await page.evaluateOnNewDocument(() => {
      window.__lessonCopied = '';
      try {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { writeText: t => { window.__lessonCopied = t; return Promise.resolve(); } }
        });
      } catch (e) { /* 浏览器不允许覆写时走页面自带降级 */ }
    });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => {
      if (m.type() !== 'error') return;
      const t = m.text();
      if (t.indexOf('manifest.webmanifest') >= 0 || t.indexOf('ERR_FAILED') >= 0) return;
      errors.push('console: ' + t);
    });

    await page.goto(URL, { waitUntil: 'load' });
    await sleep(900);
    await page.evaluate(() => {
      const b = document.querySelector('[data-page="notes"]') || document.querySelector('a[href="#page=notes"]');
      if (b) b.click();
    });
    await sleep(400);

    const lessonMeta = await page.evaluate(() => {
      const btns = Array.prototype.slice.call(document.querySelectorAll('.lesson-btn'));
      const target = btns.filter(function (b) { return b.textContent.indexOf('UART2 + SPI Flash') >= 0; })[0];
      if (target) target.click();
      return {
        count: btns.length,
        countText: (document.getElementById('lesson-count') || {}).textContent || '',
        lessonTitle: target ? target.textContent : ''
      };
    });
    await sleep(350);
    ok(lessonMeta.count >= 16, '讲义目录至少有 16 讲，实际 ' + lessonMeta.count);
    ok(lessonMeta.lessonTitle.indexOf('UART2 + SPI Flash') >= 0, '讲义目录里能找到 UART2 + SPI Flash，实际 ' + JSON.stringify(lessonMeta.lessonTitle));
    ok(lessonMeta.countText === lessonMeta.count + ' 讲', '讲义计数已同步，实际 ' + JSON.stringify(lessonMeta.countText));

    const codeInfo = await page.evaluate(() => {
      const wrap = document.getElementById('lesson-code-wrap');
      const code = document.getElementById('lesson-code');
      const file = document.getElementById('lesson-code-file');
      const copy = document.getElementById('lesson-code-copy');
      return {
        hidden: !wrap || wrap.hidden,
        text: code ? code.textContent : '',
        file: file ? file.textContent : '',
        copyHidden: !copy || copy.hidden
      };
    });
    ok(codeInfo.hidden === false, '讲义页显示配套例程代码块');
    ok(codeInfo.copyHidden === false, '代码块有复制按钮');
    ok(codeInfo.file.indexOf('STC15F2K60S2') >= 0, '代码块标注 STC15F2K60S2，实际 ' + codeInfo.file);
    ok(codeInfo.text.indexOf('#include <REGX52.H>') >= 0, '代码块包含 REGX52.H 兼容头');
    ok(codeInfo.text.indexOf('S2CON = 0x50') >= 0, '代码块包含 UART2 初始化');
    ok(codeInfo.text.indexOf('SPCTL = 0xD0') >= 0, '代码块包含 SPI 初始化');
    ok(codeInfo.text.indexOf('FlashWait') >= 0, '代码块包含 Flash 忙等待');
    ok(codeInfo.text.indexOf('0x0000') >= 0, '代码块使用地址 0x0000 保存参数');
    await page.screenshot({ path: SHOT_LESSON });

    await page.evaluate(() => document.getElementById('lesson-code-copy').click());
    await sleep(150);
    const copied = await page.evaluate(() => ({
      text: window.__lessonCopied || '',
      label: document.getElementById('lesson-code-copy').textContent
    }));
    ok(copied.text.indexOf('S2CON = 0x50') >= 0, '复制按钮把完整代码写进剪贴板');
    ok(copied.label === '已复制', '复制成功后按钮显示「已复制」，实际 ' + JSON.stringify(copied.label));

    await openBoard(page);
    await page.click('#chip-btn');
    await sleep(160);
    await page.click('#chip-menu .chip-opt[data-chip-id="stc15f2k60s2"]');
    await sleep(320);
    await page.click('#chip-new');
    await sleep(600);
    await setCode(page, codeInfo.text);
    await page.evaluate(() => document.getElementById('btn-run').click());
    await sleep(1200);

    const boot = await page.evaluate(() => ({
      uart: document.getElementById('uart2-log').textContent,
      hex: document.getElementById('spi-hex').textContent,
      spiOut: document.getElementById('spi-out').textContent
    }));
    ok(boot.uart.indexOf('R=0') >= 0, '运行例程后 UART2 显示 R=0，实际 ' + JSON.stringify(boot.uart));
    ok(boot.hex.indexOf('00') === 0, '上电默认参数写入 Flash 首字节 00，实际 ' + boot.hex);
    ok(boot.spiOut.indexOf('Flash') === 0, 'SPI 卡处于 Flash 读写状态，实际 ' + boot.spiOut);

    await sendUart2(page, '?');
    const query = await page.evaluate(() => document.getElementById('uart2-log').textContent);
    ok(query.indexOf('P=0') >= 0, '发 ? 返回 P=0，实际 ' + JSON.stringify(query));

    await sendUart2(page, 'W');
    const written = await page.evaluate(() => ({
      uart: document.getElementById('uart2-log').textContent,
      hex: document.getElementById('spi-hex').textContent,
      note: document.getElementById('spi-note').textContent
    }));
    ok(written.uart.indexOf('W=1') >= 0, '发 W 返回 W=1，实际 ' + JSON.stringify(written.uart));
    ok(written.hex.indexOf('01') === 0, '参数 1 写入 Flash 首字节 01，实际 ' + written.hex);
    ok(/写 [1-9]/.test(written.note), 'SPI 卡记录到写次数，实际 ' + written.note);

    await page.evaluate(() => {
      const stop = document.getElementById('btn-stop');
      if (stop && !stop.disabled) stop.click();
    });
    await sleep(300);
    await page.evaluate(() => document.getElementById('btn-run').click());
    await sleep(1200);
    const reboot = await page.evaluate(() => ({
      uart: document.getElementById('uart2-log').textContent,
      hex: document.getElementById('spi-hex').textContent
    }));
    ok(reboot.uart.indexOf('R=1') >= 0, '重新运行后从 Flash 读出 R=1，实际 ' + JSON.stringify(reboot.uart));
    ok(reboot.hex.indexOf('01') === 0, '重新运行后 Flash 首字节仍是 01，实际 ' + reboot.hex);
    await page.screenshot({ path: SHOT_RUN });

    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await page.goto(URL + '#page=notes', { waitUntil: 'load' });
    await sleep(900);
    await page.evaluate(() => {
      const b = document.querySelector('[data-page="notes"]') || document.querySelector('a[href="#page=notes"]');
      if (b) b.click();
    });
    await sleep(350);
    await page.evaluate(() => {
      const btns = Array.prototype.slice.call(document.querySelectorAll('.lesson-btn'));
      const target = btns.filter(function (b) { return b.textContent.indexOf('UART2 + SPI Flash') >= 0; })[0];
      if (target) target.click();
    });
    await sleep(350);
    const mobile = await page.evaluate(() => {
      const rect = document.getElementById('lesson-code-copy').getBoundingClientRect();
      return {
        codeHidden: document.getElementById('lesson-code-wrap').hidden,
        copyWidth: rect.width,
        copyHeight: rect.height,
        docWidth: document.documentElement.scrollWidth,
        viewWidth: document.documentElement.clientWidth
      };
    });
    ok(mobile.codeHidden === false, '390 宽下代码块仍显示');
    ok(mobile.copyWidth > 0 && mobile.copyHeight >= 20, '390 宽下复制按钮可点击（' + mobile.copyWidth + '×' + mobile.copyHeight + '）');
    ok(mobile.docWidth <= mobile.viewWidth + 1, '390 宽下页面不横向溢出（' + mobile.docWidth + '/' + mobile.viewWidth + '）');

    ok(errors.length === 0, '全程没有 JS 异常' + (errors.length ? '：' + errors.join(' | ') : ''));
    console.log('\n全部通过（' + pass + ' 项）');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e.stack || e); process.exit(1); });
