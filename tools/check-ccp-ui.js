/* 2.0.0 STC15 CCP 板级验收：
   捕获 / ECOM+MAT 比较 / P_SW1 三组引脚在真实页面里的读数。 */
const puppeteer = require('puppeteer');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const SHOT = path.join(ROOT, 'docs', 'screenshots', 'stc15-ccp-capture.png');
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0;
function ok(cond, msg) {
  if (!cond) throw new Error('FAIL: ' + msg);
  pass++;
  console.log('PASS ' + msg);
}

async function loadCode(page, src) {
  await page.evaluate(code => {
    const el = document.getElementById('code');
    el.value = code;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, src);
  await sleep(200);
  await page.evaluate(() => { const b = document.getElementById('btn-run'); if (b) b.click(); });
  await sleep(900);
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
    await sleep(300);

    /* 切到 STC15 并新建空白工程 */
    await page.click('#chip-btn');
    await sleep(160);
    await page.click('#chip-menu .chip-opt[data-chip-id="stc15f2k60s2"]');
    await sleep(320);
    await page.click('#chip-new');
    await sleep(600);

    const card = await page.evaluate(() => {
      const host = document.getElementById('dev-ccp-card');
      const allRows = host ? Array.from(host.querySelectorAll('.dev-ccp-row')) : [];
      const rows = allRows.filter(r => !r.hidden);
      return {
        exists: !!host,
        rows: rows.length,
        pins: rows.map(r => r.querySelector('b').textContent),
        head: host && host.querySelector('.dev-head b') ? host.querySelector('.dev-head b').textContent : '',
        modes: rows.map(r => r.querySelector('em') ? r.querySelector('em').textContent : '')
      };
    });
    ok(card.exists && card.rows === 3, 'CCP 卡有 3 行 CCP0/CCP1/CCP2');
    ok(card.pins.join(',') === 'P1.1,P1.0,P3.7', '默认 CCP 引脚为 P1.1/P1.0/P3.7');
    ok(/CCP 捕获 \/ 定时器/.test(card.head) && card.modes.length === 3, 'CCP 卡标题与三路模式列完整');

    /* 捕获：程序自己翻转 P1.1，产生下降沿和上升沿 */
    await loadCode(page, [
      '#include <REGX52.H>',
      'void main() {',
      '  P1 = 0xFF; CMOD = 0x00; CCAPM0 = 0x30;',
      '  CL = 0x34; CH = 0x12;',
      '  CR = 1;',
      '  while (1) {',
      '    P1_1 = 0; P1_1 = 1;',
      '    Delay(2);',
      '  }',
      '}'
    ].join('\n'));
    const cap = await page.evaluate(() => ({
      mode: document.getElementById('ccp-m0').textContent,
      value: document.getElementById('ccp-v0').textContent,
      out: document.getElementById('ccp-out').textContent,
      pwm: document.getElementById('pwm-v0').textContent
    }));
    ok(cap.mode === '捕获', 'CCAPM0=0x30 时板级显示捕获模式，实际 ' + cap.mode);
    ok(/^0x[0-9A-F]{4}$/.test(cap.value), '捕获值显示为 4 位十六进制，实际 ' + cap.value);
    ok(cap.out === 'CCF', '捕获后 CCF 状态可见，实际 ' + cap.out);
    ok(cap.pwm === '—', '捕获模式不误报 PWM 占空比');

    /* 截图：CCP 捕获卡在真实侧栏里 */
    await page.evaluate(() => {
      const side = document.querySelector('.side');
      const card = document.getElementById('dev-ccp-card');
      if (side && card) {
        const top = card.getBoundingClientRect().top - side.getBoundingClientRect().top + side.scrollTop;
        side.scrollTop = Math.max(0, top - 70);
      }
    });
    await sleep(250);
    await page.screenshot({ path: SHOT });

    /* 比较：0x0010 命中后板级显示比较值与 CCF */
    await loadCode(page, [
      '#include <REGX52.H>',
      'void main() {',
      '  CMOD = 0x00; CCAPM0 = 0x48;',
      '  CCAP0L = 0x10; CCAP0H = 0x00;',
      '  CL = 0x0D; CH = 0x00;',
      '  CR = 1;',
      '  while (1) { Delay(1); }',
      '}'
    ].join('\n'));
    const cmp = await page.evaluate(() => ({
      mode: document.getElementById('ccp-m0').textContent,
      value: document.getElementById('ccp-v0').textContent,
      out: document.getElementById('ccp-out').textContent
    }));
    ok(cmp.mode === '比较', 'ECOM+MAT 时板级显示比较模式，实际 ' + cmp.mode);
    ok(cmp.value === '0x0010', '比较值显示 CCAP0H:CCAP0L=0x0010，实际 ' + cmp.value);
    ok(cmp.out === 'CCF', '比较命中后 CCF 状态可见，实际 ' + cmp.out);

    /* P_SW1=01：PWM 与 CCP 卡同时切到 P3.5 */
    await loadCode(page, [
      '#include <REGX52.H>',
      'void main() {',
      '  P_SW1 = 0x10; CMOD = 0x00; CCAPM0 = 0x42;',
      '  CCAP0H = 0x80; CR = 1;',
      '  while (1) { Delay(1); }',
      '}'
    ].join('\n'));
    const g1 = await page.evaluate(() => ({
      pwmPin: document.getElementById('pwm-p0').textContent,
      ccpPin: document.getElementById('ccp-p0').textContent,
      pwmOut: document.getElementById('pwm-out').textContent,
      ccpMode: document.getElementById('ccp-m0').textContent
    }));
    ok(g1.pwmPin === 'P3.5' && g1.ccpPin === 'P3.5', 'P_SW1=01 时两张卡都显示 CCP0=P3.5');
    ok(g1.pwmOut === '输出中' && g1.ccpMode === 'PWM', 'P_SW1=01 后 PWM 正常输出');
    ok(g1.ccpPin === 'P3.5', 'P_SW1=01 的 CCP 卡引脚同步');

    /* P_SW1=11：无效组合，两张卡都应显示「无效」 */
    await loadCode(page, [
      '#include <REGX52.H>',
      'void main() {',
      '  P_SW1 = 0x30; CMOD = 0x00; CCAPM0 = 0x42;',
      '  CCAP0H = 0x80; CR = 1;',
      '  while (1) { Delay(1); }',
      '}'
    ].join('\n'));
    const bad = await page.evaluate(() => ({
      pwmPin: document.getElementById('pwm-p0').textContent,
      ccpPin: document.getElementById('ccp-p0').textContent,
      pwmOut: document.getElementById('pwm-out').textContent
    }));
    ok(bad.pwmPin === '无效' && bad.ccpPin === '无效', 'P_SW1=11 时两张卡都显示引脚无效');
    ok(bad.pwmOut === '停', 'P_SW1=11 时 PWM 停止输出');

    /* 波形源：不写翻转代码，只靠板级输入也要能捕获；通道/频率/开关同步。
       循环里必须有 Delay：空转不推进虚拟时间，板级事件也不会被调度。 */
    await loadCode(page, [
      '#include <REGX52.H>',
      'void main() {',
      '  P1 = 0xFF; CMOD = 0x00; CCAPM0 = 0x30;',
      '  CR = 1;',
      '  while (1) { Delay(1); }',
      '}'
    ].join('\n'));
    const sigOff = await page.evaluate(() => ({
      state: document.getElementById('pca-sig-state').textContent,
      note: document.getElementById('pca-sig-note').textContent
    }));
    ok(sigOff.state === '停' && sigOff.note.indexOf('未接波形源') >= 0,
      '波形源默认关闭，实际 ' + sigOff.state + ' / ' + sigOff.note);

    await page.evaluate(() => {
      const ch = document.getElementById('pca-sig-ch');
      ch.value = '0';
      ch.dispatchEvent(new Event('change', { bubbles: true }));
      const hz = document.getElementById('pca-sig-hz');
      hz.value = '100';
      hz.dispatchEvent(new Event('change', { bubbles: true }));
      const on = document.getElementById('pca-sig-on');
      on.checked = true;
      on.dispatchEvent(new Event('change', { bubbles: true }));
    });
    /* 等板级方波真正走到捕获边沿：低配机器上首次调度可能超过 180 ms */
    for (let i = 0; i < 30; i++) {
      await sleep(100);
      const ready = await page.evaluate(() => document.getElementById('ccp-out').textContent === 'CCF');
      if (ready) break;
    }
    const sigOn = await page.evaluate(() => ({
      state: document.getElementById('pca-sig-state').textContent,
      note: document.getElementById('pca-sig-note').textContent,
      mode: document.getElementById('ccp-m0').textContent,
      value: document.getElementById('ccp-v0').textContent,
      out: document.getElementById('ccp-out').textContent,
      status: document.getElementById('status').textContent
    }));
    ok(sigOn.state === '开' && sigOn.note.indexOf('P1.1') >= 0 && sigOn.note.indexOf('100 Hz') >= 0,
      '打开后显示 P1.1 · 100 Hz，实际 ' + sigOn.note);
    ok(sigOn.mode === '捕获' && /^0x[0-9A-F]{4}$/.test(sigOn.value) && sigOn.out === 'CCF',
      '只靠波形源也能捕获到边沿，实际 ' + sigOn.mode + ' ' + sigOn.value + ' ' + sigOn.out
        + ' / ' + sigOn.status + ' / ' + sigOn.note);

    await page.evaluate(() => {
      const ch = document.getElementById('pca-sig-ch');
      ch.value = '1';
      ch.dispatchEvent(new Event('change', { bubbles: true }));
      const hz = document.getElementById('pca-sig-hz');
      hz.value = '1000';
      hz.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await sleep(120);
    const sigCh1 = await page.evaluate(() => document.getElementById('pca-sig-note').textContent);
    ok(sigCh1.indexOf('P1.0') >= 0 && sigCh1.indexOf('1 kHz') >= 0,
      '通道切到 CCP1、频率切到 1 kHz 后提示同步，实际 ' + sigCh1);

    await page.evaluate(() => {
      const on = document.getElementById('pca-sig-on');
      on.checked = false;
      on.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await sleep(80);
    const sigBack = await page.evaluate(() => ({
      state: document.getElementById('pca-sig-state').textContent,
      note: document.getElementById('pca-sig-note').textContent
    }));
    ok(sigBack.state === '停' && sigBack.note.indexOf('未接波形源') >= 0,
      '关掉后恢复未接状态，实际 ' + sigBack.state + ' / ' + sigBack.note);

    /* 390 宽：新增 CCP 卡不能把页面撑出横向滚动 */
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await sleep(400);
    const narrow = await page.evaluate(() => {
      const doc = document.documentElement;
      const group = document.getElementById('dev-group-stc15');
      const cards = Array.from(group.querySelectorAll('.dev-card'));
      return {
        doc: [doc.scrollWidth, doc.clientWidth],
        cards: cards.map(c => {
          const r = c.getBoundingClientRect();
          return [Math.round(r.left), Math.round(r.right)];
        })
      };
    });
    ok(narrow.doc[0] <= narrow.doc[1], '390 宽下页面没有横向溢出：'
      + narrow.doc[0] + '/' + narrow.doc[1]);
    ok(narrow.cards.every(c => c[0] >= 0 && c[1] <= 390), '390 宽下 CCP 卡片仍在屏幕内');

    ok(errors.length === 0, '全程无页面错误' + (errors.length ? '：' + errors.join(' | ') : ''));
    console.log('\nSTC15 CCP 界面验收：' + pass + ' 项全过');
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err.message || err); process.exit(1); });
