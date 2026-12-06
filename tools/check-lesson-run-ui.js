/* 讲义例程闭环验收：30 讲「载入并运行」都能自动切芯、运行并给出判定。
   入门十五讲（第 1~15 讲，STC89C52RC）+ STC15 七讲（第 16~22 讲）+ STC12 七讲（第 23~29 讲）+ STC8 一讲（第 30 讲）。
   同时覆盖：例程之间一键直达、学生代码先确认、390 宽不溢出、无 JS 异常。 */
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

const CLASSIC = [
  { i: 0, name: '点亮第一个 LED', chip: 'stc89c52rc', want: ['判定通过', 'P2=0xFE'] },
  { i: 1, name: 'LED 闪烁', chip: 'stc89c52rc', want: ['判定通过', 'ms 一档'] },
  { i: 2, name: '流水灯', chip: 'stc89c52rc', want: ['判定通过', '种图案'] },
  { i: 3, name: '按键控制 LED', chip: 'stc89c52rc', want: ['判定通过', 'K1~K4'] },
  { i: 4, name: '流水灯 + 按键全亮', chip: 'stc89c52rc', want: ['判定通过', '8 个灯全亮'] },
  { i: 5, name: '按键计数', chip: 'stc89c52rc', want: ['判定通过', '按一次 K1', '0xFE'] },
  { i: 6, name: '数码管 1234', chip: 'stc89c52rc', want: ['判定通过', '1 2 3 4'] },
  { i: 7, name: 'LCD1602 两行', chip: 'stc89c52rc', want: ['判定通过', 'Hello 51!', 'STC89C52RC'] },
  { i: 8, name: '蜂鸣器', chip: 'stc89c52rc', want: ['判定通过', '方波翻转'] },
  { i: 9, name: '综合按键计数', chip: 'stc89c52rc', want: ['判定通过', '0000', '0001'] },
  { i: 10, name: '矩阵键盘', chip: 'stc89c52rc', want: ['判定通过', '键码 10'] },
  { i: 11, name: '定时器秒表', chip: 'stc89c52rc', want: ['判定通过', '数码管显示 00-0'] },
  { i: 12, name: '串口 Hello', chip: 'stc89c52rc', want: ['判定通过', 'Hello 51!', 'STC89C52RC'] },
  { i: 13, name: '外部中断 K3', chip: 'stc89c52rc', want: ['判定通过', 'cnt=2', '0xFD'] },
  { i: 14, name: '串口回显', chip: 'stc89c52rc', want: ['判定通过', 'Hi'] }
];
const STC15 = [
  { i: 15, want: ['R=0', '0x00'] },
  { i: 16, want: ['0x4000', '25.0%'] },
  { i: 17, want: ['P3.5', '周期约 0x'] },
  { i: 18, want: ['OK', 'DA'] },
  { i: 19, want: ['10 ms', '500 ms'] },
  { i: 20, want: ['WCOL', 'EF'] },
  { i: 21, want: ['DU', 'EU'] }
];
const STC12 = [
  { i: 22, name: 'STC12 ADC 8 档灯柱', want: ['判定通过', '0xE0', '0x80'] },
  { i: 23, name: 'STC12 PCA 9 位 PWM', want: ['判定通过', '9 位', '46875'] },
  { i: 24, name: 'STC12 UART2 + BRT', want: ['判定通过', '9615', '[A]', '[Z]'] },
  { i: 25, name: 'STC12 硬件 SPI 主机', want: ['判定通过', 'EF 40 18', '2 MB'] },
  { i: 26, name: 'STC12 LVD 中断 6', want: ['判定通过', 'LVD 1', 'LVD 2'] },
  { i: 27, name: 'STC12 PCA 真实捕获', want: ['判定通过', '捕获模式', '5000', '10000'] },
  { i: 28, name: 'STC12 时钟输出 + FE', want: ['判定通过', '2500 Hz', 'FE'] }
];
const STC8 = [
  { i: 29, name: 'STC8 SPI + 串口2', want: ['判定通过', 'EF 40 18', '[A]', 'P3.5'] }
];

async function openNotes(page) {
  await page.evaluate(() => {
    const b = document.querySelector('[data-page="notes"]');
    if (b) b.click();
  });
  await sleep(300);
}

async function pickLesson(page, i) {
  await page.evaluate(n => {
    const a = document.querySelectorAll('.lesson-btn');
    if (a[n]) a[n].click();
  }, i);
  await sleep(300);
}

async function readVerdict(page) {
  return page.evaluate(() => {
    const box = document.getElementById('lesson-verdict');
    return {
      hidden: box.hidden,
      cls: box.className,
      text: box.textContent,
      runText: document.getElementById('lesson-code-run').textContent,
      chip: document.getElementById('chip-select').value,
      file: document.getElementById('lesson-code-file').textContent
    };
  });
}

async function waitVerdict(page, ms) {
  const end = Date.now() + (ms || 8000);
  while (Date.now() < end) {
    const v = await readVerdict(page);
    if (!v.hidden && (v.cls.indexOf('ok') >= 0 || v.cls.indexOf('err') >= 0)) return v;
    await sleep(120);
  }
  return readVerdict(page);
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

    await page.goto(URL, { waitUntil: 'load' });
    await sleep(900);
    await openNotes(page);

    for (const c of CLASSIC) {
      await pickLesson(page, c.i);
      const meta = await readVerdict(page);
      ok(meta.file.indexOf('STC89C52RC') >= 0, c.name + '：代码块标注 STC89C52RC');
      await page.click('#lesson-code-run');
      const v = await waitVerdict(page);
      ok(v.cls.indexOf('ok') >= 0, c.name + '：判定通过（' + v.cls + '）' + (v.cls.indexOf('ok') < 0 ? '：' + v.text : ''));
      for (const w of c.want) ok(v.text.indexOf(w) >= 0, c.name + '：判定含「' + w + '」');
      ok(v.chip === c.chip, c.name + '：芯片是 ' + c.chip + '，实际 ' + v.chip);
    }

    for (const c of STC15) {
      await pickLesson(page, c.i);
      await page.click('#lesson-code-run');
      const v = await waitVerdict(page);
      ok(v.cls.indexOf('ok') >= 0, '第 ' + (c.i + 1) + ' 讲：判定通过（' + v.cls + '）' + (v.cls.indexOf('ok') < 0 ? '：' + v.text : ''));
      for (const w of c.want) ok(v.text.indexOf(w) >= 0, '第 ' + (c.i + 1) + ' 讲：判定含「' + w + '」');
      ok(v.chip === 'stc15f2k60s2', '第 ' + (c.i + 1) + ' 讲：芯片切到 STC15F2K60S2');
    }

    for (const c of STC12) {
      await pickLesson(page, c.i);
      const meta = await readVerdict(page);
      ok(meta.file.indexOf('STC12C5A60S2') >= 0, c.name + '：代码块标注 STC12C5A60S2');
      await page.click('#lesson-code-run');
      const v = await waitVerdict(page);
      ok(v.cls.indexOf('ok') >= 0, c.name + '：判定通过（' + v.cls + '）' + (v.cls.indexOf('ok') < 0 ? '：' + v.text : ''));
      for (const w of c.want) ok(v.text.indexOf(w) >= 0, c.name + '：判定含「' + w + '」');
      ok(v.chip === 'stc12c5a60s2', c.name + '：芯片切到 STC12C5A60S2，实际 ' + v.chip);
    }

    for (const c of STC8) {
      await pickLesson(page, c.i);
      const meta = await readVerdict(page);
      ok(meta.file.indexOf('STC8A8K64S4A12') >= 0, c.name + '：代码块标注 STC8A8K64S4A12');
      await page.click('#lesson-code-run');
      const v = await waitVerdict(page);
      ok(v.cls.indexOf('ok') >= 0, c.name + '：判定通过（' + v.cls + '）' + (v.cls.indexOf('ok') < 0 ? '：' + v.text : ''));
      for (const w of c.want) ok(v.text.indexOf(w) >= 0, c.name + '：判定含「' + w + '」');
      ok(v.chip === 'stc8a8k64s4a12', c.name + '：芯片切到 STC8A8K64S4A12，实际 ' + v.chip);
    }

    /* 从 STC15 例程切回入门课：编辑器里仍是例程原文，应该一键直达，不弹确认 */
    await pickLesson(page, 0);
    await page.click('#lesson-code-run');
    const back = await waitVerdict(page);
    ok(back.cls.indexOf('ok') >= 0, 'STC15 → 89C52 例程切换仍一键直达');

    /* 学生自己写过代码：先给覆盖提示，确认后才载入 */
    await page.evaluate(() => { const b = document.querySelector('[data-page="code"]'); if (b) b.click(); });
    await sleep(300);
    await page.evaluate(() => {
      const el = document.getElementById('code');
      el.value = 'void main(void) { while (1); }';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await sleep(400);
    await openNotes(page);
    await pickLesson(page, 0);
    await page.click('#lesson-code-run');
    await sleep(250);
    const warn = await readVerdict(page);
    ok(warn.cls.indexOf('warn') >= 0 && warn.runText === '确认载入', '学生代码：先提示会覆盖，按钮变「确认载入」');
    ok(warn.text.indexOf('快照') >= 0, '学生代码：提示当前工程会存进快照');
    await page.click('#lesson-code-run');
    const done = await waitVerdict(page);
    ok(done.cls.indexOf('ok') >= 0, '学生代码：确认后照常判定通过');

    /* 390 宽：长判定文案（秒表）和按钮不溢出 */
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await sleep(400);
    await pickLesson(page, 11);
    await page.click('#lesson-code-run');
    await waitVerdict(page);
    const mobile = await page.evaluate(() => {
      const run = document.getElementById('lesson-code-run').getBoundingClientRect();
      return {
        doc: document.documentElement.scrollWidth,
        view: document.documentElement.clientWidth,
        btnRight: run.right,
        btnW: run.width,
        btnH: run.height
      };
    });
    ok(mobile.btnW > 0 && mobile.btnH >= 20, '390 宽：载入按钮可点击（' + mobile.btnW + '×' + mobile.btnH + '）');
    ok(mobile.btnRight <= mobile.view + 1, '390 宽：按钮没被挤出屏幕');
    ok(mobile.doc <= mobile.view + 1, '390 宽：页面不横向溢出（' + mobile.doc + '/' + mobile.view + '）');

    /* 新增的 STC12 讲文案更长：同样在 390 宽下点一次，确认列表和判定都不撑破 */
    await pickLesson(page, 24);
    await page.click('#lesson-code-run');
    await waitVerdict(page);
    const mobile12 = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth,
      view: document.documentElement.clientWidth,
      chip: document.getElementById('chip-select').value
    }));
    ok(mobile12.doc <= mobile12.view + 1, '390 宽：STC12 第 25 讲不横向溢出（' + mobile12.doc + '/' + mobile12.view + '）');
    ok(mobile12.chip === 'stc12c5a60s2', '390 宽：STC12 第 25 讲芯片正确，实际 ' + mobile12.chip);

    ok(errors.length === 0, '全程没有 JS 异常' + (errors.length ? '：' + errors.join(' | ') : ''));
    console.log('\n全部通过（' + pass + ' 项）');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e.stack || e); process.exit(1); });
