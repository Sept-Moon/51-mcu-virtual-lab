/* 主界面 STM32 板浏览器验收（2.3.22 起替代旧的「试玩面板」验收）：
   切芯 → 开发板整块换掉 → IDE 跟着换 → 跑示例 → 引脚板降级 → 编译提示 → 切回 8051；
   同时断言「试玩 / M3 预览」那套入口和面板已经不存在，切芯后不会弹任何浮层。 */
const puppeteer = require('puppeteer');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const PAGE_URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0;
const fails = [];
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('PASS  ' + name); return; }
  fails.push(name);
  console.log('FAIL  ' + name + (extra ? '  → ' + extra : ''));
}

/* 下拉换芯 → 对话框选「新建空白工程」 */
async function switchChipBySelect(page, id) {
  await page.evaluate((chip) => {
    const sel = document.getElementById('chip-select');
    sel.value = chip;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }, id);
  await sleep(350);
  await page.evaluate(() => document.getElementById('chip-new').click());
  await sleep(700);
}

/* 自绘菜单换芯：点菜单项 → 同样走对话框 */
async function switchChipByMenu(page, id) {
  await page.evaluate(() => document.getElementById('chip-btn').click());
  await sleep(200);
  await page.evaluate((chip) => {
    document.querySelector('#chip-menu [data-chip-id="' + chip + '"]').click();
  }, id);
  await sleep(350);
  await page.evaluate(() => document.getElementById('chip-new').click());
  await sleep(700);
}

async function overlays(page) {
  return page.evaluate(() => Array.prototype.slice.call(document.querySelectorAll('.dlg-mask.on, #chip-preview:not([hidden])'))
    .map(el => el.id || el.className));
}

(async () => {
  const browser = await puppeteer.launch({ headless: 'new' });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    /* file:// 打开时浏览器自带的 manifest 抓取报错，与本项目无关 */
    if (/webmanifest|ERR_FAILED|manifest/i.test(t)) return;
    errors.push('console: ' + t);
  });
  await page.goto(PAGE_URL, { waitUntil: 'load' });
  await sleep(700);

  /* 1. 初始：8051 板 */
  let s = await page.evaluate(() => ({
    legacy: !document.getElementById('board').hidden,
    arm: !document.getElementById('board-arm').hidden,
    label: document.getElementById('chip-btn-label').textContent,
    menuItems: document.querySelectorAll('#chip-menu .chip-opt').length,
    playEntry: !!document.querySelector('#chip-menu [data-arm-preview]'),
    dlgArm: !!document.getElementById('dlg-arm'),
    previewBox: !!document.getElementById('chip-preview'),
    previewLink: !!document.getElementById('chip-preview-link'),
    menuText: document.getElementById('chip-menu').textContent
  }));
  ok(s.legacy && !s.arm, '初始显示 8051 板，STM32 板隐藏', JSON.stringify(s));
  ok(s.menuItems === 5, '切芯菜单 5 项，全是正式芯片', String(s.menuItems));
  ok(!s.playEntry && !/试玩/.test(s.menuText), '菜单里没有「试玩 STM32 板」入口', s.menuText.slice(0, 80));
  ok(!s.dlgArm && !s.previewBox && !s.previewLink, '「M3 预览」面板与只读试用盒都不在页面里');

  /* 2. 下拉切到 STM32：整块板换掉，IDE 跟着换 */
  await switchChipBySelect(page, 'stm32f103c8');
  s = await page.evaluate(() => ({
    legacyHidden: document.getElementById('board').hidden,
    armVisible: !document.getElementById('board-arm').hidden,
    pins: document.getElementById('ba-pins').children.length,
    gpio: document.querySelectorAll('#ba-pins [data-pin]').length,
    fixed: document.querySelectorAll('#ba-pins .ba-pad-cell.fixed').length,
    grads: document.querySelectorAll('#board-arm linearGradient, #board-arm radialGradient').length,
    caps: document.querySelectorAll('#board-arm [fill="#e9edf0"]').length,
    dots: document.querySelectorAll('#board-arm [fill="#b5573a"]').length,
    segs: document.querySelectorAll('#board-arm [fill="#5c6057"] polygon').length,
    bounce: document.getElementById('btn-bounce').hidden,
    run: !document.getElementById('ba-run').hidden,
    load: !document.getElementById('ba-load').hidden,
    exp: !document.getElementById('ba-export').hidden,
    note: getComputedStyle(document.getElementById('board-arm-note')).display !== 'none',
    devGroup: getComputedStyle(document.querySelector('.dev-body .dev-group')).display,
    label: document.getElementById('chip-btn-label').textContent,
    h2: document.querySelector('#board-card .panel-h h2').textContent,
    code: document.getElementById('code').value.slice(0, 80),
    overlays: Array.prototype.slice.call(document.querySelectorAll('.dlg-mask.on')).map(el => el.id)
  }));
  ok(s.legacyHidden && s.armVisible, '开发板整块换成 STM32 完整开发板', JSON.stringify(s).slice(0, 120));
  ok(s.pins === 45 && s.gpio === 33 && s.fixed === 12,
    '实物板 45 个焊盘：33 个 GPIO 可点 + 12 个电源/复位/BOOT 固定盘（SWD 是固定排针）',
    JSON.stringify({ pins: s.pins, gpio: s.gpio, fixed: s.fixed }));
  ok(s.bounce && s.run && s.load && s.exp, '标题栏动作换成 STM32 的四个', JSON.stringify(s).slice(0, 120));
  ok(s.note && s.devGroup === 'none', '侧栏器件换成 STM32 说明', JSON.stringify({ note: s.note, devGroup: s.devGroup }));
  ok(s.label === 'STM32F103C8T6', '芯片按钮显示 STM32F103C8T6', s.label);
  ok(/STM32F103C8T6/.test(s.code), '新建工程带 STM32 骨架 main.c', s.code);
  ok(/STM32/.test(s.h2), '卡片标题标明 STM32', s.h2);
  ok(s.grads === 0, '板卡不含任何渐变（纯色阻焊与焊盘）', String(s.grads));
  ok(s.caps === 20 && s.dots === 20,
    '按键沿用 C51 板造型：16 矩阵键 + 4 独立键都是白帽红点',
    JSON.stringify({ caps: s.caps, dots: s.dots }));
  ok(s.segs === 56, '8 位数码管沿用 C51 板的七段笔画（8×7）', String(s.segs));
  ok(s.overlays.length === 0, '切芯后没有留下任何弹层', JSON.stringify(s.overlays));

  /* 2b. 悬停热区：STM32 板与 8051 板共用同一个四角取景框 */
  const hotAt = await page.evaluate(() => {
    const art = document.querySelector('#board-arm .ba-art');
    const r = art.getBoundingClientRect();
    const vb = art.viewBox.baseVal;
    return { x: r.x + 588 * r.width / vb.width, y: r.y + 555 * r.height / vb.height };
  });
  await page.mouse.move(hotAt.x, hotAt.y);
  await sleep(700);
  const hot = await page.evaluate(() => {
    const el = document.getElementById('reticle');
    const r = el.getBoundingClientRect();
    return {
      ready: el.classList.contains('ready'),
      w: Math.round(r.width),
      h: Math.round(r.height),
      label: document.getElementById('reticle-label').textContent,
      tipHidden: document.getElementById('board-tip').hidden,
      tip: document.getElementById('board-tip').textContent.slice(0, 12)
    };
  });
  ok(hot.ready && hot.w > 60 && hot.h > 60 && /矩阵键盘/.test(hot.label) && !hot.tipHidden,
    'STM32 板悬停元件也有四角取景框与说明条', JSON.stringify(hot));

  /* 2c. 20 个按键都能按：16 矩阵 + 4 独立，按下去内核与键面都要跟着变 */
  s = await page.evaluate(() => ({
    keys: document.querySelectorAll('#ba-keys .ba-kcell').length,
    label: document.getElementById('ba-key-state').textContent,
    matrixTip: (document.querySelector('#ba-keys [data-key="M23"]') || {}).title || ''
  }));
  ok(s.keys === 20 && /未按下/.test(s.label), '板上 20 个按键都有点击区（16 矩阵 + 4 独立）',
    JSON.stringify({ keys: s.keys, label: s.label }));
  ok(/键码 12/.test(s.matrixTip), '矩阵键面标出键码与行列引脚', s.matrixTip);

  /* 悬停单只键面：取景框贴住这一键（宽度只有一格 30 多大，不是整块键盘） */
  const hovAt = await page.evaluate(() => {
    const el = document.querySelector('#ba-keys [data-key="M00"]');
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.mouse.move(hovAt.x, hovAt.y);
  await sleep(800);
  const hov = await page.evaluate(() => {
    const el = document.getElementById('reticle');
    const r = el.getBoundingClientRect();
    return {
      ready: el.classList.contains('ready'),
      w: Math.round(r.width),
      h: Math.round(r.height),
      label: document.getElementById('reticle-label').textContent
    };
  });
  ok(hov.ready && hov.w > 20 && hov.w < 70 && hov.h > 20 && hov.h < 80 && /第1行第1列/.test(hov.label),
    '悬停单只矩阵键：取景框只框住这一键', JSON.stringify(hov));

  const keyAt = await page.evaluate(() => {
    const el = document.querySelector('#ba-keys [data-key="M23"]');
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.mouse.move(keyAt.x, keyAt.y);
  await page.mouse.down();
  await sleep(300);
  const pressed = await page.evaluate(() => ({
    label: document.getElementById('ba-key-state').textContent,
    down: document.querySelector('#ba-keys [data-key="M23"]').classList.contains('down'),
    fill: (() => {
      const el = document.querySelector('#ba-keys [data-key="M23"]');
      return el._face ? el._face.getAttribute('fill') : '';
    })()
  }));
  ok(/键码 12/.test(pressed.label) && pressed.down && pressed.fill === '#b7c4d2',
    '按住矩阵键 12：状态条显示键码、键面变灰蓝', JSON.stringify(pressed));
  await page.mouse.up();
  await sleep(250);
  s = await page.evaluate(() => ({
    label: document.getElementById('ba-key-state').textContent,
    fill: (() => {
      const el = document.querySelector('#ba-keys [data-key="M23"]');
      return el._face ? el._face.getAttribute('fill') : '';
    })()
  }));
  ok(/未按下/.test(s.label) && s.fill === '#e9edf0', '松手后按键回到弹起态', JSON.stringify(s));

  /* 2d. 独立键 K1 = PA0：EXTI 示例里按它要能进中断 */
  await page.evaluate(() => document.querySelector('[data-ba-demo="exti"]').click());
  await sleep(600);
  const irq0 = await page.evaluate(() => document.getElementById('ba-irq').textContent);
  const k1 = await page.evaluate(() => {
    const el = document.querySelector('#ba-keys [data-key="K1"]');
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, title: el.title };
  });
  ok(/PA0/.test(k1.title), 'K1 标出它接的脚', k1.title);
  await page.mouse.move(k1.x, k1.y);
  await page.mouse.down();
  await sleep(500);
  const irq1 = await page.evaluate(() => document.getElementById('ba-irq').textContent);
  await page.mouse.up();
  await sleep(300);
  const num = t => Number(String(t).replace(/[^0-9]/g, ''));
  ok(num(irq1) > num(irq0), '按住 K1（PA0）触发 EXTI0 中断', irq0 + ' → ' + irq1);

  /* 3. 点灯示例：PC13 亮、读数在走 */
  await page.evaluate(() => document.querySelector('[data-ba-demo="blink"]').click());
  let lit = false;
  for (let i = 0; i < 60; i++) {
    lit = await page.evaluate(() => document.getElementById('ba-led').classList.contains('on'));
    if (lit) break;
    await sleep(50);
  }
  ok(lit, '点灯示例能把 PC13 点亮');
  const st = await page.evaluate(() => ({
    cycles: document.getElementById('ba-cycles').textContent,
    clk: document.getElementById('ba-clk').textContent
  }));
  ok(/[1-9]/.test(st.cycles) && /MHz/.test(st.clk), '六格读数在走', JSON.stringify(st));

  /* 4. PWM 示例 + 选中 PA1 */
  await page.evaluate(() => document.querySelector('[data-ba-demo="pwm"]').click());
  await sleep(1200);
  await page.evaluate(() => document.querySelector('#ba-pins [data-pin="A1"]').click());
  await sleep(300);
  s = await page.evaluate(() => ({ detail: document.getElementById('ba-detail').textContent }));
  ok(/TIM2_CH2/.test(s.detail) && /占空比/.test(s.detail), 'PA1 详情读出 TIM2_CH2 占空比', s.detail);

  /* 5. 引脚板 tab 降级 */
  const pinTab = await page.evaluate(() => {
    const b = document.querySelector('#board-view-tabs button[data-view="pin"]');
    return { disabled: !!b.disabled, title: b.getAttribute('title') || '' };
  });
  ok(pinTab.disabled, 'STM32 下引脚板按钮置灰', JSON.stringify(pinTab));
  await page.evaluate(() => document.querySelector('#board-view-tabs button[data-view="pin"]').click());
  await sleep(300);
  s = await page.evaluate(() => ({
    hwMode: document.getElementById('page-board').classList.contains('hw-mode'),
    armVisible: !document.getElementById('board-arm').hidden
  }));
  ok(!s.hwMode && s.armVisible, '点引脚板不会切走，仍停在 STM32 板', JSON.stringify(s));

  /* 6. 编译：给明确提示，不报错 */
  await page.evaluate(() => document.getElementById('btn-build').click());
  await sleep(400);
  const build = await page.evaluate(() => ({
    sum: (document.getElementById('build-sum') || {}).textContent || '',
    lines: Array.prototype.slice.call(document.querySelectorAll('#build-out .ln, #problem-list .pl-item')).map(x => x.textContent).join(' | ')
  }));
  ok(/ARM/.test(build.sum || '') || /不在网页里编译/.test(build.lines), '编译给出 ARM 未编译提示', JSON.stringify(build).slice(0, 140));

  /* 7. 讲义页提示 */
  const lessonNote = await page.evaluate(() => {
    document.getElementById('page-notes').classList.add('active');
    return document.getElementById('lesson-arm-note').offsetHeight > 0;
  });
  ok(lessonNote, '讲义页出现「只覆盖 8051」提示');
  await page.evaluate(() => document.getElementById('page-board').classList.add('active'));

  /* 8. 从自绘菜单切回 8051：板子整块还原，也不弹东西 */
  await switchChipByMenu(page, 'stc15f2k60s2');
  s = await page.evaluate(() => ({
    legacy: !document.getElementById('board').hidden,
    arm: document.getElementById('board-arm').hidden,
    bounce: !document.getElementById('btn-bounce').hidden,
    label: document.getElementById('chip-btn-label').textContent,
    armChip: document.body.classList.contains('arm-chip'),
    overlays: Array.prototype.slice.call(document.querySelectorAll('.dlg-mask.on')).map(el => el.id)
  }));
  ok(s.legacy && s.arm && s.bounce && !s.armChip, '切回 8051 后板子整块还原', JSON.stringify(s));
  ok(s.label === 'STC15F2K60S2', '芯片按钮回到 STC15', s.label);
  ok(s.overlays.length === 0, '切回后也没有弹层残留', JSON.stringify(s.overlays));

  ok(errors.length === 0, '控制台没有报错', errors.slice(0, 3).join(' | '));
  console.log(fails.length ? ('--- 失败 ' + fails.length + ' 项 / 通过 ' + pass + ' 项 ---') : ('--- 全部通过（' + pass + ' 项）---'));
  await browser.close();
  process.exit(fails.length ? 1 : 0);
})();
