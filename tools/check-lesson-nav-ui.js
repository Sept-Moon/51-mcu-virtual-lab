/* 讲义导航验收：按芯片分组、组头计数、折叠、搜索、空状态、清除，以及题目板块已删除。
   同时覆盖 390 宽目录不溢出和无 JS 异常。 */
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

async function openNotes(page) {
  await page.evaluate(() => {
    const b = document.querySelector('[data-page="notes"]');
    if (b) b.click();
  });
  await sleep(350);
}

async function typeSearch(page, text) {
  await page.evaluate(v => {
    const input = document.getElementById('lesson-search');
    input.value = v;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, text);
  await sleep(200);
}

async function navState(page) {
  return page.evaluate(() => {
    const groups = Array.prototype.map.call(document.querySelectorAll('.lesson-group'), g => ({
      chip: g.getAttribute('data-chip'),
      name: g.querySelector('.gname').textContent,
      count: g.querySelector('.gcount').textContent,
      hidden: g.hidden,
      open: g.querySelector('.lesson-group-h').getAttribute('aria-expanded') === 'true',
      shown: Array.prototype.filter.call(g.querySelectorAll('.lesson-btn'), b => !b.hidden).length
    }));
    const btns = Array.prototype.slice.call(document.querySelectorAll('.lesson-btn'));
    return {
      groups,
      total: btns.length,
      visible: btns.filter(b => b.offsetParent !== null).length,
      nums: btns.map(b => b.querySelector('.n').textContent),
      countText: document.getElementById('lesson-count').textContent,
      emptyHidden: document.getElementById('lesson-empty').hidden,
      clearHidden: document.getElementById('lesson-search-clear').hidden,
      quizDom: !!document.getElementById('lesson-quiz'),
      quizBoxes: document.querySelectorAll('.quiz-q').length,
      hasTryHeading: document.getElementById('lesson-scroll').textContent.indexOf('动手试一试') >= 0
    };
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

    await page.goto(URL, { waitUntil: 'load' });
    await sleep(900);
    await openNotes(page);

    let st = await navState(page);
    ok(st.total === 32, '目录共 32 讲，实际 ' + st.total);
    ok(st.countText === '32 讲', '标题右侧显示「32 讲」，实际 ' + st.countText);
    ok(st.groups.length === 4, '目录分成 4 个芯片组，实际 ' + st.groups.length);
    ok(st.groups[0].chip === 'stc89c52rc' && st.groups[0].count === '15 讲', '第一组 STC89C52RC 15 讲');
    ok(st.groups[1].chip === 'stc15f2k60s2' && st.groups[1].count === '7 讲', '第二组 STC15 7 讲');
    ok(st.groups[2].chip === 'stc12c5a60s2' && st.groups[2].count === '7 讲', '第三组 STC12 7 讲');
    ok(st.groups[3].chip === 'stc8a8k64s4a12' && st.groups[3].count === '3 讲', '第四组 STC8 3 讲');
    ok(st.nums[0] === '01' && st.nums[29] === '30' && st.nums[31] === '32', '讲义编号 01~32 连续');
    ok(st.groups.every(g => g.open), '默认四个组都展开');
    ok(!st.quizDom && st.quizBoxes === 0 && !st.hasTryHeading, '讲义页不再有题目板块与「动手试一试」');

    /* 折叠：点 STC12 组头 */
    await page.evaluate(() => {
      document.querySelector('.lesson-group[data-chip="stc12c5a60s2"] .lesson-group-h').click();
    });
    await sleep(220);
    st = await navState(page);
    ok(st.groups[2].open === false, '点组头后 STC12 组折叠');
    ok(st.visible === 25, '折叠后可见讲义 25 条，实际 ' + st.visible);

    /* 搜索应跨组展开并命中 */
    await typeSearch(page, 'uart2');
    st = await navState(page);
    const uart2Total = await page.evaluate(() =>
      window.LESSONS.filter(l => (l.title + ' ' + l.chapter).toLowerCase().indexOf('uart2') >= 0).length
    );
    ok(st.groups.every(g => g.open), '搜索时四个组自动展开');
    ok(st.groups.filter(g => !g.hidden).length >= 2, '搜索 UART2 命中至少两个芯片组');
    ok(st.countText === uart2Total + ' / 32 讲', '搜索计数「' + uart2Total + ' / 32 讲」，实际 ' + st.countText);
    ok(st.clearHidden === false, '有搜索词时出现清除按钮');
    const activeHidden = await page.evaluate(() => {
      const a = document.querySelector('.lesson-btn.active');
      return !a || a.hidden || a.offsetParent === null;
    });
    ok(activeHidden === false, '搜索后右侧自动切到命中的讲义，不再停在被过滤掉的那讲');

    /* 搜到 STC12 那一讲并选中，右侧要点跟着切换 */
    await typeSearch(page, '不占定时器');
    st = await navState(page);
    ok(st.countText === '1 / 32 讲' && st.visible === 1, '搜索「不占定时器」只剩 1 讲');
    await page.evaluate(() => {
      const b = Array.prototype.slice.call(document.querySelectorAll('.lesson-btn')).filter(x => !x.hidden)[0];
      b.click();
    });
    await sleep(300);
    const picked = await page.evaluate(() => ({
      chapter: document.getElementById('lesson-chapter').textContent,
      active: document.querySelector('.lesson-btn.active').dataset.id
    }));
    ok(picked.active === 'stc12-uart2-brt', '搜索结果可直接选中第 25 讲');
    ok(picked.chapter.indexOf('STC12 串口2') >= 0, '右侧章节切到「' + picked.chapter + '」');

    /* 无结果 → 空状态 */
    await typeSearch(page, 'zzzz');
    st = await navState(page);
    ok(st.visible === 0 && st.emptyHidden === false, '无匹配时显示空状态');
    ok(st.countText === '0 / 32 讲', '无匹配计数为 0 / 32，实际 ' + st.countText);

    /* 清除按钮恢复全量 */
    await page.evaluate(() => document.getElementById('lesson-search-clear').click());
    await sleep(250);
    st = await navState(page);
    ok(st.visible === 25 && st.emptyHidden === true && st.countText === '32 讲', '点清除后恢复全量，STC12 组保持用户折叠状态');
    ok(st.clearHidden === true, '清除后清除按钮隐藏');
    ok(st.groups[2].open === false, '清除后 STC12 组回到用户折叠状态');

    /* Esc 清空搜索 */
    await typeSearch(page, 'adc');
    await page.evaluate(() => {
      const input = document.getElementById('lesson-search');
      input.focus();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await sleep(250);
    st = await navState(page);
    ok(st.countText === '32 讲', 'Esc 清空搜索后恢复 32 讲');

    /* 390 宽：目录与搜索框不横向溢出 */
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await sleep(400);
    const narrow = await page.evaluate(() => {
      const list = document.getElementById('lesson-list');
      const search = document.querySelector('.lesson-search');
      const head = document.querySelector('.lesson-group-h');
      const scroller = document.getElementById('lesson-scroll-x');
      return {
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
        listOverflow: list.scrollWidth - list.clientWidth,
        searchW: Math.round(search.getBoundingClientRect().width),
        listW: Math.round(list.getBoundingClientRect().width),
        headVisible: head.offsetParent !== null,
        scrollerOverflow: scroller.scrollWidth - scroller.clientWidth
      };
    });
    ok(narrow.docOverflow <= 1, '390 宽页面无横向滚动，溢出 ' + narrow.docOverflow);
    ok(narrow.listOverflow <= 1, '390 宽目录内部无横向溢出，溢出 ' + narrow.listOverflow);
    ok(narrow.searchW > 0 && narrow.searchW <= narrow.listW, '390 宽搜索框在目录宽度内（' + narrow.searchW + '/' + narrow.listW + '）');
    ok(narrow.headVisible === false, '390 宽收起组头，讲义仍是一排胶囊');
    ok(narrow.scrollerOverflow > 0, '390 宽胶囊排可横向滑动，可滑距离 ' + narrow.scrollerOverflow);

    ok(errors.length === 0, '无 JS 异常' + (errors.length ? '：' + errors.slice(0, 3).join(' | ') : ''));

    console.log('\n全部通过（' + pass + ' 项）');
  } finally {
    await browser.close();
  }
})().catch(e => {
  console.error(e && e.message ? e.message : e);
  process.exit(1);
});

