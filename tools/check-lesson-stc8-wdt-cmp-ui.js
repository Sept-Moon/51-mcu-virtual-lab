/* 2.3.14 讲义验收：第 31 讲（看门狗 + 片内 EEPROM）与第 32 讲（片内比较器）
   在讲义页可见、能一键载入判定；板级 L5 卡与 P4~P7 扩展口卡跟着跑起来的数据走。 */
const puppeteer = require('puppeteer');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const SHOT_LESSON = path.join(ROOT, 'docs', 'screenshots', 'stc8-lesson-31.png');
const SHOT_CMP = path.join(ROOT, 'docs', 'screenshots', 'stc8-lesson-32-run.png');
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
async function chooseChip(page, chipId) {
  await page.click('#chip-btn');
  await sleep(250);
  await page.click('#chip-menu .chip-opt[data-chip-id="' + chipId + '"]');
  await sleep(250);
  await page.click('#chip-new');
  await sleep(700);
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
async function runLesson(page, label) {
  await page.evaluate(() => document.getElementById('lesson-code-run').click());
  let v = null;
  for (let i = 0; i < 20; i++) {
    await sleep(300);
    v = await page.evaluate(() => {
      const box = document.getElementById('lesson-verdict');
      return { cls: box ? box.className : '', text: box ? box.textContent : '', hidden: !box || box.hidden };
    });
    if (/lesson-verdict (ok|warn)/.test(v.cls)) break;
  }
  ok(v.hidden === false, label + ' 载入后出现判定条');
  ok(/lesson-verdict ok/.test(v.cls), label + ' 判定为通过，实际 class=' + JSON.stringify(v.cls) + '，文案 ' + JSON.stringify(v.text));
  return v;
}
async function setAdc(page, ch, val) {
  await page.evaluate((c, v) => {
    const el = document.getElementById('adc-' + c);
    if (!el) return;
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, ch, val);
  await sleep(500);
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
      } catch (e) { /* 走页面降级 */ }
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
    await page.waitForSelector('#code', { timeout: 15000 });
    await sleep(600);
    await chooseChip(page, 'stc8a8k64s4a12');

    /* 第 31 讲 */
    const m31 = await openLessonByTitle(page, '看门狗喂狗');
    await sleep(400);
    ok(m31.count >= 32, '讲义目录至少 32 讲，实际 ' + m31.count);
    ok(m31.title.indexOf('看门狗喂狗') >= 0, '按标题定位到第 31 讲，实际 ' + JSON.stringify(m31.title));
    ok(m31.group === 'stc8a8k64s4a12', '第 31 讲落在 STC8 分组，实际 ' + JSON.stringify(m31.group));
    ok(m31.countText === m31.count + ' 讲', '讲义计数已同步，实际 ' + JSON.stringify(m31.countText));

    const c31 = await page.evaluate(() => {
      const code = document.getElementById('lesson-code');
      return {
        hidden: document.getElementById('lesson-code-wrap').hidden,
        text: code ? code.textContent : '',
        file: (document.getElementById('lesson-code-file') || {}).textContent || ''
      };
    });
    ok(c31.hidden === false, '讲义页显示第 31 讲代码块');
    ok(c31.file.indexOf('STC8A8K64S4A12') >= 0, '代码块标注 STC8A8K64S4A12，实际 ' + c31.file);
    ok(c31.text.indexOf('WDT_CONTR = 0x21') >= 0, '代码块用 0x21 开狗（不是网上常见的 0xC1）');
    ok(c31.text.indexOf('WDT_CONTR = 0x31') >= 0, '代码块用 0x31 喂狗');
    ok(c31.text.indexOf('IAP_TRIG = 0x5A') >= 0 && c31.text.indexOf('IAP_TRIG = 0xA5') >= 0,
      '代码块按 5A→A5 触发 IAP');
    await page.screenshot({ path: SHOT_LESSON });

    await page.evaluate(() => document.getElementById('lesson-code-copy').click());
    await sleep(150);
    const copied = await page.evaluate(() => ({
      text: window.__lessonCopied || '',
      label: document.getElementById('lesson-code-copy').textContent
    }));
    ok(copied.text.indexOf('WDT_CONTR = 0x21') >= 0, '复制按钮把完整代码写进剪贴板');
    ok(copied.label === '已复制', '复制成功后按钮显示「已复制」，实际 ' + JSON.stringify(copied.label));

    const v31 = await runLesson(page, '第 31 讲');
    ok(v31.text.indexOf('EEPROM 第 0 字节') >= 0 && v31.text.indexOf('WDT_FLAG') >= 0, '第 31 讲判定文案给出 EEPROM 与 WDT_FLAG 结论，实际 ' + JSON.stringify(v31.text));

    /* 板级：看门狗 / EEPROM 卡在跑，P4~P7 卡显示 40 脚封装的字节 */
    await openPage(page, 'board');
    await sleep(500);
    const board31 = await page.evaluate(() => ({
      l5hidden: document.getElementById('dev-l5-card').hidden,
      extHidden: document.getElementById('dev-extport-card').hidden,
      wdt: (document.getElementById('wdt-state') || {}).textContent || '',
      wdtNote: (document.getElementById('wdt-note') || {}).textContent || '',
      iap: (document.getElementById('iap-state') || {}).textContent || '',
      iapNote: (document.getElementById('iap-note') || {}).textContent || '',
      out: (document.getElementById('l5-out') || {}).textContent || '',
      p4: (document.getElementById('ext-p4') || {}).textContent || '',
      p4bits: (document.getElementById('ext-p4-bits') || {}).textContent || ''
    }));
    ok(board31.l5hidden === false, '板级显示 L5 外设卡（看门狗 · EEPROM · 比较器）');
    ok(board31.extHidden === false, 'STC8 板级显示 P4~P7 扩展口卡');
    ok(board31.wdt === '跑' && board31.wdtNote.indexOf('131 ms') >= 0, '看门狗卡显示运行中 · 131 ms 窗口，实际 ' + JSON.stringify(board31.wdt + ' / ' + board31.wdtNote));
    ok(board31.iap === '写' && /0x0000 ← (?!FF)[0-9A-F]{2}/.test(board31.iapNote),
      'EEPROM 卡显示最后一次写入 0x0000（非 FF，复位后继续累加），实际 ' + JSON.stringify(board31.iap + ' / ' + board31.iapNote));
    ok(board31.out === '运行', 'L5 状态胶囊显示运行，实际 ' + JSON.stringify(board31.out));
    ok(/^0x[0-9A-F]{2}$/.test(board31.p4), 'P4 以两位十六进制显示，实际 ' + JSON.stringify(board31.p4));
    ok(/^[01 ]{9}$/.test(board31.p4bits) && board31.p4bits.replace(/ /g, '').length === 8,
      'P4 位图是 8 位 0/1（中间留一个空格），实际 ' + JSON.stringify(board31.p4bits));

    /* 第 32 讲：比较器 */
    const m32 = await openLessonByTitle(page, '片内比较器');
    await sleep(400);
    ok(m32.title.indexOf('片内比较器') >= 0, '按标题定位到第 32 讲，实际 ' + JSON.stringify(m32.title));
    ok(m32.group === 'stc8a8k64s4a12', '第 32 讲落在 STC8 分组，实际 ' + JSON.stringify(m32.group));
    const c32 = await page.evaluate(() => document.getElementById('lesson-code').textContent);
    ok(c32.indexOf('CMPCR1 = 0x80 | 0x20 | 0x10 | 0x08 | 0x02') >= 0,
      '代码块把 CMPCR1 写成 0xBA（PIS=1 走 ADC 通道）');
    ok(c32.indexOf('P_SW2 |= 0x04') >= 0, '代码块用 P_SW2 把 CMPO 切到 P4.1');
    ok(c32.indexOf('interrupt 21') >= 0, '代码块用中断 21 处理比较器');

    const v32 = await runLesson(page, '第 32 讲');
    ok(v32.text.indexOf('LO') >= 0 || v32.text.indexOf('HI') >= 0,
      '第 32 讲判定文案给出比较结果，实际 ' + JSON.stringify(v32.text));

    await openPage(page, 'board');
    await sleep(400);
    await setAdc(page, 0, 4095);
    const hi = await page.evaluate(() => ({
      cmp: (document.getElementById('cmp-state') || {}).textContent || '',
      note: (document.getElementById('cmp-note') || {}).textContent || '',
      bits: (document.getElementById('ext-p4-bits') || {}).textContent || '',
      p4: (document.getElementById('ext-p4') || {}).textContent || ''
    }));
    ok(hi.bits.replace(/ /g, '').charAt(6) === '1', 'ADC 拉满后 P4.1 位图置 1，实际 ' + JSON.stringify(hi.bits));
    ok(hi.cmp === '1' && hi.note.indexOf('CMP+ 5.00V > CMP- 1.34V') >= 0,
      '比较器卡显示 CMPRES=1 且 CMP+ 5.00V > CMP- 1.34V，实际 ' + JSON.stringify(hi.cmp + ' / ' + hi.note));
    await page.screenshot({ path: SHOT_CMP });

    await setAdc(page, 0, 0);
    const lo = await page.evaluate(() => ({
      bits: (document.getElementById('ext-p4-bits') || {}).textContent || '',
      cmp: (document.getElementById('cmp-state') || {}).textContent || ''
    }));
    ok(lo.bits.replace(/ /g, '').charAt(6) === '0', 'ADC 拉回 0 后 P4.1 位图回到 0，实际 ' + JSON.stringify(lo.bits));
    ok(lo.cmp === '0', '比较器卡 CMPRES 回到 0，实际 ' + JSON.stringify(lo.cmp));

    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await page.goto(URL + '#page=board', { waitUntil: 'load' });
    await sleep(900);
    const mobile = await page.evaluate(() => ({
      extHidden: document.getElementById('dev-extport-card').hidden,
      docWidth: document.documentElement.scrollWidth,
      viewWidth: document.documentElement.clientWidth
    }));
    ok(mobile.extHidden === false, '390 宽下扩展口卡仍显示');
    ok(mobile.docWidth <= mobile.viewWidth + 1,
      '390 宽下页面不横向溢出（' + mobile.docWidth + '/' + mobile.viewWidth + '）');

    ok(errors.length === 0, '全程没有 JS 异常' + (errors.length ? '：' + errors.join(' | ') : ''));
    console.log('\n第 31/32 讲验收通过：' + pass + ' 项');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e.stack || e); process.exit(1); });



