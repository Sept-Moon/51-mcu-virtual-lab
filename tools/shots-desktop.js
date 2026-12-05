/* 用真实 Electron 窗口重拍 README 的桌面版截图（含自绘标题栏） */
const path = require('path');
const fs = require('fs');
const { launchDesktop, wait } = require('./desktop-harness');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'screenshots');

const LED_ON = [
  '#include <REGX52.H>',
  '',
  'void main() {',
  '  P2 = 0xFE;',
  '  while (1) { }',
  '}'
].join('\n');

async function setCode(page, code) {
  await page.evaluate(src => {
    const el = document.getElementById('code');
    el.value = src;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, code);
  await wait(350);
}

async function run(page) {
  await page.evaluate(() => {
    const button = document.getElementById('btn-run');
    if (button) button.click();
  });
  await wait(900);
}

async function go(page, name) {
  await page.evaluate(target => {
    const button = document.querySelector('.nav-item[data-page="' + target + '"]');
    if (button) button.click();
  }, name);
  await wait(900);
}

async function shot(page, name) {
  const file = path.join(OUT, name);
  await page.screenshot({ path: file });
  const size = fs.statSync(file).size;
  console.log(name + '  ' + (size / 1024).toFixed(0) + ' KB');
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  let app;
  try {
    app = await launchDesktop({ width: 1440, height: 900, settleMs: 1200 });
    const page = app.page;

    await shot(page, 'desktop-code.png');

    await setCode(page, LED_ON);
    await run(page);
    await go(page, 'board');
    await shot(page, 'desktop-board.png');

    await go(page, 'circuit');
    await wait(1200);
    await shot(page, 'desktop-hardware.png');

    await page.click('#dt-menu-btn');
    await page.waitForSelector('#desktop-menu:not([hidden])');
    await wait(250);
    await shot(page, 'desktop-menu.png');

    console.log('\n桌面截图已更新到 docs/screenshots/');
  } catch (e) {
    console.error('桌面截图失败：' + (e && e.stack ? e.stack : e));
    process.exitCode = 1;
  } finally {
    if (app) await app.stop();
  }
})();
