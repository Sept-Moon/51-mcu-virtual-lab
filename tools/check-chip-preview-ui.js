/* 1.9.0 切芯「只读试用」浏览器验收：
   89C52 工程 -> 切芯弹窗 -> 只读试用 STC15 -> 跑当前源码 -> 退出；
   全程工程芯片、localStorage 一项都不许变。 */
const puppeteer = require('puppeteer');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const SHOT = path.join(ROOT, 'docs', 'screenshots', 'chip-preview.png');
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0;
function ok(cond, msg) {
  if (!cond) throw new Error('FAIL: ' + msg);
  pass++;
  console.log('PASS ' + msg);
}

async function openChipDialog(page, chipId) {
  await page.evaluate(() => document.getElementById('chip-btn').click());
  await sleep(200);
  await page.evaluate(id => {
    const opt = document.querySelector('#chip-menu .chip-opt[data-chip-id="' + id + '"]');
    if (opt) opt.click();
  }, chipId);
  await sleep(360);
}

/* 只看工程本身：项目键里的 chipId/name/文件清单 + 快照表。
   引脚板 iframe 自己会写界面偏好（主题、板载开关），不算工程改动。 */
async function projectState(page) {
  return page.evaluate(() => {
    const projects = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k.indexOf('c51lab.project.v1.') !== 0) continue;
      let v = null;
      try { v = JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { v = null; }
      projects[k] = v ? {
        chipId: v.chipId,
        name: v.name,
        active: v.active,
        files: (v.files || []).map(f => f.path + ':' + (f.content || '').length)
      } : null;
    }
    return { projects: projects, snapshots: localStorage.getItem('c51.snapshots') || '' };
  });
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

    /* 空工程没有 main，先写一段两颗芯片都能跑的最小程序，再验只读试用 */
    const code = [
      '#include <REGX52.H>',
      'void main() {',
      '  while (1) {',
      '    P1 = 0x00;',
      '    P1 = 0xFF;',
      '  }',
      '}'
    ].join('\n');
    await page.evaluate(src => {
      const el = document.getElementById('code');
      el.value = src;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, code);
    await sleep(600);

    const before = await page.evaluate(() => ({
      chip: document.getElementById('chip-btn-label').textContent
    }));
    const beforeProject = await projectState(page);
    ok(before.chip === 'STC89C52RC', '起始工程是 STC89C52RC，实际 ' + before.chip);

    await openChipDialog(page, 'stc15f2k60s2');
    const dlg = await page.evaluate(() => {
      const link = document.getElementById('chip-preview-link');
      return {
        on: document.getElementById('dlg-chip').classList.contains('on'),
        link: !!link,
        text: link ? link.textContent : '',
        msg: document.getElementById('chip-dlg-msg').textContent
      };
    });
    ok(dlg.on, '切换芯片弹窗已打开');
    ok(dlg.link, '弹窗里出现「只读试用」入口');
    ok(dlg.text.indexOf('只读试用') >= 0 && dlg.text.indexOf('不改工程') >= 0,
      '入口文案说明只读且不改工程：' + dlg.text);
    ok(dlg.msg.indexOf('只读试用不改工程') >= 0, '弹窗说明也补了只读试用边界');

    await page.evaluate(() => document.getElementById('chip-preview-link').click());
    await sleep(1400);

    const pv = await page.evaluate(() => {
      const box = document.getElementById('chip-preview');
      const fr = document.getElementById('chip-preview-frame');
      return {
        hidden: box.hidden,
        aria: box.getAttribute('aria-hidden'),
        name: document.getElementById('chip-preview-name').textContent,
        cur: document.getElementById('chip-preview-cur').textContent,
        chipLabel: document.getElementById('chip-btn-label').textContent,
        src: fr.getAttribute('src') || '',
        runDisabled: document.getElementById('chip-preview-run').disabled,
        stopDisabled: document.getElementById('chip-preview-stop').disabled,
        dialogOn: document.getElementById('dlg-chip').classList.contains('on')
      };
    });
    ok(pv.hidden === false && pv.aria === 'false', '只读试用层已打开');
    ok(pv.dialogOn === false, '切芯弹窗已收起，没有叠两层');
    ok(pv.name === 'STC15F2K60S2', '试用层标题是目标芯片 STC15F2K60S2，实际 ' + pv.name);
    ok(pv.cur === 'STC89C52RC', '横幅标明当前工程仍是 STC89C52RC，实际 ' + pv.cur);
    ok(pv.chipLabel === 'STC89C52RC', '芯片下拉仍显示原芯片 STC89C52RC');
    ok(pv.src.indexOf('chip=stc15f2k60s2') >= 0 && pv.src.indexOf('#pindemo') >= 0,
      '试用 iframe 指向 STC15 引脚板：' + pv.src);
    ok(pv.runDisabled === false, '引脚板就绪后「运行」可用');
    const duringProject = await projectState(page);
    ok(JSON.stringify(duringProject) === JSON.stringify(beforeProject),
      '打开试用层没有改工程数据与快照');

    const frame = page.frames().find(f => f.url().indexOf('hardware.html') >= 0);
    ok(!!frame, '找到试用引脚板 iframe');
    const inner = await frame.evaluate(() => ({
      chip: document.getElementById('pin-chip-sub') ? document.getElementById('pin-chip-sub').textContent : '',
      pinPage: !!document.querySelector('#page-pindemo')
    }));
    ok(inner.pinPage, 'iframe 里是引脚板页面');
    ok(inner.chip.indexOf('STC15F2K60S2') >= 0, '引脚板芯片丝印是 STC15F2K60S2：' + inner.chip);

    await page.evaluate(() => document.getElementById('chip-preview-run').click());
    await page.waitForFunction(() => {
      const b = document.getElementById('chip-preview-stop');
      return b && b.disabled === false;
    }, { timeout: 4000 });
    ok(true, '试用里能运行当前源码，停止按钮随状态点亮');

    await page.screenshot({ path: SHOT });
    console.log('SHOT ' + SHOT);

    await page.evaluate(() => document.getElementById('chip-preview-stop').click());
    await page.waitForFunction(() => document.getElementById('chip-preview-stop').disabled === true,
      { timeout: 3000 });
    ok(true, '停止后按钮回到禁用');

    await page.evaluate(() => document.getElementById('chip-preview-exit').click());
    await sleep(300);
    const exited = await page.evaluate(() => ({
      hidden: document.getElementById('chip-preview').hidden,
      chip: document.getElementById('chip-btn-label').textContent,
      dlgOn: document.getElementById('dlg-chip').classList.contains('on')
    }));
    const afterProject = await projectState(page);
    ok(exited.hidden === true, '退出后试用层收起');
    ok(exited.chip === 'STC89C52RC', '退出后工程芯片仍是 STC89C52RC');
    ok(JSON.stringify(afterProject) === JSON.stringify(beforeProject),
      '整个试用过程没有改工程数据与快照');
    ok(exited.dlgOn === false, '退出后没有残留切芯弹窗');

    /* Esc 也能关 */
    await openChipDialog(page, 'stc15f2k60s2');
    await page.evaluate(() => document.getElementById('chip-preview-link').click());
    await sleep(900);
    await page.keyboard.press('Escape');
    await sleep(200);
    const esc = await page.evaluate(() => ({
      hidden: document.getElementById('chip-preview').hidden,
      chip: document.getElementById('chip-btn-label').textContent
    }));
    ok(esc.hidden === true, 'Esc 能退出只读试用');
    ok(esc.chip === 'STC89C52RC', 'Esc 退出后芯片仍未变');

    /* 390 窄屏：标题和三个按钮要能换行，不能把页头撑出横向滚动 */
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await sleep(300);
    await openChipDialog(page, 'stc15f2k60s2');
    await page.evaluate(() => document.getElementById('chip-preview-link').click());
    await sleep(900);
    const narrow = await page.evaluate(() => {
      const head = document.querySelector('.chip-preview-head');
      const acts = document.querySelector('.chip-preview-acts');
      return {
        overflow: head.scrollWidth - head.clientWidth,
        height: head.getBoundingClientRect().height,
        actsRight: acts.getBoundingClientRect().right,
        win: window.innerWidth
      };
    });
    ok(narrow.overflow <= 1, '390 宽下试用页头没有横向溢出，实际 ' + narrow.overflow);
    ok(narrow.actsRight <= narrow.win + 1, '390 宽下按钮仍在屏幕内');
    await page.evaluate(() => document.getElementById('chip-preview-exit').click());
    await sleep(200);

    ok(errors.length === 0, '全程无页面错误' + (errors.length ? '：' + errors.join(' | ') : ''));
    console.log('\n切芯只读试用验收：' + pass + ' 项全过');
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err.message || err); process.exit(1); });
