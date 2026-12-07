/* 2.3.11 STC8 切芯、ADC/PCA 与导出验收：
   第四颗芯片能新建、能跑 P4/UART1、板级 ADC/PCA、引脚板标 LQFP64 预览，C51 / SDCC 都能导出。 */
const puppeteer = require('puppeteer');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const OUT = path.join(ROOT, 'docs', 'screenshots');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0;

function ok(cond, msg) {
  if (!cond) throw new Error('FAIL: ' + msg);
  pass++;
  console.log('PASS ' + msg);
}

async function setCode(page, src) {
  await page.evaluate(s => {
    const el = document.getElementById('code');
    el.value = s;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, src);
  await sleep(320);
}

async function chooseChip(page, chipId) {
  await page.click('#chip-btn');
  await sleep(180);
  await page.click('#chip-menu .chip-opt[data-chip-id="' + chipId + '"]');
  await sleep(320);
}

(async () => {
  const browser = await puppeteer.launch({ headless: 'new' });
  const errors = [];
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('console', m => {
      if (m.type() !== 'error') return;
      const t = m.text();
      if (t.indexOf('manifest.webmanifest') >= 0 || t.indexOf('ERR_FAILED') >= 0) return;
      errors.push('console: ' + t);
    });

    await page.goto(URL, { waitUntil: 'load' });
    await page.waitForSelector('#code', { timeout: 15000 });
    await sleep(500);

    await chooseChip(page, 'stc8a8k64s4a12');
    const dialog = await page.evaluate(() => ({
      open: document.getElementById('dlg-chip').classList.contains('on'),
      title: document.getElementById('chip-dlg-title').textContent,
      body: document.getElementById('chip-dlg-msg').textContent,
      all: document.getElementById('dlg-chip').textContent
    }));
    ok(dialog.open, 'STC8 切芯弹窗已打开');
    ok(/STC8A8K64S4A12/.test(dialog.title + dialog.body), '弹窗写明目标芯片是 STC8A8K64S4A12');
    ok(!/只读试用/.test(dialog.all), '弹窗不再有只读试用入口');
    const menuText = await page.$eval('#chip-menu .chip-opt[data-chip-id="stc8a8k64s4a12"]', el => el.textContent);
    ok(/STC8A8K64S4A12/.test(menuText) && /预览/.test(menuText), '芯片菜单标明预览：' + menuText);

    await page.click('#chip-new');
    await sleep(800);
    const created = await page.evaluate(() => {
      const p = JSON.parse(localStorage.getItem('c51lab.project.v1.free') || 'null');
      return {
        chip: p && p.chipId,
        name: p && p.name,
        value: document.getElementById('chip-select').value,
        label: document.getElementById('chip-btn-label').textContent,
        status: document.getElementById('status').textContent,
        statusError: document.getElementById('status').classList.contains('error'),
        build: document.getElementById('build-log').textContent,
        dialogOpen: document.getElementById('dlg-chip').classList.contains('on')
      };
    });
    ok(created.chip === 'stc8a8k64s4a12', '新建工程 chipId 是 STC8');
    ok(created.value === 'stc8a8k64s4a12' && created.label === 'STC8A8K64S4A12',
      '下拉与自绘按钮都显示 STC8A8K64S4A12');
    ok(!created.dialogOpen, '新建后切芯弹窗已收起');
    ok(!created.statusError, '新建 STC8 空白工程不是编译失败：' + created.status);
    ok(/空白工程/.test(created.build), '空白工程构建日志给出下一步提示，不冒充编译结果');

    const board = await page.evaluate(() => {
      const group = document.getElementById('dev-group-stc15');
      const visible = rows => Array.from(rows).filter(r => !r.hidden);
      const pwmRows = visible(group.querySelectorAll('.dev-pwm-row'));
      const ccpRows = visible(Array.from(group.querySelectorAll('[id^="ccp-p"]')).map(el => el.parentNode));
      const adcRows = visible(group.querySelectorAll('.dev-adc-grid .dev-range'));
      return {
        hidden: group.hidden,
        sliders: adcRows.length,
        labels: adcRows.map(r => r.querySelector('span').textContent),
        pwmRows: pwmRows.length,
        ccpRows: ccpRows.length,
        pwmPins: pwmRows.map(r => r.querySelector('b').textContent),
        ccpPins: ccpRows.map(r => r.querySelector('b').textContent),
        adcMax: document.getElementById('adc-0').max,
        adc15: {
          disabled: document.getElementById('adc-15').disabled,
          value: document.getElementById('adc-15').value,
          out: document.getElementById('adc-15-v').textContent,
          fixed: document.getElementById('adc-15').closest('.dev-range').classList.contains('is-fixed')
        },
        adcNote: document.getElementById('adc-note').textContent,
        sigOptions: document.getElementById('pca-sig-ch').options.length
      };
    });
    ok(board.hidden === false, 'STC8 板级 ADC/PCA 分组展开');
    ok(board.sliders === 16, 'STC8 板级显示 16 路可见 ADC 滑杆，实际 ' + board.sliders);
    ok(board.labels.join(',') === 'P1.0,P1.1,P1.2,P1.3,P1.4,P1.5,P1.6,P1.7,P0.0,P0.1,P0.2,P0.3,P0.4,P0.5,P0.6,内部 1.344V',
      'ADC 标签按通道映射排列：' + board.labels.join(','));
    ok(board.adc15.disabled === true && board.adc15.fixed === true,
      '通道 15 是片内基准，滑杆锁死并标成固定行');
    ok(board.adc15.value === '1101' && board.adc15.out === '1101',
      '通道 15 显示按 Vcc 5.00V 折算的码值 1101，实际 ' + board.adc15.value + '/' + board.adc15.out);
    ok(/1\.344V/.test(board.adcNote) && /1101/.test(board.adcNote),
      'ADC 说明写明 15 号通道是内部 1.344V 基准：' + board.adcNote);
    ok(board.pwmRows === 4 && board.ccpRows === 4, 'STC8 PCA 卡片显示 4 路 CCP，实际 ' + board.pwmRows + '/' + board.ccpRows);
    ok(board.pwmPins.join(',') === 'P1.7,P1.6,P1.5,P1.4', 'PWM 默认引脚为 CCP0~3：' + board.pwmPins.join(','));
    ok(board.ccpPins.join(',') === 'P1.7,P1.6,P1.5,P1.4', 'CCP 默认引脚为 CCP0~3：' + board.ccpPins.join(','));
    ok(board.adcMax === '4095', '12 位 ADC 滑杆量程到 4095，实际 ' + board.adcMax);
    ok(board.sigOptions === 4, '波形源可选 4 路 CCP，实际 ' + board.sigOptions);

    // 引脚板：40 脚预览板仍只画 P0~P3，但丝印和副标题要标 LQFP64 预览
    await page.evaluate(() => document.querySelector('.nav-item[data-page="board"]').click());
    await sleep(300);
    await page.click('#board-view-tabs button[data-view="pin"]');
    await sleep(1200);
    const hwFrame = page.frames().find(f => /hardware\.html\?/.test(f.url()) && /pindemo/.test(f.url()));
    ok(!!hwFrame, 'STC8 引脚板 iframe 已加载');
    const hw = await hwFrame.evaluate(() => ({
      chipId: window.__pin.state().chipId,
      sub: document.getElementById('pin-chip-sub').textContent,
      silk: document.getElementById('chip-silk-name').textContent
    }));
    ok(hw.chipId === 'stc8a8k64s4a12', '引脚板 iframe 收到 STC8 chipId');
    ok(/STC8A8K64S4A12/.test(hw.sub) && /LQFP64/.test(hw.sub), '引脚板副标题带 STC8A8K64S4A12 与 LQFP64：' + hw.sub);
    ok(/STC8A8K64S4A12 · LQFP64/.test(hw.silk) && /预览/.test(hw.silk), '芯片丝印标明 LQFP64 预览：' + hw.silk);
    await page.screenshot({ path: path.join(OUT, 'chip8-pin-preview.png') });

    // 回 IDE，C51 与 SDCC 导出都要弹确认框并真正调用构建
    await page.evaluate(() => document.querySelector('.nav-item[data-page="code"]').click());
    await sleep(300);
    await page.evaluate(() => {
      const orig = window.C51ToolchainExport.build;
      window.__exportSnapshots = [];
      window.C51ToolchainExport.build = function (snapshot, kind) {
        window.__exportSnapshots.push({
          chipId: snapshot.chipId,
          chipName: snapshot.chipName,
          kind: kind
        });
        return orig(snapshot, kind);
      };
      HTMLAnchorElement.prototype.click = function () {};
    });

    async function openExport(label) {
      await page.click('#src-badge');
      await sleep(150);
      const clicked = await page.evaluate((text) => {
        const b = Array.from(document.querySelectorAll('#src-menu button'))
          .find(x => x.textContent.indexOf(text) >= 0);
        if (!b) return false;
        b.click();
        return true;
      }, label);
      await sleep(250);
      return clicked;
    }

    ok(await openExport('导出 C51 工程'), '找到导出 C51 工程菜单');
    let exportMsg = await page.$eval('#dlg-msg', el => el.textContent);
    ok(await page.$eval('#dlg', el => el.classList.contains('on')), 'STC8 C51 导出弹出确认框');
    ok(/STC8A8K64S4A12/.test(exportMsg), 'C51 确认框显示 STC8A8K64S4A12');
    ok(/包内自带/.test(exportMsg) && /REGX52\.H/.test(exportMsg), 'C51 确认框说明包内芯片头与兼容垫片');
    await page.click('#dlg-ok');
    await sleep(500);
    let exported = await page.evaluate(() => ({
      snapshots: window.__exportSnapshots,
      log: document.getElementById('console').innerText
    }));
    ok(exported.snapshots.length === 1 && exported.snapshots[0].chipId === 'stc8a8k64s4a12'
      && exported.snapshots[0].kind === 'keil', 'C51 导出快照是 STC8 / keil');
    ok(/目标器件 STC8A8K64S4A12/.test(exported.log), 'C51 成功日志显示 STC8 目标器件');
    ok(/STC8A8K64S4A12\.H/.test(exported.log) && /包内自带/.test(exported.log),
      'C51 成功日志提示芯片头与 Include Paths');

    ok(await openExport('导出 SDCC 工程'), '找到导出 SDCC 工程菜单');
    exportMsg = await page.$eval('#dlg-msg', el => el.textContent);
    ok(/STC8A8K64S4A12/.test(exportMsg) && /芯片头/.test(exportMsg), 'SDCC 确认框显示 STC8 与芯片头');
    ok(/扩展 RAM 宏/.test(exportMsg) === false, 'STC8 SDCC 确认框不再声称带扩展 RAM 宏');
    await page.click('#dlg-ok');
    await sleep(500);
    exported = await page.evaluate(() => ({
      snapshots: window.__exportSnapshots,
      log: document.getElementById('console').innerText
    }));
    ok(exported.snapshots.length === 2 && exported.snapshots[1].chipId === 'stc8a8k64s4a12'
      && exported.snapshots[1].kind === 'sdcc', 'SDCC 导出快照是 STC8 / sdcc');
    ok(/目标芯片 STC8A8K64S4A12/.test(exported.log), 'SDCC 成功日志显示 STC8 目标芯片');
    ok(/预览版/.test(exported.log) === false, '导出日志不再提示预览版暂不导出');

    // 跑一段最简程序：P4 可写，UART1 方式 1 用 T1 发 S
    await setCode(page, [
      'sbit LED = P4^0;',
      'void main(){',
      '  P4=0xFE;',
      '  SCON=0x50;',
      '  AUXR=0x00;',
      '  TMOD=0x20;',
      '  TH1=0xFD;',
      '  TR1=1;',
      '  while(1){ SBUF=\'S\'; while(!TI); TI=0; }',
      '}'
    ].join('\n'));
    await page.click('#btn-run');
    await sleep(1600);
    await page.click('#bottom-tabs button[data-tab="serial"]');
    await sleep(500);
    const run = await page.evaluate(() => ({
      status: document.getElementById('status').textContent,
      serial: document.getElementById('serial-out').textContent,
      problems: !document.getElementById('build-problems').hidden,
      build: document.getElementById('build-log').textContent,
      log: document.getElementById('console').innerText
    }));
    ok(/运行中/.test(run.status), 'STC8 程序进入运行中：' + run.status);
    ok(!run.problems, 'STC8 程序没有编译问题');
    ok(run.serial.indexOf('S') >= 0, 'UART1 从 SBUF 发出 S，串口监视器收到');
    ok(!/编译失败/.test(run.log), '控制台没有编译失败');
    ok(/Build target 'STC8A8K64S4A12'/.test(run.build),
      '编译日志的 Build target 是 STC8A8K64S4A12');
    await page.screenshot({ path: path.join(OUT, 'chip8-run-serial.png') });

    await setCode(page, [
      'void main(){',
      '  CMOD=0x00; CCAPM0=0x42;',
      '  CCAP0H=0x80; CCAP0L=0x80;',
      '  CCON=0x40;',
      '  while(1){ Delay(1); }',
      '}'
    ].join('\n'));
    await page.click('#btn-run');
    await sleep(1200);
    await page.evaluate(() => document.querySelector('.nav-item[data-page="board"]').click());
    await sleep(300);
    const pwmLive = await page.evaluate(() => ({
      status: document.getElementById('status').textContent,
      pin: document.getElementById('pwm-p0').textContent,
      value: document.getElementById('pwm-v0').textContent,
      out: document.getElementById('pwm-out').textContent,
      problems: !document.getElementById('build-problems').hidden
    }));
    ok(/运行中/.test(pwmLive.status), 'STC8 PCA PWM 程序进入运行中：' + pwmLive.status);
    ok(!pwmLive.problems, 'STC8 PCA PWM 程序没有编译问题');
    ok(pwmLive.pin === 'P1.7' && pwmLive.value === '50.0%' && pwmLive.out === '输出中',
      'CCP0 在 P1.7 输出 50.0% 占空比：' + pwmLive.pin + ' / ' + pwmLive.value + ' / ' + pwmLive.out);

    // 板级 SPI 与串口2：STC8 的第四组 SPI 引脚、T2 波特率和 P_SW2 引脚都要显示出来
    await page.evaluate(() => document.querySelector('.nav-item[data-page="code"]').click());
    await sleep(300);
    await setCode(page, [
      'void main(){',
      '  P_SW1=0x0C;',
      '  SPCTL=0xD0;',
      '  SPDAT=0x9F; while(!SPIF); SPIF=0;',
      '  SPDAT=0xFF; while(!SPIF); SPIF=0;',
      '  AUXR=0x14; T2H=0xFF; T2L=0xE8;',
      '  S2CON=0x10; S2BUF=\'K\'; while(!S2TI);',
      '  while(1){ Delay(1); }',
      '}'
    ].join('\n'));
    await page.click('#btn-pause');
    await sleep(250);
    await page.click('#btn-run');
    await sleep(1800);
    await page.evaluate(() => document.querySelector('.nav-item[data-page="board"]').click());
    await sleep(400);
    const ext = await page.evaluate(() => ({
      status: document.getElementById('status').textContent,
      problems: !document.getElementById('build-problems').hidden,
      spiSs: document.getElementById('spi-ss').textContent,
      spiMosi: document.getElementById('spi-mosi').textContent,
      spiMiso: document.getElementById('spi-miso').textContent,
      spiSclk: document.getElementById('spi-sclk').textContent,
      spiOut: document.getElementById('spi-out').textContent,
      spiTiming: document.getElementById('spi-timing').textContent,
      spiNote: document.getElementById('spi-note').textContent,
      u2rx: document.getElementById('uart2-rx').textContent,
      u2tx: document.getElementById('uart2-txpin').textContent,
      u2baud: document.getElementById('uart2-baud').textContent,
      u2mode: document.getElementById('uart2-mode').textContent,
      u2log: document.getElementById('uart2-log').textContent
    }));
    ok(/运行中/.test(ext.status), 'STC8 SPI + 串口2 程序进入运行中：' + ext.status);
    ok(!ext.problems, 'STC8 SPI + 串口2 程序没有编译问题');
    ok(ext.spiSs === 'P3.5' && ext.spiMosi === 'P3.4' && ext.spiMiso === 'P3.3' && ext.spiSclk === 'P3.2',
      'P_SW1=0x0C 时板级 SPI 显示第 4 组引脚：' + [ext.spiSs, ext.spiMosi, ext.spiMiso, ext.spiSclk].join('/'));
    ok(/主机/.test(ext.spiTiming) && /CPHA=0/.test(ext.spiTiming) && /2\.7 µs/.test(ext.spiTiming),
      'SPI 时序显示主机、CPHA=0、3 MHz 一字节 2.7 µs：' + ext.spiTiming);
    ok(/Flash · 2 B/.test(ext.spiOut) && /JEDEC EF 40 18/.test(ext.spiNote),
      'SPI 虚拟 Flash 完成 2 次交换：' + ext.spiOut + ' / ' + ext.spiNote);
    ok(ext.u2rx === 'P1.0' && ext.u2tx === 'P1.1', '串口2 默认引脚 P1.0/P1.1：' + ext.u2rx + '/' + ext.u2tx);
    ok(/T2/.test(ext.u2baud) && /125000/.test(ext.u2baud), '串口2 波特率来自 T2，约 125000 bps：' + ext.u2baud);
    ok(/8 位帧/.test(ext.u2mode), '串口2 显示 8 位帧：' + ext.u2mode);
    ok(/K/.test(ext.u2log), '串口2 卡片收到程序发出的 K：' + ext.u2log);

    // UART1 引脚组：P_SW1.B7:B6 切到第二组 / 第四组，串口条上的引脚要跟着变
    await page.evaluate(() => document.querySelector('.nav-item[data-page="code"]').click());
    await sleep(300);
    for (const [val, want] of [[0x40, 'RxD P3.6 · TxD P3.7'], [0xC0, 'RxD P4.3 · TxD P4.4']]) {
      await setCode(page, [
        'void main(){',
        '  P_SW1=' + val + ';',
        '  while(1){ Delay(1); }',
        '}'
      ].join('\n'));
      await page.click('#btn-pause');
      await sleep(250);
      await page.click('#btn-run');
      await sleep(1200);
      await page.click('#bottom-tabs button[data-tab="serial"]');
      await sleep(400);
      const u1 = await page.evaluate(() => {
        const el = document.getElementById('serial-pins');
        return { text: el.textContent, hidden: el.hidden };
      });
      ok(!u1.hidden && u1.text === want,
        'P_SW1=0x' + val.toString(16).toUpperCase() + ' 时串口条显示 ' + want + '，实际 ' + u1.text);
    }

    // I2C 示例工程：从工程菜单真实点进去，跑完看板级卡片与串口
    await page.evaluate(() => document.querySelector('.nav-item[data-page="code"]').click());
    await sleep(300);
    await page.click('#src-badge');
    await sleep(200);
    const hasI2cItem = await page.evaluate(() => {
      const menu = document.getElementById('src-menu');
      return Array.from(menu.querySelectorAll('button')).some(b => b.textContent.indexOf('打开 I2C 示例工程') >= 0);
    });
    ok(hasI2cItem, '工程菜单里有「打开 I2C 示例工程（STC8）」');
    await page.evaluate(() => {
      const menu = document.getElementById('src-menu');
      const btn = Array.from(menu.querySelectorAll('button'))
        .find(b => b.textContent.indexOf('打开 I2C 示例工程') >= 0);
      if (btn) btn.click();
    });
    await sleep(1600);
    const i2c = await page.evaluate(() => ({
      hidden: document.getElementById('dev-i2c-card').hidden,
      state: document.getElementById('i2c-state').textContent,
      note: document.getElementById('i2c-note').textContent,
      cmd: document.getElementById('i2c-cmd').textContent,
      ack: document.getElementById('i2c-ack').textContent,
      addr: document.getElementById('i2c-addr').textContent,
      cell: document.getElementById('i2c-cell').textContent,
      out: document.getElementById('i2c-out').textContent,
      chip: document.getElementById('chip-select').value,
      status: document.getElementById('status').textContent,
      problems: document.getElementById('build-sum').textContent
    }));
    ok(!i2c.hidden, 'I2C 示例载入后「硬件 I2C · AT24C02」卡片显示出来');
    ok(i2c.chip === 'stc8a8k64s4a12', 'I2C 示例自动切到 STC8A8K64S4A12：' + i2c.chip);
    ok(/运行中/.test(i2c.status) && /^0 Error/.test(i2c.problems),
      'I2C 示例进入运行中且没有编译错误：' + i2c.status + ' / ' + i2c.problems);
    ok(i2c.state === '空闲' && /0xA0/.test(i2c.note) && i2c.out === '运行',
      'I2C 卡片：总线空闲、标明 0xA0 写 / 0xA1 读、状态标「运行」：' + i2c.state + ' / ' + i2c.note + ' / ' + i2c.out);
    ok(i2c.cmd === 'STOP' && i2c.ack === '—',
      'I2C 卡片：最近一条命令 STOP；STOP 不带应答，应答列显示 —：' + i2c.cmd + ' / ' + i2c.ack);
    ok(i2c.addr === '0x10' && i2c.cell === '0x5A',
      'I2C 卡片：字地址 0x10 的单元里是刚写进去的 0x5A：' + i2c.addr + ' / ' + i2c.cell);
    await page.evaluate(() => document.querySelector('.nav-item[data-page="code"]').click());
    await sleep(300);
    await page.click('#bottom-tabs button[data-tab="serial"]');
    await sleep(500);
    const ser = await page.evaluate(() => document.getElementById('serial-out').textContent);
    ok(/I2C:5A/.test(ser), 'I2C 示例串口打印 I2C:5A');

    // 增强型 PWM 示例：工程菜单进入，看 8 通道卡片的引脚与占空比
    await page.evaluate(() => document.querySelector('.nav-item[data-page="code"]').click());
    await sleep(300);
    await page.click('#src-badge');
    await sleep(200);
    const hasEpwmItem = await page.evaluate(() => {
      const menu = document.getElementById('src-menu');
      return Array.from(menu.querySelectorAll('button')).some(b => b.textContent.indexOf('打开增强型 PWM 示例工程') >= 0);
    });
    ok(hasEpwmItem, '工程菜单里有「打开增强型 PWM 示例工程（STC8）」');
    await page.evaluate(() => {
      const menu = document.getElementById('src-menu');
      const btn = Array.from(menu.querySelectorAll('button'))
        .find(b => b.textContent.indexOf('打开增强型 PWM 示例工程') >= 0);
      if (btn) btn.click();
    });
    await sleep(1200);
    const epwm = await page.evaluate(() => ({
      hidden: document.getElementById('dev-epwm-card').hidden,
      out: document.getElementById('epwm-out').textContent,
      period: document.getElementById('epwm-period').textContent,
      freq: document.getElementById('epwm-freq').textContent,
      note: document.getElementById('epwm-note').textContent,
      v0: document.getElementById('epwm-v0').textContent,
      v1: document.getElementById('epwm-v1').textContent,
      pin4: document.getElementById('epwm-pin4').textContent,
      pin5: document.getElementById('epwm-pin5').textContent,
      chip: document.getElementById('chip-select').value
    }));
    ok(!epwm.hidden, 'PWM 示例载入后「增强型 PWM · 8 通道」卡片显示出来');
    ok(epwm.chip === 'stc8a8k64s4a12', 'PWM 示例自动切到 STC8A8K64S4A12：' + epwm.chip);
    ok(epwm.out === '运行' && epwm.period === '4095' && /2930|2929/.test(epwm.freq),
      'PWM 卡片：运行中、周期 4095、约 2930 Hz：' + epwm.out + ' / ' + epwm.period + ' / ' + epwm.freq);
    ok(/SYSclk\/1/.test(epwm.note), 'PWM 卡片标出时钟源 SYSclk/1：' + epwm.note);
    ok(epwm.v0 === '62.5%' && epwm.v1 === '75.0%',
      'PWM 卡片：PWM0=62.5%、PWM1=75.0%：' + epwm.v0 + ' / ' + epwm.v1);
    ok(epwm.pin4 === 'P1.4' && epwm.pin5 === 'P6.5',
      'PWM 卡片：PWM4 切到 P1.4、PWM5 切到 P6.5：' + epwm.pin4 + ' / ' + epwm.pin5);

    // 互补 + 死区：选 PWM2/3、死区 0.5 µs，卡片应显示 6 个计数与两路等占空比
    await page.evaluate(() => {
      document.getElementById('epwm-pair').value = '2';
      document.getElementById('epwm-dead').value = '0.5';
      document.getElementById('epwm-apply').click();
    });
    await sleep(600);
    const comp = await page.evaluate(() => ({
      note: document.getElementById('epwm-comp').textContent,
      v2: document.getElementById('epwm-v2').textContent,
      v3: document.getElementById('epwm-v3').textContent,
      p2: document.getElementById('epwm-pin2').textContent,
      p3: document.getElementById('epwm-pin3').textContent
    }));
    ok(/PWM2\/3/.test(comp.note) && /死区 6 计数/.test(comp.note) && /2042\/4096/.test(comp.note),
      '互补预设：0.5 µs 换算成 6 个计数、高电平 2042/4096：' + comp.note);
    ok(comp.v2 === '49.9%' && comp.v3 === '49.9%',
      '互补两路占空比相等（49.9%）：' + comp.v2 + ' / ' + comp.v3);
    ok(comp.p2 === 'P2.2' && comp.p3 === 'P2.3',
      '互补仍在默认引脚：' + comp.p2 + ' / ' + comp.p3);
    const scope = await page.evaluate(() => {
      const el = document.getElementById('epwm-scope');
      return {
        hidden: el.hidden,
        svg: !!el.querySelector('svg'),
        hi: el.querySelectorAll('rect.hi1, rect.hi2').length,
        gap: el.querySelectorAll('rect.gap').length,
        width: el.getBoundingClientRect().width
      };
    });
    ok(!scope.hidden && scope.svg && scope.hi >= 2,
      '互补波形画出来：两路矩形共 ' + scope.hi + ' 个');
    ok(scope.gap === 2, '波形标出两段死区：' + scope.gap + ' 段');

    // 四组一键：下拉选「全部四组」，八路都应改互补，波形固定看第一组
    await page.evaluate(() => {
      document.getElementById('epwm-pair').value = 'all';
      document.getElementById('epwm-dead').value = '0.5';
      document.getElementById('epwm-apply').click();
    });
    await sleep(600);
    const allComp = await page.evaluate(() => ({
      note: document.getElementById('epwm-comp').textContent,
      vals: [0, 1, 2, 3, 4, 5, 6, 7].map(i => document.getElementById('epwm-v' + i).textContent),
      labels: Array.from(document.querySelectorAll('#epwm-scope text')).map(t => t.textContent)
    }));
    ok(/四组/.test(allComp.note) && /死区 6 计数/.test(allComp.note),
      '四组预设：结果行标出四组与死区计数：' + allComp.note);
    ok(allComp.vals.every(v => v === '49.9%'),
      '八路占空比一致：' + allComp.vals.join(' / '));
    ok(allComp.labels.join(',') === 'PWM0,PWM1',
      '四组的波形带固定看第一组：' + allComp.labels.join(','));

    // 三相预设：三组各差 120°，波形带换成 PWM0/2/4 三条高边
    await page.evaluate(() => {
      document.getElementById('epwm-pair').value = 'three';
      document.getElementById('epwm-dead').value = '0.5';
      document.getElementById('epwm-apply').click();
    });
    await sleep(600);
    const threePh = await page.evaluate(() => {
      const el = document.getElementById('epwm-scope');
      return {
        note: document.getElementById('epwm-comp').textContent,
        vals: [0, 1, 2, 3, 4, 5].map(i => document.getElementById('epwm-v' + i).textContent),
        labels: Array.from(el.querySelectorAll('text')).map(t => t.textContent),
        lanes: el.querySelectorAll('rect.hi1, rect.hi2, rect.hi3').length,
        gaps: el.querySelectorAll('rect.gap').length,
        gapXs: Array.from(el.querySelectorAll('rect.gap')).map(r => r.getAttribute('x')),
        guides: el.querySelectorAll('line.guide').length,
        cur: el.querySelectorAll('rect.cur').length,
        title: el.title
      };
    });
    ok(/三相/.test(threePh.note) && /相位 0\/1365\/2731/.test(threePh.note),
      '三相预设：结果行标出三组相位：' + threePh.note);
    ok(threePh.vals.every(v => v === '49.9%'),
      '三相六路占空比一致：' + threePh.vals.join(' / '));
    ok(threePh.labels.join(',') === 'PWM0,PWM2,PWM4' && threePh.lanes >= 3 && threePh.gaps === 6,
      '三相波形：三条高边、六段死区（' + threePh.labels.join(',') + ' / '
        + threePh.lanes + ' / ' + threePh.gaps + '）');
    ok(threePh.guides === 2 && /120°/.test(threePh.title),
      '三相波形画出 1/3、2/3 两条相位参考线：' + threePh.guides);
    ok(new Set(threePh.gapXs).size >= 5,
      '跨零换向沿的死区回到左半区，没有全挤在最右端：' + threePh.gapXs.join(', '));
    const curA = await page.evaluate(() => {
      const c = document.querySelector('#epwm-scope rect.cur');
      return c ? Number(c.getAttribute('x')) : -1;
    });
    await sleep(400);
    const curB = await page.evaluate(() => {
      const c = document.querySelector('#epwm-scope rect.cur');
      return c ? Number(c.getAttribute('x')) : -1;
    });
    ok(threePh.cur === 1 && curA > 0 && curB > 0 && curA !== curB,
      '波形带有一条随计数移动的游标：' + curA + ' → ' + curB);

    // 故障注入：按住按钮 → 八路停驱动、波形压灰；松开恢复
    const faultDown = await page.evaluate(() => {
      const b = document.getElementById('epwm-fault');
      b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      const scope = document.getElementById('epwm-scope');
      return {
        out: document.getElementById('epwm-out').textContent,
        note: document.getElementById('epwm-fault-note').textContent,
        pressed: b.getAttribute('aria-pressed'),
        grey: scope.classList.contains('is-fault'),
        v0: document.getElementById('epwm-v0').textContent
      };
    });
    ok(faultDown.out === '故障高阻' && faultDown.pressed === 'true',
      '按住「注入故障」：卡片进故障高阻（' + faultDown.out + '）');
    ok(/故障高阻/.test(faultDown.note) && /FDIF 1/.test(faultDown.note),
      '故障行同步报出 FDIF：' + faultDown.note);
    ok(faultDown.grey && faultDown.v0 === '—',
      '故障时波形压灰、通道占空比收起：' + faultDown.v0);
    const faultUp = await page.evaluate(() => {
      const b = document.getElementById('epwm-fault');
      b.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }));
      const scope = document.getElementById('epwm-scope');
      return {
        out: document.getElementById('epwm-out').textContent,
        pressed: b.getAttribute('aria-pressed'),
        grey: scope.classList.contains('is-fault'),
        v0: document.getElementById('epwm-v0').textContent
      };
    });
    ok(faultUp.out === '运行' && faultUp.pressed === 'false' && !faultUp.grey,
      '松开后恢复运行、波形退出压灰：' + faultUp.out);
    ok(faultUp.v0 === '49.9%', '松开后占空比回到 49.9%：' + faultUp.v0);

    // PWM 触发 ADC 示例：ETADC 自动采样，卡片记中断 22 的通道计数，串口打 12 位值
    await page.evaluate(() => document.querySelector('.nav-item[data-page="code"]').click());
    await sleep(300);
    await page.click('#src-badge');
    await sleep(200);
    const hasAdcItem = await page.evaluate(() => {
      const menu = document.getElementById('src-menu');
      return Array.from(menu.querySelectorAll('button'))
        .some(b => b.textContent.indexOf('打开 PWM 触发 ADC 示例工程') >= 0);
    });
    ok(hasAdcItem, '工程菜单里有「打开 PWM 触发 ADC 示例工程（STC8）」');
    await page.evaluate(() => {
      const menu = document.getElementById('src-menu');
      const btn = Array.from(menu.querySelectorAll('button'))
        .find(b => b.textContent.indexOf('打开 PWM 触发 ADC 示例工程') >= 0);
      if (btn) btn.click();
    });
    await sleep(2500);
    const adcDemo = await page.evaluate(() => ({
      out: document.getElementById('epwm-out').textContent,
      note: document.getElementById('epwm-note').textContent,
      period: document.getElementById('epwm-period').textContent,
      v0: document.getElementById('epwm-v0').textContent,
      i0: document.getElementById('epwm-i0').textContent,
      hot: document.getElementById('epwm-i0').classList.contains('is-hot'),
      faultNote: document.getElementById('epwm-fault-note').textContent
    }));
    ok(adcDemo.out === '运行' && adcDemo.period === '1023' && adcDemo.v0 === '50.0%',
      'ADC 示例：周期 1023、PWM0=50.0%：' + adcDemo.period + ' / ' + adcDemo.v0);
    ok(/TADC 512/.test(adcDemo.note), 'ADC 示例的时钟行标出 TADC：' + adcDemo.note);
    ok(Number(adcDemo.i0) > 0 && adcDemo.hot,
      '中断 22 的 PWM0 计数在卡片上累加：' + adcDemo.i0);
    ok(/ENFD=0/.test(adcDemo.faultNote), '没开 ENFD 时故障行直接说注入无效：' + adcDemo.faultNote);
    await page.evaluate(() => document.querySelector('.nav-item[data-page="code"]').click());
    await sleep(300);
    await page.click('#bottom-tabs button[data-tab="serial"]');
    let adcSer = '';
    for (let i = 0; i < 40; i++) {
      adcSer = await page.evaluate(() => document.getElementById('serial-out').textContent);
      if (/[0-9A-F]{4} IRQ:[0-9A-F]{4}/.test(adcSer)) break;
      await sleep(100);
    }
    ok(/[0-9A-F]{4} IRQ:[0-9A-F]{4}/.test(adcSer), 'ADC 示例串口打出采样值与中断计数（行首可能被滚动缓冲截断）：'
      + (adcSer.split('\n')[0] || '').trim());

    // 390 宽：串口条多了一个引脚标签，不能把页面撑出横向滚动
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await sleep(400);
    const narrow = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth,
      view: document.documentElement.clientWidth,
      pinsHidden: document.getElementById('serial-pins').hidden,
      pinsRight: document.getElementById('serial-pins').getBoundingClientRect().right
    }));
    ok(!narrow.pinsHidden && narrow.pinsRight <= narrow.view + 1,
      '390 宽：引脚标签仍在屏幕内（' + narrow.pinsRight.toFixed(0) + '/' + narrow.view + '）');
    ok(narrow.doc <= narrow.view + 1,
      '390 宽：串口页不横向溢出（' + narrow.doc + '/' + narrow.view + '）');

    ok(errors.length === 0, '全程无页面错误' + (errors.length ? '：' + errors.join(' | ') : ''));
    console.log('\nSTC8 切芯与导出验收：' + pass + ' 项全过');
  } catch (e) {
    console.error('\n' + e.message);
    if (errors.length) console.error(errors.join('\n'));
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();