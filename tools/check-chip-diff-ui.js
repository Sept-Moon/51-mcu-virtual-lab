/* 1.9.0 切芯「复制迁移预检」浏览器验收：
   STC15 工程用了片内 ADC -> 复制到 89C52 时先列冲突；
   取消不改工程，确认后新工程是 89C52 且源码保留；反向迁移应预检通过。 */
const puppeteer = require('puppeteer');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const SHOT = path.join(ROOT, 'docs', 'screenshots', 'chip-diff.png');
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

function freeProject(page) {
  return page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('c51lab.project.v1.free') || 'null'); }
    catch (e) { return null; }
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

    /* 先建一个 STC15 空白工程，写一段只有 STC15 才认的 ADC 代码 */
    await openChipDialog(page, 'stc15f2k60s2');
    await page.evaluate(() => document.getElementById('chip-new').click());
    await sleep(800);
    const code = [
      '#include <REGX52.H>',
      'void main() {',
      '  P1ASF = 0x01;',
      '  ADC_CONTR = 0x88;',
      '  while (1) { }',
      '}'
    ].join('\n');
    await page.evaluate(src => {
      const el = document.getElementById('code');
      el.value = src;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, code);
    await sleep(500);
    const srcState = await page.evaluate(() => ({
      chip: document.getElementById('chip-btn-label').textContent
    }));
    const srcProject = await freeProject(page);
    ok(srcState.chip === 'STC15F2K60S2', '起始工程是 STC15F2K60S2，实际 ' + srcState.chip);
    ok(srcProject && srcProject.chipId === 'stc15f2k60s2', '存储里的工程 chipId 是 stc15f2k60s2');

    /* 复制到 89C52：应弹迁移预检并列出 P1ASF / ADC_CONTR */
    await openChipDialog(page, 'stc89c52rc');
    await page.evaluate(() => document.getElementById('chip-copy').click());
    await sleep(350);
    const diff = await page.evaluate(() => {
      const mask = document.getElementById('dlg-chip-diff');
      const items = Array.from(document.querySelectorAll('#chip-diff-list li')).map(li => li.textContent);
      return {
        on: mask.classList.contains('on'),
        title: document.getElementById('chip-diff-title').textContent,
        msg: document.getElementById('chip-diff-msg').textContent,
        sum: document.getElementById('chip-diff-sum').textContent,
        sumClass: document.getElementById('chip-diff-sum').className,
        items: items,
        go: document.getElementById('chip-diff-go').textContent,
        chip: document.getElementById('chip-btn-label').textContent
      };
    });
    ok(diff.on, '点「复制源码并新建」先弹迁移预检');
    ok(diff.title.indexOf('STC15F2K60S2') >= 0 && diff.title.indexOf('STC89C52RC') >= 0,
      '预检标题写清迁移方向：' + diff.title);
    ok(diff.msg.indexOf('逐字不改') >= 0, '说明源码逐字复制、只换 target');
    ok(diff.sumClass.indexOf('bad') >= 0 && diff.sum.indexOf('处') >= 0,
      '有冲突时给出数量提示：' + diff.sum);
    ok(diff.items.join(' ').indexOf('P1ASF') >= 0, '差异列表列出 P1ASF');
    ok(diff.items.join(' ').indexOf('ADC_CONTR') >= 0, '差异列表列出 ADC_CONTR');
    ok(diff.items.join(' ').indexOf('main.c:3') >= 0, '差异定位到 main.c:3');
    ok(diff.go === '仍然复制并新建', '有冲突时主按钮改成「仍然复制并新建」');
    ok(diff.chip === 'STC15F2K60S2', '预检阶段工程还没变');

    await page.screenshot({ path: SHOT });
    console.log('SHOT ' + SHOT);

    /* 取消：工程必须原样 */
    await page.evaluate(() => document.getElementById('chip-diff-cancel').click());
    await sleep(250);
    const afterCancel = await page.evaluate(() => ({
      on: document.getElementById('dlg-chip-diff').classList.contains('on'),
      chip: document.getElementById('chip-btn-label').textContent
    }));
    const cancelProject = await freeProject(page);
    ok(afterCancel.on === false, '取消后预检弹窗收起');
    ok(afterCancel.chip === 'STC15F2K60S2', '取消后工程仍是 STC15F2K60S2');
    ok(cancelProject && cancelProject.chipId === 'stc15f2k60s2', '取消后存储里的 chipId 没变');

    /* 再来一次，确认复制 */
    await openChipDialog(page, 'stc89c52rc');
    await page.evaluate(() => document.getElementById('chip-copy').click());
    await sleep(300);
    await page.evaluate(() => document.getElementById('chip-diff-go').click());
    await sleep(900);
    const copied = await page.evaluate(() => ({
      chip: document.getElementById('chip-btn-label').textContent,
      on: document.getElementById('dlg-chip-diff').classList.contains('on')
    }));
    const copiedProject = await freeProject(page);
    const copiedMain = copiedProject ? (copiedProject.files || []).find(f => f.path === 'main.c') : null;
    ok(copied.on === false, '确认复制后预检弹窗收起');
    ok(copied.chip === 'STC89C52RC', '确认后新工程切到 STC89C52RC');
    ok(copiedProject && copiedProject.chipId === 'stc89c52rc', '新工程存储 chipId 是 stc89c52rc');
    ok(copiedMain && copiedMain.content.indexOf('ADC_CONTR') >= 0, '源码原样复制，ADC_CONTR 还在');

    /* 反向：89C52 -> STC15 应该预检通过 */
    await openChipDialog(page, 'stc15f2k60s2');
    await page.evaluate(() => document.getElementById('chip-copy').click());
    await sleep(350);
    const clean = await page.evaluate(() => ({
      sum: document.getElementById('chip-diff-sum').textContent,
      sumClass: document.getElementById('chip-diff-sum').className,
      items: document.querySelectorAll('#chip-diff-list li').length,
      go: document.getElementById('chip-diff-go').textContent
    }));
    ok(clean.sumClass.indexOf('ok') >= 0 && clean.sum.indexOf('预检通过') >= 0,
      '89C52 -> STC15 预检通过：' + clean.sum);
    ok(clean.items === 0, '预检通过时不显示差异行');
    ok(clean.go === '复制并新建', '预检通过时主按钮是「复制并新建」');

    await page.keyboard.press('Escape');
    await sleep(250);
    const afterEsc = await page.evaluate(() => ({
      on: document.getElementById('dlg-chip-diff').classList.contains('on'),
      chip: document.getElementById('chip-btn-label').textContent
    }));
    ok(afterEsc.on === false, 'Esc 能关掉预检弹窗');
    ok(afterEsc.chip === 'STC89C52RC', 'Esc 关闭后工程仍未变');

    ok(errors.length === 0, '全程无页面错误' + (errors.length ? '：' + errors.join(' | ') : ''));
    console.log('\n复制迁移预检验收：' + pass + ' 项全过');
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err.message || err); process.exit(1); });
