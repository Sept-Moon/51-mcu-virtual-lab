/* 2.2.0 讲义验收：16 位软件 PWM 例程在讲义页可见、可复制，并能直接在 STC15 板级测出周期/占空比。 */
const puppeteer = require('puppeteer');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const SHOT_LESSON = path.join(ROOT, 'docs', 'screenshots', 'stc15-softpwm-lesson.png');
const SHOT_RUN = path.join(ROOT, 'docs', 'screenshots', 'stc15-softpwm-lesson-run.png');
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
async function openLessonByTitle(page, needle) {
  await page.evaluate(() => {
    const b = document.querySelector('[data-page="notes"]') || document.querySelector('a[href="#page=notes"]');
    if (b) b.click();
  });
  await sleep(400);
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
    const lessonMeta = await openLessonByTitle(page, '16 位软件 PWM');
    await sleep(350);
    ok(lessonMeta.count >= 17, '讲义目录至少有 17 讲，实际 ' + lessonMeta.count);
    ok(lessonMeta.title.indexOf('16 位软件 PWM') >= 0,
      '按标题定位到 16 位软件 PWM，实际 ' + JSON.stringify(lessonMeta.title));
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
    ok(codeInfo.hidden === false, '讲义页显示软件 PWM 例程代码块');
    ok(codeInfo.copyHidden === false, '代码块有复制按钮');
    ok(codeInfo.file.indexOf('STC15F2K60S2') >= 0, '代码块标注 STC15F2K60S2，实际 ' + codeInfo.file);
    ok(codeInfo.text.indexOf('interrupt 7') >= 0, '代码块包含 PCA 中断 7');
    ok(codeInfo.text.indexOf('CCAPM0 = 0x4D') >= 0, '代码块包含 ECOM+MAT+TOG+ECCF');
    ok(codeInfo.text.indexOf('PWM_PERIOD 0x4000') >= 0, '代码块包含周期 0x4000');
    ok(codeInfo.text.indexOf('PWM_HIGH   0x1000') >= 0, '代码块包含高电平 0x1000');
    await page.screenshot({ path: SHOT_LESSON });

    await page.evaluate(() => document.getElementById('lesson-code-copy').click());
    await sleep(150);
    const copied = await page.evaluate(() => ({
      text: window.__lessonCopied || '',
      label: document.getElementById('lesson-code-copy').textContent
    }));
    ok(copied.text.indexOf('CCAPM0 = 0x4D') >= 0, '复制按钮把完整代码写进剪贴板');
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
    await sleep(1800);

    const run = await page.evaluate(() => ({
      out: document.getElementById('softpwm-out').textContent,
      ch: document.getElementById('softpwm-ch').textContent,
      pin: document.getElementById('softpwm-pin').textContent,
      period: document.getElementById('softpwm-period').textContent,
      duty: document.getElementById('softpwm-duty').textContent,
      hz: document.getElementById('softpwm-hz').textContent
    }));
    ok(run.out === '输出中' && run.ch === 'CCP0' && run.pin === 'P1.1',
      '16 位软件 PWM 卡片显示 CCP0/P1.1 输出中，实际 ' + JSON.stringify(run));
    ok(run.period === '周期 0x4000', '卡片实测周期 0x4000，实际 ' + run.period);
    ok(run.duty === '占空 25.0%', '卡片实测占空 25.0%，实际 ' + run.duty);
    ok(/183\.1 Hz/.test(run.hz), '卡片实测频率约 183.1Hz，实际 ' + run.hz);
    await page.evaluate(() => {
      const side = document.querySelector('.side');
      const card = document.getElementById('dev-softpwm-card');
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
    await openLessonByTitle(page, '16 位软件 PWM');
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
