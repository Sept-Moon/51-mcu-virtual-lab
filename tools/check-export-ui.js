/* 2.2.0 STC15 导出 UI 验收：
   默认 STC89 仍显示 AT89C52 文案；切到 STC15 后确认框、导出快照和日志都变成 STC15。 */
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

async function openExport(page, label) {
  await page.click('#src-badge');
  await sleep(150);
  const wanted = label || '导出 C51 工程';
  const clicked = await page.evaluate((text) => {
    const b = Array.from(document.querySelectorAll('#src-menu button'))
      .find(x => x.textContent.indexOf(text) >= 0);
    if (!b) return false;
    b.click();
    return true;
  }, wanted);
  if (!clicked) throw new Error('找不到导出菜单：' + wanted);
  await sleep(200);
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
    await page.waitForSelector('#code', { timeout: 15000 });
    await sleep(500);

    await openExport(page);
    let msg = await page.$eval('#dlg-msg', el => el.textContent);
    ok(msg.indexOf('默认器件 AT89C52') >= 0, 'STC89 默认导出提示仍是 AT89C52');
    await page.click('#dlg-cancel');
    await sleep(200);

    await page.click('#chip-btn');
    await sleep(150);
    await page.click('#chip-menu .chip-opt[data-chip-id="stc15f2k60s2"]');
    await sleep(300);
    await page.click('#chip-new');
    await sleep(700);

    await page.evaluate(() => {
      const orig = window.C51ToolchainExport.build;
      window.__exportSnapshots = [];
      window.C51ToolchainExport.build = function (snapshot, kind) {
        window.__exportSnapshots.push({
          chipId: snapshot.chipId,
          chipName: snapshot.chipName,
          kind: kind
        });
        return orig(snapshot, kind);
      };
      HTMLAnchorElement.prototype.click = function () {};
    });

    await openExport(page);
    msg = await page.$eval('#dlg-msg', el => el.textContent);
    ok(msg.indexOf('STC15F2K60S2') >= 0, 'STC15 确认框显示目标器件');
    ok(msg.indexOf('目标 IDE 的器件支持包') >= 0, 'STC15 确认框提示安装器件包');
    ok(msg.indexOf('REGX52.H') >= 0, 'STC15 确认框提示兼容垫片');
    ok(msg.indexOf('默认器件 AT89C52') < 0, 'STC15 确认框不再显示旧的 AT89C52 默认文案');
    await page.click('#dlg-ok');
    await sleep(500);

    const result = await page.evaluate(() => ({
      snapshots: window.__exportSnapshots,
      log: document.getElementById('console').innerText
    }));
    ok(result.snapshots.length === 1, '导出确实调用了工程构建');
    const snap = result.snapshots[0];
    ok(snap.chipId === 'stc15f2k60s2', '导出快照 chipId 是 STC15，实际 ' + snap.chipId);
    ok(snap.chipName === 'STC15F2K60S2', '导出快照 chipName 是 STC15');
    ok(snap.kind === 'keil', '导出类型是 C51 工程');
    ok(result.log.indexOf('目标器件 STC15F2K60S2') >= 0, '成功日志显示 STC15 目标器件');
    ok(result.log.indexOf('STC15F2K60S2.H') >= 0, '成功日志提示 STC15F2K60S2.H');
    ok(result.log.indexOf('芯片头文件目录') >= 0, '成功日志提示芯片头文件目录');

    await openExport(page, '导出 SDCC 工程');
    msg = await page.$eval('#dlg-msg', el => el.textContent);
    ok(msg.indexOf('芯片头') >= 0, 'SDCC 确认框提示附带芯片头');
    ok(msg.indexOf('自动把 sfr / sbit / interrupt') >= 0, 'SDCC 确认框说明自动转换');
    ok(msg.indexOf('sfr16') >= 0 && msg.indexOf('扩展 RAM 宏') >= 0, 'SDCC 确认框说明 sfr16 与扩展 RAM 宏');
    ok(msg.indexOf('需要手动改') < 0, 'SDCC 确认框不再要求手动改关键字');
    await page.click('#dlg-ok');
    await sleep(500);
    const sdcc = await page.evaluate(() => ({
      snapshots: window.__exportSnapshots,
      log: document.getElementById('console').innerText
    }));
    ok(sdcc.snapshots.length === 2, 'SDCC 导出也调用了工程构建');
    ok(sdcc.snapshots[1].kind === 'sdcc', '第二次导出类型是 SDCC 工程');
    ok(sdcc.snapshots[1].chipId === 'stc15f2k60s2', 'SDCC 导出快照 chipId 是 STC15');
    ok(sdcc.log.indexOf('已自动转换 C51 关键字并附带芯片头') >= 0, 'SDCC 成功日志说明自动转换与芯片头');
    ok(sdcc.log.indexOf('需手动改') < 0, 'SDCC 成功日志不再要求手动改');

    await page.setViewport({ width: 390, height: 844 });
    await sleep(250);
    await openExport(page, '导出 SDCC 工程');
    const narrow = await page.evaluate(() => {
      const msg = document.getElementById('dlg-msg').getBoundingClientRect();
      const okBtn = document.getElementById('dlg-ok').getBoundingClientRect();
      return {
        scrollWidth: document.documentElement.scrollWidth,
        msgLeft: msg.left, msgRight: msg.right,
        okLeft: okBtn.left, okRight: okBtn.right
      };
    });
    ok(narrow.scrollWidth <= 391, '390 宽导出确认框无横向溢出，实际 ' + narrow.scrollWidth);
    ok(narrow.msgLeft >= 0 && narrow.msgRight <= 390, '390 宽确认文案在视口内');
    ok(narrow.okLeft >= 0 && narrow.okRight <= 390, '390 宽确定按钮可达');
    ok(!errors.length, '全程无页面错误' + (errors.length ? '：' + errors.join('; ') : ''));

    console.log('\nSTC15 导出 UI 验收：' + pass + ' 项全过');
  } finally {
    await browser.close();
  }
})().catch(e => {
  console.error(e.stack || String(e));
  process.exit(1);
});
