/* 1.9.0 STC15 片内 ADC / PWM 的浏览器验收：
   滑杆 -> ADC 转换 -> 用户程序算占空比 -> 板载器件卡读数，整条链走一遍。 */
const puppeteer = require('puppeteer');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const SHOT = path.join(ROOT, 'docs', 'screenshots', 'stc15-adc-pwm.png');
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
    page.on('console', m => {
      if (m.type() !== 'error') return;
      const t = m.text();
      if (t.indexOf('manifest.webmanifest') >= 0 || t.indexOf('ERR_FAILED') >= 0) return;
      errors.push('console: ' + t);
    });

    await page.goto(URL + '#page=board', { waitUntil: 'load' });
    await sleep(900);
    await page.evaluate(() => {
      const b = document.querySelector('[data-page="board"]') || document.querySelector('a[href="#page=board"]');
      if (b) b.click();
    });
    await sleep(400);

    const before = await page.evaluate(() => {
      const g = document.getElementById('dev-group-stc15');
      return { exists: !!g, hidden: g ? g.hidden : null };
    });
    ok(before.exists && before.hidden === true, '89C52 下 STC15 片内分组默认收起');

    /* 切到 STC15：自绘菜单 -> 新建空白工程 */
    await page.click('#chip-btn');
    await sleep(160);
    await page.click('#chip-menu .chip-opt[data-chip-id="stc15f2k60s2"]');
    await sleep(320);
    await page.click('#chip-new');
    await sleep(600);

    const after = await page.evaluate(() => {
      const g = document.getElementById('dev-group-stc15');
      const rows = Array.from(document.querySelectorAll('#dev-group-stc15 .dev-adc-grid .dev-range')).filter(r => !r.hidden);
      return {
        hidden: g.hidden,
        chips: document.querySelectorAll('#chip-menu .chip-opt').length,
        sliders: rows.length,
        pwmRows: Array.from(document.querySelectorAll('#dev-group-stc15 .dev-pwm-row'))
          .filter(r => !r.hidden).length,
        labels: rows.map(e => e.querySelector('span').textContent),
        pwmOut: document.getElementById('pwm-out').textContent
      };
    });
    ok(after.hidden === false, '切到 STC15 后分组展开');
    ok(after.sliders === 8, '8 路 ADC 滑杆都在，实际 ' + after.sliders);
    ok(after.labels.join(',') === 'P1.0,P1.1,P1.2,P1.3,P1.4,P1.5,P1.6,P1.7',
      '滑杆标签按 P1.0~P1.7 排列：' + after.labels.join(','));
    ok(after.pwmRows === 3, 'PWM 有 CCP0/CCP1/CCP2 三行');
    ok(after.pwmOut === '停', '未跑程序时 PWM 状态是「停」');

    /* 把 P1.2 拧到 683，再跑一段「ADC 采样 -> 算占空比 -> CCAP0H」的程序 */
    await page.evaluate(() => {
      const el = document.getElementById('adc-2');
      el.value = '683';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await sleep(150);

    const code = [
      '#include <REGX52.H>',
      'void main() {',
      '  unsigned int v;',
      '  P1ASF = 0x04;',
      '  CMOD = 0x00;',
      '  CCAPM0 = 0x42;',
      '  CCAP0L = 0x00; CCAP0H = 0x00;',
      '  CR = 1;',
      '  while (1) {',
      '    ADC_CONTR = 0x8A;',
      '    while (!(ADC_CONTR & 0x10));',
      '    ADC_CONTR &= ~0x10;',
      '    v = (ADC_RES << 2) | (ADC_RESL & 0x03);',
      '    CCAP0H = 255 - (v >> 2);',
      '    Delay(2);',
      '  }',
      '}'
    ].join('\n');
    await page.evaluate(src => {
      const el = document.getElementById('code');
      el.value = src;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, code);
    await sleep(400);
    await page.evaluate(() => { const b = document.getElementById('btn-run'); if (b) b.click(); });
    await sleep(1200);

    const live = await page.evaluate(() => ({
      v0: document.getElementById('pwm-v0').textContent,
      m0: document.getElementById('pwm-m0').style.width,
      out: document.getElementById('pwm-out').textContent,
      adc2: document.getElementById('adc-2-v').textContent
    }));
    ok(live.adc2 === '683', 'P1.2 滑杆读数 683，实际 ' + live.adc2);
    ok(live.out === '输出中', '程序跑起来后 PWM 状态变成「输出中」，实际 ' + live.out);
    /* 683 -> 170 -> CCAP0H=85 -> (256-85)/256 = 66.796% */
    ok(live.v0 === '66.8%', 'PWM 占空比读数 66.8%，实际 ' + live.v0);
    ok(live.m0 === '66.8%', '占空比条宽度同步到 66.8%，实际 ' + live.m0);

    await page.screenshot({ path: SHOT });

    /* 切回 89C52，分组应重新收起 */
    await page.click('#chip-btn');
    await sleep(160);
    await page.click('#chip-menu .chip-opt[data-chip-id="stc89c52rc"]');
    await sleep(320);
    await page.click('#chip-new');
    await sleep(600);
    const back = await page.evaluate(() => document.getElementById('dev-group-stc15').hidden);
    ok(back === true, '切回 89C52 后分组重新收起');

    ok(errors.length === 0, '全程无页面错误' + (errors.length ? '：' + errors.join(' | ') : ''));
    console.log('\nSTC15 ADC/PWM 界面验收：' + pass + ' 项全过');
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err.message || err); process.exit(1); });
