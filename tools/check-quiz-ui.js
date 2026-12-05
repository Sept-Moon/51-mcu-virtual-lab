/* 讲义自测验收：22 讲的题目都渲染成可点选项，答完立即判分、给解析，
   每讲最好成绩写进 localStorage 并在重进时显示；重做能清空重来。
   顺带确认硬件篇自测不再出现旧章节编号。 */
const puppeteer = require('puppeteer');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const HW = pathToFileURL(path.join(ROOT, 'hardware.html')).href;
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
  await sleep(300);
}

async function pickLesson(page, i) {
  await page.evaluate(n => {
    const a = document.querySelectorAll('.lesson-btn');
    if (a[n]) a[n].click();
  }, i);
  await sleep(250);
}

/* 读出当前讲的自测区状态 */
async function quizState(page) {
  return page.evaluate(() => {
    const host = document.getElementById('lesson-quiz');
    const boxes = Array.prototype.slice.call(host.querySelectorAll('.quiz-q'));
    return {
      questions: boxes.length,
      optsPerQuestion: boxes.map(b => b.querySelectorAll('.opt').length),
      explainVisible: boxes.map(b => {
        const e = b.querySelector('.explain');
        return !!e && !e.hidden;
      }),
      correctIdx: boxes.map(b => {
        const all = b.querySelectorAll('.opt');
        for (let k = 0; k < all.length; k++) if (all[k].classList.contains('correct')) return k;
        return -1;
      }),
      wrongIdx: boxes.map(b => {
        const all = b.querySelectorAll('.opt');
        for (let k = 0; k < all.length; k++) if (all[k].classList.contains('wrong')) return k;
        return -1;
      }),
      disabled: boxes.map(b => Array.prototype.every.call(b.querySelectorAll('.opt'), o => o.disabled)),
      text: host.textContent,
      scoreText: document.getElementById('lesson-quiz-count').textContent,
      bestText: document.getElementById('lesson-quiz-best').textContent,
      scoreHidden: document.getElementById('lesson-quiz-score').hidden,
      fill: document.getElementById('lesson-quiz-fill').style.width
    };
  });
}

async function clickOpt(page, qi, oi) {
  await page.evaluate((q, o) => {
    const box = document.querySelectorAll('#lesson-quiz .quiz-q')[q];
    box.querySelectorAll('.opt')[o].click();
  }, qi, oi);
  await sleep(80);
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
    await page.evaluate(() => { try { window.localStorage.removeItem('mcu51.quiz.v1'); } catch (e) {} });
    await sleep(600);
    await openNotes(page);

    /* 1. 结构：每讲题目数与数据一致，每题 4 个选项，不出现 [object Object] */
    const ids = await page.evaluate(() => window.LESSONS.map(l => l.id));
    for (const i of [0, 5, 11, 17, 21]) {
      await pickLesson(page, i);
      const st = await quizState(page);
      const want = await page.evaluate(n => window.LESSONS[n].quiz.length, i);
      ok(st.questions === want, '第 ' + (i + 1) + ' 讲：渲染 ' + st.questions + ' 题（数据 ' + want + ' 题）');
      ok(st.optsPerQuestion.every(n => n === 4), '第 ' + (i + 1) + ' 讲：每题 4 个选项');
      ok(st.text.indexOf('[object Object]') < 0, '第 ' + (i + 1) + ' 讲：没有输出 [object Object]');
      ok(!st.scoreHidden, '第 ' + (i + 1) + ' 讲：得分条可见');
    }

    /* 2. 答对一题：标绿、显示解析、得分 +1 */
    await pickLesson(page, 0);
    const q0 = await page.evaluate(() => window.LESSONS[0].quiz.map(q => q.ans));
    const total0 = q0.length;
    await clickOpt(page, 0, q0[0]);
    let st = await quizState(page);
    ok(st.correctIdx[0] === q0[0], '答对：选项标为正确');
    ok(st.explainVisible[0], '答对：解析展开');
    ok((await page.evaluate(() => document.querySelector('.quiz-q .explain').textContent)).indexOf('正确。') === 0, '答对：解析以「正确。」开头');
    ok(st.disabled[0], '答对：该题选项锁定');
    ok(st.scoreText.indexOf('1 / ' + total0) >= 0, '答对：得分显示 ' + st.scoreText);

    /* 3. 答错一题：标红 + 同时标出正确项，解析给出正确答案 */
    const wrongPick = (q0[1] + 1) % 4;
    await clickOpt(page, 1, wrongPick);
    st = await quizState(page);
    ok(st.wrongIdx[1] === wrongPick, '答错：所选项标为错误');
    ok(st.correctIdx[1] === q0[1], '答错：同时标出正确项');
    const ex1 = await page.evaluate(() => {
      const b = document.querySelectorAll('#lesson-quiz .quiz-q')[1];
      return { text: b.querySelector('.explain').textContent, cls: b.querySelector('.explain').className };
    });
    ok(ex1.text.indexOf('正确答案 ' + String.fromCharCode(65 + q0[1]) + '。') >= 0, '答错：解析给出正确答案');
    ok(ex1.cls.indexOf('no') >= 0, '答错：解析用错误配色');
    ok(st.scoreText.indexOf('1 / ' + total0) >= 0, '答错：得分不增加');

    /* 顺手拍一张 README 用的自测截图：一题答对、一题答错，解析可见 */
    await page.evaluate(() => {
      const box = document.getElementById('lesson-quiz-wrap');
      const sc = document.getElementById('lesson-scroll');
      if (sc && box) sc.scrollTop = Math.max(0, box.offsetTop - 24);
    });
    await sleep(250);
    await page.screenshot({ path: path.join(ROOT, 'docs/screenshots/lesson-quiz.png') });

    /* 4. 全部答对：满分、进度条拉满、最好成绩落盘（先重做，清掉上面故意答错的那题） */
    await page.click('#lesson-quiz-reset');
    await sleep(150);
    await page.evaluate(() => {
      const quiz = window.LESSONS[0].quiz;
      document.querySelectorAll('#lesson-quiz .quiz-q').forEach((box, i) => {
        box.querySelectorAll('.opt')[quiz[i].ans].click();
      });
    });
    await sleep(200);
    st = await quizState(page);
    ok(st.scoreText.indexOf(total0 + ' / ' + total0 + ' 分') >= 0, '满分：得分显示 ' + st.scoreText);
    ok(st.fill === '100%', '满分：进度条拉满（' + st.fill + '）');
    const saved = await page.evaluate(() => JSON.parse(window.localStorage.getItem('mcu51.quiz.v1') || '{}'));
    ok(saved[ids[0]] && saved[ids[0]].right === total0, '满分：最好成绩写入本地（' + JSON.stringify(saved[ids[0]]) + '）');

    /* 5. 重新载入页面，最好成绩仍在 */
    await page.reload({ waitUntil: 'load' });
    await sleep(600);
    await openNotes(page);
    await pickLesson(page, 0);
    st = await quizState(page);
    ok(st.bestText.indexOf(String(total0) + ' / ' + total0) >= 0, '重进页面：显示最好成绩「' + st.bestText + '」');
    ok(st.scoreText.indexOf('共 ' + total0 + ' 题') >= 0, '重进页面：本次得分已清零');

    /* 6. 重做按钮：清空选择与解析 */
    await clickOpt(page, 0, q0[0]);
    await page.click('#lesson-quiz-reset');
    await sleep(200);
    st = await quizState(page);
    ok(st.correctIdx.every(v => v < 0) && st.wrongIdx.every(v => v < 0), '重做：清除对错标记');
    ok(st.explainVisible.every(v => !v), '重做：收起解析');
    ok(st.disabled.every(v => !v), '重做：选项重新可点');
    ok(st.scoreText.indexOf('共 ' + total0 + ' 题') >= 0, '重做：得分回到未答状态');
    ok(st.bestText.indexOf('/') > 0, '重做：最好成绩保留');

    /* 7. 390 宽：选项不溢出、可点 */
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await sleep(400);
    await pickLesson(page, 21);
    const mobile = await page.evaluate(() => {
      const opt = document.querySelector('#lesson-quiz .opt').getBoundingClientRect();
      return {
        doc: document.documentElement.scrollWidth,
        view: document.documentElement.clientWidth,
        w: opt.width,
        h: opt.height,
        right: opt.right
      };
    });
    ok(mobile.h >= 24, '390 宽：选项高度 ' + Math.round(mobile.h) + 'px 可点');
    ok(mobile.right <= mobile.view + 1, '390 宽：选项没被挤出屏幕');
    ok(mobile.doc <= mobile.view + 1, '390 宽：不横向溢出（' + mobile.doc + '/' + mobile.view + '）');

    /* 8. 硬件篇自测：标题与题头不再出现旧章节编号 */
    await page.setViewport({ width: 1440, height: 940, deviceScaleFactor: 1 });
    await page.goto(HW, { waitUntil: 'load' });
    await sleep(600);
    const hw = await page.evaluate(() => {
      const t = document.querySelector('#page-quiz h2');
      const chs = Array.prototype.map.call(document.querySelectorAll('#quiz-list .qchapter'), e => e.textContent);
      return { title: t ? t.textContent : '', chs };
    });
    ok(hw.title === '硬件基础自测', '硬件篇：标题为「硬件基础自测」');
    ok(hw.chs.length > 0 && hw.chs.every(c => !/^第|章$/.test(c) && !/^\d/.test(c)), '硬件篇：题头不再带章节号（' + hw.chs.slice(0, 3).join(' / ') + '）');

    ok(errors.length === 0, '全程没有 JS 异常' + (errors.length ? '：' + errors.join(' | ') : ''));
    console.log('\n全部通过（' + pass + ' 项）');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e.stack || e); process.exit(1); });