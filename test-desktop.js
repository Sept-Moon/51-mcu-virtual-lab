/* 真实 Electron 窗口里的桌面壳回归：菜单、键盘关闭、960 宽和一次页面动作 */
const assert = require('assert');
const path = require('path');
const { launchDesktop } = require('./tools/desktop-harness');

const VERSION = require('./package.json').version;

(async () => {
  let app;
  let count = 0;
  const pass = name => { count += 1; console.log('PASS  ' + name); };

  try {
    app = await launchDesktop({ width: 1440, height: 900, settleMs: 900 });
    const page = app.page;

    assert.ok(await page.$eval('#desktop-chrome', el => !!el && el.offsetParent !== null), '桌面标题栏应可见');
    pass('桌面标题栏可见');

    const info = await page.evaluate(() => window.c51Desktop.getAppInfo());
    assert.strictEqual(info.version, VERSION);
    pass('应用版本与 package.json 一致：' + info.version);

    /* 本机编译器校验：菜单项在、点了真跑编译器、控制台有结论 */
    await page.evaluate(() => {
      const badge = document.getElementById('src-badge');
      if (badge) badge.click();
    });
    await page.waitForSelector('#src-menu:not([hidden])');
    const menuLabels = await page.$$eval('#src-menu button', els => els.map(el => el.textContent.trim()));
    const verify = menuLabels.find(t => t.indexOf('用本机编译器校验') === 0);
    assert.ok(!!verify, '工程菜单应有本机编译器校验：' + JSON.stringify(menuLabels));
    await page.$$eval('#src-menu button', els => {
      const target = els.find(el => el.textContent.trim().indexOf('用本机编译器校验') === 0);
      if (target) target.click();
    });
    await page.waitForFunction(() => {
      const el = document.getElementById('console');
      const text = el ? el.innerText : '';
      return /本机编译器：(通过|有错误)/.test(text);
    }, { timeout: 40000 });
    const compileText = await page.evaluate(() => document.getElementById('console').innerText);
    assert.ok(/本机编译器：(通过|有错误)/.test(compileText), '编译结论应写进控制台');
    pass('本机编译器校验：菜单调起、真编译、结论入控制台');

    await page.click('#dt-menu-btn');
    await page.waitForSelector('#desktop-menu:not([hidden])');
    const labels = await page.$$eval('.dm-group', els => els.map(el => {
      const span = el.querySelector('span');
      return span ? span.textContent : '';
    }));
    assert.deepStrictEqual(labels, ['文件', '编辑', '视图', '运行', '帮助']);
    pass('根菜单为文件 / 编辑 / 视图 / 运行 / 帮助');

    await page.click('.dm-group');
    await page.waitForSelector('.dm-title');
    assert.strictEqual(await page.$eval('.dm-title', el => el.textContent), '文件');
    assert.ok(await page.$('.dm-back'), '文件子菜单应有返回按钮');
    pass('文件子菜单可打开且有返回入口');

    await page.click('.dm-back');
    await page.waitForSelector('.dm-group');
    pass('返回按钮回到根菜单');

    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.getElementById('desktop-menu').hidden);
    assert.strictEqual(await page.evaluate(() => document.activeElement && document.activeElement.id), 'dt-menu-btn');
    pass('Escape 关闭菜单并把焦点还给菜单按钮');

    await page.click('#dt-menu-btn');
    await page.waitForSelector('#desktop-menu:not([hidden])');
    await page.mouse.click(10, 10);
    await page.waitForFunction(() => document.getElementById('desktop-menu').hidden);
    pass('点击菜单外部关闭');

    await page.setViewport({ width: 960, height: 800, deviceScaleFactor: 1 });
    await new Promise(resolve => setTimeout(resolve, 300));
    const metrics = await page.evaluate(() => {
      const bar = document.querySelector('.desktop-titlebar');
      return {
        doc: document.documentElement.scrollWidth,
        win: window.innerWidth,
        bar: bar ? bar.scrollWidth : 0,
        barClient: bar ? bar.clientWidth : 0
      };
    });
    assert.ok(metrics.doc <= metrics.win + 1, '960 宽页面不应横向溢出：' + JSON.stringify(metrics));
    assert.ok(metrics.bar <= metrics.barClient + 1, '960 宽标题栏不应横向溢出：' + JSON.stringify(metrics));
    pass('960 宽标题栏和页面无横向溢出');

    await page.click('#dt-menu-btn');
    await page.waitForSelector('#desktop-menu:not([hidden])');
    const box = await page.$eval('#desktop-menu', el => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, width: window.innerWidth };
    });
    assert.ok(box.left >= 8 && box.right <= box.width - 8, '960 宽菜单应保持在视口内：' + JSON.stringify(box));
    pass('960 宽菜单不超出视口');

    const openedView = await page.$$eval('.dm-group', els => {
      const target = els.find(el => el.querySelector('span') && el.querySelector('span').textContent === '视图');
      if (!target) return false;
      target.click();
      return true;
    });
    assert.strictEqual(openedView, true);
    await page.waitForSelector('.dm-title');
    const openedBoard = await page.$$eval('.dm-item', els => {
      const target = els.find(el => el.textContent.trim() === '开发板');
      if (!target) return false;
      target.click();
      return true;
    });
    assert.strictEqual(openedBoard, true);
    await page.waitForSelector('#page-board.active');
    pass('视图 → 开发板可切页');

    /* 帮助 → 检查更新：弹窗必须出现，并且当前版本读的是真实 app 版本。
       联网结果不做断言（离线/被墙时弹窗会显示"检查失败"，那也是正确行为）。 */
    await page.click('#dt-menu-btn');
    await page.waitForSelector('#desktop-menu:not([hidden])');
    await page.$$eval('.dm-group', els => {
      const target = els.find(el => el.querySelector('span') && el.querySelector('span').textContent === '帮助');
      if (target) target.click();
    });
    await page.waitForFunction(() => {
      const title = document.querySelector('.dm-title');
      return title && title.textContent === '帮助';
    });
    const helpLabels = await page.$$eval('.dm-item', els => els.map(el => el.textContent.trim()));
    assert.ok(helpLabels.some(text => text.indexOf('检查更新') === 0), '帮助菜单应有检查更新：' + JSON.stringify(helpLabels));
    await page.$$eval('.dm-item', els => {
      const target = els.find(el => el.textContent.trim().indexOf('检查更新') === 0);
      if (target) target.click();
    });
    await page.waitForSelector('#dlg-upd.on');
    assert.ok(await page.$('#upd-cur'), '弹窗应有当前版本栏');
    pass('帮助 → 检查更新弹窗已打开');

    await page.waitForFunction(() => {
      const el = document.querySelector('#upd-state');
      const text = el ? el.textContent : '';
      return text && text.indexOf('正在连接') === -1;
    }, { timeout: 25000 });
    const updState = await page.evaluate(() => ({
      current: document.querySelector('#upd-cur').textContent.trim(),
      latest: document.querySelector('#upd-new').textContent.trim(),
      kind: document.querySelector('#upd-state').getAttribute('data-kind'),
      download: document.querySelector('#upd-download').hidden ? '' : document.querySelector('#upd-download').textContent.trim()
    }));
    assert.strictEqual(updState.current, 'v' + VERSION, '弹窗里的当前版本应是 app 版本');
    pass('检查更新显示当前版本 v' + VERSION);

    assert.ok(['fresh', 'stale', 'bad'].indexOf(updState.kind) >= 0, '检查更新应落到明确状态：' + JSON.stringify(updState));
    if (updState.kind !== 'bad') {
      assert.ok(/^v\d+\.\d+/.test(updState.latest), '最新版本应显出版本号：' + updState.latest);
      assert.ok(updState.download, '应有可点的下载/Release 按钮');
    }
    pass('检查更新落到明确状态：' + updState.kind + (updState.latest ? ' / ' + updState.latest : ''));

    await page.click('#upd-close');
    await page.waitForFunction(() => !document.querySelector('#dlg-upd').classList.contains('on'));
    pass('检查更新弹窗可关闭');

    /* 面包板页：实物元件必须能删（面板按钮 + Delete 键，包含滑杆抢焦点的情况） */
    await page.goto('file:///' + path.join(__dirname, 'hardware.html').replace(/\\/g, '/'), { waitUntil: 'load' });
    await page.waitForSelector('.nav-item[data-page="ban"]');
    const hwNav = await page.evaluate(() => ({
      items: [...document.querySelectorAll('.nav-item')].map(b => b.getAttribute('data-page')),
      quizPage: !!document.getElementById('page-quiz'),
      quizNav: !!document.querySelector('.nav-item[data-page="quiz"]'),
      quizWidgets: document.querySelectorAll('#quiz-list, .quiz-q, #btn-quiz-reset').length,
    }));
    assert.strictEqual(hwNav.items.join(','), 'lab,ban,pindemo,eda,calc', '硬件篇导航应为五个入口');
    assert.ok(!hwNav.quizNav && !hwNav.quizPage && hwNav.quizWidgets === 0, '硬件篇不应再有自测练习入口与题目');
    pass('硬件篇导航五个入口，自测练习已移除');
    await page.evaluate(() => document.querySelector('.nav-item[data-page="ban"]').click());
    await page.waitForFunction(() => document.documentElement.classList.contains('ban-mode'));

    await page.evaluate(() => {
      const b = [...document.querySelectorAll('#palette-wujian .pal-item')].find(el => el.textContent.trim() === '二极管');
      b.click();
    });
    await page.waitForFunction(() => window.__wjLiebiao().length === 1);
    assert.strictEqual(await page.$eval('#param-title', el => el.textContent), '实物元件参数');
    assert.ok(await page.evaluate(() => {
      const b = [...document.querySelectorAll('#param-list button')].find(el => el.textContent.trim() === '删除这个元件');
      if (!b) return false;
      b.click();
      return true;
    }), '实物元件面板应有删除按钮');
    await page.waitForFunction(() => window.__wjLiebiao().length === 0);
    pass('面包板实物元件可用面板按钮删除');

    await page.evaluate(() => {
      const b = [...document.querySelectorAll('#palette-wujian .pal-item')].find(el => el.textContent.trim() === '电阻');
      b.click();
    });
    await page.waitForFunction(() => window.__wjLiebiao().length === 1);
    await page.evaluate(() => {
      const s = document.querySelector('#param-list input[type="range"]');
      if (s) s.focus();
    });
    await page.keyboard.press('Delete');
    await page.waitForFunction(() => window.__wjLiebiao().length === 0);
    pass('滑杆获得焦点时 Delete 仍能删除实物元件');

    /* 引脚级仿真板：逻辑分析仪要能抓到方波，周期与程序的 Delay 对得上 */
    await page.goto('file:///' + path.join(__dirname, 'hardware.html').replace(/\\/g, '/'), { waitUntil: 'load' });
    await page.waitForSelector('.nav-item[data-page="pindemo"]');
    await page.evaluate(() => document.querySelector('.nav-item[data-page="pindemo"]').click());
    await new Promise(r => setTimeout(r, 300));
    await page.evaluate(() => window.__pin.load([
      '#include <reg52.h>',
      'void Delay(unsigned int ms) {',
      '  unsigned int i, j;',
      '  for (i = 0; i < ms; i++) for (j = 0; j < 120; j++);',
      '}',
      'void main() {',
      '  while (1) {',
      '    P1 = 0xFE; Delay(10);',
      '    P1 = 0xFF; Delay(10);',
      '  }',
      '}'
    ].join('\n')));
    await page.click('#pin-la-toggle');
    await page.select('#la-port', 'P1');
    await page.select('#la-win', '50');
    await page.select('#la-bit', '0');
    await page.click('#pin-run');
    await new Promise(r => setTimeout(r, 1200));
    await page.click('#pin-stop');
    const la = await page.evaluate(() => window.__laInfo());
    assert.ok(la.on && la.n > 20, '逻辑分析仪应在记录端口写事件');
    assert.ok(la.edges >= 4, '50ms 窗口内应抓到至少 4 次跳变，实际 ' + la.edges);
    assert.ok(Math.abs(la.periodUs - 20000) < 2000,
      '方波周期应接近 20ms（Delay 10ms 翻转），实际 ' + la.periodUs + 'us');
    assert.ok(/50 Hz/.test(la.read), '读数应显示 50 Hz，实际“' + la.read + '”');
    pass('逻辑分析仪抓到 10ms 翻转的 50Hz 方波');

    // 100us 定时器：模式 2 自动重装，中断里只翻转引脚
    await page.evaluate(() => window.__pin.reset());
    await page.evaluate(() => window.__pin.load([
      '#include <reg52.h>',
      'void T0ISR() interrupt 1 { P1 = P1 ^ 0x01; }',
      'void main() {',
      '  TMOD = 0x02; TH0 = 0x9C; TL0 = 0x9C;',
      '  ET0 = 1; EA = 1; TR0 = 1;',
      '  while (1) { Delay(50); }',
      '}'
    ].join('\n')));
    await page.click('#pin-run');
    await new Promise(r => setTimeout(r, 900));
    await page.click('#pin-stop');
    const la2 = await page.evaluate(() => window.__laInfo());
    assert.ok(la2.edges >= 20, '100us 定时器在 10ms 窗口内应有 20 次以上跳变，实际 ' + la2.edges);
    assert.ok(Math.abs(la2.periodUs - 200) < 30,
      '100us 中断应得到 200us 方波周期，实际 ' + la2.periodUs + 'us');
    assert.ok(/5 kHz/.test(la2.read), '读数应显示 5 kHz，实际“' + la2.read + '”');
    assert.ok(/%\s/.test(la2.read), '读数应同时给出占空比');
    pass('100us 定时器得到 5kHz 方波并正确量出占空比');

    // 引脚板芯片同步：STC15 工程下 IE2/T2 中断要真的能跑，丝印与详情跟随切换
    await page.evaluate(() => window.__pin.load([
      '#include <REGX52.H>',
      'void T2ISR() interrupt 12 { P1 = P1 ^ 0x01; }',
      'void main() {',
      '  AUXR = 0x10; T2H = 0xFC; T2L = 0x18;',
      '  IE2 = 0x04; EA = 1;',
      '  while (1) { }',
      '}'
    ].join('\n'), 'stc15f2k60s2'));
    const pinChip = await page.evaluate(() => ({
      state: window.__pin.state(),
      sub: document.getElementById('pin-chip-sub').textContent,
      silk: document.getElementById('chip-silk-name').textContent
    }));
    assert.strictEqual(pinChip.state.chipId, 'stc15f2k60s2', '引脚板应记住 STC15 芯片');
    assert.ok(/STC15F2K60S2/.test(pinChip.sub), '详情应显示 STC15，实际“' + pinChip.sub + '”');
    assert.ok(/STC15F2K60S2/.test(pinChip.silk), '芯片丝印应显示 STC15，实际“' + pinChip.silk + '”');
    await page.click('#pin-run');
    await new Promise(r => setTimeout(r, 700));
    const stcRun = await page.evaluate(() => ({
      state: window.__pin.state(),
      msg: document.getElementById('pin-msg').textContent
    }));
    assert.ok(stcRun.state.running, 'STC15 的 IE2/T2 程序应能跑起来，提示“' + stcRun.msg + '”');
    assert.ok(!/编译失败|错误|IE2/.test(stcRun.msg), '不应出现 IE2/T2 编译错误，实际“' + stcRun.msg + '”');
    await page.click('#pin-stop');
    pass('引脚板跟随 STC15：IE2/T2 可运行，详情与丝印同步');

    // 面包板：电池 + 220Ω + LED，节点电压应等于恒压降模型的解析解
    await page.evaluate(() => document.querySelector('.nav-item[data-page="ban"]').click());
    await new Promise(r => setTimeout(r, 250));
    await page.evaluate(() => { const b = document.querySelector('#palette-breadboard button'); if (b) b.click(); });
    await new Promise(r => setTimeout(r, 250));
    await page.evaluate(() => {
      const ban = window.__banLieBiao()[0];
      const addr = (qu, lie, wei) => ban.id + ':' + qu + ':' + lie + ':' + wei;
      const put = (kind, lie) => {
        const w = window.__banKongWeiZhi(addr('shang', lie, 0));
        return window.__fangWujianAt(kind, w.x, w.y);
      };
      const dc = put('dianchi', 10), r = put('dianzu', 15), led = put('led', 21);
      const pins = window.__wjLiebiao(), byId = id => pins.filter(x => x.id === id)[0];
      window.__lianKong(byId(dc.id).yinjiao[0], byId(r.id).yinjiao[0]);
      window.__lianKong(byId(r.id).yinjiao[1], byId(led.id).yinjiao[0]);
      window.__lianKong(byId(led.id).yinjiao[1], byId(dc.id).yinjiao[1]);
    });
    await new Promise(r => setTimeout(r, 250));
    const mna = await page.evaluate(() => window.__mna());
    assert.ok(mna.ok, '面包板 MNA 应能求解，实际 ' + JSON.stringify(mna));
    const dianchi = mna.yuanjian.filter(y => y.kind === 'dianchi')[0];
    const dianzu = mna.yuanjian.filter(y => y.kind === 'dianzu')[0];
    const led = mna.yuanjian.filter(y => y.kind === 'led')[0];
    assert.ok(Math.abs(dianchi.va - 9) < 0.01, '电池正端应为 9V，实际 ' + dianchi.va);
    assert.ok(Math.abs(dianchi.vb) < 0.01, '电池负端应为参考地 0V，实际 ' + dianchi.vb);
    assert.ok(Math.abs(dianzu.dianliu - (9 - 1.9) / 221) < 0.002,
      '电阻电流应 ≈32mA，实际 ' + dianzu.dianliu);
    assert.ok(led.zhengPian && led.cha > 1.8 && led.cha < 2.1, 'LED 应正偏且压降约 1.9V，实际 ' + led.cha);
    assert.ok(/MNA/.test(await page.$eval('#readout', el => el.innerText)), '右栏应出现节点电压（MNA）结论');
    pass('面包板节点电压与支路电流（MNA）');

    // HEX：导入机器码、反汇编 PC 高亮、指令单步、T0 中断
    await page.evaluate(() => document.querySelector('.nav-item[data-page="pindemo"]').click());
    await new Promise(r => setTimeout(r, 250));
    const hexBin = await page.evaluate(() => {
      const rec = (addr, bytes) => {
        const body = [bytes.length, (addr >> 8) & 255, addr & 255, 0].concat(bytes);
        const sum = body.reduce((a, b) => a + b, 0) & 255;
        return ':' + body.concat((256 - sum) & 255)
          .map(b => b.toString(16).toUpperCase().padStart(2, '0')).join('');
      };
      window.__pin.loadHex([
        rec(0, [0x02, 0x00, 0x10]), rec(0x0B, [0xB2, 0x90, 0x32]),
        rec(0x10, [0x75, 0x89, 0x02]), rec(0x13, [0x75, 0x8C, 0xA6]),
        rec(0x16, [0x75, 0x8A, 0xA6]), rec(0x19, [0xD2, 0x8C]),
        rec(0x1B, [0xD2, 0xAF]), rec(0x1D, [0xD2, 0xA9]),
        rec(0x1F, [0x80, 0xFE]), ':00000001FF'
      ].join('\n'), 'timer_t0.hex');
      return window.__pin.hexState();
    });
    assert.ok(hexBin && hexBin.pc === 0 && hexBin.lines >= 8, 'HEX 应载入并反汇编，实际 ' + JSON.stringify(hexBin));
    await page.click('#pin-asm-step');
    const hexStep = await page.evaluate(() => window.__pin.hexState());
    assert.ok(hexStep.pc === 0x10, '单步 LJMP 后 PC 应到 0x0010，实际 0x' + hexStep.pc.toString(16));
    const hexRun = await page.evaluate(() => {
      const bits = [];
      for (let i = 0; i < 80; i++) { window.__pin.hexStep(50); bits.push(window.__pin.hexState().P1 & 1); }
      let edges = 0;
      for (let i = 1; i < bits.length; i++) if (bits[i] !== bits[i - 1]) edges++;
      return { edges: edges, st: window.__pin.hexState(), asm: document.getElementById('pin-asm').innerText };
    });
    assert.ok(hexRun.edges >= 8, 'HEX 里 T0 中断应持续翻转 P1.0，实际边沿 ' + hexRun.edges);
    assert.ok(/TR0/.test(hexRun.asm) && /ET0/.test(hexRun.asm), '反汇编应把位地址翻成 TR0/ET0 符号');
    const curRows = await page.evaluate(() => document.querySelectorAll('#pin-asm .ax-row.cur').length);
    assert.ok(curRows === 1, '反汇编当前行应唯一高亮，实际 ' + curRows);
    pass('HEX 导入、反汇编与指令级单步（含 T0 中断）');

    console.log('\n桌面壳回归通过：' + count + ' 项');
  } catch (e) {
    console.error('FAIL  桌面壳回归：' + (e && e.stack ? e.stack : e));
    process.exitCode = 1;
  } finally {
    if (app) await app.stop();
  }
})();
