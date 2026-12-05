/* 2.2.0 讲义验收：SPI 主机 WCOL 单缓冲例程在讲义页可见、可复制，并能在 STC15 板级跑出写冲突。 */
const puppeteer = require('puppeteer');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const SHOT_LESSON = path.join(ROOT, 'docs', 'screenshots', 'stc15-spi-wcol-lesson.png');
const SHOT_RUN = path.join(ROOT, 'docs', 'screenshots', 'stc15-spi-wcol-lesson-run.png');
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
      title: hit ? hit.textContent : ''
    };
  }, needle);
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
    const lessonMeta = await openLessonByTitle(page, 'SPI 主机 WCOL');
    await sleep(350);
    ok(lessonMeta.count >= 21, '讲义目录至少有 21 讲，实际 ' + lessonMeta.count);
    ok(lessonMeta.title.indexOf('SPI 主机 WCOL') >= 0,
      '按标题定位到 SPI 主机 WCOL，实际 ' + JSON.stringify(lessonMeta.title));
    ok(lessonMeta.countText === lessonMeta.count + ' 讲',
      '讲义计数已同步，实际 ' + JSON.stringify(lessonMeta.countText));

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
    ok(codeInfo.hidden === false, '讲义页显示 SPI WCOL 例程代码块');
    ok(codeInfo.copyHidden === false, '代码块有复制按钮');
    ok(codeInfo.file.indexOf('STC15F2K60S2') >= 0, '代码块标注 STC15F2K60S2，实际 ' + codeInfo.file);
    ok(codeInfo.text.indexOf('SPCTL = 0xD3') >= 0, '代码块把 SPI 时钟放到 /32');
    ok(codeInfo.text.indexOf('SPDAT = 0x9F') >= 0, '代码块先发 JEDEC ID 0x9F');
    ok(codeInfo.text.indexOf('SPDAT = 0x00') >= 0, '代码块在传输中再写 0x00 制造冲突');
    ok(codeInfo.text.indexOf('WCOL') >= 0, '代码块包含 WCOL 判断');
    ok(codeInfo.text.indexOf('SPSTAT = SPIF | WCOL') >= 0, '代码块写 1 清 SPIF/WCOL');
    await page.screenshot({ path: SHOT_LESSON });

    await page.evaluate(() => document.getElementById('lesson-code-copy').click());
    await sleep(150);
    const copied = await page.evaluate(() => ({
      text: window.__lessonCopied || '',
      label: document.getElementById('lesson-code-copy').textContent
    }));
    ok(copied.text.indexOf('SPCTL = 0xD3') >= 0, '复制按钮把完整代码写进剪贴板');
    ok(copied.label === '已复制', '复制成功后按钮显示「已复制」，实际 ' + JSON.stringify(copied.label));

    await openPage(page, 'board');
    await page.click('#chip-btn');
    await sleep(160);
    await page.click('#chip-menu .chip-opt[data-chip-id="stc15f2k60s2"]');
    await sleep(320);
    await page.click('#chip-new');
    await sleep(600);
    await setCode(page, codeInfo.text);
    await page.evaluate(() => document.getElementById('btn-run').click());
    await sleep(1400);

    const run = await page.evaluate(() => ({
      out: document.getElementById('spi-out').textContent,
      wcol: document.getElementById('spi-wcol').textContent,
      timing: document.getElementById('spi-timing').textContent,
      ss: document.getElementById('spi-ss').textContent,
      mosi: document.getElementById('spi-mosi').textContent,
      miso: document.getElementById('spi-miso').textContent,
      sclk: document.getElementById('spi-sclk').textContent
    }));
    ok(run.wcol === 'WCOL=0', 'SPI 卡显示清标志后的 WCOL=0，实际 ' + JSON.stringify(run.wcol));
    ok(run.out.indexOf('Flash') === 0, 'SPI 卡状态切到 Flash 读写，实际 ' + run.out);
    ok(/主机/.test(run.timing) && /CPOL=0/.test(run.timing) && /CPHA=0/.test(run.timing),
      'SPI 卡显示主机/模式 0，实际 ' + run.timing);
    ok(run.ss === 'P1.2' && run.mosi === 'P1.3' && run.miso === 'P1.4' && run.sclk === 'P1.5',
      'SPI 卡显示默认引脚组 P1.2/P1.3/P1.4/P1.5');

    await openPage(page, 'code');
    await sleep(350);
    await page.evaluate(() => {
      const tab = document.querySelector('#bottom-tabs button[data-tab="debug"]');
      if (tab) tab.click();
    });
    await sleep(300);
    const watchRows = await page.evaluate(() => Array.prototype.slice.call(document.querySelectorAll('#watch .w-row')).map(row => ({
      name: (row.querySelector('.w-name') || {}).textContent || '',
      val: (row.querySelector('.w-val') || {}).textContent || ''
    })));
    const watch = name => watchRows.filter(r => r.name === name)[0];
    ok(!!watch('wcol') && Number(watch('wcol').val) === 1,
      '变量监视 wcol=1，实际 ' + (watch('wcol') && watch('wcol').val));
    ok(!!watch('cleared') && Number(watch('cleared').val) === 0,
      '变量监视 cleared=0，实际 ' + (watch('cleared') && watch('cleared').val));
    ok(!!watch('first') && Number(watch('first').val) === 255,
      '变量监视 first=255（当前传输继续），实际 ' + (watch('first') && watch('first').val));
    ok(!!watch('second') && Number(watch('second').val) === 239,
      '变量监视 second=239（0xEF），实际 ' + (watch('second') && watch('second').val));

    await openPage(page, 'board');
    await page.evaluate(() => {
      const side = document.querySelector('.side');
      const card = document.getElementById('spi-out').closest('.dev-card');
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
    await openLessonByTitle(page, 'SPI 主机 WCOL');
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
    console.log('\n全部通过（' + pass + ' 项）');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e.stack || e); process.exit(1); });
