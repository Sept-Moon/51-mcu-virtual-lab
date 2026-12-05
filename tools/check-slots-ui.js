/* 1.9.0 多工程槽位浏览器验收：
   89C52 流水灯存槽位 A，STC15 ADC 工程存槽位 B；
   来回切换芯片/源码不串，刷新恢复活动槽位，删除非当前槽位不影响工作区。 */
const puppeteer = require('puppeteer');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const SHOT = path.join(ROOT, 'docs', 'screenshots', 'project-slots.png');
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0;
function ok(cond, msg) {
  if (!cond) throw new Error('FAIL: ' + msg);
  pass++;
  console.log('PASS ' + msg);
}

async function openSlots(page) {
  await page.evaluate(() => document.getElementById('src-badge').click());
  await sleep(160);
  await page.evaluate(() => {
    const b = Array.from(document.querySelectorAll('#src-menu button'))
      .find(x => x.textContent.indexOf('工程槽位') >= 0);
    if (b) b.click();
  });
  await sleep(280);
}

function slotRows(page) {
  return page.evaluate(() => Array.from(document.querySelectorAll('#slot-list .slot-row')).map(r => {
    const b = r.querySelector('b');
    const meta = r.querySelector('.slot-main span');
    const btns = Array.from(r.querySelectorAll('button')).map(x => x.textContent);
    return {
      id: r.getAttribute('data-slot-id'),
      name: b ? b.textContent : '',
      meta: meta ? meta.textContent : '',
      current: r.classList.contains('on'),
      buttons: btns
    };
  }));
}

async function clickSlotButton(page, name, label) {
  await page.evaluate((slotName, text) => {
    const row = Array.from(document.querySelectorAll('#slot-list .slot-row'))
      .find(r => r.querySelector('b') && r.querySelector('b').textContent === slotName);
    if (!row) throw new Error('找不到槽位 ' + slotName);
    const btn = Array.from(row.querySelectorAll('button')).find(b => b.textContent === text);
    if (!btn) throw new Error('槽位 ' + slotName + ' 没有按钮 ' + text);
    btn.click();
  }, name, label);
  await sleep(900);
}

async function setCode(page, src) {
  await page.evaluate(code => {
    const el = document.getElementById('code');
    el.value = code;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, src);
  await sleep(450);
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

    await page.goto(URL + '#page=code', { waitUntil: 'load' });
    await sleep(900);

    const codeA = [
      '#include <REGX52.H>',
      'void main() {',
      '  P1 = 0xFE;',
      '  while (1) { }',
      '}'
    ].join('\n');
    await setCode(page, codeA);

    await openSlots(page);
    const empty = await page.evaluate(() => ({
      on: document.getElementById('dlg-slots').classList.contains('on'),
      empty: !!document.querySelector('#slot-list .slot-empty'),
      name: document.getElementById('slot-name').value
    }));
    ok(empty.on, '工程菜单能打开槽位弹窗');
    ok(empty.empty, '第一次打开显示空槽位提示');
    ok(empty.name.length > 0, '槽位名输入框有默认值：' + empty.name);

    await page.evaluate(() => {
      document.getElementById('slot-name').value = '流水灯 89C52';
    });
    await page.evaluate(() => document.getElementById('slot-new').click());
    await sleep(400);
    let rows = await slotRows(page);
    ok(rows.length === 1, '存入第一个槽位后列表有 1 行');
    ok(rows[0].name === '流水灯 89C52', '槽位名是「流水灯 89C52」');
    ok(rows[0].meta.indexOf('STC89C52RC') >= 0, '槽位标注芯片 STC89C52RC');
    ok(rows[0].current === true, '新存入的槽位标记为「当前」');

    await page.evaluate(() => document.getElementById('slot-close').click());
    await sleep(200);

    /* 新建 STC15 工程，写 ADC 代码，存第二个槽位 */
    await page.evaluate(() => document.getElementById('chip-btn').click());
    await sleep(200);
    await page.evaluate(() => document.querySelector('#chip-menu .chip-opt[data-chip-id="stc15f2k60s2"]').click());
    await sleep(360);
    await page.evaluate(() => document.getElementById('chip-new').click());
    await sleep(800);

    const codeB = [
      '#include <REGX52.H>',
      'void main() {',
      '  P1ASF = 0x01;',
      '  ADC_CONTR = 0x88;',
      '  while (1) { }',
      '}'
    ].join('\n');
    await setCode(page, codeB);

    await openSlots(page);
    await page.evaluate(() => {
      document.getElementById('slot-name').value = 'ADC 采样 STC15';
    });
    await page.evaluate(() => document.getElementById('slot-new').click());
    await sleep(400);
    rows = await slotRows(page);
    ok(rows.length === 2, '第二个槽位存入后列表有 2 行');
    const slotA = rows.find(r => r.name === '流水灯 89C52');
    const slotB = rows.find(r => r.name === 'ADC 采样 STC15');
    ok(!!slotA && !!slotB, '两个槽位名字都在');
    ok(slotA && slotA.current === false, '旧槽位不再是当前');
    ok(slotB && slotB.current === true, '新槽位是当前');
    ok(slotB && slotB.meta.indexOf('STC15F2K60S2') >= 0, '槽位 B 标 STC15F2K60S2');

    /* 切回 A：芯片和源码都要跟着回来 */
    await clickSlotButton(page, '流水灯 89C52', '切换');
    let state = await page.evaluate(() => ({
      chip: document.getElementById('chip-btn-label').textContent,
      code: document.getElementById('code').value,
      current: (document.querySelector('#slot-list .slot-row.on b') || {}).textContent
    }));
    ok(state.chip === 'STC89C52RC', '切回 A 后芯片是 STC89C52RC');
    ok(state.code.indexOf('P1 = 0xFE') >= 0 && state.code.indexOf('ADC_CONTR') < 0,
      '切回 A 后源码是流水灯，不带 B 的 ADC 代码');
    ok(state.current === '流水灯 89C52', 'A 重新变成当前槽位');

    await page.screenshot({ path: SHOT });
    console.log('SHOT ' + SHOT);

    /* 再切到 B */
    await clickSlotButton(page, 'ADC 采样 STC15', '切换');
    state = await page.evaluate(() => ({
      chip: document.getElementById('chip-btn-label').textContent,
      code: document.getElementById('code').value,
      current: (document.querySelector('#slot-list .slot-row.on b') || {}).textContent
    }));
    ok(state.chip === 'STC15F2K60S2', '切到 B 后芯片是 STC15F2K60S2');
    ok(state.code.indexOf('ADC_CONTR') >= 0, '切到 B 后源码带回 ADC 代码');
    ok(state.current === 'ADC 采样 STC15', 'B 变成当前槽位');

    /* 刷新：活动槽位要恢复 */
    await page.evaluate(() => document.getElementById('slot-close').click());
    await sleep(200);
    await page.reload({ waitUntil: 'load' });
    await sleep(1100);
    const reloaded = await page.evaluate(() => ({
      chip: document.getElementById('chip-btn-label').textContent,
      code: document.getElementById('code').value
    }));
    ok(reloaded.chip === 'STC15F2K60S2', '刷新后仍是 STC15 工程');
    ok(reloaded.code.indexOf('ADC_CONTR') >= 0, '刷新后源码仍在');
    await openSlots(page);
    const currentAfterReload = await page.evaluate(() =>
      (document.querySelector('#slot-list .slot-row.on b') || {}).textContent);
    ok(currentAfterReload === 'ADC 采样 STC15', '刷新后活动槽位仍是 B');

    /* 切回 A，删除非当前的 B，工作区不受影响 */
    await clickSlotButton(page, '流水灯 89C52', '切换');
    await clickSlotButton(page, 'ADC 采样 STC15', '删除');
    await page.evaluate(() => document.getElementById('dlg-ok').click());
    await sleep(500);
    rows = await slotRows(page);
    ok(rows.length === 1 && rows[0].name === '流水灯 89C52', '删除 B 后只剩 A');
    state = await page.evaluate(() => ({
      chip: document.getElementById('chip-btn-label').textContent,
      code: document.getElementById('code').value
    }));
    ok(state.chip === 'STC89C52RC', '删除 B 后当前工程仍是 89C52');
    ok(state.code.indexOf('P1 = 0xFE') >= 0, '删除 B 后当前源码没变');

    await page.evaluate(() => document.getElementById('slot-close').click());
    await sleep(200);

    /* 390 窄屏：弹窗和按钮都要在屏幕内 */
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await openSlots(page);
    const narrow = await page.evaluate(() => {
      const d = document.querySelector('#dlg-slots .dlg');
      const r = d.getBoundingClientRect();
      const btns = Array.from(d.querySelectorAll('button'));
      return {
        left: r.left,
        right: r.right,
        vw: window.innerWidth,
        overflow: d.scrollWidth - d.clientWidth,
        btnRight: Math.max.apply(null, btns.map(b => b.getBoundingClientRect().right))
      };
    });
    ok(narrow.left >= 0 && narrow.right <= narrow.vw + 0.5,
      '390 宽下槽位弹窗在屏幕内：' + Math.round(narrow.left) + '~' + Math.round(narrow.right));
    ok(narrow.overflow <= 1, '390 宽下槽位弹窗没有横向溢出：' + narrow.overflow);
    ok(narrow.btnRight <= narrow.vw + 0.5, '390 宽下按钮都在屏幕内');
    await page.evaluate(() => document.getElementById('slot-close').click());

    ok(errors.length === 0, '全程无页面错误' + (errors.length ? '：' + errors.join(' | ') : ''));
    console.log('\n多工程槽位验收：' + pass + ' 项全过');
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err.message || err); process.exit(1); });
