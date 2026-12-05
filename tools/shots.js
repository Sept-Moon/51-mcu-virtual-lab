/* 生成 README 用的真实界面截图：直接用 Chrome 渲染本地构建产物 */
const puppeteer = require('puppeteer');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'screenshots');
const fileUrl = name => pathToFileURL(path.join(ROOT, name)).href;

async function setCode(page, code) {
  await page.evaluate(src => {
    const el = document.getElementById('code');
    el.value = src;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, code);
  await new Promise(r => setTimeout(r, 350));
}

async function run(page) {
  await page.evaluate(() => { const b = document.getElementById('btn-run'); if (b) b.click(); });
  await new Promise(r => setTimeout(r, 900));
}

const BLINK = [
  '#include <REGX52.H>',
  '',
  'void Delay(unsigned int n) {',
  '  while (n--) { }',
  '}',
  '',
  'void main() {',
  '  while (1) {',
  '    P2 = 0xFE;',
  '    Delay(80);',
  '    P2 = 0xFF;',
  '    Delay(80);',
  '  }',
  '}'
].join('\n');

const LED_ON = [
  '#include <REGX52.H>',
  '',
  'void main() {',
  '  P2 = 0xFE;',
  '  while (1) { }',
  '}'
].join('\n');

async function shot(browser, file, hash, width, height, dpr, out, after) {
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: dpr });
  await page.goto(fileUrl(file) + (hash || ''), { waitUntil: 'load' });
  await new Promise(r => setTimeout(r, 900));
  if (after) await after(page);
  await new Promise(r => setTimeout(r, 500));
  await page.screenshot({ path: path.join(OUT, out) });
  const size = fs.statSync(path.join(OUT, out)).size;
  console.log(`${out}  ${width}x${height}@${dpr}  ${(size / 1024).toFixed(0)} KB`);
  await page.close();
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ headless: 'new' });

  /* 1. 写代码页：首次打开的空白 main.c，能看到树 / 编辑器 / 编译输出 */
  await shot(browser, 'index.html', '#page=code', 1440, 900, 1, 'code.png');

  /* 2. 讲义页：按芯片分组的目录 + 搜索 PWM 的过滤结果 */
  await shot(browser, 'index.html', '#page=notes', 1440, 900, 1, 'lesson-nav.png', async p => {
    await p.evaluate(() => {
      const input = document.getElementById('lesson-search');
      input.value = 'PWM';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await new Promise(r => setTimeout(r, 300));
  });

  /* 2. 开发板页：点亮 D1 */
  await shot(browser, 'index.html', '#page=board', 1440, 900, 1, 'board.png', async p => {
    await setCode(p, LED_ON);
    await run(p);
  });

  /* 3. 引脚板：40 脚实物排布 */
  await shot(browser, 'index.html', '#page=board', 1440, 900, 1, 'pins.png', async p => {
    await p.evaluate(() => {
      const t = document.querySelector('#board-view-tabs [data-view="pin"]');
      if (t) t.click();
    });
    await new Promise(r => setTimeout(r, 1200));
    await setCode(p, LED_ON);
    await run(p);
  });

  /* 4. 时序图：P2 口上的方波 */
  await shot(browser, 'index.html', '#page=scope', 1440, 900, 1, 'scope.png', async p => {
    await setCode(p, BLINK);
    await run(p);
    await new Promise(r => setTimeout(r, 1400));
  });

  /* 5. 硬件实验室：电路实验台 */
  await shot(browser, 'hardware.html', '', 1440, 900, 1, 'hardware.png');

  /* 6. 移动端：开发板竖屏 */
  await shot(browser, 'index.html', '#page=board', 414, 896, 2, 'mobile.png', async p => {
    await setCode(p, LED_ON);
    await run(p);
  });

  await browser.close();
})().catch(e => { console.error('截图失败:', e); process.exit(1); });
