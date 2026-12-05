/* 2.2.0 讲义验收：PCA 16 位比较/软件定时器例程在讲义页可见、可复制，并能在 STC15 板级跑出 10 ms 中断。 */
const puppeteer = require('puppeteer');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const SHOT_LESSON = path.join(ROOT, 'docs', 'screenshots', 'stc15-pca-compare-lesson.png');
const SHOT_RUN = path.join(ROOT, 'docs', 'screenshots', 'stc15-pca-compare-lesson-run.png');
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
    const lessonMeta = await openLessonByTitle(page, 'PCA 16 位比较');
    await sleep(350);
    ok(lessonMeta.count >= 20, '讲义目录至少有 20 讲，实际 ' + lessonMeta.count);
    ok(lessonMeta.title.indexOf('PCA 16 位比较') >= 0,
      '按标题定位到 PCA 16 位比较，实际 ' + JSON.stringify(lessonMeta.title));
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
    ok(codeInfo.hidden === false, '讲义页显示 PCA 比较例程代码块');
    ok(codeInfo.copyHidden === false, '代码块有复制按钮');
    ok(codeInfo.file.indexOf('STC15F2K60S2') >= 0, '代码块标注 STC15F2K60S2，实际 ' + codeInfo.file);
    ok(codeInfo.text.indexOf('CCAPM0 = 0x49') >= 0, '代码块包含 ECOM+MAT+ECCF');
    ok(codeInfo.text.indexOf('CMOD = 0x02') >= 0, '代码块选 SYSclk/2');
    ok(codeInfo.text.indexOf('#define PERIOD 0xEA60') >= 0, '代码块包含 60000 计数周期');
    ok(codeInfo.text.indexOf('next += PERIOD') >= 0, '代码块在 ISR 里重装比较值');
    ok(codeInfo.text.indexOf('CCF0 = 0') >= 0, '代码块软件清 CCF0');
    await page.screenshot({ path: SHOT_LESSON });

    await page.evaluate(() => document.getElementById('lesson-code-copy').click());
    await sleep(150);
    const copied = await page.evaluate(() => ({
      text: window.__lessonCopied || '',
      label: document.getElementById('lesson-code-copy').textContent
    }));
    ok(copied.text.indexOf('CCAPM0 = 0x49') >= 0, '复制按钮把完整代码写进剪贴板');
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
      ccpOut: document.getElementById('ccp-out').textContent,
      ccpPin: document.getElementById('ccp-p0').textContent,
      ccpMode: document.getElementById('ccp-m0').textContent,
      ccpValue: document.getElementById('ccp-v0').textContent
    }));
    ok(run.ccpPin === 'P1.1' && run.ccpMode === '比较',
      'CCP 卡片显示 CCP0/P1.1 比较模式，实际 ' + JSON.stringify(run));
    ok(run.ccpOut === '运行' || run.ccpOut === 'CCF',
      'CCP 卡片显示运行/CCF，实际 ' + run.ccpOut);
    ok(/^0x[0-9A-F]{4}$/.test(run.ccpValue),
      'CCP0 比较值为 4 位十六进制，实际 ' + run.ccpValue);

    await openPage(page, 'ide');
    await sleep(350);
    const watchRows = await page.evaluate(() => Array.prototype.slice.call(document.querySelectorAll('#watch .w-row')).map(row => ({
      name: (row.querySelector('.w-name') || {}).textContent || '',
      val: (row.querySelector('.w-val') || {}).textContent || ''
    })));
    const watchTotal = watchRows.filter(r => r.name === 'total')[0];
    const watchTicks = watchRows.filter(r => r.name === 'ticks')[0];
    ok(!!watchTotal && !!watchTicks, '变量监视列出 total/ticks');
    ok(!!watchTotal && Number(watchTotal.val) >= 180 && Number(watchTotal.val) <= 260,
      '运行约 2 s 累计约 200 次 10 ms 中断，实际 ' + (watchTotal && watchTotal.val));
    ok(!!watchTicks && Number(watchTicks.val) >= 0 && Number(watchTicks.val) < 50,
      'ticks 保持在 0~49 的 500 ms 心跳循环，实际 ' + (watchTicks && watchTicks.val));

    await openPage(page, 'board');
    await page.evaluate(() => {
      const side = document.querySelector('.side');
      const card = document.getElementById('dev-ccp-card');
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
    await openLessonByTitle(page, 'PCA 16 位比较');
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
