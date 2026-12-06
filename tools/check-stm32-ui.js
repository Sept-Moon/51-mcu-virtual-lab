/* STM32F103 独立预览面板浏览器验收：
   切芯菜单入口 -> 面板打开 -> 点灯示例 LED 翻转 -> 串口 Hello -> SysTick 计数
   -> 按键 -> 复位 -> 关闭，全程不改当前工程。 */
const puppeteer = require('puppeteer');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const PAGE_URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const SHOT = path.join(ROOT, 'docs', 'screenshots', 'stm32-preview.png');
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0;
function ok(cond, msg) {
  if (!cond) throw new Error('FAIL: ' + msg);
  pass++;
  console.log('PASS ' + msg);
}

async function armState(page) {
  return page.evaluate(() => {
    const el = id => document.getElementById(id);
    return {
      open: !!document.querySelector('#dlg-arm.on'),
      cycles: Number((el('arm-cycles').textContent || '0').replace(/,/g, '')),
      irq: Number((el('arm-irq').textContent || '0').replace(/,/g, '')),
      led: el('arm-led').classList.contains('on'),
      ledText: el('arm-led-state').textContent,
      state: el('arm-state').textContent,
      log: el('arm-log').textContent,
      clock: el('arm-clk').textContent,
      baud: el('arm-baud').textContent,
      key: el('arm-key-state').textContent
    };
  });
}

(async () => {
  const browser = await puppeteer.launch({ headless: 'new' });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 960, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => {
      if (m.type() !== 'error') return;
      const t = m.text();
      if (t.indexOf('manifest.webmanifest') >= 0 || t.indexOf('ERR_FAILED') >= 0) return;
      errors.push('console: ' + t);
    });

    await page.goto(PAGE_URL, { waitUntil: 'load' });
    await sleep(900);

    const before = await page.evaluate(() => {
      const projects = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.indexOf('c51lab.project.v1.') !== 0) continue;
        projects[k] = localStorage.getItem(k);
      }
      return { chip: document.getElementById('chip-btn-label').textContent, projects: projects };
    });

    await page.evaluate(() => document.getElementById('chip-btn').click());
    await sleep(220);
    const hasEntry = await page.evaluate(() => !!document.querySelector('#chip-menu [data-arm-preview]'));
    ok(hasEntry, '切芯菜单里有 STM32F103C8T6 预览入口');

    await page.evaluate(() => document.querySelector('#chip-menu [data-arm-preview]').click());
    await sleep(500);
    let st = await armState(page);
    ok(st.open, '预览面板已打开');
    ok(st.state === '运行中', '打开后点灯示例自动运行');
    ok(errors.length === 0, '无脚本错误：' + errors.join(' | '));

    /* 等几个虚拟周期，确认周期在走、LED 至少亮过一次 */
    let sawLedOn = st.led;
    let sawLedOff = !st.led;
    const startCycles = st.cycles;
    for (let i = 0; i < 30; i++) {
      await sleep(160);
      st = await armState(page);
      if (st.led) sawLedOn = true; else sawLedOff = true;
      if (sawLedOn && sawLedOff && st.cycles > startCycles + 1000) break;
    }
    ok(st.cycles > startCycles + 1000, '点灯示例在推进内核周期，当前 ' + st.cycles);
    ok(sawLedOn && sawLedOff, 'LED 状态随 PC13 翻转（亮与灭都出现过）');
    ok(st.clock.indexOf('MHz') > 0, '系统时钟读数可见：' + st.clock);
    const geom = await page.evaluate(() => {
      const d = document.querySelector('#dlg-arm .dlg');
      const stats = document.querySelector('#dlg-arm .arm-stats');
      return { w: d.getBoundingClientRect().width, stats: stats.getBoundingClientRect().width };
    });
    ok(geom.w > 760, '面板宽度正常：' + Math.round(geom.w) + 'px');
    ok(geom.stats > 380, '状态区宽度正常：' + Math.round(geom.stats) + 'px');
    ok(st.clock.indexOf('72') === 0, '示例固件把 SYSCLK 配到 72 MHz，读数为 ' + st.clock);

    /* 串口示例 */
    await page.evaluate(() => document.querySelector('[data-arm-demo="hello"]').click());
    await sleep(900);
    st = await armState(page);
    ok(st.log.indexOf('Hello STM32') >= 0, '串口示例输出 Hello STM32');
    ok(st.baud.indexOf('8N1') > 0, 'USART1 波特率读数可见：' + st.baud);

    /* SysTick 示例 */
    await page.evaluate(() => document.querySelector('[data-arm-demo="systick"]').click());
    await sleep(1400);
    st = await armState(page);
    ok(st.irq > 0, 'SysTick 示例产生中断，计数 ' + st.irq);
    await page.screenshot({ path: SHOT });
    console.log('截图：' + SHOT);

    /* 按键：按下与松开 */
    const key = await page.$('#arm-key');
    const box = await key.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await sleep(150);
    st = await armState(page);
    ok(st.key === '按下', 'PA0 按键按下时状态为「按下」');
    await page.mouse.up();
    await sleep(150);
    st = await armState(page);
    ok(st.key === '未按下', '松开后状态回到「未按下」');

    /* 复位：周期归零并暂停 */
    await page.evaluate(() => document.getElementById('arm-reset').click());
    await sleep(300);
    st = await armState(page);
    ok(st.cycles < 5000, '复位后内核周期回到起点，当前 ' + st.cycles);
    ok(st.state === '已暂停', '复位后停在暂停状态');

    await page.evaluate(() => document.getElementById('arm-close').click());
    await sleep(250);
    st = await armState(page);
    ok(!st.open, '面板已关闭');

    const after = await page.evaluate(() => {
      const projects = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.indexOf('c51lab.project.v1.') !== 0) continue;
        projects[k] = localStorage.getItem(k);
      }
      return { chip: document.getElementById('chip-btn-label').textContent, projects: projects };
    });
    ok(after.chip === before.chip, '当前工程芯片未被改动：' + after.chip);
    ok(JSON.stringify(after.projects) === JSON.stringify(before.projects), '工程存储未被写入');
    ok(errors.length === 0, '全程无脚本错误');

    console.log('\nSTM32 预览面板：' + pass + ' 项通过');
  } finally {
    await browser.close();
  }
})().catch(e => {
  console.error(e.message || e);
  process.exit(1);
});