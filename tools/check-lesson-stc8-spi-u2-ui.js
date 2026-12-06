/* 2.3.12 讲义验收：第 30 讲 STC8 SPI + 串口2 在讲义页可见、可复制、能一键载入判定，
   并且板级 SPI 卡与串口2 卡按 STC8 的引脚组和 T2 波特率显示。 */
const puppeteer = require('puppeteer');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const SHOT_LESSON = path.join(ROOT, 'docs', 'screenshots', 'stc8-lesson-30.png');
const SHOT_RUN = path.join(ROOT, 'docs', 'screenshots', 'stc8-lesson-30-run.png');
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0;
function ok(cond, msg) {
  if (!cond) throw new Error('FAIL: ' + msg);
  pass++;
  console.log('PASS ' + msg);
}
async function openPage(page, name) {
  await page.evaluate(n => {
    const b = document.querySelector('[data-page="' + n + '"]') || document.querySelector('a[href="#page=' + n + '"]');
    if (b) b.click();
  }, name);
  await sleep(400);
}
async function openLessonByTitle(page, needle) {
  await openPage(page, 'notes');
  return page.evaluate(n => {
    const btns = Array.prototype.slice.call(document.querySelectorAll('.lesson-btn'));
    const hit = btns.filter(b => b.textContent.indexOf(n) >= 0)[0];
    if (hit) hit.click();
    return {
      count: btns.length,
      countText: (document.getElementById('lesson-count') || {}).textContent || '',
      title: hit ? hit.textContent : '',
      group: hit ? (hit.closest('.lesson-group') || {}).getAttribute('data-chip') : ''
    };
  }, needle);
}
async function sendUart2(page, text) {
  await page.evaluate(t => {
    const inp = document.getElementById('uart2-tx');
    if (inp) inp.value = t;
    const btn = document.getElementById('btn-uart2-send');
    if (btn) btn.click();
  }, text);
  await sleep(450);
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
    const meta = await openLessonByTitle(page, 'SPI 读 Flash ID');
    await sleep(350);
    ok(meta.count >= 30, '讲义目录至少 30 讲，实际 ' + meta.count);
    ok(meta.title.indexOf('SPI 读 Flash ID') >= 0, '按标题定位到第 30 讲，实际 ' + JSON.stringify(meta.title));
    ok(meta.group === 'stc8a8k64s4a12', '第 30 讲落在 STC8 分组，实际 ' + JSON.stringify(meta.group));
    ok(meta.countText === meta.count + ' 讲', '讲义计数已同步，实际 ' + JSON.stringify(meta.countText));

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
    ok(codeInfo.hidden === false, '讲义页显示第 30 讲代码块');
    ok(codeInfo.copyHidden === false, '代码块有复制按钮');
    ok(codeInfo.file.indexOf('STC8A8K64S4A12') >= 0, '代码块标注 STC8A8K64S4A12，实际 ' + codeInfo.file);
    ok(codeInfo.text.indexOf('(P_SW1 & 0xF3) | 0x0C') >= 0, '代码块用读-改-写把 P_SW1 的 bit3:2 置成 11');
    ok(codeInfo.text.indexOf('S2CON = 0x50') >= 0, '代码块写 S2CON=0x50（8 位 + 接收）');
    ok(codeInfo.text.indexOf('T2L = 0xE6') >= 0, '代码块用 T2 重装 0xFFE6');
    ok(codeInfo.text.indexOf('SPCTL = 0xD0') >= 0, '代码块写 SPCTL=0xD0 进主机模式');
    await page.screenshot({ path: SHOT_LESSON });

    await page.evaluate(() => document.getElementById('lesson-code-copy').click());
    await sleep(150);
    const copied = await page.evaluate(() => ({
      text: window.__lessonCopied || '',
      label: document.getElementById('lesson-code-copy').textContent
    }));
    ok(copied.text.indexOf('(P_SW1 & 0xF3) | 0x0C') >= 0, '复制按钮把完整代码写进剪贴板');
    ok(copied.label === '已复制', '复制成功后按钮显示「已复制」，实际 ' + JSON.stringify(copied.label));

    /* 一键载入：例程自带判定，直接在讲义页给出结论 */
    await page.evaluate(() => document.getElementById('lesson-code-run').click());
    await sleep(700);
    let verdict = await page.evaluate(() => {
      const box = document.getElementById('lesson-verdict');
      return { cls: box ? box.className : '', text: box ? box.textContent : '', hidden: !box || box.hidden };
    });
    if (/warn/.test(verdict.cls)) {
      await page.evaluate(() => document.getElementById('lesson-code-run').click());
      await sleep(2600);
      verdict = await page.evaluate(() => {
        const box = document.getElementById('lesson-verdict');
        return { cls: box ? box.className : '', text: box ? box.textContent : '', hidden: !box || box.hidden };
      });
    }
    ok(verdict.hidden === false, '载入后出现判定条');
    ok(/lesson-verdict ok/.test(verdict.cls), '判定为通过，实际 class=' + JSON.stringify(verdict.cls));
    ok(verdict.text.indexOf('EF 40 18') >= 0, '判定文案写明读回 EF 40 18，实际 ' + JSON.stringify(verdict.text));
    ok(verdict.text.indexOf('[A]') >= 0, '判定文案写明串口2 回显 [A]，实际 ' + JSON.stringify(verdict.text));

    await openPage(page, 'board');
    await sleep(400);
    const board = await page.evaluate(() => ({
      chip: (document.getElementById('chip-btn') || {}).textContent || '',
      ss: (document.getElementById('spi-ss') || {}).textContent || '',
      mosi: (document.getElementById('spi-mosi') || {}).textContent || '',
      miso: (document.getElementById('spi-miso') || {}).textContent || '',
      sclk: (document.getElementById('spi-sclk') || {}).textContent || '',
      timing: (document.getElementById('spi-timing') || {}).textContent || '',
      out: (document.getElementById('spi-out') || {}).textContent || '',
      note: (document.getElementById('spi-note') || {}).textContent || '',
      baud: (document.getElementById('uart2-baud') || {}).textContent || '',
      mode: (document.getElementById('uart2-mode') || {}).textContent || '',
      rx: (document.getElementById('uart2-rx') || {}).textContent || '',
      tx: (document.getElementById('uart2-txpin') || {}).textContent || '',
      log: (document.getElementById('uart2-log') || {}).textContent || ''
    }));
    ok(board.chip.indexOf('STC8A8K64S4A12') >= 0, '板级芯片显示 STC8A8K64S4A12，实际 ' + board.chip);
    ok(board.ss === 'P3.5' && board.mosi === 'P3.4' && board.miso === 'P3.3' && board.sclk === 'P3.2',
      'SPI 卡显示第 4 组引脚，实际 ' + [board.ss, board.mosi, board.miso, board.sclk].join('/'));
    ok(board.timing.indexOf('主机') >= 0 && board.timing.indexOf('2.7 µs') >= 0,
      'SPI 时序显示主机 3 MHz 一字节 2.7 µs，实际 ' + board.timing);
    ok(board.out.indexOf('Flash · 4 B') >= 0, 'SPI 卡显示已交换 4 字节，实际 ' + board.out);
    ok(board.note.indexOf('JEDEC EF 40 18') >= 0, 'SPI 卡显示 JEDEC EF 40 18，实际 ' + board.note);
    ok(board.baud.indexOf('T2') >= 0 && board.baud.indexOf('115385') >= 0,
      '串口2 波特率来自 T2 约 115385 bps，实际 ' + board.baud);
    ok(board.mode.indexOf('8 位帧') >= 0, '串口2 显示 8 位帧，实际 ' + board.mode);
    ok(board.rx === 'P1.0' && board.tx === 'P1.1', '串口2 卡显示 P1.0/P1.1，实际 ' + board.rx + '/' + board.tx);
    ok(board.log.indexOf('ID EF 40 18') >= 0, '串口2 日志里有 ID EF 40 18，实际 ' + JSON.stringify(board.log));

    await sendUart2(page, 'Z');
    const echo = await page.evaluate(() => (document.getElementById('uart2-log') || {}).textContent || '');
    ok(echo.endsWith('[Z]'), '从界面往串口2 发 Z 后回显 [Z]，实际 ' + JSON.stringify(echo));

    await page.evaluate(() => {
      const side = document.querySelector('.side');
      const card = document.getElementById('uart2-log').closest('.dev-card');
      if (side && card) {
        const top = card.getBoundingClientRect().top - side.getBoundingClientRect().top + side.scrollTop;
        side.scrollTop = Math.max(0, top - 12);
      }
    });
    await sleep(300);
    await page.screenshot({ path: SHOT_RUN });

    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await page.goto(URL + '#page=notes', { waitUntil: 'load' });
    await sleep(900);
    await openLessonByTitle(page, 'SPI 读 Flash ID');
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
    ok(mobile.copyWidth > 0 && mobile.copyHeight >= 20,
      '390 宽下复制按钮可点击（' + mobile.copyWidth + '×' + mobile.copyHeight + '）');
    ok(mobile.docWidth <= mobile.viewWidth + 1,
      '390 宽下页面不横向溢出（' + mobile.docWidth + '/' + mobile.viewWidth + '）');

    ok(errors.length === 0, '全程没有 JS 异常' + (errors.length ? '：' + errors.join(' | ') : ''));
    console.log('\n第 30 讲验收通过：' + pass + ' 项');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e.stack || e); process.exit(1); });