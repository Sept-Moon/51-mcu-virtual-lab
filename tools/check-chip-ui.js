const puppeteer = require('puppeteer');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const fileUrl = pathToFileURL(path.join(ROOT, 'index.html')).href;
const OUT = path.join(ROOT, 'docs', 'screenshots', 'chip-ui');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function assert(ok, msg) {
  if (!ok) throw new Error('FAIL: ' + msg);
  console.log('PASS ' + msg);
}

async function openChipMenu(page) {
  await page.click('#chip-btn');
  await sleep(140);
  return page.evaluate(() => {
    const menu = document.getElementById('chip-menu');
    const bg = getComputedStyle(menu).backgroundColor;
    const parts = bg.match(/[\d.]+/g) || [];
    const alpha = parts.length > 3 ? Number(parts[3]) : 1;
    return {
      open: !menu.hidden,
      bg,
      dark: !/^rgb\(255,\s*255,\s*255\)$/.test(bg) && alpha > 0,
      items: Array.from(menu.querySelectorAll('.chip-opt')).map(el => [el.getAttribute('data-chip-id'), el.textContent]),
      label: document.getElementById('chip-btn-label').textContent,
      expanded: document.getElementById('chip-btn').getAttribute('aria-expanded')
    };
  });
}

async function chooseChip(page, id) {
  await openChipMenu(page);
  await page.click('#chip-menu .chip-opt[data-chip-id="' + id + '"]');
  await sleep(260);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ headless: 'new' });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (t.indexOf('manifest.webmanifest') >= 0 || t.indexOf('ERR_FAILED') >= 0) return;
    errors.push('console: ' + t);
  });

  await page.goto(fileUrl + '#page=code', { waitUntil: 'load' });
  await sleep(800);

  const initial = await page.evaluate(() => {
    const s = document.getElementById('chip-select');
    return {
      value: s.value,
      options: Array.from(s.options).map(o => [o.value, o.textContent]),
      label: document.getElementById('chip-btn-label').textContent,
      menuHidden: document.getElementById('chip-menu').hidden
    };
  });
  assert(initial.options.length === 5, '芯片下拉有 5 个选项：' + initial.options.map(o => o[1]).join(' / '));
  assert(initial.value === 'stc89c52rc', '默认芯片是 stc89c52rc');
  assert(initial.label === 'STC89C52RC' && initial.menuHidden, '自绘按钮显示 STC89C52RC，菜单初始收起');

  await page.screenshot({ path: path.join(OUT, 'code-chip-select.png') });

  const menu = await openChipMenu(page);
  assert(menu.open && menu.expanded === 'true', '点击芯片按钮展开自绘菜单');
  assert(menu.items.length === 5 && menu.items[1][0] === 'stc15f2k60s2'
    && menu.items[2][0] === 'stc12c5a60s2' && menu.items[3][0] === 'stc8a8k64s4a12' && menu.items[4][0] === 'stm32f103c8',
    '自绘菜单列出五颗芯片，末尾是 STM32F103C8T6');
  assert((menu.items[4][1] || '').indexOf('STM32F103C8T6') >= 0, '末尾一项是正式的 STM32F103C8T6');
  assert(menu.dark, '自绘菜单使用深色底而不是原生白底：' + menu.bg);
  await page.screenshot({ path: path.join(OUT, 'chip-menu-open.png') });

  await page.keyboard.press('Escape');
  await sleep(120);
  const menuClosed = await page.evaluate(() => document.getElementById('chip-menu').hidden);
  assert(menuClosed, 'Esc 收起自绘菜单');
  const menuAgain = await openChipMenu(page);
  assert(menuAgain.open, '再次打开自绘菜单');

  // 先写一段可识别的源码，复制迁移时应原样带过去
  await page.evaluate(() => {
    const el = document.getElementById('code');
    el.value = '#include <REGX52.H>\n\nvoid main()\n{\n    P2 = 0xFE;\n    while (1) {}\n}\n';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(200);

  // 选 STC15，弹窗应出现，并且此时还没改工程
  await page.click('#chip-menu .chip-opt[data-chip-id="stc15f2k60s2"]');
  await sleep(250);
  const dlg = await page.evaluate(() => {
    const mask = document.getElementById('dlg-chip');
    const style = getComputedStyle(mask);
    return {
      open: mask.classList.contains('on') && style.display !== 'none',
      title: document.getElementById('chip-dlg-title').textContent,
      msg: document.getElementById('chip-dlg-msg').textContent,
      switchText: document.getElementById('chip-switch').textContent,
      selectValue: document.getElementById('chip-select').value,
      copyText: document.getElementById('chip-copy').textContent,
      newText: document.getElementById('chip-new').textContent,
      switchSubCount: document.querySelectorAll('#chip-switch span').length,
      switchBoxes: Array.from(document.querySelectorAll('#chip-switch .chip-core')).map(box => {
        const r = box.getBoundingClientRect();
        return { width: Math.round(r.width), left: r.left, right: r.right };
      }),
      noteCount: document.querySelectorAll('#dlg-chip .chip-note').length,
      titleSize: parseFloat(getComputedStyle(document.getElementById('chip-dlg-title')).fontSize),
      msgSize: parseFloat(getComputedStyle(document.getElementById('chip-dlg-msg')).fontSize),
      dialogWidth: getComputedStyle(document.querySelector('#dlg-chip .dlg')).width,
      localStorageChip: (JSON.parse(localStorage.getItem('c51lab.project.v1.free') || 'null') || {}).chipId
    };
  });
  assert(dlg.open, '切换弹窗已打开');
  assert(dlg.dialogWidth === '470px', '切芯弹窗在 1440 宽下为 470px，实际 ' + dlg.dialogWidth);
  assert(dlg.title === '切换到 STC15F2K60S2', '弹窗标题是自然短句：' + dlg.title);
  assert(dlg.msg === '当前工程：STC89C52RC。原工程会保留在「快照」里，可以恢复。', '快照说明并入正文');
  assert(dlg.copyText === '复制源码并新建' && dlg.newText === '新建空白工程', '两个按钮改成明确动作');
  assert(dlg.switchSubCount === 0 && dlg.noteCount === 0, '芯片下方和底部都不再有注释级小字');
  assert(dlg.switchText.indexOf('12MHz') < 0 && dlg.switchText.indexOf('12T') < 0, '对照框只留芯片名，不带规格小字');
  assert(dlg.titleSize >= 15 && dlg.msgSize >= 12.5, '弹窗只保留正文级字号：' + dlg.titleSize + '/' + dlg.msgSize);
  assert(dlg.switchText.indexOf('STC89C52RC') >= 0 && dlg.switchText.indexOf('STC15F2K60S2') >= 0, '弹窗显示当前 → 目标');
  assert(dlg.switchBoxes.length === 2 && Math.abs(dlg.switchBoxes[0].width - dlg.switchBoxes[1].width) <= 1,
    '当前和目标各是一个等宽方框：' + dlg.switchBoxes.map(box => box.width).join(' / '));
  assert(dlg.selectValue === 'stc89c52rc', '弹窗打开时下拉已回退，不会先改值');
  assert(!dlg.localStorageChip || dlg.localStorageChip === 'stc89c52rc', '弹窗打开时存储里的工程未被改成 STC15');
  await page.screenshot({ path: path.join(OUT, 'chip-dialog.png') });

  // 取消：不改工程
  await page.click('#chip-cancel');
  await sleep(150);
  const afterCancel = await page.evaluate(() => ({
    open: document.getElementById('dlg-chip').classList.contains('on'),
    value: document.getElementById('chip-select').value,
    chip: (JSON.parse(localStorage.getItem('c51lab.project.v1.free') || 'null') || {}).chipId
  }));
  assert(!afterCancel.open && afterCancel.value === 'stc89c52rc' && (!afterCancel.chip || afterCancel.chip === 'stc89c52rc'), '取消后工程芯片不变');

  // 复制源码迁移：先过迁移预检
  await chooseChip(page, 'stc15f2k60s2');
  await page.click('#chip-copy');
  await sleep(300);
  const diffOpen = await page.evaluate(() => ({
    open: document.getElementById('dlg-chip-diff').classList.contains('on'),
    go: document.getElementById('chip-diff-go').textContent
  }));
  assert(diffOpen.open, '点复制源码先弹迁移预检');
  assert(diffOpen.go === '复制并新建', '无冲突时主按钮是「复制并新建」：' + diffOpen.go);
  await page.click('#chip-diff-go');
  await sleep(700);
  const copied = await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('c51lab.project.v1.free') || 'null');
    const snaps = JSON.parse(localStorage.getItem('c51.snapshots') || '[]');
    const build = document.getElementById('build-log') ? document.getElementById('build-log').textContent : '';
    return {
      chip: p.chipId,
      name: p.name,
      files: p.files.map(f => f.path),
      code: p.files[0] && p.files[0].content,
      selectValue: document.getElementById('chip-select').value,
      buttonLabel: document.getElementById('chip-btn-label').textContent,
      buildHasStc15: build.indexOf('STC15F2K60S2') >= 0,
      nativeChip: (document.getElementById('native-chip-name') || {}).textContent,
      snapCount: snaps.length,
      snapChip: snaps[0] && snaps[0].data && snaps[0].data.chipId,
      snapName: snaps[0] && snaps[0].name
    };
  });
  assert(copied.chip === 'stc15f2k60s2', '复制迁移后工程 chipId=stc15f2k60s2');
  assert(copied.selectValue === 'stc15f2k60s2', '复制迁移后下拉同步 STC15');
  assert(copied.buttonLabel === 'STC15F2K60S2', '复制迁移后自绘按钮同步 STC15：' + copied.buttonLabel);
  assert(copied.name.indexOf('STC15F2K60S2') >= 0, '新工程名带目标芯片：' + copied.name);
  assert(copied.files.indexOf('main.c') >= 0 && copied.code.indexOf('P2') >= 0, '源码已复制到新工程');
  assert(copied.buildHasStc15, 'Build target 已显示 STC15F2K60S2');
  assert(/15F2K60S2/.test(copied.nativeChip || ''), '功能板主控丝印同步 STC15：' + copied.nativeChip);
  assert(copied.snapCount === 1 && copied.snapChip === 'stc89c52rc', '切芯前快照保留原 89C52 工程');
  assert(/切芯前/.test(copied.snapName), '快照名称标明切芯前：' + copied.snapName);
  await page.screenshot({ path: path.join(OUT, 'after-copy.png') });

  // 刷新后仍是 STC15
  await page.reload({ waitUntil: 'load' });
  await sleep(700);
  const reloaded = await page.evaluate(() => ({
    value: document.getElementById('chip-select').value,
    label: document.getElementById('chip-btn-label').textContent,
    chip: JSON.parse(localStorage.getItem('c51lab.project.v1.free') || 'null').chipId
  }));
  assert(reloaded.value === 'stc15f2k60s2' && reloaded.chip === 'stc15f2k60s2', '刷新后仍是 STC15 工程');
  assert(reloaded.label === 'STC15F2K60S2', '刷新后自绘按钮仍显示 STC15');

  // 引脚板同步：切到开发板 → 引脚板，iframe 应该拿到 STC15 并改丝印
  await page.evaluate(() => document.querySelector('.nav-item[data-page="board"]').click());
  await sleep(300);
  await page.click('#board-view-tabs button[data-view="pin"]');
  await sleep(1200);
  const hwFrame = page.frames().find(f => /hardware\.html\?/.test(f.url()) && /pindemo/.test(f.url()));
  assert(!!hwFrame, '引脚板 iframe 已加载');
  const hwChip = await hwFrame.evaluate(() => ({
    state: window.__pin.state(),
    sub: document.getElementById('pin-chip-sub').textContent,
    silk: document.getElementById('chip-silk-name').textContent
  }));
  assert(hwChip.state.chipId === 'stc15f2k60s2', '引脚板 iframe 收到 STC15 chipId');
  assert(/STC15F2K60S2/.test(hwChip.sub) && /STC15F2K60S2/.test(hwChip.silk), '引脚板详情与丝印同步 STC15');
  await page.screenshot({ path: path.join(OUT, 'pin-stc15.png') });

  // 回 IDE，切回 89C52 新建；引脚板还开着时应跟着换核
  await page.evaluate(() => document.querySelector('.nav-item[data-page="code"]').click());
  await sleep(300);

  // 切回 89C52 并用“新建空白工程”
  await chooseChip(page, 'stc89c52rc');
  await page.click('#chip-new');
  await sleep(700);
  const blank = await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('c51lab.project.v1.free') || 'null');
    return {
      chip: p && p.chipId,
      name: p && p.name,
      code: p && p.files[0] && p.files[0].content,
      value: document.getElementById('chip-select').value,
      label: document.getElementById('chip-btn-label').textContent,
      nativeChip: (document.getElementById('native-chip-name') || {}).textContent,
      dialogOpen: document.getElementById('dlg-chip').classList.contains('on'),
      status: (document.getElementById('status') || {}).textContent,
      statusError: (document.getElementById('status') || {}).classList.contains('error'),
      build: (document.getElementById('build-log') || {}).textContent,
      snaps: JSON.parse(localStorage.getItem('c51.snapshots') || '[]').length
    };
  });
  console.log('新建空白工程结果已校验');
  assert(blank.chip === 'stc89c52rc' && blank.value === 'stc89c52rc', '新建空白工程后切回 89C52');
  assert(blank.label === 'STC89C52RC', '新建空白工程后自绘按钮切回 89C52');
  assert(blank.code === '', '新建工程是空白 main.c（不带旧源码）');
  assert(blank.status === '空白工程' && !blank.statusError,
    '新建空白工程不跑编译器，状态是「空白工程」而不是「编译失败」：' + blank.status);
  assert(blank.build.indexOf('空白工程') >= 0 && blank.build.indexOf('编译失败') < 0,
    '空白工程构建日志给出下一步提示，不出现「编译失败」');
  assert(/89C52RC/.test(blank.nativeChip || ''), '功能板主控丝印随项目切回 89C52：' + blank.nativeChip);
  assert(blank.snaps === 2, '第二次切芯又备份了一份快照（共 2）');

  await sleep(500);
  const hwAfter = await hwFrame.evaluate(() => ({
    state: window.__pin.state(),
    sub: document.getElementById('pin-chip-sub').textContent
  }));
  assert(hwAfter.state.chipId === 'stc89c52rc' && /STC89C52RC/.test(hwAfter.sub), '引脚板随项目切回 89C52');

  // 窄屏 390：菜单不能被工具栏或视口裁切
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await page.evaluate(() => document.querySelector('.nav-item[data-page="code"]').click());
  await sleep(350);
  await page.click('#chip-btn');
  await sleep(180);
  const narrow = await page.evaluate(() => {
    const menu = document.getElementById('chip-menu');
    const r = menu.getBoundingClientRect();
    return {
      open: !menu.hidden,
      left: Math.round(r.left),
      right: Math.round(r.right),
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      vw: window.innerWidth,
      vh: window.innerHeight,
      label: document.getElementById('chip-btn-label').textContent
    };
  });
  assert(narrow.open && narrow.label === 'STC89C52RC', '390 宽下芯片菜单可展开');
  assert(narrow.left >= 0 && narrow.right <= narrow.vw && narrow.top >= 0 && narrow.bottom <= narrow.vh,
    '390 宽下菜单完整落在视口内：' + [narrow.left, narrow.top, narrow.right, narrow.bottom].join(','));
  await page.screenshot({ path: path.join(OUT, 'chip-menu-390.png') });

  await page.click('#chip-menu .chip-opt[data-chip-id="stc15f2k60s2"]');
  await sleep(260);
  const narrowDlg = await page.evaluate(() => {
    const dlg = document.querySelector('#dlg-chip .dlg');
    const r = dlg.getBoundingClientRect();
    const buttons = Array.from(dlg.querySelectorAll('.dlg-f button')).map(btn => {
      const br = btn.getBoundingClientRect();
      return { text: btn.textContent, left: br.left, right: br.right };
    });
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom,
      vw: window.innerWidth, vh: window.innerHeight, buttons };
  });
  assert(narrowDlg.left >= 0 && narrowDlg.right <= narrowDlg.vw && narrowDlg.top >= 0 && narrowDlg.bottom <= narrowDlg.vh,
    '390 宽下切芯弹窗完整落在视口内');
  assert(narrowDlg.buttons.every(btn => btn.left >= 0 && btn.right <= narrowDlg.vw),
    '390 宽下三个按钮都不超出视口');
  await page.screenshot({ path: path.join(OUT, 'chip-dialog-390.png') });
  await page.click('#chip-cancel');

  if (errors.length) throw new Error('页面错误：' + errors.join(' | '));
  console.log('浏览器验收全部通过，截图在 ' + OUT);
  await browser.close();
})().catch(async e => {
  console.error(e.stack || e);
  process.exit(1);
});
