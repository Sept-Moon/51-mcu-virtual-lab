/* 2.2.0 讲义验收：UART2 9 位帧偶校验例程在讲义页可见、可复制，并能在 STC15 板级区分合法帧和错误帧。 */
const puppeteer = require('puppeteer');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const SHOT_LESSON = path.join(ROOT, 'docs', 'screenshots', 'stc15-uart2-parity-lesson.png');
const SHOT_RUN = path.join(ROOT, 'docs', 'screenshots', 'stc15-uart2-parity-lesson-run.png');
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
async function sendUart2(page, text, bit8) {
  await page.evaluate(({ t, b }) => {
    const inp = document.getElementById('uart2-tx');
    const sel = document.getElementById('uart2-bit8');
    inp.value = t;
    sel.value = b;
    document.getElementById('btn-uart2-send').click();
  }, { t: text, b: bit8 });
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
    const lessonMeta = await openLessonByTitle(page, '奇偶校验');
    await sleep(350);
    ok(lessonMeta.count >= 22, '讲义目录至少有 22 讲，实际 ' + lessonMeta.count);
    ok(lessonMeta.title.indexOf('奇偶校验') >= 0,
      '按标题定位到 UART2 奇偶校验，实际 ' + JSON.stringify(lessonMeta.title));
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
    ok(codeInfo.hidden === false, '讲义页显示 UART2 奇偶校验例程代码块');
    ok(codeInfo.copyHidden === false, '代码块有复制按钮');
    ok(codeInfo.file.indexOf('STC15F2K60S2') >= 0, '代码块标注 STC15F2K60S2，实际 ' + codeInfo.file);
    ok(codeInfo.text.indexOf('S2CON = 0x90') >= 0, '代码块配置 9 位 + REN，SM2=0');
    ok(codeInfo.text.indexOf('Parity') >= 0, '代码块包含奇偶校验函数');
    ok(codeInfo.text.indexOf('p ^= (b & 0x01)') >= 0, '代码块逐位异或计算偶校验位');
    ok(codeInfo.text.indexOf('S2CON |= 0x08') >= 0, '代码块写 S2TB8');
    ok(codeInfo.text.indexOf('S2CON & 0x04') >= 0, '代码块读 S2RB8');
    ok(codeInfo.text.indexOf('S2CON &= ~0x01') >= 0, '代码块读走 S2BUF 后清 S2RI');
    await page.screenshot({ path: SHOT_LESSON });

    await page.evaluate(() => document.getElementById('lesson-code-copy').click());
    await sleep(150);
    const copied = await page.evaluate(() => ({
      text: window.__lessonCopied || '',
      label: document.getElementById('lesson-code-copy').textContent
    }));
    ok(copied.text.indexOf('S2CON = 0x90') >= 0, '复制按钮把完整代码写进剪贴板');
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

    const initial = await page.evaluate(() => ({
      log: document.getElementById('uart2-log').textContent,
      mode: document.getElementById('uart2-mode').textContent,
      baud: document.getElementById('uart2-baud').textContent
    }));
    ok(initial.log === 'R\n', '上电 UART2 输出 R，实际 ' + JSON.stringify(initial.log));
    ok(initial.mode.indexOf('9 位帧') >= 0 && initial.mode.indexOf('RB8=0') >= 0,
      'UART2 卡显示 9 位帧、RB8=0，实际 ' + JSON.stringify(initial.mode));
    ok(initial.baud.indexOf('11719') >= 0, 'UART2 卡显示 T2 约 11719 bps，实际 ' + JSON.stringify(initial.baud));

    await sendUart2(page, 'U', '0');
    const valid = await page.evaluate(() => ({
      log: document.getElementById('uart2-log').textContent,
      mode: document.getElementById('uart2-mode').textContent
    }));
    ok(valid.log.endsWith('DU\n'), '0x55 的偶校验位 0 通过，日志回 DU，实际 ' + JSON.stringify(valid.log));
    ok(valid.mode.indexOf('RB8=0') >= 0, '合法帧后 RB8=0，实际 ' + JSON.stringify(valid.mode));

    await sendUart2(page, 'U', '1');
    const bad = await page.evaluate(() => ({
      log: document.getElementById('uart2-log').textContent,
      mode: document.getElementById('uart2-mode').textContent
    }));
    ok(bad.log.endsWith('EU\n'), '0x55 的第 9 位翻成 1 后判错，日志回 EU，实际 ' + JSON.stringify(bad.log));
    ok(bad.mode.indexOf('RB8=1') >= 0, '错误帧后 RB8=1，实际 ' + JSON.stringify(bad.mode));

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
    ok(!!watch('okCount') && Number(watch('okCount').val) === 1,
      '变量监视 okCount=1，实际 ' + (watch('okCount') && watch('okCount').val));
    ok(!!watch('errCount') && Number(watch('errCount').val) === 1,
      '变量监视 errCount=1，实际 ' + (watch('errCount') && watch('errCount').val));

    await openPage(page, 'board');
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
    await openLessonByTitle(page, '奇偶校验');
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
