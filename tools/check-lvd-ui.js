/* STC12 LVD 板级入口验收：
   切到 STC12 后，开发板出现低电压卡；注入事件置 LVDF=1，中断 6 的 ISR 能清回 0。 */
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
    await page.setViewport({ width: 1440, height: 940, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.goto(URL, { waitUntil: 'load' });
    await page.waitForSelector('#code', { timeout: 15000 });
    await sleep(500);

    await page.click('#chip-btn');
    await sleep(150);
    await page.click('#chip-menu .chip-opt[data-chip-id="stc12c5a60s2"]');
    await sleep(250);
    await page.click('#chip-new');
    await sleep(800);

    const code = [
      '#include <REGX52.H>',
      'volatile unsigned char cnt;',
      'void LVD_ISR(void) interrupt 6 {',
      '    cnt++;',
      '    LVDF = 0;',
      '}',
      'void main(void) {',
      '    PCON &= ~0x20;',
      '    ELVD = 1;',
      '    EA = 1;',
      '    while (1) {}',
      '}'
    ].join('\n');
    await page.evaluate(src => {
      const el = document.getElementById('code');
      el.value = src;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, code);
    await sleep(250);
    await page.evaluate(() => document.getElementById('btn-run').click());
    await sleep(700);
    await page.evaluate(() => document.querySelector('.nav-item[data-page="board"]').click());
    await sleep(600);

    const before = await page.evaluate(() => ({
      chip: document.getElementById('chip-select').value,
      hidden: document.getElementById('dev-lvd-card').hidden,
      out: document.getElementById('lvd-out').textContent,
      note: document.getElementById('lvd-note').textContent,
      status: document.getElementById('status').textContent
    }));
    ok(before.chip === 'stc12c5a60s2', '工程已切到 STC12');
    ok(before.status === '运行中', 'LVD 程序正在运行，实际 ' + before.status);
    ok(!before.hidden, 'STC12 显示 LVD 卡片');
    ok(before.out === 'LVDF 0', '程序清标志后 LVDF 0，实际 ' + before.out);
    ok(before.note.indexOf('ELVD=1') >= 0 && before.note.indexOf('EA=1') >= 0,
      '卡片显示 ELVD=1 / EA=1，实际 ' + before.note);

    const injected = await page.evaluate(() => {
      document.getElementById('btn-lvd').click();
      return {
        out: document.getElementById('lvd-out').textContent,
        log: document.getElementById('console').innerText
      };
    });
    ok(injected.out === 'LVDF 1', '点击注入后同步显示 LVDF 1，实际 ' + injected.out);
    ok(injected.log.indexOf('已注入一次低电压事件') >= 0, '控制台记录低电压注入');

    await sleep(500);
    const after = await page.evaluate(() => ({
      out: document.getElementById('lvd-out').textContent
    }));
    ok(after.out === 'LVDF 0', '中断 6 的 ISR 清 LVDF 后回到 0，实际 ' + after.out);

    await page.evaluate(() => document.getElementById('btn-lvd-clear').click());
    const clearLog = await page.evaluate(() => document.getElementById('console').innerText);
    ok(clearLog.indexOf('已手动清 PCON.LVDF') >= 0, '清 LVDF 按钮有日志');

    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await sleep(300);
    const narrow = await page.evaluate(() => {
      const card = document.getElementById('dev-lvd-card');
      const r = card.getBoundingClientRect();
      const buttons = Array.from(card.querySelectorAll('button')).map(b => {
        const br = b.getBoundingClientRect();
        return { text: b.textContent, left: br.left, right: br.right };
      });
      return { left: r.left, right: r.right, vw: window.innerWidth, buttons };
    });
    ok(narrow.left >= 0 && narrow.right <= narrow.vw, '390 宽下 LVD 卡片不横向溢出');
    ok(narrow.buttons.every(b => b.left >= 0 && b.right <= narrow.vw), '390 宽下两个按钮都在视口内');
    ok(!errors.length, '全程无页面错误' + (errors.length ? '：' + errors.join('; ') : ''));

    console.log('\nSTC12 LVD 板级验收：' + pass + ' 项全过');
  } finally {
    await browser.close();
  }
})().catch(e => {
  console.error(e.stack || String(e));
  process.exit(1);
});
