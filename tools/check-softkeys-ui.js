/* 手机软键盘工具条验收：390 宽下按钮显示、焦点/选区不丢、插入位置正确、
   「收起」能主动 blur、页面不横向溢出。 */
const puppeteer = require('puppeteer');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0;
function ok(cond, msg) {
  if (!cond) throw new Error('FAIL: ' + msg);
  pass++;
  console.log('PASS ' + msg);
}

(async () => {
  const browser = await puppeteer.launch({ headless: 'new' });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.goto(URL, { waitUntil: 'load' });
    await sleep(900);

    const bar = await page.evaluate(() => {
      const el = document.getElementById('softkeys');
      const cs = getComputedStyle(el);
      const btn = el.querySelector('button[data-soft="brace"]');
      const rect = btn.getBoundingClientRect();
      return {
        display: cs.display,
        btnW: rect.width,
        btnH: rect.height,
        hide: !!el.querySelector('button[data-soft="hide"]'),
        docW: document.documentElement.scrollWidth,
        viewW: document.documentElement.clientWidth
      };
    });
    ok(bar.display === 'flex', '390 宽下软键盘工具条显示');
    ok(bar.btnW >= 36 && bar.btnH >= 34, '软键触控尺寸 ' + bar.btnW + '×' + bar.btnH);
    ok(bar.hide, '有「收起」按钮');
    ok(bar.docW <= bar.viewW + 1, '页面不横向溢出（' + bar.docW + '/' + bar.viewW + '）');

    /* 焦点和选区：在 a|bc 处点 {}，应得到 a{}bc，光标停在花括号中间 */
    await page.evaluate(() => {
      const el = document.getElementById('code');
      el.value = 'abc';
      el.focus();
      el.selectionStart = el.selectionEnd = 1;
    });
    await page.click('#softkeys button[data-soft="brace"]');
    await sleep(120);
    const after = await page.evaluate(() => {
      const el = document.getElementById('code');
      return { v: el.value, s: el.selectionStart, e: el.selectionEnd, focus: document.activeElement === el };
    });
    ok(after.v === 'a{}bc', '插入花括号得到 a{}bc，实际 ' + JSON.stringify(after.v));
    ok(after.s === 2 && after.e === 2, '光标停在 {} 中间，实际 ' + after.s + '/' + after.e);
    ok(after.focus, '点按钮后编辑器仍保持焦点');

    /* 先失焦再点：回到上次记住的光标位置，而不是开头/结尾 */
    await page.evaluate(() => { document.getElementById('code').blur(); });
    await page.click('#softkeys button[data-soft="paren"]');
    await sleep(120);
    const re = await page.evaluate(() => {
      const el = document.getElementById('code');
      return { v: el.value, focus: document.activeElement === el };
    });
    ok(re.v === 'a{()}bc', '失焦后点 () 仍插在记住的光标处，实际 ' + JSON.stringify(re.v));
    ok(re.focus, '插入后重新聚焦编辑器');

    /* 收起按钮：主动 blur */
    await page.click('#softkeys button[data-soft="hide"]');
    await sleep(100);
    const hidden = await page.evaluate(() => document.activeElement !== document.getElementById('code'));
    ok(hidden, '「收起」让编辑器失焦（收起软键盘）');

    /* 方向键：从中间左移一格 */
    await page.evaluate(() => {
      const el = document.getElementById('code');
      el.focus();
      el.selectionStart = el.selectionEnd = 3;
    });
    await page.click('#softkeys button[data-soft="left"]');
    await sleep(80);
    const left = await page.evaluate(() => document.getElementById('code').selectionStart);
    ok(left === 2, '← 光标左移一格，实际 ' + left);

    ok(errors.length === 0, '无 JS 异常' + (errors.length ? '：' + errors.join(' | ') : ''));
    console.log('\n全部通过（' + pass + ' 项）');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e.stack || e); process.exit(1); });
