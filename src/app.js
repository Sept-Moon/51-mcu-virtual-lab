/* 界面与渲染：把 VM / 硬件模型接到页面上 */
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var $ = function (id) { return document.getElementById(id); };
  /* 定宽十六进制：板级面板显示地址/字节值用，避免 0xA 这类短写把列宽顶歪 */
  var hexPad = function (v, w) {
    var s = (v >>> 0).toString(16).toUpperCase().slice(-(w || 2));
    while (s.length < (w || 2)) s = '0' + s;
    return s;
  };
  var ENC = (typeof C51Encoding !== 'undefined' && C51Encoding)
    || (typeof window !== 'undefined' && window.C51Encoding) || null;
  if (!ENC) {
    /* 单测/极简宿主里可能只加载 app.js；保留最基本的 UTF-8 兜底，编码功能不崩。 */
    ENC = {
      normalizeEncoding: function (v) { return String(v || 'UTF-8'); },
      normalizeBom: function (e, b) { return !!b; },
      label: function (e, b) { return String(e || 'UTF-8') + (b ? '+BOM' : ''); },
      selectValue: function (e, b) { return String(e || 'UTF-8') + (b ? '-BOM' : ''); },
      fromSelect: function () { return { encoding: 'UTF-8', bom: false }; },
      detectEol: function () { return 'lf'; },
      normalizeNewlines: function (s) { return String(s == null ? '' : s).replace(/\r\n?/g, '\n'); },
      decodeAuto: function (buf) { return { text: new TextDecoder('utf-8').decode(buf), encoding: 'UTF-8', bom: false, eol: 'lf', uncertain: true }; },
      encode: function (s) { return new TextEncoder().encode(String(s == null ? '' : s)); }
    };
  }

  var codeEl = $('code'), gutter = $('gutter'), consoleEl = $('console');
  var vm = null, hw = null, state = 'stopped', speed = 1;
  /* 代码在上次 build 之后又改过：旧 VM 不会自动重编译，继续跑的是旧程序 */
  var codeStale = false;
  var ledEls = [], ledHalo = [], segEls = [], dpEls = [], lcdLines = [], keyEls = {}, buzzerEl = null, buzzerText = null;
  var lcd1602Group = null, lcd64Group = null, lcd64Lines = [], lcdKindLabel = null;
  var lcdKind = '1602', nrfOn = false, rLcdKind = '';
  var fanRotor = null, fanText = null, fanAngle = 0;
  var dotEls = [];
  var portBits = {}, portHex = {};
  var lastGutterLine = -1;
  var storageWarned = false, storageRetryAt = 0, storageNotice = null;
  /* 本次运行里看门狗/软件复位触发过几次；手动点运行或复位时清零 */
  var wdtRestarts = 0;
  /* 片内 EEPROM 的内容要跨“复位/重新编译”保留，否则按一下复位就把学生存进去的数擦了，
     和真芯片行为不符。整个页面生命周期内只丢一次（刷新页面才回到全 FF）。 */
  var eepromCache = null;

  /* ---------------- 控制台 ---------------- */
  function log(msg, cls) {
    var d = document.createElement('div');
    if (cls) d.className = cls;
    d.textContent = msg;
    consoleEl.appendChild(d);
    consoleEl.scrollTop = consoleEl.scrollHeight;
    while (consoleEl.childNodes.length > 200) consoleEl.removeChild(consoleEl.firstChild);
  }

  /* 轻量操作反馈：保存工程后浮一条 2.5s 的 iOS 提示，不打断当前操作 */
  var toastEl = $('ios-toast'), toastText = $('ios-toast-text'), toastTimer = 0;
  function showToast(msg) {
    if (!toastEl) return;
    if (toastText) toastText.textContent = msg;
    toastEl.hidden = false;
    toastEl.classList.remove('on');
    if (window.requestAnimationFrame) {
      window.requestAnimationFrame(function () { toastEl.classList.add('on'); });
    } else {
      toastEl.classList.add('on');
    }
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.hidden = true;
      toastEl.classList.remove('on');
      toastTimer = 0;
    }, 2500);
  }

  /* 本地自动保存失败：不能只往控制台丢一行字，否则用户会以为代码已经存住了 */
  function showStorageNotice() {
    if (storageNotice || !document.body) return;
    var box = document.createElement('div');
    box.className = 'notice storage-notice';
    box.setAttribute('role', 'alert');
    box.setAttribute('aria-live', 'assertive');

    var text = document.createElement('div');
    text.className = 'notice-text';
    text.textContent = '自动保存失败：浏览器本地存储可能已满或被禁用。代码还在编辑器里，但刷新或关闭页面会丢；请先导出工程备份。';

    var actions = document.createElement('div');
    actions.className = 'notice-actions';

    var exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'play sm';
    exportBtn.textContent = '导出工程';
    exportBtn.onclick = function () { exportProjectFile(); };

    var retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'ghost';
    retryBtn.textContent = '重试';
    retryBtn.onclick = function () {
      storageRetryAt = 0;
      if (!saveProject()) log('仍然无法写入本地存储，请先导出工程。', 'err');
    };

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ghost';
    closeBtn.textContent = '\u00d7';
    closeBtn.setAttribute('aria-label', '关闭保存失败提示');
    closeBtn.onclick = function () {
      if (storageNotice && storageNotice.parentNode) storageNotice.parentNode.removeChild(storageNotice);
      storageNotice = null;
    };

    actions.appendChild(exportBtn);
    actions.appendChild(retryBtn);
    actions.appendChild(closeBtn);
    box.appendChild(text);
    box.appendChild(actions);
    document.body.appendChild(box);
    storageNotice = box;
  }

  function clearStorageNotice() {
    storageWarned = false;
    storageRetryAt = 0;
    if (storageNotice && storageNotice.parentNode) storageNotice.parentNode.removeChild(storageNotice);
    storageNotice = null;
  }

  /* ---------------- 画开发板 ---------------- */
  function svgEl(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function svgText(parent, x, y, str, attrs) {
    var a = { x: x, y: y, 'font-size': 11, fill: '#5a6a5f', 'font-family': 'inherit' };
    for (var k in (attrs || {})) a[k] = attrs[k];
    var t = svgEl('text', a, parent);
    t.textContent = str;
    return t;
  }

  var SEG_SHAPE = {
    a: '9,5 25,5 28,8 25,11 9,11 6,8',
    g: '9,27 25,27 28,30 25,33 9,33 6,30',
    d: '9,49 25,49 28,52 25,55 9,55 6,52',
    f: '8,8 11,11 11,27 8,30 5,27 5,11',
    b: '26,8 29,11 29,27 26,30 23,27 23,11',
    e: '8,32 11,35 11,51 8,54 5,51 5,35',
    c: '26,32 29,35 29,51 26,54 23,51 23,35'
  };
  var SEG_ORDER = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

  var SILK = '#eaf2fb';
  function silk(parent, x, y, str, size, anchor, extra) {
    var a = {
      'font-size': size || 7, fill: SILK, 'text-anchor': anchor || 'start',
      'font-family': '"Microsoft YaHei", "PingFang SC", sans-serif', opacity: .95
    };
    for (var k in (extra || {})) a[k] = extra[k];
    return svgText(parent, x, y, str, a);
  }
  function box(p, x, y, w, h, r, fill, stroke, sw) {
    var a = { x: x, y: y, width: w, height: h, rx: r == null ? 2 : r, fill: fill };
    if (stroke) { a.stroke = stroke; a['stroke-width'] = sw || 1; }
    return svgEl('rect', a, p);
  }
  function circ(p, cx, cy, r, fill, stroke, sw) {
    var a = { cx: cx, cy: cy, r: r, fill: fill };
    if (stroke) { a.stroke = stroke; a['stroke-width'] = sw || 1; }
    return svgEl('circle', a, p);
  }
  /* 黄色排针（母座）：开发板上最显眼的特征之一 */
  function yellowHeader(p, x, y, n, pitch, vertical) {
    if (vertical) {
      box(p, x, y, 12, n * pitch + 2, 1.5, '#e2c235', '#a98d19', .7);
      for (var i = 0; i < n; i++) box(p, x + 3, y + 2 + i * pitch, 6, 4, .8, '#3a2f08');
    } else {
      box(p, x, y, n * pitch + 2, 12, 1.5, '#e2c235', '#a98d19', .7);
      for (var j = 0; j < n; j++) box(p, x + 2 + j * pitch, y + 3, 4, 6, .8, '#3a2f08');
    }
  }
  /* 黑色排针（母座） */
  function blackHeader(p, x, y, cols, rows, pitch) {
    box(p, x, y, cols * pitch + 3, rows * pitch + 3, 1, '#131619');
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        box(p, x + 2 + c * pitch, y + 2 + r * pitch, pitch - 2, pitch - 2, .6, '#2b3036');
      }
    }
  }

  /* ---------------- 板面悬停说明 ---------------- */
  var tipEl = $('board-tip');
  var TIP_IDLE = '悬停元件看引脚说明';
  function setTip(t) {
    if (tipEl) {
      tipEl.textContent = t || TIP_IDLE;
      if (tipEl.classList) tipEl.classList.toggle('on', !!t);
    }
  }
  var hotRegions = [];
  var nativeChipTextEl = null, nativeChipHotIndex = -1;
  function hot(x, y, w, h, tip) { hotRegions.push([x, y, w, h, tip]); }


  /* ---------------- 四角取景框：跟着鼠标下的元件走 ---------------- */
  var reticleEl = $('reticle'), reticleLabelEl = $('reticle-label');
  var lastHot = null;
  function svgNodeOf(host) {
    if (!host) return null;
    if (host.querySelector) {
      var sv = host.querySelector('svg');
      if (sv) return sv;
    }
    for (var i = 0; host.childNodes && i < host.childNodes.length; i++) {
      if (String(host.childNodes[i].tag) === 'svg') return host.childNodes[i];
    }
    return null;
  }
  function showReticle(rg) {
    lastHot = rg;
    var stage = $('board-wrap'), host = $('board');
    if (!reticleEl || !stage || !host) return;
    if (!stage.getBoundingClientRect || !host.getBoundingClientRect) return;
    var svg = svgNodeOf(host);
    if (!svg || !svg.getBoundingClientRect) return;
    var s = svg.getBoundingClientRect(), w = stage.getBoundingClientRect();
    if (!s.width || !s.height) return;
    /* SVG 默认按 xMidYMid meet 等比缩放：板子（656×722）放进一个宽扁的舞台时，
       上下左右会留黑边。取景框必须按「实际内容区」算，不能直接拿元素宽度当比例，
       否则框会比元件大一圈、还整体偏左上。 */
    var VB_W = 656, VB_H = 722, PAD = 9;
    var k = Math.min(s.width / VB_W, s.height / VB_H);
    var ox = (s.width - VB_W * k) / 2, oy = (s.height - VB_H * k) / 2;
    var left = (s.left - w.left) + ox + rg[0] * k - PAD;
    var top = (s.top - w.top) + oy + rg[1] * k - PAD;
    reticleEl.style.left = left + 'px';
    reticleEl.style.top = top + 'px';
    reticleEl.style.width = (rg[2] * k + PAD * 2) + 'px';
    reticleEl.style.height = (rg[3] * k + PAD * 2) + 'px';
    if (reticleEl.classList) reticleEl.classList.toggle('below', top < 32);
    if (reticleLabelEl) reticleLabelEl.textContent = String(rg[4] || '').split('：')[0];
    if (reticleEl.classList) reticleEl.classList.add('ready');
  }
  function hideReticle() {
    lastHot = null;
    if (reticleEl && reticleEl.classList) reticleEl.classList.remove('ready');
  }
  /* 触屏没有真正的 mouseleave：点完元件后取景框和说明会一直留着，
     几秒后自动收起，免得挡住板子。 */
  (function () {
    var host = $('board');
    if (!host || !host.addEventListener) return;
    var timer = 0;
    host.addEventListener('pointerdown', function (e) {
      if (!e || e.pointerType !== 'touch') return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () { timer = 0; hideReticle(); setTip(''); }, 5000);
    });
  })();
  window.addEventListener('resize', function () { if (lastHot) showReticle(lastHot); });

  function buildBoard() {
    var host = $('board');
    host.innerHTML = '';
    var svg = svgEl('svg', { viewBox: '0 0 656 722', role: 'img' }, host);

    var defs = svgEl('defs', {}, svg);
    var pcb = svgEl('linearGradient', { id: 'pcbG', x1: '0', y1: '0', x2: '.7', y2: '1' }, defs);
    svgEl('stop', { offset: '0', 'stop-color': '#20559c' }, pcb);
    svgEl('stop', { offset: '.5', 'stop-color': '#1a4788' }, pcb);
    svgEl('stop', { offset: '1', 'stop-color': '#153a72' }, pcb);
    var gold = svgEl('linearGradient', { id: 'goldG', x1: '0', y1: '0', x2: '0', y2: '1' }, defs);
    svgEl('stop', { offset: '0', 'stop-color': '#f2da98' }, gold);
    svgEl('stop', { offset: '1', 'stop-color': '#a8842e' }, gold);
    var lcdg = svgEl('linearGradient', { id: 'lcdG', x1: '0', y1: '0', x2: '0', y2: '1' }, defs);
    svgEl('stop', { offset: '0', 'stop-color': '#cbe0b0' }, lcdg);
    svgEl('stop', { offset: '1', 'stop-color': '#a9c68d' }, lcdg);

    hotRegions = [];

    /* ============ 液晶屏模块（插在板上，立起来） ============ */
    box(svg, 300, 14, 340, 92, 4, '#0c4f37', '#073526');
    /* 四角安装孔 + 内屏顶部内阴影，让它看起来是有厚度的模块 */
    [[311, 25], [629, 25], [311, 95], [629, 95]].forEach(function (hh) {
      circ(svg, hh[0], hh[1], 3.4, '#062a1d');
      circ(svg, hh[0], hh[1], 1.7, '#0f5a3f');
    });
    box(svg, 320, 30, 300, 60, 2, 'url(#lcdG)', '#7d9560');
    box(svg, 320, 30, 300, 7, 2, 'rgba(20,40,24,.14)');
    lcd1602Group = svgEl('g', {}, svg);
    lcdLines = [];
    for (var r = 0; r < 2; r++) {
      lcdLines.push(svgText(lcd1602Group, 330, 56 + r * 27, '', {
        'font-family': 'Consolas, monospace', 'font-size': 19, fill: '#22392a', 'letter-spacing': .5
      }));
    }
    /* 12864 与 1602 共用同一块屏位：切成 12864 时隐藏两行大字，改画四行小字 */
    lcd64Group = svgEl('g', { visibility: 'hidden' }, svg);
    lcd64Lines = [];
    for (var r64 = 0; r64 < 4; r64++) {
      lcd64Lines.push(svgText(lcd64Group, 330, 47 + r64 * 15, '', {
        'font-family': 'Consolas, monospace', 'font-size': 12, fill: '#22392a', 'letter-spacing': .2
      }));
    }
    lcdKindLabel = silk(svg, 618, 99, '1602', 6, 'end', { fill: '#8fd3b0' });
    hot(296, 10, 348, 100, 'LCD1602：RS 接 P2.6、RW 接 P2.5、E 接 P2.7，数据线走 P0；点上方「屏」按钮可换 LCD12864（ST7920，128×64，四行字符）。');

    /* ============ 板体 ============ */
    box(svg, 8, 104, 640, 596, 10, 'url(#pcbG)', '#0b2c55', 1.2);
    var innerB = box(svg, 15, 111, 626, 582, 7, 'none', '#7ba8db', .7);
    innerB.setAttribute('opacity', .3);
    [[26, 122], [630, 122], [26, 682], [630, 682]].forEach(function (pt) {
      circ(svg, pt[0], pt[1], 6, '#12335c', '#c9a95c', 1.1);
      circ(svg, pt[0], pt[1], 3, '#0a1e36');
    });

    /* ============ 板面走线与过孔：让空白的蓝色区域不至于太假 ============ */
    var traceG = svgEl('g', { opacity: '.16' }, svg);
    [
      'M612 152 V332', 'M620 160 V330',
      'M386 334 V466', 'M392 340 V460'
    ].forEach(function (d) {
      var p = svgEl('path', { d: d, fill: 'none', stroke: '#9fc4ea', 'stroke-width': 1.1 }, traceG);
      p.setAttribute('stroke-linecap', 'round');
    });
    /* 过孔 */
    [[300, 206], [326, 212], [612, 200], [620, 300], [604, 340],
     [386, 340], [392, 420], [386, 500], [60, 616], [120, 620],
     [486, 612], [560, 600], [236, 470], [240, 440], [226, 510],
     [300, 600], [470, 600], [600, 470], [628, 400], [628, 560],
     [20, 340], [20, 480], [20, 600], [370, 220], [232, 262],
     [640, 340], [640, 240]
    ].forEach(function (v) {
      circ(svg, v[0], v[1], 2.3, '#12335c', '#9fc4ea', .7);
      circ(svg, v[0], v[1], 1, '#0a1e36');
    });

    /* ============ 8 位数码管：两个四位一体 ============ */
    segEls = []; dpEls = [];
    [[24, 0], [200, 4]].forEach(function (grp) {
      var gx = grp[0];
      box(svg, gx, 116, 164, 78, 3, '#3a3b33', '#1c1d18');
      box(svg, gx + 5, 120, 154, 70, 2, '#26271f');
      for (var i = 0; i < 4; i++) {
        var idx = grp[1] + i;
        var dx = gx + 9 + i * 38;
        var dg = svgEl('g', { transform: 'translate(' + dx + ',122)' }, svg);
        var segs = {};
        SEG_ORDER.forEach(function (s) {
          segs[s] = svgEl('polygon', { points: SEG_SHAPE[s], fill: '#5c6057' }, dg);
        });
        segEls.push(segs);
        dpEls.push(circ(dg, 31, 53, 2.6, '#a9ac9f'));
        silk(svg, dx + 13, 208, String(idx + 1), 6, 'middle', { fill: '#b7cfec' });
      }
    });
    silk(svg, 24, 226, '8 位数码管 · 段选 P0 · 位选 P2.2~P2.4', 6.5);
    hot(20, 112, 348, 90, '8 位数码管：段选接 P0，位选由 P2.2~P2.4 经 74HC138 译码。任何一位亮着，都说明程序正在不停扫描它（视觉暂留）。');

    /* 排阻 / 驱动芯片 / 滤波电容 */
    var rp;
    for (rp = 0; rp < 2; rp++) {
      box(svg, 30, 242 + rp * 18, 104, 13, 1, '#d8c9a1', '#a3926a', .6);
      for (var rd = 0; rd < 7; rd++) circ(svg, 40 + rd * 14, 248.5 + rp * 18, 1.6, '#5f5236');
    }
    silk(svg, 30, 238, '排阻', 5.5, 'start', { fill: '#c6dcf5' });
    box(svg, 150, 242, 30, 15, 1.2, '#1a1d22');
    for (var p1 = 0; p1 < 4; p1++) {
      box(svg, 152 + p1 * 7, 238, 3.5, 4, .4, '#b9c0c7');
      box(svg, 152 + p1 * 7, 257, 3.5, 4, .4, '#b9c0c7');
    }
    silk(svg, 184, 253, '段驱动', 5.5, 'start', { fill: '#c6dcf5' });
    box(svg, 150, 264, 30, 15, 1.2, '#1a1d22');
    for (var p2 = 0; p2 < 4; p2++) {
      box(svg, 152 + p2 * 7, 260, 3.5, 4, .4, '#b9c0c7');
      box(svg, 152 + p2 * 7, 279, 3.5, 4, .4, '#b9c0c7');
    }
    silk(svg, 184, 275, '位选译码', 5.5, 'start', { fill: '#c6dcf5' });
    circ(svg, 206, 292, 8, '#9aa3a8', '#6d777d', 1);
    circ(svg, 206, 292, 5.6, '#cfd6da');
    silk(svg, 218, 295, '电容', 5.5, 'start', { fill: '#c6dcf5' });
    hot(26, 238, 202, 58, '排阻与驱动芯片：74HC245 给段选信号做缓冲，74HC138 把 P2.2~P2.4 译成 8 根位选线。');

    /* ============ 顶部液晶 / 点阵接口 ============ */
    blackHeader(svg, 380, 106, 14, 2, 17);
    var lcdShadow = box(svg, 302, 102, 336, 9, 3, '#08243f');
    lcdShadow.setAttribute('opacity', '.32');
    silk(svg, 382, 172, '液晶接口', 5.5);

    /* ============ 8×8 点阵 ============ */
    box(svg, 418, 146, 180, 180, 2, '#171a1f', '#08090c');
    dotEls = [];
    for (var mr = 0; mr < 8; mr++) {
      for (var mc = 0; mc < 8; mc++) {
        dotEls.push(circ(svg, 430 + mc * 22, 158 + mr * 22, 6, '#282d34'));
      }
    }
    silk(svg, 418, 338, '8×8 点阵 · 74HC595 驱动', 6.5);
    hot(414, 142, 188, 188, '8×8 点阵：74HC595 串行移位（SER=P3.4 / RCLK=P3.5 / SRCLK=P3.6），P0 行选低有效。');

    /* ============ 8 个 LED（右侧一排） ============ */
    ledEls = []; ledHalo = [];
    for (var j = 0; j < 8; j++) {
      var cx = 432 + j * 22;
      ledHalo.push(circ(svg, cx, 358, 11, '#ff7a4a'));
      ledHalo[j].setAttribute('opacity', 0);
      circ(svg, cx, 358, 7.5, '#1d232b', '#3b4450', .8);
      ledEls.push(circ(svg, cx, 358, 5.5, '#7d3a30'));
      silk(svg, cx, 377, 'D' + (j + 1), 5, 'middle', { fill: '#dbe8f7' });
    }
    hot(418, 344, 182, 40, '8 个 LED：接 P2 口，低电平点亮（写 0 亮、写 1 灭）。D1 对应 P2.0，D8 对应 P2.7。');

    /* ============ 主控：青色锁紧座 + 单片机 ============ */
    yellowHeader(svg, 238, 300, 12, 20, true);
    yellowHeader(svg, 378, 300, 12, 20, true);
    box(svg, 258, 298, 112, 262, 4, '#31b3b8', '#1d8489', 1);
    box(svg, 266, 306, 96, 246, 3, '#2ba3a8');
    box(svg, 276, 314, 76, 186, 2, '#1b2027', '#0a0d11');
    var chipLbl = svgEl('g', { transform: 'rotate(-90 314 407)' }, svg);
    nativeChipTextEl = svgText(chipLbl, 314, 412, 'STC 89C52RC', {
      'font-size': 14, fill: '#cfd6dd', 'text-anchor': 'middle',
      'font-family': 'Consolas, monospace', 'font-weight': 700, 'letter-spacing': .8
    });
    nativeChipTextEl.setAttribute('id', 'native-chip-name');
    for (var cp = 0; cp < 20; cp++) {
      box(svg, 268, 320 + cp * 9, 8, 4, .5, '#c3cad1');
      box(svg, 352, 320 + cp * 9, 8, 4, .5, '#c3cad1');
    }
    box(svg, 262, 500, 104, 52, 3, '#2fb0b5', '#1d8489');
    var lever = svgEl('path', {
      d: 'M270 526 Q314 548 358 526', fill: 'none', stroke: '#cfd6dd', 'stroke-width': 3
    }, svg);
    lever.setAttribute('stroke-linecap', 'round');
    circ(svg, 314, 540, 3, '#1d8489');
    silk(svg, 258, 292, '主控芯片', 6);
    nativeChipHotIndex = hotRegions.length;
    hot(254, 294, 120, 266, '主控芯片 STC89C52RC：40 脚，12 兆晶振（一个机器周期 = 1 微秒）。仿真执行的就是烧进这里的程序。');

    /* 晶振 */
    box(svg, 400, 288, 34, 14, 6, '#c9d1d9', '#8e99a4', .8);
    silk(svg, 417, 314, '晶振 12 兆', 5.5, 'middle', { fill: '#c6dcf5' });

    /* ============ 蜂鸣器 / 时钟芯片 / 电池 ============ */
    circ(svg, 68, 336, 27, '#20242a', '#0d1014', 1);
    circ(svg, 68, 336, 21, '#2b3037');
    buzzerEl = circ(svg, 68, 336, 15, '#333941', '#454d57', .8);
    circ(svg, 68, 336, 3, '#0d1014');
    buzzerText = silk(svg, 68, 372, '蜂鸣器 · 翻转 0 次', 5.5, 'middle', { fill: '#c6dcf5' });
    hot(38, 306, 60, 74, '蜂鸣器：接 P1.5。程序让它不停翻转（0→1→0）就会发声，右上角按钮可以开声音。');

    box(svg, 112, 306, 76, 44, 2, '#1d4f8c', '#123a6b');
    box(svg, 120, 312, 26, 14, 1, '#1a1d22');
    for (var d13 = 0; d13 < 4; d13++) box(svg, 116, 314 + d13 * 4, 4, 2, .3, '#b9c0c7');
    box(svg, 156, 316, 24, 10, 4, '#c9d1d9', '#8e99a4', .6);
    silk(svg, 112, 300, 'DS1302 时钟', 5.5);

    circ(svg, 96, 288, 12, '#c8ced5', '#8b959e', .8);
    circ(svg, 96, 288, 8, '#aab3bb');
    silk(svg, 96, 306, '时钟电池', 5, 'middle', { fill: '#c6dcf5' });
    hot(82, 272, 116, 82, 'DS1302 时钟与备用电池：接 P3.4~P3.6，可掉电走时。开发板右侧可调时间、开关备用电池。');

    /* ============ 模数 / 数模模块 ============ */
    silk(svg, 34, 394, '模数转换 XPT2046', 5.5, 'start', { fill: '#c6dcf5' });
    box(svg, 34, 400, 116, 34, 2, '#1d4f8c', '#123a6b');
    box(svg, 42, 406, 26, 22, 2, '#2a6fbf', '#1b4a7e');
    circ(svg, 55, 417, 6, '#d8dee4');
    box(svg, 78, 408, 30, 12, 1, '#1a1d22');

    silk(svg, 34, 444, '数模转换 LM358', 5.5, 'start', { fill: '#c6dcf5' });
    box(svg, 34, 450, 116, 30, 2, '#1b6b4a', '#0f4730');
    box(svg, 42, 456, 26, 18, 2, '#2a6fbf', '#1b4a7e');
    circ(svg, 55, 465, 5, '#d8dee4');
    box(svg, 78, 458, 26, 12, 1, '#1a1d22');
    hot(30, 386, 124, 96, '模数 / 数模模块：XPT2046 采集电压做 AD（0x94 电位器 / 0xD4 热敏 / 0xA4 光敏），LM358 把 P2.1 的 PWM 变成模拟电压；右侧面板可拧滑块、看电压。');

    /* ============ 串口下载 / 电源 ============ */
    silk(svg, 34, 490, 'USB 转串口', 5.5);
    box(svg, 34, 496, 40, 24, 1.5, '#1a1d22');
    for (var u1 = 0; u1 < 8; u1++) {
      box(svg, 36 + u1 * 4.5, 492, 3, 4, .3, '#b9c0c7');
      box(svg, 36 + u1 * 4.5, 520, 3, 4, .3, '#b9c0c7');
    }
    box(svg, 92, 556, 46, 30, 3, '#b9bfc6', '#7d858d', .8);
    box(svg, 98, 561, 34, 20, 2, '#5c646c');
    silk(svg, 92, 600, 'USB 供电口', 5.5);
    box(svg, 156, 558, 46, 26, 3, '#2453a8', '#173a78');
    box(svg, 162, 563, 18, 15, 2, '#e8eef4');
    silk(svg, 156, 600, '电源开关', 5.5);
    hot(30, 484, 178, 122, 'USB 转串口、USB 供电口、电源开关：真板子靠这里下载程序和供电；仿真不需要，仅还原外观。');

    /* ============ 4×4 矩阵键盘：可以真的按 ============ */
    var kx0 = 424, ky0 = 392, kp = 44, ks = 30;
    for (var kr = 0; kr < 4; kr++) {
      for (var kc = 0; kc < 4; kc++) {
        var bx = kx0 + kc * kp, by = ky0 + kr * kp;
        var kg = svgEl('g', { style: 'cursor:pointer' }, svg);
        kg.setAttribute('data-mkey', kr + ',' + kc);
        box(kg, bx, by, ks, ks, 3, '#b8bfc6', '#8c959e', .8);
        var kface = box(kg, bx + 3, by + 3, ks - 6, ks - 6, 2, '#e9edf0', '#c2cad2', .6);
        circ(kg, bx + ks / 2, by + ks / 2, 2.8, '#b5573a');
        /* 键面印的就是 ScanKeypad() 返回的键码：第 r 行第 c 列 = r*4+c+1（左上角是 1） */
        silk(kg, bx + ks / 2, by + ks + 9, String(kr * 4 + kc + 1), 5, 'middle', { fill: '#c6dcf5' });
        bindKeypadKey(kr, kc, kg, kface, bx, by, ks);
      }
    }
    silk(svg, 424, 586, '4×4 矩阵键盘 · 可按住', 6.5);
    hot(418, 576, 184, 18, '4×4 矩阵键盘：行接 P1.7~P1.4，列接 P1.3~P1.0。把某一列拉低再读行（或把某一行拉低再读列）就是"行列扫描"；键面上印的数字就是 ScanKeypad() 返回的键码。按住任意一个键试试。');

    /* ============ 风扇 / 直流电机（右下角） ============ */
    circ(svg, 505, 642, 42, '#0e1216', '#05080a', 1.2);
    circ(svg, 505, 642, 36, '#1b232c');
    fanRotor = svgEl('g', {}, svg);
    for (var fb = 0; fb < 5; fb++) {
      var blade = svgEl('path', {
        d: 'M505 642 Q518 618 507 606 Q494 616 505 642',
        fill: '#93a8bd', opacity: '.9'
      }, fanRotor);
      blade.setAttribute('transform', 'rotate(' + (fb * 72) + ' 505 642)');
    }
    circ(svg, 505, 642, 8, '#2b3540', '#4a5a6a', .8);
    fanText = silk(svg, 505, 692, '风扇 · 停', 6, 'middle');
    hot(458, 596, 94, 100, '风扇 / 直流电机：IN1、IN2 各接一个 IO 口（默认 P3.0、P3.1）。ENA 不接就是两脚驱动，PWM 占空比越大转得越快；IN1/IN2 交换就是反转。引脚可在右侧「风扇 / 直流电机」卡片里改，注意别和串口、DS1302（P3.4~P3.6）抢脚。');

    /* ============ AT24C02（右下角，I2C 掉电保存） ============ */
    box(svg, 578, 620, 46, 28, 2, '#1b2027', '#0a0d11');
    for (var ep = 0; ep < 4; ep++) {
      box(svg, 581 + ep * 11, 616, 6, 4, .5, '#c3cad1');
      box(svg, 581 + ep * 11, 648, 6, 4, .5, '#c3cad1');
    }
    circ(svg, 584, 624, 2, '#5b636b');
    silk(svg, 601, 664, 'AT24C02', 5.5, 'middle', { fill: '#c6dcf5' });
    hot(572, 610, 62, 62, 'AT24C02：I2C EEPROM，256 字节，SCL 接 P3.2、SDA 接 P3.3。写进去的数据停止、刷新、重新编译都还在，用来做“掉电保存”。引脚可在右侧卡片里改。');

    /* ============ 独立按键 K1~K4 ============ */
    var keyDefs = [['K1', 'P3.1'], ['K2', 'P3.0'], ['K3', 'P3.2'], ['K4', 'P3.3']];
    keyEls = {};
    keyDefs.forEach(function (kd, idx) {
      var bx = 148 + idx * 42, by = 634, s = 30;
      var g = svgEl('g', { style: 'cursor:pointer' }, svg);
      box(g, bx, by, s, s, 3, '#b8bfc6', '#8c959e', .8);
      var face = box(g, bx + 3, by + 3, s - 6, s - 6, 2, '#e9edf0', '#c2cad2', .6);
      circ(g, bx + s / 2, by + s / 2, 2.8, '#b5573a');
      silk(g, bx + s / 2, by + 42, kd[0], 7, 'middle', { 'font-weight': 700 });
      silk(g, bx + s / 2, by + 52, kd[1], 5.5, 'middle', { fill: '#c6dcf5' });
      keyEls[kd[0]] = { g: g, rect: face };
      bindKey(kd[0], kd[1], g, face, bx, by, s);
    });
    silk(svg, 148, 626, '独立按键 · 按住 = 低电平', 6);

    /* 无线模块接口 / 温度传感器 / 红外接收 */
    blackHeader(svg, 322, 638, 4, 2, 10);
    silk(svg, 322, 634, '无线模块接口', 5.5);
    box(svg, 388, 640, 14, 24, 2, '#1a1d22');
    silk(svg, 406, 656, 'DS18B20', 5, 'start', { fill: '#c6dcf5' });
    circ(svg, 392, 686, 8, '#14181d');
    silk(svg, 406, 690, '红外接收', 5, 'start', { fill: '#c6dcf5' });
    hot(316, 626, 54, 40, '无线模块接口（NRF24L01）：2×4 排座；点上方「无线」按钮装上后，P1.0=CE、P1.1=CSN、P1.2=SCK、P1.3=MOSI、P1.4=MISO，虚拟对端会在同信道回 ACK 并回环数据。');
    hot(378, 630, 68, 40, 'DS18B20 温度传感器：DQ 接 P3.7，单总线。右侧面板可调 -55~125℃，支持负温。');
    hot(376, 672, 70, 32, '红外接收头：接 P3.2，配合右侧虚拟遥控器发 NEC 帧；程序用轮询或定时器都能解码。');

    /* 跳线帽 */
    [[300, 610], [340, 610], [196, 480], [196, 510]].forEach(function (jp) {
      box(svg, jp[0], jp[1], 14, 18, 1.5, '#e2c235', '#a98d19', .6);
      box(svg, jp[0] + 3, jp[1] + 3, 8, 3, .6, '#3a2f08');
      box(svg, jp[0] + 3, jp[1] + 12, 8, 3, .6, '#3a2f08');
    });

    /* 零散贴片元件：还原真实板上密密麻麻的观感 */
    var smd = [
      [196, 330, 14, 8, 'r'], [196, 346, 14, 8, 'r'], [216, 330, 8, 12, 'c'],
      [196, 392, 16, 7, 'r'], [196, 406, 16, 7, 'r'], [218, 392, 8, 12, 'c'],
      [196, 440, 14, 8, 'r'], [218, 440, 8, 12, 'c'],
      [196, 458, 14, 8, 'r'], [218, 458, 8, 12, 'c']
    ];
    smd.forEach(function (q) {
      if (q[4] === 'r') {
        box(svg, q[0], q[1], q[2], q[3], 1, '#d9cba4', '#a3936c', .5);
        box(svg, q[0] - 2, q[1], 2, q[3], .4, '#c9ccd0');
        box(svg, q[0] + q[2], q[1], 2, q[3], .4, '#c9ccd0');
      } else {
        box(svg, q[0], q[1], q[2], q[3], 1, '#c8b9a2', '#9c8d78', .5);
        box(svg, q[0], q[1] - 2, q[2], 2, .4, '#c9ccd0');
        box(svg, q[0], q[1] + q[3], q[2], 2, .4, '#c9ccd0');
      }
    });
    silk(svg, 238, 570, 'P0~P3 排针', 5.5, 'start', { fill: '#c6dcf5' });

    /* 悬停热区：透明命中矩形，鼠标移上去由取景框标出范围并显示说明 */
    hotRegions.forEach(function (rg) {
      var hit = box(svg, rg[0], rg[1], rg[2], rg[3], 4, 'rgba(0,0,0,0)', 'none');
      hit.setAttribute('pointer-events', 'all');
      hit.addEventListener('mouseenter', function () { showReticle(rg); setTip(rg[4]); });
      hit.addEventListener('mouseleave', function () { hideReticle(); setTip(''); });
    });
  }

  /* ---------------- 按键 ---------------- */
  var matDown = {};      /* 矩阵键盘按下状态：普通键值对，重新编译后要把按住的状态补回去 */
  var matFaces = {};     /* 对应的键面元素，用来做按下/弹起的视觉反馈 */
  var matTouch = {};     /* 矩阵键由哪根手指按着（pointerId），'kb' 表示键盘按的 */
  var keyFaces = {};     /* K1~K4 的键面元素，键盘映射按下时也要同步高亮 */

  function paintMatrix() {
    Object.keys(matDown).forEach(function (k) {
      var f = matFaces[k];
      if (f && f.setAttribute) f.setAttribute('fill', matDown[k] ? '#b7c4d2' : '#e9edf0');
    });
  }
  /* build() 会新建硬件对象，把仍然按着的键补回新对象，否则按住运行会"丢键" */
  function reapplyMatrix() {
    if (!hw) return;
    Object.keys(matDown).forEach(function (k) {
      if (matDown[k]) hw.pressMatrix(Math.floor(+k / 4), (+k) % 4, true);
    });
  }

  function bindKeypadKey(r, c, g, face, bx, by, ks) {
    var code = r * 4 + c + 1;
    var tip = '矩阵键盘 · 第 ' + (r + 1) + ' 行第 ' + (c + 1) + ' 列，键码 ' + code
      + '：列拉低读行、行拉低读列都能读到它。按住不放才能让程序读到。';
    var key = r * 4 + c;
    matFaces[key] = face;
    function down(e) {
      if (e && e.preventDefault) e.preventDefault();
      var pid = e && e.pointerId != null ? e.pointerId : 1;
      /* 同一个键已经被另一根手指按着就不再重复按下 */
      if (matDown[key] && matTouch[key] != null && matTouch[key] !== pid) return;
      if (!vm) build();
      if (!vm) return;
      matDown[key] = 1;
      matTouch[key] = pid;
      hw.pressMatrix(r, c, true);
      forceRender = true;
      face.setAttribute('fill', '#b7c4d2');
    }
    function up(e) {
      if (!matDown[key]) return;
      /* 多指操作：只回应按下这根键的那根手指 */
      if (e && e.pointerId != null && matTouch[key] != null && e.pointerId !== matTouch[key]) return;
      matDown[key] = 0;
      delete matTouch[key];
      if (vm) hw.pressMatrix(r, c, false);
      face.setAttribute('fill', '#e9edf0');
    }
    g.addEventListener('pointerdown', down);
    g.addEventListener('pointerup', up);
    g.addEventListener('pointerleave', up);
    g.addEventListener('mouseenter', function () {
      showReticle([bx - 2, by - 2, ks + 4, ks + 6, tip]);
      setTip(tip);
    });
    g.addEventListener('mouseleave', function () { hideReticle(); setTip(''); });
  }

  function bindKey(key, pin, g, rect, bx, by, size) {
    keyFaces[key] = rect;
    var tip = '独立按键 ' + key + '：接 ' + pin + '，按住时这个引脚是低电平，松开变回高电平。用鼠标按住它试试。';
    var holdId = null;   /* 按下这根键的 pointerId，松开时只认它 */
    function down(e) {
      e.preventDefault();
      if (holdId !== null) return;
      if (!vm) build();
      if (!vm) return;
      holdId = e && e.pointerId != null ? e.pointerId : 1;
      hw.setKey(vm, key, true);
      forceRender = true;
      rect.setAttribute('fill', '#b7c4d2');
    }
    function up(e) {
      if (holdId === null) return;
      if (e && e.pointerId != null && e.pointerId !== holdId) return;
      holdId = null;
      if (!vm) return;
      hw.setKey(vm, key, false);
      forceRender = true;
      rect.setAttribute('fill', '#e9edf0');
    }
    g.addEventListener('pointerdown', down);
    g.addEventListener('mouseenter', function () {
      showReticle([bx - 2, by - 2, size + 4, size + 6, tip]);
      setTip(tip);
    });
    g.addEventListener('mouseleave', function () { hideReticle(); setTip(''); });
    window.addEventListener('pointerup', up);
    g.addEventListener('pointerleave', up);
  }

  /* 鼠标在任何地方松开都算松手，避免拖出键面后一直处于按下状态 */
  window.addEventListener('pointerup', function (e) {
    var any = false;
    Object.keys(matDown).forEach(function (k) {
      if (!matDown[k]) return;
      if (matTouch[k] === 'kb') return;          /* 键盘按住的键，等 keyup 再松 */
      if (e && e.pointerId != null && matTouch[k] != null && e.pointerId !== matTouch[k]) return;
      matDown[k] = 0;
      delete matTouch[k];
      any = true;
      if (vm) hw.pressMatrix(Math.floor(+k / 4), (+k) % 4, false);
    });
    if (any) paintMatrix();
  });

  /* ---------------- 键盘映射 ----------------
     开发板页可以直接敲电脑键盘：
       K1~K4        → 7 8 9 0
       4×4 矩阵键盘 → Q W E R / A S D F / Z X C V / 1 2 3 4
     焦点在输入框里时不抢键；切走窗口时把按住的键全部松开。
  ------------------------------------------------------------------ */
  var KEYMAP_SINGLE = { '7': 'K1', '8': 'K2', '9': 'K3', '0': 'K4' };
  var KEYMAP_MATRIX = {
    q: [0, 0], w: [0, 1], e: [0, 2], r: [0, 3],
    a: [1, 0], s: [1, 1], d: [1, 2], f: [1, 3],
    z: [2, 0], x: [2, 1], c: [2, 2], v: [2, 3],
    '1': [3, 0], '2': [3, 1], '3': [3, 2], '4': [3, 3]
  };
  var kbHeld = {};
  function isTyping(t) {
    if (!t) return false;
    var tag = String(t.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return !!(t.isContentEditable || (t.getAttribute && t.getAttribute('contenteditable') === 'true'));
  }
  function kbPress(k, down) {
    var sk = KEYMAP_SINGLE[k], rc = KEYMAP_MATRIX[k];
    if (!sk && !rc) return false;
    if (down) {
      if (!vm) build();
      if (!vm) return false;
      forceRender = true;
      if (sk) {
        hw.setKey(vm, sk, true);
        if (keyFaces[sk]) keyFaces[sk].setAttribute('fill', '#b7c4d2');
      } else {
        var id = rc[0] * 4 + rc[1];
        matDown[id] = 1;
        matTouch[id] = 'kb';
        hw.pressMatrix(rc[0], rc[1], true);
        if (matFaces[id]) matFaces[id].setAttribute('fill', '#b7c4d2');
      }
    } else {
      if (!vm) return true;
      forceRender = true;
      if (sk) {
        hw.setKey(vm, sk, false);
        if (keyFaces[sk]) keyFaces[sk].setAttribute('fill', '#e9edf0');
      } else {
        var id2 = rc[0] * 4 + rc[1];
        matDown[id2] = 0;
        delete matTouch[id2];
        hw.pressMatrix(rc[0], rc[1], false);
        if (matFaces[id2]) matFaces[id2].setAttribute('fill', '#e9edf0');
      }
    }
    return true;
  }
  document.addEventListener('keydown', function (e) {
    if (curPage !== 'board' || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
    if (isTyping(e.target)) return;
    var k = String(e.key || '').toLowerCase();
    if (kbHeld[k]) return;
    if (!KEYMAP_SINGLE[k] && !KEYMAP_MATRIX[k]) return;
    if (e.preventDefault) e.preventDefault();
    if (kbPress(k, true)) kbHeld[k] = 1;
  });
  document.addEventListener('keyup', function (e) {
    var k = String(e.key || '').toLowerCase();
    if (!kbHeld[k]) return;
    delete kbHeld[k];
    kbPress(k, false);
  });
  window.addEventListener('blur', function () {
    Object.keys(kbHeld).forEach(function (k) { kbPress(k, false); });
    kbHeld = {};
  });

  /* ---------------- 端口监视 ---------------- */
  var PORT_USE = {
    P0: 'P0 口：写 1 时点亮对应数码管段（共阴段码）；用 1602 时 P0 又当数据总线。',
    P1: 'P1 口：P1.7~P1.4 是矩阵键盘的 4 行，P1.3~P1.0 是 4 列，P1.5 同时接了蜂鸣器。',
    P2: 'P2 口：P2.0~P2.7 接 8 个 LED（写 0 点亮）；P2.2~P2.4 还给数码管做位选，P2.5~P2.7 接 1602 的 RW / E / RS。',
    P3: 'P3 口：P3.1 / P3.0 / P3.2 / P3.3 接 K1~K4 独立按键，按住时是低电平。'
  };
  var SEG_NAME = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'];
  var KEY_OF_P3 = { 1: 'K1', 0: 'K2', 2: 'K3', 3: 'K4' };
  function pinHint(p, bit) {
    if (p === 'P2') return 'P2.' + bit + ' → D' + (bit + 1) + ' 号 LED，写 0 点亮。';
    if (p === 'P0') return 'P0.' + bit + ' → 数码管 ' + SEG_NAME[bit] + ' 段，写 1 点亮。';
    if (p === 'P3') return KEY_OF_P3[bit]
      ? 'P3.' + bit + ' → ' + KEY_OF_P3[bit] + ' 独立按键，按住时是 0。'
      : 'P3.' + bit + ' 在这个板子上没有接外设。';
    if (p === 'P1') {
      if (bit === 5) return 'P1.5 → 蜂鸣器，电平不停翻转就发声。';
      if (bit >= 4) return 'P1.' + bit + ' → 矩阵键盘第 ' + (8 - bit) + ' 行（被扫描的那一列有键按下时读到 0）。';
      return 'P1.' + bit + ' → 矩阵键盘第 ' + (4 - bit) + ' 列，程序把它拉低来扫描这一列。';
    }
    return '';
  }

  function buildPorts() {
    var host = $('ports');
    host.innerHTML = '';
    ['P0', 'P1', 'P2', 'P3'].forEach(function (p) {
      var row = document.createElement('div');
      row.className = 'port-row';
      var nm = document.createElement('span');
      nm.className = 'port-name'; nm.textContent = p;
      if (nm.addEventListener) {
        nm.addEventListener('mouseenter', function () { setTip(PORT_USE[p]); });
        nm.addEventListener('mouseleave', function () { setTip(''); });
      }
      row.appendChild(nm);
      var bits = document.createElement('span');
      bits.className = 'bits';
      portBits[p] = [];
      for (var b = 7; b >= 0; b--) {
        (function (bit) {
          var be = document.createElement('span');
          be.className = 'bit'; be.textContent = '1';
          if (be.addEventListener) {
            be.addEventListener('mouseenter', function () { setTip(pinHint(p, bit)); });
            be.addEventListener('mouseleave', function () { setTip(''); });
          }
          bits.appendChild(be);
          portBits[p][bit] = be;
        })(b);
      }
      row.appendChild(bits);
      var hx = document.createElement('span');
      hx.className = 'hexval'; hx.textContent = '0xFF';
      row.appendChild(hx);
      portHex[p] = hx;
      host.appendChild(row);
    });
  }

  /* ---------------- 板载器件：DS1302 时钟 / XPT2046 模数 ---------------- */
  var devState = { pot: 50, ntc: 25, ldr: 500, ext: 2.5, temp: 25, batt: true,
    adc: new Array(16).fill(0), spiMode: 'flash',
    pcaSignal: { channel: 0, hz: 100, on: false } };   /* 片内 ADC 最多 16 路；SPI 从机默认 Flash */
  try {
    if (localStorage.getItem('c51lab.spimode') === 'loop') devState.spiMode = 'loop';
  } catch (e) { /* 隐私模式忽略 */ }

  /* ---------------- 扩展模块：风扇 / AT24C02 ----------------
     默认接法按“虚拟板排针”给，面板里可以改；改完存 localStorage。 */
  var EXT_KEY = 'c51lab.extpins.v1';
  var EEPROM_KEY = 'c51lab.eeprom.v1';
  var extPins = {
    motor: { in1: 'P3.0', in2: 'P3.1', ena: '' },
    eeprom: { scl: 'P3.2', sda: 'P3.3' }
  };
  try {
    var savedPins = JSON.parse(localStorage.getItem(EXT_KEY) || 'null');
    if (savedPins && savedPins.motor && savedPins.eeprom) extPins = savedPins;
  } catch (e) { /* 存坏了就用默认接法 */ }
  var lastEepromWrites = -1;

  function saveExtPins() {
    try { localStorage.setItem(EXT_KEY, JSON.stringify(extPins)); } catch (e) { /* 隐私模式忽略 */ }
  }
  function updateEepromUI() {
    var out = $('eeprom-out'), note = $('eeprom-note'), meter = $('eeprom-meter');
    if (!hw) {
      if (out) { out.textContent = '空'; if (out.classList) out.classList.add('is-idle'); }
      if (note) note.textContent = '0 / 256 字节';
      if (meter) meter.style.width = '0%';
      return;
    }
    var used = hw.eepromUsed(), writes = hw.eepromWrites();
    if (out) {
      out.textContent = used ? used + ' 字节' : '空';
      if (out.classList) out.classList.toggle('is-idle', !used);
    }
    if (note) note.textContent = used + ' / 256 字节 · 本次写 ' + writes + ' 次';
    if (meter) meter.style.width = (used / 256 * 100).toFixed(2) + '%';
  }
  function syncEeprom() {
    if (!hw) return;
    var w = hw.eepromWrites();
    if (w === lastEepromWrites) return;
    lastEepromWrites = w;
    try { localStorage.setItem(EEPROM_KEY, JSON.stringify(hw.eepromBytes())); } catch (e) { /* 忽略 */ }
    updateEepromUI();
  }
  function loadEeprom() {
    if (!hw) return;
    try {
      var arr = JSON.parse(localStorage.getItem(EEPROM_KEY) || 'null');
      if (arr && arr.length === 256) hw.eepromLoad(arr);
    } catch (e) { /* 存坏了就当空白 */ }
    lastEepromWrites = -1;
    syncEeprom();
  }
  var extrasRestored = false;
  function applyExtras() {
    if (!hw) return;
    if (!extrasRestored) {
      try {
        var cun = localStorage.getItem('c51lab.lcd');
        if (cun === '12864') lcdKind = '12864';
        nrfOn = localStorage.getItem('c51lab.nrf') === '1';
      } catch (e) {}
      extrasRestored = true;
    }
    hw.setLcdKind(lcdKind);
    hw.setNrf(nrfOn);
    hw.setMotorPins(extPins.motor.in1, extPins.motor.in2, extPins.motor.ena);
    hw.setEepromPins(extPins.eeprom.scl, extPins.eeprom.sda);
    loadEeprom();
  }
  function applyMotorPins() {
    if (hw) hw.setMotorPins(extPins.motor.in1, extPins.motor.in2, extPins.motor.ena);
  }
  function applyEepromPins() {
    if (hw) hw.setEepromPins(extPins.eeprom.scl, extPins.eeprom.sda);
  }

  function devPad(n) { return (n < 10 ? '0' : '') + n; }
  function applyDevices() {
    if (!hw) return;
    hw.setXpt(devState);
    hw.setTemp(devState.temp);
    hw.setRtcBattery(devState.batt, vm);
    hw.setSpiMode(devState.spiMode);
    for (var i = 0; i < 16; i++) hw.setAdc(i, devState.adc[i] || 0);
    applyPcaSignal();
  }
  /* 波形源属于虚拟板，不属于某次编译；新建 VM 后按面板设置重新接上 */
  function applyPcaSignal() {
    if (vm && vm.setPcaSignal) vm.setPcaSignal(devState.pcaSignal);
  }
  function setPcaSignal(channel, hz, on) {
    var s = devState.pcaSignal;
    if (channel != null) s.channel = channel | 0;
    if (hz != null) s.hz = +hz;
    if (on != null) s.on = !!on;
    applyPcaSignal();
    var ch = $('pca-sig-ch'), fr = $('pca-sig-hz'), sw = $('pca-sig-on');
    if (ch && String(ch.value) !== String(s.channel)) ch.value = String(s.channel);
    if (fr && String(fr.value) !== String(s.hz)) fr.value = String(s.hz);
    if (sw && sw.checked !== s.on) sw.checked = s.on;
    renderDevices();
  }
  /* 把一个通道在一个周期内的高电平段拆出来：[起点, 终点) 的计数区间 */
  function epwmHighSegs(ch, n) {
    var init = (ch.cr & 0x40) ? 1 : 0;
    var t1 = ch.t1 & 0x7FFF, t2 = ch.t2 & 0x7FFF;
    var ev = [], segs = [], cur = init, pos = 0, i;
    if (t2 !== t1 && t2 < n) ev.push({ k: t2, lv: 1 });
    if (t1 < n) ev.push({ k: t1, lv: 0 });
    ev.sort(function (a, b) { return a.k - b.k; });
    for (i = 0; i < ev.length; i++) {
      if (ev[i].k < pos) continue;
      if (ev[i].k > pos) {
        if (cur) segs.push([pos, ev[i].k]);
        pos = ev[i].k;
      }
      cur = ev[i].lv;
    }
    if (cur && pos < n) segs.push([pos, n]);
    return segs;
  }
  /* 互补波形：单组画两条泳道；三相画 PWM0/2/4 三条高边，红色窄带标死区 */
  function renderEpwmScope(el, inf, cpv) {
    if (!el) return;
    var three = !!(cpv && cpv.mode === 'three');
    var base = cpv ? (cpv.base | 0) : 0;
    var lanes = three ? [0, 2, 4] : [base, base + 1];
    var chans = [], i;
    for (i = 0; i < lanes.length; i++) {
      chans.push(inf && inf.ch ? inf.ch[lanes[i]] : null);
    }
    var ready = chans.every(function (c) { return !!c; });
    if (!ready) {
      el.hidden = true;
      el.dataset.sig = '';
      return;
    }
    var n = inf.period + 1;
    var w = Math.max(150, Math.round(el.clientWidth || 260));
    var left = 26, span = w - left - 2;
    var px = function (v) { return left + (v / n) * span; };
    var sig = [(three ? '3' : '2'), base, w, n, cpv.dt, cpv.high,
      lanes.map(function (k) {
        var c = inf.ch[k];
        return [k, c.t1, c.t2, c.cr].join(':');
      }).join('|')].join(',');
    if (el.dataset.sig !== sig) {
      el.dataset.sig = sig;
      var H = 20 * lanes.length + 6;
      var s = '<svg viewBox="0 0 ' + w + ' ' + H + '" width="100%" height="' + H + '" role="img"'
        + ' aria-label="' + (three ? '三相互补波形与死区' : '互补两路波形与死区') + '">';
      /* 三相的 1/3、2/3 处画淡虚线，先把 120° 分界摆在图上，再谈波形 */
      /* 死区只有几个计数，换算成像素不足 1px，按 2px 兜底画出来，位置仍以真实换向沿居中 */
      function gapBand(x0, x1) {
        var xa = px(x0), xb = px(x1);
        var bw = Math.max(2, xb - xa);
        var bx = Math.min(Math.max((xa + xb) / 2 - bw / 2, left), left + span - bw);
        return '<rect class="gap" x="' + bx.toFixed(1) + '" y="2" width="' + bw.toFixed(1)
          + '" height="' + (H - 6) + '" rx="1"/>';
      }
      /* 三相的换向沿可能落在周期之后（跨零），先按 N 取模再定位，别让几条
         死区窄带一起挤到最右端。v 是换向沿中心，按半个 dt 回退到沿前。 */
      function gapMark(v) {
        var x = px(((v % n) + n) % n);
        var bw = Math.max(2, px(cpv.dt) - px(0));
        var bx = Math.min(Math.max(x - bw / 2, left), left + span - bw);
        return '<rect class="gap" x="' + bx.toFixed(1) + '" y="2" width="' + bw.toFixed(1)
          + '" height="' + (H - 6) + '" rx="1"/>';
      }
      if (three && cpv.phases) {
        cpv.phases.forEach(function (ph) {
          s += gapMark(ph + cpv.high + cpv.dt / 2);
          s += gapMark(ph - cpv.dt / 2);
        });
      } else {
        var segA = epwmHighSegs(chans[0], n), segB = epwmHighSegs(chans[1], n);
        if (segA.length && segB.length) {
          s += gapBand(segA[0][1], segB[0][0]);
          s += gapBand(segB[segB.length - 1][1], n);
        }
      }
      /* 每条泳道先铺 1px 低电平基线，高电平块立在基线上，空白处才读得出是 0 */
      function lane(segs, y, cls) {
        var out = '<rect class="base" x="' + left + '" y="' + (y + 8) + '" width="' + span
          + '" height="1"/>';
        segs.forEach(function (sg) {
          out += '<rect class="' + cls + '" x="' + px(sg[0]) + '" y="' + y + '" width="'
            + Math.max(0.6, px(sg[1]) - px(sg[0])) + '" height="8"/>';
        });
        return out;
      }
      var cls = ['hi1', 'hi2', 'hi3'];
      lanes.forEach(function (k, idx) {
        var y = 6 + idx * 20;
        s += '<text class="lbl" x="2" y="' + (y + 8) + '">PWM' + k + '</text>';
        s += lane(epwmHighSegs(chans[idx], n), y, cls[idx]);
      });
      /* 当前计数游标：细白线，每次刷新只改 x，不重画整张图 */
      s += '<rect class="cur" x="' + px(inf.counter % n).toFixed(1) + '" y="3" width="1.2" height="'
        + (H - 6) + '"/>';
      /* 1/3、2/3 的虚线压在高电平块上面，不然被矩形整条盖住看不见 */
      if (three) {
        [1, 2].forEach(function (k) {
          var gx = px(n * k / 3).toFixed(1);
          s += '<line class="guide" x1="' + gx + '" y1="2" x2="' + gx + '" y2="' + (H - 2) + '"/>';
        });
      }
      s += '</svg>';
      el.innerHTML = s;
    }
    el.hidden = false;
    if (el.classList) el.classList.toggle('is-fault', !!(inf && inf.fault));
    var curEl = el.querySelector ? el.querySelector('.cur') : null;
    if (curEl) curEl.setAttribute('x', px((inf.counter || 0) % n).toFixed(1));
    el.title = (three
      ? '虚线：周期 1/3 与 2/3 的分界（相位差 120°）；白线：当前计数位置'
      : '白线：当前计数位置')
      + ((inf && inf.fault) ? '；故障高阻中，波形只作参考' : '');
  }
  function renderDevices() {
    function fmtHz(hz) {
      if (!(hz > 0) || !isFinite(hz)) return '—';
      if (hz >= 1e6) return (hz / 1e6).toFixed(3).replace(/0+$/, '').replace(/\.$/, '') + ' MHz';
      if (hz >= 1e3) return (hz / 1e3).toFixed(3).replace(/0+$/, '').replace(/\.$/, '') + ' kHz';
      return hz.toFixed(1).replace(/\.0$/, '') + ' Hz';
    }
    var t = $('rtc-time');
    if (t) {
      if (!hw) t.textContent = '未运行';
      else {
        var f = hw.ds1302Now(vm);
        t.textContent = devPad(f.year) + '-' + devPad(f.month) + '-' + devPad(f.date)
          + ' ' + devPad(f.hour) + ':' + devPad(f.minute) + ':' + devPad(f.second);
      }
    }
    var xo = $('xpt-out');
    if (xo) xo.textContent = '电位器 ' + devState.pot + '%';
    var dv = $('dac-v'), dd = $('dac-duty'), dm = $('dac-meter');
    if (hw && hw.dac) {
      if (dv) dv.textContent = hw.dac.vout.toFixed(2) + ' V';
      if (dd) dd.textContent = (hw.dac.duty * 100).toFixed(1) + '%';
      if (dm) dm.style.width = (hw.dac.duty * 100).toFixed(1) + '%';
    } else {
      if (dv) dv.textContent = '0.00 V';
      if (dd) dd.textContent = '0.0%';
      if (dm) dm.style.width = '0%';
    }
    /* STC15 / STC12 片内外设：有 ADC / PCA / SPI / UART2 的芯片才显示整组 */
    var g15 = $('dev-group-stc15');
    if (g15) {
      var chipExt = currentChip();
      var hasExt = !!(chipExt.adc || chipExt.pca || chipExt.spi || chipExt.uart2);
      if (g15.hidden !== !hasExt) g15.hidden = !hasExt;
      if (hasExt) {
        var pcaCount = chipExt.pca ? chipExt.pca.modules.length : 0;
        var anyPwm = false;
        var ccpPins = vm && vm.pcaPins ? vm.pcaPins() : ['P1.1', 'P1.0', 'P3.7'];
        for (var ri = 0; ri < 4; ri++) {
          var hiddenRow = ri >= pcaCount;
          var rowP = $('pwm-p' + ri);
          if (rowP && rowP.parentNode) rowP.parentNode.hidden = hiddenRow;
          var rowC = $('ccp-p' + ri);
          if (rowC && rowC.parentNode) rowC.parentNode.hidden = hiddenRow;
        }
        for (var pi = 0; pi < pcaCount; pi++) {
          var pp = $('pwm-p' + pi);
          if (pi >= pcaCount) continue;
          var pw = hw && hw.pwm ? hw.pwm[pi] : null;
          var pv = $('pwm-v' + pi), pm = $('pwm-m' + pi);
          if (pp) pp.textContent = ccpPins ? ccpPins[pi] : '无效';
          if (pw && pw.on) {
            anyPwm = true;
            if (pv) pv.textContent = (pw.bits && pw.bits !== 8 ? pw.bits + '位 ' : '')
              + (pw.duty * 100).toFixed(1) + '%';
            if (pm) pm.style.width = (pw.duty * 100).toFixed(1) + '%';
          } else {
            if (pv) pv.textContent = '—';
            if (pm) pm.style.width = '0%';
          }
        }
        var po = $('pwm-out');
        if (po) po.textContent = anyPwm ? '输出中' : '停';
        /* CCP 捕获/软件定时器：模式、16 位读数与 CCF 标志 */
        var snap = vm && vm.pcaSnapshot ? vm.pcaSnapshot() : [];
        var anyCcp = false, anyCcf = false;
        for (var ci = 0; ci < pcaCount; ci++) {
          if (ci >= pcaCount) continue;
          var cp = snap[ci] || { pin: ccpPins ? ccpPins[ci] : null, value: 0, ccf: false };
          var cpPin = $('ccp-p' + ci), cpMode = $('ccp-m' + ci), cpVal = $('ccp-v' + ci);
          if (cpPin) cpPin.textContent = cp.pin || '无效';
          var cLabel = cp.capture ? '捕获' : (cp.compare ? '比较' : (cp.pwm ? 'PWM' : '—'));
          if (cpMode) cpMode.textContent = cLabel;
          if (cpVal) {
            if (cp.capture || cp.compare) {
              cpVal.textContent = '0x' + ('000' + (cp.value & 0xFFFF).toString(16).toUpperCase()).slice(-4);
            } else if (cp.pwm) {
              cpVal.textContent = cp.bits + '位 ' + ((cp.duty || 0) * 100).toFixed(1) + '%';
            } else {
              cpVal.textContent = '—';
            }
          }
          if (cp.capture || cp.compare) anyCcp = true;
          if (cp.ccf) anyCcf = true;
        }
        /* 波形源：开关状态、实际落到的引脚、频率 */
        var sigEl = $('pca-sig-on'), sigState = $('pca-sig-state'), sigNote = $('pca-sig-note');
        var sig = vm && vm.pcaSignalInfo ? vm.pcaSignalInfo() : null;
        if (sigEl && sigEl.checked !== devState.pcaSignal.on) sigEl.checked = devState.pcaSignal.on;
        if (sigState) sigState.textContent = devState.pcaSignal.on ? '开' : '停';
        if (sigNote) {
          if (!devState.pcaSignal.on) sigNote.textContent = '未接波形源 · 打开后从所选 CCP 引脚输入方波';
          else if (sig && sig.pin) {
            sigNote.textContent = sig.pin + ' · ' + (sig.hz >= 1000 ? (sig.hz / 1000) + ' kHz' : sig.hz + ' Hz')
              + (sig.edges ? ' · ' + sig.edges + ' 个边沿' : '');
          } else sigNote.textContent = '波形源已开，但当前引脚组合无效';
        }
        var co = $('ccp-out');
        if (co) {
          co.textContent = anyCcf ? 'CCF' : (anyCcp ? '运行' : '停');
          if (co.classList) co.classList.toggle('is-idle', !anyCcf && !anyCcp);
        }
        var adcChannels = chipExt.adc ? (chipExt.adc.channels || 8) : 0;
        var adcPins = chipExt.adc && Array.isArray(chipExt.adc.pins) ? chipExt.adc.pins : [];
        var adcRefCh = chipExt.adc && chipExt.adc.internalRefCh != null ? chipExt.adc.internalRefCh : -1;
        var adcRefMv = chipExt.adc && chipExt.adc.internalRefMillivolt ? chipExt.adc.internalRefMillivolt : 0;
        var adcRefText = adcRefMv ? (adcRefMv / 1000).toFixed(3) + 'V' : '';
        var adcPinLabel = function (i) {
          if (i === adcRefCh) return '内部 ' + adcRefText;
          return adcPins[i] || 'P1.' + i;
        };
        var adcBits = chipExt.adc ? (chipExt.adc.bits || 10) : 10;
        var adcMax = (1 << adcBits) - 1;
        for (var ai = 0; ai < 16; ai++) {
          var adcEl = $('adc-' + ai);
          if (!adcEl) continue;
          var adcRow = adcEl.closest('.dev-range');
          var adcVisible = ai < adcChannels;
          if (adcRow) adcRow.hidden = !adcVisible;
          if (!adcVisible) continue;
          var adcSpan = adcRow ? adcRow.querySelector('span') : null;
          var adcOut = $('adc-' + ai + '-v');
          var adcInner = ai === adcRefCh;
          if (adcSpan) adcSpan.textContent = adcPinLabel(ai);
          adcEl.max = adcMax;
          if (adcInner) {
            /* 通道 15 是片内基准，不给滑杆；直接显示换算出来的码值。 */
            var refRaw = vm && vm.adcRawOf ? vm.adcRawOf(ai) : Math.round(adcRefMv * adcMax / 5000);
            adcEl.disabled = true;
            adcEl.value = refRaw;
            if (adcRow) adcRow.classList.add('is-fixed');
            if (adcOut) adcOut.textContent = refRaw;
            continue;
          }
          adcEl.disabled = false;
          if (adcRow) adcRow.classList.remove('is-fixed');
          if (+devState.adc[ai] > adcMax) devState.adc[ai] = adcMax;
          adcEl.value = devState.adc[ai] || 0;
          if (adcOut) adcOut.textContent = devState.adc[ai] || 0;
        }
        var adcNote = $('adc-note');
        if (adcNote) {
          if (adcBits === 12) {
            var adcRefRaw = vm && vm.adcRawOf ? vm.adcRawOf(adcRefCh) : 0;
            adcNote.textContent = '12 位 · 0~7=P1.0~P1.7，8~14=P0.0~P0.6，15=内部 '
              + adcRefText + ' 基准' + (adcRefCh >= 0 ? '（Vcc 5.00V 折算 ' + adcRefRaw + '）' : '');
          } else {
            adcNote.textContent = '10 位 · 与矩阵键盘共用 P1';
          }
        }
        var ao = $('adc-out');
        if (ao) ao.textContent = adcPinLabel(0) + ' · ' + (devState.adc[0] || 0);

        /* STC8 第三批：看门狗 / 片内 EEPROM / 比较器 */
        var l5Card = $('dev-l5-card');
        if (l5Card) {
          var hasL5 = !!(chipExt.wdt || chipExt.iap || chipExt.cmp);
          if (l5Card.hidden !== !hasL5) l5Card.hidden = !hasL5;
          if (hasL5) {
            var wd = vm && vm.wdtInfo ? vm.wdtInfo() : null;
            var wdS = $('wdt-state'), wdN = $('wdt-note');
            if (wdS) {
              wdS.textContent = wd && wd.enabled ? '跑' : '关';
              if (wdS.classList) wdS.classList.toggle('is-idle', !(wd && wd.enabled));
            }
            if (wdN && wd) {
              wdN.textContent = 'PS=' + ('000' + wd.ps.toString(2)).slice(-3)
                + ' · ' + (wd.limitUs / 1000).toFixed(wd.limitUs < 100000 ? 1 : 0) + ' ms'
                + (wd.resets ? ' · 已溢出 ' + wd.resets + ' 次' : '');
            }
            var op = vm && vm.iap ? vm.iap.lastOp : null;
            var iapS = $('iap-state'), iapN = $('iap-note');
            if (iapS) iapS.textContent = !op ? '—' : (op.ok === false ? '丢弃' : ({ read: '读', write: '写', erase: '擦' }[op.cmd] || '—'));
            if (iapN) {
              if (!op) iapN.textContent = 'IAP 未启用';
              else if (op.ok === false) iapN.textContent = '被丢弃：' + op.why;
              else if (op.cmd === 'read') iapN.textContent = '0x' + hexPad(op.addr, 4) + ' → ' + hexPad(op.value, 2);
              else if (op.cmd === 'write') iapN.textContent = '0x' + hexPad(op.addr, 4) + ' ← ' + hexPad(op.value, 2);
              else iapN.textContent = '页 0x' + hexPad(op.page, 4) + ' 擦成 FF';
            }
            var cmp = vm && vm.cmpInfo ? vm.cmpInfo() : null;
            var cmpS = $('cmp-state'), cmpN = $('cmp-note');
            if (cmpS) cmpS.textContent = cmp && cmp.enabled ? String(cmp.result) : '—';
            if (cmpN) {
              if (!cmp || !cmp.enabled) cmpN.textContent = 'CMPEN=0 · 未启用';
              else {
                var mvText = function (mv) { return mv >= 1000 ? (mv / 1000).toFixed(2) + 'V' : mv + 'mV'; };
                cmpN.textContent = 'CMP+ ' + mvText(cmp.plusMv) + (cmp.result ? ' > ' : ' < ')
                  + 'CMP- ' + mvText(cmp.minusMv)
                  + (cmp.output ? ' · 出 ' + cmp.outPin : ' · 只读 CMPRES');
              }
            }
            var l5 = $('l5-out');
            if (l5) {
              var l5On = !!((wd && wd.enabled) || (cmp && cmp.enabled) || (op && op.ok));
              l5.textContent = l5On ? '运行' : '停';
              if (l5.classList) l5.classList.toggle('is-idle', !l5On);
            }
          }
        }
        /* P4~P7：只做 SFR 行为，板上没有排针，这里把字节和位图摊开给人看 */
        var extCard = $('dev-extport-card');
        if (extCard) {
          var extOn = !!(chipExt.sfrNames && chipExt.sfrNames.indexOf('P4') >= 0);
          if (extCard.hidden !== !extOn) extCard.hidden = !extOn;
          if (extOn) {
            ['P4', 'P5', 'P6', 'P7'].forEach(function (pn) {
              var b = vm && vm.sfr ? (vm.sfr[pn] || 0) & 0xFF : 0xFF;
              var hexEl = $('ext-' + pn.toLowerCase());
              var bitsEl = $('ext-' + pn.toLowerCase() + '-bits');
              if (hexEl) hexEl.textContent = '0x' + hexPad(b, 2);
              if (bitsEl) {
                var s = '';
                for (var i = 7; i >= 0; i--) {
                  s += (b >> i) & 1;
                  if (i === 4) s += ' ';
                }
                bitsEl.textContent = s;
              }
            });
          }
        }

        /* 硬件 I2C：只有 STC8 有；显示总线状态、最近一条命令和 AT24C02 的当前单元 */
        var i2cCard = $('dev-i2c-card');
        if (i2cCard) {
          var i2cOn = !!(chipExt && chipExt.i2c);
          if (i2cCard.hidden !== !i2cOn) i2cCard.hidden = !i2cOn;
          if (i2cOn) {
            var ii = vm && vm.i2cInfo ? vm.i2cInfo() : null;
            var cmdName = {
              1: 'START', 2: '发字节', 3: '收应答', 4: '收字节', 5: '发应答', 6: 'STOP',
              9: 'START+发', 10: '发+应答', 11: '收+应答', 12: '收+非应答'
            };
            var i2cS = $('i2c-state'), i2cN = $('i2c-note'), i2cO = $('i2c-out');
            var i2cC = $('i2c-cmd'), i2cA = $('i2c-ack');
            var i2cD = $('i2c-addr'), i2cV = $('i2c-cell');
            if (i2cS) i2cS.textContent = !ii ? '未运行' : (!ii.enabled ? '未启用' : (ii.busy ? '传输中' : '空闲'));
            if (i2cN) {
              i2cN.textContent = !ii ? 'ENI2C=0'
                : (!ii.enabled ? 'ENI2C / MSSL 没同时置 1' : '0xA0 写 · 0xA1 读');
            }
            if (i2cC) i2cC.textContent = !ii || !ii.lastCmd ? '—' : (cmdName[ii.lastCmd] || ('命令 ' + ii.lastCmd));
            /* 应答只在“发字节/收应答”这类命令后有意义：收完字节回 NAK 不等于从机没应答 */
            if (i2cA) {
              var ackCmd = ii && (ii.lastCmd === 2 || ii.lastCmd === 3 || ii.lastCmd === 9 || ii.lastCmd === 10);
              i2cA.textContent = !ackCmd ? '—' : (ii.ack ? 'NAK' : 'ACK');
            }
            if (i2cD) i2cD.textContent = '0x' + hexPad(ii ? ii.wordAddr : 0, 2);
            if (i2cV) i2cV.textContent = ii && ii.cell !== null ? '0x' + hexPad(ii.cell, 2) : '0xFF';
            if (i2cO) {
              var i2cLive = !!(ii && ii.enabled);
              i2cO.textContent = i2cLive ? (ii.busy ? '忙' : '运行') : '停';
              if (i2cO.classList) i2cO.classList.toggle('is-idle', !i2cLive);
            }
          }
        }

        /* 增强型 PWM：8 通道，显示引脚、占空比与当前周期/频率 */
        var epwmCard = $('dev-epwm-card');
        if (epwmCard) {
          var epwmOn = !!(chipExt && chipExt.pwm);
          if (epwmCard.hidden !== !epwmOn) epwmCard.hidden = !epwmOn;
          if (epwmOn) {
            var ew = vm && vm.pwmInfo ? vm.pwmInfo() : null;
            var eo = $('epwm-out'), ep = $('epwm-period'), ef = $('epwm-freq'),
              ec = $('epwm-count'), en = $('epwm-note');
            var ei;
            for (ei = 0; ei < 8; ei++) {
              var row = ew ? ew.ch[ei] : null;
              var pinEl = $('epwm-pin' + ei), valEl = $('epwm-v' + ei), barEl = $('epwm-m' + ei);
              var irqEl = $('epwm-i' + ei);
              var lit = !!(row && row.on);
              if (pinEl) pinEl.textContent = row && row.pin ? row.pin : '无效';
              if (valEl) valEl.textContent = lit ? (row.duty * 100).toFixed(1) + '%' : '—';
              if (barEl) barEl.style.width = lit ? (row.duty * 100).toFixed(1) + '%' : '0%';
              if (irqEl) {
                var icnt = ew && ew.irqCh ? (ew.irqCh[ei] | 0) : 0;
                if (irqEl.textContent !== String(icnt)) irqEl.textContent = String(icnt);
                if (irqEl.classList) irqEl.classList.toggle('is-hot', icnt > 0);
                irqEl.title = '中断 22 · PWM' + ei + ' 触发 ' + icnt + ' 次';
              }
            }
            if (eo) {
              eo.textContent = !ew ? '停' : (ew.fault ? '故障高阻' : (ew.enabled ? '运行' : '停'));
              if (eo.classList) eo.classList.toggle('is-idle', !(ew && ew.enabled && !ew.fault));
            }
            if (ep) ep.textContent = ew ? String(ew.period) : '0';
            if (ef) ef.textContent = ew && ew.freq > 0 ? ew.freq.toFixed(1) + ' Hz' : '— Hz';
            if (ec) ec.textContent = ew ? String(ew.counter) : '0';
            if (en) {
              en.textContent = !ew ? 'PWMCKS=0 · SYSclk/1'
                : ((ew.cks & 0x10) ? 'PWMCKS.SELT2=1 · T2 溢出'
                  : 'PWMCKS=0 · SYSclk/' + (((ew.cks & 0x0F) + 1)))
                  + (ew.etadc ? ' · TADC ' + ew.tadc : '');
            }
            var efb = $('epwm-fault'), efn = $('epwm-fault-note');
            if (efb && efb.setAttribute) efb.setAttribute('aria-pressed', ew && ew.inject ? 'true' : 'false');
            if (efn) {
              if (!ew) efn.textContent = 'FDIF 0';
              else if (!(ew.fdcr & 0x20)) efn.textContent = 'ENFD=0 · 注入无效';
              else if (!(ew.fdcr & 0x02)) efn.textContent = 'FDIO=0 · 不接 P3.5';
              else {
                /* FDIF 会一直挂到软件写 1 清，所以正常后也要把标志位一起报出来 */
                efn.textContent = (ew.fault ? '故障高阻' : '正常')
                  + ' · FDIF ' + (ew.fdcr & 1)
                  + (ew.ecbi ? ' · 归零 ' + (ew.irqWrap | 0) : '');
              }
            }
            var ecomp = $('epwm-comp');
            if (ecomp) {
              var cpv = vm && vm.pwm ? vm.pwm.comp : null;
              ecomp.textContent = !cpv
                ? '选一组通道，按当前 PWM 时钟算双沿死区'
                : cpv.all ? '四组 · 死区 ' + cpv.dt + ' 计数 · 高 ' + cpv.high + '/' + (cpv.period + 1)
                  : cpv.mode === 'three'
                    ? ('三相 · 死区 ' + cpv.dt + ' 计数 · 相位 ' + cpv.phases.join('/'))
                    : ('PWM' + cpv.base + '/' + (cpv.base + 1) + ' · 死区 ' + cpv.dt + ' 计数 · 高 '
                      + cpv.high + '/' + (cpv.period + 1));
            }
            var escope = $('epwm-scope');
            if (escope) {
              if (cpv && ew) {
                renderEpwmScope(escope, ew, cpv);
              } else {
                escope.hidden = true;
                escope.dataset.sig = '';
              }
            }
          }
        }

        /* LVD：只有 STC12 有；按钮注入事件，状态直接读 PCON.LVDF / IE.ELVD */
        var lvdCard = $('dev-lvd-card');
        if (lvdCard) {
          var hasLvd = !!chipExt.lvd;
          if (lvdCard.hidden !== !hasLvd) lvdCard.hidden = !hasLvd;
          if (hasLvd) {
            var lvdf = vm && vm.sfr ? ((vm.sfr.PCON || 0) & 0x20) : 0;
            var elvd = vm && vm.sfr ? ((vm.sfr.IE || 0) & 0x40) : 0;
            var ea = vm && vm.sfr ? ((vm.sfr.IE || 0) & 0x80) : 0;
            var lo = $('lvd-out');
            if (lo) {
              lo.textContent = 'LVDF ' + (lvdf ? 1 : 0);
              if (lo.classList) lo.classList.toggle('is-idle', !lvdf);
            }
            var ln = $('lvd-note');
            if (ln) {
              ln.textContent = elvd
                ? (ea ? 'ELVD=1 · EA=1 · 向量 6' : 'ELVD=1 · EA=0 · 只置标志')
                : 'ELVD=0 · 只置标志';
            }
          }
        }

        /* UART2：单独一份收发缓冲，程序写 S2BUF 就出现在这张卡里 */
        var u2raw = vm ? (vm.serial2 || '') : '';
        var u2text = u2raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        var u2log = $('uart2-log');
        if (u2log && u2log.textContent !== (u2text || '（还没有输出）')) {
          u2log.textContent = u2text || '（还没有输出）';
          u2log.scrollTop = u2log.scrollHeight;
        }
        var u2out = $('uart2-out');
        if (u2out) {
          u2out.textContent = u2raw ? '已发 ' + u2raw.length + ' B' : '未发';
          if (u2out.classList) u2out.classList.toggle('is-idle', !u2raw);
        }
        var u2pins = vm && vm.uart2Pins ? vm.uart2Pins() : ['P1.0', 'P1.1'];
        var u2rx = $('uart2-rx'), u2tx = $('uart2-txpin'), u2baud = $('uart2-baud');
        if (u2pins) {
          if (u2rx) u2rx.textContent = u2pins[0];
          if (u2tx) u2tx.textContent = u2pins[1];
        }
        if (u2baud) {
          var b2 = vm && vm.serial2Baud ? vm.serial2Baud() : 0;
          var b2src = vm && vm.core && vm.core.uart2 && vm.core.uart2.baud === 'brt' ? 'BRT' : 'T2';
          if (vm && vm.core && vm.core.uart2 && vm.core.uart2.baud === 'brt' && vm.sfr) {
            var b2mode = (vm.sfr.S2CON >> 6) & 3;
            if (b2mode === 0) b2src = 'Fosc/12';
            else if (b2mode === 2) b2src = (vm.sfr.AUXR & 0x08) ? 'Fosc/32' : 'Fosc/64';
          }
          u2baud.textContent = b2 ? b2src + ' · ' + Math.round(b2) + ' bps' : b2src + ' · —';
        }
        var u2mode = $('uart2-mode');
        if (u2mode && vm && vm.uart2BitMode) {
          var ubits = vm.uart2BitMode();
          var rb8 = (vm.sfr.S2CON & 0x04) ? 1 : 0;
          u2mode.textContent = ubits + ' 位帧 · RB8=' + rb8;
        }

        /* SPI：引脚组随 P_SW1 变，Flash 内容跨运行保留 */
        var sp = hw && hw.spi ? hw.spi : null;
        var spPins = vm && vm.spiPins ? vm.spiPins()
          : (chipExt.spi ? chipExt.spi.groups[0]
            : { ss: 'P1.2', mosi: 'P1.3', miso: 'P1.4', sclk: 'P1.5' });
        var spSs = $('spi-ss'), spMosi = $('spi-mosi'), spMiso = $('spi-miso'), spSclk = $('spi-sclk');
        if (spPins) {
          if (spSs) spSs.textContent = spPins.ss;
          if (spMosi) spMosi.textContent = spPins.mosi;
          if (spMiso) spMiso.textContent = spPins.miso;
          if (spSclk) spSclk.textContent = spPins.sclk;
        } else {
          if (spSs) spSs.textContent = '无效';
          if (spMosi) spMosi.textContent = '无效';
          if (spMiso) spMiso.textContent = '无效';
          if (spSclk) spSclk.textContent = '无效';
        }
        var spOut = $('spi-out');
        if (spOut && sp) {
          spOut.textContent = sp.mode === 'loop' ? '回环'
            : (sp.transfers ? 'Flash · ' + sp.transfers + ' B' : '待命');
          if (spOut.classList) spOut.classList.toggle('is-idle', !sp.transfers && sp.mode !== 'loop');
        }
        var spNote = $('spi-note');
        if (spNote && hw) {
          spNote.textContent = sp && sp.mode === 'loop'
            ? 'MISO = MOSI · 每写一次 SPDAT 回读同一字节'
            : 'JEDEC EF 40 18 · 写 ' + hw.spiFlashWrites() + ' 次';
        }
        var spHex = $('spi-hex');
        if (spHex && hw && sp && sp.mode !== 'loop') {
          var hex = hw.spiFlashHex(0, 16);
          if (spHex.textContent !== hex) spHex.textContent = hex;
        } else if (spHex && sp && sp.mode === 'loop') {
          spHex.textContent = '回环模式不显示 Flash 内容';
        }
        var spTiming = $('spi-timing');
        if (spTiming && vm && vm.spiTiming) {
          var timing = vm.spiTiming();
          if (timing) {
            spTiming.textContent = (timing.master ? '主机' : '从机')
              + ' · CPOL=' + timing.cpol + ' CPHA=' + timing.cpha
              + ' · ' + (timing.sampleEdge === 'leading' ? '首边沿' : '次边沿') + '采样'
              + (timing.byteUs ? ' · 8 位 ' + timing.byteUs.toFixed(1) + ' µs' : '');
          }
        }
        var spWcol = $('spi-wcol');
        if (spWcol) {
          var wcolOn = vm && vm.sfr ? ((vm.sfr.SPSTAT || 0) & 0x40) : 0;
          spWcol.textContent = 'WCOL=' + (wcolOn ? 1 : 0);
        }
        var spRx = $('spi-rx');
        if (spRx) {
          var rxLen = vm && vm.spi && vm.spi.rx ? vm.spi.rx.length : 0;
          spRx.textContent = 'RX ' + rxLen + '/2';
        }
        var spSlaveRx = $('spi-slave-rx');
        if (spSlaveRx) {
          var lastSlave = vm && vm.spi ? vm.spi.lastSlave : null;
          spSlaveRx.textContent = lastSlave
            ? '从机收 0x' + ('0' + lastSlave.received.toString(16).toUpperCase()).slice(-2)
            : '从机收 —';
        }

        /* 16 位软件 PWM：CCP 高速输出 + 中断改比较值 */
        var sw = vm && vm.softwarePwmSnapshot ? vm.softwarePwmSnapshot() : null;
        var swOut = $('softpwm-out'), swCh = $('softpwm-ch'), swPin = $('softpwm-pin'),
          swPeriod = $('softpwm-period'), swDuty = $('softpwm-duty'), swHz = $('softpwm-hz');
        if (swOut) {
          swOut.textContent = sw ? (sw.on ? '输出中' : '停') : '停';
          if (swOut.classList) swOut.classList.toggle('is-idle', !sw || !sw.on);
        }
        if (swCh) swCh.textContent = sw ? sw.name : 'CCP0';
        if (swPin) swPin.textContent = sw ? (sw.pin || '无效') : '—';
        if (swPeriod) swPeriod.textContent = sw
          ? '周期 0x' + ('000' + sw.period.toString(16).toUpperCase()).slice(-4) : '周期 —';
        if (swDuty) swDuty.textContent = sw && sw.duty != null
          ? '占空 ' + (sw.duty * 100).toFixed(1) + '%' : '占空 —';
        if (swHz) swHz.textContent = sw ? fmtHz(sw.hz) : '—';

        /* 可编程时钟输出：T0/T1/T2 溢出二分频 + SysClkO 状态 */
        var clk = vm && vm.clockOutSnapshot ? vm.clockOutSnapshot() : [];
        var clkOut = $('clock-out'), anyClk = false;
        for (var ki = 0; ki < clk.length; ki++) {
          var ck = clk[ki];
          if (!ck) continue;
          var suffix = ck.name === 'SYS' ? 's' : String(ki);
          var ckPin = $('clock-p' + suffix), ckMode = $('clock-m' + suffix),
            ckVal = $('clock-v' + suffix);
          if (ckPin) ckPin.textContent = ck.pin;
          if (ckMode) ckMode.textContent = ck.on ? '输出' : '—';
          if (ckVal) ckVal.textContent = ck.on ? fmtHz(ck.hz) : '—';
          if (ck.on) anyClk = true;
        }
        /* 没有对应定时器的行收起来：STC12 只有 T0/T1，没有 T2 和 SysClkO */
        for (var cri = 0; cri < 3; cri++) {
          var cr = $('clock-p' + cri);
          var hasRow = !!clk[cri];
          if (cr && cr.parentNode) cr.parentNode.hidden = !hasRow;
          if (!hasRow) {
            if (cr) cr.textContent = '—';
            var cm = $('clock-m' + cri), cv = $('clock-v' + cri);
            if (cm) cm.textContent = '—';
            if (cv) cv.textContent = '—';
          }
        }
        var sysHas = clk.some(function (c) { return c && c.name === 'SYS'; });
        var sysPin = $('clock-ps');
        if (sysPin && sysPin.parentNode) sysPin.parentNode.hidden = !sysHas;
        if (clkOut) {
          clkOut.textContent = anyClk ? '输出中' : '停';
          if (clkOut.classList) clkOut.classList.toggle('is-idle', !anyClk);
        }
      }
    }
  }
  (function initDevices() {
    function bindRange(id, key, fmt) {
      var el = $(id), out = $(id + '-v');
      if (!el || !el.addEventListener) return;
      function sync() {
        devState[key] = +el.value;
        if (out) out.textContent = fmt(devState[key]);
        if (hw) hw.setXpt(devState);
        renderDevices();
      }
      el.addEventListener('input', sync);
      sync();
    }
    bindRange('xpt-pot', 'pot', function (v) { return v + '%'; });
    bindRange('xpt-ntc', 'ntc', function (v) { return v + '℃'; });
    bindRange('xpt-ldr', 'ldr', function (v) { return v + ' lx'; });
    /* 片内 ADC：按核表通道数显示滑杆，值直接写进硬件模型 */
    for (var ai = 0; ai < 16; ai++) (function (ch) {
      var el = $('adc-' + ch), out = $('adc-' + ch + '-v');
      if (!el || !el.addEventListener) return;
      var syncAdc = function () {
        devState.adc[ch] = +el.value;
        if (out) out.textContent = el.value;
        if (hw) hw.setAdc(ch, devState.adc[ch]);
      };
      el.addEventListener('input', syncAdc);
      syncAdc();
    })(ai);

    /* UART2：把文本逐字节送进 rx2Queue，程序读 S2BUF 时就能拿到 */
    function sendUart2() {
      var inp = $('uart2-tx');
      var text = inp ? inp.value : '';
      if (!text) return;
      if (!vm || state !== 'running') {
        log('程序没在运行——先点「运行」，收到的字节才会进 S2BUF。', 'warn');
        return;
      }
      var b8el = $('uart2-bit8');
      var bit8 = b8el && b8el.value === '1' ? 1 : 0;
      for (var i = 0; i < text.length; i++) vm.receive2(text.charCodeAt(i) & 0xFF, bit8);
      log('已向 UART2 发送 ' + text.length + ' 个字节（第9位=' + bit8
        + '；进 S2BUF 并置 S2RI；开了 ES2 会进 interrupt 8）。', 'dim');
      inp.value = '';
      renderDevices();
    }
    var u2send = $('btn-uart2-send');
    if (u2send && u2send.addEventListener) u2send.addEventListener('click', sendUart2);
    var u2tx = $('uart2-tx');
    if (u2tx && u2tx.addEventListener) {
      u2tx.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); sendUart2(); }
      });
    }
    var u2clear = $('btn-uart2-clear');
    if (u2clear && u2clear.addEventListener) {
      u2clear.addEventListener('click', function () {
        if (vm) { vm.serial2 = ''; vm.serial2Dirty = false; }
        renderDevices();
      });
    }

    /* LVD：注入一次低电压事件，或手动清 PCON.LVDF，方便反复验证中断 6 */
    var lvdBtn = $('btn-lvd');
    if (lvdBtn && lvdBtn.addEventListener) {
      lvdBtn.addEventListener('click', function () {
        if (!vm || state !== 'running') {
          log('程序没在运行——先点「运行」，低电压事件才会置 LVDF 或进中断 6。', 'warn');
          return;
        }
        if (!vm.setLvd) {
          log('当前芯片没有 LVD 模型。', 'warn');
          return;
        }
        vm.setLvd(true);
        log('已注入一次低电压事件：PCON.LVDF=1；ELVD+EA 打开时进 interrupt 6。', 'dim');
        renderDevices();
      });
    }
    var lvdClear = $('btn-lvd-clear');
    if (lvdClear && lvdClear.addEventListener) {
      lvdClear.addEventListener('click', function () {
        if (!vm || !vm.sfr) return;
        vm.sfr.PCON = (vm.sfr.PCON || 0) & ~0x20;
        log('已手动清 PCON.LVDF；低电压恢复本身不会自动清这个标志。', 'dim');
        renderDevices();
      });
    }

    /* 增强型 PWM：按当前 PWM 时钟把一组通道改成互补输出，两个换向沿各留死区 */
    var epwmApply = $('epwm-apply');
    if (epwmApply && epwmApply.addEventListener) {
      epwmApply.addEventListener('click', function () {
        if (!vm || !vm.pwmApplyComplementary) { log('当前型号没有增强型 PWM。', 'err'); return; }
        var pairSel = $('epwm-pair');
        var pairRaw = pairSel ? pairSel.value : '0';
        var deadEl = $('epwm-dead');
        var dead = deadEl ? parseFloat(deadEl.value) : 0;
        if (!(dead >= 0)) dead = 0;
        var r;
        if (pairRaw === 'all') r = vm.pwmApplyComplementaryAll(dead);
        else if (pairRaw === 'three') r = vm.pwmApplyThreePhase(dead);
        else r = vm.pwmApplyComplementary(+pairRaw, dead);
        if (!r.ok) {
          log('互补输出没设上：' + r.reason, 'err');
          renderDevices();
          return;
        }
        var detail = '死区 ' + r.dt + ' 个计数，组内主通道 T1=' + r.leadT1 + '、从通道 T2='
          + r.trailT2 + '、T1=' + r.trailT1 + '（周期 ' + r.period + '，时钟 '
          + Math.round(r.hz) + ' Hz）。';
        if (r.mode === 'three') {
          log('三相（PWM0/1、2/3、4/5）已套上：三组高边相位 ' + r.phases.join('/') + '，' + detail, 'ok');
        } else if (r.all) {
          log('四组（PWM0/1、2/3、4/5、6/7）都改成互补：' + detail, 'ok');
        } else {
          log('PWM' + r.base + '/' + (r.base + 1) + ' 已改成互补：' + detail, 'ok');
        }
        renderDevices();
      });
    }

    /* 增强型 PWM 故障注入：按住等于把 P3.5 这路故障源拉到有效电平，松开恢复。
       和真实硬件一样，只有 PWMFDCR 里 ENFD=1、FDIO=1 才会真进故障高阻。 */
    var epwmFault = $('epwm-fault');
    if (epwmFault && epwmFault.addEventListener) {
      var epwmFaultWarned = false;
      var setEpwmFault = function (on) {
        if (!vm || !vm.pwmFaultInject) return;
        var fdcr = vm.sfr ? (vm.sfr.PWMFDCR | 0) : 0;
        var tripped = vm.pwmFaultInject(on);
        if (on && !(fdcr & 0x20) && !epwmFaultWarned) {
          epwmFaultWarned = true;
          log('故障检测没开：先给 PWMFDCR.ENFD（B5）写 1，注入才会把八路拉成高阻。', 'warn');
        } else if (on && !(fdcr & 0x02) && !epwmFaultWarned) {
          epwmFaultWarned = true;
          log('FDIO=0，故障输入没接到 P3.5；置 PWMFDCR.FDIO（B1）后再试。', 'warn');
        } else if (on && tripped) {
          log('已注入故障：八路 PWM 全部进高阻，FDIF 置 1；EFDI+EA 打开时进 interrupt 23。', 'warn');
        } else if (!on) {
          log('故障源已松开，八路输出恢复驱动（FDIF 仍要软件写 1 清）。', 'dim');
        }
        renderDevices();
      };
      epwmFault.addEventListener('pointerdown', function (e) {
        if (e && e.button) return;              /* 只认左键/触摸 */
        if (e && e.preventDefault) e.preventDefault();
        setEpwmFault(true);
      });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) {
        epwmFault.addEventListener(ev, function () { setEpwmFault(false); });
      });
      epwmFault.addEventListener('keydown', function (e) {
        if (e && (e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          if (e.preventDefault) e.preventDefault();
          setEpwmFault(true);
        }
      });
      epwmFault.addEventListener('keyup', function (e) {
        if (e && (e.key === ' ' || e.key === 'Enter')) {
          if (e.preventDefault) e.preventDefault();
          setEpwmFault(false);
        }
      });
      epwmFault.addEventListener('blur', function () { setEpwmFault(false); });
    }
    /* CCP 波形源：通道、频率、开关都直接写进当前 VM，运行中改也立刻生效 */
    var pcaSigOn = $('pca-sig-on');
    if (pcaSigOn && pcaSigOn.addEventListener) {
      pcaSigOn.checked = !!devState.pcaSignal.on;
      pcaSigOn.addEventListener('change', function () {
        setPcaSignal(null, null, pcaSigOn.checked);
        var s = devState.pcaSignal;
        log(s.on
          ? '波形源已接上：' + (vm && vm.pcaSignalInfo ? vm.pcaSignalInfo().pin : 'CCP') + ' 输入 '
            + (s.hz >= 1000 ? (s.hz / 1000) + ' kHz' : s.hz + ' Hz') + ' 方波。'
          : '波形源已断开，CCP 引脚恢复由程序驱动。', 'dim');
      });
    }
    var pcaSigCh = $('pca-sig-ch');
    if (pcaSigCh && pcaSigCh.addEventListener) {
      pcaSigCh.value = String(devState.pcaSignal.channel);
      pcaSigCh.addEventListener('change', function () {
        setPcaSignal(+pcaSigCh.value, null, null);
        renderDevices();
      });
    }
    var pcaSigHz = $('pca-sig-hz');
    if (pcaSigHz && pcaSigHz.addEventListener) {
      pcaSigHz.value = String(devState.pcaSignal.hz);
      pcaSigHz.addEventListener('change', function () {
        setPcaSignal(null, +pcaSigHz.value, null);
        renderDevices();
      });
    }

    /* SPI 虚拟从机：Flash / 回环切换，擦除只清虚拟 Flash 内容 */
    var spiMode = $('spi-mode');
    if (spiMode && spiMode.addEventListener) {
      spiMode.value = devState.spiMode;
      spiMode.addEventListener('change', function () {
        devState.spiMode = spiMode.value === 'loop' ? 'loop' : 'flash';
        try { localStorage.setItem('c51lab.spimode', devState.spiMode); } catch (e) { /* 忽略 */ }
        if (hw) hw.setSpiMode(devState.spiMode);
        log(devState.spiMode === 'loop'
          ? 'SPI 从机已切成回环：MISO 会回读 MOSI 的同一字节。'
          : 'SPI 从机已切回 GD25Q80 Flash（JEDEC EF 40 18）。', 'dim');
        renderDevices();
      });
    }
    var spiClear = $('btn-spi-clear');
    if (spiClear && spiClear.addEventListener) {
      spiClear.addEventListener('click', function () {
        if (!hw) return;
        hw.spiClear();
        log('SPI Flash 已擦除为 0xFF。', 'dim');
        renderDevices();
      });
    }
    /* 从机模式：模拟外部主机发一字节，顺带把 MISO 上预装的字节读回来 */
    function sendSpiMaster() {
      if (!vm || state !== 'running') {
        log('程序没在运行——先点「运行」，从机才会响应主机时钟。', 'warn');
        return;
      }
      if (!vm.spiSlaveExchange) {
        log('当前芯片没有 SPI 从机模型。', 'warn');
        return;
      }
      var inp = $('spi-master-tx');
      var txt = inp ? inp.value.trim() : '';
      if (!txt) return;
      var b;
      if (/^0x/i.test(txt)) b = parseInt(txt, 16);
      else if (txt.length === 1) b = txt.charCodeAt(0);
      else b = parseInt(txt, 16);
      if (!isFinite(b)) {
        log('SPI 主机字节要写 0x5A、5A 或单个字符。', 'warn');
        return;
      }
      var before = vm.sfr.SPDAT;
      var rx = vm.spiSlaveExchange(b & 0xFF);
      log('SPI 主机发 0x' + ('0' + (b & 0xFF).toString(16).toUpperCase()).slice(-2)
        + '，从机 SPDAT 预装 0x' + ('0' + (before & 0xFF).toString(16).toUpperCase()).slice(-2)
        + '，MISO 回读 0x' + ('0' + (rx & 0xFF).toString(16).toUpperCase()).slice(-2) + '。', 'dim');
      if (inp) inp.value = '';
      renderDevices();
    }
    var spiMaster = $('btn-spi-master');
    if (spiMaster && spiMaster.addEventListener) spiMaster.addEventListener('click', sendSpiMaster);
    var spiMasterTx = $('spi-master-tx');
    if (spiMasterTx && spiMasterTx.addEventListener) {
      spiMasterTx.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); sendSpiMaster(); }
      });
    }
    var tEl = $('ds-temp'), tOut = $('ds-temp-v'), tB = $('ds-temp-b');
    if (tEl && tEl.addEventListener) {
      var syncTemp = function () {
        devState.temp = +tEl.value;
        var txt = devState.temp.toFixed(1) + '℃';
        if (tOut) tOut.textContent = txt;
        if (tB) tB.textContent = txt;
        if (hw) hw.setTemp(devState.temp);
      };
      tEl.addEventListener('input', syncTemp);
      syncTemp();
    }
    var batt = $('rtc-batt');
    if (batt && batt.addEventListener) {
      batt.addEventListener('change', function () {
        devState.batt = batt.checked;
        if (hw) hw.setRtcBattery(devState.batt, vm);
        log(devState.batt ? 'DS1302 备用电池已接上：复位后继续走时。' : 'DS1302 备用电池断开：断电后时间不再走。', 'dim');
      });
    }
    var syncBtn = $('rtc-sync');
    if (syncBtn && syncBtn.addEventListener) {
      syncBtn.addEventListener('click', function () {
        if (!hw) return;
        var d = new Date();
        hw.setRtc({
          year: d.getFullYear() % 100,
          month: d.getMonth() + 1,
          date: d.getDate(),
          hour: d.getHours(),
          minute: d.getMinutes(),
          second: d.getSeconds(),
          day: d.getDay() === 0 ? 7 : d.getDay()
        }, vm);
        renderDevices();
        log('已把电脑当前时间写入 DS1302。', 'dim');
      });
    }
    var irBtns = document.querySelectorAll('[data-ir]');
    Array.prototype.forEach.call(irBtns, function (b) {
      if (!b.addEventListener) return;
      b.addEventListener('click', function () {
        if (!hw) return;
        var code = parseInt(b.getAttribute('data-ir'), 16);
        hw.irSend(code, vm);
        var out = $('ir-out');
        if (out) out.textContent = 'NEC 0x' + ('0' + code.toString(16).toUpperCase()).slice(-2);
        log('红外已发送 NEC 命令 0x' + ('0' + code.toString(16).toUpperCase()).slice(-2), 'dim');
      });
    });
    var devToggle = $('dev-toggle'), devPanel = document.querySelector('.dev-panel');
    if (devToggle && devPanel && devToggle.addEventListener) {
      devToggle.addEventListener('click', function () {
        var on = devPanel.classList.toggle('collapsed');
        devToggle.textContent = on ? '展开' : '收起';
      });
    }
    function pinOptions() {
      var list = [''];
      [1, 3].forEach(function (p) {
        for (var b = 0; b < 8; b++) list.push('P' + p + '.' + b);
      });
      return list;
    }
    function bindPin(id, obj, key, after) {
      var sel = $(id);
      if (!sel || !sel.appendChild) return;
      pinOptions().forEach(function (p) {
        var o = document.createElement('option');
        o.value = p;
        o.textContent = p || '不接';
        sel.appendChild(o);
      });
      sel.value = obj[key] || '';
      sel.addEventListener('change', function () {
        obj[key] = sel.value;
        saveExtPins();
        if (after) after();
      });
    }
    bindPin('motor-in1', extPins.motor, 'in1', applyMotorPins);
    bindPin('motor-in2', extPins.motor, 'in2', applyMotorPins);
    bindPin('motor-ena', extPins.motor, 'ena', applyMotorPins);
    bindPin('eeprom-scl', extPins.eeprom, 'scl', applyEepromPins);
    bindPin('eeprom-sda', extPins.eeprom, 'sda', applyEepromPins);
    var eepromClear = $('eeprom-clear');
    if (eepromClear && eepromClear.addEventListener) {
      eepromClear.addEventListener('click', function () {
        if (!hw) return;
        hw.eepromClear();
        lastEepromWrites = -1;
        syncEeprom();
        log('AT24C02 已清空：256 字节全部回到 0xFF。', 'dim');
      });
    }
    renderDevices();
  })();

  /* ---------------- 页面导航 ----------------
     胶囊本身就是主导航：写代码 / 开发板 / 时序图。
     开发板卡片是一块整体，在两个页面之间搬动（不重新渲染，省得丢状态）。
     分层同 ui-studies：capsule 玻璃容器 → hover-pill 灰色悬停底（即时跟随）
     → blob 白色主指示块（阻尼弹簧追赶，速度驱动液态形变）→ 文字层反色
  ---------------------------------------------------------------- */
  var PAGE_ORDER = ['code', 'notes', 'board', 'circuit', 'scope'];
  var curPage = 'code';
  var capsuleGo = null;   /* 由 initCapsule 注入：把白色滑块移到对应页面 */

  function setPage(name) {
    if (PAGE_ORDER.indexOf(name) < 0) return;
    curPage = name;
    for (var i = 0; i < PAGE_ORDER.length; i++) {
      var el = $('page-' + PAGE_ORDER[i]);
      if (el && el.classList) {
        if (PAGE_ORDER[i] === name) el.classList.add('active'); else el.classList.remove('active');
      }
    }
    if (capsuleGo) capsuleGo(name);
    var slot = $(name === 'board' ? 'slot-board-main' : 'slot-code-board');
    var card = $('board-card');
    if (slot && card && card.parentNode !== slot) slot.appendChild(card);
    if (name === 'board') syncBoardChipView();
    if (name !== 'board') {
      pauseHardwareView();
      if (boardView !== 'native') updateButtons();
    }
    if (name === 'circuit') ensureCircuitFrame();
    if (name === 'scope') { autoSpan(); drawScope(); }
    if (name === 'notes') updateLessonFade();
    if (name === 'code') { refreshGutter(); paintCode(); syncCodeScroll(); }
    closeZoom();            /* 换页时别让全屏板盖在新页面上 */
    updateZoomLabel();      /* 按钮文案跟着当前页面走 */
    forceRender = true;
    if (name === 'board' && !boardViewRestored) {
      boardViewRestored = true;
      var sv = readSavedBoardView();
      if (sv !== 'native') setBoardView(sv);
    }
  }

  /* 从一级导航进「电路实验台」时回到默认的实验台子页；
     否则上次停在「面包板」，再点一级导航会看起来像整个电路实验台都变成了面包板。 */
  function openPage(name) {
    if (name === 'circuit') { setCircuitTool('lab'); return; }
    setPage(name);
  }

  /* ==================== 开发板页视图：功能板 / 引脚板 ==================== */
  var boardView = 'native';   /* native = 3D 功能板；pin = 引脚板（iframe） */
  var hwReady = false, hwWanted = 'pindemo', pinState = 'stopped', hwHintTimer = 0;
  var BOARD_VIEW_KEY = 'mcu51.boardview.v1';
  var boardViewRestored = false;

  /* ==================== 电路实验台页：整屏 iframe + 页内工具条 ==================== */
  var TOOL_LABELS = { lab: '电路实验台', ban: '面包板', eda: '画板模拟', calc: '参数计算器' };
  var HW_TOOL_KEY = 'mcu51.hwtool.v1';
  var hwTool = 'lab';
  var labReady = false;
  function readSavedHwTool() {
    try {
      var v = localStorage.getItem(HW_TOOL_KEY);
      return TOOL_LABELS[v] ? v : 'lab';
    } catch (e) { return 'lab'; }
  }
  function saveHwTool(v) {
    try { localStorage.setItem(HW_TOOL_KEY, v); } catch (e) {}
  }
  function readSavedBoardView() {
    try {
      var v = localStorage.getItem(BOARD_VIEW_KEY);
      return v === 'pin' ? 'pin' : 'native';
    } catch (e) { return 'native'; }
  }
  function saveBoardView(v) {
    try { localStorage.setItem(BOARD_VIEW_KEY, v); } catch (e) {}
  }
  function updateBoardViewUI(view) {
    var btns = document.querySelectorAll('#board-view-tabs button');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-view') === view;
      btns[i].classList.toggle('on', on);
      btns[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
  }
  function pinGaps(text) {
    var gaps = [], t = text || '';
    /* 引脚板 iframe 仍是 1602；功能板已支持 12864，所以这里只做提示，不拦运行 */
    if (/LCD12864/i.test(t)) gaps.push('LCD12864');
    return gaps;
  }
  function updatePinCapNote(text) {
    var box = $('pin-cap-note'), note = $('pin-cap-text');
    if (!box || !note) return;
    if (boardView !== 'pin') { box.hidden = true; return; }
    var src = text != null ? text : currentSource().text;
    var gaps = pinGaps(src);
    if (!gaps.length) { box.hidden = true; return; }
    note.textContent = '当前代码用到 ' + gaps.join('、') + '，引脚板不显示这部分。完整效果请用功能板。';
    box.hidden = false;
  }

  function boardHwFrame() { return $('hw-frame'); }
  function postHw(msg) {
    var fr = boardHwFrame();
    if (!fr || !fr.contentWindow || !hwReady) return false;
    try { fr.contentWindow.postMessage(msg, '*'); return true; } catch (e) { return false; }
  }
  function labFrame() { return $('lab-frame'); }
  function postLab(msg) {
    var fr = labFrame();
    if (!fr || !fr.contentWindow || !labReady) return false;
    try { fr.contentWindow.postMessage(msg, '*'); return true; } catch (e) { return false; }
  }
  function setBoardHint(text, isErr) {
    var h = $('board-view-hint');
    if (!h) return;
    h.textContent = text;
    h.style.color = isErr ? 'var(--danger)' : '';
    if (hwHintTimer) { clearTimeout(hwHintTimer); hwHintTimer = 0; }
    if (isErr) hwHintTimer = setTimeout(function () {
      /* 错误提示 5 秒后收掉；平时不常驻小字，保持工具栏干净 */
      setBoardHint('');
    }, 5000);
  }
  function currentSource() {
    var f = fileOf(project.active);
    if (!f || !/\.(c|h)$/i.test(f.path)) f = fileOf('main.c') || f;
    if (!f) return { name: 'main.c', text: codeEl ? codeEl.value : '' };
    var text = (f.path === project.active && codeEl) ? codeEl.value : f.content;
    return { name: f.path, text: text };
  }
  /* 引脚板那套解释器只吃单个文件：多文件工程先把工程压平成一份翻译单元，
     压平后解析不过（例如 static 重名）再退回当前打开的文件。 */
  function pinProgram() {
    var s = currentSource();
    if (!s) return null;
    var files = (project.files || []).filter(function (f) { return /\.(c|h|inc)$/i.test(f.path); });
    if (files.length > 1 && typeof C51 !== 'undefined' && C51.flattenProject) {
      try {
        var flat = C51.flattenProject(project.files);
        C51.parseUnit(flat);
        return { name: '工程 · ' + files.length + ' 个文件', text: flat, merged: true };
      } catch (e) { /* 退回当前文件 */ }
    }
    return s;
  }
  function sendPinCode() {
    var s = pinProgram();
    if (!s) return null;
    postHw({ type: 'hw:code', name: s.name, text: s.text, merged: !!s.merged,
      chipId: normalizeChipId(project.chipId), chipName: currentChip().name });
    updatePinCapNote(s.text);
    return s;
  }
  function loadHwFrame() {
    var fr = boardHwFrame();
    if (!fr) return;
    if (!fr.getAttribute('src')) {
      var theme = document.documentElement.classList.contains('light') ? 'light' : 'dark';
      fr.src = 'hardware.html?theme=' + theme + '&chip=' + encodeURIComponent(normalizeChipId(project.chipId)) + '#pindemo';
    }
  }
  function pauseHardwareView() {
    if (pinState === 'running') postHw({ type: 'hw:pause' });
  }
  /* ---------- 电路实验台（一级页） ---------- */
  function updateCircuitTabs(view) {
    var tabs = $('circuit-tabs');
    if (!tabs) return;
    var btns = tabs.querySelectorAll('button[data-view]');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-view') === view;
      btns[i].classList.toggle('on', on);
      btns[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
  }
  function ensureCircuitFrame() {
    var fr = labFrame();
    if (!fr) return;
    if (!fr.getAttribute('src')) {
      var theme = document.documentElement.classList.contains('light') ? 'light' : 'dark';
      fr.src = 'hardware.html?theme=' + theme + '&chip=' + encodeURIComponent(normalizeChipId(project.chipId)) + '#' + hwTool;
    }
  }
  function setCircuitTool(view) {
    if (!TOOL_LABELS[view]) view = 'lab';
    hwTool = view;
    saveHwTool(view);
    updateCircuitTabs(view);
    if (curPage !== 'circuit') setPage('circuit');
    ensureCircuitFrame();
    if (labReady) postLab({ type: 'hw:view', view: view });
  }

  function setBoardView(view) {
    var page = $('page-board');
    if (!page) return;
    /* 链接或旧菜单里还可能传来工具视图，统一转去一级页「电路实验台」 */
    if (TOOL_LABELS[view]) { setCircuitTool(view); return; }
    if (view === 'pin' && isArmProject()) {
      log('STM32 工程没有 8051 引脚板：引脚在开发板的 35 格排针上。', 'dim');
      showToast('STM32 没有 8051 引脚板');
      return;
    }
    if (view !== 'pin') view = 'native';
    if (view !== 'pin' && pinState === 'running') postHw({ type: 'hw:pause' });
    boardView = view;
    saveBoardView(view);
    page.classList.toggle('hw-mode', view === 'pin');
    updateBoardViewUI(view);
    var box = $('pin-cap-note');
    if (view !== 'pin' && box) box.hidden = true;
    if (view === 'native') {
      setBoardHint('');
      updateButtons();
      forceRender = true;
      return;
    }
    closeZoom();
    if (curPage !== 'board') setPage('board');
    loadHwFrame();
    hwWanted = 'pindemo';
    if (hwReady) postHw({ type: 'hw:view', view: hwWanted });
    setBoardHint('');
    sendPinCode();
  }
  function hwRun() {
    if (boardView !== 'pin') { setBoardHint('这个视图不运行代码', true); return; }
    if (!hwReady) { setBoardHint('引脚板还在加载，稍等一下', true); return; }
    sendPinCode();
    postHw({ type: 'hw:run' });
  }
  (function initBoardViewTabs() {
    var tabs = $('board-view-tabs');
    if (tabs) {
      tabs.addEventListener('click', function (e) {
        var b = e.target && e.target.closest ? e.target.closest('button[data-view]') : null;
        if (b) setBoardView(b.getAttribute('data-view'));
      });
    }
    var labTabs = $('circuit-tabs');
    if (labTabs) {
      labTabs.addEventListener('click', function (e) {
        var b = e.target && e.target.closest ? e.target.closest('button[data-view]') : null;
        if (b) setCircuitTool(b.getAttribute('data-view'));
      });
    }
    var back = $('pin-cap-back');
    if (back) back.addEventListener('click', function () { setBoardView('native'); });
    hwTool = readSavedHwTool();
    updateCircuitTabs(hwTool);
    updateBoardViewUI(boardView);
  })();

  /* 硬件页（引脚板 / 电路实验台两个 iframe）→ 主应用 */
  window.addEventListener('message', function (e) {
    var pv = chipPreviewFrame();
    var fr = boardHwFrame();
    var lab = labFrame();
    var light = document.documentElement.classList.contains('light');
    var d = e.data || {};
    if (pv && pv.contentWindow && e.source === pv.contentWindow) {
      if (d.type === 'hw:ready') {
        chipPreview.ready = true;
        chipPreviewPost({ type: 'hw:view', view: 'pindemo' });
        chipPreviewPost({ type: 'hw:theme', light: light });
        sendChipPreviewCode();
        updateChipPreviewButtons();
      } else if (d.type === 'hw:state') {
        chipPreview.state = d.state || 'stopped';
        updateChipPreviewButtons();
        if (d.error) log('只读试用：' + d.error, 'err');
      } else if (d.type === 'hw:error') {
        log('只读试用：' + d.text, 'err');
      }
      return;
    }
    if (lab && lab.contentWindow && e.source === lab.contentWindow) {
      if (d.type === 'hw:ready') {
        labReady = true;
        postLab({ type: 'hw:view', view: hwTool });
        postLab({ type: 'hw:theme', light: light });
      }
      return;
    }
    if (!fr || !fr.contentWindow || e.source !== fr.contentWindow) return;
    if (d.type === 'hw:ready') {
      hwReady = true;
      postHw({ type: 'hw:view', view: hwWanted });
      postHw({ type: 'hw:theme', light: light });
      if (boardView === 'pin') sendPinCode();
      return;
    }
    if (d.type === 'hw:state') {
      pinState = d.state || 'stopped';
      if (boardView === 'pin' && curPage === 'board') {
        var label = $('btn-run-label');
        if (label) label.textContent = pinState === 'paused' ? '继续' : '运行';
        var p = $('btn-pause');
        if (p) p.disabled = pinState !== 'running';
        if (d.error) setBoardHint('引脚板错误：' + d.error, true);
        /* 正常状态不常驻 P0~P3 小字；端口电平在「引脚板」左侧面板里看 */
        else setBoardHint('');
      }
      return;
    }
    if (d.type === 'hw:error') setBoardHint('引脚板错误：' + d.text, true);
  });

  /* ---------------- 讲义页：知识点 + 可选配套例程 ----------------
     例程在这里展示和复制；带 chipId 的 STC15 例程还能「载入并运行」：
     先给当前工程留一份「快照」，再新建同名芯片工程、写入 main.c、编译运行，
     最后按例程的 check 读串口 / Flash 给出判定。
     数据来自 src/lessons.js。
  ---------------------------------------------------------------- */
  var lessonRunPending = '', lessonRunTimer = 0, lessonCurrentId = '';

  function updateLessonFade() {
    var el = $('lesson-scroll');
    if (!el || !el.classList) return;
    var more = (el.scrollHeight || 0) - (el.scrollTop || 0) - (el.clientHeight || 0) > 2;
    el.classList.toggle('fade', more);
  }

  function selectLesson(i) {
    var list = window.LESSONS || [];
    if (!list.length) return;
    var idx = Math.max(0, Math.min(list.length - 1, i | 0));
    var ls = list[idx];
    lessonCurrentId = ls.id;
    lessonRunPending = '';
    /* 离开捕获例程时断开波形源，避免它继续顶住别的例程要用的 CCP 引脚 */
    if (devState.pcaSignal.on && ls.id !== 'stc12-pca-compare') setPcaSignal(null, null, false);
    if (lessonRunTimer) { clearTimeout(lessonRunTimer); lessonRunTimer = 0; }
    var chapter = $('lesson-chapter'), goal = $('lesson-goal');
    var points = $('lesson-points');
    var codeWrap = $('lesson-code-wrap'), codeEl = $('lesson-code'), codeFile = $('lesson-code-file');
    var codeCopy = $('lesson-code-copy'), codeRun = $('lesson-code-run'), verdict = $('lesson-verdict');
    if (chapter) chapter.textContent = ls.chapter;
    if (goal) goal.textContent = '预期现象：' + ls.goal;
    if (points) points.innerHTML = ls.points.map(function (p) { return '<li>' + p + '</li>'; }).join('');
    if (codeWrap) codeWrap.hidden = !ls.code;
    if (codeEl) codeEl.textContent = ls.code || '';
    if (codeFile) codeFile.textContent = ls.fileName || '';
    if (codeCopy) {
      codeCopy.hidden = !ls.code;
      codeCopy.textContent = '复制代码';
      codeCopy.onclick = function () {
        if (!ls.code) return;
        copyText(ls.code).then(function () {
          codeCopy.textContent = '已复制';
          setTimeout(function () { codeCopy.textContent = '复制代码'; }, 1200);
        }, function () {
          codeCopy.textContent = '复制失败';
          setTimeout(function () { codeCopy.textContent = '复制代码'; }, 1200);
        });
      };
    }
    if (codeRun) {
      codeRun.hidden = !(ls.code && ls.chipId);
      codeRun.disabled = false;
      codeRun.textContent = '载入并运行';
      codeRun.onclick = function () { onLessonRun(ls); };
    }
    if (verdict) {
      verdict.hidden = true;
      verdict.className = 'lesson-verdict';
      verdict.textContent = '';
    }
    Array.prototype.forEach.call(document.querySelectorAll('.lesson-btn'), function (b) {
      b.classList.toggle('active', +b.dataset.i === idx);
      b.setAttribute('aria-current', +b.dataset.i === idx ? 'true' : 'false');
    });
    /* 程序化切换（例如从搜索里选中）时，把所在芯片组展开 */
    var activeBtn = document.querySelector('.lesson-btn[data-i="' + idx + '"]');
    var groupBody = activeBtn && activeBtn.parentNode;
    if (groupBody && groupBody.classList && groupBody.classList.contains('lesson-group-b') && groupBody.hidden) {
      groupBody.hidden = false;
      if (groupBody.previousElementSibling) groupBody.previousElementSibling.setAttribute('aria-expanded', 'true');
    }
    var scroll = $('lesson-scroll');
    if (scroll) scroll.scrollTop = 0;
    updateLessonFade();
  }

  /* ---- 讲义例程：载入并运行 ---- */
  function lessonChipName(id) {
    try { return C51.resolveCore(id).name; } catch (e) { return String(id || ''); }
  }

  /* 当前工程里就是这条例程（芯片和 main.c 都对得上）：直接重跑，不再确认 */
  function lessonSameAsProject(ls) {
    if (!project || !project.files) return false;
    if (normalizeChipId(project.chipId) !== normalizeChipId(ls.chipId)) return false;
    var f = fileOf('main.c');
    var a = f ? String(f.content || '') : '';
    var b = String(ls.code || '');
    return a.replace(/\r\n?/g, '\n').trim() === b.replace(/\r\n?/g, '\n').trim();
  }

  /* 空白工程，或 main.c 就是某条例程原文（没被改过）：换下一条例程不会丢东西，
     不用二次确认；学生自己写过代码才提示先存快照。 */
  function lessonCodeIsExample() {
    if (!project || project.fs || !project.files || project.files.length !== 1) return false;
    var cur = String(codeEl.value || '').replace(/\r\n?/g, '\n').trim();
    if (!cur) return true;
    var list = window.LESSONS || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].code && String(list[i].code).replace(/\r\n?/g, '\n').trim() === cur) return true;
    }
    return false;
  }

  function showLessonVerdict(cls, text, goBoard) {
    var box = $('lesson-verdict');
    if (!box) return;
    box.className = 'lesson-verdict' + (cls ? ' ' + cls : '');
    box.textContent = '';
    var line = document.createElement('div');
    line.textContent = text;
    box.appendChild(line);
    if (goBoard) {
      var go = document.createElement('button');
      go.type = 'button';
      go.className = 'ghost verdict-go';
      go.textContent = '去开发板看运行结果';
      go.onclick = function () { setPage('board'); };
      box.appendChild(go);
    }
    box.hidden = false;
  }

  function onLessonRun(ls) {
    if (!ls || !ls.code || !ls.chipId) return;
    if (lessonRunPending !== ls.id && !lessonSameAsProject(ls) && !lessonCodeIsExample()) {
      lessonRunPending = ls.id;
      var btn = $('lesson-code-run');
      if (btn) btn.textContent = '确认载入';
      showLessonVerdict('warn', '载入会新建一个 ' + lessonChipName(ls.chipId)
        + ' 工程：当前工程先存进「快照」，再写入这条例程。确认后点「确认载入」。');
      return;
    }
    lessonRunPending = '';
    var runBtn = $('lesson-code-run');
    if (runBtn) { runBtn.disabled = true; runBtn.textContent = '载入中…'; }
    showLessonVerdict('', '正在载入、编译并运行…');
    setTimeout(function () {
      try {
        runLessonNow(ls);
      } finally {
        if (runBtn) { runBtn.disabled = false; runBtn.textContent = '载入并运行'; }
      }
    }, 30);
  }

  function runLessonNow(ls) {
    if (project.fs) {
      showLessonVerdict('err', '当前工程连着磁盘文件夹，载入会覆盖磁盘里的 main.c。'
        + '先在左上角工程徽标里断开文件夹，再回来载入例程。');
      return;
    }
    flushSave();
    if (!saveProject() || !backupBeforeChipSwitch()) {
      showLessonVerdict('err', '当前工程没能存进浏览器或「快照」（本地存储可能已满）。'
        + '为免丢代码，这次不载入；可以先「导出工程」备份。');
      return;
    }
    openBlankProject(true, ls.chipId);
    var f = fileOf('main.c');
    if (f) { f.content = ls.code; f.dirty = false; }
    codeEl.value = ls.code;
    histReset('main.c', ls.code);
    refreshGutter();
    paintCode();
    saveProject();
    state = 'stopped';
    if (!build()) {
      showLessonVerdict('err', '例程没能编译通过：切到「写代码」页，左下角「编译输出」里有具体报错行。');
      return;
    }
    state = 'running';
    pausedAtBp = false;
    setStatus('running', '运行中');
    updateButtons();
    renderDebug();
    if (!ls.check) {
      showLessonVerdict('ok', '已载入并开始运行。', true);
      return;
    }
    waitLessonCheck(ls);
  }

  /* 串口输出是运行几帧之后才出现的：轮询等一会儿，别用一个固定延时赌运气 */
  var LESSON_SEG = [0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F, 0x40];
  function lessonSerial() { return String(vm && vm.serial || ''); }
  function lessonSerial2() { return String(vm && vm.serial2 || ''); }
  function lessonGlobal(name) { return vm && vm.globals ? vm.globals[name] : undefined; }
  function lessonHex(n, w) {
    var s = (n & 0xFFFF).toString(16).toUpperCase();
    while (s.length < (w || 4)) s = '0' + s;
    return s;
  }
  function lessonPass(text) { showLessonVerdict('ok', text, true); }
  function lessonFail(text) { showLessonVerdict('err', text); }

  /* 每 80ms 看一次条件；到截止时间也把结果交给 check 去解释原因 */
  function lessonWaitFor(ls, test, check, timeout) {
    var deadline = Date.now() + (timeout || 3500);
    if (lessonRunTimer) { clearTimeout(lessonRunTimer); lessonRunTimer = 0; }
    (function poll() {
      lessonRunTimer = 0;
      if (lessonCurrentId !== ls.id) return;
      if (vm && vm.error) { lessonFail('运行出错：' + vm.error + '（行号见「编译输出」）。'); return; }
      if (test() || Date.now() > deadline) { check(); return; }
      lessonRunTimer = setTimeout(poll, 80);
    })();
  }

  /* 需要替学生操作的检查：等一段 → 发一帧 / 按一次键 → 再等一段 */
  function lessonSteps(ls, steps) {
    var i = 0;
    if (lessonRunTimer) { clearTimeout(lessonRunTimer); lessonRunTimer = 0; }
    (function next() {
      lessonRunTimer = 0;
      if (lessonCurrentId !== ls.id) return;
      if (vm && vm.error) { lessonFail('运行出错：' + vm.error + '（行号见「编译输出」）。'); return; }
      if (i >= steps.length) return;
      var st = steps[i++];
      if (typeof st.check === 'function') { st.check(); return; }
      if (typeof st.run === 'function') {
        st.run();
        lessonRunTimer = setTimeout(next, st.wait || 0);
        return;
      }
      if (st.send != null && vm && vm.receive2) vm.receive2(st.send, st.bit8 ? 1 : 0);
      else if (st.uart != null && vm && vm.receive) vm.receive(st.uart);
      else if (st.key && hw && vm) hw.setKey(vm, st.key, !!st.down);
      else if (st.matrix && hw) hw.pressMatrix(st.matrix[0], st.matrix[1], !!st.down);
      lessonRunTimer = setTimeout(next, st.wait || 180);
    })();
  }

  /* 隔一段时间采一次 P2，用来看闪烁节奏、流水图案有没有真的在动 */
  function lessonSampleP2(ls, delay, duration, step, done) {
    var list = [];
    var startAt = Date.now() + (delay || 0);
    var endAt = startAt + duration;
    if (lessonRunTimer) { clearTimeout(lessonRunTimer); lessonRunTimer = 0; }
    (function poll() {
      lessonRunTimer = 0;
      if (lessonCurrentId !== ls.id) return;
      if (vm && vm.error) { lessonFail('运行出错：' + vm.error + '（行号见「编译输出」）。'); return; }
      var now = Date.now();
      if (now < startAt) { lessonRunTimer = setTimeout(poll, 40); return; }
      if (vm && vm.ports) list.push({ t: vm.vtime, v: vm.ports.P2 });
      if (now > endAt) { done(list); return; }
      lessonRunTimer = setTimeout(poll, step || 60);
    })();
  }

  function lessonZeroBits(v) {
    var n = 0;
    for (var b = 0; b < 8; b++) if (!((v >> b) & 1)) n++;
    return n;
  }

  function checkUart2Param() {
    var txt = lessonSerial2();
    var m = /R=(\d+)/.exec(txt);
    if (!m) {
      lessonFail('等了 3 秒没看到串口输出。先看开发板右侧的 UART2 卡是不是「未发」，'
        + '再核对 S2CON=0x50 和 T2 的初值。');
      return;
    }
    var n = parseInt(m[1], 10);
    var hex = hw && hw.spiFlashHex ? String(hw.spiFlashHex(0, 1)) : '';
    var got = hex ? parseInt(hex, 16) : NaN;
    if (!isNaN(got) && got !== n) {
      lessonFail('串口报 R=' + n + '，但 SPI Flash 首字节是 0x' + hex + '，两边对不上：'
        + '检查 FlashRead 的 3 字节地址是不是发全了。');
      return;
    }
    lessonPass('判定通过：串口输出 R=' + n + '，SPI Flash 首字节 0x'
      + ('0' + n.toString(16).toUpperCase()).slice(-2)
      + '。到开发板右侧的 UART2 卡发 ? 可以查参数，发 W 会写入并加一。');
  }

  function checkSoftPwm() {
    var sw = vm && vm.softwarePwmSnapshot ? vm.softwarePwmSnapshot() : null;
    if (!sw || !sw.on) {
      lessonFail('软件 PWM 没有启动：检查 CCAPM0=0x4D、EA=1、CR=1。');
      return;
    }
    if (sw.period !== 0x4000) {
      lessonFail('实测周期是 0x' + lessonHex(sw.period) + '，不是 0x4000：'
        + '检查 PWM_PERIOD 和中断里的两段长度。');
      return;
    }
    if (!sw.measured || sw.duty == null) {
      lessonFail('周期对了，但还没测出占空比：确认中断里按 lowNext 交替加 0x1000 / 0x3000，并清了 CCF0。');
      return;
    }
    var d = sw.duty * 100;
    if (Math.abs(d - 25) > 2) {
      lessonFail('实测占空比 ' + d.toFixed(1) + '%，不是 25%：检查 PWM_HIGH 是不是 0x1000。');
      return;
    }
    lessonPass('判定通过：' + sw.name + '/' + sw.pin + ' 输出 16 位 PWM，周期 0x4000，占空 '
      + d.toFixed(1) + '%，约 ' + sw.hz.toFixed(1) + ' Hz。');
  }

  function checkPcaCapture() {
    var high = Number(lessonGlobal('highCnt')) || 0;
    var per = Number(lessonGlobal('periodCnt')) || 0;
    if (!per) {
      lessonFail('没有捕获到完整周期：检查 CCAPM0=0x31、P_SW1 是否把 CCP0 切到 P3.5、T0CLKO 是否打开。');
      return;
    }
    if (high >= per) {
      lessonFail('高电平计数 ' + high + ' 不小于周期 ' + per + '：捕获边沿顺序不对，检查 ISR 里读 P3.5 的判断。');
      return;
    }
    if (high < 200 || high > 300) {
      lessonFail('高电平计数 ' + high + '（0x' + lessonHex(high) + '）偏离约 250：'
        + '确认 CMOD=0x00、T0 按 256 计数。');
      return;
    }
    if (per < 430 || per > 570) {
      lessonFail('完整周期 ' + per + '（0x' + lessonHex(per) + '）偏离约 500：确认 T0CLKO 的溢出周期。');
      return;
    }
    lessonPass('判定通过：CCP0/P3.5 捕获高电平约 0x' + lessonHex(high) + '、周期约 0x'
      + lessonHex(per) + '（理论 0x0100 / 0x0200）。');
  }

  function checkPcaCompare() {
    var total = Number(lessonGlobal('total')) || 0;
    var vtime = vm && vm.vtime ? vm.vtime : 0;
    var p2 = vm && vm.ports ? vm.ports.P2 : 0;
    if (!total) {
      lessonFail('10 ms 比较中断一次都没来：检查 CCAPM0=0x49、首个比较值 0xEA60、EA=1、CR=1。');
      return;
    }
    if (Math.abs(vtime - total * 10) > 80) {
      lessonFail('累计 ' + total + ' 次中断用了 ' + Math.round(vtime) + ' ms，不是每次约 10 ms：'
        + '检查 PERIOD 与中断里的重装值。');
      return;
    }
    if (p2 & 0x01) {
      lessonFail('中断次数对了，但 P2.0 还没翻转：确认 ticks 到 50 时执行 P2 ^= 0x01。');
      return;
    }
    if (total < 45 || total > 80) {
      lessonFail('P2.0 翻转时累计了 ' + total + ' 次中断，不是约 50 次：检查 ticks 的门限。');
      return;
    }
    lessonPass('判定通过：累计 ' + total + ' 次 10 ms 比较中断后 P2.0 翻转，约 500 ms 一个心跳。');
  }

  function checkSpiWcol() {
    var wcol = Number(lessonGlobal('wcol')) || 0;
    var cleared = Number(lessonGlobal('cleared')) || 0;
    var first = Number(lessonGlobal('first')) || 0;
    var second = Number(lessonGlobal('second')) || 0;
    if (!wcol) {
      lessonFail('WCOL 没有置 1：两次 SPDAT 写入没撞上同一次传输，检查 SPCTL=0xD3（375 kHz）。');
      return;
    }
    if (first !== 0xFF) {
      lessonFail('碰撞后第一次读回 0x' + lessonHex(first, 2) + '，不是 0xFF：当前 0x9F 的传输被意外取消了。');
      return;
    }
    if (cleared !== 0) {
      lessonFail('写 SPSTAT=0xC0 后 WCOL 还是 1：检查清标志的写法。');
      return;
    }
    if (second !== 0xEF) {
      lessonFail('清标志后第二字节读回 0x' + lessonHex(second, 2) + '，不是 JEDEC ID 的 EF：'
        + '检查是否先等 SPIF 再写 SPDAT。');
      return;
    }
    lessonPass('判定通过：传输中写 SPDAT 置 WCOL=1、写入字节被丢弃，第一次读回 0xFF；'
      + '清标志后正常读到 JEDEC ID 的 EF。');
  }

  function checkUart2NineBit(ls) {
    lessonWaitFor(ls, function () { return lessonSerial2().indexOf('R') >= 0; }, function () {
      lessonSteps(ls, [
        { send: 0x32, bit8: 1 },
        { send: 0x41, bit8: 0, wait: 240 },
        { check: function () {
          var t = lessonSerial2();
          if (t.indexOf('OK') < 0) {
            lessonFail('发出地址帧 0x32 后没有回 OK：检查 S2CON=0xB0 和 MY_ADDR。');
            return;
          }
          if (t.indexOf('DA') < 0) {
            lessonFail('地址命中后数据帧 A 没有回显 DA：检查 selected 与 S2CON & 0x04 的判断。');
            return;
          }
          lessonPass('判定通过：地址帧 0x32 命中回 OK，随后数据帧 A 回显 DA；其他地址的数据帧被 SM2 过滤。');
        } }
      ]);
    });
  }

  function checkUart2Parity(ls) {
    lessonWaitFor(ls, function () { return lessonSerial2().indexOf('R') >= 0; }, function () {
      lessonSteps(ls, [
        { send: 0x55, bit8: 0 },
        { send: 0x55, bit8: 1, wait: 240 },
        { check: function () {
          var t = lessonSerial2();
          if (t.indexOf('DU') < 0) {
            lessonFail('合法帧 0x55 没有回 DU：检查 S2CON=0x90、先读 S2BUF 再清 S2RI。');
            return;
          }
          if (t.indexOf('EU') < 0) {
            lessonFail('第 9 位翻成 1 后没有回 EU：检查 S2CON & 0x04 与 Parity() 的比较。');
            return;
          }
          lessonPass('判定通过：0x55 的偶校验位为 0，合法帧回 DU；把第 9 位翻成 1 后回 EU。');
        } }
      ]);
    });
  }

  /* 连续注入多个激励的检查：每步先 run，等 wait，再跑 check；
     check 返回 false 表示已经 lessonFail 报过错，整条链停下。 */
  function lessonProbe(ls, steps) {
    var i = 0;
    if (lessonRunTimer) { clearTimeout(lessonRunTimer); lessonRunTimer = 0; }
    (function next() {
      lessonRunTimer = 0;
      if (lessonCurrentId !== ls.id) return;
      if (vm && vm.error) { lessonFail('运行出错：' + vm.error + '（行号见「编译输出」）。'); return; }
      if (i >= steps.length) return;
      var st = steps[i++];
      if (st.run) st.run();
      lessonRunTimer = setTimeout(function () {
        lessonRunTimer = 0;
        if (lessonCurrentId !== ls.id) return;
        if (st.check && st.check() === false) return;
        next();
      }, st.wait || 120);
    })();
  }

  /* 每隔 gap 采一次 CCP0 的占空比，用来确认呼吸灯真的在变 */
  function lessonSamplePwm(ls, count, gap, done) {
    var list = [];
    (function tick() {
      lessonRunTimer = 0;
      if (lessonCurrentId !== ls.id) return;
      if (vm && vm.error) { lessonFail('运行出错：' + vm.error + '（行号见「编译输出」）。'); return; }
      var p = hw && hw.pwm ? hw.pwm[0] : null;
      list.push(p ? p.duty : -1);
      if (list.length >= count) { done(list); return; }
      lessonRunTimer = setTimeout(tick, gap);
    })();
  }

  function checkStc12Adc(ls) {
    if (!vm || !vm.ports) {
      lessonFail('程序还没跑起来：先确认编译通过、状态显示「运行中」。');
      return;
    }
    if (!hw || !hw.setAdc) {
      lessonFail('读不到虚拟板的 ADC 通道：先确认左上角芯片选的是 STC12C5A60S2。');
      return;
    }
    if ((vm.sfr.P1ASF & 0x01) !== 0x01) {
      lessonFail('P1ASF=0x' + lessonHex(vm.sfr.P1ASF, 2) + '，P1.0 还没切成模拟输入：'
        + '先写 P1ASF = 0x01，再去启动转换。');
      return;
    }
    if ((vm.sfr.ADC_CONTR & 0x80) !== 0x80) {
      lessonFail('ADC_CONTR=0x' + lessonHex(vm.sfr.ADC_CONTR, 2) + '，POWER 位还是 0：'
        + '先写 0x80 给 ADC 上电，等 1 ms 再启动转换。');
      return;
    }
    lessonProbe(ls, [
      { run: function () { hw.setAdc(0, 0); }, wait: 220, check: function () {
          if (vm.ports.P2 !== 0xFF) {
            lessonFail('输入 0 时 P2=0x' + lessonHex(vm.ports.P2, 2) + '，应为 0xFF（8 灯全灭）：'
              + '检查 n=0 的分支有没有把 P2 写回 0xFF。');
            return false;
          }
        } },
      { run: function () { hw.setAdc(0, 640); }, wait: 220, check: function () {
          if (vm.sfr.ADC_RES !== 160) {
            lessonFail('输入 640 时 ADC_RES=' + vm.sfr.ADC_RES + '，应为 160（640>>2）：'
              + '确认 ADRJ=0 时读的是高 8 位，并且清 FLAG 后重新启动。');
            return false;
          }
          if (vm.ports.P2 !== 0xE0) {
            lessonFail('ADC_RES=160 时 P2=0x' + lessonHex(vm.ports.P2, 2) + '，应为 0xE0（亮 3 颗）：'
              + '检查 n = v>>5 与 P2 = ~(0xFF >> (8-n))。');
            return false;
          }
        } },
      { run: function () { hw.setAdc(0, 1023); }, wait: 220, check: function () {
          if (vm.ports.P2 !== 0x80) {
            lessonFail('满量程 1023 时 P2=0x' + lessonHex(vm.ports.P2, 2) + '，应为 0x80（只亮 D8）：'
              + 'ADC_RES=255 时 n 应为 7。');
            return false;
          }
          lessonPass('判定通过：注入 0 / 640 / 1023 后 ADC_RES 为 0 / 160 / 255，'
            + 'P2 依次 0xFF / 0xE0 / 0x80，8 颗灯按电压分成 8 档。');
          return false;
        } }
    ]);
  }

  function checkStc12Pwm(ls) {
    var p = hw && hw.pwm ? hw.pwm[0] : null;
    if (!p || !p.on) {
      lessonFail('CCP0 没有输出：检查 CMOD=0x08、CCAPM0=0x42、CR=1，'
        + '并确认 CCP0 没有被别的功能占用。');
      return;
    }
    if (p.pin !== 'P1.3') {
      lessonFail('PWM 输出跑到了 ' + p.pin + '，不是 P1.3：STC12 的 CCP0 默认引脚是 P1.3。');
      return;
    }
    if (p.bits !== 9) {
      lessonFail('当前是 ' + p.bits + ' 位 PWM，不是 9 位：PCA_PWM0 只有 EPC0H/EPC0L，'
        + '不要照 STC15 去写 EBS1:EBS0。');
      return;
    }
    if (Math.abs(p.hz - 46875) > 500) {
      lessonFail('PWM 频率 ' + Math.round(p.hz) + ' Hz，不是 46875 Hz：'
        + 'CMOD=0x08 才是 PCA 时钟 = SYSclk/1，周期固定 256 个 PCA 时钟。');
      return;
    }
    lessonSamplePwm(ls, 6, 120, function (list) {
      var min = Math.min.apply(null, list);
      var max = Math.max.apply(null, list);
      if (min < 0 || max - min < 0.08) {
        lessonFail('6 次采样里占空比几乎不变（' + Math.round(min * 100) + '%~'
          + Math.round(max * 100) + '%）：检查循环里是否把 d 同时写进 CCAP0L 和 CCAP0H，'
          + '并用 Wait 拉开变化节奏。');
        return;
      }
      lessonPass('判定通过：CCP0/P1.3 输出 9 位 PWM、46875 Hz；'
        + '占空比在 ' + Math.round(min * 100) + '%~' + Math.round(max * 100)
        + '% 之间来回变化，呼吸灯在动。');
    });
  }

  function checkStc12Uart2(ls) {
    var baud = vm && vm.serial2Baud ? vm.serial2Baud() : 0;
    var out = lessonSerial2();
    if (out.indexOf('UART2') < 0) {
      lessonFail('没等到 UART2 的启动行：检查 S2CON=0x50、BRT=0xD9、AUXR=0x14，'
        + '以及发送前是否等 S2TI 并清 0。');
      return;
    }
    if (!(baud > 9000 && baud < 10200)) {
      lessonFail('当前 UART2 波特率 ' + Math.round(baud) + ' bps，不是约 9615：'
        + 'AUXR=0x14 是 BRTR=1 + BRTx12=1；若写成 0x10 只有 12T，会掉到约 801 bps。');
      return;
    }
    lessonSteps(ls, [
      { send: 0x41, wait: 220 },
      { send: 0x5A, wait: 240 },
      { check: function () {
          var t = lessonSerial2();
          if (t.indexOf('[A]') < 0) {
            lessonFail('发 0x41 后没有回显 [A]：确认中断 8 里先读 S2BUF 再清 S2RI，'
              + '主循环看到 gotByte 后回发。');
            return;
          }
          if (t.indexOf('[Z]') < 0) {
            lessonFail('第二帧 0x5A 没有回显 [Z]：每收一帧都要清 S2RI，否则第二帧进不来。');
            return;
          }
          lessonPass('判定通过：UART2 按 BRT 的 9615 bps 打印启动行，'
            + '中断 8 收到 0x41 / 0x5A 后回显 [A] / [Z]。');
        } }
    ]);
  }

  function checkStc12Spi(ls) {
    if (!vm || !vm.sfr) {
      lessonFail('程序还没跑起来：先确认编译通过、状态显示「运行中」。');
      return;
    }
    if (!(vm.sfr.SPCTL & 0x40)) {
      lessonFail('SPCTL=0x' + lessonHex(vm.sfr.SPCTL, 2) + '，SPEN=0：'
        + '先写 SPCTL = 0xD0 打开 SPI 并使能主机模式。');
      return;
    }
    if (!(vm.sfr.SPCTL & 0x10)) {
      lessonFail('SPCTL=0x' + lessonHex(vm.sfr.SPCTL, 2) + '，MSTR=0：'
        + '本讲要主机模式，SPCTL 的 bit4 必须是 1。');
      return;
    }
    var out = lessonSerial();
    if (out.indexOf('SPI MASTER') < 0) {
      lessonFail('没等到启动行 SPI MASTER：检查 UART1 的 SCON=0x50、TH1=0xFD、TR1=1。');
      return;
    }
    if (out.indexOf('EF 40 18') < 0) {
      if (hw && hw.spi && hw.spi.mode === 'loop') {
        lessonFail('读到的不是 Flash ID：板级 SPI 卡现在在「回环」模式，0x9F 会被原样送回。'
          + '把从机切回 Flash 模式再运行。');
      } else {
        lessonFail('没读到 EF 40 18：先发 0x9F，再连发 3 个空字节，每个字节都要等 SPIF 并写 SPSTAT=0xC0。');
      }
      return;
    }
    if (!vm.spi || vm.spi.transfers < 4) {
      lessonFail('SPI 只交换了 ' + (vm.spi ? vm.spi.transfers : 0) + ' 次：'
        + '读 ID 需要 1 条命令 + 3 个空字节，共 4 次。');
      return;
    }
    lessonPass('判定通过：SPCTL=0xD0 进入主机模式，SPI 共交换 ' + vm.spi.transfers
      + ' 次，读回 JEDEC ID EF 40 18（2 MB Flash）。');
  }

  function checkStc12Lvd(ls) {
    if (!vm || !vm.sfr || !vm.setLvd) {
      lessonFail('程序还没跑起来：先确认编译通过、状态显示「运行中」。');
      return;
    }
    if (vm.sfr.PCON & 0x20) {
      lessonFail('PCON=0x' + lessonHex(vm.sfr.PCON, 2) + '，LVDF 还是 1：'
        + 'STC12 上电默认就是 1，先写 PCON &= ~0x20，再开 ELVD。');
      return;
    }
    if (!(vm.sfr.IE & 0x40)) {
      lessonFail('IE=0x' + lessonHex(vm.sfr.IE, 2) + '，ELVD=0：'
        + '要进中断 6，必须 ELVD=1 且 EA=1。');
      return;
    }
    if (!(vm.sfr.IE & 0x80)) {
      lessonFail('IE=0x' + lessonHex(vm.sfr.IE, 2) + '，EA=0：'
        + '只开 ELVD 不会进 ISR，总开关 EA 也要置 1。');
      return;
    }
    if (lessonSerial().indexOf('LVD READY') < 0) {
      lessonFail('没等到 LVD READY：检查 UART1 初始化，以及清 LVDF、开 ELVD 的顺序。');
      return;
    }
    lessonProbe(ls, [
      { run: function () { vm.setLvd(true); }, wait: 260, check: function () {
          if (lessonSerial().indexOf('LVD 1') < 0) {
            lessonFail('注入低电压后没打印 LVD 1：确认 ISR 写的是 interrupt 6，'
              + '并且 ELVD、EA 都已打开。');
            return false;
          }
          if (vm.sfr.PCON & 0x20) {
            lessonFail('ISR 返回后 LVDF 仍是 1：中断里必须写 LVDF = 0，'
              + '否则会立刻再次进入。');
            return false;
          }
        } },
      { run: function () { vm.setLvd(true); }, wait: 260, check: function () {
          if (lessonSerial().indexOf('LVD 2') < 0) {
            lessonFail('第二次注入没打印 LVD 2：检查 ISR 是否每次都清 LVDF，'
              + '并让 lvdCnt 继续累加。');
            return false;
          }
          lessonPass('判定通过：清掉上电默认的 LVDF 后开 ELVD+EA，'
            + '两次注入分别进中断 6，打印 LVD 1 / LVD 2，每次返回前都把 LVDF 清 0。');
        } }
    ]);
  }

  function checkStc12PcaCompare(ls) {
    if (!vm || !vm.sfr || !vm.pcaSnapshot) {
      lessonFail('程序还没跑起来：先确认编译通过、状态显示「运行中」。');
      return;
    }
    if (!(vm.sfr.CCON & 0x40)) {
      lessonFail('CCON=0x' + lessonHex(vm.sfr.CCON, 2) + '，CR=0：'
        + 'PCA 计数器没启动，捕获永远不会锁存；写完 CCAPM0 后要置 CR=1。');
      return;
    }
    if (vm.sfr.CCAPM0 !== 0x31) {
      lessonFail('CCAPM0=0x' + lessonHex(vm.sfr.CCAPM0, 2) + '，不是 0x31：'
        + '捕获需要 CAPP0(0x20)+CAPN0(0x10)+ECCF0(0x01)，不要置 ECOM0。');
      return;
    }
    var hz = vm.pcaClockHz ? vm.pcaClockHz() : 0;
    if (Math.abs(hz - 1e6) > 1) {
      lessonFail('PCA 计数时钟 ' + Math.round(hz) + ' Hz，不是 1 MHz：'
        + 'CMOD=0x00 在 STC12 上是 SYSclk/12，12 MHz 晶振正好 1 MHz。');
      return;
    }
    var snap = vm.pcaSnapshot()[0];
    if (!snap || !snap.capture || snap.pin !== 'P1.3') {
      lessonFail('CCP0 没有工作在 P1.3 捕获模式：检查 CCAPM0=0x31 和 AUXR1 的 PCA_P4 是否为 0。');
      return;
    }
    /* 例程依赖板级波形源；学生只点「载入并运行」时自动接上，省得先去找开关 */
    if (!vm.pcaSignalInfo || !vm.pcaSignalInfo().on) setPcaSignal(0, 100, true);
    var e0 = Number(lessonGlobal('edges')) || 0;
    lessonProbe(ls, [
      { run: function () { e0 = Number(lessonGlobal('edges')) || 0; },
        wait: 700, check: function () {
          var de = (Number(lessonGlobal('edges')) || 0) - e0;
          var hi = Number(lessonGlobal('highCnt'));
          var per = Number(lessonGlobal('periodCnt'));
          if (de < 30) {
            lessonFail('700 ms 里只捕获到 ' + de + ' 个边沿：确认板级「波形源」已打开，'
              + '通道 CCP0/P1.3、频率 100 Hz，并且 CCAPM0=0x31。');
            return false;
          }
          if (!(hi > 4500 && hi < 5500)) {
            lessonFail('实测高电平 ' + hi + ' 个计数，不是 5000 左右：'
              + '1 MHz 下 100 Hz 方波的高电平应为 5 ms = 5000 个计数。');
            return false;
          }
          if (!(per > 9500 && per < 10500)) {
            lessonFail('实测周期 ' + per + ' 个计数，不是 10000 左右：'
              + '确认波形源频率是 100 Hz，PCA 时钟是 1 MHz。');
            return false;
          }
          lessonPass('判定通过：CCP0/P1.3 工作在 16 位捕获模式，700 ms 内捕获 ' + de
            + ' 个边沿；高电平 ' + hi + ' 个计数，周期 ' + per
            + ' 个计数（1 MHz，即 5 ms / 10 ms）。');
        } }
    ]);
  }

  function checkStc12ClkFe(ls) {
    if (!vm || !vm.sfr || !vm.clockOutInfo) {
      lessonFail('程序还没跑起来：先确认编译通过、状态显示「运行中」。');
      return;
    }
    var info = vm.clockOutInfo('T0');
    if (!info || !info.on) {
      lessonFail('P3.4 没有时钟输出：检查 WAKE_CLKO |= 0x01（T0CLKO）和 TR0=1，'
        + '只配定时器不置 T0CLKO 引脚不会动。');
      return;
    }
    if (info.pin !== 'P3.4') {
      lessonFail('T0 时钟输出跑到了 ' + info.pin + '，不是 P3.4：STC12 的 T0CLKO 固定在 P3.4。');
      return;
    }
    if (Math.abs(info.hz - 2500) > 25) {
      lessonFail('T0 输出 ' + Math.round(info.hz) + ' Hz，不是 2500 Hz：'
        + '方式 2、TH0=0x38 时 200 µs 溢出一次，引脚翻转后是 2.5 kHz。');
      return;
    }
    if (!(vm.sfr.PCON & 0x40)) {
      lessonFail('PCON=0x' + lessonHex(vm.sfr.PCON, 2) + '，SMOD0=0：'
        + '不置 SMOD0，SCON.7 还是 SM0，读到的不是 FE。');
      return;
    }
    if (lessonSerial().indexOf('CLK 2500') < 0) {
      lessonFail('没等到启动行 CLK 2500：检查 UART1 初始化与串口打印。');
      return;
    }
    lessonProbe(ls, [
      { run: function () { vm.receive(0x00, { fe: true }); }, wait: 260, check: function () {
          var t = lessonSerial();
          if (t.indexOf('FE') < 0) {
            lessonFail('注入错误帧后没打印 FE：确认先置 SMOD0=1，'
              + '并在主循环里检查 FE、清 FE 和 RI。');
            return false;
          }
          if (vm.sfr.SCON & 0x80) {
            lessonFail('打印 FE 后 SCON.7 仍是 1：FE 要软件写 0，'
              + '并且把 SBUF 读走、清 RI，下一帧才进得来。');
            return false;
          }
          lessonPass('判定通过：T0 方式 2 每 200 µs 溢出，P3.4 输出 2500 Hz 方波；'
            + 'SMOD0=1 时注入一帧错误，程序打印 FE 并清掉 FE/RI。');
        } }
    ]);
  }

  /* 第 30 讲：STC8 的 SPI 第 4 组引脚 + 串口2 的 T2 波特率，一次把两个外设一起验 */
  function checkStc8SpiUart2(ls) {
    if (!vm || !vm.sfr || !vm.spiPins) {
      lessonFail('程序还没跑起来：先确认编译通过、状态显示「运行中」。');
      return;
    }
    if (!(vm.sfr.SPCTL & 0x40)) {
      lessonFail('SPCTL=0x' + lessonHex(vm.sfr.SPCTL, 2) + '，SPEN=0：'
        + '先写 SPCTL = 0xD0 打开 SPI。');
      return;
    }
    if (!(vm.sfr.SPCTL & 0x10)) {
      lessonFail('SPCTL=0x' + lessonHex(vm.sfr.SPCTL, 2) + '，MSTR=0：'
        + '本讲要主机模式，bit4 必须是 1。');
      return;
    }
    var pins = vm.spiPins();
    if (!pins || pins.ss !== 'P3.5' || pins.sclk !== 'P3.2') {
      lessonFail('SPI 现在接在 ' + (pins ? [pins.ss, pins.mosi, pins.miso, pins.sclk].join('/') : '无效组合')
        + '：P_SW1 的 bit3:2 要读-改-写为 11（(P_SW1 & 0xF3) | 0x0C）。');
      return;
    }
    var u2 = vm.uart2Pins ? vm.uart2Pins() : null;
    if (!u2 || u2.join(',') !== 'P1.0,P1.1') {
      lessonFail('串口2 引脚是 ' + (u2 ? u2.join('/') : '未知') + '，不是 P1.0/P1.1：'
        + 'P_SW2 的 bit0 保持 0 才留在默认组。');
      return;
    }
    var baud = vm.serial2Baud ? vm.serial2Baud() : 0;
    if (!(baud > 110000 && baud < 120000)) {
      lessonFail('串口2 波特率 ' + Math.round(baud) + ' bps，不是约 115385：'
        + 'T2 重装 0xFFE6 + AUXR 的 bit2(T2x12) 与 bit4(T2R) 都要置 1。');
      return;
    }
    var out = lessonSerial2();
    if (out.indexOf('SPI+U2') < 0) {
      lessonFail('没等到串口2 的启动行 SPI+U2：检查 S2CON=0x50、T2 重装 0xFFE6、AUXR|=0x14。');
      return;
    }
    if (out.indexOf('ID EF 40 18') < 0) {
      if (hw && hw.spi && hw.spi.mode === 'loop') {
        lessonFail('读到的不是 Flash ID：板级 SPI 卡在「回环」模式，0x9F 会原样送回。');
      } else {
        lessonFail('没读到 EF 40 18：先发 0x9F，再连发 3 个空字节，每个字节都等 SPIF 并写 SPSTAT=0xC0。');
      }
      return;
    }
    if (!vm.spi || vm.spi.transfers < 4) {
      lessonFail('SPI 只交换了 ' + (vm.spi ? vm.spi.transfers : 0) + ' 次：读 ID 需要 1 + 3 = 4 次。');
      return;
    }
    lessonSteps(ls, [
      { send: 0x41, wait: 260 },
      { check: function () {
          var t = lessonSerial2();
          if (t.indexOf('[A]') < 0) {
            lessonFail('往串口2 发 0x41 后没有回显 [A]：读 S2BUF 后要写 S2CON &= ~0x01 清 S2RI。');
            return;
          }
          lessonPass('判定通过：SPI 在 P3.5/P3.4/P3.3/P3.2 主机 3 MHz 下读回 JEDEC EF 40 18；'
            + '串口2 用 T2 的 115385 bps 打印 ID，并回显 [A]。');
        } }
    ]);
  }

  /* 第 31 讲：看门狗真的会咬人 + EEPROM 跨复位累计 */
  function checkStc8WdtEeprom(ls) {
    if (!vm || !vm.sfr || !vm.wdtInfo) {
      lessonFail('程序还没跑起来：先确认编译通过、状态显示「运行中」。');
      return;
    }
    var wd = vm.wdtInfo();
    if (!wd || !wd.enabled) {
      lessonFail('WDT_CONTR=0x' + lessonHex(vm.sfr.WDT_CONTR, 2) + '，EN_WDT=0：'
        + '使能位是 bit5（0x20），写 0xC1 只是把只读的 WDT_FLAG 写了个 1，狗并没有开。');
      return;
    }
    if (!(wd.limitUs > 120000 && wd.limitUs < 140000)) {
      lessonFail('看门狗溢出时间是 ' + Math.round(wd.limitUs) + ' µs，不是 131072：'
        + 'PS 要写 001（WDT_CONTR=0x21），12 MHz 下 12×32768×2^(1+1)/12 = 131072 µs。');
      return;
    }
    var out = lessonSerial();
    if (out.indexOf('BOOT') < 0) {
      lessonFail('串口没有启动行 BOOT：UART1 初始化 + Puts("BOOT\\r\\n") 没跑通。');
      return;
    }
    if (out.indexOf('CNT ') < 0) {
      lessonFail('没等到 CNT 计数行：确认先 EepromRead、n==0xFF 归零再 +1、擦页后 EepromWrite。');
      return;
    }
    if (!vm.iap || !vm.iap.lastOp || vm.iap.lastOp.ok !== true) {
      lessonFail('EEPROM 没写成功：最后一次 IAP 操作是 ' + (vm.iap && vm.iap.lastOp ? JSON.stringify(vm.iap.lastOp) : '无')
        + '，检查 IAP_CONTR=0x80(IAPEN) 和 IAP_TRIG 的 5A→A5 顺序。');
      return;
    }
    var b0 = vm.iap.mem[0] & 0xFF;
    if (b0 === 0xFF) {
      lessonFail('EEPROM 第 0 字节还是 0xFF：写之前忘了擦页或没开 IAPEN。');
      return;
    }
    var vmBefore = vm;
    var bad = '';
    lessonSteps(ls, [
      { wait: 600, run: function () {
          if (!vmBefore.wdt || !(vmBefore.wdt.count < vmBefore.wdtLimitUs())) {
            bad = '看门狗计数已经越过窗口：主循环要每 50 ms 写一次 WDT_CONTR=0x31 喂狗。';
            return;
          }
          /* 模拟主循环卡死：把真实计数器推到窗口边界，之后没人喂狗，交给 serviceWdt 自己咬 */
          vmBefore.wdt.count = vmBefore.wdtLimitUs() + 1;
        } },
      { wait: 40, check: function () {
          if (bad) { lessonFail(bad); return; }
          if (vmBefore.resetBy !== 'watchdog' || !vmBefore.done) {
            lessonFail('看门狗没有复位：确认 WDT_CONTR 的 EN_WDT(0x20) 仍为 1，'
              + '并且计数越过窗口时 serviceWdt 要把它咬回 main。');
            return;
          }
          if (!(vmBefore.sfr.WDT_CONTR & 0x80)) {
            lessonFail('看门狗确实复位了，但 WDT_FLAG 没置 1：溢出时应把只读标志置起来，方便判断复位来源。');
            return;
          }
          lessonPass('判定通过：0x21 开狗（PS=001，131.072 ms 窗口），50 ms 喂狗不溢出；'
            + '模拟主循环卡死后计数越过窗口，程序被咬回 main，WDT_FLAG=1；'
            + 'EEPROM 第 0 字节为 0x' + lessonHex(b0, 2) + '，跨复位保留。');
        } }
    ]);
  }

  /* 第 32 讲：片内比较器 + 中断 21 + CMPO 走 P4.1 */
  function checkStc8Comparator(ls) {
    if (!vm || !vm.cmpInfo) {
      lessonFail('程序还没跑起来：先确认编译通过、状态显示「运行中」。');
      return;
    }
    var info = vm.cmpInfo();
    if (!info.enabled) {
      lessonFail('CMPCR1=0x' + lessonHex(vm.sfr.CMPCR1, 2) + '，CMPEN=0：先写 CMPCR1 = 0xBA 打开比较器、ADC 通道输入与双边沿中断。');
      return;
    }
    if (!(vm.sfr.CMPCR1 & 0x08)) {
      lessonFail('PIS=0 时 CMP+ 取的是 P3.7 数字脚，滑杆不起作用：要写 CMPCR1 的 bit3（合起来 0xBA），'
        + '并让 ADC_CONTR 的低 4 位指向通道 0。');
      return;
    }
    if (vm.sfr.CMPCR1 & 0x04) {
      lessonFail('NIS=1 时 CMP- 取 P3.6 外部电压，本例要用片内 1.344 V：bit2 保持 0。');
      return;
    }
    if (!info.output) {
      lessonFail('CMPOE=0：结果没送出去，P4.1 上看不到电平。');
      return;
    }
    if (info.outPin !== 'P4.1') {
      lessonFail('CMPO 现在接在 ' + info.outPin + '：P_SW2 的 bit2 要置 1 才是 P4.1（清零走 P3.4）。');
      return;
    }
    if (lessonSerial().indexOf('CMP') < 0) {
      lessonFail('串口没有启动行 CMP：UART1 初始化没跑通。');
      return;
    }
    var bad = '';
    lessonSteps(ls, [
      { wait: 150, run: function () {
          if (hw && hw.setAdc) hw.setAdc(0, 4095);
        } },
      { wait: 240, run: function () {
          var t = lessonSerial();
          if (t.indexOf('HI') < 0) {
            bad = '通道 0 拉到 5.00 V 后没有打印 HI：'
              + 'CMP+ 现在 ' + Math.round(vm.cmpMillivolt(true)) + ' mV，CMP- 是 '
              + Math.round(vm.cmpMillivolt(false)) + ' mV，检查 PIS 之外还要看 ADC_CONTR 通道号。';
            return;
          }
          if (!((vm.sfr.P4 >> 1) & 1)) {
            bad = '串口说了 HI，但 P4.1 还是低：CMPOE 打开时输出引脚要跟着 CMPRES 走。';
            return;
          }
          if (hw && hw.setAdc) hw.setAdc(0, 0);
        } },
      { wait: 240, check: function () {
          if (bad) { lessonFail(bad); return; }
          if (lessonSerial().indexOf('LO') < 0) {
            lessonFail('把通道 0 拖回 0 V 后没有打印 LO：CMPRES 变化后主循环要重新打印一次。');
            return;
          }
          if ((vm.sfr.P4 >> 1) & 1) {
            lessonFail('结果已经是 LO，但 P4.1 仍为高：CMPOE 输出没有跟着结果回落。');
            return;
          }
          lessonPass('判定通过：CMP+ 取 ADC 通道 0、CMP- 用片内 1.344 V，'
            + '5.00 V 时 CMPRES=1 并打印 HI、0 V 时打印 LO，CMPO 经 P_SW2.bit2 从 P4.1 输出且电平同步翻转。');
        } }
    ]);
  }

  /* ---- 89C52 主线四讲 ---- */
  function checkLessonLedOn() {
    var p2 = vm && vm.ports ? vm.ports.P2 : 0xFF;
    if (p2 !== 0xFE) {
      lessonFail('P2=0x' + lessonHex(p2, 2) + '，不是 0xFE：最低位写 0 才会只亮 D1。');
      return;
    }
    lessonPass('判定通过：P2=0xFE，D1 点亮，其余 7 个熄灭。');
  }

  function checkLessonKeyCount(ls) {
    lessonSteps(ls, [
      { wait: 150 },
      { key: 'K1', down: true, wait: 160 },
      { key: 'K1', down: false, wait: 260 },
      { check: function () {
        var p2 = vm && vm.ports ? vm.ports.P2 : 0xFF;
        if (p2 !== 0xFE) {
          lessonFail('按一次 K1 后 P2=0x' + lessonHex(p2, 2) + '，不是 0xFE：'
            + '检查消抖后是否 count++ 并写 P2 = ~count。');
          return;
        }
        lessonPass('判定通过：按一次 K1 后 P2=0xFE，只有 D1 点亮，8 个 LED 用二进制显示 1。');
      } }
    ]);
  }

  function checkLessonTimerClock() {
    var min = Number(lessonGlobal('Min')) || 0;
    var sec = Number(lessonGlobal('Sec')) || 0;
    if (!sec) {
      lessonFail('1 秒过去了，定时器中断还没有累计出 Sec：检查 TMOD=0x01、初值 0xFC18、ET0/EA/TR0。');
      return;
    }
    if (!hw || !hw.nixie) { lessonFail('读不到数码管状态，先确认程序在运行。'); return; }
    var n = hw.nixie;
    if (n[2] !== LESSON_SEG[10]) {
      lessonFail('数码管第 3 位不是横杠（段码 0x40）：检查 Nixie(3, 10) 的位选。');
      return;
    }
    if (n[0] !== LESSON_SEG[(min / 10) | 0] || n[1] !== LESSON_SEG[min % 10]) {
      lessonFail('分钟位显示不对：当前 Min=' + min + '，第 1/2 位是 0x'
        + lessonHex(n[0], 2) + '/0x' + lessonHex(n[1], 2) + '，检查 Nixie(1/2, Min…) 的取值。');
      return;
    }
    if (n[3] !== LESSON_SEG[(sec / 10) | 0] || n[4] !== LESSON_SEG[sec % 10]) {
      lessonFail('秒位显示不对：当前 Sec=' + sec + '，第 4/5 位是 0x'
        + lessonHex(n[3], 2) + '/0x' + lessonHex(n[4], 2) + '，检查 Nixie() 的位选和段码表。');
      return;
    }
    var mm = (min < 10 ? '0' : '') + min;
    var ss = (sec < 10 ? '0' : '') + sec;
    lessonPass('判定通过：1 ms 定时器中断累计出秒，数码管显示 ' + mm + '-' + ss + '。');
  }

  function checkLessonUartHello() {
    var t = lessonSerial();
    if (t.indexOf('Hello 51!') < 0) {
      lessonFail('串口没有出现 Hello 51!：检查 SCON=0x40、TH1/TL1=0xFA 和 TI 清零。');
      return;
    }
    if (t.indexOf('STC89C52RC') < 0) {
      lessonFail('第一行发出去了，第二行没有：检查 UartSendString 的结束判断。');
      return;
    }
    lessonPass('判定通过：串口收到 Hello 51! 和 STC89C52RC 两行，Delay(1000) 后循环再发。');
  }

  function checkLessonBlink(ls) {
    lessonSampleP2(ls, 250, 1600, 60, function (list) {
      var seen = {}, changes = [], last = null, lastT = 0;
      list.forEach(function (s) {
        seen[s.v] = 1;
        if (s.v === last) return;
        if (last !== null && s.t > lastT) changes.push(s.t - lastT);
        last = s.v;
        lastT = s.t;
      });
      if (!seen[0xFE] || !seen[0xFF]) {
        lessonFail('1.6 秒内没有同时看到亮和灭（P2=0xFE / 0xFF）：检查两次 Delay(500)。');
        return;
      }
      if (changes.length < 2) {
        lessonFail('只看到 ' + changes.length + ' 次电平变化，D1 没有持续闪烁。');
        return;
      }
      var avg = changes.reduce(function (a, b) { return a + b; }, 0) / changes.length;
      if (avg < 300 || avg > 800) {
        lessonFail('亮灭间隔约 ' + Math.round(avg) + ' ms，不是 500 ms 一档：检查 Delay 的实参。');
        return;
      }
      lessonPass('判定通过：D1 亮 500 ms / 灭 500 ms 循环（实测约 ' + Math.round(avg) + ' ms 一档）。');
    });
  }

  function checkLessonFlow(ls) {
    lessonSampleP2(ls, 200, 1200, 60, function (list) {
      var set = {}, bad = -1;
      list.forEach(function (s) {
        set[s.v] = 1;
        if (bad < 0 && lessonZeroBits(s.v) !== 1) bad = s.v;
      });
      if (bad >= 0) {
        lessonFail('看到 P2=0x' + lessonHex(bad, 2) + '，不是只有一个 0：检查 P2 = ~(1 << i) 的写法。');
        return;
      }
      var n = Object.keys(set).length;
      if (n < 3) {
        lessonFail('1.2 秒里只看到 ' + n + ' 种图案，亮点没有移动：检查 Delay(200) 和 _crol_。');
        return;
      }
      lessonPass('判定通过：亮点在 D1~D8 之间循环移动（1.2 秒观察到 ' + n + ' 种图案）。');
    });
  }

  function checkLessonKeyLed(ls) {
    var seen = [];
    var keys = ['K1', 'K2', 'K3', 'K4'];
    var steps = [{ wait: 200 }];
    keys.forEach(function (k) {
      steps.push({ key: k, down: true, wait: 140 });
      steps.push({ key: k, down: false, wait: 220 });
      steps.push({ run: function () { seen.push(vm.ports.P2); } });
    });
    steps.push({ check: function () {
      var want = [0xFE, 0xFD, 0xFB, 0xF7];
      for (var i = 0; i < want.length; i++) {
        if (seen[i] !== want[i]) {
          lessonFail('按 ' + keys[i] + ' 后 P2=0x' + lessonHex(seen[i], 2) + '，不是 0x'
            + lessonHex(want[i], 2) + '：检查按键引脚和 P2 赋值。');
          return;
        }
      }
      lessonPass('判定通过：K1~K4 分别点亮 D1~D4，松手后保持最后按下的那一路。');
    } });
    lessonSteps(ls, steps);
  }

  function checkLessonFlowKey(ls) {
    var held = null, after = null;
    lessonSteps(ls, [
      { wait: 400 },
      { key: 'K1', down: true, wait: 220 },
      { run: function () { held = vm.ports.P2; } },
      { key: 'K1', down: false, wait: 320 },
      { run: function () { after = vm.ports.P2; } },
      { check: function () {
        if (held !== 0x00) {
          lessonFail('按住 K1 时 P2=0x' + lessonHex(held, 2) + '，不是 0x00：检查按键分支是否写 P2 = 0x00。');
          return;
        }
        if (lessonZeroBits(after) !== 1) {
          lessonFail('松开后 P2=0x' + lessonHex(after, 2) + '，不是只有一个 0 的流水图案：检查松手后是否回到 LED1。');
          return;
        }
        lessonPass('判定通过：按住 K1 时 8 个灯全亮（P2=0x00），松开后从 LED1 重新流水。');
      } }
    ]);
  }

  function checkLessonNixie(ls) {
    var want = [0x06, 0x5B, 0x4F, 0x66];
    function matched() {
      if (!hw || !hw.nixie) return false;
      for (var i = 0; i < 4; i++) if (hw.nixie[i] !== want[i]) return false;
      return true;
    }
    lessonWaitFor(ls, matched, function () {
      if (!hw || !hw.nixie) { lessonFail('读不到数码管状态。'); return; }
      if (!matched()) {
        var got = [];
        for (var i = 0; i < 4; i++) got.push(lessonHex(hw.nixie[i], 2));
        lessonFail('前 4 位段码是 ' + got.join(' ') + '，不是 1 2 3 4 的 06 5B 4F 66：检查 SegCode 和位选。');
        return;
      }
      lessonPass('判定通过：前 4 位数码管稳定显示 1 2 3 4。');
    }, 2500);
  }

  function checkLessonLcd(ls) {
    function row(n) {
      var t = hw && hw.lcdText ? hw.lcdText() : ['', ''];
      return t[n] || '';
    }
    lessonWaitFor(ls, function () { return row(1).indexOf('STC89C52RC') >= 0; }, function () {
      if (row(0).indexOf('Hello 51!') !== 0) {
        lessonFail('第一行是 ' + JSON.stringify(row(0).trim()) + '，不是 Hello 51!：检查 0x80 地址和写数据。');
        return;
      }
      if (row(1).indexOf('STC89C52RC') !== 0) {
        lessonFail('第二行是 ' + JSON.stringify(row(1).trim()) + '，不是 STC89C52RC：检查 0xC0 地址。');
        return;
      }
      lessonPass('判定通过：LCD1602 第一行 Hello 51!，第二行 STC89C52RC。');
    });
  }

  function checkLessonBuzzer(ls) {
    if (!hw || !hw.buzzer) { lessonFail('读不到蜂鸣器状态。'); return; }
    var f0 = 0, t0 = 0;
    lessonSteps(ls, [
      { wait: 250 },
      { run: function () { f0 = hw.buzzer.flips; t0 = vm.vtime; } },
      { wait: 300 },
      { check: function () {
        var df = hw.buzzer.flips - f0;
        var dt = vm.vtime - t0;
        if (df < 50) {
          lessonFail('P1.5 在 300 ms 里只翻转了 ' + df + ' 次：检查 Buzzer = !Buzzer 和延时循环。');
          return;
        }
        var hz = dt > 0 ? df / dt * 500 : 0;
        if (hz < 600 || hz > 1600) {
          lessonFail('实测约 ' + hz.toFixed(0) + ' Hz，偏离 1 kHz：检查 Timer0 重装值和中断里的翻转。');
          return;
        }
        lessonPass('判定通过：P1.5 以约 ' + hz.toFixed(0) + ' Hz 方波翻转，蜂鸣器图标会跟着闪动。');
      } }
    ]);
  }

  function checkLessonCombo(ls) {
    if (!hw || !hw.nixie) { lessonFail('读不到数码管状态。'); return; }
    var before = null;
    lessonSteps(ls, [
      { wait: 350 },
      { run: function () { before = hw.nixie.slice(0, 4); } },
      { key: 'K1', down: true, wait: 160 },
      { key: 'K1', down: false, wait: 300 },
      { check: function () {
        var after = hw.nixie.slice(0, 4);
        for (var i = 0; i < 4; i++) {
          if (before[i] !== 0x3F) {
            lessonFail('上电数码管是 ' + before.map(function (v) { return lessonHex(v, 2); }).join(' ')
              + '，不是 0000：检查 num 初值和 ShowNumber 的四位取值。');
            return;
          }
        }
        if (after[0] !== 0x3F || after[1] !== 0x3F || after[2] !== 0x3F || after[3] !== 0x06) {
          lessonFail('按一次 K1 后数码管是 ' + after.map(function (v) { return lessonHex(v, 2); }).join(' ')
            + '，不是 0001：检查按键消抖和 num++。');
          return;
        }
        lessonPass('判定通过：上电显示 0000，按一次 K1 变成 0001。');
      } }
    ]);
  }

  function checkLessonKeypad(ls) {
    if (!hw || !hw.lcdText) { lessonFail('读不到 LCD 状态。'); return; }
    var before = '';
    lessonSteps(ls, [
      { wait: 500 },
      { run: function () { before = hw.lcdText()[0]; } },
      { matrix: [2, 1], down: true, wait: 220 },
      { matrix: [2, 1], down: false, wait: 280 },
      { check: function () {
        var after = hw.lcdText()[0];
        if (before.indexOf('Key:') !== 0) {
          lessonFail('第一行初始是 ' + JSON.stringify(before.trim()) + '，不是 Key:：检查 LcdInit 和 LcdPuts。');
          return;
        }
        if (after.indexOf('Key:10') !== 0) {
          lessonFail('按第 3 行第 2 列后显示 ' + JSON.stringify(after.trim())
            + '，不是 Key:10：检查行扫描和键码 = 行×4+列+1。');
          return;
        }
        lessonPass('判定通过：按矩阵键盘第 3 行第 2 列，LCD1602 显示键码 10。');
      } }
    ]);
  }

  function checkLessonExtInt(ls) {
    var first = null;
    lessonSteps(ls, [
      { wait: 220 },
      { key: 'K3', down: true, wait: 130 },
      { key: 'K3', down: false, wait: 200 },
      { run: function () { first = vm.ports.P2; } },
      { key: 'K3', down: true, wait: 130 },
      { key: 'K3', down: false, wait: 200 },
      { check: function () {
        var cnt = Number(lessonGlobal('cnt')) || 0;
        if (first !== 0xFE) {
          lessonFail('第 1 次按 K3 后 P2=0x' + lessonHex(first, 2) + '，不是 0xFE：'
            + '检查 IT0/EX0/EA 和中断函数里的 P2 = ~cnt。');
          return;
        }
        if (vm.ports.P2 !== 0xFD || cnt !== 2) {
          lessonFail('第 2 次按 K3 后 P2=0x' + lessonHex(vm.ports.P2, 2) + '、cnt=' + cnt
            + '，不是 0xFD / 2：检查是不是下降沿触发（IT0=1），按住不能反复进中断。');
          return;
        }
        lessonPass('判定通过：按两次 K3 触发两次 INT0，cnt=2、P2=0xFD；主循环里没有按键轮询。');
      } }
    ]);
  }

  function checkLessonUartEcho(ls) {
    lessonSteps(ls, [
      { wait: 250 },
      { uart: 0x48 },
      { uart: 0x69 },
      { wait: 250 },
      { check: function () {
        var t = lessonSerial();
        if (t.indexOf('H') < 0) {
          lessonFail('往串口发 H 后没有回显：检查 SCON=0x50 的 REN 和 interrupt 4 里的 RI 处理。');
          return;
        }
        if (t.indexOf('Hi') < 0) {
          lessonFail('回显是 ' + JSON.stringify(t) + '，没有收到完整的 Hi：先读 SBUF 再清 RI。');
          return;
        }
        lessonPass('判定通过：串口发 H、i，板子原样回显 Hi。');
      } }
    ]);
  }

  function waitLessonCheck(ls) {
    switch (ls.check) {
      case 'led-on':
        lessonWaitFor(ls, function () {
          return vm && vm.ports && vm.ports.P2 === 0xFE;
        }, checkLessonLedOn, 1500);
        break;
      case 'key-count':
        checkLessonKeyCount(ls);
        break;
      case 'timer-clock':
        lessonWaitFor(ls, function () {
          var sec = Number(lessonGlobal('Sec')) || 0;
          if (sec < 1 || !hw || !hw.nixie) return false;
          return hw.nixie[3] === LESSON_SEG[(sec / 10) | 0] && hw.nixie[4] === LESSON_SEG[sec % 10];
        }, checkLessonTimerClock, 5000);
        break;
      case 'uart-hello':
        lessonWaitFor(ls, function () {
          return lessonSerial().indexOf('STC89C52RC') >= 0;
        }, checkLessonUartHello);
        break;
      case 'led-blink':
        checkLessonBlink(ls);
        break;
      case 'led-flow':
        checkLessonFlow(ls);
        break;
      case 'key-led':
        checkLessonKeyLed(ls);
        break;
      case 'led-flow-key':
        checkLessonFlowKey(ls);
        break;
      case 'nixie':
        checkLessonNixie(ls);
        break;
      case 'lcd':
        checkLessonLcd(ls);
        break;
      case 'buzzer':
        checkLessonBuzzer(ls);
        break;
      case 'combo':
        checkLessonCombo(ls);
        break;
      case 'matrix-key':
        checkLessonKeypad(ls);
        break;
      case 'ext-int':
        checkLessonExtInt(ls);
        break;
      case 'uart-echo':
        checkLessonUartEcho(ls);
        break;
      case 'uart2-param':
        lessonWaitFor(ls, function () { return /R=\d/.test(lessonSerial2()); }, checkUart2Param);
        break;
      case 'softpwm':
        lessonWaitFor(ls, function () {
          var sw = vm && vm.softwarePwmSnapshot ? vm.softwarePwmSnapshot() : null;
          return !!(sw && sw.on && sw.measured);
        }, checkSoftPwm);
        break;
      case 'pca-capture':
        lessonWaitFor(ls, function () {
          return (Number(lessonGlobal('periodCnt')) || 0) > 0;
        }, checkPcaCapture);
        break;
      case 'pca-compare':
        lessonWaitFor(ls, function () {
          return (Number(lessonGlobal('total')) || 0) >= 50;
        }, checkPcaCompare);
        break;
      case 'spi-wcol':
        lessonWaitFor(ls, function () {
          return (Number(lessonGlobal('second')) || 0) === 0xEF;
        }, checkSpiWcol, 2200);
        break;
      case 'uart2-9bit':
        checkUart2NineBit(ls);
        break;
      case 'uart2-parity':
        checkUart2Parity(ls);
        break;
      case 'stc12-adc':
        lessonWaitFor(ls, function () {
          return !!(vm && vm.sfr && (vm.sfr.P1ASF & 0x01));
        }, function () { checkStc12Adc(ls); }, 2600);
        break;
      case 'stc12-pca-pwm':
        lessonWaitFor(ls, function () {
          return !!(hw && hw.pwm && hw.pwm[0] && hw.pwm[0].on);
        }, function () { checkStc12Pwm(ls); }, 3000);
        break;
      case 'stc12-uart2-brt':
        lessonWaitFor(ls, function () {
          return lessonSerial2().indexOf('UART2') >= 0;
        }, function () { checkStc12Uart2(ls); }, 3000);
        break;
      case 'stc12-spi-master':
        lessonWaitFor(ls, function () {
          return lessonSerial().indexOf('ID ') >= 0;
        }, function () { checkStc12Spi(ls); }, 3000);
        break;
      case 'stc12-lvd-int':
        lessonWaitFor(ls, function () {
          return lessonSerial().indexOf('LVD READY') >= 0;
        }, function () { checkStc12Lvd(ls); }, 2600);
        break;
      case 'stc12-pca-compare':
        setPcaSignal(0, 100, true);
        lessonWaitFor(ls, function () {
          return (Number(lessonGlobal('edges')) || 0) >= 3;
        }, function () { checkStc12PcaCompare(ls); }, 3000);
        break;
      case 'stc12-clkout-fe':
        lessonWaitFor(ls, function () {
          return lessonSerial().indexOf('CLK') >= 0;
        }, function () { checkStc12ClkFe(ls); }, 2600);
        break;
      case 'stc8-spi-uart2':
        lessonWaitFor(ls, function () {
          return lessonSerial2().indexOf('ID ') >= 0;
        }, function () { checkStc8SpiUart2(ls); }, 3000);
        break;
      case 'stc8-wdt-eeprom':
        lessonWaitFor(ls, function () {
          return lessonSerial().indexOf('CNT ') >= 0;
        }, function () { checkStc8WdtEeprom(ls); }, 3000);
        break;
      case 'stc8-comparator':
        lessonWaitFor(ls, function () {
          return lessonSerial().indexOf('CMP') >= 0;
        }, function () { checkStc8Comparator(ls); }, 3000);
        break;
      default:
        lessonPass('已载入并开始运行。');
    }
  }

  (function initLessons() {
    var host = $('lesson-items');
    var list = window.LESSONS || [];
    if (!host || !list.length) return;

    var search = $('lesson-search'), clearBtn = $('lesson-search-clear'), empty = $('lesson-empty');
    var groups = [], byChip = {};
    host.innerHTML = '';

    /* 按 chipId 分组：组头显示芯片名和讲数，点一下折叠；搜索时跨组过滤并自动展开 */
    list.forEach(function (ls, i) {
      var key = ls.chipId || 'other';
      var g = byChip[key];
      if (!g) {
        g = { key: key, name: lessonChipName(key), items: [], want: true };
        byChip[key] = g;
        groups.push(g);

        var wrap = document.createElement('div');
        wrap.className = 'lesson-group';
        wrap.setAttribute('data-chip', key);

        var head = document.createElement('button');
        head.type = 'button';
        head.className = 'lesson-group-h';
        head.setAttribute('aria-expanded', 'true');
        head.innerHTML = '<span class="gname"></span><span class="gcount"></span>' +
          '<svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5"></path></svg>';
        head.querySelector('.gname').textContent = g.name;

        var body = document.createElement('div');
        body.className = 'lesson-group-b';

        head.addEventListener('click', function () { setOpen(g, g.body.hidden, true); });
        wrap.appendChild(head);
        wrap.appendChild(body);
        host.appendChild(wrap);

        g.el = wrap;
        g.head = head;
        g.body = body;
        g.count = head.querySelector('.gcount');
      }

      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'lesson-btn';
      b.dataset.i = i;
      b.dataset.id = ls.id;
      b.dataset.search = (ls.title + ' ' + ls.chapter + ' ' + g.name).toLowerCase();
      var n = document.createElement('span');
      n.className = 'n';
      n.textContent = (i + 1 < 10 ? '0' : '') + (i + 1);
      var t = document.createElement('span');
      t.className = 't';
      t.textContent = ls.title;
      b.appendChild(n);
      b.appendChild(t);
      b.addEventListener('click', function () { selectLesson(i); });
      g.body.appendChild(b);
      g.items.push(b);
    });

    function setOpen(g, open, remember) {
      g.body.hidden = !open;
      g.head.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (remember) g.want = open;
    }

    function applyFilter() {
      var q = search ? search.value.trim().toLowerCase() : '';
      var shown = 0;
      groups.forEach(function (g) {
        var hit = 0;
        g.items.forEach(function (b) {
          var match = !q || b.dataset.search.indexOf(q) >= 0;
          b.hidden = !match;
          if (match) hit++;
        });
        g.el.hidden = hit === 0;
        g.count.textContent = (q ? hit : g.items.length) + ' 讲';
        setOpen(g, q ? true : g.want);
        shown += hit;
      });
      if (empty) empty.hidden = shown > 0;
      if (clearBtn) clearBtn.hidden = !q;
      var count = $('lesson-count');
      if (count) count.textContent = q ? shown + ' / ' + list.length + ' 讲' : list.length + ' 讲';
      /* 搜索把当前这讲过滤掉时，直接跳到第一条命中，避免右边还停在不相关的讲义 */
      if (q) {
        var active = document.querySelector('.lesson-btn.active');
        if (!active || active.hidden) {
          var first = document.querySelector('.lesson-btn:not([hidden])');
          if (first) selectLesson(+first.dataset.i);
        }
      }
      updateLessonFade();
    }

    if (search) {
      search.addEventListener('input', applyFilter);
      search.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape' || !search.value) return;
        search.value = '';
        applyFilter();
        e.preventDefault();
      });
    }
    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        if (search) { search.value = ''; search.focus(); }
        applyFilter();
      });
    }

    var scroll = $('lesson-scroll');
    if (scroll) scroll.addEventListener('scroll', updateLessonFade);
    window.addEventListener('resize', updateLessonFade);

    applyFilter();
    selectLesson(0);
  })();

  (function initCapsule() {
    var cap = $('capsule');
    if (!cap || !cap.querySelectorAll) return;
    var items = Array.prototype.slice.call(cap.querySelectorAll('.nav-item'));
    if (items.length < 2) return;
    var blob = cap.querySelector('.blob');
    var hoverPill = cap.querySelector('.hover-pill');
    if (!blob || !hoverPill) return;

    /* 二级页面挂在哪一级下：讲义 → IDE，时序图 → 开发板 */
    var PARENT_OF = { notes: 'code', scope: 'board' };
    function parentOf(name) { return PARENT_OF[name] || name; }
    var pageOfItem = items.map(function (it) { return it.dataset ? it.dataset.page : ''; });

    var active = 0, hover = -1;
    var s = { x: 0, w: 0, vx: 0, vw: 0 };
    var raf = 0, last = 0;
    var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function itemRect(i) {
      var box = cap.getBoundingClientRect();
      var r = items[i].getBoundingClientRect();
      return { x: r.left - box.left - cap.clientLeft, w: r.width };
    }
    /* 色块中心接近某项中心时把该项文字翻成深色，避免只盖住半个字 */
    function paintLabels() {
      var cx = s.x + s.w / 2;
      for (var i = 0; i < items.length; i++) {
        var r = itemRect(i);
        var near = r.w > 0 && Math.abs(cx - (r.x + r.w / 2)) < r.w * 0.2;
        items[i].classList.toggle('ink', near || i === hover);
      }
    }
    function draw() {
      blob.style.width = s.w.toFixed(2) + 'px';
      blob.style.transform = 'translate3d(' + s.x.toFixed(2) + 'px,0,0)';
      blob.style.setProperty('--lead', '100%');
      blob.style.setProperty('--bulge', '0');
      blob.style.setProperty('--tilt', '0deg');
      blob.style.borderRadius = '4px';
      paintLabels();
    }
    function snap(i) {
      var r = itemRect(i);
      s.x = r.x; s.w = r.w; s.vx = 0; s.vw = 0;
      draw();
    }
    function markCurrent(i, subName) {
      for (var k = 0; k < items.length; k++) {
        if (k === i) items[k].setAttribute('aria-current', 'page');
        else items[k].removeAttribute('aria-current');
      }
      var subs = document.querySelectorAll('.nav-sub');
      for (var j = 0; j < subs.length; j++) {
        if (subName && subs[j].dataset && subs[j].dataset.page === subName) subs[j].setAttribute('aria-current', 'page');
        else subs[j].removeAttribute('aria-current');
      }
    }
    function placeHover(i) {
      if (i < 0) { hoverPill.style.opacity = '0'; return; }
      var r = itemRect(i);
      hoverPill.style.left = r.x + 'px';
      hoverPill.style.width = r.w + 'px';
      hoverPill.style.opacity = '1';
    }
    function tick(now) {
      raf = 0;
      var dt = Math.min(0.033, Math.max(0.001, (now - last) / 1000));
      last = now;
      var r = itemRect(hover >= 0 ? hover : active);
      if (reduceMotion) { s.x = r.x; s.w = r.w; s.vx = 0; s.vw = 0; draw(); return; }
      var K = 55, D = 8;
      var ax = (r.x - s.x) * K - s.vx * D;
      s.vx += ax * dt; s.x += s.vx * dt;
      var aw = (r.w - s.w) * K - s.vw * D;
      s.vw += aw * dt; s.w += s.vw * dt;
      draw();
      var settled = Math.abs(r.x - s.x) < 0.35 && Math.abs(s.vx) < 0.35 &&
        Math.abs(r.w - s.w) < 0.35 && Math.abs(s.vw) < 0.35;
      if (settled) { s.x = r.x; s.w = r.w; s.vx = 0; s.vw = 0; draw(); last = 0; return; }
      raf = requestAnimationFrame(tick);
    }
    function wake() {
      if (!raf) { last = (window.performance && performance.now) ? performance.now() : Date.now(); raf = requestAnimationFrame(tick); }
    }

    /* ---- 下拉菜单：caret 展开二级，点二级整屏切页。菜单挂到 body，避免被导航容器裁剪 ---- */
    function caretOf(split) { return split && split.querySelector ? split.querySelector('.nav-caret') : null; }
    var menuPairs = [];
    function closeMenus(except) {
      for (var i = 0; i < menuPairs.length; i++) {
        var p = menuPairs[i];
        if (except && p.menu === except) continue;
        p.menu.hidden = true;
        p.caret.setAttribute('aria-expanded', 'false');
      }
    }
    function placeMenu(pair) {
      var r = pair.split.getBoundingClientRect();
      pair.menu.style.left = Math.round(r.left) + 'px';
      pair.menu.style.top = Math.round(r.bottom + 6) + 'px';
      pair.menu.style.minWidth = Math.max(132, Math.round(r.width)) + 'px';
    }
    Array.prototype.forEach.call(cap.querySelectorAll('.nav-split'), function (split) {
      var caret = caretOf(split);
      var menu = split.querySelector('.nav-menu');
      if (!caret || !menu) return;
      document.body.appendChild(menu);
      var pair = { split: split, caret: caret, menu: menu };
      menuPairs.push(pair);
      caret.addEventListener('click', function (e) {
        e.stopPropagation();
        var willOpen = menu.hidden;
        closeMenus(menu);
        if (willOpen) placeMenu(pair);
        menu.hidden = !willOpen;
        caret.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      });
      menu.addEventListener('click', function (e) {
        var b = e.target && e.target.closest ? e.target.closest('.nav-sub') : null;
        if (!b) return;
        e.stopPropagation();
        var name = b.dataset.page;
        closeMenus();
        var idx = pageOfItem.indexOf(parentOf(name));
        if (idx >= 0) {
          active = idx; hover = idx;
          placeHover(idx);
          snap(idx);
          markCurrent(idx, name);
        }
        openPage(name);
      });
    });
    document.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !cap.contains(t)) { closeMenus(); return; }
      if (!(t.closest && t.closest('.nav-split'))) closeMenus();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeMenus();
    });

    items.forEach(function (item, i) {
      var zone = (item.closest && item.closest('.nav-split')) || item;
      zone.addEventListener('pointerenter', function () { hover = i; placeHover(i); wake(); });
      item.addEventListener('focus', function () { hover = i; placeHover(i); wake(); });
      item.addEventListener('click', function () {
        closeMenus();
        active = i;
        hover = i;
        placeHover(i);
        markCurrent(i, null);
        openPage(item.dataset.page);
        wake();
      });
    });
    cap.addEventListener('pointerleave', function () { hover = -1; placeHover(-1); wake(); });
    window.addEventListener('resize', function () {
      closeMenus();
      if (hover < 0) snap(active); else { placeHover(hover); wake(); }
    });

    capsuleGo = function (name) {
      var parent = parentOf(name);
      var subName = name !== parent ? name : null;
      for (var i = 0; i < items.length; i++) {
        if (pageOfItem[i] === parent) {
          active = i;
          hover = -1;
          placeHover(-1);
          markCurrent(i, subName);
          snap(i);
          closeMenus();
          return;
        }
      }
    };

    markCurrent(active, null);
    snap(active);
    requestAnimationFrame(function () { snap(active); });
  })();

  /* 通用分段控件滑块：开发板视图、时序图窗口、工程/输出小标签共用。
     选中态仍由原来的 .on 类决定，这里只负责把白色胶囊挪过去，
     所以键盘、程序化恢复视图、运行后同步时间窗口都能跟上。 */
  (function initSegBlobs() {
    if (!document.querySelectorAll) return;
    var segs = document.querySelectorAll('.seg');
    if (!segs || !segs.length) return;
    var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    Array.prototype.forEach.call(segs, function (seg) {
      if (!seg || seg.classList.contains('has-blob')) return;
      var blob = seg.querySelector ? seg.querySelector('.seg-blob') : null;
      if (!blob) {
        blob = document.createElement('span');
        blob.className = 'seg-blob';
        blob.setAttribute('aria-hidden', 'true');
        seg.insertBefore(blob, seg.firstChild);
      }
      seg.classList.add('has-blob');

      var placed = false, frame = 0;
      function activeButton() {
        if (!seg.querySelectorAll) return null;
        var btns = seg.querySelectorAll('button');
        for (var i = 0; i < btns.length; i++) {
          if (btns[i].classList && btns[i].classList.contains('on')) return btns[i];
        }
        return null;
      }
      function place() {
        frame = 0;
        var btn = activeButton();
        if (!btn || !btn.offsetWidth) {
          blob.style.opacity = '0';
          placed = false;
          return;
        }
        if (!placed) blob.style.transition = 'none';
        blob.style.opacity = '1';
        blob.style.left = (btn.offsetLeft || 0) + 'px';
        blob.style.top = (btn.offsetTop || 0) + 'px';
        blob.style.width = btn.offsetWidth + 'px';
        blob.style.height = btn.offsetHeight + 'px';
        if (!placed) {
          placed = true;
          requestAnimationFrame(function () {
            if (!reduceMotion) blob.style.transition = '';
          });
        }
      }
      function schedule() {
        if (frame) return;
        if (typeof requestAnimationFrame === 'function') {
          frame = requestAnimationFrame(place);
        } else {
          frame = setTimeout(place, 16);
        }
      }

      var btns = seg.querySelectorAll ? seg.querySelectorAll('button') : [];
      if (window.MutationObserver) {
        seg._segBlobMO = new window.MutationObserver(schedule);
        seg._segBlobMO.observe(seg, { subtree: true, attributes: true, attributeFilter: ['class'] });
      }
      if (window.ResizeObserver) {
        seg._segBlobRO = new window.ResizeObserver(schedule);
        seg._segBlobRO.observe(seg);
        for (var j = 0; j < btns.length; j++) seg._segBlobRO.observe(btns[j]);
      }
      window.addEventListener('resize', schedule);
      schedule();
    });
  })();

  /* ==================== 工程：多文件 + 真实磁盘 ====================
     两种模式，共用同一个 project 结构：
       ① 浏览器内工程（默认）：内容存在 localStorage，刷新不丢，但不落盘；
       ② 磁盘文件夹：File System Access API 直接读写电脑上的真实目录，
          每个文件带 handle，点「保存」（或 Ctrl+S）写回原文件。
     path 一律用 / 分隔，相对文件夹根。
  ============================================================== */
  var PROJ_PREFIX = 'c51lab.project.v1.';
  var SLOT_KEY = 'c51lab.slots.v1';
  var SLOT_MAX = 8;
  var TREE_KEY = 'c51lab.tree.v1';
  var TREE_MOBILE_KEY = 'c51lab.tree.mobile.v1';
  var FOCUS_KEY = 'c51lab.focusCode.v1';
  var FS_DB_KEY = 'c51lab.dir.v1';
  var LIMIT_FILES = 600;
  var MAX_DEPTH = 6;
  var SKIP_DIRS = { objects: 1, listings: 1, '.git': 1, node_modules: 1, '.vscode': 1, '.idea': 1, debugconfig: 1 };
  var TEXT_EXT = /\.(c|h|inc|s|asm|a51|cpp|hpp|txt|md|ini|json|uvprojx|uvproj|uvoptx)$/i;

  var DEFAULT_CHIP_ID = (typeof C51 !== 'undefined' && C51.defaultChipId) ? C51.defaultChipId : 'stc89c52rc';
  /* 工程只存 chipId；读旧工程或坏数据时回到 89C52，不静默跑到另一颗芯片上。 */
  /* STM32 是正式芯片，但它没有 8051 那套 hw/vm；
     凡是「这块板怎么搭」的分支统一先问 isArmChip，别按 8051 假设硬算。 */
  var ARM_CHIP_ID = 'stm32f103c8';
  function isArmChip(chip) { return !!(chip && chip.isa === 'thumb'); }
  function isArmProject() { return !!(project && project.chipId === ARM_CHIP_ID); }

  /* 主界面 STM32 板的会话状态。声明放这里是因为初始化那一段（setPage / 载入存档）
     就跑在文件中部，早于板级函数定义的位置；函数会提升，变量不会。 */
  var armBoard = {
    built: false,
    vm: null,
    demo: 'blink',
    running: false,
    raf: 0,
    hint: '',
    fw: null,
    chipId: ''
  };

  function normalizeChipId(id) {
    try { return C51.resolveCore(id).id; }
    catch (e) { return DEFAULT_CHIP_ID; }
  }
  function currentChip() {
    try { return C51.resolveCore(project.chipId); }
    catch (e) { return C51.resolveCore(DEFAULT_CHIP_ID); }
  }
  /* 功能板的芯片丝印和悬停说明跟着工程芯片走；板子外形仍是同一块 40 脚板。 */
  function updateNativeChipLabel() {
    if (!nativeChipTextEl) return;
    var core = currentChip();
    nativeChipTextEl.textContent = core.name.replace(/^STC/, 'STC ');
    if (nativeChipHotIndex >= 0 && hotRegions[nativeChipHotIndex]) {
      var can1T = !!(core.timers && core.timers.T0 && core.timers.T0.divBit != null);
      var speed = can1T
        ? '12 兆晶振（复位 12T，可用 AUXR 切 1T）'
        : '12 兆晶振（一个机器周期 = 1 微秒）';
      hotRegions[nativeChipHotIndex][4] = '主控芯片 ' + core.name + '：40 脚，' + speed
        + '。仿真执行的就是烧进这里的程序。';
    }
  }

  var project = { name: '工程', chipId: DEFAULT_CHIP_ID, boardId: '51lab',
    files: [], folders: [], groups: [], open: [], active: '', fs: false };
  var GROUP_DEFAULT = 'Source Group 1';
  var collapsed = {};
  var lastUnit = null;
  var errFile = '';

  var FS = { supported: false, root: null, name: '', pending: null, busy: false };
  /* 桌面版（Electron）：主进程直接按路径读写磁盘，不用文件夹选择器，也不用授权。
     下面这组包装对象模仿 FileSystemHandle 的形状，所以读盘、保存、新建都走同一套代码。 */
  var DESK = null;
  try {
    if (typeof window !== 'undefined' && window.c51Desktop && window.c51Desktop.listDir) DESK = window.c51Desktop;
  } catch (e) { DESK = null; }
  var DESK_SEP = DESK && DESK.platform === 'win32' ? '\\' : '/';

  function deskJoin(abs, seg) {
    var base = String(abs).replace(/[\\/]+$/, '');
    return base + DESK_SEP + seg;
  }
  function deskBase(abs) {
    var a = String(abs).split(/[\\/]/);
    return a[a.length - 1] || String(abs);
  }
  function deskMissing(name) {
    var err = new Error('没找到「' + name + '」');
    err.name = 'NotFoundError';
    return err;
  }

  function deskFileHandle(abs, name) {
    return {
      kind: 'file',
      name: name,
      path: abs,
      getFile: function () {
        var read = DESK.readBytes
          ? DESK.readBytes(abs).then(function (r) {
            var bytes = r && r.base64 ? base64ToBytes(r.base64) : new Uint8Array((r && r.bytes) || []);
            return { size: r && r.size != null ? r.size : bytes.length, bytes: bytes };
          })
          : DESK.readText(abs).then(function (r) {
            var bytes = new TextEncoder().encode(String(r && r.text != null ? r.text : ''));
            return { size: r && r.size != null ? r.size : bytes.length, bytes: bytes };
          });
        return read.then(function (r) {
          return {
            size: r.size,
            name: name,
            arrayBuffer: function () { return Promise.resolve(r.bytes); },
            text: function () { return Promise.resolve(decodeBuffer(r.bytes).text); }
          };
        });
      },
      createWritable: function () {
        var chunks = [];
        return Promise.resolve({
          write: function (data) {
            if (typeof data === 'string') chunks.push(new TextEncoder().encode(data));
            else if (data && data.byteLength) chunks.push(new Uint8Array(data.buffer || data));
            return Promise.resolve();
          },
          close: function () {
            var total = 0, at = 0, bytes;
            chunks.forEach(function (c) { total += c.length; });
            bytes = new Uint8Array(total);
            chunks.forEach(function (c) { bytes.set(c, at); at += c.length; });
            if (DESK.writeBytes) return DESK.writeBytes(abs, bytesToBase64(bytes));
            return DESK.writeText(abs, new TextDecoder('utf-8').decode(bytes));
          }
        });
      }
    };
  }

  function deskDirHandle(abs, name) {
    return {
      kind: 'directory',
      name: name,
      path: abs,
      values: function () {
        var cache = null, i = 0;
        return {
          next: function () {
            var load = cache ? Promise.resolve(cache) : Promise.resolve(DESK.listDir(abs)).then(function (list) {
              cache = (list || []).slice().sort(function (a, b) {
                if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
                return cmpName(a.name, b.name);
              });
              return cache;
            });
            return load.then(function (list) {
              if (i >= list.length) return { done: true, value: undefined };
              var e = list[i++];
              return {
                done: false,
                value: e.kind === 'directory' ? deskDirHandle(e.path, e.name) : deskFileHandle(e.path, e.name)
              };
            });
          }
        };
      },
      getDirectoryHandle: function (seg, opts) {
        var p = deskJoin(abs, seg);
        return DESK.pathExists(p).then(function (ex) {
          if (ex) return deskDirHandle(p, seg);
          if (!opts || !opts.create) throw deskMissing(seg);
          return DESK.mkdir(p).then(function () { return deskDirHandle(p, seg); });
        });
      },
      getFileHandle: function (seg, opts) {
        var p = deskJoin(abs, seg);
        return DESK.pathExists(p).then(function (ex) {
          if (ex) return deskFileHandle(p, seg);
          if (!opts || !opts.create) throw deskMissing(seg);
          return DESK.writeText(p, '').then(function () { return deskFileHandle(p, seg); });
        });
      },
      /* 桌面版不需要授权，永远当作已授权 */
      queryPermission: function () { return Promise.resolve('granted'); },
      requestPermission: function () { return Promise.resolve('granted'); }
    };
  }

  try {
    FS.supported = !!DESK || (typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function');
  } catch (e) { FS.supported = false; }

  /* ---------------- 路径工具 ---------------- */
  function baseName(p) { return String(p).split('/').pop(); }
  function dirName(p) { var a = String(p).split('/'); a.pop(); return a.join('/'); }
  function joinPath(a, b) { return a ? a + '/' + b : b; }
  function normPath(p) {
    return String(p || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/').trim();
  }
  /* 名字里不允许出现 . / .. 段：桌面版按真实路径拼接，这种段会跑到工程目录外面 */
  function hasUnsafeSeg(p) {
    return normPath(p).split('/').some(function (s) { return s === '.' || s === '..'; });
  }
  function cmpName(a, b) {
    return String(a).localeCompare(String(b), 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
  }

  /* 每个文件都必须带编码元信息；旧存档没有这些字段时按 UTF-8 补齐。
     content 统一用 \n 编辑，eol 单独记住，写盘时再还原。 */
  function normalizeFileRecord(f, defaults) {
    if (!f || !f.path) return null;
    var d = defaults || {};
    var raw = String(f.content == null ? '' : f.content);
    var rawEnc = String(f.encoding || d.encoding || 'UTF-8');
    var eol = (f.eol === 'crlf' || f.eol === 'cr') ? f.eol : (f.eol === 'lf' ? 'lf' : ENC.detectEol(raw));
    f.path = normPath(f.path);
    f.content = ENC.normalizeNewlines(raw);
    f.encoding = ENC.normalizeEncoding(rawEnc);
    var bom = f.bom;
    if (bom == null) bom = d.bom;
    if (!bom && /\+?bom/i.test(rawEnc)) bom = true;
    f.bom = ENC.normalizeBom(f.encoding, bom);
    f.eol = eol;
    f.uncertain = !!f.uncertain;
    f.dirty = !!f.dirty;
    if (f.handle === undefined) f.handle = null;
    return f;
  }

  /* 原始字节在内存里总是保留；只有“编码不确定且不超过 2MB”才写进
     localStorage，避免大文件把浏览器存档撑爆。重新打开工程后若没有
     rawBase64，仍会按字节重新识别，只是不能手工重解码。 */
  var RAW_PERSIST_LIMIT = 2 * 1024 * 1024;

  function attachRaw(f, bytes) {
    if (!f || !bytes) return;
    var raw = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    try {
      Object.defineProperty(f, '_raw', {
        value: raw, writable: true, configurable: true, enumerable: false
      });
    } catch (e) { f._raw = raw; }
  }

  function setRawText(f, text) {
    if (!f) return;
    var value = String(text == null ? '' : text);
    try {
      Object.defineProperty(f, '_rawText', {
        value: value, writable: true, configurable: true, enumerable: false
      });
    } catch (e) { f._rawText = value; }
    /* 非枚举字段只在内存里；再存一份可枚举的短文本，刷新后才知道
       “原始解码文本”是什么，才能判断正文有没有被改过。 */
    if (value.length <= RAW_PERSIST_LIMIT) f.rawText = value;
    else delete f.rawText;
  }

  function rawForExport(f, text) {
    if (!f || !f.uncertain) return null;
    var original = typeof f.rawText === 'string' ? f.rawText : f._rawText;
    if (typeof original !== 'string' || original !== String(text == null ? '' : text)) return null;
    return rawBytesOf(f);
  }

  function rawBytesOf(f) {
    if (!f) return null;
    if (f._raw instanceof Uint8Array) return f._raw;
    if (f.rawBase64) {
      try {
        attachRaw(f, base64ToBytes(f.rawBase64));
        return f._raw;
      } catch (e) { return null; }
    }
    return null;
  }

  function rememberRaw(f, bytes, persist) {
    if (!f || !bytes) return;
    attachRaw(f, bytes);
    if (persist && bytes.length <= RAW_PERSIST_LIMIT) {
      try { f.rawBase64 = bytesToBase64(bytes); } catch (e) { /* 内存里还有 raw */ }
    }
  }

  function persistableRawBase64(bytes) {
    if (!bytes || bytes.length > RAW_PERSIST_LIMIT) return '';
    try { return bytesToBase64(bytes); } catch (e) { return ''; }
  }

  function makeFileRecord(path, content, opts) {
    var o = opts || {};
    var rec = normalizeFileRecord({
      path: path,
      content: content,
      handle: o.handle === undefined ? null : o.handle,
      dirty: !!o.dirty,
      encoding: o.encoding || 'UTF-8',
      bom: !!o.bom,
      eol: o.eol || 'lf',
      uncertain: !!o.uncertain,
      rawBase64: o.rawBase64 || ''
    });
    if (o.rawBytes) rememberRaw(rec, o.rawBytes, false);
    if (!rec._raw && rec.rawBase64) {
      try { attachRaw(rec, base64ToBytes(rec.rawBase64)); } catch (e) { /* 等真正需要时再解码 */ }
    }
    if (rec.uncertain) setRawText(rec, rec.rawText || rec.content);
    return rec;
  }

  function encodingOf(f) {
    return f ? ENC.label(f.encoding, f.bom) : '—';
  }

  function encodingSummary(files) {
    var seen = {};
    (files || []).forEach(function (f) {
      if (f && f.path) seen[encodingOf(f)] = true;
    });
    return Object.keys(seen);
  }

  function fileOf(path) {
    for (var i = 0; i < project.files.length; i++) {
      if (project.files[i].path === path) return project.files[i];
    }
    return null;
  }

  /* ---------------- 分组（Source Group） ---------------- */
  /* 旧存档没有 groups 字段，读入时补一个默认组，把已有文件全放进去。 */
  function ensureGroups(p) {
    p.files = (p.files || []).filter(function (f) { return f && f.path; })
      .map(function (f) { return normalizeFileRecord(f); });
    p.groups = (p.groups || []).filter(function (g) { return g && typeof g.name === 'string' && g.name; });
    if (!p.groups.length) p.groups = [{ name: GROUP_DEFAULT, files: [] }];
    var seen = {};
    p.groups.forEach(function (g) {
      g.files = (g.files || []).filter(function (path) {
        if (seen[path]) return false;
        for (var i = 0; i < p.files.length; i++) {
          if (p.files[i].path === path) { seen[path] = 1; return true; }
        }
        return false;
      });
    });
    p.files.forEach(function (f) { if (!seen[f.path]) p.groups[0].files.push(f.path); });
    return p;
  }
  function groupOf(path) {
    for (var i = 0; i < project.groups.length; i++) {
      if (project.groups[i].files.indexOf(path) >= 0) return project.groups[i];
    }
    return null;
  }
  function addToGroup(path, groupName) {
    var g = null;
    for (var i = 0; i < project.groups.length; i++) {
      if (project.groups[i].name === groupName) { g = project.groups[i]; break; }
    }
    if (!g) g = project.groups[0];
    project.groups.forEach(function (x) {
      x.files = x.files.filter(function (p) { return p !== path; });
    });
    if (g) g.files.push(path);
  }
  function removeFromGroups(path) {
    project.groups.forEach(function (g) {
      g.files = g.files.filter(function (p) { return p !== path; });
    });
  }
  function renameInGroups(oldPath, newPath) {
    project.groups.forEach(function (g) {
      g.files = g.files.map(function (p) { return p === oldPath ? newPath : p; });
    });
  }
  function uniqueGroupName(base) {
    var name = base, n = 2;
    while (project.groups.some(function (g) { return g.name === name; })) name = base + ' ' + (n++);
    return name;
  }
  function dirtyCount() {
    var n = 0;
    for (var i = 0; i < project.files.length; i++) if (project.files[i].dirty) n++;
    return n;
  }

  /* ---------------- 存档（只用于浏览器内工程） ---------------- */
  function projStoreKey() { return PROJ_PREFIX + 'free'; }
  function saveProject() {
    var cur = fileOf(project.active);
    if (cur) cur.content = codeEl.value;
    if (project.fs) {
      /* 第一次改动时给树上的文件点亮小圆点，之后不再重绘（免得每敲一个字都重排） */
      if (cur && !cur.dirty) { cur.dirty = true; updateFsUi(); renderTree(); }
      return true;                 /* 磁盘是唯一真相，不再往 localStorage 里塞一份 */
    }
    if (storageWarned && Date.now() < storageRetryAt) return false;
    try {
      var raw = JSON.stringify(project);
      window.localStorage.setItem(projStoreKey(), raw);
      /* 当前工程挂在某个槽位上：顺手把槽位副本也刷新，切走时不会丢最新改动 */
      if (project.slotId) {
        try {
          window.localStorage.setItem(PROJ_PREFIX + 'slot.' + project.slotId, raw);
          slotTouch();
        } catch (e2) { /* 槽位写失败至少保住 free，不打断编辑 */ }
      }
      if (storageWarned) {
        clearStorageNotice();
        log('本地自动保存已恢复。', 'ok');
      }
      return true;
    } catch (e) {
      var hadNotice = !!storageNotice;
      storageWarned = true;
      storageRetryAt = Date.now() + 5000;
      showStorageNotice();
      if (!hadNotice) log('自动保存失败：本地存储写入被拒绝，请导出工程备份。', 'err');
      return false;
    }
  }
  function readProject(key) {
    try {
      var raw = window.localStorage.getItem(PROJ_PREFIX + key);
      if (!raw) return null;
      var p = JSON.parse(raw);
      if (!p || !p.files || !p.files.length) return null;
      p.files = p.files.filter(function (f) { return f && f.path && typeof f.content === 'string'; });
      if (!p.files.length) return null;
      p.folders = (p.folders || []).filter(function (x) { return typeof x === 'string' && x; });
      p.folderGroup = (p.folderGroup && typeof p.folderGroup === 'object') ? p.folderGroup : {};
      p.open = (p.open || []).filter(function (x) {
        return p.files.some(function (f) { return f.path === x; });
      });
      if (!p.open.length) p.open = [p.files[0].path];
      if (!p.active || !p.files.some(function (f) { return f.path === p.active; })) p.active = p.open[0];
      p.name = p.name || '工程';
      p.chipId = normalizeChipId(p.chipId);
      p.boardId = p.boardId || '51lab';
      p.fs = false;
      return ensureGroups(p);
    } catch (e) { return null; }
  }

  /* ---------------- 工程编译：逐文件解析 + 链接（实现放在 vm.js） ---------------- */
  function buildProgram() {
    return C51.compileProject(project.files);
  }

  /* 用本机装的 C51 编译器再校验一遍：仿真编译只管能不能跑，真编译器还会报
     类型不匹配、未定义标识符、参数个数不对这些“能跑但真烧录会炸”的错。
     只有桌面版能调本地可执行文件，网页版直接说明不可用。 */
  function verifyWithC51() {
    var bridge = window.c51Desktop;
    if (!bridge || typeof bridge.compile !== 'function') {
      log('本机编译器校验只在桌面版可用；网页版拿不到本地编译器的执行权限。', 'warn');
      return;
    }
    var files = (project.files || []).filter(function (f) {
      return /\.(c|h|inc)$/i.test(f.path);
    }).map(function (f) {
      return { path: f.path, content: f.content == null ? '' : f.content };
    });
    var cn = files.filter(function (f) { return /\.c$/i.test(f.path); }).length;
    if (!cn) { log('工程里没有 .c 文件，没什么可编译的。', 'warn'); return; }
    log('正在用本机编译器校验 ' + cn + ' 个 .c 文件…', 'dim');
    bridge.compile({ files: files }).then(function (r) {
      if (!r) { log('编译器没有返回结果。', 'err'); return; }
      if (r.missing) { log(r.log, 'warn'); return; }
      var lines = String(r.log || '').split(/\r?\n/);
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i].trim();
        if (!line) continue;
        if (/COMPILER V|COPYRIGHT/i.test(line)) { log(line, 'dim'); continue; }
        log(line, /ERROR/i.test(line) ? 'err' : (/WARNING/i.test(line) ? 'warn' : 'dim'));
      }
      if (r.ok) log('本机编译器：通过（' + cn + ' 个文件）', 'ok');
      else {
        log('本机编译器：有错误，先按上面的行号改', 'err');
        setBuildSum('本机编译器报错', 'err');
      }
    }).catch(function (e) {
      log('调用本机编译器失败：' + (e && e.message ? e.message : e), 'err');
    });
  }

  function mapUnitLine(n) {
    if (!lastUnit || !lastUnit.map) return null;
    return lastUnit.map[n - 1] || null;
  }

  /* ---------------- 当前来源：工程 / 文件夹徽标 ----------------
     浏览器内工程、分享工程 → 「工程 · 名字」徽标，点开可另存 / 导出 / 关闭
     磁盘文件夹 → 「文件夹 · 名字」徽标，点开可保存 / 断开
     上次打开过但没连上的文件夹 → 「未连接」徽标，点开可重连 / 忘记
  ==================================================================== */
  var SRC_ICONS = {
    proj: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><path d="M3.6 2.4h5.4l3 3v8.2H3.6z"/><path d="M9 2.6v3h3"/></svg>',
    dir: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M2.2 4.4h4l1.3 1.6h6.3v7.2H2.2z"/></svg>'
  };

  function shortFileName(s) {
    return String(s || '')
      .replace(/\.(c51proj\.)?json$/i, '')
      .replace(/\.uvprojx?$/i, '');
  }

  function sourceInfo() {
    if (project && project.fs && FS.name) {
      return { kind: 'dir', label: '文件夹', name: FS.name, full: FS.name, file: false };
    }
    /* 记住了上次的文件夹但没连上：徽标仍要出现，才有地方「重新连接 / 忘记」 */
    if (FS.pending && !(project && project.fs)) {
      return { kind: 'pending', label: '未连接', name: FS.pending.name, full: FS.pending.name, file: false };
    }
    var full = (project && (project.fileName || project.name)) || '未命名工程';
    return {
      kind: 'proj',
      label: '工程',
      name: shortFileName(full) || full,
      full: full,
      file: !!(project && project.fileName)
    };
  }

  function syncSourceUi() {
    var badge = $('src-badge');
    if (!badge) return;
    var info = sourceInfo();
    badge.hidden = false;
    var ico = $('src-ico'), kind = $('src-kind'), name = $('src-name');
    if (ico) ico.innerHTML = SRC_ICONS[info.kind === 'proj' ? 'proj' : 'dir'];
    if (kind) kind.textContent = info.label;
    if (name) name.textContent = info.name;
    badge.title = info.kind === 'dir'
      ? '已连接磁盘文件夹「' + info.full + '」，点开可保存或断开'
      : (info.kind === 'pending'
        ? '上次打开过「' + info.full + '」，当前还没连上；点开可重新连接或忘记'
        : (info.file
          ? '当前工程文件「' + info.full + '」，点开可另存或导出'
          : '浏览器内工程「' + info.full + '」，点开可存为工程文件或导出'));
    if ($('src-menu') && !$('src-menu').hidden) paintSrcMenu();
  }

  function srcMenuActions() {
    if (project && project.fs) {
      return [
        { id: 'fs-save', label: '保存到磁盘' },
        { sep: true },
        { id: 'fs-close', label: '断开文件夹，回到空白工程' }
      ];
    }
    /* 记住了上次文件夹但没连上：菜单只做「重新连接 / 忘记」两件事 */
    if (FS.pending) {
      return [
        { id: 'fs-reconnect', label: '重新连接「' + FS.pending.name + '」' },
        { sep: true },
        { id: 'fs-forget', label: '忘记上次的文件夹' }
      ];
    }
    return [
      { id: 'proj-slots', label: '工程槽位…' },
      { sep: true },
      { id: 'proj-save', label: '存为工程文件（另存为）' },
      { id: 'proj-zip', label: '导出源码 ZIP' },
      { id: 'proj-keil', label: '导出 C51 工程（.uvproj）' },
      { id: 'proj-sdcc', label: '导出 SDCC 工程（实验性）' },
      { sep: true },
      { id: 'proj-verify', label: '用本机编译器校验（C51）' },
      { id: 'proj-i2c-demo', label: '打开 I2C 示例工程（STC8）' },
    { id: 'proj-epwm-demo', label: '打开增强型 PWM 示例工程（STC8）' },
      { id: 'proj-epwm-adc-demo', label: '打开 PWM 触发 ADC 示例工程（STC8）' },
      { id: 'proj-close', label: '关闭工程，回到空白工程' }
    ];
  }

  function paintSrcMenu() {
    var menu = $('src-menu');
    if (!menu) return;
    menu.innerHTML = '';
    srcMenuActions().forEach(function (it) {
      if (it.sep) {
        var s = document.createElement('div');
        s.className = 'sep';
        menu.appendChild(s);
        return;
      }
      var b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.textContent = it.label;
      b.addEventListener('click', function () { runSrcAction(it.id); });
      menu.appendChild(b);
    });
  }

  function placeSrcMenu() {
    var badge = $('src-badge'), menu = $('src-menu');
    if (!badge || !menu || menu.hidden) return;
    var r = badge.getBoundingClientRect();
    var w = menu.offsetWidth || 200;
    menu.style.left = Math.round(Math.max(8, Math.min(r.left, window.innerWidth - w - 8))) + 'px';
    menu.style.top = Math.round(r.bottom + 6) + 'px';
  }

  function openSrcMenu() {
    var menu = $('src-menu'), badge = $('src-badge');
    if (!menu || !badge) return;
    paintSrcMenu();
    menu.hidden = false;
    placeSrcMenu();
    badge.setAttribute('aria-expanded', 'true');
  }

  function closeSrcMenu() {
    var menu = $('src-menu'), badge = $('src-badge');
    if (menu) menu.hidden = true;
    if (badge) badge.setAttribute('aria-expanded', 'false');
  }

  function runSrcAction(id) {
    closeSrcMenu();
    if (id === 'proj-slots') { slotsOpen(); return; }
    if (id === 'proj-save') { exportProjectFile(); return; }
    if (id === 'proj-zip') { exportZip(); return; }
    if (id === 'proj-keil') {
      if (isArmProject()) { log('STM32 工程导出 MDK-ARM 包：.uvprojx + 启动文件 + 寄存器头 + main.c。', 'dim'); armBoardExport(); return; }
      confirmExportToolchain('keil'); return;
    }
    if (id === 'proj-sdcc') {
      if (isArmProject()) { log('STM32 工程导出 MDK-ARM 包：.uvprojx + 启动文件 + 寄存器头 + main.c。', 'dim'); armBoardExport(); return; }
      confirmExportToolchain('sdcc'); return;
    }
    if (id === 'proj-verify') { verifyWithC51(); return; }
    if (id === 'proj-i2c-demo') { openI2cDemo(); return; }
    if (id === 'proj-epwm-demo') { openEpwmDemo(); return; }
    if (id === 'proj-epwm-adc-demo') { openEpwmAdcDemo(); return; }
    if (id === 'proj-close') { closeProject(); return; }
    if (id === 'fs-save') {
      if ($('btn-save')) $('btn-save').click();
      return;
    }
    if (id === 'fs-close') { disconnectFS(); return; }
    if (id === 'fs-reconnect') { requestReconnect(); return; }
    if (id === 'fs-forget') { forgetPending(); return; }
  }

  function closeProject() {
    if (project && project.fs) { disconnectFS(); return; }
    askModal('关闭工程', {
      msg: '「' + ((project && project.name) || '当前工程')
        + '」只存在浏览器里，关闭后会回到空白工程；建议先「存为工程文件」。',
      input: false, ok: '关闭'
    }).then(function (yes) {
      if (!yes) return;
      /* 先落盘，再换空白工程；最后清掉 free 存档，刷新后也不会把旧工程捡回来 */
      flushSave();
      try { window.localStorage.removeItem(PROJ_PREFIX + 'free'); } catch (e) {}
      openBlankProject(true);
      log('已关闭工程，回到空白工程。', 'dim');
    });
  }

  function renderTabs() {
    var host = $('tabs');
    if (!host) return;
    host.innerHTML = '';
    project.open.forEach(function (path) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'tab' + (path === project.active ? ' on' : '');
      var d = document.createElement('i');
      d.className = 'dot';
      var t = document.createElement('span');
      t.textContent = baseName(path);
      b.appendChild(d);
      b.appendChild(t);
      if (project.open.length > 1) {
        var x = document.createElement('span');
        x.className = 'x';
        x.textContent = '\u00d7';
        x.addEventListener('click', function (ev) {
          if (ev && ev.stopPropagation) ev.stopPropagation();
          closeFile(path);
        });
        b.appendChild(x);
      }
      b.addEventListener('click', function () { openFile(path); });
      host.appendChild(b);
    });
    syncDesktopTitle();
    syncSourceUi();
    syncSourceUi();
  }

  /* 文件标签多了：滚轮横滚 + 按住拖动；拖过阈值就不触发切换，避免拖完跳文件 */
  (function initTabScroll() {
    var host = $('tabs');
    if (!host || !host.addEventListener) return;
    host.addEventListener('wheel', function (e) {
      if (host.scrollWidth <= host.clientWidth) return;
      var d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (!d) return;
      e.preventDefault();
      host.scrollLeft += d;
    }, { passive: false });

    var down = false, moved = false, startX = 0, startLeft = 0, pid = null;
    host.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || host.scrollWidth <= host.clientWidth) return;
      down = true;
      moved = false;
      startX = e.clientX;
      startLeft = host.scrollLeft;
      pid = e.pointerId;
    });
    host.addEventListener('pointermove', function (e) {
      if (!down) return;
      var dx = e.clientX - startX;
      if (!moved && Math.abs(dx) > 4) {
        moved = true;
        host.classList.add('dragging');
        if (host.setPointerCapture && pid != null) {
          try { host.setPointerCapture(pid); } catch (err) { /* 忽略 */ }
        }
      }
      if (moved) {
        host.scrollLeft = startLeft - dx;
        e.preventDefault();
      }
    });
    function endDrag() {
      if (!down) return;
      down = false;
      pid = null;
      host.classList.remove('dragging');
      if (moved) setTimeout(function () { moved = false; }, 0);
    }
    host.addEventListener('pointerup', endDrag);
    host.addEventListener('pointercancel', endDrag);
    host.addEventListener('click', function (e) {
      if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; }
    }, true);
  })();

  function ensureEncodingOption(sel, value, text) {
    if (!sel || !sel.options) return;
    for (var i = 0; i < sel.options.length; i++) {
      if (sel.options[i].value === value) return;
    }
    var opt = document.createElement('option');
    opt.value = value;
    opt.textContent = text;
    sel.appendChild(opt);
  }

  /* 状态栏显示的是「当前文件」的保存编码，不是全局默认值。 */
  function syncEncodingUi() {
    var sel = $('file-encoding');
    if (!sel) return;
    var reload = $('enc-reload');
    var f = fileOf(project.active);
    if (!f) {
      sel.value = 'UTF-8';
      sel.disabled = true;
      sel.title = '当前没有打开的文件';
      if (sel.classList) sel.classList.remove('is-uncertain');
      if (reload) reload.hidden = true;
      return;
    }
    var value = ENC.selectValue(f.encoding, f.bom);
    ensureEncodingOption(sel, value, encodingOf(f));
    sel.value = value;
    sel.disabled = false;
    var uncertain = !!f.uncertain;
    if (sel.classList) sel.classList.toggle('is-uncertain', uncertain);
    sel.title = uncertain
      ? '编码不确定：当前按 UTF-8 兜底显示，中文可能有乱码；可点 ↻ 按所选编码重新读取原文件。'
      : '当前文件编码：' + encodingOf(f) + '（切换后按新编码保存）';
    if (sel.setAttribute) {
      sel.setAttribute('data-encoding', encodingOf(f));
      if (uncertain) sel.setAttribute('data-uncertain', '1');
      else if (sel.removeAttribute) sel.removeAttribute('data-uncertain');
    }
    if (reload) {
      reload.hidden = !canReloadFile(f);
      reload.disabled = reload.hidden;
      reload.title = '按状态栏所选编码重新读取原文件（未保存的改动会丢）';
    }
  }

  function canReloadFile(f) {
    if (!f) return false;
    if (f._raw instanceof Uint8Array || f.rawBase64) return true;
    return !!(f.handle && typeof f.handle.getFile === 'function');
  }

  function rawSourceFor(f) {
    if (!f) return Promise.resolve(null);
    if (f.handle && typeof f.handle.getFile === 'function') {
      return f.handle.getFile().then(function (file) {
        return readFileBytes(file);
      }).catch(function () { return rawBytesOf(f); });
    }
    return Promise.resolve(rawBytesOf(f));
  }

  function reloadFileEncoding() {
    var f = fileOf(project.active);
    if (!f) return;
    var sel = $('file-encoding');
    var info = ENC.fromSelect(sel ? sel.value : '');
    if (!info) return;
    var label = ENC.label(info.encoding, info.bom);
    rawSourceFor(f).then(function (bytes) {
      if (!bytes || !bytes.length) {
        log('「' + f.path + '」没有可重读的原始字节；请重新打开文件或文件夹。', 'err');
        return;
      }
      var result = ENC.decodeTry(bytes, info.encoding, info.bom);
      if (!result.ok) {
        log('按 ' + label + ' 重新读取「' + f.path + '」失败：' + (result.error && result.error.message ? result.error.message : result.error), 'err');
        showToast('重新读取失败');
        return;
      }
      f.content = result.text;
      f.encoding = result.encoding;
      f.bom = result.bom;
      f.eol = result.eol;
      f.uncertain = false;
      delete f.rawBase64;
      delete f.rawText;
      delete f._rawText;
      if (project.active === f.path) {
        codeEl.value = f.content;
        delete histMap[f.path];
        histReset(f.path, f.content);
        refreshGutter();
        paintCode();
        updateCursor();
      }
      if (project.fs) {
        f.dirty = true;
        renderTree();
        updateFsUi();
      } else {
        saveProject();
      }
      syncEncodingUi();
      log('已按 ' + label + ' 重新读取「' + f.path + '」。', 'ok');
      showToast('已按 ' + label + ' 重新读取');
    }).catch(function (e) {
      log('重新读取「' + f.path + '」失败：' + (e && e.message ? e.message : e), 'err');
      showToast('重新读取失败');
    });
  }

  function changeFileEncoding(value) {
    var f = fileOf(project.active);
    if (!f) return;
    var info = ENC.fromSelect(value);
    if (!info) { syncEncodingUi(); return; }
    if (f.encoding === info.encoding && !!f.bom === !!info.bom) { syncEncodingUi(); return; }
    var text = project.active === f.path ? codeEl.value : f.content;
    try {
      /* 先试编码一遍：GBK 遇到 emoji / 生僻字会失败，别等到写盘才报错。 */
      ENC.encode(text, info.encoding, { bom: info.bom, eol: f.eol });
    } catch (e) {
      log('不能切换「' + f.path + '」的保存编码：' + (e && e.message ? e.message : e), 'err');
      syncEncodingUi();
      return;
    }
    f.encoding = info.encoding;
    f.bom = ENC.normalizeBom(info.encoding, info.bom);
    if (project.fs) {
      if (!f.dirty) {
        f.dirty = true;
        renderTree();
        updateFsUi();
      }
    } else {
      saveProject();
    }
    syncEncodingUi();
    var label = encodingOf(f);
    log('「' + f.path + '」保存编码已设为 ' + label + '。', 'dim');
    showToast('保存编码：' + label);
  }

  function openFile(path) {
    var f = fileOf(path);
    if (!f) return;
    var prev = fileOf(project.active);
    if (prev) prev.content = codeEl.value;
    if (project.open.indexOf(path) < 0) project.open.push(path);
    project.active = path;
    codeEl.value = f.content;
    if (!histMap[path]) histReset(path, f.content);
    codeEl.scrollTop = 0;
    errLine = 0;
    errFile = '';
    var cf = $('cur-file');
    if (cf) cf.textContent = path;
    syncEncodingUi();
    refreshGutter();
    paintCode();
    updateCursor();
    renderTabs();
    renderTree();
    if (projTab === 'outline') renderOutline();
    flushSave();
    if (isNarrowLayout()) applyTree(false);
  }

  function closeFile(path) {
    var i = project.open.indexOf(path);
    if (i < 0) return;
    project.open.splice(i, 1);
    if (project.active === path) {
      var next = project.open[i] || project.open[i - 1] || '';
      project.active = '';
      if (next) { openFile(next); return; }
      codeEl.value = '';
      refreshGutter();
      paintCode();
    }
    renderTabs();
    renderTree();
  }

  /* ---------------- 工程树 ---------------- */
  function countInGroup(g) { return g && g.files ? g.files.length : 0; }
  function countDirtyInGroup(g) {
    var n = 0;
    (g ? g.files : []).forEach(function (p) {
      var f = fileOf(p);
      if (f && f.dirty) n++;
    });
    return n;
  }

  function projRow(kind, path, label, depth, icon) {
    var row = document.createElement('div');
    row.className = 'p-row' + (kind === 'dir' ? ' dir' : '') +
      (kind === 'file' && path === project.active ? ' on' : '');
    row.style.paddingLeft = (5 + depth * 10) + 'px';
    row.setAttribute('title', label);
    var ic = document.createElement('span');
    ic.className = 'ico';
    ic.textContent = icon;
    var nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = label;
    var x = document.createElement('span');
    x.className = 'x';
    x.textContent = '\u00d7';
    row.appendChild(ic);
    row.appendChild(nm);
    row.appendChild(x);
    row.closeBtn = x;
    row.nameEl = nm;
    return row;
  }

  /* 把组里的文件按路径铺成层级树；组里暂时没有源码的空目录也挂进来 */
  function fileTreeOf(g) {
    var root = { dirs: {}, files: [] };
    function nodeOf(path) {
      var node = root;
      String(path).split('/').forEach(function (seg) {
        if (!seg) return;
        if (!node.dirs[seg]) node.dirs[seg] = { dirs: {}, files: [] };
        node = node.dirs[seg];
      });
      return node;
    }
    g.files.forEach(function (path) {
      var f = fileOf(path);
      if (f) nodeOf(dirName(path)).files.push(f);
    });
    (project.folders || []).forEach(function (fd) {
      var owner = (project.folderGroup || {})[fd] || (project.groups[0] && project.groups[0].name);
      if (owner === g.name) nodeOf(fd);
    });
    return root;
  }

  function renderTreeLevel(node, host, depth, prefix) {
    Object.keys(node.dirs).sort(cmpName).forEach(function (name) {
      var path = joinPath(prefix, name);
      var key = 'd:' + path;
      var open = !collapsed[key];
      var row = projRow('dir', key, name + '/', depth, open ? '\u25be' : '\u25b8');
      row.setAttribute('title', path + '/');
      row.addEventListener('click', function () { collapsed[key] = !!open; renderTree(); });
      row.addEventListener('dblclick', function (ev) {
        if (ev && ev.stopPropagation) ev.stopPropagation();
        renameFolder(path);
      });
      row.closeBtn.title = '删除文件夹';
      row.closeBtn.addEventListener('click', function (ev) {
        if (ev && ev.stopPropagation) ev.stopPropagation();
        removeFolder(path);
      });
      host.appendChild(row);
      if (open) renderTreeLevel(node.dirs[name], host, depth + 1, path);
    });
    node.files.slice().sort(function (a, b) {
      return cmpName(baseName(a.path), baseName(b.path));
    }).forEach(function (f) { renderFileRow(f, host, depth); });
  }

  function renderFileRow(f, host, depth) {
    var path = f.path;
    var ext = (/\.([a-z0-9]+)$/i.exec(path) || [])[1];
    var frow = projRow('file', path, baseName(path), depth,
      /^h$/i.test(ext || '') ? 'H' : (/^c$/i.test(ext || '') ? 'C' : '\u00b7'));
    frow.setAttribute('draggable', 'true');
    frow.setAttribute('title', path);
    if (f.dirty) {
      var dd = document.createElement('span');
      dd.className = 'dirty';
      dd.title = '还没写回磁盘';
      frow.insertBefore(dd, frow.closeBtn);
    }
    frow.addEventListener('click', function () { openFile(path); });
    frow.addEventListener('dblclick', function (ev) {
      if (ev && ev.stopPropagation) ev.stopPropagation();
      renameFile(path);
    });
    frow.addEventListener('dragstart', function (ev) {
      if (ev && ev.dataTransfer) {
        ev.dataTransfer.setData('text/plain', path);
        ev.dataTransfer.effectAllowed = 'move';
      }
    });
    frow.closeBtn.addEventListener('click', function (ev) {
      if (ev && ev.stopPropagation) ev.stopPropagation();
      removeFile(path);
    });
    host.appendChild(frow);
  }

  function renderTree() {
    var host = $('proj-tree');
    if (!host) return;
    host.innerHTML = '';
    var pn = $('proj-name');
    if (pn) {
      pn.textContent = project.fs ? '工程' : (project.name || '工程');
      if (pn.parentNode && pn.parentNode.setAttribute) {
        pn.parentNode.setAttribute('title', project.fs ? '磁盘文件夹：' + FS.name : '工程：' + (project.name || ''));
      }
    }
    ensureGroups(project);

    var pOpen = !collapsed.p;
    var pRow = projRow('dir', 'p', 'Project: ' + (project.name || '工程'), 0, pOpen ? '\u25be' : '\u25b8');
    pRow.closeBtn.style.display = 'none';
    pRow.addEventListener('click', function () { collapsed.p = !!pOpen; renderTree(); });
    host.appendChild(pRow);
    if (!pOpen) return finish();

    var tOpen = !collapsed.t;
    var tRow = projRow('dir', 't', 'Target 1', 1, tOpen ? '\u25be' : '\u25b8');
    tRow.closeBtn.style.display = 'none';
    tRow.addEventListener('click', function () { collapsed.t = !!tOpen; renderTree(); });
    host.appendChild(tRow);
    if (!tOpen) return finish();

    project.groups.forEach(function (g) {
      var key = 'g:' + g.name;
      var open = !collapsed[key];
      var row = projRow('dir', key, g.name, 2, open ? '\u25be' : '\u25b8');
      var cnt = document.createElement('span');
      cnt.className = 'cnt';
      cnt.textContent = String(countInGroup(g));
      row.insertBefore(cnt, row.closeBtn);
      if (countDirtyInGroup(g)) {
        var gd = document.createElement('span');
        gd.className = 'dirty';
        row.insertBefore(gd, row.closeBtn);
      }
      row.addEventListener('click', function () { collapsed[key] = !!open; renderTree(); });
      row.addEventListener('dblclick', function (ev) {
        if (ev && ev.stopPropagation) ev.stopPropagation();
        renameGroup(g.name);
      });
      row.closeBtn.addEventListener('click', function (ev) {
        if (ev && ev.stopPropagation) ev.stopPropagation();
        removeGroup(g.name);
      });
      row.addEventListener('dragover', function (ev) {
        if (ev && ev.preventDefault) ev.preventDefault();
      });
      row.addEventListener('drop', function (ev) {
        if (!ev) return;
        ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
        var path = ev.dataTransfer ? ev.dataTransfer.getData('text/plain') : '';
        if (!path || !fileOf(path) || groupOf(path) === g) return;
        addToGroup(path, g.name);
        saveProject();
        renderTree();
        log('已把 ' + path + ' 移到「' + g.name + '」', 'dim');
      });
      host.appendChild(row);
      if (!open) return;
      renderTreeLevel(fileTreeOf(g), host, 3, '');
    });
    finish();

    function finish() {
      if (!project.files.length) {
        var e = document.createElement('div');
        e.className = 'proj-empty';
        e.textContent = '这个工程还是空的。点上面的「＋文件」新建 main.c。';
        host.appendChild(e);
      }
    }
  }

  /* ---------------- 小对话框 ---------------- */
  var dlgEl = $('dlg'), dlgInput = $('dlg-input'), dlgTitle = $('dlg-title'), dlgMsg = $('dlg-msg');
  var dlgResolve = null, dlgKind = 'text', dlgPrevFocus = null;
  function closeDlg(val) {
    if (dlgEl && dlgEl.classList) {
      dlgEl.classList.remove('on');
      try { dlgEl.setAttribute('aria-hidden', 'true'); } catch (e) {}
    }
    var r = dlgResolve;
    dlgResolve = null;
    var back = dlgPrevFocus;
    dlgPrevFocus = null;
    if (back && back.focus) { try { back.focus(); } catch (e) {} }
    if (r) r(val);
  }
  function askModal(title, opts) {
    opts = opts || {};
    dlgKind = opts.input === false ? 'confirm' : 'text';
    dlgPrevFocus = document.activeElement;
    if (dlgTitle) dlgTitle.textContent = title;
    if (dlgMsg) dlgMsg.textContent = opts.msg || '';
    if (dlgInput) {
      dlgInput.style.display = dlgKind === 'confirm' ? 'none' : '';
      dlgInput.value = opts.value || '';
    }
    var okBtn = $('dlg-ok');
    if (okBtn) okBtn.textContent = opts.ok || '确定';
    var cancelBtn = $('dlg-cancel');
    if (cancelBtn) cancelBtn.style.display = opts.cancel === false ? 'none' : '';
    if (dlgEl && dlgEl.classList) {
      dlgEl.classList.add('on');
      try { dlgEl.setAttribute('aria-hidden', 'false'); } catch (e) {}
    }
    if (dlgKind !== 'confirm' && dlgInput && dlgInput.focus) {
      try { dlgInput.focus(); dlgInput.select(); } catch (e) {}
    } else if (dlgKind === 'confirm' && okBtn && okBtn.focus) {
      try { okBtn.focus(); } catch (e) {}
    }
    return new Promise(function (res) { dlgResolve = res; });
  }
  if ($('dlg-ok')) $('dlg-ok').onclick = function () {
    closeDlg(dlgKind === 'confirm' ? true : (dlgInput ? dlgInput.value : ''));
  };
  if ($('dlg-cancel')) $('dlg-cancel').onclick = function () {
    closeDlg(dlgKind === 'confirm' ? false : null);
  };
  if (dlgEl) dlgEl.addEventListener('click', function (e) {
    if (e && e.target === dlgEl) closeDlg(dlgKind === 'confirm' ? false : null);
  });
  if (dlgInput) dlgInput.addEventListener('keydown', function (e) {
    if (!e) return;
    if (e.key === 'Enter') { e.preventDefault(); closeDlg(dlgInput.value); }
    else if (e.key === 'Escape') { e.preventDefault(); closeDlg(null); }
  });
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('keydown', function (e) {
      if (!e || !dlgResolve || dlgKind !== 'confirm') return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (e.stopPropagation) e.stopPropagation();
        closeDlg(false);
      } else if (e.key === 'Enter' && e.target !== $('dlg-cancel')) {
        e.preventDefault();
        closeDlg(true);
      }
    });
  }

  /* ---------------- 新建文件：先选类型，再填名字和分组 ---------------- */
  var ITEM_TYPES = [
    { ext: 'c', label: 'C 源文件（.c）', short: 'C 源文件', def: 'new.c' },
    { ext: 'h', label: '头文件（.h）', short: '头文件', def: 'new.h' },
    { ext: 'txt', label: '文本文件（.txt）', short: '文本文件', def: 'note.txt' }
  ];
  var itemExt = 'c';

  function itemSkeleton(ext, path) {
    if (ext === 'h') {
      var g = baseName(path).replace(/[^A-Za-z0-9]/g, '_').toUpperCase() || 'HEADER_H';
      return '#ifndef ' + g + '\n#define ' + g + '\n\n/* 函数声明、宏、引脚定义放这里 */\n\n#endif\n';
    }
    if (ext === 'c') {
      /* 工程里还没有 main.c 时给一份能直接跑的骨架，否则只给空壳，
         免得每个 .c 都带一个 main 撞车 */
      if (!fileOf('main.c')) {
        return '#include <REGX52.H>\n\nvoid main()\n{\n    while(1)\n    {\n    }\n}\n';
      }
      return '#include <REGX52.H>\n\n\n';
    }
    return '';
  }
  function itemMsg(text) {
    var el = $('item-msg');
    if (el) el.textContent = text || '';
  }
  function setItemType(ext) {
    var t = ITEM_TYPES.filter(function (x) { return x.ext === ext; })[0] || ITEM_TYPES[0];
    itemExt = t.ext;
    /* 只读类型框较窄，用短文案，避免“（.c）”被截断 */
    if ($('item-type-name')) $('item-type-name').value = t.short || t.label;
    var nm = $('item-name');
    if (nm) nm.value = t.def;
    var list = $('item-types');
    if (list && list.children) {
      Array.prototype.forEach.call(list.children, function (li) {
        li.className = li.getAttribute('data-ext') === t.ext ? 'on' : '';
      });
    }
  }
  function openNewItem(groupName) {
    var el = $('dlg-new');
    if (!el) return;
    ensureGroups(project);
    var sel = $('item-group');
    if (sel) {
      sel.innerHTML = '';
      project.groups.forEach(function (g) {
        var o = document.createElement('option');
        o.value = g.name;
        o.textContent = g.name;
        sel.appendChild(o);
      });
      var cur = groupOf(project.active);
      sel.value = groupName || (cur ? cur.name : project.groups[0].name);
    }
    setItemType(itemExt || 'c');
    itemMsg('');
    el.classList.add('on');
    var nm = $('item-name');
    if (nm && nm.focus) { try { nm.focus(); nm.select(); } catch (e) {} }
  }
  function closeNewItem() {
    var el = $('dlg-new');
    if (el) el.classList.remove('on');
  }
  function submitNewItem() {
    var raw = $('item-name') ? String($('item-name').value || '').trim() : '';
    if (!raw) { itemMsg('请填文件名'); return; }
    var path = normPath(raw);
    if (hasUnsafeSeg(path)) { itemMsg('名字里不能有 . 或 .. 段'); return; }
    var m = /\.[a-z0-9]+$/i.exec(path);
    if (!m) path += '.' + itemExt;
    else if (m[0].toLowerCase() !== '.' + itemExt) {
      path = path.slice(0, m.index) + '.' + itemExt;
    }
    if (fileOf(path)) { itemMsg('已经有同名文件：' + path); return; }
    var group = $('item-group') ? $('item-group').value : project.groups[0].name;
    closeNewItem();
    createFile(path, group, itemSkeleton(itemExt, path));
  }
  (function () {
    var list = $('item-types');
    if (list) list.addEventListener('click', function (e) {
      var n = e && e.target;
      while (n && n !== list && n.getAttribute && !n.getAttribute('data-ext')) n = n.parentNode;
      if (n && n !== list && n.getAttribute) setItemType(n.getAttribute('data-ext'));
    });
    if ($('item-cancel')) $('item-cancel').onclick = closeNewItem;
    if ($('item-ok')) $('item-ok').onclick = submitNewItem;
    var nm = $('item-name');
    if (nm) nm.addEventListener('keydown', function (e) {
      if (!e) return;
      if (e.key === 'Enter') { e.preventDefault(); submitNewItem(); }
      else if (e.key === 'Escape') { e.preventDefault(); closeNewItem(); }
    });
    var mask = $('dlg-new');
    if (mask) mask.addEventListener('click', function (e) { if (e && e.target === mask) closeNewItem(); });
  })();

  /* ---------------- 快捷键一览 ---------------- */
  function openKeys() {
    var el = $('dlg-keys');
    if (el) { el.classList.add('on'); el.setAttribute('aria-hidden', 'false'); }
  }
  function closeKeys() {
    var el = $('dlg-keys');
    if (el) { el.classList.remove('on'); el.setAttribute('aria-hidden', 'true'); }
  }
  if ($('btn-keys')) $('btn-keys').onclick = openKeys;
  if ($('keys-close')) $('keys-close').onclick = closeKeys;
  (function () {
    var mask = $('dlg-keys');
    if (mask) mask.addEventListener('click', function (e) { if (e && e.target === mask) closeKeys(); });
  })();

  /* ---------------- IndexedDB：记住上次打开的文件夹 ---------------- */
  function idbOpen() {
    return new Promise(function (res, rej) {
      if (!window.indexedDB) { rej(new Error('no idb')); return; }
      var req = window.indexedDB.open('c51lab', 1);
      req.onupgradeneeded = function () { req.result.createObjectStore('kv'); };
      req.onsuccess = function () { res(req.result); };
      req.onerror = function () { rej(req.error || new Error('idb error')); };
    });
  }
  function idbSet(k, v) {
    return idbOpen().then(function (db) {
      return new Promise(function (res, rej) {
        var t = db.transaction('kv', 'readwrite');
        t.objectStore('kv').put(v, k);
        t.oncomplete = function () { res(); };
        t.onerror = function () { rej(t.error); };
      });
    });
  }
  function idbGet(k) {
    return idbOpen().then(function (db) {
      return new Promise(function (res, rej) {
        var t = db.transaction('kv', 'readonly');
        var r = t.objectStore('kv').get(k);
        r.onsuccess = function () { res(r.result); };
        r.onerror = function () { rej(r.error); };
      });
    });
  }
  function idbDel(k) {
    return idbOpen().then(function (db) {
      return new Promise(function (res) {
        var t = db.transaction('kv', 'readwrite');
        t.objectStore('kv').delete(k);
        t.oncomplete = function () { res(); };
      });
    });
  }

  /* ---------------- 磁盘：读 ---------------- */
  function bytesToBase64(bytes) {
    var s = '', chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return window.btoa(s);
  }
  function base64ToBytes(text) {
    var s = window.atob(String(text == null ? '' : text));
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function readFileBytes(file) {
    if (!file) return Promise.resolve(new Uint8Array(0));
    if (file.arrayBuffer) {
      return Promise.resolve(file.arrayBuffer()).then(function (buf) {
        return buf instanceof Uint8Array ? buf : new Uint8Array(buf);
      });
    }
    if (file.readBytes) {
      return Promise.resolve(file.readBytes()).then(function (buf) {
        return buf instanceof Uint8Array ? buf : new Uint8Array(buf);
      });
    }
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(new Uint8Array(fr.result)); };
      fr.onerror = function () { reject(fr.error || new Error('文件读取失败')); };
      fr.readAsArrayBuffer(file);
    });
  }
  function decodeBuffer(buf) {
    try {
      return ENC.decodeAuto(buf);
    } catch (e) {
      var text = new TextDecoder('utf-8').decode(buf);
      return { text: ENC.normalizeNewlines(text), encoding: 'UTF-8', bom: false, eol: ENC.detectEol(text), uncertain: true };
    }
  }

  function scanDir(dir, prefix, out, depth) {
    return new Promise(function (resolve) {
      var it = dir.values();
      function step() {
        it.next().then(function (r) {
          if (r.done) { resolve(); return; }
          var entry = r.value;
          if (out.files.length >= LIMIT_FILES) { resolve(); return; }
          if (entry.kind === 'directory') {
            if (SKIP_DIRS[String(entry.name).toLowerCase()]) { step(); return; }
            var dp = joinPath(prefix, entry.name);
            out.folders.push(dp);
            if (depth >= MAX_DEPTH) { step(); return; }
            scanDir(entry, dp, out, depth + 1).then(step);
            return;
          }
          if (!TEXT_EXT.test(entry.name)) { step(); return; }
          entry.getFile().then(function (file) {
            if (out.bytes + file.size > 12 * 1024 * 1024) { step(); return; }
            return readFileBytes(file).then(function (buf) {
              var info = decodeBuffer(buf);
              out.bytes += file.size;
              out.files.push({
                path: joinPath(prefix, entry.name),
                content: info.text,
                handle: entry,
                dirty: false,
                size: file.size,
                encoding: info.encoding,
                bom: info.bom,
                eol: info.eol,
                uncertain: !!info.uncertain
              });
              attachRaw(out.files[out.files.length - 1], buf);
              if (info.uncertain) setRawText(out.files[out.files.length - 1], info.text);
              step();
            });
          }).catch(function () { step(); });
        }).catch(function () { resolve(); });
      }
      step();
    });
  }

  function attachDir(dir) {
    if (FS.busy) return Promise.resolve();
    FS.busy = true;
    setStat('正在读取 ' + dir.name + ' …');
    var out = { files: [], folders: [], bytes: 0 };
    return scanDir(dir, '', out, 0).then(function () {
      adoptAsciiEncoding(out.files, out.files);
      FS.root = dir;
      FS.name = dir.name;
      FS.pending = null;
      project.fs = true;
      project.name = dir.name;
      project.files = out.files;
      project.folders = out.folders;
      ensureGroups(project);
      var keep = project.open.filter(function (p) {
        return out.files.some(function (f) { return f.path === p; });
      });
      project.open = keep.length ? keep : (out.files[0] ? [out.files[0].path] : []);
      project.active = keep.indexOf(project.active) >= 0 ? project.active : (project.open[0] || '');
      collapsed = {};
      codeEl.value = fileOf(project.active) ? fileOf(project.active).content : '';
      histMap = {};
      histReset(project.active, codeEl.value);
      loadBp();
      errLine = 0;
      errFile = '';
      renderTabs();
      renderTree();
      refreshGutter();
      paintCode();
      build();
      updateFsUi();
      updateCursor();
      FS.busy = false;
      /* 网页版存句柄；桌面版存的是路径，由主进程配置文件负责 */
      if (!DESK) { try { idbSet(FS_DB_KEY, dir).catch(function () {}); } catch (e) {} }
      log('已连接文件夹「' + dir.name + '」：读到 ' + out.files.length + ' 个文件、' + out.folders.length + ' 个目录。改动点「保存」或 Ctrl+S 写回磁盘。', 'ok');
      var encs = encodingSummary(out.files).filter(function (x) { return x !== 'UTF-8'; });
      if (encs.length) log('检测到的源码编码：' + encs.join('、') + '；保存时会按各自原编码写回。', 'dim');
      if (!out.files.length) {
        log('这个文件夹里没找到 .c / .h 源码。C51 工程通常把源码放在 user/、library/ 这些子目录里，'
          + 'Objects、Listings 是编译产物会自动跳过。如果你刚点进了工程内部，请退到上一级、选中整个工程文件夹'
          + '（例如 D:\\51Lab）再打开一次；也可以直接用「打开工程」选里面的 .uvproj。', 'dim');
      }
    }).catch(function (e) {
      FS.busy = false;
      setStat('');
      log('读取文件夹失败：' + (e && e.message ? e.message : e), 'err');
    });
  }

  /* 统一入口：桌面版弹系统选择框拿真实路径，网页版走 File System Access */
  function chooseFolder() {
    if (DESK) {
      return DESK.pickFolder().then(function (pick) {
        if (!pick) return null;
        return DESK.setLastDir(pick.path).then(function () {
          return deskDirHandle(pick.path, pick.name);
        });
      });
    }
    return window.showDirectoryPicker({ id: 'c51lab', mode: 'readwrite', startIn: 'documents' });
  }

  function openFolder() {
    if (!FS.supported) {
      var inFrame = false;
      try { inFrame = window.self !== window.top; } catch (e) { inFrame = true; }
      log('这个环境不允许直接读写本地文件夹（需要 Edge / Chrome，而且不能在预览面板的 iframe 里）。'
        + (inFrame ? '请把 HTML 文件用 Edge 或 Chrome 直接打开再用；' : '')
        + '也可以用「导入」把文件拷进来，改完再「导出 zip」。', 'err');
      return;
    }
    if (FS.busy) return;
    if (FS.pending) { requestReconnect(); return; }
    chooseFolder().then(function (dir) {
      if (!dir) return null;
      return attachDir(dir);
    }).catch(function (e) {
      if (e && e.name === 'AbortError') return;
      var msg = e && e.message ? e.message : String(e);
      if ((e && e.name === 'SecurityError') || /cross origin|not allowed|permission/i.test(msg)) {
        msg += '（预览面板通常禁止弹出选择框，请用 Edge / Chrome 直接打开这个 HTML 文件再试）';
      }
      log('打开文件夹失败：' + msg, 'err');
    });
  }

  function requestReconnect() {
    var h = FS.pending;
    if (!h) { openFolder(); return; }
    h.requestPermission({ mode: 'readwrite' }).then(function (perm) {
      if (perm === 'granted') { FS.pending = null; return attachDir(h); }
      log('没有拿到读写权限，可以再点一次「重新连接」。', 'err');
    }).catch(function (e) {
      log('重新连接失败：' + (e && e.message ? e.message : e), 'err');
    });
  }

  function restoreDir() {
    /* 启动时自动接上上次的磁盘文件夹：有完整权限就直接读，否则留一个「重新连接」入口。
       想彻底不挂任何文件夹，点工程树底部的「断开」回到浏览器内工程。 */
    if (!FS.supported) { updateFsUi(); return Promise.resolve(); }
    if (DESK) {
      /* 桌面版：记住的是路径，直接读，不需要点「重新连接」 */
      return DESK.getLastDir().then(function (dir) {
        if (!dir) { updateFsUi(); return; }
        return attachDir(deskDirHandle(dir, deskBase(dir)));
      }).catch(function (e) {
        updateFsUi();
        log('上次的工程文件夹没读到：' + (e && e.message ? e.message : e), 'dim');
      });
    }
    return idbGet(FS_DB_KEY).then(function (h) {
      if (!h) { updateFsUi(); return; }
      return h.queryPermission({ mode: 'readwrite' }).then(function (perm) {
        if (perm === 'granted') return attachDir(h);
        FS.pending = h;
        updateFsUi();
        log('上次打开的文件夹「' + h.name + '」还在，点左上角「重新连接 ' + h.name + '」继续编辑磁盘文件。', 'dim');
      });
    }).catch(function () { updateFsUi(); });
  }

  /* ---------------- 磁盘：写 ---------------- */
  function resolveDir(parts, create) {
    var p = Promise.resolve(FS.root);
    parts.forEach(function (seg) {
      p = p.then(function (h) { return h.getDirectoryHandle(seg, { create: !!create }); });
    });
    return p;
  }
  function writeHandle(handle, content, f) {
    var bytes;
    try {
      bytes = f
        ? ENC.encode(String(content == null ? '' : content), f.encoding, { bom: f.bom, eol: f.eol })
        : new TextEncoder().encode(String(content == null ? '' : content));
    } catch (e) {
      return Promise.reject(e);
    }
    return handle.createWritable().then(function (w) {
      return w.write(bytes).then(function () { return w.close(); });
    });
  }
  function saveAll() {
    if (!project.fs) { log('当前是浏览器内工程，改动自动存在本机，不需要写盘。', 'dim'); return Promise.resolve(); }
    var list = project.files.filter(function (f) { return f.dirty; });
    if (!list.length) { log('没有需要保存的改动。', 'dim'); return Promise.resolve(); }
    var ok = 0, fail = [];
    var chain = Promise.resolve();
    list.forEach(function (f) {
      chain = chain.then(function () {
        var cur = f.path === project.active ? codeEl.value : f.content;
        f.content = cur;
        if (!f.handle) { fail.push(f.path + '（无磁盘句柄）'); return; }
        return writeHandle(f.handle, cur, f).then(function () {
          f.dirty = false;
          if (f.uncertain) {
            f.uncertain = false;
            delete f.rawBase64;
            delete f.rawText;
            delete f._rawText;
          }
          ok++;
        }).catch(function (e) {
          fail.push(f.path + (e && e.message ? '（' + e.message + '）' : ''));
        });
      });
    });
    return chain.then(function () {
      renderTabs();
      renderTree();
      updateFsUi();
      syncEncodingUi();
      if (ok) log('已保存 ' + ok + ' 个文件到磁盘。', 'ok');
      if (fail.length) log('这些没写成功：' + fail.join('、'), 'err');
    });
  }

  /* ---------------- 增删改：磁盘模式会同步到磁盘 ---------------- */
  function addFolders(path) {
    var parts = String(path).split('/');
    parts.pop();
    var acc = '';
    parts.forEach(function (p) {
      acc = joinPath(acc, p);
      if (project.folders.indexOf(acc) < 0) project.folders.push(acc);
    });
  }
  function uniquePath(path) {
    if (!fileOf(path)) return path;
    var m = /^(.*?)(\.[^.]+)?$/.exec(path);
    for (var n = 2; n < 200; n++) {
      var p = m[1] + n + (m[2] || '');
      if (!fileOf(p)) return p;
    }
    return path + Date.now();
  }
  function templateFor(path) {
    if (/\.h$/i.test(path)) {
      var g = baseName(path).replace(/[^A-Za-z0-9]/g, '_').toUpperCase();
      return '#ifndef ' + g + '\n#define ' + g + '\n\n/* 这里放函数声明、宏、引脚定义 */\n\n#endif\n';
    }
    return '#include <REGX52.H>\n\n\n';
  }
  function expand(path) {
    var d = dirName(path);
    while (d) {
      collapsed[d] = false;
      d = dirName(d);
    }
  }

  function isAsciiText(text) {
    return !/[^\x00-\x7F]/.test(String(text == null ? '' : text));
  }

  function dominantProjectEncoding(files) {
    var byEnc = {}, order = [];
    (files || []).forEach(function (f) {
      if (!f) return;
      /* 纯 ASCII 文件本身无法判断编码，不参与“工程编码”统计；
         BOM 是明确信号，即使正文只有 ASCII 也计入。 */
      if (isAsciiText(f.content) && !f.bom) return;
      var enc = ENC.normalizeEncoding(f.encoding || 'UTF-8');
      var bom = ENC.normalizeBom(enc, f.bom);
      var key = ENC.label(enc, bom);
      if (!byEnc[key]) order.push(key);
      byEnc[key] = (byEnc[key] || 0) + 1;
    });
    var best = '', bestCount = 0;
    order.forEach(function (key) {
      if (byEnc[key] > bestCount) { best = key; bestCount = byEnc[key]; }
    });
    if (!best) return null;
    return {
      encoding: best.replace(/\+BOM$/i, ''),
      bom: /\+BOM$/i.test(best)
    };
  }

  /* 旧 ANSI 工程里常有只写了英文的 .c/.h；这些文件从字节上无法区分，
     让它们跟随工程里真正带中文的文件，避免一加注释就变成 UTF-8。 */
  function adoptAsciiEncoding(files, targets) {
    var best = dominantProjectEncoding(files);
    if (!best) return;
    (targets || []).forEach(function (f) {
      if (!f || f.rawBase64) return;
      if (!isAsciiText(f.content) || f.bom) return;
      f.encoding = best.encoding;
      f.bom = best.bom;
    });
  }

  function preferredEncoding() {
    var byEnc = {}, byEol = {};
    (project.files || []).forEach(function (f) {
      var enc = ENC.normalizeEncoding(f.encoding || 'UTF-8');
      var bom = ENC.normalizeBom(enc, f.bom);
      var key = ENC.label(enc, bom);
      byEnc[key] = (byEnc[key] || 0) + 1;
      var eol = f.eol === 'crlf' || f.eol === 'cr' ? f.eol : 'lf';
      byEol[eol] = (byEol[eol] || 0) + 1;
    });
    var bestEnc = 'UTF-8', bestCount = 0;
    Object.keys(byEnc).forEach(function (key) {
      if (byEnc[key] > bestCount) { bestEnc = key; bestCount = byEnc[key]; }
    });
    var bestEol = 'lf', bestEolCount = 0;
    Object.keys(byEol).forEach(function (key) {
      if (byEol[key] > bestEolCount) { bestEol = key; bestEolCount = byEol[key]; }
    });
    var bom = /\+BOM$/i.test(bestEnc);
    var enc = bestEnc.replace(/\+BOM$/i, '');
    return { encoding: enc, bom: bom, eol: bestEol };
  }

  function createFile(rawPath, groupName, content) {
    var path = normPath(rawPath);
    if (!path) return;
    if (fileOf(path)) { log('已经有同名文件：' + path, 'err'); return; }
    content = content == null ? templateFor(path) : content;
    var pref = preferredEncoding();
    var rec = makeFileRecord(path, content, {
      encoding: pref.encoding, bom: pref.bom, eol: pref.eol
    });
    if (project.fs) {
      var parts = path.split('/');
      var name = parts.pop();
      resolveDir(parts, true).then(function (dir) {
        return dir.getFileHandle(name, { create: true });
      }).then(function (fh) {
        return writeHandle(fh, content, rec).then(function () {
          rec.handle = fh;
          project.files.push(rec);
          addToGroup(path, groupName || project.groups[0].name);
          addFolders(path);
          expand(path);
          openFile(path);
          build();
          updateFsUi();
          log('已在磁盘上创建 ' + FS.name + '/' + path, 'ok');
        });
      }).catch(function (e) {
        log('创建失败：' + (e && e.message ? e.message : e), 'err');
      });
      return;
    }
    project.files.push(rec);
    addToGroup(path, groupName || project.groups[0].name);
    addFolders(path);
    expand(path);
    openFile(path);
    saveProject();
    build();
    updateFsUi();
    log('已新建 ' + path, 'ok');
  }

  function createFolder(rawPath, groupName) {
    var path = normPath(rawPath);
    if (!path) return;
    if (project.folders.indexOf(path) < 0) project.folders.push(path);
    if (!project.folderGroup) project.folderGroup = {};
    project.folderGroup[path] = groupName || (project.groups[0] && project.groups[0].name) || GROUP_DEFAULT;
    addFolders(path + '/x');
    collapsed[path] = false;
    renderTree();
    if (project.fs) {
      var parts = path.split('/');
      resolveDir(parts, true).then(function () {
        log('已在磁盘上创建目录 ' + path + '/', 'ok');
        renderTree();
      }).catch(function (e) {
        log('创建目录失败：' + (e && e.message ? e.message : e), 'err');
      });
      return;
    }
    saveProject();
    log('已新建文件夹 ' + path + '/', 'ok');
  }

  function createGroup() {
    var name = uniqueGroupName('Source Group');
    project.groups.push({ name: name, files: [] });
    collapsed['g:' + name] = false;
    saveProject();
    renderTree();
    log('已新建分组「' + name + '」', 'ok');
  }

  function renameGroup(oldName) {
    askModal('重命名分组', { msg: '只改显示名，不影响文件路径', value: oldName, ok: '改名' })
      .then(function (v) {
        var name = String(v == null ? '' : v).trim();
        if (!name || name === oldName) return;
        var dup = project.groups.some(function (g) { return g.name === name; });
        if (dup) { log('已经有同名分组：' + name, 'err'); return; }
        project.groups.forEach(function (g) { if (g.name === oldName) g.name = name; });
        if ('g:' + oldName in collapsed) {
          collapsed['g:' + name] = collapsed['g:' + oldName];
          delete collapsed['g:' + oldName];
        }
        saveProject();
        renderTree();
      });
  }

  function removeGroup(name) {
    if (project.groups.length <= 1) { log('至少要留一个分组', 'err'); return; }
    var idx = -1;
    project.groups.forEach(function (g, i) { if (g.name === name) idx = i; });
    if (idx < 0) return;
    var g = project.groups[idx];
    var target = project.groups[idx === 0 ? 1 : 0];
    askModal('删除分组', {
      msg: '删掉分组「' + name + '」？组里的 ' + g.files.length + ' 个文件会移到「'
        + target.name + '」，文件本身不会删除。',
      input: false, ok: '删除'
    }).then(function (yes) {
      if (!yes) return;
      g.files.forEach(function (p) { if (target.files.indexOf(p) < 0) target.files.push(p); });
      project.groups.splice(idx, 1);
      delete collapsed['g:' + name];
      saveProject();
      renderTree();
      log('已删除分组「' + name + '」', 'dim');
    });
  }

  function detachFile(path, nextActive) {
    project.files = project.files.filter(function (f) { return f.path !== path; });
    project.open = project.open.filter(function (p) { return p !== path; });
    removeFromGroups(path);
    delete collapsed[path];
    if (project.active === path) {
      project.active = '';
      if (nextActive) openFile(nextActive);
      else {
        var nx = project.open[0];
        if (nx) openFile(nx);
        else { codeEl.value = ''; refreshGutter(); paintCode(); }
      }
    }
    renderTabs();
    renderTree();
  }

  function removeFile(path) {
    askModal('删除文件', {
      msg: (project.fs ? '会把磁盘上的 ' : '把 ') + path + ' 删掉？这个操作不能撤销。',
      input: false, ok: '删除'
    }).then(function (yes) {
      if (!yes) return;
      var go = function () {
        detachFile(path);
        updateFsUi();
        build();
        log('已删除 ' + path, 'dim');
      };
      if (project.fs) {
        resolveDir(dirName(path).split('/').filter(Boolean), false)
          .then(function (dir) { return dir.removeEntry(baseName(path)); })
          .then(go)
          .catch(function (e) { log('删除失败：' + (e && e.message ? e.message : e), 'err'); });
        return;
      }
      go();
      saveProject();
    });
  }

  function removeFolder(path) {
    var inside = project.files.filter(function (f) { return f.path.indexOf(path + '/') === 0; });
    askModal('删除文件夹', {
      msg: '删除 ' + path + '/ 以及里面的 ' + inside.length + ' 个文件？' + (project.fs ? '磁盘上的目录也会被删除。' : ''),
      input: false, ok: '删除'
    }).then(function (yes) {
      if (!yes) return;
      var go = function () {
        project.files = project.files.filter(function (f) { return f.path.indexOf(path + '/') !== 0; });
        project.folders = project.folders.filter(function (f) { return f !== path && f.indexOf(path + '/') !== 0; });
        if (project.folderGroup) Object.keys(project.folderGroup).forEach(function (k) {
          if (k === path || k.indexOf(path + '/') === 0) delete project.folderGroup[k];
        });
        project.groups.forEach(function (g) {
          g.files = g.files.filter(function (p) { return p.indexOf(path + '/') !== 0; });
        });
        Object.keys(collapsed).forEach(function (k) {
          var raw = k.indexOf('d:') === 0 ? k.slice(2) : k;
          if (raw === path || raw.indexOf(path + '/') === 0) delete collapsed[k];
        });
        project.open = project.open.filter(function (p) {
          return project.files.some(function (f) { return f.path === p; });
        });
        if (!project.files.some(function (f) { return f.path === project.active; })) {
          var nx = project.open[0] || (project.files[0] && project.files[0].path);
          project.active = '';
          if (nx) openFile(nx);
          else { codeEl.value = ''; refreshGutter(); paintCode(); }
        }
        renderTabs();
        renderTree();
        updateFsUi();
        build();
        log('已删除文件夹 ' + path + '/', 'dim');
      };
      if (project.fs) {
        resolveDir(dirName(path).split('/').filter(Boolean), false)
          .then(function (dir) { return dir.removeEntry(baseName(path), { recursive: true }); })
          .then(go)
          .catch(function (e) { log('删除失败：' + (e && e.message ? e.message : e), 'err'); });
        return;
      }
      go();
      saveProject();
    });
  }

  function moveFileRecord(oldPath, newPath) {
    var f = fileOf(oldPath);
    if (!f) return;
    f.path = newPath;
    project.open = project.open.map(function (p) { return p === oldPath ? newPath : p; });
    if (project.active === oldPath) project.active = newPath;
    Object.keys(collapsed).forEach(function (k) {
      if (k === oldPath) { collapsed[newPath] = collapsed[k]; delete collapsed[k]; }
    });
    renameInGroups(oldPath, newPath);
    addFolders(newPath);
    expand(newPath);
  }

  function renameFile(path) {
    askModal('重命名文件', { msg: '可以顺便改目录，例如 driver/led.c', value: path, ok: '改名' })
      .then(function (v) {
        var np = normPath(v);
        if (!np || np === path) return;
        if (hasUnsafeSeg(np)) { log('名字里不能有 . 或 .. 段', 'err'); return; }
        if (fileOf(np)) { log('已经有同名文件：' + np, 'err'); return; }
        var f = fileOf(path);
        if (!f) return;
        if (project.fs && f.handle) {
          var content = f.path === project.active ? codeEl.value : f.content;
          var parts = np.split('/');
          var name = parts.pop();
          resolveDir(parts, true).then(function (dir) {
            return dir.getFileHandle(name, { create: true });
          }).then(function (fh) {
            return writeHandle(fh, content, f).then(function () {
              return resolveDir(dirName(path).split('/').filter(Boolean), false)
                .then(function (dir) { return dir.removeEntry(baseName(path)); });
            }).then(function () {
              f.handle = fh;
              f.content = ENC.normalizeNewlines(content);
              f.dirty = false;
              moveFileRecord(path, np);
              openFile(np);
              build();
              updateFsUi();
              log('已改名为 ' + np + '（磁盘同步）', 'ok');
            });
          }).catch(function (e) {
            log('改名失败：' + (e && e.message ? e.message : e), 'err');
          });
          return;
        }
        f.content = f.path === project.active ? codeEl.value : f.content;
        moveFileRecord(path, np);
        openFile(np);
        saveProject();
        build();
        updateFsUi();
      });
  }

  function renameFolder(path) {
    askModal('重命名文件夹', { msg: '里面的文件会一起改名', value: path, ok: '改名' })
      .then(function (v) {
        var np = normPath(v);
        if (!np || np === path) return;
        if (hasUnsafeSeg(np)) { log('名字里不能有 . 或 .. 段', 'err'); return; }
        var inside = project.files.filter(function (f) { return f.path.indexOf(path + '/') === 0; });
        var remap = function (p) { return p.indexOf(path + '/') === 0 ? np + p.slice(path.length) : p; };
        var apply = function () {
          project.files.forEach(function (f) { f.path = remap(f.path); });
          project.folders = project.folders.map(function (fd) {
            return fd === path ? np : (fd.indexOf(path + '/') === 0 ? np + fd.slice(path.length) : fd);
          });
          if (project.folderGroup) {
            var nextGroup = {};
            Object.keys(project.folderGroup).forEach(function (k) {
              var nk = k === path ? np : (k.indexOf(path + '/') === 0 ? np + k.slice(path.length) : k);
              nextGroup[nk] = project.folderGroup[k];
            });
            project.folderGroup = nextGroup;
          }
          project.open = project.open.map(remap);
          if (project.active.indexOf(path + '/') === 0) project.active = remap(project.active);
          var nextCollapsed = {};
          Object.keys(collapsed).forEach(function (k) {
            var pre = k.indexOf('d:') === 0 ? 'd:' : '';
            var raw = pre ? k.slice(2) : k;
            var nk = raw === path ? np : (raw.indexOf(path + '/') === 0 ? np + raw.slice(path.length) : raw);
            nextCollapsed[pre + nk] = collapsed[k];
          });
          collapsed = nextCollapsed;
          addFolders(np + '/x');
          renderTabs();
          renderTree();
          updateFsUi();
          build();
          log('已改名为 ' + np + '/', 'ok');
        };
        if (project.fs && inside.length >= 0) {
          var chain = Promise.resolve();
          var moved = [];
          inside.forEach(function (f) {
            chain = chain.then(function () {
              var target = remap(f.path);
              var parts = target.split('/');
              var name = parts.pop();
              return resolveDir(parts, true).then(function (dir) {
                return dir.getFileHandle(name, { create: true });
              }).then(function (fh) {
                return writeHandle(fh, f.path === project.active ? codeEl.value : f.content, f).then(function () {
                  f.handle = fh;
                  f.dirty = false;
                  moved.push(f);
                });
              });
            });
          });
          chain.then(function () {
            return resolveDir(dirName(path).split('/').filter(Boolean), false)
              .then(function (dir) { return dir.removeEntry(baseName(path), { recursive: true }); });
          }).then(apply).catch(function (e) {
            log('文件夹改名失败：' + (e && e.message ? e.message : e), 'err');
          });
          return;
        }
        apply();
        saveProject();
      });
  }

  /* ---------------- 导入 / 导出 ---------------- */
  function importHandles(handles) {
    if (!handles || !handles.length) return;
    var added = [], recs = [], notes = [];
    var chain = Promise.resolve();
    handles.forEach(function (h) {
      chain = chain.then(function () {
        return h.getFile().then(function (file) {
          return readFileBytes(file).then(function (buf) {
            var name = String(h.name || file.name || 'file.c');
            if (!TEXT_EXT.test(name)) return;
            var path = uniquePath(normPath(name));
            var info = decodeBuffer(buf);
            var rec = makeFileRecord(path, info.text, {
              handle: h, encoding: info.encoding, bom: info.bom, eol: info.eol,
              uncertain: info.uncertain,
              rawBytes: buf,
              rawBase64: info.uncertain ? persistableRawBase64(buf) : ''
            });
            project.files.push(rec);
            added.push(path);
            recs.push(rec);
            notes.push(encodingOf(rec));
            if (info.uncertain) log('「' + path + '」编码无法完全确定，已按 UTF-8 打开。'
              + '状态栏标成「不确定」，可以点 ↻ 按指定编码重新读取。', 'dim');
          });
        });
      });
    });
    chain.then(function () {
      if (!added.length) { log('没有可导入的文本文件（支持 .c .h .inc .s .asm .txt 等）。', 'err'); return; }
      adoptAsciiEncoding(project.files, recs);
      notes = recs.map(encodingOf);
      added.forEach(function (p) { addToGroup(p, project.groups[0].name); });
      added.forEach(addFolders);
      expand(added[0]);
      openFile(added[0]);
      renderTabs();
      renderTree();
      build();
      updateFsUi();
      saveProject();
      var special = notes.filter(function (x) { return x !== 'UTF-8'; });
      log('已导入 ' + added.length + ' 个文件：' + added.join('、')
        + (special.length ? '；编码：' + special.join('、') : '')
        + (project.fs ? '（保存会写回原文件）' : ''), 'ok');
    });
  }

  function importFiles(list) {
    var arr = [];
    for (var i = 0; i < (list ? list.length : 0); i++) arr.push(list[i]);
    if (!arr.length) return;
    var done = 0, added = [], recs = [], notes = [];
    function after() {
      if (!added.length) { log('没有读取到任何文件。', 'err'); return; }
      adoptAsciiEncoding(project.files, recs);
      notes = recs.map(encodingOf);
      added.forEach(function (p) { addToGroup(p, project.groups[0].name); });
      added.forEach(addFolders);
      expand(added[0]);
      openFile(added[0]);
      renderTabs();
      renderTree();
      build();
      updateFsUi();
      saveProject();
      var special = notes.filter(function (x) { return x !== 'UTF-8'; });
      log('已导入 ' + added.length + ' 个文件：' + added.join('、')
        + (special.length ? '；编码：' + special.join('、') : '')
        + (project.fs ? '（这些是拷贝，保存只会写进内存副本）' : ''), 'ok');
    }
    arr.forEach(function (f) {
      var rd = new FileReader();
      rd.onload = function () {
        var name = String(f.name || 'file.c').replace(/[\\/]/g, '_');
        if (!TEXT_EXT.test(name)) { if (++done === arr.length) after(); return; }
        var path = uniquePath(normPath(name));
        var info = decodeBuffer(new Uint8Array(rd.result));
        var bytes = new Uint8Array(rd.result);
        var rec = makeFileRecord(path, info.text, {
          encoding: info.encoding, bom: info.bom, eol: info.eol, dirty: !!project.fs,
          uncertain: info.uncertain,
          rawBytes: bytes,
          rawBase64: info.uncertain ? persistableRawBase64(bytes) : ''
        });
        project.files.push(rec);
        added.push(path);
        recs.push(rec);
        notes.push(encodingOf(rec));
        if (info.uncertain) log('「' + path + '」编码无法完全确定，已按 UTF-8 打开；'
          + '状态栏标成「不确定」，可以点 ↻ 按指定编码重新读取。', 'dim');
        if (++done === arr.length) after();
      };
      rd.onerror = function () { if (++done === arr.length) after(); };
      rd.readAsArrayBuffer(f);
    });
  }

  function pickImport() {
    if (FS.supported && window.showOpenFilePicker) {
      window.showOpenFilePicker({
        multiple: true,
        types: [{
          description: 'C 源文件',
          accept: { 'text/plain': ['.c', '.h', '.inc', '.s', '.asm', '.txt'] }
        }]
      }).then(function (hs) { return importHandles(hs); })
        .catch(function (e) {
          if (e && e.name === 'AbortError') return;
          log('选择文件失败：' + (e && e.message ? e.message : e), 'err');
        });
      return;
    }
    var inp = $('file-input');
    if (inp) inp.click();
  }

  var CRC_TABLE = null;
  function crc32(bytes) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Int32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        CRC_TABLE[n] = c;
      }
    }
    var crc = -1;
    for (var i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xFF];
    return (crc ^ -1) >>> 0;
  }
  /* 只用「存储」方式的 zip：几十行就能生成，解压工具和各路 IDE 都能读 */
  function zipBlob(entries) {
    var enc = new TextEncoder();
    var d = new Date();
    var dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    var dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    var parts = [], central = [], offset = 0;
    entries.forEach(function (e) {
      var name = enc.encode(e.name);
      var data = e.bytes || ENC.encode(e.content, e.encoding || 'UTF-8', { bom: e.bom, eol: e.eol });
      var crc = crc32(data);
      var lh = new Uint8Array(30 + name.length);
      var dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 0x0800, true);
      dv.setUint16(10, dosTime, true);
      dv.setUint16(12, dosDate, true);
      dv.setUint32(14, crc, true);
      dv.setUint32(18, data.length, true);
      dv.setUint32(22, data.length, true);
      dv.setUint16(26, name.length, true);
      lh.set(name, 30);
      parts.push(lh, data);
      central.push({ name: name, crc: crc, size: data.length, offset: offset });
      offset += lh.length + data.length;
    });
    var cd = [], cdLen = 0;
    central.forEach(function (c) {
      var h = new Uint8Array(46 + c.name.length);
      var dv = new DataView(h.buffer);
      dv.setUint32(0, 0x02014b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 20, true);
      dv.setUint16(8, 0x0800, true);
      dv.setUint16(12, dosTime, true);
      dv.setUint16(14, dosDate, true);
      dv.setUint32(16, c.crc, true);
      dv.setUint32(20, c.size, true);
      dv.setUint32(24, c.size, true);
      dv.setUint16(28, c.name.length, true);
      dv.setUint32(42, c.offset, true);
      h.set(c.name, 46);
      cd.push(h);
      cdLen += h.length;
    });
    var end = new Uint8Array(22);
    var edv = new DataView(end.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(8, central.length, true);
    edv.setUint16(10, central.length, true);
    edv.setUint32(12, cdLen, true);
    edv.setUint32(16, offset, true);
    return new Blob(parts.concat(cd, [end]), { type: 'application/zip' });
  }
  function exportZip() {
    try {
      var entries = project.files.map(function (f) {
        var text = f.path === project.active ? codeEl.value : f.content;
        return {
          name: f.path,
          content: text,
          bytes: rawForExport(f, text),
          encoding: f.encoding,
          bom: f.bom,
          eol: f.eol
        };
      });
      if (!entries.length) { log('工程是空的，没有可导出的文件。', 'err'); return; }
      var blob = zipBlob(entries);
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = String(project.name || 'project').replace(/[\\/:*?"<>|]/g, '_') + '.zip';
      if (document.body) document.body.appendChild(a);
      a.click();
      if (document.body && a.parentNode) document.body.removeChild(a);
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 5000);
      log('已导出 ' + entries.length + ' 个源码文件（zip，不含工程文件；要 .uvproj 工程或 SDCC 工程请用「导出 C51 工程（.uvproj）」或「导出 SDCC 工程」）。', 'ok');
    } catch (e) {
      log('导出失败：' + (e && e.message ? e.message : e), 'err');
    }
  }

  /* ---------------- C51（.uvproj）/ SDCC 工程包 ----------------
     生成的是可打开的工程骨架，不是把浏览器解释器伪装成编译器：
     C51 包带 .uvproj 和导入说明；SDCC 包带 Makefile 和 REGX52 兼容头。
     真板烧录仍由各家 IDE + 下载工具完成，本工具不假装能烧。 */
  function exportToolchain(kind) {
    var builder = window.C51ToolchainExport;
    if (!builder || typeof builder.build !== 'function') {
      log('导出模块没有加载，请重新构建页面后再试。', 'err');
      return;
    }
    try {
      var snapshot = {
        name: project.name || 'project',
        chipId: normalizeChipId(project.chipId),
        chipName: currentChip().name,
        files: project.files.map(function (f) {
          var text = f.path === project.active ? codeEl.value : f.content;
          return {
            path: f.path,
            content: text,
            encoding: f.encoding,
            bom: f.bom,
            eol: f.eol
          };
        }),
        groups: project.groups.map(function (g) {
          return { name: g.name, files: g.files.slice() };
        })
      };
      var built = builder.build(snapshot, kind);
      var entries = [];
      built.sources.forEach(function (f) {
        entries.push({
          name: built.base + '/' + f.path,
          content: f.content,
          bytes: rawForExport(f.record, f.content),
          encoding: f.record.encoding,
          bom: f.record.bom,
          eol: f.record.eol
        });
      });
      built.generated.forEach(function (f) {
        entries.push({ name: built.base + '/' + f.name, content: f.content });
      });
      var blob = zipBlob(entries);
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = built.base + '-' + (kind === 'keil' ? 'C51' : 'SDCC') + '.zip';
      if (document.body) document.body.appendChild(a);
      a.click();
      if (document.body && a.parentNode) document.body.removeChild(a);
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 5000);
      if (kind === 'keil') {
        var keilDetail = built.chip.id === 'stc89c52rc'
          ? '默认器件 AT89C52，若目标是 STC89C52RC 请在目标 IDE 里改器件；不含烧录器'
          : '目标器件 ' + built.chip.name + '；注册文件 ' + built.chip.registerFile
            + (built.chip.c51Header
              ? '，包内自带 ' + built.chip.registerFile + ' 与 REGX52.H 垫片，Include Paths 已指向包内 include'
              : (built.chip.compatHeader ? '，包内 REGX52.H 为兼容垫片' : ''))
            + (built.chip.c51Header
              ? '；不含烧录器'
              : '；需目标 IDE 的器件支持包，C318 时把芯片头文件目录加入 Include Paths；不含烧录器');
        log('已导出 C51 工程（.uvproj）：' + a.download + '（' + built.sources.length
          + ' 个源码文件；' + keilDetail + '）。', 'ok');
      } else {
        log('已导出 SDCC 工程：' + a.download + '（' + built.sources.length
          + ' 个源码文件；目标芯片 ' + built.chip.name + '；已自动转换 C51 关键字并附带芯片头'
          + (built.chip.id === 'stc15f2k60s2' ? '（含 sfr16 与扩展 RAM 宏）' : '')
          + '；不含烧录器）。', 'ok');
      }
    } catch (e) {
      log('导出 ' + (kind === 'keil' ? 'C51' : 'SDCC') + ' 工程失败：' + (e && e.message ? e.message : e), 'err');
    }
  }

  function confirmExportToolchain(kind) {
    var isKeil = kind === 'keil';
    var chip = currentChip();
    var profile = chip;
    try {
      if (window.C51ToolchainExport && window.C51ToolchainExport.chipProfile) {
        profile = window.C51ToolchainExport.chipProfile(chip.id) || chip;
      }
    } catch (e) { profile = chip; }
    var isStc = chip.id !== 'stc89c52rc';
    var compatNote = profile.compatHeader
      ? (profile.c51Header
        ? '，包内自带 ' + profile.registerFile + ' 与 REGX52.H 垫片，Include Paths 已指向 include'
        : '，包内带 REGX52.H 兼容垫片')
      : '';
    var chipNote = isStc
      ? '工程会按 ' + chip.name + ' 生成器件；需要目标 IDE 的器件支持包'
        + compatNote
        + (profile.c51Header ? '。' : '。若编译报 C318，把芯片头文件目录加入 Include Paths。')
      : '默认器件 AT89C52，若目标是 STC89C52RC 需要在目标 IDE 里改器件。';
    askModal(isKeil ? '导出 C51 工程（.uvproj）' : '导出 SDCC 工程', {
      msg: isKeil
        ? '把当前工程 ' + project.files.length + ' 个文件导出为 C51 工程 zip，含 .uvproj、源码和导入说明。'
          + chipNote + '不包含烧录器。继续？'
        : '把当前工程 ' + project.files.length + ' 个文件导出为 SDCC 工程 zip，含 Makefile、兼容头、芯片头和源码。'
          + '目标芯片 ' + chip.name + '；导出时会自动把 sfr / sbit / interrupt / sfr16 等 C51 写法转成 SDCC 关键字'
          + (chip.id === 'stc15f2k60s2' ? '，并带入扩展 RAM 宏' : '')
          + '。继续？',
      input: false,
      ok: '导出'
    }).then(function (yes) { if (yes) exportToolchain(kind); });
  }

  /* ---------------- 工程文件（JSON）：存下来、换台电脑再打开 ---------------- */
  function projectData() {
    var cur = fileOf(project.active);
    if (cur) cur.content = codeEl.value;
    return {
      format: 'c51lab-project',
      version: 1,
      savedAt: new Date().toISOString(),
      name: project.name || '工程',
      chipId: normalizeChipId(project.chipId),
      boardId: project.boardId || '51lab',
      files: project.files.map(function (f) {
        var rec = {
          path: f.path,
          content: String(f.content == null ? '' : f.content),
          encoding: f.encoding,
          bom: !!f.bom,
          eol: f.eol
        };
        if (f.uncertain) {
          rec.uncertain = true;
          if (f.rawText) rec.rawText = f.rawText;
          if (f.rawBase64) rec.rawBase64 = f.rawBase64;
        }
        return rec;
      }),
      folders: (project.folders || []).slice(),
      folderGroup: (project.folderGroup && typeof project.folderGroup === 'object'
        && !Array.isArray(project.folderGroup)) ? project.folderGroup : {},
      groups: project.groups.map(function (g) { return { name: g.name, files: g.files.slice() }; }),
      open: project.open.slice(),
      active: project.active
    };
  }

  function exportProjectFile() {
    var data = projectData();
    var fileName = String(project.name || 'project').replace(/[\\/:*?"<>|]/g, '_') + '.c51proj.json';
    if (window.c51Desktop && window.c51Desktop.saveProjectFile) {
      log('正在选择工程保存位置…', 'dim');
      window.c51Desktop.saveProjectFile({
        name: project.name,
        text: JSON.stringify(data, null, 2)
      }).then(function (res) {
        if (!res || res.canceled) return;
        if (res.error) { log('保存工程失败：' + res.error, 'err'); return; }
        log('已保存工程文件：' + res.filePath + '（' + project.files.length + ' 个文件）', 'ok');
        /* 存完就把徽标换成刚保存的真实文件名 */
        project.fileName = res.filePath ? String(res.filePath).split(/[\\/]/).pop() : fileName;
        syncSourceUi();
        showToast('工程文件已保存');
      }).catch(function (e) {
        log('保存工程失败：' + (e && e.message ? e.message : e), 'err');
      });
      return;
    }
    try {
      var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      if (document.body) document.body.appendChild(a);
      a.click();
      if (document.body && a.parentNode) document.body.removeChild(a);
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 5000);
      log('已保存工程文件：' + a.download + '（' + project.files.length + ' 个文件）', 'ok');
      project.fileName = a.download;
      syncSourceUi();
      showToast('工程文件已下载');
    } catch (e) {
      log('保存工程失败：' + (e && e.message ? e.message : e), 'err');
    }
  }

  /* ---------------- C51 .uvproj / .uvprojx 导入 ----------------
     C51 工程文件只是“路径索引”，不含源码正文。用户选中 .uvproj 后，
     再选一次它所在的目录，按索引里的路径把 .c/.h 读进来，生成浏览器内工程。 */
  function decodeXmlText(s) {
    return String(s || '')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  }

  function normKeilPath(s) {
    return decodeXmlText(s).trim().replace(/\\/g, '/')
      .replace(/^\.\/+/, '').replace(/\/+/g, '/');
  }

  function parseKeilProject(xml) {
    var groups = [], all = [];
    var groupRe = /<Group>([\s\S]*?)<\/Group>/g;
    var gm;
    while ((gm = groupRe.exec(String(xml || '')))) {
      var body = gm[1];
      var name = (body.match(/<GroupName>([\s\S]*?)<\/GroupName>/) || [])[1] || '';
      var paths = [];
      var fileRe = /<FilePath>([\s\S]*?)<\/FilePath>/g;
      var fm;
      while ((fm = fileRe.exec(body))) {
        var p = normKeilPath(fm[1]);
        if (/\.(c|h|inc)$/i.test(p) && paths.indexOf(p) < 0) paths.push(p);
      }
      if (paths.length) {
        groups.push({ name: decodeXmlText(name).trim() || 'Source Group', files: paths });
        paths.forEach(function (p) { if (all.indexOf(p) < 0) all.push(p); });
      }
    }
    /* 少数工程把文件路径放在 Group 外；兜底扫一遍全文件。 */
    if (!all.length) {
      var re = /<FilePath>([\s\S]*?)<\/FilePath>/g, m;
      while ((m = re.exec(String(xml || '')))) {
        var q = normKeilPath(m[1]);
        if (/\.(c|h|inc)$/i.test(q) && all.indexOf(q) < 0) all.push(q);
      }
      if (all.length) groups = [{ name: '导入', files: all.slice() }];
    }
    return { files: all, groups: groups };
  }

  function keilFolders(paths) {
    var out = [];
    (paths || []).forEach(function (p) {
      var parts = p.split('/');
      for (var i = 1; i < parts.length; i++) {
        var fd = parts.slice(0, i).join('/');
        if (fd && out.indexOf(fd) < 0) out.push(fd);
      }
    });
    return out;
  }

  function readKeilFiles(root, paths) {
    var files = [], missing = [];
    var chain = Promise.resolve();
    (paths || []).forEach(function (p) {
      chain = chain.then(function () {
        var parts = p.split('/');
        var dirP = Promise.resolve(root);
        /* 用回调参数而不是 for 里的 var：否则 Promise 链异步执行时，
           所有闭包都会拿到循环结束后的同一个 seg，深层目录会读错。 */
        parts.slice(0, -1).forEach(function (seg) {
          dirP = dirP.then(function (dir) { return dir.getDirectoryHandle(seg); });
        });
        return dirP.then(function (dir) {
          return dir.getFileHandle(parts[parts.length - 1]);
        }).then(function (h) {
          return h.getFile();
        }).then(function (f) {
          return readFileBytes(f).then(function (buf) {
            var info = decodeBuffer(buf);
            var rec = makeFileRecord(p, info.text, {
              encoding: info.encoding, bom: info.bom, eol: info.eol,
              uncertain: info.uncertain,
              rawBytes: buf,
              rawBase64: info.uncertain ? persistableRawBase64(buf) : ''
            });
            rec.size = f.size;
            files.push(rec);
          });
        }).catch(function () { missing.push(p); });
      });
    });
    return chain.then(function () {
      adoptAsciiEncoding(files, files);
      return { files: files, missing: missing };
    });
  }

  /* 一步导入：只让用户选一次文件夹，剩下的自动做——
     先在文件夹里找 .uvprojx / .uvproj（C51 工程），找不到再找 .c51proj.json。 */
  function findProjectFile(dir) {
    var it = dir.values();
    var hits = { uvprojx: [], uvproj: [], json: [] };
    return new Promise(function (resolve) {
      (function step() {
        it.next().then(function (r) {
          if (r.done) {
            var pick = hits.uvprojx[0] || hits.uvproj[0] || hits.json[0];
            resolve(pick || null);
            return;
          }
          var e = r.value;
          if (e.kind === 'file') {
            var n = String(e.name || '');
            if (/\.uvprojx$/i.test(n)) hits.uvprojx.push(e);
            else if (/\.uvproj$/i.test(n)) hits.uvproj.push(e);
            else if (/\.json$/i.test(n)) hits.json.push(e);
          }
          step();
        }).catch(function () { resolve(null); });
      })();
    });
  }

  function importProjectByFolder() {
    if (!FS.supported) {
      log('打开工程需要 Edge / Chrome，并且不要在预览面板的 iframe 里运行。', 'err');
      return;
    }
    chooseFolder().then(function (dir) {
      if (!dir) return null;
      return findProjectFile(dir).then(function (found) {
        if (!found) {
          log('「' + dir.name + '」里没找到 C51 工程文件（project.uvproj / .uvprojx），也没有 .c51proj.json。'
            + '这类工程文件只记录路径，通常和 user、library 这两个文件夹放在同一层。'
            + '如果只是想读写源码，点左上角「打开文件夹」选它就行。', 'err');
          return null;
        }
        log('在「' + dir.name + '」里找到 ' + found.name + '，正在读源码…', 'dim');
        return found.getFile().then(function (f) {
          return readFileBytes(f).then(function (buf) { return decodeBuffer(buf).text; });
        }).then(function (text) {
          if (/\.json$/i.test(found.name)) return importProjectText(text, found.name);
          return importKeilText(text, found.name, dir);
        });
      });
    }).catch(function (e) {
      if (e && e.name === 'AbortError') return;
      log('打开工程失败：' + (e && e.message ? e.message : e), 'err');
    });
  }

  function importProjectText(text, fileName) {
    var data;
    try {
      data = JSON.parse(String(text || ''));
    } catch (e) {
      log('工程文件不是合法的 JSON，已跳过。', 'err');
      return null;
    }
    if (!data || data.format !== 'c51lab-project' || !Array.isArray(data.files) || !data.files.length) {
      log('这不是本工具导出的工程文件。', 'err');
      return null;
    }
    return askModal('打开工程', {
      msg: '会替换当前工程（现在有 ' + project.files.length + ' 个文件），没存过的改动会丢。继续？',
      input: false, ok: '打开'
    }).then(function (yes) {
      if (!yes) return;
      applyProjectData(data, fileName);
    });
  }

  function importKeilText(text, projName, dir) {
    var parsed = parseKeilProject(text);
    if (!parsed.files.length) {
      log('这个 C51 工程里没有找到 .c / .h / .inc 文件。', 'err');
      return null;
    }
    var pickDir = dir ? Promise.resolve(dir) : askModal('选择 C51 工程目录', {
      msg: 'C51 工程只记录文件路径，源码还在磁盘上。请选择 project.uvproj 所在的工程根目录。',
      input: false, ok: '选择文件夹'
    }).then(function (yes) { return yes ? chooseFolder() : null; });
    return pickDir.then(function (d) {
        if (!d) return null;
        return readKeilFiles(d, parsed.files);
      }).then(function (r) {
          if (!r) return null;
          if (!r.files.length) {
            log('没有读到源码。请确认选的是包含 user / library 的工程根目录。', 'err');
            return;
          }
          var data = {
            format: 'c51lab-project',
            name: String(projName || 'C51 工程').replace(/\.uvprojx?$/i, ''),
            files: r.files.map(function (f) {
              return {
                path: f.path, content: f.content,
                encoding: f.encoding, bom: f.bom, eol: f.eol
              };
            }),
            folders: keilFolders(parsed.files),
            folderGroup: {},
            groups: parsed.groups,
            open: [],
            active: ''
          };
          /* 把 user/、library/ 这类顶层目录挂到对应 Source Group，工程树分组更接近原工程。 */
          parsed.groups.forEach(function (g) {
            (g.files || []).forEach(function (p) {
              var top = p.split('/')[0];
              if (top && p.indexOf('/') >= 0 && !data.folderGroup[top]) data.folderGroup[top] = g.name;
            });
          });
          /* main.c 优先打开；其次第一个 .c；再退回第一个文件。 */
          var main = r.files.filter(function (f) { return /(^|\/)main\.c$/i.test(f.path); })[0];
          var firstC = r.files.filter(function (f) { return /\.c$/i.test(f.path); })[0];
          var current = main || firstC || r.files[0];
          data.active = current.path;
          data.open = [current.path].concat(r.files.filter(function (f) {
            return f.path !== current.path;
          }).slice(0, 3).map(function (f) { return f.path; }));
          var msg = '会替换当前工程（现在有 ' + project.files.length + ' 个文件），没存过的改动会丢。继续？';
          if (r.missing.length) msg += '\n另外这些文件没读到：' + r.missing.slice(0, 6).join('、');
          return askModal('导入 C51 工程', { msg: msg, input: false, ok: '导入' }).then(function (yes) {
            if (!yes) return;
            applyProjectData(data, projName);
            var encs = encodingSummary(r.files).filter(function (x) { return x !== 'UTF-8'; });
            log('已导入 C51 工程「' + data.name + '」：' + r.files.length + ' 个文件'
              + (encs.length ? '（编码：' + encs.join('、') + '）' : '')
              + '。导入的是快照，改完不会写回 .uvproj 文件；要写回请用「打开文件夹」。', 'ok');
          });
        });
  }

  function importKeilProject(file) {
    if (!FS.supported) {
      log('C51 工程导入需要 Edge / Chrome，并且不要在预览面板的 iframe 里运行。', 'err');
      return;
    }
    var read = readFileBytes(file).then(function (buf) {
      return decodeBuffer(buf);
    });
    read.then(function (info) {
      if (info.uncertain) log('C51 工程文件编码无法完全确定，已按 UTF-8 读取。', 'dim');
      log('检测到 C51 工程：' + file.name + '（' + ENC.label(info.encoding, info.bom) + '），接下来选择它所在的文件夹。', 'dim');
      return importKeilText(info.text, file.name, null);
    }).catch(function (e) {
      if (e && e.name === 'AbortError') return;
      log('导入 C51 工程失败：' + (e && e.message ? e.message : e), 'err');
    });
  }

  function importProjectFile(file) {
    if (!file) return;
    if (/\.uvprojx?$/i.test(file.name || '')) { importKeilProject(file); return; }
    readFileBytes(file).then(function (buf) {
      var info = decodeBuffer(buf);
      importProjectText(info.text, file.name);
    }).catch(function (e) {
      log('读取工程文件失败：' + (e && e.message ? e.message : e), 'err');
    });
  }

  /* 把工程 JSON 应用到当前工作区：开工程文件、恢复快照共用 */
  function applyProjectData(data, fileName) {
    if (!data || typeof data !== 'object') {
      log('工程数据不是有效对象。', 'err');
      return false;
    }
    var inputFiles = Array.isArray(data.files) ? data.files : [];
    var files = inputFiles.filter(function (f) { return f && f.path; }).map(function (f) {
      return makeFileRecord(normPath(f.path), String(f.content == null ? '' : f.content), {
        encoding: f.encoding,
        bom: f.bom,
        eol: f.eol,
        uncertain: f.uncertain,
        rawBase64: f.rawBase64,
        rawText: f.rawText
      });
    });
    adoptAsciiEncoding(files, files);
    if (!files.length) {
      log('工程里没有可用的文件。', 'err');
      return false;
    }
    var folders = [];
    if (Array.isArray(data.folders)) {
      data.folders.forEach(function (fd) {
        var p = normPath(fd);
        if (p && folders.indexOf(p) < 0) folders.push(p);
      });
    }
    var folderGroup = {};
    if (data.folderGroup && typeof data.folderGroup === 'object'
        && !Array.isArray(data.folderGroup)) {
      Object.keys(data.folderGroup).forEach(function (k) {
        var p = normPath(k);
        if (p) folderGroup[p] = String(data.folderGroup[k]);
      });
    }
    /* 替换工程前先把待写的内容落盘，避免 300ms 的存档定时器把新工程写到旧键 */
    flushSave();
    var baseName = fileName ? (shortFileName(String(fileName)) || String(fileName)) : '';
    project = {
      name: baseName || data.name || '导入的工程',
      /* 真实文件名：打开 .c51proj.json / .uvprojx 时带上，徽标按它显示 */
      fileName: fileName ? String(fileName) : (typeof data.fileName === 'string' ? data.fileName : ''),
      chipId: normalizeChipId(data.chipId),
      boardId: data.boardId || '51lab',
      files: files,
      folders: folders,
      folderGroup: folderGroup,
      groups: Array.isArray(data.groups) ? data.groups : [],
      open: [], active: '', fs: false
    };
    ensureGroups(project);
    var open = Array.isArray(data.open) ? data.open : [];
    project.open = open.filter(function (p) { return !!fileOf(p); });
    if (!project.open.length) project.open = [project.files[0].path];
    project.active = fileOf(data.active) ? data.active : project.open[0];
    histMap = {};
    codeEl.value = fileOf(project.active).content;
    histReset(project.active, codeEl.value);
    loadBp();
    renderTabs();
    renderTree();
    refreshGutter();
    paintCode();
    updateFsUi();
    saveProject();
    build();
    syncBoardChipView();
    log('已打开工程「' + project.name + '」，' + project.files.length
      + ' 个文件，' + project.groups.length + ' 个分组', 'ok');
    return true;
  }

  /* ---------------- 多工程槽位：一份工程一个 key，切换不复制、不丢芯片 ----------------
     槽位列表存 c51lab.slots.v1；工程本体存 c51lab.project.v1.slot.<id>。
     当前工作区仍写 free，槽位只是「书架」，所以旧存档、快照、分享都不受影响。 */
  function slotAll() {
    try {
      var arr = JSON.parse(window.localStorage.getItem(SLOT_KEY) || '[]');
      if (!Array.isArray(arr)) return [];
      return arr.filter(function (s) { return s && typeof s.id === 'string' && s.id; });
    } catch (e) { return []; }
  }
  function slotWrite(arr) {
    try { window.localStorage.setItem(SLOT_KEY, JSON.stringify(arr)); return true; }
    catch (e) { log('槽位列表保存失败：浏览器存储空间不足。', 'err'); return false; }
  }
  function slotTouch() {
    if (!project || !project.slotId) return;
    var arr = slotAll(), meta = null;
    arr.forEach(function (s) { if (s.id === project.slotId) meta = s; });
    if (!meta) { meta = { id: project.slotId }; arr.unshift(meta); }
    meta.name = project.name || '工程';
    meta.chipId = normalizeChipId(project.chipId);
    meta.updatedAt = Date.now();
    slotWrite(arr);
  }
  function slotTime(ts) {
    if (!ts) return '';
    try {
      return new Date(ts).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false });
    } catch (e) { return ''; }
  }
  function slotsOpen() {
    var m = $('dlg-slots');
    if (!m) return;
    var inp = $('slot-name');
    if (inp) {
      inp.value = (project.name && project.name !== '未命名工程')
        ? project.name
        : '工程 ' + (slotAll().length + 1);
    }
    m.classList.add('on');
    try { m.setAttribute('aria-hidden', 'false'); } catch (e) {}
    slotRender();
  }
  function slotsClose() {
    var m = $('dlg-slots');
    if (!m) return;
    m.classList.remove('on');
    try { m.setAttribute('aria-hidden', 'true'); } catch (e) {}
  }
  function slotRender() {
    var host = $('slot-list');
    if (!host) return;
    host.innerHTML = '';
    var arr = slotAll().sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    if (!arr.length) {
      var empty = document.createElement('div');
      empty.className = 'slot-empty';
      empty.textContent = '还没有槽位。把当前工程存进来，之后就能一键切换。';
      host.appendChild(empty);
      return;
    }
    arr.forEach(function (s) {
      var row = document.createElement('div');
      row.className = 'slot-row' + (s.id === project.slotId ? ' on' : '');
      row.setAttribute('data-slot-id', s.id);
      var main = document.createElement('div');
      main.className = 'slot-main';
      var name = document.createElement('b');
      name.textContent = s.name || '工程';
      var meta = document.createElement('span');
      var core;
      try { core = C51.resolveCore(s.chipId); } catch (e) { core = null; }
      meta.textContent = (core ? core.name : (s.chipId || '未知芯片'))
        + (s.updatedAt ? ' · ' + slotTime(s.updatedAt) : '');
      main.appendChild(name);
      main.appendChild(meta);
      row.appendChild(main);
      var acts = document.createElement('div');
      acts.className = 'slot-acts';
      if (s.id === project.slotId) {
        var cur = document.createElement('span');
        cur.className = 'slot-cur';
        cur.textContent = '当前';
        acts.appendChild(cur);
      } else {
        var go = document.createElement('button');
        go.type = 'button';
        go.className = 'slot-btn';
        go.textContent = '切换';
        go.addEventListener('click', function () { slotSwitch(s.id); });
        acts.appendChild(go);
      }
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'slot-btn del';
      del.textContent = '删除';
      del.setAttribute('aria-label', '删除槽位 ' + (s.name || ''));
      del.addEventListener('click', function () { slotDelete(s.id); });
      acts.appendChild(del);
      row.appendChild(acts);
      host.appendChild(row);
    });
  }
  function slotSwitch(id) {
    if (!id || (project && project.slotId === id)) return;
    if (project.fs) { log('磁盘文件夹工程不能切换槽位，先断开文件夹。', 'err'); return; }
    flushSave();
    if (!saveProject()) { log('当前工程保存失败，已取消切换。', 'err'); return; }
    var data = readProject('slot.' + id);
    if (!data) { log('槽位数据读不出来，可能已被清理。', 'err'); slotRender(); return; }
    if (!applyProjectData(data, '')) return;
    project.slotId = id;
    saveProject();
    renderChipSelect();
    slotRender();
    log('已切换到槽位「' + project.name + '」：' + currentChip().name
      + '，' + project.files.length + ' 个文件。', 'ok');
    showToast('已切换工程：' + project.name);
  }
  function slotCreate() {
    if (project.fs) { log('磁盘文件夹工程不能存槽位，先断开文件夹。', 'err'); return; }
    var arr = slotAll();
    if (arr.length >= SLOT_MAX) {
      log('槽位最多 ' + SLOT_MAX + ' 个，先删一个再存。', 'err');
      return;
    }
    var inp = $('slot-name');
    var name = inp ? String(inp.value || '').trim() : '';
    if (!name) name = '工程 ' + (arr.length + 1);
    name = name.slice(0, 40);
    flushSave();
    var id = 's' + Date.now().toString(36);
    var oldName = project.name;
    project.name = name;
    project.slotId = id;
    if (!saveProject()) {
      project.slotId = '';
      project.name = oldName;
      return;
    }
    if (inp) inp.value = '';
    slotRender();
    syncSourceUi();
    log('已把「' + project.name + '」存进新槽位。', 'ok');
    showToast('已存为新槽位：' + name);
  }
  function slotDelete(id) {
    var one = null;
    slotAll().forEach(function (s) { if (s.id === id) one = s; });
    askModal('删除槽位', {
      msg: '「' + (one ? one.name : '这个槽位') + '」的槽位副本会被删除；当前工作区不受影响。',
      input: false, ok: '删除'
    }).then(function (yes) {
      if (!yes) return;
      if (!slotWrite(slotAll().filter(function (s) { return s.id !== id; }))) return;
      try { window.localStorage.removeItem(PROJ_PREFIX + 'slot.' + id); } catch (e) {}
      if (project.slotId === id) project.slotId = '';
      saveProject();
      slotRender();
      log('已删除槽位「' + (one ? one.name : '') + '」。', 'dim');
    });
  }

  /* ---------------- 工程快照：存到 localStorage，随时恢复 ---------------- */
  var SNAP_KEY = 'c51.snapshots';
  function snapAll() {
    try {
      var arr = JSON.parse(localStorage.getItem(SNAP_KEY) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function snapWrite(arr) {
    try { localStorage.setItem(SNAP_KEY, JSON.stringify(arr)); return true; }
    catch (e) { log('快照保存失败：浏览器存储空间不足，可以先删掉几个旧快照。', 'err'); return false; }
  }
  function snapOpen() {
    var m = $('dlg-snap');
    if (!m) return;
    m.classList.add('on');
    m.setAttribute('aria-hidden', 'false');
    snapRender();
  }
  function snapClose() {
    var m = $('dlg-snap');
    if (!m) return;
    m.classList.remove('on');
    m.setAttribute('aria-hidden', 'true');
  }
  function snapRender() {
    var host = $('snap-list');
    if (!host) return;
    var arr = snapAll();
    if (!arr.length) {
      host.innerHTML = '<div class="snap-empty">还没有快照。在上面输入名字，点「保存当前工程」。</div>';
      return;
    }
    host.innerHTML = '';
    arr.forEach(function (s, i) {
      var row = document.createElement('div');
      row.className = 'snap-row';
      var meta = document.createElement('div');
      meta.className = 'snap-meta';
      var nm = document.createElement('span');
      nm.className = 'snap-name';
      nm.textContent = s.name || ('快照 ' + (i + 1));
      var tm = document.createElement('span');
      tm.className = 'snap-time';
      tm.textContent = (s.time || '') + ' · ' + (s.data && s.data.files ? s.data.files.length : 0) + ' 个文件';
      meta.appendChild(nm);
      meta.appendChild(tm);
      var open = document.createElement('button');
      open.type = 'button';
      open.textContent = '恢复';
      open.onclick = function () {
        askModal('恢复快照', {
          msg: '会用快照「' + (s.name || '') + '」替换当前工程，没存过的改动会丢。继续？',
          input: false, ok: '恢复'
        }).then(function (yes) {
          if (!yes) return;
          applyProjectData(s.data);
          snapClose();
        });
      };
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'ghost';
      del.textContent = '删除';
      del.onclick = function () {
        var arr2 = snapAll();
        arr2.splice(i, 1);
        snapWrite(arr2);
        snapRender();
      };
      row.appendChild(meta);
      row.appendChild(open);
      row.appendChild(del);
      host.appendChild(row);
    });
  }
  function snapSave() {
    var input = $('snap-name');
    var name = input && input.value.trim() ? input.value.trim() : (project.name || '工程') + ' 快照';
    var arr = snapAll();
    arr.unshift({
      name: name,
      time: new Date().toLocaleString('zh-CN', { hour12: false }),
      data: projectData()
    });
    if (arr.length > 8) arr.length = 8;
    if (!snapWrite(arr)) return;
    if (input) input.value = '';
    snapRender();
    log('已保存快照「' + name + '」（共 ' + arr.length + ' 个）', 'ok');
  }
  if ($('btn-snap')) $('btn-snap').onclick = snapOpen;
  if ($('snap-save')) $('snap-save').onclick = snapSave;
  if ($('snap-close')) $('snap-close').onclick = snapClose;
  var snapMask = $('dlg-snap');
  if (snapMask) snapMask.addEventListener('click', function (e) { if (e.target === snapMask) snapClose(); });
  if ($('snap-name')) $('snap-name').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); snapSave(); }
  });

  /* ---------------- 工程芯片：下拉 + 切芯确认 ----------------
     工程绑定芯片，不能原地改 chipId。切换前先保存当前工程并写一份快照，
     然后新建空白工程或复制源码到新工程；旧工程留在快照里。 */
  var chipDlgResolve = null;
  function chipSubtitle(core) {
    if (core.isa === 'thumb') {
      return (core.clockHz / 1e6).toFixed(0) + 'MHz · Cortex-M3 · 最小系统板';
    }
    var can1T = !!(core.timers && core.timers.T0 && core.timers.T0.divBit != null);
    var speed = can1T ? '1T / 12T' : '12T';
    return (core.clockHz / 1e6).toFixed(0) + 'MHz · ' + speed + ' · ' + core.family
      + (core.preview ? ' · 预览' : '');
  }
  function chipMenuClose() {
    var menu = $('chip-menu'), btn = $('chip-btn');
    if (!menu || !btn) return;
    menu.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
  }
  function chipMenuOpen() {
    var menu = $('chip-menu'), btn = $('chip-btn');
    if (!menu || !btn) return;
    menu.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    var cur = menu.querySelector('.chip-opt.on') || menu.querySelector('.chip-opt');
    if (cur && cur.focus) { try { cur.focus({ preventScroll: true }); } catch (e) { try { cur.focus(); } catch (e2) {} } }
  }
  function chipMenuToggle() {
    var menu = $('chip-menu');
    if (!menu) return;
    if (menu.hidden) chipMenuOpen(); else chipMenuClose();
  }
  function renderChipMenu(list, current) {
    var menu = $('chip-menu');
    if (!menu) return;
    menu.innerHTML = '';
    list.forEach(function (core) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip-opt' + (core.id === current ? ' on' : '')
        + (core.isa === 'thumb' ? ' chip-opt-arm' : '');
      b.setAttribute('role', 'option');
      b.setAttribute('data-chip-id', core.id);
      b.setAttribute('aria-selected', core.id === current ? 'true' : 'false');
      var name = document.createElement('b');
      name.textContent = core.name;
      var sub = document.createElement('span');
      sub.textContent = chipSubtitle(core);
      b.appendChild(name);
      b.appendChild(sub);
      menu.appendChild(b);
    });
    /* 「试玩」入口：同一颗芯片不建工程，只在对话框里跑示例 */
    var arm = document.createElement('button');
    arm.type = 'button';
    arm.className = 'chip-opt chip-opt-play';
    arm.setAttribute('role', 'option');
    arm.setAttribute('aria-selected', 'false');
    arm.setAttribute('data-arm-preview', '1');
    var armName = document.createElement('b');
    armName.textContent = '试玩 STM32 板';
    var armSub = document.createElement('span');
    armSub.textContent = '不新建工程 · 载入示例或真实固件';
    arm.appendChild(armName);
    arm.appendChild(armSub);
    menu.appendChild(arm);
  }
  function syncChipPicker() {
    var sel = $('chip-select'), label = $('chip-btn-label'), btn = $('chip-btn');
    if (!sel) return;
    var core;
    try { core = C51.resolveCore(sel.value); } catch (e) { core = currentChip(); }
    if (label) label.textContent = core.name;
    if (btn) btn.setAttribute('title', '当前工程芯片：' + core.name + '；切换会新建工程，不会原地改旧工程');
    renderChipMenu((C51.coreList || []).slice(), core.id);
  }
  function renderChipSelect() {
    var sel = $('chip-select');
    if (!sel) return;
    var list = (C51.coreList || []).slice();
    if (!list.length) return;
    if (sel.getAttribute('data-chip-count') !== String(list.length)) {
      sel.innerHTML = '';
      list.forEach(function (core) {
        var o = document.createElement('option');
        o.value = core.id;
        o.textContent = core.name;
        sel.appendChild(o);
      });
      sel.setAttribute('data-chip-count', String(list.length));
    }
    sel.value = normalizeChipId(project.chipId);
    syncChipPicker();
  }
  function chipDlgClose(result) {
    var mask = $('dlg-chip');
    if (mask && mask.classList) {
      mask.classList.remove('on');
      try { mask.setAttribute('aria-hidden', 'true'); } catch (e) {}
    }
    var r = chipDlgResolve;
    chipDlgResolve = null;
    if (r) r(result);
  }
  /* ---------- 切芯只读试用：全屏引脚板，工程一行不写 ---------- */
  var chipPreview = { id: '', ready: false, state: 'stopped' };
  function chipPreviewFrame() { return $('chip-preview-frame'); }
  function chipPreviewPost(msg) {
    var fr = chipPreviewFrame();
    if (!fr || !fr.contentWindow || !chipPreview.ready) return false;
    try { fr.contentWindow.postMessage(msg, '*'); return true; } catch (e) { return false; }
  }
  function updateChipPreviewButtons() {
    var run = $('chip-preview-run'), stop = $('chip-preview-stop');
    if (run) {
      run.disabled = !chipPreview.ready;
      run.textContent = chipPreview.state === 'paused' ? '继续' : '运行';
    }
    if (stop) stop.disabled = chipPreview.state !== 'running';
  }
  function sendChipPreviewCode() {
    var s = pinProgram();
    if (!s || !chipPreview.id) return null;
    var core;
    try { core = C51.resolveCore(chipPreview.id); } catch (e) { return null; }
    chipPreviewPost({ type: 'hw:code', name: s.name, text: s.text, merged: !!s.merged,
      chipId: core.id, chipName: core.name });
    return s;
  }
  function openChipPreview(nextId) {
    var core;
    try { core = C51.resolveCore(nextId); } catch (e) { return; }
    var box = $('chip-preview');
    if (!box) return;
    var cur = currentChip();
    chipPreview.id = core.id;
    chipPreview.ready = false;
    chipPreview.state = 'stopped';
    if ($('chip-preview-name')) $('chip-preview-name').textContent = core.name;
    if ($('chip-preview-cur')) $('chip-preview-cur').textContent = cur.name;
    updateChipPreviewButtons();
    box.hidden = false;
    box.setAttribute('aria-hidden', 'false');
    var fr = chipPreviewFrame();
    if (fr) {
      var theme = document.documentElement.classList.contains('light') ? 'light' : 'dark';
      /* 带时间戳：每次试用都重新起一块干净的板子，不继承上一次的引脚电平 */
      fr.src = 'hardware.html?theme=' + theme + '&chip=' + encodeURIComponent(core.id)
        + '&_=' + Date.now() + '#pindemo';
    }
    if ($('chip-preview-exit')) { try { $('chip-preview-exit').focus(); } catch (e) {} }
    log('只读试用 ' + core.name + '：当前工程仍是 ' + cur.name + '，不会保存任何修改。', 'dim');
  }
  function closeChipPreview() {
    var box = $('chip-preview');
    if (!box || !chipPreview.id) return;
    chipPreviewPost({ type: 'hw:pause' });
    box.hidden = true;
    box.setAttribute('aria-hidden', 'true');
    var fr = chipPreviewFrame();
    if (fr) fr.src = 'about:blank';
    chipPreview.id = '';
    chipPreview.ready = false;
    chipPreview.state = 'stopped';
    updateChipPreviewButtons();
    log('已退出只读试用，工程仍是 ' + currentChip().name + '。', 'dim');
  }
  /* ---------- 复制迁移预检：源码逐字复制，先列出目标芯片不认的写法 ---------- */
  function coreNameSet(core) {
    var set = {};
    (core.sfrNames || []).forEach(function (n) { set[n] = 1; });
    Object.keys(core.bitAlias || {}).forEach(function (n) { set[n] = 1; });
    ['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'].forEach(function (n) { set[n] = 1; });
    return set;
  }
  function allCoreNameSet() {
    var set = {};
    (C51.coreList || []).forEach(function (core) {
      var one = coreNameSet(core);
      Object.keys(one).forEach(function (n) { set[n] = 1; });
    });
    return set;
  }
  function migrationIssues(target) {
    var targetSet = coreNameSet(target);
    var known = allCoreNameSet();
    var found = [];
    (project.files || []).forEach(function (f) {
      if (!/\.(c|h|inc)$/i.test(f.path)) return;
      String(f.content || '').split(/\r?\n/).forEach(function (line, i) {
        var clean = line.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '');
        var re = /\b[A-Z][A-Z0-9_]{1,}\b/g, m;
        while ((m = re.exec(clean))) {
          var name = m[0];
          if (!known[name] || targetSet[name]) continue;
          found.push({ file: f.path, line: i + 1, name: name, why: '目标芯片不支持' });
        }
        var im = /interrupt\s+(\d+)/.exec(clean);
        if (im && (target.vecList || []).indexOf(parseInt(im[1], 10)) < 0) {
          found.push({ file: f.path, line: i + 1, name: 'interrupt ' + im[1],
            why: '目标芯片没有中断 ' + im[1] });
        }
      });
    });
    var seen = {}, out = [];
    found.forEach(function (it) {
      var k = it.file + ':' + it.line + ':' + it.name;
      if (seen[k]) return;
      seen[k] = 1;
      out.push(it);
    });
    return out;
  }
  var chipDiffResolve = null;
  function chipDiffClose(go) {
    var mask = $('dlg-chip-diff');
    if (mask && mask.classList) {
      mask.classList.remove('on');
      try { mask.setAttribute('aria-hidden', 'true'); } catch (e) {}
    }
    var r = chipDiffResolve;
    chipDiffResolve = null;
    if (r) r(!!go);
  }
  function openChipDiffDialog(nextId) {
    var cur = currentChip(), next;
    try { next = C51.resolveCore(nextId); } catch (e) { return Promise.resolve(false); }
    var issues = migrationIssues(next);
    var files = (project.files || []).filter(function (f) { return /\.(c|h|inc)$/i.test(f.path); });
    var lines = 0;
    files.forEach(function (f) { lines += String(f.content || '').split(/\r?\n/).length; });
    var title = $('chip-diff-title');
    if (title) title.textContent = '迁移预检：' + cur.name + ' → ' + next.name;
    var msg = $('chip-diff-msg');
    if (msg) {
      msg.textContent = '将复制 ' + files.length + ' 个源文件 / ' + lines + ' 行，源码逐字不改；'
        + '新工程名「' + (project.name || '工程') + ' · ' + next.name + '」，芯片换成 ' + next.name + '。';
    }
    var sum = $('chip-diff-sum');
    if (sum) {
      sum.className = 'chip-diff-sum ' + (issues.length ? 'bad' : 'ok');
      sum.textContent = issues.length
        ? '发现 ' + issues.length + ' 处目标芯片不支持的写法；仍可复制，但新工程会编译或运行报错。'
        : '预检通过：源码里没有目标芯片不支持的名字，可以直接复制。';
    }
    var list = $('chip-diff-list');
    if (list) {
      list.innerHTML = '';
      issues.slice(0, 14).forEach(function (it) {
        var li = document.createElement('li');
        var at = document.createElement('b');
        at.textContent = it.file + ':' + it.line;
        var code = document.createElement('code');
        code.textContent = it.name;
        var why = document.createElement('span');
        why.textContent = it.why;
        li.appendChild(at);
        li.appendChild(code);
        li.appendChild(why);
        list.appendChild(li);
      });
      if (issues.length > 14) {
        var more = document.createElement('li');
        more.textContent = '还有 ' + (issues.length - 14) + ' 处，复制后可在问题列表里逐条看。';
        list.appendChild(more);
      }
    }
    var go = $('chip-diff-go');
    if (go) go.textContent = issues.length ? '仍然复制并新建' : '复制并新建';
    var mask = $('dlg-chip-diff');
    if (mask && mask.classList) {
      mask.classList.add('on');
      try { mask.setAttribute('aria-hidden', 'false'); } catch (e) {}
    }
    if (go && go.focus) { try { go.focus(); } catch (e) {} }
    return new Promise(function (res) { chipDiffResolve = res; });
  }
  function openChipDialog(nextId) {
    var cur = currentChip();
    var next;
    try { next = C51.resolveCore(nextId); } catch (e) { return Promise.resolve(null); }
    var title = $('chip-dlg-title');
    if (title) title.textContent = '切换到 ' + next.name;
    var msg = $('chip-dlg-msg');
    if (msg) msg.textContent = '当前工程：' + cur.name + '。原工程会保留在「快照」里，可以恢复；只读试用不改工程。';
    var sw = $('chip-switch');
    if (sw) {
      sw.innerHTML = '';
      [cur, next].forEach(function (core, i) {
        if (i) {
          var arrow = document.createElement('i');
          arrow.textContent = '→';
          arrow.setAttribute('aria-hidden', 'true');
          sw.appendChild(arrow);
        }
        var box = document.createElement('div');
        box.className = 'chip-core';
        var b = document.createElement('b');
        b.textContent = core.name;
        box.appendChild(b);
        sw.appendChild(box);
      });
    }
    var copy = $('chip-copy');
    if (copy) copy.textContent = '复制源码并新建';
    var nw = $('chip-new');
    if (nw) nw.textContent = '新建空白工程';
    var mask = $('dlg-chip');
    if (mask && mask.classList) {
      mask.classList.add('on');
      try { mask.setAttribute('aria-hidden', 'false'); } catch (e) {}
    }
    if (nw && nw.focus) { try { nw.focus(); } catch (e) {} }
    return new Promise(function (res) { chipDlgResolve = res; });
  }
  function backupBeforeChipSwitch() {
    var arr = snapAll();
    arr.unshift({
      name: '切芯前 · ' + (project.name || '工程') + ' · ' + currentChip().name,
      time: new Date().toLocaleString('zh-CN', { hour12: false }),
      data: projectData()
    });
    if (arr.length > 8) arr.length = 8;
    return snapWrite(arr);
  }
  function switchProjectChip(nextId, mode) {
    var target;
    try { target = C51.resolveCore(nextId); } catch (e) {
      log('切换失败：' + (e && e.message ? e.message : e), 'err');
      renderChipSelect();
      return;
    }
    if (project.fs) {
      log('当前工程连接着磁盘文件夹：先把改动写回磁盘，再切换芯片。', 'err');
      renderChipSelect();
      return;
    }
    flushSave();
    if (!saveProject()) {
      log('当前工程保存失败，已取消切换。', 'err');
      renderChipSelect();
      return;
    }
    if (!backupBeforeChipSwitch()) {
      log('快照备份失败，已取消切换；可以先删掉几个旧快照。', 'err');
      renderChipSelect();
      return;
    }
    var oldName = project.name || '工程';
    if (mode === 'copy') {
      var data = projectData();
      data.chipId = target.id;
      data.name = oldName + ' · ' + target.name;
      data.savedAt = new Date().toISOString();
      if (!applyProjectData(data, '')) { renderChipSelect(); return; }
    } else {
      openBlankProject(true, target.id);
      saveProject();
      prepareBlankBoard(target);
    }
    renderChipSelect();
    if (!isArmChip(target) && hwReady && boardView === 'pin') {
      /* 空白新工程没有源码时 sendPinCode() 会返回，所以先单独把芯片号推给引脚板。 */
      postHw({ type: 'hw:chip', chipId: target.id });
      sendPinCode();
      postHw({ type: 'hw:reset' });
    }
    syncBoardChipView();
    log('已切换到 ' + target.name + '：' + (mode === 'copy' ? '源码已复制到新工程' : '已新建空白工程')
      + '；原工程保存在「快照」里。', 'ok');
    if (isArmChip(target)) {
      log('STM32 在浏览器里不参与 c51 编译：开发板页换成最小系统板，可跑示例或载入编译好的 hex。', 'dim');
    }
    showToast('已切换到 ' + target.name);
  }
  if ($('chip-select')) $('chip-select').onchange = function () {
    var next = normalizeChipId(this.value);
    var cur = normalizeChipId(project.chipId);
    if (next === cur) { renderChipSelect(); return; }
    this.value = cur;
    openChipDialog(next).then(function (mode) {
      if (!mode) { renderChipSelect(); return; }
      if (mode === 'preview') { renderChipSelect(); openChipPreview(next); return; }
      if (mode === 'copy') {
        openChipDiffDialog(next).then(function (go) {
          if (!go) { renderChipSelect(); return; }
          switchProjectChip(next, 'copy');
        });
        return;
      }
      switchProjectChip(next, mode);
    });
  };
  if ($('chip-btn')) $('chip-btn').onclick = chipMenuToggle;
  if ($('chip-btn')) $('chip-btn').addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      chipMenuOpen();
    }
  });
  if ($('chip-menu')) $('chip-menu').addEventListener('click', function (e) {
    var item = e.target && e.target.closest ? e.target.closest('.chip-opt') : null;
    if (!item) return;
    if (item.getAttribute('data-arm-preview')) {
      chipMenuClose();
      armPreviewOpen();
      return;
    }
    var sel = $('chip-select');
    var next = item.getAttribute('data-chip-id');
    chipMenuClose();
    if (!sel || !next) return;
    sel.value = next;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  if ($('chip-menu')) $('chip-menu').addEventListener('keydown', function (e) {
    var items = Array.prototype.slice.call(this.querySelectorAll('.chip-opt'));
    if (!items.length) return;
    var idx = items.indexOf(document.activeElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      chipMenuClose();
      if ($('chip-btn')) { try { $('chip-btn').focus(); } catch (err) {} }
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      var step = e.key === 'ArrowDown' ? 1 : -1;
      var next = idx < 0 ? 0 : (idx + step + items.length) % items.length;
      if (items[next] && items[next].focus) { try { items[next].focus({ preventScroll: true }); } catch (err) { items[next].focus(); } }
    } else if (e.key === 'Tab') {
      chipMenuClose();
    }
  });
  document.addEventListener('keydown', function (e) {
    var menu = $('chip-menu');
    if (!menu || menu.hidden || e.key !== 'Escape') return;
    e.preventDefault();
    chipMenuClose();
    if ($('chip-btn')) { try { $('chip-btn').focus(); } catch (err) {} }
  });
  document.addEventListener('click', function (e) {
    var menu = $('chip-menu');
    if (!menu || menu.hidden) return;
    var pick = $('chip-pick');
    if (pick && e.target && pick.contains(e.target)) return;
    chipMenuClose();
  });
  window.addEventListener('resize', function () {
    var menu = $('chip-menu');
    if (menu && !menu.hidden) chipMenuClose();
  });
  if ($('chip-cancel')) $('chip-cancel').onclick = function () { chipDlgClose(null); };
  if ($('chip-new')) $('chip-new').onclick = function () { chipDlgClose('new'); };
  if ($('chip-copy')) $('chip-copy').onclick = function () { chipDlgClose('copy'); };
  if ($('chip-preview-link')) $('chip-preview-link').onclick = function () { chipDlgClose('preview'); };
  if ($('chip-preview-run')) $('chip-preview-run').onclick = function () {
    if (!chipPreview.ready) return;
    sendChipPreviewCode();
    chipPreviewPost({ type: 'hw:run' });
  };
  if ($('chip-preview-stop')) $('chip-preview-stop').onclick = function () { chipPreviewPost({ type: 'hw:pause' }); };
  if ($('chip-preview-exit')) $('chip-preview-exit').onclick = closeChipPreview;
  if ($('chip-diff-cancel')) $('chip-diff-cancel').onclick = function () { chipDiffClose(false); };
  if ($('chip-diff-go')) $('chip-diff-go').onclick = function () { chipDiffClose(true); };
  var chipDiffMask = $('dlg-chip-diff');
  if (chipDiffMask) chipDiffMask.addEventListener('click', function (e) {
    if (e && e.target === chipDiffMask) chipDiffClose(false);
  });
  if ($('slot-close')) $('slot-close').onclick = slotsClose;
  if ($('slot-new')) $('slot-new').onclick = slotCreate;
  var slotsMask = $('dlg-slots');
  if (slotsMask) slotsMask.addEventListener('click', function (e) {
    if (e && e.target === slotsMask) slotsClose();
  });
  var chipMask = $('dlg-chip');
  if (chipMask) chipMask.addEventListener('click', function (e) {
    if (e && e.target === chipMask) chipDlgClose(null);
  });
  document.addEventListener('keydown', function (e) {
    if (!e || !$('dlg-chip') || !$('dlg-chip').classList.contains('on')) return;
    if (e.key === 'Escape') { e.preventDefault(); chipDlgClose(null); }
  });
  /* 只读试用在最上层：Esc 先关它，别让下层的查找框/编辑器抢走 */
  document.addEventListener('keydown', function (e) {
    if (!e || !chipPreview.id || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    closeChipPreview();
  }, true);
  document.addEventListener('keydown', function (e) {
    if (!e || !chipDiffResolve || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    chipDiffClose(false);
  }, true);
  document.addEventListener('keydown', function (e) {
    if (!e || !$('dlg-slots') || !$('dlg-slots').classList.contains('on')) return;
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    slotsClose();
  }, true);

  /* ---------------- 实验报告导出（Markdown）：代码 + 诊断 + 运行状态 ---------------- */
  $('btn-report').onclick = function () {
    var cur = fileOf(project.active);
    if (cur) cur.content = codeEl.value;
    var lines = [];
    lines.push('# 51 单片机实验报告');
    lines.push('');
    lines.push('- 工程名称：' + project.name);
    lines.push('- 导出时间：' + new Date().toLocaleString());
    lines.push('- 文件数量：' + project.files.length);
    lines.push('');
    lines.push('## 一、实验代码');
    project.files.forEach(function (f) {
      lines.push('');
      lines.push('### ' + f.path);
      lines.push('```c');
      lines.push(f.content);
      lines.push('```');
    });
    lines.push('');
    lines.push('## 二、编译与诊断');
    lines.push('```');
    var diagEl = $('build-problems');
    var diagText = diagEl && diagEl.innerText ? diagEl.innerText.trim() : '';
    lines.push(diagText || '没有发现问题。');
    lines.push('```');
    lines.push('');
    lines.push('## 三、运行观察');
    if (vm) {
      ['P0', 'P1', 'P2', 'P3'].forEach(function (p) {
        var bits = portBits[p] || [];
        var value = 0;
        var bin = '';
        for (var b = 0; b < 8; b++) {
          var bit = bits[b] && bits[b].textContent === '1' ? 1 : 0;
          value |= bit << b;
          bin = bit + bin;
        }
        lines.push('- 端口 ' + p + '：0b' + bin + '（0x' + value.toString(16).toUpperCase().padStart(2, '0') + '）');
      });
      lines.push('- 寄存器：' + ($('sfr') ? $('sfr').innerText.replace(/\s*\n\s*/g, '；') : ''));
      lines.push('- 虚拟时间：' + vm.vtime.toFixed(0) + ' ms；已执行语句：' + vm.stepCount + ' 条');
    } else {
      lines.push('（还没运行过。先点「运行」再导出，这里就会有端口、寄存器和虚拟时间。）');
    }
    lines.push('');
    lines.push('### 控制台记录（最近 30 条）');
    lines.push('```');
    var logLines = consoleEl ? consoleEl.innerText.trim().split('\n').slice(-30) : [];
    logLines.forEach(function (l) { lines.push(l); });
    lines.push('```');
    lines.push('');
    lines.push('## 四、实验总结（请自行补充）');
    lines.push('');
    lines.push('在这里写：实验目的、观察到的现象、遇到的问题和解决思路。');
    var blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = project.name.replace(/[\\/:*?"<>|]/g, '_') + '-实验报告.md';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    log('实验报告已导出（Markdown，含代码、诊断和运行状态），总结部分记得自己补。', 'ok');
  };

  /* 报告按钮也先确认一句，避免误点直接生成文件 */
  (function () {
    var run = $('btn-report') && $('btn-report').onclick;
    if (!run) return;
    $('btn-report').onclick = function () {
      askModal('导出实验报告', {
        msg: '按当前 ' + project.files.length + ' 个源文件、最近的编译诊断和运行状态生成一份 Markdown 报告'
          + (vm ? '' : '（现在还没运行过，报告里「运行观察」那一段会是空的）') + '。继续？',
        input: false, ok: '生成报告'
      }).then(function (yes) { if (yes) run(); });
    };
  })();

  /* ---------------- 浅色 / 深色主题 ---------------- */
  /* 太阳/月亮开关：滑块位置和 aria-pressed 跟着当前主题走，读屏和悬停文案也跟着变 */
  function syncThemeSwitch() {
    var b = $('btn-theme');
    if (!b || !b.setAttribute) return;
    var de = (typeof document !== 'undefined' && document) ? document.documentElement : null;
    var light = !!(de && de.classList && de.classList.contains && de.classList.contains('light'));
    b.setAttribute('aria-pressed', light ? 'false' : 'true');
    b.setAttribute('title', light ? '切到深色主题' : '切到浅色主题');
  }
  function setTheme(light) {
    try {
      if (light) document.documentElement.classList.add('light');
      else document.documentElement.classList.remove('light');
      localStorage.setItem('c51.theme', light ? 'light' : 'dark');
    } catch (e) { /* 忽略 */ }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', light ? '#f2f2f7' : '#000000');
    syncThemeSwitch();
    postHw({ type: 'hw:theme', light: light });
    postLab({ type: 'hw:theme', light: light });
  }
  syncThemeSwitch();
  if ($('btn-theme')) $('btn-theme').onclick = function () {
    var light = !document.documentElement.classList.contains('light');
    setTheme(light);
    log(light ? '已切到浅色主题，再点一次回到深色' : '已切到深色主题', 'dim');
  };

  /* ---------------- PWA：http(s) 下注册 Service Worker，断网也能打开 ---------------- */
  var updateToast = $('update-toast');
  var pendingUpdateReg = null;
  var updateApplying = false;
  function showUpdate(reg) {
    pendingUpdateReg = reg || pendingUpdateReg;
    if (updateToast) updateToast.hidden = false;
  }
  function hideUpdate() {
    if (updateToast) updateToast.hidden = true;
  }
  if ($('update-later')) $('update-later').onclick = hideUpdate;
  if ($('update-now')) $('update-now').onclick = function () {
    flushSave();
    updateApplying = true;
    var waiting = pendingUpdateReg && pendingUpdateReg.waiting;
    if (waiting && waiting.postMessage) {
      waiting.postMessage({ type: 'SKIP_WAITING' });
    } else {
      location.reload();
    }
  };
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator
    && typeof location !== 'undefined' && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        /* 只有点了「刷新」才自动 reload；后台发现更新时先提示，不打断编辑 */
        if (updateApplying) location.reload();
      });
      navigator.serviceWorker.register('sw.js').then(function (reg) {
        if (reg && reg.waiting) showUpdate(reg);
        if (reg && reg.addEventListener) {
          reg.addEventListener('updatefound', function () {
            var incoming = reg.installing;
            if (!incoming || !incoming.addEventListener) return;
            incoming.addEventListener('statechange', function () {
              if (incoming.state === 'installed' && navigator.serviceWorker.controller) {
                showUpdate(reg);
              }
            });
          });
        }
        if (reg && reg.update) reg.update().catch(function () { /* 静默 */ });
      }).catch(function () { /* 离线缓存不可用时静默 */ });
    });
  }

  /* ---------------- 桌面版：标题栏 / 菜单栏 ---------------- */
  var isDesktopShell = !!(document.documentElement && document.documentElement.classList && document.documentElement.classList.contains('desktop'));

  function syncDesktopTitle() {
    if (!isDesktopShell) return;
    var projectEl = $('dt-project'), fileEl = $('dt-file'), dirtyEl = $('dt-dirty');
    if (!projectEl) return;
    var name = (typeof project !== 'undefined' && project && project.name)
      ? project.name
      : '未命名工程';
    projectEl.textContent = name;
    if (fileEl) fileEl.textContent = (typeof project !== 'undefined' && project && project.active) ? project.active : '';
    var dirty = false;
    if (typeof project !== 'undefined' && project && project.files) {
      dirty = project.files.some(function (f) { return !!f.dirty; });
      if (project.fs && typeof dirtyCount === 'function') dirty = dirty || dirtyCount() > 0;
    }
    if (dirtyEl) dirtyEl.hidden = !dirty;
    document.title = name + ' · 51 实验台';
  }

  function initDesktopWindowControls() {
    if (!isDesktopShell || !window.c51Desktop) return;
    var min = $('win-min'), max = $('win-max'), close = $('win-close');
    function paint(state) {
      if (!max) return;
      var maximized = !!(state && state.maximized);
      max.classList.toggle('maximized', maximized);
      max.textContent = maximized ? '❐' : '□';
      max.title = maximized ? '还原' : '最大化';
      max.setAttribute('aria-label', max.title);
    }
    if (min) min.onclick = function (e) {
      if (e && e.stopPropagation) e.stopPropagation();
      if (window.c51Desktop.minimize) window.c51Desktop.minimize();
    };
    if (max) max.onclick = function (e) {
      if (e && e.stopPropagation) e.stopPropagation();
      if (window.c51Desktop.toggleMaximize) window.c51Desktop.toggleMaximize();
    };
    if (close) close.onclick = function (e) {
      if (e && e.stopPropagation) e.stopPropagation();
      if (window.c51Desktop.close) window.c51Desktop.close();
    };
    var titlebar = document.querySelector('.desktop-titlebar');
    if (titlebar) titlebar.addEventListener('dblclick', function (e) {
      if (e && e.target && e.target.closest && e.target.closest('.dt-window-btns')) return;
      if (window.c51Desktop.toggleMaximize) window.c51Desktop.toggleMaximize();
    });
    if (window.c51Desktop.getWindowState) {
      window.c51Desktop.getWindowState().then(paint).catch(function () {});
    }
    if (window.c51Desktop.onWindowState) window.c51Desktop.onWindowState(paint);
    /* 桌面版导出直接写到「下载」文件夹，完成后在这里告诉用户落在哪 */
    if (window.c51Desktop.onDownload) {
      window.c51Desktop.onDownload(function (info) {
        if (!info || !info.name) return;
        if (info.ok) log('已保存到「下载」文件夹：' + info.name, 'dim');
        else log('「' + info.name + '」没有保存成功，可以再导出一次。', 'warn');
      });
    }
    paint({ maximized: false });
  }

  function showDesktopAbout() {
    function render(info) {
      var version = info && info.version ? '版本 ' + info.version : '桌面版';
      var electron = info && info.electron ? ' · Electron ' + info.electron : '';
      askModal('关于 51 实验台', {
        msg: version + electron + '。工程可保存为 .c51proj.json，窗口大小和位置会自动记住。',
        input: false,
        cancel: false,
        ok: '知道了'
      });
    }
    if (window.c51Desktop && window.c51Desktop.getAppInfo) {
      window.c51Desktop.getAppInfo().then(render).catch(function () { render({}); });
    } else {
      render({});
    }
  }

  /* 桌面版「检查更新」：主进程去问 GitHub，这里只负责把结果排成一张弹窗。
     查不到就明确说查不到，不编造版本号。 */
  var updEl = $('dlg-upd');
  var updCur = $('upd-cur'), updNew = $('upd-new'), updState = $('upd-state');
  var updNote = $('upd-note'), updDl = $('upd-download'), updRecheck = $('upd-recheck');
  var updBusy = false;
  var updPage = '';
  var updPrevFocus = null;

  function openUpdateDialog() {
    if (!updEl) return false;
    updPrevFocus = document.activeElement;
    updEl.classList.add('on');
    try { updEl.setAttribute('aria-hidden', 'false'); } catch (e) {}
    return true;
  }
  function closeUpdateDialog() {
    if (!updEl) return;
    updEl.classList.remove('on');
    try { updEl.setAttribute('aria-hidden', 'true'); } catch (e) {}
    if (updPrevFocus && updPrevFocus.focus) { try { updPrevFocus.focus(); } catch (e) {} }
    updPrevFocus = null;
  }
  function paintUpdate(loading) {
    if (loading) {
      updState.textContent = '正在连接更新服务器…';
      updState.setAttribute('data-kind', 'busy');
      updNew.textContent = '检查中…';
      updNew.className = '';
      if (updNote) { updNote.hidden = true; updNote.textContent = ''; }
      if (updDl) updDl.hidden = true;
    }
  }
  function applyUpdate(result) {
    var current = (result && result.current) || '';
    if (current) updCur.textContent = 'v' + current;
    if (!result || !result.ok) {
      updNew.textContent = '未知';
      updNew.className = '';
      updState.textContent = '检查失败：连不上更新服务器（GitHub 被网络拦截时也会这样）。可以稍后重试，或直接打开 Release 页看有没有新包。';
      updState.setAttribute('data-kind', 'bad');
      if (updNote) { updNote.hidden = true; }
      updPage = 'https://github.com/Sept-Moon/51-mcu-virtual-lab/releases';
      if (updDl) { updDl.hidden = false; updDl.textContent = '打开 Release 页'; }
      return;
    }
    var latest = result.latest || '';
    updNew.textContent = 'v' + latest;
    updPage = result.page || 'https://github.com/Sept-Moon/51-mcu-virtual-lab/releases';
    if (updDl) { updDl.hidden = false; updDl.textContent = result.hasUpdate ? '去下载新版本' : '打开 Release 页'; }
    if (result.hasUpdate) {
      updNew.className = 'new';
      updState.textContent = '发现新版本，可以下载安装包覆盖安装（同一目录会直接替换旧版）。';
      updState.setAttribute('data-kind', 'stale');
      if (updNote && result.notes) {
        updNote.hidden = false;
        updNote.textContent = '更新说明：' + result.notes;
      } else if (updNote) {
        updNote.hidden = true;
      }
    } else {
      updNew.className = 'same';
      updState.textContent = '已是最新版本。';
      updState.setAttribute('data-kind', 'fresh');
      if (updNote) { updNote.hidden = true; }
    }
  }
  function checkUpdate() {
    if (updBusy) return;
    if (!window.c51Desktop || !window.c51Desktop.checkUpdate) {
      updState.textContent = '当前环境不支持检查更新（只有桌面版能联网检查）。';
      updState.setAttribute('data-kind', 'bad');
      return;
    }
    updBusy = true;
    paintUpdate(true);
    if (updRecheck) { updRecheck.disabled = true; updRecheck.textContent = '检查中…'; }
    window.c51Desktop.checkUpdate().then(function (result) {
      applyUpdate(result);
    }).catch(function () {
      applyUpdate({ ok: false });
    }).then(function () {
      updBusy = false;
      if (updRecheck) { updRecheck.disabled = false; updRecheck.textContent = '重新检查'; }
    });
  }
  function showUpdateDialog() {
    if (!openUpdateDialog()) return;
    if (updEl && updEl.setAttribute) updEl.setAttribute('aria-hidden', 'false');
    checkUpdate();
  }
  if (updDl) updDl.onclick = function () {
    if (!updPage) return;
    try { window.open(updPage, '_blank', 'noopener'); } catch (e) { /* 打不开就交给用户自己复制 */ }
  };
  if (updRecheck) updRecheck.onclick = function () { checkUpdate(); };
  if ($('upd-close')) $('upd-close').onclick = function () { closeUpdateDialog(); };
  if (updEl) updEl.addEventListener('click', function (e) {
    if (e && e.target === updEl) closeUpdateDialog();
  });
  if (isDesktopShell && typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('keydown', function (e) {
      if (e && e.key === 'Escape' && updEl && updEl.classList.contains('on')) {
        e.preventDefault();
        closeUpdateDialog();
      }
    });
  }

  function initDesktopMenu() {
    if (!isDesktopShell || !window.C51DesktopMenu) return;
    window.C51DesktopMenu.init({
      $: $,
      isDesktopShell: isDesktopShell,
      histUndo: histUndo,
      histRedo: histRedo,
      openFind: openFind,
      setPage: setPage,
      openPage: openPage,
      applyTree: applyTree,
      closeProject: closeProject,
      showDesktopAbout: showDesktopAbout,
      showUpdateDialog: showUpdateDialog,
      exportSourceZip: exportZip,
      exportKeil: function () { exportToolchain('keil'); },
      exportSdcc: function () { exportToolchain('sdcc'); }
    });
  }
  if (isDesktopShell) {
    initDesktopWindowControls();
    initDesktopMenu();
    syncDesktopTitle();
  }

  /* ---------------- 状态栏 / 工程树开关 ---------------- */
  function setStat(text) {
    var el = $('fs-note');
    if (el) el.textContent = text ? '（' + text + '）' : '';
  }
  function renderStat() {
    var n = dirtyCount();
    if (project.fs) {
      setStat('已连接' + (n ? ' · ' + n + ' 个未保存' : ''));
    } else {
      setStat('未连接');
    }
  }
  function updateFsDot() {
    var dot = $('fs-dot');
    if (!dot || !dot.classList) return;
    var n = dirtyCount();
    dot.className = 'fs-dot' + (project.fs ? ' on' : '') + (n ? ' dirty' : '');
    if (dot.setAttribute) {
      dot.setAttribute('title', project.fs
        ? (n ? '已连接 ' + FS.name + '，有 ' + n + ' 个文件还没写回磁盘' : '已连接 ' + FS.name + '，改动都已写盘')
        : '还没连接电脑上的文件夹');
    }
  }
  function updateFsUi() {
    var on = !!project.fs;
    var label = $('btn-open-dir-label');
    if (label) label.textContent = on ? FS.name : (FS.pending ? '重新连接 ' + FS.pending.name : '打开文件夹');
    var ob = $('btn-open-dir');
    if (ob && ob.setAttribute) {
      ob.setAttribute('title', on
        ? '当前连着 ' + FS.name + '，点这里换一个文件夹'
        : '选择电脑上的文件夹，直接读写里面的真实文件');
    }
    var save = $('btn-save');
    if (save) {
      save.hidden = !on;
      var n = dirtyCount();
      save.textContent = n ? '保存 ' + n : '保存';
    }
    var rf = $('btn-refresh');
    if (rf) rf.hidden = !on;
    updateFsDot();
    renderStat();
    syncSourceUi();
  }

  function isNarrowLayout() {
    try {
      return !!(window.matchMedia && window.matchMedia('(max-width: 760px)').matches);
    } catch (e) { return false; }
  }

  function treePrefKey() {
    return isNarrowLayout() ? TREE_MOBILE_KEY : TREE_KEY;
  }

  function applyTree(on) {
    var panel = $('editor-panel') || (document.querySelector && document.querySelector('.editor-panel'));
    if (panel && panel.classList) {
      if (on) panel.classList.remove('tree-off'); else panel.classList.add('tree-off');
    }
    var page = $('page-code');
    if (page && page.classList) {
      if (on) page.classList.remove('tree-off'); else page.classList.add('tree-off');
    }
    var b = $('btn-tree');
    if (b && b.classList) {
      if (on) b.classList.add('on'); else b.classList.remove('on');
    }
    try { window.localStorage.setItem(treePrefKey(), on ? '1' : '0'); } catch (e) {}
    setTimeout(updateCodeHint, 0);
  }
  (function () {
    var key = treePrefKey();
    var mobile = key === TREE_MOBILE_KEY;
    var on = !mobile;
    try {
      var saved = window.localStorage.getItem(key);
      if (saved !== null) on = saved !== '0';
    } catch (e) {}
    applyTree(on);
  })();
  if ($('btn-tree')) $('btn-tree').onclick = function () {
    var panel = $('editor-panel') || (document.querySelector && document.querySelector('.editor-panel'));
    applyTree(!!(panel && panel.classList && panel.classList.contains && panel.classList.contains('tree-off')));
  };

  /* 专注代码：暂时收起开发板，把宽度全给编辑器；选择会记住 */
  function applyFocusCode(on) {
    var page = $('page-code');
    if (page && page.classList) {
      if (on) page.classList.add('focus-code'); else page.classList.remove('focus-code');
    }
    var b = $('btn-focus-code');
    if (b) {
      if (b.classList) { if (on) b.classList.add('on'); else b.classList.remove('on'); }
      if (b.setAttribute) b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.title = on ? '退出专注代码：重新显示开发板' : '专注代码：收起右侧开发板，给编辑器更多宽度';
    }
    try { window.localStorage.setItem(FOCUS_KEY, on ? '1' : '0'); } catch (e) {}
    setTimeout(function () {
      syncCodeScroll();
      updateCodeHint();
    }, 0);
  }
  (function () {
    var on = false;
    try { on = window.localStorage.getItem(FOCUS_KEY) === '1'; } catch (e) {}
    applyFocusCode(on);
  })();
  if ($('btn-focus-code')) $('btn-focus-code').onclick = function () {
    var page = $('page-code');
    applyFocusCode(!(page && page.classList && page.classList.contains && page.classList.contains('focus-code')));
  };
  if ($('file-encoding')) $('file-encoding').onchange = function () {
    changeFileEncoding(this.value);
  };
  if ($('enc-reload')) $('enc-reload').onclick = function () {
    reloadFileEncoding();
  };

  /* ---------------- 按钮 ---------------- */
  if ($('btn-open-dir')) $('btn-open-dir').onclick = function () { openFolder(); };
  if ($('btn-save')) $('btn-save').onclick = function () { saveAll(); };
  if ($('btn-refresh')) $('btn-refresh').onclick = function () {
    if (!project.fs) return;
    var n = dirtyCount();
    var go = function () { attachDir(FS.root); };
    if (n) {
      askModal('重新读取磁盘', {
        msg: '有 ' + n + ' 个文件还没保存，重新读取会丢掉这些改动。继续？',
        input: false, ok: '仍然读取'
      }).then(function (yes) { if (yes) go(); });
      return;
    }
    go();
  };
  /* 「忘记上次的文件夹」入口已移到顶部「文件夹」徽标下拉菜单 */
  function forgetPending() {
    if (!(FS.pending && !(project && project.fs))) return;
    FS.pending = null;
    try { idbDel(FS_DB_KEY).catch(function () {}); } catch (e) {}
    updateFsUi();
    log('已忘记上次的文件夹，下次启动不会再自动连接。', 'dim');
  }

  function disconnectFS() {
    var n = dirtyCount();
    var go = function () {
      FS.root = null;
      FS.name = '';
      FS.pending = null;
      project.fs = false;
      try { idbDel(FS_DB_KEY).catch(function () {}); } catch (e) {}
      if (DESK) { try { DESK.clearLastDir(); } catch (e2) {} }
      openBlankProject(true);
      updateFsUi();
      log('已断开磁盘文件夹，回到空白工程（磁盘上的文件没动）。', 'dim');
    };
    if (n) {
      askModal('断开文件夹', {
        msg: '还有 ' + n + ' 个文件没保存到磁盘，断开就丢了。继续？',
        input: false, ok: '断开'
      }).then(function (yes) { if (yes) go(); });
      return;
    }
    go();
  }

  if ($('btn-new-file')) $('btn-new-file').onclick = function () { openNewItem(); };
  if ($('btn-new-folder')) $('btn-new-folder').onclick = function () {
    if (project.fs && !project.groups.length) return;
    var g = groupOf(project.active) || project.groups[0];
    askModal('新建文件夹', {
      msg: '建在当前分组里；可以写多级，如 driver/led',
      value: 'src', ok: '新建'
    }).then(function (v) {
      var p = normPath(v);
      if (!p) return;
      if (hasUnsafeSeg(p)) { log('文件夹名字里不能有 . 或 .. 段', 'err'); return; }
      if (project.folders.indexOf(p) >= 0) { log('已经有同名文件夹：' + p + '/', 'err'); return; }
      createFolder(p, g ? g.name : '');
    });
  };
  if ($('btn-new-group')) $('btn-new-group').onclick = function () { createGroup(); };
  if ($('btn-import')) $('btn-import').onclick = function () { pickImport(); };
  if ($('file-input')) $('file-input').onchange = function () {
    importFiles(this.files);
    this.value = '';
  };
  /* 「存工程」「导出」都先问一句，避免点错就把文件写出去 */
  function confirmThen(run, title, msg, ok) {
    return function () {
      askModal(title, { msg: msg(), input: false, ok: ok }).then(function (yes) { if (yes) run(); });
    };
  }
  if ($('btn-export')) $('btn-export').onclick = confirmThen(exportZip, '导出源码 ZIP', function () {
    return '把当前工程 ' + project.files.length + ' 个源码文件打包成 zip 下载。'
      + 'zip 里只有 .c / .h 等源码；要连 .uvproj 工程文件或 SDCC Makefile 一起导出，请用来源菜单里的「导出 C51 工程（.uvproj）/ 导出 SDCC 工程」。继续？';
  }, '导出');
  if ($('btn-save-proj')) $('btn-save-proj').onclick = confirmThen(exportProjectFile, '保存工程文件', function () {
    return '把当前工程（' + project.files.length + ' 个文件，含工程分组结构）存成一个 .c51proj.json 文件，'
      + '之后可以在别的电脑上重新打开。继续？';
  }, '存为文件');

  /* 来源徽标：点开小菜单（另存 / 导出 / 关闭工程） */
  if ($('src-badge')) {
    $('src-badge').addEventListener('click', function () {
      var m = $('src-menu');
      if (m && m.hidden) openSrcMenu(); else closeSrcMenu();
    });
  }
  document.addEventListener('click', function (e) {
    var m = $('src-menu'), badge = $('src-badge');
    if (!m || m.hidden) return;
    var t = e.target;
    if (badge && t && (badge === t || badge.contains(t))) return;
    if (t && m.contains(t)) return;
    closeSrcMenu();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeSrcMenu();
  });
  window.addEventListener('resize', closeSrcMenu);
  if ($('btn-load-proj')) $('btn-load-proj').onclick = function () {
    /* 一步到位：只选一次文件夹，程序自己在里面找 C51 工程文件或 c51proj.json */
    importProjectByFolder();
  };
  if ($('proj-input')) $('proj-input').onchange = function () {
    importProjectFile(this.files && this.files[0]);
    this.value = '';
  };

  (function () {
    var tree = $('proj-tree');
    if (!tree || !tree.addEventListener) return;
    ['dragenter', 'dragover'].forEach(function (ev) {
      tree.addEventListener(ev, function (e) {
        if (e && e.preventDefault) e.preventDefault();
        if (tree.classList) tree.classList.add('drop');
      });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      tree.addEventListener(ev, function (e) {
        if (e && e.preventDefault) e.preventDefault();
        if (tree.classList) tree.classList.remove('drop');
      });
    });
    tree.addEventListener('drop', function (e) {
      var files = e && e.dataTransfer && e.dataTransfer.files;
      if (!files || !files.length) return;
      /* 拖进来的是工程文件（.uvproj / .json）就按工程打开，其余按源码导入 */
      if (files.length === 1 && /\.(uvprojx?|c51proj\.json|json)$/i.test(files[0].name || '')) {
        importProjectFile(files[0]);
        return;
      }
      importFiles(files);
    });
  })();

  /* 离开页面前提醒还没保存的改动；本地存储写失败时也必须拦一下 */
  window.addEventListener('beforeunload', function (e) {
    flushSave();
    if (storageWarned || (project.fs && dirtyCount())) {
      e.preventDefault();
      e.returnValue = '';
      return '';
    }
  });

  /* STM32 新建工程的种子源码：一段能看懂的寄存器点灯骨架。
     桌面版点「编译」会用本机 ARM 编译器真编并直接装载；网页版只负责编辑与导出。 */
  var ARM_BLANK_C = [
    '/* STM32F103C8T6 · PC13 寄存器点灯骨架',
    '   点「编译」：桌面版调用本机 ARM 编译器，出 hex 后直接装进虚拟 Flash；',
    '   网页版没有编译器，改走「导出工程」（MDK-ARM 包）再回来「载入固件」。 */',
    '',
    '#define RCC_APB2ENR (*(volatile unsigned *)0x40021018u)',
    '#define GPIOC_CRH   (*(volatile unsigned *)0x40011004u)',
    '#define GPIOC_ODR   (*(volatile unsigned *)0x4001100Cu)',
    '',
    'int main(void) {',
    '  RCC_APB2ENR |= 1u << 4;                                  /* 开 GPIOC 时钟 */',
    '  GPIOC_CRH = (GPIOC_CRH & ~(0xFu << 20)) | (0x2u << 20);   /* PC13 推挽输出 2 MHz */',
    '  for (;;) {',
    '    GPIOC_ODR ^= 1u << 13;',
    '    for (volatile int i = 0; i < 200000; i++) { }',
    '  }',
    '}',
    ''
  ].join('\n');

  /* 回到只含一个空白 main.c 的浏览器内工程。
     先 flushSave，避免 300ms 的待写定时器把旧工程写进新工程。 */
  function openBlankProject(silent, chipId) {
    flushSave();
    state = 'stopped';
    pausedAtBp = false;
    vm = null;
    hw = null;
    lastUnit = null;
    var seedId = normalizeChipId(chipId || (project && project.chipId) || DEFAULT_CHIP_ID);
    var seed = seedId === ARM_CHIP_ID ? ARM_BLANK_C : '';
    project = {
      name: '未命名工程',
      chipId: seedId,
      boardId: '51lab',
      files: [makeFileRecord('main.c', seed)],
      folders: [], open: ['main.c'], active: 'main.c', fs: false
    };
    ensureGroups(project);
    codeEl.value = seed;
    codeEl.scrollTop = 0;
    histMap = {};
    histReset('main.c', seed);
    breakpoints = {};
    rebuildBpKeys();
    lastStopKey = '';
    errLine = 0;
    errFile = '';
    var cf = $('cur-file');
    if (cf) cf.textContent = 'main.c';
    renderTabs();
    renderTree();
    clearBuild();
    setBuildSum('就绪', '');
    buildLine(seedId === ARM_CHIP_ID
      ? 'STM32 工程：桌面版点「编译」会用本机 ARM 编译器直接出 hex 并装载；网页版没有编译器，走「导出工程」+「载入固件」。'
      : '空白工程：写好 main.c 后点「编译」或「运行」。', 'dim');
    refreshGutter();
    paintCode();
    setStatus('stopped', '空白工程');
    updateButtons();
    updateFsUi();
    if (!silent) log('已回到空白工程。', 'dim');
  }

  /* 新建空白工程时只装一块空板，不跑编译器。
     否则空 main.c 会被编译成“没有 main 函数”，顶栏误标成“编译失败”。 */
  function prepareBlankBoard(chip) {
    updateNativeChipLabel();
    if (isArmChip(chip)) {
      /* Cortex-M3 不走 8051 的 hw/vm：板上换成最小系统板，代码等导出/载入固件时才跑 */
      hw = null;
      vm = null;
      armBoardEnter(chip.id);
      codeStale = true;
      resetRenderCache();
      forceRender = true;
      renderDebug();
      return;
    }
    armBoardLeave();
    hw = C51HW.createHardware();
    hw.bounce.on = bounceOn;
    vm = new C51.VM('void main(void) {}', hw, null, { chipId: chip.id });
    /* 只占位，编辑器里的空 main.c 并没有编译过；点运行/编译仍会走 build() 报错。 */
    codeStale = true;
    rebuildBpKeys();
    hw.syncAll(vm);
    applyDevices();
    applyExtras();
    renderDevices();
    resetRenderCache();
    reapplyMatrix();
    lastGutterLine = -1;
    errLine = 0;
    errFile = '';
    pausedAtBp = false;
    lastStopKey = '';
    forceRender = true;
    lastScopeT = -1;
    lastScopeState = '';
    scopeHoverT = null;
    scopeCursorA = scopeCursorB = null;
    autoSpan();
    if (curPage === 'scope') drawScope();
    if (bottomTab === 'serial') { lastSerialLen = -1; renderSerial(); }
    renderDebug();
  }

  /* I2C 示例工程：一条能直接跑通的读写，跑完板上 I2C 卡片和串口都有东西可看。
     只有 STC8 有硬件 I2C，所以强制切到 stc8a8k64s4a12。 */
  var I2C_DEMO_CODE = [
    '/* 硬件 I2C 示例：往板上 AT24C02 的 0x10 单元写 0x5A，再读回来，串口打印出来。 */',
    '#include <reg52.h>',
    '',
    '/* 这五个寄存器在扩展区（0xFE80 起），只能用绝对地址访问 */',
    '#define I2CCFG  (*(unsigned char volatile xdata *)0xFE80)',
    '#define I2CMSCR (*(unsigned char volatile xdata *)0xFE81)',
    '#define I2CMSST (*(unsigned char volatile xdata *)0xFE82)',
    '#define I2CTXD  (*(unsigned char volatile xdata *)0xFE86)',
    '#define I2CRXD  (*(unsigned char volatile xdata *)0xFE87)',
    '',
    '#define MSIF   0x40',
    '',
    'void UartBegin(void)',
    '{',
    '    SCON = 0x40;',
    '    TMOD &= 0x0F;',
    '    TMOD |= 0x20;',
    '    TH1 = 0xFA;',
    '    TL1 = 0xFA;',
    '    TR1 = 1;',
    '}',
    '',
    'void UartPutChar(unsigned char c)',
    '{',
    '    SBUF = c;',
    '    while (TI == 0) {',
    '    }',
    '    TI = 0;',
    '}',
    '',
    'void UartHex(unsigned char v)',
    '{',
    '    unsigned char hi = v >> 4;',
    '    unsigned char lo = v & 0x0F;',
    '',
    '    UartPutChar(hi < 10 ? 0x30 + hi : 0x37 + hi);',
    '    UartPutChar(lo < 10 ? 0x30 + lo : 0x37 + lo);',
    '}',
    '',
    '/* 发一条命令，等 MSIF 置位就算完成；返回值里 bit1 是 MSACKI（1 = 从机没应答） */',
    'unsigned char I2cRun(unsigned char cmd)',
    '{',
    '    I2CMSCR = cmd;',
    '    while ((I2CMSST & MSIF) == 0) {',
    '    }',
    '    return I2CMSST;',
    '}',
    '',
    'void I2cWrite(unsigned char addr, unsigned char dat)',
    '{',
    '    I2CTXD = 0xA0;          /* 写地址 */',
    '    I2cRun(0x09);           /* START + 发字节 + 收应答 */',
    '    I2CTXD = addr;',
    '    I2cRun(0x02);           /* 发字地址 */',
    '    I2CTXD = dat;',
    '    I2cRun(0x02);           /* 发数据 */',
    '    I2cRun(0x06);           /* STOP */',
    '}',
    '',
    'unsigned char I2cRead(unsigned char addr)',
    '{',
    '    unsigned char v;',
    '',
    '    I2CTXD = 0xA0;',
    '    I2cRun(0x09);           /* START + 写地址 */',
    '    I2CTXD = addr;',
    '    I2cRun(0x02);           /* 先写字地址 */',
    '    I2CTXD = 0xA1;',
    '    I2cRun(0x09);           /* 重复 START + 读地址 */',
    '    I2cRun(0x0C);           /* 收一个字节 + 非应答 */',
    '    v = I2CRXD;',
    '    I2cRun(0x06);           /* STOP */',
    '    return v;',
    '}',
    '',
    'void main(void)',
    '{',
    '    unsigned char v;',
    '',
    '    I2CCFG = 0xC0;          /* ENI2C=1、MSSL=1，时钟取最快 */',
    '    UartBegin();',
    '    I2cWrite(0x10, 0x5A);',
    '    v = I2cRead(0x10);',
    '    UartPutChar(0x49);      /* I */',
    '    UartPutChar(0x32);      /* 2 */',
    '    UartPutChar(0x43);      /* C */',
    '    UartPutChar(0x3A);      /* : */',
    '    UartHex(v);',
    '    UartPutChar(0x0D);',
    '    UartPutChar(0x0A);',
    '    P2 = ~v;                /* 读回来的值直接上板：0x5A 时 P2 显示 A5 */',
    '    while (1) {',
    '    }',
    '}'
  ].join('\n');

  function openI2cDemo() {
    flushSave();
    openBlankProject(true, 'stc8a8k64s4a12');
    project.name = 'I2C 示例：AT24C02 读写';
    var f = fileOf('main.c');
    if (f) { f.content = I2C_DEMO_CODE; f.dirty = false; }
    codeEl.value = I2C_DEMO_CODE;
    histReset('main.c', I2C_DEMO_CODE);
    refreshGutter();
    paintCode();
    saveProject();
    buildLine('I2C 示例：先向 AT24C02 的 0x10 写 0x5A，再读回来打印 hex，并把值取反送到 P2。', 'dim');
    state = 'stopped';
    if (!build()) {
      setPage('code');
      return;
    }
    state = 'running';
    pausedAtBp = false;
    setStatus('running', '运行中');
    updateButtons();
    renderDebug();
    setPage('board');
    log('I2C 示例已载入并开始运行：看右侧「硬件 I2C · AT24C02」卡片和下方串口（应打印 I2C:5A）。', 'dim');
  }

  var EPWM_DEMO_CODE = [
    '/* 增强型 PWM 示例：8 路通道各自一组翻转点，PWM0~3 用默认 P2 口，',
    '   PWM4 切到 P1.4、PWM5 切到 P6.5，演示 Cn_S 引脚切换。 */',
    '#include <reg52.h>',
    '',
    'sfr P_SW2  = 0xBA;',
    'sfr PWMCR  = 0xFE;',
    'sfr PWMFDCR = 0xF7;',
    '',
    '/* 扩展区寄存器只能用绝对地址访问 */',
    '#define PWMCH  (*(unsigned char volatile xdata *)0xFFF0)',
    '#define PWMCL  (*(unsigned char volatile xdata *)0xFFF1)',
    '#define PWMCKS (*(unsigned char volatile xdata *)0xFFF2)',
    '#define PWM0T1H (*(unsigned char volatile xdata *)0xFF00)',
    '#define PWM0T1L (*(unsigned char volatile xdata *)0xFF01)',
    '#define PWM0T2H (*(unsigned char volatile xdata *)0xFF02)',
    '#define PWM0T2L (*(unsigned char volatile xdata *)0xFF03)',
    '#define PWM0CR  (*(unsigned char volatile xdata *)0xFF04)',
    '#define PWM1T1H (*(unsigned char volatile xdata *)0xFF10)',
    '#define PWM1T1L (*(unsigned char volatile xdata *)0xFF11)',
    '#define PWM1T2H (*(unsigned char volatile xdata *)0xFF12)',
    '#define PWM1T2L (*(unsigned char volatile xdata *)0xFF13)',
    '#define PWM1CR  (*(unsigned char volatile xdata *)0xFF14)',
    '#define PWM2T1H (*(unsigned char volatile xdata *)0xFF20)',
    '#define PWM2T1L (*(unsigned char volatile xdata *)0xFF21)',
    '#define PWM2T2H (*(unsigned char volatile xdata *)0xFF22)',
    '#define PWM2T2L (*(unsigned char volatile xdata *)0xFF23)',
    '#define PWM2CR  (*(unsigned char volatile xdata *)0xFF24)',
    '#define PWM3T1H (*(unsigned char volatile xdata *)0xFF30)',
    '#define PWM3T1L (*(unsigned char volatile xdata *)0xFF31)',
    '#define PWM3T2H (*(unsigned char volatile xdata *)0xFF32)',
    '#define PWM3T2L (*(unsigned char volatile xdata *)0xFF33)',
    '#define PWM3CR  (*(unsigned char volatile xdata *)0xFF34)',
    '#define PWM4T1H (*(unsigned char volatile xdata *)0xFF40)',
    '#define PWM4T1L (*(unsigned char volatile xdata *)0xFF41)',
    '#define PWM4T2H (*(unsigned char volatile xdata *)0xFF42)',
    '#define PWM4T2L (*(unsigned char volatile xdata *)0xFF43)',
    '#define PWM4CR  (*(unsigned char volatile xdata *)0xFF44)',
    '#define PWM5T1H (*(unsigned char volatile xdata *)0xFF50)',
    '#define PWM5T1L (*(unsigned char volatile xdata *)0xFF51)',
    '#define PWM5T2H (*(unsigned char volatile xdata *)0xFF52)',
    '#define PWM5T2L (*(unsigned char volatile xdata *)0xFF53)',
    '#define PWM5CR  (*(unsigned char volatile xdata *)0xFF54)',
    '',
    'void main(void)',
    '{',
    '    P_SW2 = 0x80;             /* 打开扩展 SFR 区 */',
    '    PWMCKS = 0x00;            /* PWM 时钟 = SYSclk/1 */',
    '    PWMCH = 0x0F;             /* 周期 0x0FFF，12 MHz 下约 2930 Hz */',
    '    PWMCL = 0xFF;',
    '',
    '    PWM0T1H = 0x02; PWM0T1L = 0x00;   /* 12.5% 处翻低 */',
    '    PWM0T2H = 0x06; PWM0T2L = 0x00;   /* 37.5% 处翻高 */',
    '    PWM0CR  = 0x80;',
    '',
    '    PWM1T1H = 0x04; PWM1T1L = 0x00;',
    '    PWM1T2H = 0x08; PWM1T2L = 0x00;',
    '    PWM1CR  = 0xC0;           /* CnINI=1：从高电平开始 */',
    '',
    '    PWM2T1H = 0x01; PWM2T1L = 0x00;',
    '    PWM2T2H = 0x07; PWM2T2L = 0x00;',
    '    PWM2CR  = 0x80;',
    '',
    '    PWM3T1H = 0x07; PWM3T1L = 0x40;   /* 和 PWM2 错开 0x40 个计数 */',
    '    PWM3T2H = 0x00; PWM3T2L = 0xF0;',
    '    PWM3CR  = 0xC0;',
    '',
    '    PWM4T1H = 0x03; PWM4T1L = 0x00;',
    '    PWM4T2H = 0x0C; PWM4T2L = 0x00;',
    '    PWM4CR  = 0x88;           /* Cn_S=01：切到 P1.4 */',
    '',
    '    PWM5T1H = 0x05; PWM5T1L = 0x00;',
    '    PWM5T2H = 0x0A; PWM5T2L = 0x00;',
    '    PWM5CR  = 0x90;           /* Cn_S=10：切到 P6.5 */',
    '',
    '    P_SW2 = 0x00;',
    '    PWMCR = 0x80;             /* ENPWM=1：计数器从 0 开始跑 */',
    '    /* 故障检测待命：低有效、桥臂输出高阻；按住板上的「注入故障」就停驱动 */',
    '    PWMFDCR = 0x72;',
    '    while (1) {',
    '    }',
    '}'
  ].join('\n');

  function openEpwmDemo() {
    flushSave();
    openBlankProject(true, 'stc8a8k64s4a12');
    project.name = 'PWM 示例：8 通道增强型 PWM';
    var f = fileOf('main.c');
    if (f) { f.content = EPWM_DEMO_CODE; f.dirty = false; }
    codeEl.value = EPWM_DEMO_CODE;
    histReset('main.c', EPWM_DEMO_CODE);
    refreshGutter();
    paintCode();
    saveProject();
    buildLine('PWM 示例：周期 0x0FFF，6 路不同占空比，PWM4/PWM5 分别切到 P1.4 与 P6.5。', 'dim');
    state = 'stopped';
    if (!build()) {
      setPage('code');
      return;
    }
    state = 'running';
    pausedAtBp = false;
    setStatus('running', '运行中');
    updateButtons();
    renderDebug();
    setPage('board');
    log('增强型 PWM 示例已载入并开始运行：看右侧「增强型 PWM · 8 通道」卡片的占空比与引脚。', 'dim');
  }

  /* ETADC 示例：PWM 计数器走到 TADC 时硬件自己发 ADC 启动，软件只管读结果，
     把 12 位采样值从串口按十六进制打出来。板上的 ADC0 滑杆就是「电位器」。 */
  var EPWM_ADC_DEMO_CODE = [
    '/* PWM 触发 ADC 示例：PWM0 以 50% 占空比运行，计数器走到 TADC 时',
    '   由硬件给 ADC 置 START；主循环只等 FLAG、读 12 位结果，从串口打出来。',
    '   把开发板上的 ADC0 滑杆当电位器拖动，串口数值会跟着变。 */',
    '#include <reg52.h>',
    '',
    'sfr P_SW2   = 0xBA;',
    'sfr PWMCR   = 0xFE;',
    'sfr PWMCFG  = 0xF1;',
    'sfr PWMIF   = 0xF6;',
    'sfr ADCCFG  = 0xDE;',
    'sfr ADC_CONTR = 0xBC;',
    'sfr ADC_RES   = 0xBD;',
    'sfr ADC_RESL  = 0xBE;',
    '',
    '/* 扩展区寄存器只能用绝对地址访问 */',
    '#define PWMCH  (*(unsigned char volatile xdata *)0xFFF0)',
    '#define PWMCL  (*(unsigned char volatile xdata *)0xFFF1)',
    '#define PWMCKS (*(unsigned char volatile xdata *)0xFFF2)',
    '#define TADCPH (*(unsigned char volatile xdata *)0xFFF3)',
    '#define TADCPL (*(unsigned char volatile xdata *)0xFFF4)',
    '#define PWM0T1H (*(unsigned char volatile xdata *)0xFF00)',
    '#define PWM0T1L (*(unsigned char volatile xdata *)0xFF01)',
    '#define PWM0CR  (*(unsigned char volatile xdata *)0xFF04)',
    '',
    'void UartBegin(void)',
    '{',
    '    SCON = 0x40;             /* 方式 1，只发不收 */',
    '    TMOD &= 0x0F;',
    '    TMOD |= 0x20;            /* T1 方式 2：8 位自动重装 */',
    '    TH1 = 0xFA;',
    '    TL1 = 0xFA;',
    '    TR1 = 1;',
    '}',
    '',
    'void UartPutChar(unsigned char c)',
    '{',
    '    SBUF = c;',
    '    while (TI == 0) {',
    '    }',
    '    TI = 0;',
    '}',
    '',
    'void UartHex(unsigned char v)',
    '{',
    '    unsigned char hi = v >> 4;',
    '    unsigned char lo = v & 0x0F;',
    '',
    '    UartPutChar(hi < 10 ? 0x30 + hi : 0x37 + hi);',
    '    UartPutChar(lo < 10 ? 0x30 + lo : 0x37 + lo);',
    '}',
    '',
    'volatile unsigned int PwmTicks;      /* PWM0 翻低中断（中断 22）来了几次 */',
    '',
    'void PwmIsr(void) interrupt 22',
    '{',
    '    if (PWMIF & 0x01) {              /* C0IF：PWM0 的 T1 翻转 */',
    '        PWMIF = 0x01;                /* 写 1 清这一位 */',
    '        PwmTicks++;',
    '    }',
    '}',
    '',
    'void main(void)',
    '{',
    '    unsigned int v;',
    '',
    '    UartBegin();',
    '    ADC_CONTR = 0x80;        /* POWER=1，通道 0（P1.0 / ADC0 滑杆） */',
    '    ADCCFG = 0x2F;           /* 12 位、RESFMT=0、转换时钟最快 */',
    '',
    '    P_SW2 = 0x80;',
    '    PWMCKS = 0x00;           /* PWM 时钟 = SYSclk/1 */',
    '    PWMCH = 0x03;            /* 周期 0x03FF */',
    '    PWMCL = 0xFF;',
    '    PWM0T1H = 0x02; PWM0T1L = 0x00;   /* 50% 处翻低，卡片上看得到波形 */',
    '    PWM0CR  = 0x85;          /* ENC0O + EC0I + EC0T1SI：翻低就进中断 22 */',
    '    TADCPH = 0x02; TADCPL = 0x00;     /* 计数到 0x0200 时发 ADC 启动 */',
    '    PWMCFG |= 0x40;          /* ETADC=1：PWM 硬件负责置 START */',
    '    PWMCR = 0x80;            /* ENPWM=1，计数器开跑 */',
    '    P_SW2 = 0x00;',
    '    EA = 1;',
    '',
    '    UartPutChar(0x41);       /* A */',
    '    UartPutChar(0x44);       /* D */',
    '    UartPutChar(0x43);       /* C */',
    '    UartPutChar(0x3A);       /* : */',
    '',
    '    while (1) {',
    '        if (ADC_CONTR & 0x20) {          /* ADC_FLAG：一次转换完成 */',
    '            v = ((unsigned int)ADC_RES << 4) | (ADC_RESL >> 4);',
    '            ADC_CONTR &= ~0x20;          /* 写 0 清 FLAG，等下一次触发 */',
    '            UartHex((unsigned char)(v >> 8));',
    '            UartHex((unsigned char)v);',
    '            UartPutChar(0x20);           /* 空格 */',
    '            UartPutChar(0x49);           /* I */',
    '            UartPutChar(0x52);           /* R */',
    '            UartPutChar(0x51);           /* Q */',
    '            UartPutChar(0x3A);           /* : */',
    '            UartHex((unsigned char)(PwmTicks >> 8));',
    '            UartHex((unsigned char)PwmTicks);',
    '            UartPutChar(0x0D);',
    '            UartPutChar(0x0A);',
    '        }',
    '    }',
    '}'
  ].join('\n');

  function openEpwmAdcDemo() {
    flushSave();
    openBlankProject(true, 'stc8a8k64s4a12');
    project.name = 'PWM 示例：PWM 触发 ADC 采样';
    var f = fileOf('main.c');
    if (f) { f.content = EPWM_ADC_DEMO_CODE; f.dirty = false; }
    codeEl.value = EPWM_ADC_DEMO_CODE;
    histReset('main.c', EPWM_ADC_DEMO_CODE);
    refreshGutter();
    paintCode();
    saveProject();
    buildLine('PWM 触发 ADC 示例：周期 0x03FF，TADC=0x0200，串口按 12 位十六进制打采样值。', 'dim');
    state = 'stopped';
    if (!build()) {
      setPage('code');
      return;
    }
    state = 'running';
    pausedAtBp = false;
    setStatus('running', '运行中');
    updateButtons();
    renderDebug();
    setPage('board');
    log('PWM 触发 ADC 示例已运行：卡片会显示 ETADC 与 TADC；拖板上 ADC0 滑杆看串口数值变化。', 'dim');
  }

  /* 打字时不必每个字都序列化整个工程，攒 300ms 再写一次 */
  var saveTimer = null;
  function saveProjectSoon() {
    if (project.fs) { saveProject(); return; }
    if (saveTimer) return;
    saveTimer = setTimeout(function () {
      saveTimer = null;
      saveProject();
    }, 300);
  }
  function flushSave() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; saveProject(); }
  }
  function saveCode() {
    /* 浏览器内工程按 free 键自动保存；磁盘模式由 saveProjectSoon 分流 */
    saveProjectSoon();
  }

  /* ---------------- 06 时序图（逻辑分析仪） ----------------
     数据来自 hw.trace：每次电平真的变化才记一条 {t, port, v}。
     默认「全程」：从本次运行 0ms 一直画到当前/结束时刻，这次跑过的所有变化都在图上。
     200ms / 1s / 5s 是以当前时刻为右端的局部放大，用来看密集扫描的细节。
     横轴是虚拟时间；build() 会重建硬件对象，波形随新一次运行自动清空。
  ------------------------------------------------------------------ */
  var scopeCanvas = $('scope');
  var scopeScroll = $('scope-scroll'), scopeSpacer = $('scope-spacer');
  var scopeSpan = 0;                 /* 0 = 全程 */
  var scopeZoom = 0;                 /* 横向缩放：0 = 适应窗口，>0 = 每毫秒多少像素 */
  var PORT_ORDER = ['P0', 'P1', 'P2', 'P3', 'U1', 'U2'];
  var PIN_PORTS = ['P0', 'P1', 'P2', 'P3'];
  function scopePortBits(p) { return p.charAt(0) === 'P' ? 8 : 1; }
  function portLabel(p) {
    return p === 'U1' ? 'U1 TX' : (p === 'U2' ? 'U2 TX' : p);
  }
  var scopeView = null;              /* 最近一次绘制的几何与数据，供鼠标交互换算 */
  var scopeHoverT = null;
  var scopeCursorA = null, scopeCursorB = null;
  var hasUserDelay = false;          /* 用户自定义了 Delay()，但被内置加速版覆盖 */

  /* 不替用户改视图，只更新提示文字；变化特别密时建议切局部窗口 */
  function autoSpan() {
    syncSpanButtons();
    var hint = $('scope-hint');
    if (!hint) return;
    var txt;
    if (scopeSpan !== 0) {
      txt = '最近 ' + fmtMs(scopeSpan) + ' 的局部放大 · 点「全程」看整次运行';
    } else {
      var tr = (hw && hw.trace) || [];
      var now = vm ? vm.vtime : 0;
      txt = (tr.length && now > 50 && tr.length / now > 0.12)
        ? '整次运行完整波形 · 密集处点 200 ms 看细节 · 点击图放光标量时间'
        : '整次运行完整波形 · 点击图放光标量时间 · 可导出 PNG / CSV';
    }
    if (hint.textContent !== txt) hint.textContent = txt;
  }

  function syncSpanButtons() {
    var segEl = $('scope-span');
    if (!segEl || !segEl.querySelectorAll) return;
    var btns = segEl.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) {
      var ms = parseInt(btns[i].dataset && btns[i].dataset.ms, 10);
      if (btns[i].classList) btns[i].classList.toggle('on', ms === scopeSpan);
    }
  }

  function fmtMs(v) {
    if (v >= 1000) return (v / 1000).toFixed(v >= 10000 ? 0 : 1) + ' s';
    return Math.round(v) + ' ms';
  }

  function updateScopeInfo(now, changes, lanes) {
    var el = $('scope-info');
    if (!el) return;
    var view = scopeSpan === 0 ? '全程 0 → ' + fmtMs(now) : '最近 ' + fmtMs(scopeSpan);
    el.textContent = view + ' · 电平变化 ' + changes + ' 条 · 引脚线 ' + lanes + ' 条'
      + (scopeZoom > 0 ? ' · 横向 ' + scopeZoom + 'px/ms（拖下方滚动条看）' : '')
      + (hw && hw.traceCompacted ? ' · 密集段已抽稀' : '')
      + (state === 'running' ? ' · 记录中' : ' · 本次运行已结束')
      + (scopeCursorA != null && scopeCursorB != null
          ? ' · 光标 A→B ' + fmtMs(Math.abs(scopeCursorB - scopeCursorA)) : '')
      + (scopeCursorA != null && scopeCursorB == null ? ' · 已放 A 光标（再点一下放 B）' : '');
  }

  /* 某一时刻某端口的字节值：在该端口的有序记录里二分找最后一条 <= t */
  function scopeValueByte(port, t) {
    if (!scopeView) return 255;
    var arr = scopeView.seg[port] || [];
    var lo = 0, hi = arr.length - 1, v = scopeView.start[port];
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (arr[mid].t <= t) { v = arr[mid].v; lo = mid + 1; }
      else hi = mid - 1;
    }
    return v;
  }
  /* 波形区专用：取值可能是 undefined，先兜成 0 再格式化成两位十六进制 */
  function hex2Byte(v) { return '0x' + ('0' + (v & 0xFF).toString(16).toUpperCase()).slice(-2); }

  /* 悬停竖线与端口读数、A/B 光标与 Δt，全部画在波形之上 */
  function drawScopeOverlay(ctx, W, H) {
    var v = scopeView;
    if (!v) return;
    function xAt(t) { return v.padL + (t - v.t0) / v.dur * v.plotW; }
    function line(t, color, dash) {
      var x = xAt(t);
      if (x < v.padL || x > v.padL + v.plotW) return;
      if (ctx.save) ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      if (dash && ctx.setLineDash) ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(x + 0.5, 6); ctx.lineTo(x + 0.5, H - 16); ctx.stroke();
      if (dash && ctx.setLineDash) ctx.setLineDash([]);
      if (ctx.restore) ctx.restore();
    }
    function tag(x, y, text, color) {
      ctx.font = '10px "Cascadia Mono", Consolas, monospace';
      var w = ctx.measureText ? ctx.measureText(text).width : text.length * 6;
      var bx = Math.max(2, Math.min(W - w - 10, x + 5));
      ctx.fillStyle = 'rgba(20, 22, 27, .88)';
      if (ctx.fillRect) ctx.fillRect(bx - 3, y - 10, w + 8, 15);
      ctx.fillStyle = color;
      ctx.textAlign = 'left';
      ctx.fillText(text, bx, y + 1);
    }
    if (scopeCursorA != null) line(scopeCursorA, 'rgba(120, 200, 255, .9)', false);
    if (scopeCursorB != null) line(scopeCursorB, 'rgba(240, 190, 100, .9)', false);
    if (scopeCursorA != null && scopeCursorB != null) {
      tag((xAt(scopeCursorA) + xAt(scopeCursorB)) / 2, 18,
        'Δt ' + fmtMs(Math.abs(scopeCursorB - scopeCursorA)), '#f0be64');
    } else if (scopeCursorA != null) {
      tag(xAt(scopeCursorA), 18, 'A ' + fmtMs(scopeCursorA), '#78c8ff');
    }
    if (scopeHoverT != null) {
      line(scopeHoverT, 'rgba(228, 234, 242, .45)', true);
      var s = 't ' + fmtMs(scopeHoverT);
      for (var i = 0; i < PIN_PORTS.length; i++) {
        var p = PIN_PORTS[i];
        s += '  ' + p + ' ' + hex2Byte(scopeValueByte(p, scopeHoverT));
      }
      tag(xAt(scopeHoverT), 34, s, 'rgba(228, 234, 242, .92)');
    }
    ctx.textAlign = 'left';
  }

  function drawScope() {
    var c = scopeCanvas, sc = scopeScroll, sp = scopeSpacer;
    if (curPage !== 'scope' || !c || !c.getContext || !sc) return;
    var ctx = c.getContext('2d');
    if (!ctx) return;
    /* 画布固定为可视区大小：内容多大由 spacer 决定（撑出滚动条），
       滚动偏移换算成可见时间窗口，每次只画看得见的那一片。 */
    var W = sc.clientWidth, H = sc.clientHeight;
    if (!W || !H) return;
    var dpr = window.devicePixelRatio || 1;
    var bw = Math.round(W * dpr), bh = Math.round(H * dpr);
    if (c.width !== bw) c.width = bw;
    if (c.height !== bh) c.height = bh;
    c.style.width = W + 'px';
    c.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    var tr = (hw && hw.trace) || [];
    /* vm 被清掉时仍按最后一条变化定右端，波形不会突然缩回去 */
    var now = Math.max(vm ? vm.vtime : 0, tr.length ? tr[tr.length - 1].t : 0);
    /* 一次都没跑过时显示引导文字；有数据后交给 canvas 自己画 */
    var emptyEl = $('scope-empty');
    if (emptyEl) emptyEl.hidden = tr.length > 0;
    /* 窗口左端：全程从 0 起；局部以当前时刻为右端回看 N ms */
    var t0 = scopeSpan === 0 ? 0 : Math.max(0, now - scopeSpan);
    if (scopeSpan !== 0 && tr.length && tr[0].t > t0) t0 = tr[0].t;
    var winDur = Math.max(1, now - t0);

    var padL = 42, padR = 10, padT = 8, padB = 15;
    var visW = Math.max(10, W - padL - padR);
    var visH = Math.max(10, H - padT - padB);

    /* 一趟扫完：start = 窗口左端的起始电平，base = 滚动值用来统计每位翻转次数。
       两者必须分开，否则波形左端会错用「最后一遍」的电平。
       扫描按整个窗口做（泳道集合不随滚动变化），画只画可见片。 */
    var start = {}, base = {}, seg = {}, cnt = {};
    PORT_ORDER.forEach(function (p) {
      var n = scopePortBits(p);
      start[p] = n === 8 ? 255 : 1;
      base[p] = start[p];
      seg[p] = [];
      cnt[p] = [];
      for (var b = 0; b < n; b++) cnt[p][b] = 0;
    });
    for (var i = 0; i < tr.length; i++) {
      var e = tr[i];
      if (!base.hasOwnProperty(e.port)) continue;
      var pv = base[e.port];
      if (e.t < t0) { start[e.port] = e.v; base[e.port] = e.v; continue; }
      var d = pv ^ e.v;
      if (d) for (var bb = 0; bb < scopePortBits(e.port); bb++) if ((d >> bb) & 1) cnt[e.port][bb]++;
      seg[e.port].push(e);
      base[e.port] = e.v;
    }

    /* 泳道：所有变化过的位全列出来（最多 32 条），固定行高，纵向滚动查看 */
    var pool = {}, lanes = [];
    PORT_ORDER.forEach(function (p) {
      pool[p] = [];
      for (var b = scopePortBits(p) - 1; b >= 0; b--) if (cnt[p][b] > 0) pool[p].push(b);
    });
    var added = true;
    while (added) {
      added = false;
      for (var pi = 0; pi < PORT_ORDER.length; pi++) {
        var pp = PORT_ORDER[pi];
        if (pool[pp].length) {
          lanes.push({ port: pp, bit: pool[pp].shift() });
          added = true;
        }
      }
    }
    lanes.sort(function (a, b) {
      return a.port === b.port ? a.bit - b.bit : (a.port < b.port ? -1 : 1);
    });

    var laneH = 26;
    /* 内容尺寸：适应模式无横向滚动；放大后内容宽 = 窗口 × 每毫秒像素 */
    var contentW = scopeZoom > 0 ? Math.max(W, Math.round(padL + winDur * scopeZoom + padR)) : W;
    var contentH = Math.max(H, padT + lanes.length * laneH + padB + 2);
    if (sp && sp.style) {
      /* 运行中内容变宽时，若本来就在最右端就自动跟随，不用手动拖 */
      var atRight = sc.scrollLeft + sc.clientWidth >= (sp.offsetWidth || contentW) - 2;
      sp.style.width = contentW + 'px';
      sp.style.height = contentH + 'px';
      if (atRight && contentW > W) sc.scrollLeft = contentW - W;
    }
    var scrollX = sc.scrollLeft || 0, scrollY = sc.scrollTop || 0;
    /* canvas 是绝对定位、不参与内容布局：每次绘制把它挪回当前可视位置 */
    c.style.left = scrollX + 'px';
    c.style.top = scrollY + 'px';
    var plotScale = scopeZoom > 0 ? scopeZoom : visW / winDur;
    var t0v = t0 + scrollX / plotScale;      /* 可见窗口左端的时间 */
    var durV = visW / plotScale;             /* 可见窗口的时长 */
    /* 泳道 0 在画布上的 y：内容没超高时垂直居中（观感同旧版），超高后随滚动上移 */
    var top0 = contentH <= H
      ? padT + Math.max(0, (visH - lanes.length * laneH) / 2)
      : padT - scrollY;

    ctx.strokeStyle = 'rgba(255,255,255,.03)';
    ctx.lineWidth = 1;
    for (var g = 0; g <= 4; g++) {
      var gx = Math.round(padL + visW * g / 4) + 0.5;
      ctx.beginPath(); ctx.moveTo(gx, padT); ctx.lineTo(gx, padT + visH); ctx.stroke();
    }

    if (!lanes.length) {
      /* DOM 空状态已经给了引导文案时不再重复画在 canvas 上，
         否则深色主题下两行字会叠在一起。 */
      if (!emptyEl || emptyEl.hidden) {
        ctx.fillStyle = 'rgba(228,234,242,.3)';
        ctx.font = '11px "Microsoft YaHei", "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(now < 20 ? '点「运行」，这里会画出引脚电平的变化' : '这个时间窗口里没有任何引脚变化',
          padL + visW / 2, padT + visH / 2);
        ctx.textAlign = 'left';
      }
      scopeView = { t0: t0v, dur: durV, padL: padL, plotW: visW, now: now,
                    lanes: [], start: start, seg: seg };
      updateScopeInfo(now, tr.length, 0);
      return;
    }

    var sx = plotScale;
    ctx.font = '9.5px "Cascadia Mono", Consolas, monospace';

    for (var li = 0; li < lanes.length; li++) {
      var top = top0 + li * laneH;
      if (top + laneH < padT || top > H - padB) continue;   /* 可见区外的泳道跳过 */
      var ln = lanes[li];
      var hiY = Math.round(top + laneH * 0.3) + 0.5;
      var loY = Math.round(top + laneH * 0.74) + 0.5;
      ctx.fillStyle = 'rgba(228,234,242,.44)';
      ctx.fillText(ln.port === 'U1' || ln.port === 'U2'
        ? portLabel(ln.port) : (ln.port + '.' + ln.bit), 2, top + laneH / 2 + 3.5);

      var v = (start[ln.port] >> ln.bit) & 1;
      var arr = seg[ln.port];
      var lastX = -1;
      ctx.beginPath();
      ctx.moveTo(padL, v ? hiY : loY);
      for (var k = 0; k < arr.length; k++) {
        var ev = arr[k];
        var nv = (ev.v >> ln.bit) & 1;
        if (nv === v) continue;
        var x = padL + (ev.t - t0v) * sx;
        if (x > padL + visW) break;
        if (x < padL) { v = nv; continue; }
        /* 一个像素内塞了几十次翻转时合并成这一列的最终电平 */
        if (lastX >= 0 && x - lastX < 0.75) { v = nv; continue; }
        ctx.lineTo(x, v ? hiY : loY);
        ctx.lineTo(x, nv ? hiY : loY);
        v = nv;
        lastX = x;
      }
      ctx.lineTo(padL + visW, v ? hiY : loY);
      /* 波形用冰蓝描边，比纯白更像示波器；线宽略加，缩小时也看得清 */
      ctx.strokeStyle = 'rgba(143,208,255,.92)';
      ctx.lineWidth = 1.7;
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(228,234,242,.26)';
    ctx.font = '9px "Cascadia Mono", Consolas, monospace';
    ctx.fillText(scopeSpan === 0 && scrollX <= 0 ? '0' : fmtMs(t0v), padL, H - 4);
    var rightT = t0 + Math.min(winDur, (scrollX + visW) / plotScale);
    if (contentW <= W && scopeSpan === 0 && durV > 2) {
      ctx.textAlign = 'center';
      ctx.fillText(fmtMs(t0v + durV / 2), padL + visW / 2, H - 4);
    }
    ctx.textAlign = 'right';
    ctx.fillText(contentW <= W && scopeSpan !== 0 ? '现在' : fmtMs(rightT), W - padR, H - 4);
    ctx.textAlign = 'left';
    scopeView = { t0: t0v, dur: durV, padL: padL, plotW: visW, now: now,
                  lanes: lanes, start: start, seg: seg, rowH: laneH, top0: top0 };
    drawScopeOverlay(ctx, W, H);
    updateScopeInfo(now, tr.length, lanes.length);
  }


  (function () {
    var segEl = $('scope-span');
    if (!segEl || !segEl.addEventListener) return;
    segEl.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.dataset || t.dataset.ms == null) return;
      var v = parseInt(t.dataset.ms, 10);
      scopeSpan = isNaN(v) ? 0 : v;        /* 0 是「全程」，不能用 || 兜底 */
      autoSpan();
      if (scopeScroll && scopeZoom === 0) scopeScroll.scrollLeft = 0;
      drawScope();
    });
  })();

  /* 横向缩放：适应=整窗压进面板（无横向滚动条）；>0 时内容变宽，拖滚动条左右看细节 */
  (function () {
    var segEl = $('scope-zoom');
    if (!segEl || !segEl.addEventListener) return;
    segEl.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.dataset || t.dataset.zoom == null) return;
      var v = parseFloat(t.dataset.zoom);
      scopeZoom = isNaN(v) || v < 0 ? 0 : v;
      var btns = segEl.children || [];
      for (var i = 0; i < btns.length; i++) {
        if (btns[i].classList && btns[i].dataset && btns[i].dataset.zoom != null) {
          btns[i].classList.toggle('on', parseFloat(btns[i].dataset.zoom) === scopeZoom);
        }
      }
      if (scopeScroll && scopeZoom === 0) scopeScroll.scrollLeft = 0;
      drawScope();
    });
  })();

  /* 滚动条拖动：只重画可见窗口 */
  (function () {
    if (!scopeScroll || !scopeScroll.addEventListener) return;
    scopeScroll.addEventListener('scroll', function () {
      if (curPage === 'scope') drawScope();
    });
  })();

  (function () {
    if (!window.addEventListener) return;
    window.addEventListener('resize', function () {
      if (curPage === 'scope') drawScope();
    });
  })();

  /* 鼠标：悬停读端口值、单击放 A 光标、再点放 B 光标、双击清除 */
  (function () {
    var c = scopeCanvas;
    if (!c || !c.addEventListener) return;
    /* 吸附到最近的跳变沿：量两次翻转间隔多少 ms 时不用手抖对准 */
    function snapToEdge(t, tolPx) {
      var v = scopeView;
      if (!v || !v.seg) return t;
      var tol = (v.dur / Math.max(1, v.plotW)) * (tolPx || 6);
      var best = null, bd = tol;
      for (var i = 0; i < PORT_ORDER.length; i++) {
        var arr = v.seg[PORT_ORDER[i]] || [];
        var lo = 0, hi = arr.length;
        while (lo < hi) {
          var mid = (lo + hi) >> 1;
          if (arr[mid].t < t) lo = mid + 1; else hi = mid;
        }
        for (var k = lo - 1; k <= lo; k++) {
          if (k < 0 || k >= arr.length) continue;
          var d = Math.abs(arr[k].t - t);
          if (d < bd) { bd = d; best = arr[k].t; }
        }
      }
      return best == null ? t : best;
    }
    function tAt(e) {
      if (!scopeView) return null;
      var r = c.getBoundingClientRect ? c.getBoundingClientRect() : { left: 0 };
      var x = (e.clientX || 0) - (r.left || 0);
      var v = scopeView;
      if (x < v.padL || x > v.padL + v.plotW) return null;
      var t = Math.max(v.t0, Math.min(v.now, v.t0 + (x - v.padL) / v.plotW * v.dur));
      return snapToEdge(t, 6);
    }
    c.addEventListener('mousemove', function (e) {
      var t = tAt(e);
      if (t === scopeHoverT) return;
      scopeHoverT = t;
      if (curPage === 'scope') drawScope();
    });
    c.addEventListener('mouseleave', function () {
      scopeHoverT = null;
      if (curPage === 'scope') drawScope();
    });
    c.addEventListener('click', function (e) {
      var t = tAt(e);
      if (t == null) return;
      /* 第一下放 A，第二下放 B，第三下重新从 A 开始；双击统一清空 */
      if (scopeCursorA == null || scopeCursorB != null) {
        scopeCursorA = t; scopeCursorB = null;
      } else {
        scopeCursorB = t;
      }
      if (scopeCursorA != null && scopeCursorB != null && scopeCursorA > scopeCursorB) {
        var tmp = scopeCursorA; scopeCursorA = scopeCursorB; scopeCursorB = tmp;
      }
      if (curPage === 'scope') drawScope();
    });
    c.addEventListener('dblclick', function () {
      scopeCursorA = scopeCursorB = null;
      if (curPage === 'scope') drawScope();
    });
  })();

  /* 导出：PNG 存当前画面；CSV 存本次运行的全部电平变化，可直接用 Excel 打开 */
  function saveBlob(name, blob) {
    try {
      var a = document.createElement('a');
      if (!a || typeof URL === 'undefined' || !URL.createObjectURL) return;
      a.download = name;
      a.href = URL.createObjectURL(blob);
      if (a.click) a.click();
      setTimeout(function () {
        if (typeof URL !== 'undefined' && URL.revokeObjectURL) URL.revokeObjectURL(a.href);
      }, 2000);
    } catch (e) { log('导出失败：' + (e && e.message ? e.message : e), 'err'); }
  }
  (function () {
    var b = $('btn-scope-png');
    if (b && b.addEventListener) b.addEventListener('click', function () {
      if (!scopeCanvas || !scopeCanvas.toDataURL) return;
      if (curPage === 'scope') drawScope();
      try {
        var a = document.createElement('a');
        a.download = '51时序图.png';
        a.href = scopeCanvas.toDataURL('image/png');
        if (a.click) a.click();
      } catch (e) { log('导出 PNG 失败：' + (e && e.message ? e.message : e), 'err'); }
    });
    var c = $('btn-scope-csv');
    if (c && c.addEventListener) c.addEventListener('click', function () {
      var tr = (hw && hw.trace) || [];
      var lines = ['时间(ms),端口,十六进制,二进制'];
      for (var i = 0; i < tr.length; i++) {
        var e = tr[i];
        lines.push(e.t.toFixed(3) + ',' + e.port + ',' + hex2Byte(e.v) + ','
          + ('00000000' + e.v.toString(2)).slice(-8));
      }
      if (typeof Blob === 'undefined') { log('当前浏览器不支持导出 CSV。', 'err'); return; }
      saveBlob('51波形数据.csv', new Blob(['\ufeff' + lines.join('\r\n')],
        { type: 'text/csv;charset=utf-8' }));
      log('已导出 ' + tr.length + ' 条电平变化（CSV）。', 'dim');
    });
  })();

  /* ---------------- 分享链接：把当前代码压进 hash ---------------- */
  function b64enc(str) {
    var bytes = new TextEncoder().encode(str), bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64dec(str) {
    var t = str.replace(/-/g, '+').replace(/_/g, '/');
    while (t.length % 4) t += '=';
    var bin = atob(t), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  function copyText(t) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t);
    return new Promise(function (res, rej) {
      try {
        var ta = document.createElement('textarea');
        ta.value = t;
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (!ok) throw new Error('copy command rejected');
        res();
      } catch (e) { rej(e); }
    });
  }
  $('btn-share').onclick = function () {
    var base = String(location.href).split('#')[0];
    var cur = fileOf(project.active);
    if (cur) cur.content = codeEl.value;
    var url = base + '#p=' + b64enc(JSON.stringify({
      name: project.name, files: project.files,
      folders: project.folders, folderGroup: project.folderGroup,
      groups: project.groups, open: project.open, active: project.active
    })) + '&ro=1';
    copyText(url).then(function () {
      log('分享链接已复制，里面带着整个工程的 ' + project.files.length + ' 个文件（' + url.length + ' 个字符）。', 'ok');
    }, function () {
      log('浏览器不允许自动复制，请手动复制地址栏链接。', 'err');
    });
  };

  /* ---------------- 编辑器：语法高亮 / 行号 / 行标记 / 编译输出 ----------------
     高亮做法：把着色后的 HTML 放进 textarea 底下那层 <pre>，
     textarea 文字透明、只留光标，两层字体与行高完全一致，滚动同步。
  ------------------------------------------------------------------ */
  var hlEl = $('hl'), marksEl = $('marks');
  var errLine = 0;
  var focusLine = 1;
  var LINE_H = 23;
  /* 手机端正文放大到 16px 后行高变了，标记层和居中滚动都按实际行高来 */
  function syncLineH() {
    try {
      var lh = parseFloat(window.getComputedStyle(codeEl).lineHeight);
      if (lh > 0 && Math.abs(lh - LINE_H) > 0.1) {
        LINE_H = lh;
        document.documentElement.style.setProperty('--line-h', LINE_H + 'px');
        paintMarks();
        refreshGutter();
      }
    } catch (e) { /* 拿不到计算样式就保持 23 */ }
  }
  window.addEventListener('resize', function () { syncLineH(); updateCodeHint(); });

  var HL_KW = {}, HL_TY = {}, HL_REG = {};
  ('if else while for do switch case default break continue return sizeof typedef struct union enum '
    + 'static const extern volatile sbit sfr sfr16 bit data idata pdata xdata code reentrant '
    + 'interrupt using goto').split(' ').forEach(function (k) { HL_KW[k] = 1; });
  ('void char int short long float double unsigned signed').split(' ').forEach(function (k) { HL_TY[k] = 1; });
  ('TMOD TCON TH0 TH1 TL0 TL1 SCON SBUF IE IP PCON EA ET0 ET1 TR0 TR1 EX0 IT0 PSW ACC B DPTR').split(' ')
    .forEach(function (k) { HL_REG[k] = 1; });

  var HL_RE = /(\/\/[^\n]*)|(\/\*[\s\S]*?\*\/)|("(?:\\[\s\S]|[^"\\])*")|('(?:\\[\s\S]|[^'\\])*')|(^[ \t]*#[^\n]*)|(0[xX][0-9a-fA-F]+|\d+)|([A-Za-z_]\w*)/gm;

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function highlightC51(src) {
    var out = '', last = 0, m;
    HL_RE.lastIndex = 0;
    while ((m = HL_RE.exec(src)) !== null) {
      if (m.index > last) out += esc(src.slice(last, m.index));
      last = HL_RE.lastIndex;
      var cls = '';
      if (m[1] || m[2]) cls = 'hl-c';
      else if (m[3] || m[4]) cls = 'hl-s';
      else if (m[5]) cls = 'hl-p';
      else if (m[6]) cls = 'hl-n';
      else if (m[7]) {
        var w = m[7];
        if (HL_KW[w]) cls = 'hl-k';
        else if (HL_TY[w]) cls = 'hl-t';
        else if (HL_REG[w] || /^P[0-3](_[0-7])?$/.test(w)) cls = 'hl-r';
        else if (/^[ \t]*\(/.test(src.slice(HL_RE.lastIndex, HL_RE.lastIndex + 6))) cls = 'hl-f';
      }
      out += cls ? '<span class="' + cls + '">' + esc(m[0]) + '</span>' : esc(m[0]);
      if (m[0].length === 0) HL_RE.lastIndex++;
    }
    if (last < src.length) out += esc(src.slice(last));
    return out;
  }
  function paintCode() {
    if (!hlEl) return;
    /* 末尾补一个换行，保证最后一行有高度，和 textarea 对齐 */
    hlEl.innerHTML = highlightC51(codeEl.value) + '\n';
    syncCodeScroll();
  }
  function syncCodeScroll() {
    if (hlEl) { hlEl.scrollTop = codeEl.scrollTop; hlEl.scrollLeft = codeEl.scrollLeft; }
    if (marksEl) marksEl.style.transform = 'translateY(' + (-codeEl.scrollTop) + 'px)';
    updateCodeHint();
  }
  /* 窄屏下代码不自动换行，右侧渐隐 + 小标签提示还能横向滑；
     滑到最右端就收起，避免挡住最后几个字。 */
  function updateCodeHint() {
    var box = codeEl && codeEl.parentNode;
    if (!box || !box.classList) return;
    var max = codeEl.scrollWidth - codeEl.clientWidth;
    var show = max > 2 && codeEl.scrollLeft < max - 1;
    if (show) box.classList.add('h-overflow'); else box.classList.remove('h-overflow');
    var hint = $('code-hint');
    if (hint) {
      if (show) hint.removeAttribute('hidden'); else hint.setAttribute('hidden', '');
    }
  }
  function paintMarks() {
    if (!marksEl) return;
    var html = '';
    var pad = 12;
    var total = codeEl.value.split('\n').length;
    var showErr = errLine && (!errFile || errFile === project.active);
    if (showErr) html += '<i class="err" style="top:' + (pad + (errLine - 1) * LINE_H) + 'px"></i>';
    var loc = (vm && (state === 'running' || state === 'paused')) ? mapUnitLine(vm.line) : null;
    /* 换了文件或程序还没同步时，行号可能落在文件外面，别在空白处画一条色带 */
    if (loc && loc.line && loc.line <= total && loc.file === project.active && loc.line !== errLine) {
      html += '<i class="cur" style="top:' + (pad + (loc.line - 1) * LINE_H) + 'px"></i>';
    }
    if (marksEl.innerHTML !== html) marksEl.innerHTML = html;
  }
  function updateCursor() {
    var cf = $('cur-file');
    if (cf) cf.textContent = project.active || '（没有打开的文件）';
    syncEncodingUi();
    var el = $('cur-line');
    if (!el) return;
    var upto = codeEl.value.slice(0, codeEl.selectionStart);
    var line = upto.split('\n').length;
    var col = upto.length - upto.lastIndexOf('\n');
    markFocusGutter(line);
    el.textContent = '行 ' + line + '，列 ' + col;
    paintMarks();
  }
  /* 回车自动缩进 / Tab / 注释都走 applyEdit，按键的默认动作被 preventDefault，
     浏览器不会像普通输入那样把光标自动滚进视野，所以按光标所在行手动滚一次 */
  function ensureCaretVisible() {
    var upto = codeEl.value.slice(0, codeEl.selectionStart);
    var lineNo = upto.split('\n').length;
    /* 测试环境的 DOM 桩没有 getComputedStyle，退回到和 CSS 一致的 12px */
    var padTop = 12, padBottom = 12;
    if (typeof window.getComputedStyle === 'function') {
      var cs = window.getComputedStyle(codeEl);
      padTop = parseFloat(cs.paddingTop) || 0;
      padBottom = parseFloat(cs.paddingBottom) || 0;
    }
    var lineTop = padTop + (lineNo - 1) * LINE_H;
    var lineBottom = lineTop + LINE_H;
    var viewTop = codeEl.scrollTop;
    var viewBottom = viewTop + codeEl.clientHeight - padBottom;
    if (lineBottom > viewBottom) {
      codeEl.scrollTop = viewTop + (lineBottom - viewBottom);
    } else if (lineTop < viewTop + padTop) {
      codeEl.scrollTop = Math.max(0, lineTop - padTop);
    }
    syncCodeScroll();
  }
  function gotoFileLine(file, n) {
    if (file && file !== project.active) openFile(file);
    gotoLine(n);
  }
  function gotoLine(n) {
    var lines = codeEl.value.split('\n');
    var pos = 0;
    for (var i = 0; i < n - 1 && i < lines.length; i++) pos += lines[i].length + 1;
    codeEl.focus();
    codeEl.selectionStart = codeEl.selectionEnd = Math.min(pos, codeEl.value.length);
    codeEl.scrollTop = Math.max(0, (n - 1) * LINE_H - codeEl.clientHeight / 2);
    syncCodeScroll();
    updateCursor();
  }

  /* 编译输出：仿 IDE 的 Build Output，错误行可点 */
  var problems = [];
  var probFilter = 'all';

  function clearBuild() {
    var h = $('build-log');
    if (h) h.innerHTML = '';
    problems = [];
    probFilter = 'all';
    renderProblems();
  }
  function addProblem(level, file, line, msg) {
    var m = String(msg == null ? '' : msg);
    var hint = '';
    try { hint = typeof diagnose === 'function' ? diagnose(m) : ''; } catch (e) { hint = ''; }
    problems.push({ level: level, file: file || '', line: line || 0, msg: m, hint: hint });
  }
  /* 运行期错误：同样进问题列表，并附一句修改建议 */
  function addRunProblem(msg, file, line) {
    var hint = '';
    try { hint = typeof diagnose === 'function' ? diagnose(msg) : ''; } catch (e) { hint = ''; }
    if (hint) buildLine('建议：' + hint, 'warn');
    addProblem('error', file || '', line || 0, msg);
    renderProblems();
  }
  /* 问题列表只属于「编译输出」页：切到调试/串口时收起，
     否则报错列表会占满整个输出区，把调用栈和串口内容压到只剩一条缝。 */
  function syncBuildProblems() {
    var host = $('build-problems');
    if (!host) return;
    var log = $('build-log');
    host.hidden = !problems.length || !!(log && log.hidden);
  }
  /* 结构化问题列表：级别 / 文件 / 行 / 说明；点一行跳到源码对应位置 */
  function renderProblems() {
    var host = $('build-problems');
    if (!host) return;
    if (!problems.length) {
      host.innerHTML = '';
      syncBuildProblems();
      return;
    }
    host.hidden = false;
    host.innerHTML = '';
    var nErr = problems.filter(function (p) { return p.level === 'error'; }).length;
    var nWarn = problems.length - nErr;

    var bar = document.createElement('div');
    bar.className = 'prob-filter';
    [['all', '全部 ' + problems.length], ['error', '错误 ' + nErr], ['warn', '警告 ' + nWarn]]
      .forEach(function (it) {
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = it[1];
        if (probFilter === it[0]) b.className = 'on';
        b.addEventListener('click', function () { probFilter = it[0]; renderProblems(); });
        bar.appendChild(b);
      });
    host.appendChild(bar);

    var head = document.createElement('div');
    head.className = 'prob-row prob-head';
    ['级别', '文件', '行', '说明'].forEach(function (t) {
      var s = document.createElement('span');
      s.textContent = t;
      head.appendChild(s);
    });
    host.appendChild(head);

    problems.filter(function (p) {
      return probFilter === 'all' || p.level === probFilter;
    }).forEach(function (p) {
      var row = document.createElement('div');
      row.className = 'prob-row ' + (p.level === 'error' ? 'err' : 'warn');
      var a = document.createElement('span');
      a.className = 'lvl';
      a.textContent = p.level === 'error' ? '错误' : '警告';
      var b = document.createElement('span');
      b.textContent = p.file || '-';
      var c = document.createElement('span');
      c.textContent = p.line ? String(p.line) : '-';
      var d = document.createElement('span');
      d.className = 'msg';
      d.textContent = p.msg;
      row.appendChild(a);
      row.appendChild(b);
      row.appendChild(c);
      row.appendChild(d);
      if (p.hint) {
        var hintEl = document.createElement('span');
        hintEl.className = 'prob-hint';
        hintEl.textContent = '建议：' + p.hint;
        row.appendChild(hintEl);
      }
      if (p.line) {
        row.addEventListener('click', function () { gotoFileLine(p.file || project.active, p.line); });
      }
      host.appendChild(row);
    });
    syncBuildProblems();
  }
  function buildLine(text, cls, line, file) {
    var host = $('build-log');
    if (!host) return;
    var d = document.createElement('div');
    if (cls) d.className = cls;
    d.textContent = text;
    if (line) {
      d.dataset.line = line;
      d.addEventListener('click', function () { gotoFileLine(file || project.active, line); });
    }
    host.appendChild(d);
    host.scrollTop = host.scrollHeight;
  }
  function setBuildSum(text, cls) {
    var el = $('build-sum');
    if (!el) return;
    el.textContent = text;
    el.style.color = cls === 'err' ? '#ff8f7e' : (cls === 'ok' ? '#4ad79c' : '');
  }

  /* ---------- SFR 寄存器面板：十六进制值 + 位域，参考 EdSim51 的位域视图 ---------- */
  var SFR_VIEW = ['TMOD', 'TCON', 'IE', 'SCON', 'PSW', 'ACC'];
  var SFR_BIT_NAMES = {
    TCON: ['IT0', 'IE0', 'IT1', 'IE1', 'TR0', 'TF0', 'TR1', 'TF1'],
    IE: ['EX0', 'ET0', 'EX1', 'ET1', 'ES', '', '', 'EA'],
    SCON: ['RI', 'TI', 'RB8', 'TB8', 'REN', 'SM2', 'SM1', 'SM0'],
    PSW: ['P', '', 'OV', 'RS0', 'RS1', 'F0', 'AC', 'CY'],
    TMOD: ['M0', 'M1', 'C/T', 'GATE', 'M0', 'M1', 'C/T', 'GATE']
  };
  var sfrSig = '';
  function renderSfr() {
    var host = $('sfr');
    if (!host) return;
    if (!vm) {
      if (sfrSig !== 'none') {
        host.innerHTML = '<div class="sfr-empty">运行后显示 TMOD / TCON / IE 等寄存器的值和每一位</div>';
        sfrSig = 'none';
      }
      return;
    }
    var vals = [], i;
    for (i = 0; i < SFR_VIEW.length; i++) vals.push((vm.sfr[SFR_VIEW[i]] || 0) & 0xff);
    var t0 = ((vm.sfr.TH0 || 0) << 8) | (vm.sfr.TL0 || 0);
    var t1 = ((vm.sfr.TH1 || 0) << 8) | (vm.sfr.TL1 || 0);
    var sig = vals.join(',') + '|' + t0 + '|' + t1;
    if (sig === sfrSig) return;
    sfrSig = sig;
    var html = '';
    for (i = 0; i < SFR_VIEW.length; i++) {
      var name = SFR_VIEW[i], val = vals[i];
      html += '<div class="sfr-row"><span class="sfr-name">' + name + '</span>'
        + '<span class="sfr-hex">' + ('0' + val.toString(16).toUpperCase()).slice(-2) + 'h</span><span class="sfr-bits">';
      for (var b = 7; b >= 0; b--) {
        var bitName = (SFR_BIT_NAMES[name] && SFR_BIT_NAMES[name][b]) || ('bit' + b);
        var one = (val >> b) & 1;
        html += '<i class="sfr-bit' + (one ? ' one' : '') + '" title="' + name + '.' + b + ' = ' + bitName + '">' + one + '</i>';
      }
      html += '</span></div>';
    }
    var tmod = vm.sfr.TMOD || 0;
    html += '<div class="sfr-timer">T0 = 0x' + t0.toString(16).toUpperCase() + '（' + t0 + '）· 方式 ' + (tmod & 3) + ' · '
      + ((vm.sfr.TCON & 0x10) ? '运行中' : '停止')
      + '<br>T1 = 0x' + t1.toString(16).toUpperCase() + '（' + t1 + '）· 方式 ' + ((tmod >> 4) & 3) + ' · '
      + ((vm.sfr.TCON & 0x40) ? '运行中' : '停止') + '</div>';
    host.innerHTML = html;
  }

  /* 手动 Watch：用户自己加的变量名，存在本地，下次打开还在 */
  var watchExprs = [];
  try { watchExprs = JSON.parse(localStorage.getItem('c51.watch') || '[]') || []; } catch (e) { watchExprs = []; }
  function saveWatchExprs() {
    try { localStorage.setItem('c51.watch', JSON.stringify(watchExprs)); } catch (e) { /* 忽略 */ }
  }
  function addWatchExpr(name) {
    name = String(name || '').trim();
    if (!name) return;
    if (watchExprs.indexOf(name) < 0) { watchExprs.push(name); saveWatchExprs(); }
    watchSig = '';
    renderWatch();
  }
  function removeWatchExpr(name) {
    watchExprs = watchExprs.filter(function (n) { return n !== name; });
    saveWatchExprs();
    watchSig = '';
    renderWatch();
  }
  function watchValueOf(name) {
    if (!vm) return '—';
    try { return fmtVal(vm.getVar(name)); } catch (e) { return '未定义'; }
  }

  /* 变量监视：当前帧局部变量 + 全局变量 + 手动加入的 Watch */
  var watchSig = '';
  function fmtVal(v) {
    if (Array.isArray(v)) {
      var n = Math.min(v.length, 8), arr = [];
      for (var i = 0; i < n; i++) arr.push(v[i]);
      return '[' + arr.join(', ') + (v.length > n ? ', …' : '') + ']';
    }
    if (typeof v === 'number') return String(Math.round(v * 1000) / 1000);
    return String(v);
  }
  function renderWatch() {
    var host = $('watch');
    if (!host) return;
    renderSfr();
    var rows = [];
    if (vm) {
      var f = vm.frames && vm.frames.length ? vm.frames[vm.frames.length - 1] : null;
      if (f && f.vars) for (var k in f.vars) { if (k) rows.push([k, f.vars[k]]); }
      for (var g in vm.globals) { if (g) rows.push([g, vm.globals[g]]); }
    }
    /* 手动 Watch 的当前值也要进签名：只改 SFR/端口的程序里局部变量不变，
       不带上这部分会让 Watch 行停在首次渲染的旧值上 */
    var sig = (vm ? 'run' : 'none') + '#' + watchExprs.join(',') + '#'
      + watchExprs.map(function (n) { return n + '=' + watchValueOf(n); }).join('|') + '#'
      + rows.map(function (r) { return r[0] + '=' + fmtVal(r[1]); }).join('|');
    if (sig === watchSig) return;
    watchSig = sig;
    var html = '', i;
    for (i = 0; i < watchExprs.length; i++) {
      var nm = watchExprs[i];
      html += '<div class="w-row w-custom"><span class="w-name">' + esc(nm) + '</span>'
        + '<span class="w-val">' + esc(watchValueOf(nm))
        + '<button class="w-del" data-watch-del="' + encodeURIComponent(nm) + '" title="移除这个监视">×</button></span></div>';
    }
    if (!vm) {
      html += '<div class="w-empty">点「运行」后显示局部变量和全局变量；也可以在下面输入变量名加入监视</div>';
      host.innerHTML = html;
      return;
    }
    if (!rows.length && !watchExprs.length) { host.innerHTML = '<div class="w-empty">当前工程没有变量</div>'; return; }
    for (i = 0; i < rows.length && i < 40; i++) {
      html += '<div class="w-row"><span class="w-name">' + esc(rows[i][0]) + '</span>'
        + '<span class="w-val">' + esc(fmtVal(rows[i][1])) + '</span></div>';
    }
    host.innerHTML = html;
  }

  /* ==================== 撤销 / 重做（按文件记，切文件也不丢） ====================
     做法：每次输入只记「这一串连续输入开始前的样子」，空闲 0.5 秒算一段。
     程序改动（整理、替换全部、还原）之前强制记一笔。
  ======================================================================== */
  var histMap = {};
  function histReset(path, value) {
    if (!path) return;
    histMap[path] = { undo: [], redo: [], prev: String(value == null ? '' : value), t: 0 };
  }
  function histSt() {
    var path = project.active;
    if (!path) return null;
    if (!histMap[path]) histReset(path, codeEl.value);
    return histMap[path];
  }
  function histRecord() {
    var st = histSt();
    if (!st) return;
    var now = Date.now(), val = codeEl.value;
    if (now - st.t > 500) {
      st.undo.push({ v: st.prev });
      if (st.undo.length > 200) st.undo.shift();
      st.redo.length = 0;
    }
    st.prev = val;
    st.t = now;
  }
  function applyHist(v) {
    acClose();
    codeEl.value = v;
    var f = fileOf(project.active);
    if (f) f.content = v;
    refreshGutter();
    paintCode();
    updateCursor();
    saveCode();
    markCodeChanged();
  }
  function histUndo() {
    var st = histSt();
    if (!st || !st.undo.length) return;
    var e = st.undo.pop();
    st.redo.push({ v: codeEl.value });
    applyHist(e.v);
    st.prev = e.v;
    st.t = 0;
    log('撤销', 'dim');
  }
  function histRedo() {
    var st = histSt();
    if (!st || !st.redo.length) return;
    var e = st.redo.pop();
    st.undo.push({ v: codeEl.value });
    applyHist(e.v);
    st.prev = e.v;
    st.t = 0;
    log('重做', 'dim');
  }

  /* ==================== 查找 / 替换 ==================== */
  var findBar = $('findbar'), findInput = $('find-input'), findCount = $('find-count');
  var replaceInput = $('replace-input');
  var findState = { q: '', matches: [], at: -1 };

  function escRe(str) { return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function collectMatches() {
    findState.q = findInput ? findInput.value : '';
    findState.matches = [];
    findState.at = -1;
    if (!findState.q) { paintCount(); return; }
    var re = new RegExp(escRe(findState.q), 'g');
    var text = codeEl.value, m, guard = 0;
    while ((m = re.exec(text)) !== null && guard++ < 20000) {
      findState.matches.push(m.index);
      if (!m[0].length) re.lastIndex++;
    }
    paintCount();
  }
  function paintCount() {
    if (!findCount) return;
    var n = findState.matches.length;
    findCount.textContent = (findState.at >= 0 ? (findState.at + 1) : 0) + '/' + n;
    findCount.style.color = n ? '' : '#ff8f7e';
  }
  function openFind() {
    if (!findBar) return;
    findBar.hidden = false;
    var sel = '';
    try { sel = codeEl.value.slice(codeEl.selectionStart, codeEl.selectionEnd); } catch (e) {}
    if (sel && sel.indexOf('\n') < 0) findInput.value = sel;
    findInput.focus();
    findInput.select();
    collectMatches();
  }
  function closeFind() {
    if (findBar) findBar.hidden = true;
    codeEl.focus();
  }
  function selectAt(i) {
    var m = findState.matches[i];
    if (m == null) return;
    findState.at = i;
    try { codeEl.selectionStart = m; codeEl.selectionEnd = m + findState.q.length; } catch (e) {}
    var line = codeEl.value.slice(0, m).split('\n').length;
    codeEl.scrollTop = Math.max(0, (line - 1) * LINE_H - codeEl.clientHeight / 2);
    syncCodeScroll();
    paintCount();
  }
  function findGo(dir) {
    if (!findBar || findBar.hidden) { openFind(); return; }
    if (!findState.q || findState.q !== (findInput ? findInput.value : '')) collectMatches();
    if (!findState.matches.length) return;
    var i;
    if (dir < 0) {
      i = -1;
      for (var k = findState.matches.length - 1; k >= 0; k--) {
        if (findState.matches[k] < codeEl.selectionStart) { i = k; break; }
      }
      if (i < 0) i = findState.matches.length - 1;
    } else {
      i = -1;
      for (var j = 0; j < findState.matches.length; j++) {
        if (findState.matches[j] > Math.max(codeEl.selectionStart, codeEl.selectionEnd - 1)) { i = j; break; }
      }
      if (i < 0) i = 0;
    }
    selectAt(i);
  }
  function replaceOne() {
    if (!findState.matches.length) collectMatches();
    if (!findState.matches.length) return;
    var m = findState.matches[findState.at >= 0 ? findState.at : 0];
    var val = codeEl.value;
    if (val.substr(m, findState.q.length) !== findState.q) { collectMatches(); return; }
    histRecord();
    codeEl.value = val.slice(0, m) + (replaceInput ? replaceInput.value : '') + val.slice(m + findState.q.length);
    applyHist(codeEl.value);
    collectMatches();
    findGo(1);
  }
  function replaceAll() {
    if (!findState.matches.length) collectMatches();
    if (!findState.matches.length) { log('没有可替换的内容。', 'dim'); return; }
    histRecord();
    var n = findState.matches.length;
    codeEl.value = codeEl.value.split(findState.q).join(replaceInput ? replaceInput.value : '');
    applyHist(codeEl.value);
    collectMatches();
    log('已替换 ' + n + ' 处。', 'ok');
  }
  if (findInput) findInput.addEventListener('input', function () { collectMatches(); findGo(1); });
  if (findInput) findInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); findGo(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
  });
  if (replaceInput) replaceInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); replaceOne(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
  });
  if ($('find-next')) $('find-next').onclick = function () { findGo(1); };
  if ($('find-prev')) $('find-prev').onclick = function () { findGo(-1); };
  if ($('find-replace')) $('find-replace').onclick = function () { replaceOne(); };
  if ($('find-all')) $('find-all').onclick = function () { replaceAll(); };
  if ($('find-close')) $('find-close').onclick = function () { closeFind(); };

  /* ==================== 符号表：大纲 + 跳转到定义 ==================== */
  var NOT_FN = { if: 1, while: 1, for: 1, switch: 1, return: 1, do: 1, else: 1, sizeof: 1 };
  function collectSymbols(text) {
    var out = [];
    var rows = String(text).replace(/\r\n?/g, '\n').split('\n');
    var reFn = /^\s*(?:unsigned\s+|signed\s+)?[A-Za-z_]\w*[\s\*]+([A-Za-z_]\w*)\s*\(([^;{}]*)\)\s*([;{]?)\s*$/;
    var reVar = /^\s*(?:unsigned\s+|signed\s+|const\s+|static\s+|volatile\s+)*(?:char|int|short|long|float|double|bit|sfr|sbit)\b[^;(){}]*?\b([A-Za-z_]\w*)\s*(?:\[[^\]]*\])?\s*(?:=[^;]*)?;/;
    for (var i = 0; i < rows.length; i++) {
      var raw = rows[i], m;
      if (/^\s*\/\//.test(raw) || /^\s*\*/.test(raw)) continue;
      var line = raw.replace(/\/\/.*$/, '');   /* 去掉行尾注释再认 */
      m = /^\s*#define\s+([A-Za-z_]\w*)/.exec(line);
      if (m) { out.push({ kind: 'def', name: m[1], line: i + 1 }); continue; }
      m = reFn.exec(line);
      if (m && !NOT_FN[m[1]]) {
        out.push({ kind: m[3] === ';' ? 'proto' : 'fn', name: m[1], line: i + 1 });
        continue;
      }
      m = reVar.exec(line);
      if (m) out.push({ kind: 'var', name: m[1], line: i + 1 });
    }
    return out;
  }
  function symbolIndex() {
    var idx = {};
    project.files.forEach(function (f) {
      if (!/\.(c|h|inc)$/i.test(f.path)) return;
      var text = f.path === project.active ? codeEl.value : f.content;
      collectSymbols(text).forEach(function (s) {
        (idx[s.name] || (idx[s.name] = [])).push({ file: f.path, line: s.line });
      });
    });
    return idx;
  }
  function wordAt(text, pos) {
    var re = /[A-Za-z_]\w*/g, m;
    while ((m = re.exec(text)) !== null) {
      if (pos >= m.index && pos <= m.index + m[0].length) return m[0];
      if (m.index > pos) break;
    }
    return '';
  }
  function currentLocalLine() {
    return codeEl.value.slice(0, codeEl.selectionStart).split('\n').length;
  }
  function gotoDefinition() {
    var w = wordAt(codeEl.value, codeEl.selectionStart);
    if (!w) { log('把光标放在函数名或变量名上再按 F12。', 'dim'); return; }
    var idx = symbolIndex(), list = idx[w];
    if (!list || !list.length) { log('没找到「' + w + '」的定义（可能是库函数或拼错了）。', 'dim'); return; }
    var here = currentLocalLine(), hit = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i].file !== project.active || list[i].line !== here) { hit = list[i]; break; }
    }
    if (!hit) hit = list[0];
    gotoFileLine(hit.file, hit.line);
    log('已跳到「' + w + '」的定义：' + hit.file + ' 第 ' + hit.line + ' 行。', 'dim');
  }

  /* 大纲面板 */
  var projTab = 'tree';
  function setProjTab(name) {
    projTab = name;
    var tabs = $('proj-tabs');
    if (tabs && tabs.querySelectorAll) {
      var bs = tabs.querySelectorAll('button');
      for (var i = 0; i < bs.length; i++) {
        var on = bs[i].dataset && bs[i].dataset.ptab === name;
        if (bs[i].classList) { if (on) bs[i].classList.add('on'); else bs[i].classList.remove('on'); }
      }
    }
    var tree = $('proj-tree'), out = $('outline');
    if (tree) tree.hidden = name !== 'tree';
    if (out) out.hidden = name !== 'outline';
    if (name === 'outline') renderOutline();
  }
  function renderOutline() {
    var host = $('outline');
    if (!host) return;
    host.innerHTML = '';
    if (!project.active) {
      host.innerHTML = '<div class="proj-empty">先打开一个文件。</div>';
      return;
    }
    var syms = collectSymbols(codeEl.value);
    if (!syms.length) {
      host.innerHTML = '<div class="proj-empty">这个文件里没识别到函数或全局变量。</div>';
      return;
    }
    var ICON = { fn: 'ƒ', proto: 'ƒ', var: 'v', def: '#' };
    var last = '';
    syms.forEach(function (s) {
      var row = document.createElement('div');
      row.className = 'p-row outline-row';
      if (s.kind !== last) { row.style.marginTop = last ? '6px' : '0'; }
      last = s.kind;
      var ic = document.createElement('span');
      ic.className = 'ico';
      ic.textContent = ICON[s.kind] || '·';
      var nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = s.name;
      var ln = document.createElement('span');
      ln.className = 'ln';
      ln.textContent = s.line;
      row.appendChild(ic);
      row.appendChild(nm);
      row.appendChild(ln);
      row.addEventListener('click', function () { gotoLine(s.line); });
      host.appendChild(row);
    });
  }

  /* ==================== 断点 ==================== */
  /* v1 时代会把 #include / 空行上的断点自动挪到后面，旧存档里可能留着被挪到
     第 5 行的断点。整套断点语义变了，索性换前缀，让旧存档自然失效。 */
  var BP_PREFIX = 'c51lab.bp.v2.';
  var breakpoints = {};
  var bpSnap = {};   /* 断点标记所在行 → 实际会停下的行（空行 / #include 会往后吸附） */
  var pausedAtBp = false;
  function rebuildBpKeys() {
    bpSnap = {};
    Object.keys(breakpoints).forEach(function (f) {
      (breakpoints[f] || []).forEach(function (l) {
        var t = snapBpLine(f, l);
        bpSnap[f + ':' + (t || l)] = 1;
      });
    });
  }
  var lastStopKey = '';
  function bpKey() { return BP_PREFIX + (project.fs ? 'fs:' + FS.name : 'free'); }
  function loadBp() {
    breakpoints = {};
    try {
      var raw = window.localStorage.getItem(bpKey());
      if (raw) breakpoints = JSON.parse(raw) || {};
    } catch (e) { breakpoints = {}; }
    rebuildBpKeys();
    lastGutterLine = -1;
    renderDebug();
  }
  function saveBp() {
    try { window.localStorage.setItem(bpKey(), JSON.stringify(breakpoints)); } catch (e) {}
  }
  function bpOf(file) { return (file && breakpoints[file]) || []; }
  function isBp(file, line) { return bpOf(file).indexOf(line) >= 0; }
  var STMT_T = { expr: 1, decl: 1, if: 1, while: 1, for: 1, do: 1, switch: 1, return: 1, break: 1, continue: 1, empty: 1 };
  function collectStmtLines(node, out) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) collectStmtLines(node[i], out);
      return;
    }
    if (node.t && STMT_T[node.t] && typeof node.line === 'number') out[node.line] = 1;
    for (var k in node) {
      if (k === 'line' || k === 't') continue;
      var v = node[k];
      if (v && typeof v === 'object') collectStmtLines(v, out);
    }
  }
  /* 断点标记留在用户点的行上（空行、#include 也能点）；
     运行时往后找第一条能执行的语句，函数声明行本身也算一个可停的位置。 */
  function snapBpLine(file, line) {
    if (!vm || !lastUnit || !vm.ast) return line;
    var set = {};
    collectStmtLines(vm.ast, set);
    var funcLines = {};
    (vm.ast.body || []).forEach(function (d) {
      if (d && d.t === 'func' && typeof d.line === 'number') funcLines[d.line] = 1;
    });
    var best = 0;
    for (var i = 0; i < lastUnit.map.length; i++) {
      var m = lastUnit.map[i];
      if (m.file !== file || !m.line) continue;
      if (!set[i + 1] && !funcLines[i + 1]) continue;
      if (m.line >= line && (!best || m.line < best)) best = m.line;
    }
    return best || line;
  }
  function toggleBp(file, rawLine) {
    if (!file || !rawLine) { log('先打开一个文件，再点行号设断点。', 'dim'); return; }
    var a = breakpoints[file] || (breakpoints[file] = []);
    var i = a.indexOf(rawLine);
    if (i >= 0) a.splice(i, 1); else a.push(rawLine);
    a.sort(function (x, y) { return x - y; });
    if (!a.length) delete breakpoints[file];
    rebuildBpKeys();
    saveBp();
    lastGutterLine = -1;
    refreshGutter();
    markLine(state === 'running' || state === 'paused' ? vmLocalLine() : 0);
    renderDebug();
    log((i >= 0 ? '已取消断点 ' : '已加断点 ') + file + ':' + rawLine, 'dim');
    if (i < 0) {
      var target = snapBpLine(file, rawLine);
      if (target !== rawLine) log('第 ' + rawLine + ' 行没有可执行的语句，运行时会停在第 ' + target + ' 行。', 'dim');
    }
  }
  function vmLocalLine() {
    var loc = vm ? mapUnitLine(vm.line) : null;
    return loc && loc.file === project.active ? loc.line : 0;
  }
  /* ---------------- 条件断点 / 日志断点：Shift + 点行号设置 ---------------- */
  var bpConds = {};
  try { bpConds = JSON.parse(localStorage.getItem('c51.bpconds') || '{}') || {}; } catch (e) { bpConds = {}; }
  function saveBpConds() {
    try { localStorage.setItem('c51.bpconds', JSON.stringify(bpConds)); } catch (e) { /* 忽略 */ }
  }
  function bpCondOf(key) { return bpConds[key] || ''; }
  function evalBpValue(name) {
    if (!vm) return undefined;
    try { return vm.getVar(name); } catch (e) { return undefined; }
  }
  /* 只支持教学够用的形式：i == 10、count >= 3、P2 != 0xFF，或单变量 i（非零即真） */
  function evalBpCond(expr) {
    var m = /^\s*([A-Za-z_]\w*)\s*(==|!=|>=|<=|>|<)\s*(-?\d+(?:\.\d+)?|0x[0-9a-fA-F]+)\s*$/.exec(expr);
    if (m) {
      var left = evalBpValue(m[1]);
      var right = Number(m[3]);
      if (left === undefined) return false;
      if (m[2] === '==') return left == right;
      if (m[2] === '!=') return left != right;
      if (m[2] === '>') return left > right;
      if (m[2] === '<') return left < right;
      if (m[2] === '>=') return left >= right;
      if (m[2] === '<=') return left <= right;
    }
    var single = /^\s*([A-Za-z_]\w*)\s*$/.exec(expr);
    if (single) return !!evalBpValue(single[1]);
    return false;
  }
  function editBpCond(file, line) {
    if (!file || !line) return;
    var key = file + ':' + line;
    askModal('条件 / 日志断点 · ' + key, {
      msg: '条件：i == 10、count >= 3、P2 != 0xFF（满足才停）；日志：log:i,count（每次经过在控制台打印变量，不停下）。留空就是普通断点。',
      input: true, value: bpCondOf(key), ok: '保存'
    }).then(function (val) {
      if (val === null || val === undefined) return;
      var v = String(val).trim();
      if (v) bpConds[key] = v; else delete bpConds[key];
      saveBpConds();
      if (v && bpOf(file).indexOf(line) < 0) toggleBp(file, line);
      renderDebug();
      log(v ? ('已设置 ' + key + '：' + v) : ('已清除 ' + key + ' 的条件，按普通断点处理'), 'dim');
    });
  }

  function checkBp(v) {
    var loc = mapUnitLine(v.line);
    if (!loc || !loc.line) { lastStopKey = ''; return false; }
    var key = loc.file + ':' + loc.line;
    if (!bpSnap[key]) { lastStopKey = ''; return false; }
    if (key === lastStopKey) return false;
    var cond = bpCondOf(key);
    if (cond) {
      if (/^log\s*:/i.test(cond)) {
        var names = cond.replace(/^log\s*:/i, '').split(',');
        var parts = [];
        for (var ni = 0; ni < names.length; ni++) {
          var nm = names[ni].trim();
          if (!nm) continue;
          var val = evalBpValue(nm);
          parts.push(nm + ' = ' + (val === undefined ? '未定义' : val));
        }
        log('[日志断点] ' + key + ' · ' + parts.join('，'), 'dim');
        return false;
      }
      if (!evalBpCond(cond)) return false;   /* 条件不满足：当没这个断点，继续跑 */
      log('条件断点命中：' + key + '（' + cond + '）', 'dim');
    }
    lastStopKey = key;
    return true;
  }
  if (gutter && gutter.addEventListener) {
    gutter.addEventListener('click', function (e) {
      var t = e && e.target;
      while (t && t !== gutter && !(t.dataset && t.dataset.l)) t = t.parentNode;
      if (!t || t === gutter) return;
      var ln = parseInt(t.dataset.l, 10);
      if (ln) {
        if (e.shiftKey) editBpCond(project.active, ln);
        else toggleBp(project.active, ln);
      }
    });
  }

  /* ==================== 输出区：可拖拽高度 + 折叠 ==================== */
  var buildPanelEl = $('build-panel'), buildToggleEl = $('btn-build-toggle'), buildResizerEl = $('build-resizer');
  var BUILD_HEIGHT_KEY = 'c51.buildHeight';
  var BUILD_HEIGHT_DEFAULT = 194;
  var BUILD_HEIGHT_MIN = 96;
  function readBuildHeight() {
    try {
      var v = parseInt(localStorage.getItem(BUILD_HEIGHT_KEY), 10);
      return isNaN(v) ? BUILD_HEIGHT_DEFAULT : v;
    } catch (e) { return BUILD_HEIGHT_DEFAULT; }
  }
  var buildHeight = readBuildHeight();
  function buildCollapsed() {
    return !!(buildPanelEl && buildPanelEl.classList && buildPanelEl.classList.contains && buildPanelEl.classList.contains('collapsed'));
  }
  function buildPaneEl() { return buildPanelEl ? buildPanelEl.parentNode : null; }
  function maxBuildHeight() {
    var pane = buildPaneEl();
    var paneH = pane ? pane.clientHeight : 0;
    if (!paneH) return BUILD_HEIGHT_DEFAULT;
    /* 编辑区至少留 40%（200~320px），其余给输出区 */
    var minEditor = Math.min(320, Math.max(200, paneH * 0.4));
    return Math.max(BUILD_HEIGHT_MIN, paneH - minEditor - 14);
  }
  function clampBuildHeight(h) {
    var v = Number(h);
    if (!isFinite(v)) v = BUILD_HEIGHT_DEFAULT;
    return Math.max(BUILD_HEIGHT_MIN, Math.min(v, maxBuildHeight()));
  }
  function applyBuildHeight(h) {
    var target = clampBuildHeight(h === undefined || h === null ? buildHeight : h);
    if (buildPanelEl && !buildCollapsed()) buildPanelEl.style.height = target + 'px';
    if (buildResizerEl) {
      buildResizerEl.setAttribute('aria-valuemax', String(Math.round(maxBuildHeight())));
      buildResizerEl.setAttribute('aria-valuenow', String(Math.round(target)));
    }
  }
  function setBuildCollapsed(on) {
    if (!buildPanelEl || !buildPanelEl.classList) return;
    if (buildPanelEl.classList.toggle) buildPanelEl.classList.toggle('collapsed', !!on);
    /* 折叠时去掉内联高度，让 .collapsed 的 height:auto 生效；展开时恢复记住的高度 */
    if (buildPanelEl.style) buildPanelEl.style.height = '';
    if (!on) applyBuildHeight(buildHeight);
    if (buildResizerEl) {
      buildResizerEl.classList.toggle('off', !!on);
      buildResizerEl.setAttribute('aria-hidden', on ? 'true' : 'false');
      buildResizerEl.tabIndex = on ? -1 : 0;
    }
    if (buildToggleEl) {
      buildToggleEl.textContent = on ? '展开' : '收起';
      if (buildToggleEl.setAttribute) buildToggleEl.setAttribute('aria-expanded', on ? 'false' : 'true');
      buildToggleEl.title = on ? '展开输出区，看完整编译日志' : '收起输出区，把空间让给代码';
    }
    try { localStorage.setItem('c51.buildCollapsed', on ? '1' : '0'); } catch (e) {}
  }
  /* 手动 Watch：回车或点 ＋ 添加，点 × 移除 */
  (function bindWatchAdd() {
    var input = $('watch-input');
    var btn = $('btn-watch-add');
    function commit() {
      if (!input) return;
      addWatchExpr(input.value);
      input.value = '';
      input.focus();
    }
    if (input) input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); commit(); }
    });
    if (btn) btn.addEventListener('click', commit);
    var host = $('watch');
    if (host) host.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.getAttribute) return;
      var name = t.getAttribute('data-watch-del');
      if (name) removeWatchExpr(decodeURIComponent(name));
    });
  })();

  /* 拖拽输出区上边缘改高度：向上拖变高，松手记住，双击恢复 194px */
  (function initBuildResize() {
    if (!buildResizerEl || !buildPanelEl) return;
    var dragging = false, startY = 0, startH = 0;
    var lastDownAt = 0, lastDownY = 0, lastWasDrag = true;
    function persist() {
      try { localStorage.setItem(BUILD_HEIGHT_KEY, String(Math.round(buildHeight))); } catch (e) {}
    }
    function resetHeight() {
      buildHeight = BUILD_HEIGHT_DEFAULT;
      applyBuildHeight(buildHeight);
      persist();
      lastDownAt = 0;
      lastWasDrag = true;
    }
    function heightNow() {
      var h = parseFloat(buildPanelEl.style.height);
      return isFinite(h) ? h : buildHeight;
    }
    function finish(e) {
      if (!dragging) return;
      dragging = false;
      buildResizerEl.classList.remove('dragging');
      document.body.classList.remove('resizing-build');
      buildHeight = clampBuildHeight(heightNow());
      persist();
      applyBuildHeight(buildHeight);
      if (e && e.pointerId != null && buildResizerEl.releasePointerCapture) {
        try { buildResizerEl.releasePointerCapture(e.pointerId); } catch (err) {}
      }
    }
    function onDown(e) {
      if (buildCollapsed()) return;
      if (e.button != null && e.button !== 0) return;
      var now = Date.now();
      /* 双击（触屏为双点）恢复默认：上一次是单击且间隔够短、位置几乎没变 */
      if (now - lastDownAt < 320 && Math.abs(e.clientY - lastDownY) < 8 && !lastWasDrag) {
        resetHeight();
        return;
      }
      lastDownAt = now;
      lastDownY = e.clientY;
      lastWasDrag = false;
      dragging = true;
      startY = e.clientY;
      startH = buildPanelEl.getBoundingClientRect().height;
      buildResizerEl.classList.add('dragging');
      document.body.classList.add('resizing-build');
      if (e.pointerId != null && buildResizerEl.setPointerCapture) {
        try { buildResizerEl.setPointerCapture(e.pointerId); } catch (err) {}
      }
    }
    function onMove(e) {
      if (!dragging) return;
      var h = startH + (startY - e.clientY);
      if (Math.abs(h - startH) > 3) lastWasDrag = true;
      var next = clampBuildHeight(h);
      buildPanelEl.style.height = next + 'px';
      if (buildResizerEl) buildResizerEl.setAttribute('aria-valuenow', String(Math.round(next)));
      if (e.preventDefault) e.preventDefault();
    }
    buildResizerEl.addEventListener('pointerdown', onDown);
    buildResizerEl.addEventListener('pointermove', onMove);
    buildResizerEl.addEventListener('pointerup', finish);
    buildResizerEl.addEventListener('pointercancel', finish);
    buildResizerEl.addEventListener('lostpointercapture', function () { if (dragging) finish(); });
    buildResizerEl.addEventListener('dblclick', function () {
      if (buildCollapsed()) return;
      resetHeight();
    });
    buildResizerEl.addEventListener('keydown', function (e) {
      if (buildCollapsed()) return;
      var step = e.shiftKey ? 48 : 16;
      var next = heightNow();
      if (e.key === 'ArrowUp') next += step;
      else if (e.key === 'ArrowDown') next -= step;
      else if (e.key === 'Home') next = BUILD_HEIGHT_DEFAULT;
      else if (e.key === 'End') next = maxBuildHeight();
      else return;
      e.preventDefault();
      buildHeight = clampBuildHeight(next);
      buildPanelEl.style.height = buildHeight + 'px';
      persist();
      applyBuildHeight(buildHeight);
    });
    window.addEventListener('resize', function () {
      if (!buildCollapsed()) applyBuildHeight(buildHeight);
    });
  })();

  if (buildToggleEl) buildToggleEl.onclick = function () { setBuildCollapsed(!buildCollapsed()); };
  setBuildCollapsed((function () {
    try {
      var v = localStorage.getItem('c51.buildCollapsed');
      return v === null || v === undefined ? true : v === '1';
    } catch (e) { return true; }
  })());

  /* ==================== 调试面板 ==================== */
  var bottomTab = 'build';
  var lastSerialLen = -1;
  function setBottomTab(name) {
    bottomTab = name;
    var tabs = $('bottom-tabs');
    if (tabs && tabs.querySelectorAll) {
      var bs = tabs.querySelectorAll('button');
      for (var i = 0; i < bs.length; i++) {
        var on = bs[i].dataset && bs[i].dataset.tab === name;
        if (bs[i].classList) { if (on) bs[i].classList.add('on'); else bs[i].classList.remove('on'); }
      }
    }
    var b = $('build-log'), d = $('debug-view'), se = $('serial-view');
    if (b) b.hidden = name !== 'build';
    if (d) d.hidden = name !== 'debug';
    if (se) se.hidden = name !== 'serial';
    /* 问题列表跟着「编译输出」页走；调试/串口页只显示自己的内容 */
    syncBuildProblems();
    if (name === 'debug') renderDebug();
    if (name === 'serial') { lastSerialLen = -1; renderSerial(); }
  }

  /* 串口监视器：程序每写一次 SBUF，这里就多一个字符 */
  function renderSerial() {
    var el = $('serial-out');
    if (!el) return;
    var raw = vm ? (vm.serial || '') : '';
    var text = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (el.textContent !== text) {
      el.textContent = text || '（串口还没有输出）';
      el.scrollTop = el.scrollHeight;
    }
    lastSerialLen = raw.length;
    updateSerialFe();
  }
  /* FE 不是串口输出，单独刷新；帧循环里串口标签打开时每帧调用都只是改一两个字符 */
  function updateSerialFe() {
    var feWrap = $('serial-fe-wrap'), feState = $('serial-fe-state'), pins = $('serial-pins');
    if (!feWrap && !feState && !pins) return;
    var feSupported = !!(vm && vm.core && vm.core.uart1Fe);
    if (feWrap) feWrap.hidden = !feSupported;
    if (feState) {
      feState.hidden = !feSupported;
      if (feSupported) {
        var smod0 = !!(vm.sfr.PCON & 0x40);
        var fe = !!(vm.sfr.SCON & 0x80);
        var text = (smod0 ? 'FE ' + (fe ? '1' : '0') : 'FE 隐藏')
          + (vm.uart1FePending ? ' · 待显示' : '');
        if (feState.textContent !== text) feState.textContent = text;
      }
    }
    /* 只在引脚可切换的芯片上显示（当前是 STC8 的 P_SW1.B7:B6 四组） */
    if (pins) {
      var up = vm && vm.uart1Pins ? vm.uart1Pins() : null;
      pins.hidden = !up;
      if (up) {
        var ptext = 'RxD ' + up.rxd + ' · TxD ' + up.txd;
        if (pins.textContent !== ptext) pins.textContent = ptext;
      }
    }
  }
  $('btn-serial-clear').onclick = function () {
    if (vm) { vm.serial = ''; vm.serialDirty = false; }
    lastSerialLen = -1;
    renderSerial();
  };
  /* 串口发送：把文本逐字节塞进接收队列，程序读到 RI 就能从 SBUF 拿到 */
  function sendSerial() {
    var inp = $('serial-tx');
    var text = inp ? inp.value : '';
    if (!text) return;
    if (!vm || state !== 'running') {
      log('程序没在运行——先点「运行」，收到的字节才会进 SBUF。', 'warn');
      return;
    }
    var feEl = $('serial-fe');
    var feOn = !!(feEl && feEl.checked);
    if (feOn && !(vm.core && vm.core.uart1Fe)) {
      log('当前芯片没有 UART1 帧错误标志，按普通帧发送。', 'warn');
      feOn = false;
    }
    for (var i = 0; i < text.length; i++) {
      vm.receive(text.charCodeAt(i) & 0xFF, feOn ? { fe: true } : undefined);
    }
    log('已向板子发送 ' + text.length + ' 个字节（进 SBUF 并置 RI；程序开了 ES 会进 interrupt 4）'
      + (feOn ? '，按错误帧置 FE/挂起 FE' : '') + '。', 'dim');
    inp.value = '';
  }
  var btnSerialSend = $('btn-serial-send');
  if (btnSerialSend) btnSerialSend.onclick = sendSerial;
  var serialTx = $('serial-tx');
  if (serialTx) serialTx.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); sendSerial(); }
  });
  function fmtLoc(n) {
    var loc = mapUnitLine(n);
    if (!loc) return '第 ' + n + ' 行';
    return loc.file + ' · 第 ' + loc.line + ' 行';
  }
  function renderDebug() {
    var st = $('dbg-state');
    if (st) {
      var loc0 = vm ? mapUnitLine(vm.line) : null;
      var at = loc0 && loc0.line ? fmtLoc(vm.line) : '';
      if (!vm) st.textContent = '还没运行。按 F5 运行，或点工具栏的播放键。';
      else if (vm.error) st.textContent = '出错：' + vm.error;
      else if (state === 'running') st.textContent = '运行中 · ' + at;
      /* 停在断点可能发生在第一条语句之前（函数入口），这时 stepCount 还是 0，
         不能落到「还没开始执行」那个分支，否则断点位置就看不出来了 */
      else if (state === 'paused') st.textContent = (pausedAtBp ? '停在断点 · ' : '已暂停 · ') + at;
      else if (!vm.stepCount) st.textContent = '已就绪 · 还没开始执行（F5 运行，F10 单步越过）';
      else if (vm.done) st.textContent = '程序已结束。';
      else st.textContent = (pausedAtBp ? '停在断点 · ' : '已暂停 · ') + at;
      if (hasUserDelay) st.textContent += '  ·  Delay() 由仿真器加速，内部断点不命中';
    }
    var host = $('callstack');
    if (host) {
      host.innerHTML = '';
      if (!vm || !vm.frames || !vm.frames.length) {
        host.innerHTML = '<div class="empty">没有正在执行的函数</div>';
      } else {
        for (var i = vm.frames.length - 1; i >= 0; i--) {
          (function (idx) {
            var f = vm.frames[idx];
            var top = idx === vm.frames.length - 1;
            var loc = mapUnitLine(top ? vm.line : f.callLine);
            var row = document.createElement('div');
            row.className = 'row' + (top ? ' top' : '');
            var fn = document.createElement('span');
            fn.className = 'fn';
            fn.textContent = (f.fn || '?') + '()';
            var lc = document.createElement('span');
            lc.className = 'loc';
            lc.textContent = loc ? loc.file + ':' + loc.line : '';
            row.appendChild(fn);
            row.appendChild(lc);
            row.addEventListener('click', function () {
              if (loc && loc.file) gotoFileLine(loc.file, loc.line);
            });
            host.appendChild(row);
          })(i);
        }
      }
    }
    var bph = $('bp-list');
    if (bph) {
      bph.innerHTML = '';
      var items = [];
      Object.keys(breakpoints).forEach(function (f) {
        (breakpoints[f] || []).forEach(function (l) { items.push([f, l]); });
      });
      items.sort(function (a, b) { return a[0] === b[0] ? a[1] - b[1] : (a[0] < b[0] ? -1 : 1); });
      if (!items.length) {
        bph.innerHTML = '<div class="empty">还没有断点。点行号就能加。</div>';
      } else {
        items.forEach(function (it) {
          var row = document.createElement('div');
          row.className = 'row';
          var nm = document.createElement('span');
          nm.className = 'fn';
          var condText = bpCondOf(it[0] + ':' + it[1]);
          nm.textContent = it[0] + ':' + it[1] + (condText ? '（' + condText + '）' : '');
          var x = document.createElement('span');
          x.className = 'x';
          x.textContent = '\u00d7';
          row.appendChild(nm);
          row.appendChild(x);
          row.addEventListener('click', function () { gotoFileLine(it[0], it[1]); });
          x.addEventListener('click', function (ev) {
            if (ev && ev.stopPropagation) ev.stopPropagation();
            toggleBp(it[0], it[1]);
          });
          bph.appendChild(row);
        });
      }
    }
  }

  /* ==================== 单步：进入 / 越过 / 跳出 ==================== */
  function advanceUntil(pred, maxSteps) {
    var budget = maxSteps || 20000, steps = 0;
    while (budget > 0 && vm && !vm.done && !vm.error) {
      var r = vm.pump(1, 1e9, pred);
      steps += r.steps;
      budget -= r.steps;
      if (r.stopped) return { steps: steps, stopped: true, timeout: false };
      if (!r.steps) break;
    }
    return { steps: steps, stopped: false, timeout: budget <= 0 };
  }

  function focusVmLine() {
    var loc = mapUnitLine(vm.line);
    if (loc && loc.file && loc.file !== project.active) openFile(loc.file);
    refreshGutter();
    markLine(loc && loc.file === project.active ? loc.line : 0);
    paintMarks();
    /* 停在长文件靠后的位置时，把它滚到视野中间 */
    if (loc && loc.line && loc.file === project.active) {
      var top = (loc.line - 1) * LINE_H;
      if (top < codeEl.scrollTop || top > codeEl.scrollTop + codeEl.clientHeight - LINE_H * 2) {
        codeEl.scrollTop = Math.max(0, top - codeEl.clientHeight / 2);
        syncCodeScroll();
      }
    }
  }

  function reportRunError() {
    log(vm.error, 'err');
    var loc = mapUnitLine(vm.line);
    errFile = loc ? loc.file : (project.active || '');
    errLine = loc ? loc.line : (vm.line || 0);
    refreshGutter();
    paintMarks();
    buildLine((errFile || 'main.c') + '(' + errLine + '): run error: ' + vm.error, 'err', errLine, errFile);
    addRunProblem(vm.error, errFile, errLine);
    setBuildSum('运行出错', 'err');
    state = 'stopped';
    pausedAtBp = false;
    setStatus('error', '运行出错');
    renderDebug();
  }

  function doStep(mode) {
    if (curPage === 'board' && boardView === 'pin') { postHw({ type: 'hw:step' }); return; }
    if (curPage === 'board' && boardView !== 'native') { setBoardHint('这个视图不运行代码', true); return; }
    if (state === 'running') state = 'paused';
    if (!vm || vm.done || state === 'stopped' || !vm.frames.length) {
      if (!build()) return;
    }
    if (!vm) return;
    pausedAtBp = false;
    var depth = vm.frames.length;
    var res = { steps: 0, stopped: false, timeout: false };
    if (mode === 'in') res = advanceUntil(function () { return true; }, 1);
    else if (mode === 'over') res = advanceUntil(function (v) { return v.frames.length <= depth; }, 60000);
    else res = advanceUntil(function (v) { return v.frames.length < depth; }, 120000);

    if (vm.error) {
      reportRunError();
    } else if (vm.done) {
      state = 'stopped';
      setStatus('stopped', '已结束');
      log('程序执行完毕。', 'dim');
      paintMarks();
      renderDebug();
    } else {
      state = 'paused';
      setStatus('paused', '已暂停');
      focusVmLine();
      if (res.timeout) log('这一步跑了很久还没走完，先停在这里。', 'dim');
      renderDebug();
    }
    render();
    updateButtons();
  }

  if ($('btn-step')) $('btn-step').onclick = function () { doStep('in'); };
  if ($('btn-step-over')) $('btn-step-over').onclick = function () { doStep('over'); };
  if ($('btn-step-out')) $('btn-step-out').onclick = function () { doStep('out'); };
  if ($('bottom-tabs') && $('bottom-tabs').addEventListener) {
    $('bottom-tabs').addEventListener('click', function (e) {
      var t = e && e.target;
      if (t && t.dataset && t.dataset.tab) { setBuildCollapsed(false); setBottomTab(t.dataset.tab); }
    });
  }
  if ($('proj-tabs') && $('proj-tabs').addEventListener) {
    $('proj-tabs').addEventListener('click', function (e) {
      var t = e && e.target;
      if (t && t.dataset && t.dataset.ptab) setProjTab(t.dataset.ptab);
    });
  }
  if (codeEl && codeEl.addEventListener) {
    codeEl.addEventListener('click', function (e) {
      if (e && (e.ctrlKey || e.metaKey)) { gotoDefinition(); }
    });
  }

  /* ==================== 快捷键 ==================== */
  window.addEventListener('keydown', function (e) {
    if (!e) return;
    var t = e.target;
    var inField = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
    var inFind = t && t.id && /^find-|^replace-/.test(t.id);
    var mod = e.ctrlKey || e.metaKey;

    if (mod && (e.key === 'f' || e.key === 'F') && !inFind) {
      e.preventDefault();
      openFind();
      return;
    }
    if (e.key === 'F5') {
      e.preventDefault();
      $('btn-run').onclick();
      return;
    }
    if (e.key === 'F9' && !inField) {
      e.preventDefault();
      toggleBp(project.active, currentLocalLine());
      return;
    }
    if (e.key === 'F10') {
      e.preventDefault();
      doStep('over');
      return;
    }
    if (e.key === 'F11') {
      e.preventDefault();
      doStep(e.shiftKey ? 'out' : 'in');
      return;
    }
    if (e.key === 'F12') {
      e.preventDefault();
      gotoDefinition();
      return;
    }
    if (mod && (e.key === 'z' || e.key === 'Z') && !inFind) {
      e.preventDefault();
      if (e.shiftKey) histRedo(); else histUndo();
      return;
    }
    if (mod && (e.key === 'y' || e.key === 'Y') && !inFind) {
      e.preventDefault();
      histRedo();
      return;
    }
    if (e.key === 'Escape' && findBar && !findBar.hidden) {
      e.preventDefault();
      closeFind();
      return;
    }
    if (e.key === 'Escape' && $('dlg-keys') && $('dlg-keys').classList.contains('on')) {
      e.preventDefault();
      closeKeys();
      return;
    }
  });

  /* ---------------- 构建 / 运行 ---------------- */
  function build() {
    clearBuild();
    var chip;
    try {
      chip = C51.resolveCore(project.chipId);
      project.chipId = chip.id;
      if ($('chip-select')) $('chip-select').value = chip.id;
      updateNativeChipLabel();
      syncChipPicker();
    } catch (e) {
      buildLine('error: ' + (e && e.message ? e.message : e), 'err');
      setBuildSum('1 Error(s)', 'err');
      return false;
    }
    if (isArmChip(chip)) {
      /* 桌面版带本机 ARM 编译器就真编，编完直接装进虚拟 Flash；
         网页版没有编译器，给一句能照做的提示，而不是「编译失败」。 */
      if (armBoardCompile()) return false;
      buildLine('STM32 工程不在网页里编译（网页跑不了本地编译器）。', 'dim');
      buildLine('桌面版点「编译」会直接用本机 ARM 编译器；网页版请点「导出工程」拿到 MDK-ARM 包，', 'dim');
      buildLine('在自己机器上编出 .hex，再回到开发板页点「载入固件」跑起来。', 'dim');
      setBuildSum('未编译（ARM）', '');
      state = 'stopped';
      setStatus('stopped', 'STM32 · 待导出');
      updateButtons();
      syncBoardChipView();
      return false;
    }
    buildLine('Build target \'' + chip.name + '\'  (仿真解释器，不是真正的 C51 编译器)', 'dim');
    var unit;
    try {
      unit = buildProgram();
    } catch (e) {
      buildLine('error: 工程读取失败 ' + (e && e.message ? e.message : e), 'err');
      setBuildSum('1 Error(s)', 'err');
      return false;
    }
    lastUnit = unit;
    var srcPaths = unit.units.map(function (u) { return u.path; });
    unit.units.forEach(function (u) {
      var bad = unit.errors.filter(function (er) { return er.file === u.path; }).length;
      buildLine('compiling ' + u.path + (bad ? '   (' + bad + ' error)' : ''), bad ? 'err' : 'dim');
    });
    if (srcPaths.length > 1) buildLine('compiling ' + srcPaths.length + ' file(s) 完成', 'dim');
    if (unit.errors.length) {
      unit.errors.forEach(function (er) {
        addProblem('error', er.file, er.line, er.msg);
      });
      renderProblems();
      buildLine('error: ' + unit.errors.length + ' 个错误，详见上方问题列表（点一行可跳转）', 'err');
      setBuildSum(unit.errors.length + ' Error(s)', 'err');
      setStatus('error', '编译失败');
      return false;
    }
    buildLine('linking...', 'dim');
    if (unit.warnings.length) {
      unit.warnings.forEach(function (w) {
        addProblem('warn', w.file, w.line, w.msg);
      });
      renderProblems();
      buildLine('warning: ' + unit.warnings.length + ' 条警告，详见上方问题列表', 'warn');
    }
    try {
      hw = C51HW.createHardware();
      hw.bounce.on = bounceOn;
      vm = new C51.VM('', hw, unit.ast, { chipId: chip.id, stc8Eeprom: eepromCache });
      codeStale = false;
      if (vm.stc8Eeprom) eepromCache = vm.stc8Eeprom;
      rebuildBpKeys();
      hw.syncAll(vm);
      applyDevices();
      applyExtras();
      renderDevices();
      resetRenderCache();
      reapplyMatrix();
      lastGutterLine = -1;
      errLine = 0;
      errFile = '';
      var nFunc = 0, nVar = 0;
      (vm.ast && vm.ast.body ? vm.ast.body : []).forEach(function (d) {
        if (d.t === 'func') nFunc++;
        else if (d.t === 'var') nVar++;
      });
      var total = 0;
      project.files.forEach(function (f) { total += String(f.content).split('\n').length; });
      buildLine('OK   语法检查通过 · ' + nFunc + ' 个函数 · ' + nVar + ' 个全局变量 · '
        + total + ' 行 · ' + unit.count + ' 个文件', 'ok');
      /* 教学诚实性：很多同学会自己写 Delay()，但内置加速版会覆盖它。
         不说明的话，学生会以为双层空循环真的在跑、断点为什么永远不命中。 */
      hasUserDelay = (vm.ast && vm.ast.body ? vm.ast.body : []).some(function (d) {
        return d.t === 'func' && (d.name === 'Delay' || d.name === 'DelayMs');
      });
      if (hasUserDelay) {
        buildLine('note: 你定义了 Delay()；为让仿真跑得动，内置加速版会覆盖它——'
          + '函数体不执行、打在它内部的断点不会命中，虚拟时间仍按毫秒推进。真板上你的代码正常生效。', 'warn');
      }
      var irqFns = (vm.ast && vm.ast.body ? vm.ast.body : []).filter(function (d) {
        return d.t === 'func' && d.interrupt != null && d.interrupt !== '';
      });
      if (irqFns.length) {
        var clockMHz = (chip.clockHz / 1e6).toFixed(0);
        var can1T = !!(chip.timers && chip.timers.T0 && chip.timers.T0.divBit != null);
        var divNote = can1T
          ? 'T0/T1 复位后按 12T 计数，程序可用 AUXR 切 1T；'
          : '定时器按 1 个机器周期 = 1μs 计数；';
        buildLine('note: 已按 ' + chip.name + ' 的 ' + clockMHz + 'MHz 模拟中断——' + divNote
          + '溢出时自动调用 interrupt '
          + irqFns.map(function (d) { return d.interrupt; }).join(' / ') + ' 函数并自动清 TF 标志；'
          + '外部中断按 K3(P3.2)/K4(P3.3) 电平变化触发；串口写 SBUF 立即发送完成，'
          + '收到的字节放进 SBUF 并置 RI（开 ES 就进 interrupt 4）。', 'dim');
        var vecs = chip.vecList || [0, 1, 2, 3, 4];
        var unk = irqFns.filter(function (d) {
          return vecs.indexOf(+d.interrupt) < 0;
        }).map(function (d) { return d.interrupt; });
        if (unk.length) {
          buildLine('note: interrupt ' + unk.join(' / ') + ' 超出 ' + chip.name + ' 的中断向量，'
            + '本仿真不会触发（支持 ' + vecs.join(' / ') + '）。', 'warn');
        }
      }
      var nw = unit.warnings.length;
      /* 编译通过后，再补几条"新手最容易踩"的静态提醒 */
      if (typeof lintTips === 'function') {
        var srcAll = '';
        if (project && project.files) {
          for (var pi = 0; pi < project.files.length; pi++) srcAll += '\n' + (project.files[pi].content || '');
        }
        var tips = lintTips(srcAll);
        for (var ti = 0; ti < tips.length; ti++) {
          buildLine('hint: ' + tips[ti], 'warn');
          addProblem('warn', project.active || '', 0, tips[ti]);
          nw++;
        }
        if (tips.length) renderProblems();
      }
      buildLine('0 Error(s), ' + nw + ' Warning(s)', nw ? 'warn' : 'ok');
      setBuildSum('0 Error(s), ' + nw + ' Warning(s)', nw ? 'warn' : 'ok');
      setStatus('stopped', '已就绪');
      paintCode();
      paintMarks();
      refreshGutter();
      pausedAtBp = false;
      lastStopKey = '';
      forceRender = true;
      /* 每次 build 都会新建硬件对象，等于这次运行的波形已清空；
         让时序图立刻回到空态，别把上一次的波形留着误导。 */
      lastScopeT = -1;
      lastScopeState = '';
      scopeHoverT = null;
      scopeCursorA = scopeCursorB = null;
      autoSpan();
      if (curPage === 'scope') drawScope();
      if (bottomTab === 'serial') { lastSerialLen = -1; renderSerial(); }
      renderDebug();
      return true;
    } catch (e) {
      vm = null;
      hasUserDelay = false;
      var msg = e && e.toString ? e.toString() : String(e);
      var uln = e && e.line ? e.line : 0;
      var loc = mapUnitLine(uln);
      var brief = msg.replace(/^第\s*\d+\s*行[：:]\s*/, '');
      errFile = loc ? loc.file : (project.active || '');
      errLine = loc ? loc.line : uln;
      var where = (errFile || 'main.c') + '(' + (errLine || '?') + ')';
      buildLine(where + ': error: ' + brief, 'err', errLine, errFile);
      var runHint = '';
      try { runHint = typeof diagnose === 'function' ? diagnose(brief) : ''; } catch (e) { runHint = ''; }
      if (runHint) buildLine('建议：' + runHint, 'warn');
      addProblem('error', errFile, errLine, brief);
      renderProblems();
      buildLine('1 Error(s), 0 Warning(s)', 'err');
      setBuildSum('1 Error(s)', 'err');
      log('编译未通过：' + msg + (loc ? '（' + loc.file + ' 第 ' + loc.line + ' 行）' : ''), 'err');
      setStatus('error', '编译失败');
      state = 'stopped';
      paintMarks();
      refreshGutter();
      renderDebug();
      updateButtons();
      return false;
    }
  }

  /* 更新代码：把编辑器里的代码落盘/存档，然后重新 build，等于换一块刚上电的板 */
  function saveAndApply() {
    flushSave();
    var saved = saveProject();
    if (project.fs) saveAll();
    state = 'stopped';
    pausedAtBp = false;
    var ok = build();
    if (!ok) {
      log('代码已更新，但编译未通过，开发板没有应用新代码。', 'err');
      updateButtons();
      return;
    }
    state = 'stopped';
    setStatus('stopped', saved ? '已更新 · 开发板已复位' : '已更新 · 存档失败');
    if (curPage === 'board' && boardView === 'pin') {
      sendPinCode();
      postHw({ type: 'hw:reset' });
    }
    log(saved
      ? '已更新代码：重新编译完成，开发板已回到初始状态。'
      : '代码已更新并应用，但浏览器存档失败；开发板已回到初始状态，请用「保存工程」导出备份。',
      saved ? 'ok' : 'warn');
    forceRender = true;
    updateButtons();
    renderDebug();
  }

  function setStatus(cls, text) {
    var s = $('status');
    s.className = 'status' + (cls === 'running' ? ' running' : cls === 'error' ? ' error' : '');
    s.textContent = text;
  }

  function updateButtons() {
    var label = $('btn-run-label') || $('btn-run');
    if (label) {
      if (state === 'paused') label.textContent = codeStale ? '重新运行' : '继续';
      else if (state === 'running' && codeStale) label.textContent = '重新运行';
      else label.textContent = '运行';
      label.title = state === 'paused' && codeStale
        ? '代码已修改：会重新编译并从 main 重新运行，不会从暂停点继续'
        : (state === 'running' && codeStale ? '代码已修改：点击会重新编译并从头运行' : '');
    }
    var p = $('btn-pause');
    if (p) p.disabled = state !== 'running';
    syncDesktopTitle();
  }

  function startRun() {
    /* 暂停后改过代码：继续旧 VM 会跑旧程序，必须重新编译、从 main 重新开始 */
    if (state === 'paused' && vm && !vm.done && codeStale) {
      log('代码已修改：不会从暂停点继续，已重新编译并从 main 重新运行。', 'warn');
      if (!build()) return;
    }
    /* 只有"暂停后继续"才沿用旧实例；其余情况都按当前代码重新构建 */
    else if (state !== 'paused' || !vm || vm.done) { if (!build()) return; }
    if (!vm) return;
    state = 'running';
    wdtRestarts = 0;
    pausedAtBp = false;
    setStatus('running', '运行中');
    updateButtons();
    renderDebug();
  }

  $('btn-run').onclick = function () { startRun(); updateButtons(); };
  $('btn-save-apply').onclick = function () { saveAndApply(); };
  $('btn-pause').onclick = function () {
    if (state === 'running') {
      state = 'paused';
      setStatus('paused', codeStale ? '已暂停 · 代码已修改' : '已暂停');
    }
    forceRender = true;
    updateButtons();
    renderDebug();
  };
  $('btn-reset').onclick = function () {
    state = 'stopped';
    if (build()) { log('已复位：端口恢复高电平，程序回到 main 入口。', 'dim'); }
    updateButtons();
  };

  /* 引脚板视图下，主工具栏改为控制硬件页 */
  var nativeRunClick = $('btn-run').onclick;
  $('btn-run').onclick = function () {
    if (curPage === 'board' && boardView === 'pin') { hwRun(); return; }
    if (curPage === 'board' && boardView !== 'native') { setBoardHint('这个视图不运行代码', true); return; }
    nativeRunClick();
  };
  var nativePauseClick = $('btn-pause').onclick;
  $('btn-pause').onclick = function () {
    if (curPage === 'board' && boardView === 'pin') { postHw({ type: 'hw:pause' }); return; }
    if (curPage === 'board' && boardView !== 'native') return;
    nativePauseClick();
  };
  var nativeResetClick = $('btn-reset').onclick;
  $('btn-reset').onclick = function () {
    if (curPage === 'board' && boardView === 'pin') { postHw({ type: 'hw:reset' }); return; }
    if (curPage === 'board' && boardView !== 'native') return;
    nativeResetClick();
  };
  $('btn-clear').onclick = function () { consoleEl.innerHTML = ''; };
  $('btn-build').onclick = function () {
    var ok = build();
    log(ok ? '编译通过，没有语法错误。' : '编译没通过，看左下角「编译输出」里的错误行。', ok ? 'dim' : 'err');
    updateButtons();
  };
  $('btn-format').onclick = function () {
    codeEl.value = codeEl.value.replace(/\t/g, '    ').replace(/[ \t]+$/gm, '');
    refreshGutter();
    saveCode();
    log('已把缩进统一成 4 个空格、并清掉行尾空白。', 'dim');
  };
  /* Ctrl + Enter（macOS 为 Cmd + Enter）：运行 / 暂停 */
  window.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
      e.preventDefault();
      saveAll();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      $('btn-run').onclick();
      return;
    }
    if (e.key === 'Escape') closeZoom();
  });

  /* ---------------- 放大看板（两级） ----------------
     在「写代码」页点它 = 跳到「开发板」页，板子跟着变大（不再浮一层盖住代码）；
     已经在「开发板」页再点 = 全屏铺满，Esc 或再点一次退出。
  ---------------------------------------------------------------- */
  var boardCard = $('board-card') || (function () {
    var el = $('board');
    while (el && el.parentNode) {
      if (String(el.className || '').indexOf('board-panel') >= 0) return el;
      el = el.parentNode;
    }
    return null;
  })();
  function isZoomed() {
    return !!(boardCard && boardCard.classList && boardCard.classList.contains
      && boardCard.classList.contains('board-full'));
  }
  function updateZoomLabel() {
    var b = $('btn-zoom');
    if (!b) return;
    var onBoard = curPage === 'board';
    b.textContent = isZoomed() ? '退出全屏' : (onBoard ? '全屏看板' : '放大看板');
    if (b.setAttribute) {
      b.setAttribute('title', isZoomed() ? '退出全屏（Esc）'
        : (onBoard ? '板子再铺满整个窗口' : '跳到「开发板」页，板子更大'));
      b.setAttribute('aria-pressed', isZoomed() ? 'true' : 'false');
    }
  }
  function closeZoom() {
    if (!isZoomed()) return;
    boardCard.classList.remove('board-full');
    if (document.body && document.body.classList) document.body.classList.remove('no-scroll');
    /* 页头/导航条的 z-index 在全屏面板的堆叠上下文之外，会盖住「退出全屏」按钮；
       全屏期间整体隐藏，退出时恢复。 */
    if (document.body && document.body.classList) document.body.classList.remove('zoomed');
    updateZoomLabel();
  }
  function openZoom() {
    if (!boardCard) return;
    boardCard.classList.add('board-full');
    if (document.body && document.body.classList) document.body.classList.add('no-scroll');
    if (document.body && document.body.classList) document.body.classList.add('zoomed');
    updateZoomLabel();
  }
  $('btn-zoom').onclick = function () {
    if (!boardCard) return;
    if (isZoomed()) { closeZoom(); return; }
    /* 第一下：先跳页；已经在开发板页了才铺满全屏，避免一上来就盖住整个界面 */
    if (curPage !== 'board') { setPage('board'); return; }
    openZoom();
  };
  updateZoomLabel();
  $('speed').oninput = function () {
    speed = parseFloat(this.value);
    $('speed-val').textContent = speed + '×';
    if (curPage === 'board' && boardView === 'pin') postHw({ type: 'hw:speed', speed: speed });
  };

  /* ---------------- 行号 ---------------- */
  function gutterCls(n) {
    var cls = '';
    if (n === focusLine) cls += ' focus';
    if (errLine && (!errFile || errFile === project.active) && n === errLine) cls += ' err';
    if (isBp(project.active, n)) cls += ' bp';
    return cls;
  }
  /* 只改上一行和当前行，避免每次方向键都重刷整栏行号 */
  function markFocusGutter(line) {
    if (!gutter || line === focusLine) return;
    var prev = focusLine;
    focusLine = line;
    var oldRow = gutter.querySelector('div[data-l="' + prev + '"]');
    if (oldRow) oldRow.className = gutterCls(prev);
    var newRow = gutter.querySelector('div[data-l="' + line + '"]');
    if (newRow) newRow.className = gutterCls(line);
  }
  function refreshGutter() {
    var n = codeEl.value.split('\n').length;
    var html = '';
    for (var i = 1; i <= n; i++) {
      var c = gutterCls(i);
      html += '<div data-l="' + i + '"' + (c ? ' class="' + c.trim() + '"' : '') + '>' + i + '</div>';
    }
    gutter.innerHTML = html;
    /* 重建行号会把滚动位置打回顶部：代码滚到中间时一打字行号就全错位，
       所以重建后立刻跟着 textarea 的滚动位置走。 */
    gutter.scrollTop = codeEl.scrollTop;
    lastGutterLine = -1;
  }
  /* 代码变了但没重新 build：正在跑的 VM 还是旧 AST，必须明确告诉用户 */
  function markCodeChanged() {
    codeStale = true;
    if (state === 'running') {
      setStatus('running', '运行中 · 代码已修改（当前仍是旧程序）');
    } else if (state === 'paused') {
      setStatus('paused', '已暂停 · 代码已修改');
    }
    updateButtons();
  }

  codeEl.addEventListener('input', function () {
    var f = fileOf(project.active);
    if (f) f.content = codeEl.value;
    histRecord();
    refreshGutter(); paintCode(); saveCode(); updateCursor();
    ensureCaretVisible();
    markCodeChanged();
    /* 暂停时改代码会把当前行标记一起重建掉，补回来（运行中下一帧也会自己补） */
    if (state === 'running' || state === 'paused') markLine(vmLocalLine());
    acShow();
  });
  codeEl.addEventListener('scroll', function () {
    gutter.scrollTop = codeEl.scrollTop;
    syncCodeScroll();
    acClose();
  });
  codeEl.addEventListener('blur', acClose);
  /* 点回编辑器不会触发 blur；旧下拉必须跟着光标一起收起 */
  codeEl.addEventListener('pointerdown', acClose);
  codeEl.addEventListener('mousedown', acClose);
  codeEl.addEventListener('select', acClose);
  document.addEventListener('pointerdown', function (ev) {
    if (!acEl || acEl.hidden) return;
    var t = ev && ev.target;
    if (t === codeEl || (acEl.contains && acEl.contains(t))) return;
    acClose();
  }, true);
  document.addEventListener('selectionchange', acCaretMoved);
  window.addEventListener('resize', acClose);
  ['click', 'keyup', 'select'].forEach(function (ev) {
    codeEl.addEventListener(ev, updateCursor);
  });
  /* ---------------- 编辑器按键：自动缩进 / 括号配对 / 块缩进 ----------------
     - 回车：继承光标所在行前导空白；行尾是 { 或是控制语句行
       (if/else/for/while/do/switch/case/default) 时多缩进一级；
       光标恰在 { 和 } 之间时拆成三行并把光标放在中间行
     - 输入 { ：在多缩一级的悬空行上打 { 时，自动退回与控制语句同级（Allman 风格）
     - 输入 } ：行首只有空白时，按配对 { 所在行的缩进精确对齐（括号配对扫描，
       连无括号的 if 单语句体也能直接对齐外层块）；找不到配对时退一级
     - 输入 ( [ { ' " ：自动补出配对字符；有选中时改为包围
     - 输入 ) ] } ：光标后已是配对字符则直接跳过（覆盖输入）
     - 退格：光标夹在空配对中间时两个一起删
     - Tab / Shift+Tab ：无选中插入 \t；多行选中整体缩进 / 反缩进
     所有程序化修改都走 applyEdit()，保证高亮层 / 行号 / 存档与输入事件同步。
  ------------------------------------------------------------------ */
  var PAIR_OPEN = { '(': ')', '[': ']', '{': '}' };
  /* 控制语句行：回车后应多缩一级（写无括号的单语句体） */
  var CTRL_PAREN = /^(if|for|while|switch)\s*\(.*\)$/;
  function isCtrlLine(line) {
    var t = line.replace(/^[ \t]+/, '').replace(/[ \t]+$/, '');
    if (!t) return false;
    if (CTRL_PAREN.test(t)) return true;
    if (/^else(\s+if\s*\(.*\))?$/.test(t)) return true;
    if (t === 'do') return true;
    if (/^case\b.*:$/.test(t)) return true;
    if (/^default\s*:$/.test(t)) return true;
    return false;
  }
  /* 往上找最近一条非空行 */
  function prevNonEmptyLine(v, lsB) {
    var head = v.slice(0, Math.max(0, lsB - 1));
    while (head.length) {
      var nl = head.lastIndexOf('\n');
      var line = head.slice(nl + 1);
      if (line.trim() !== '') return line;
      if (nl < 0) break;
      head = head.slice(0, nl);
    }
    return null;
  }
  /* 扫描未闭合的 { ：返回最内层未闭合 { 的下标（跳过字符串/注释），没有则 -1 */
  function enclosingBracePos(text) {
    var stack = [], i = 0, n = text.length;
    while (i < n) {
      var c = text.charAt(i), d = text.charAt(i + 1);
      if (c === '/' && d === '/') { while (i < n && text.charAt(i) !== '\n') i++; continue; }
      if (c === '/' && d === '*') { i += 2; while (i < n - 1 && !(text.charAt(i) === '*' && text.charAt(i + 1) === '/')) i++; i += 2; continue; }
      if (c === '"' || c === "'") { i++; while (i < n && text.charAt(i) !== c) { if (text.charAt(i) === '\\') i++; i++; } i++; continue; }
      if (c === '{') stack.push(i);
      else if (c === '}' && stack.length) stack.pop();
      i++;
    }
    return stack.length ? stack[stack.length - 1] : -1;
  }
  /* ---------------- 自动补全 ---------------- */
  var acEl = null, acItems = [], acIndex = 0, acWord = { start: 0, end: 0 }, acMirror = null;

  function walkNodes(node, fn) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(function (x) { walkNodes(x, fn); }); return; }
    fn(node);
    Object.keys(node).forEach(function (k) { walkNodes(node[k], fn); });
  }

  /* 符号表（自动补全用）：从 VM 的 AST 与内置名表收集，和上面的 collectSymbols 不是一回事 */
  function completionSymbols() {
    var seen = {}, list = [];
    function put(name, kind, detail) {
      if (!name || seen[name]) return;
      seen[name] = { name: name, kind: kind, detail: detail || '' };
      list.push(seen[name]);
    }
    var ast = vm && vm.ast;
    if (ast) {
      (ast.body || []).forEach(function (d) {
        if (d.t === 'func') {
          put(d.name, 'fn', '(' + (d.params || []).map(function (p) { return p.name || '?'; }).join(', ') + ')');
        }
      });
      walkNodes(ast, function (n) {
        if (n.t === 'globaldecl' || n.t === 'decl') {
          (n.vars || []).forEach(function (v) { put(v.name, n.t === 'decl' ? 'var' : 'gvar', ''); });
        } else if (n.t === 'sbit' || n.t === 'sfr') {
          put(n.name, 'reg', n.t);
        }
      });
    }
    (C51.builtinNames || []).forEach(function (n) { put(n, 'fn', '内置'); });
    var core = currentChip();
    (core.sfrNames || []).forEach(function (n) { put(n, 'reg', 'SFR'); });
    Object.keys(core.bitAlias || {}).forEach(function (n) { put(n, 'reg', '位'); });
    /* P0~P3 端口与 Pn_b 位名由 VM 直接识别，但不在 sfr/bit 名单里，补全要能给出 */
    ['P0', 'P1', 'P2', 'P3'].forEach(function (n) {
      put(n, 'reg', '端口');
      for (var b = 0; b < 8; b++) put(n + '_' + b, 'reg', '端口位');
    });
    project.files.forEach(function (f) {
      var re = /#\s*define\s+([A-Za-z_]\w*)/g, m;
      while ((m = re.exec(String(f.content || '')))) put(m[1], 'mac', '#define');
    });
    return list;
  }

  function acCaretPos() {
    var ta = codeEl;
    if (!acMirror) {
      acMirror = document.createElement('div');
      acMirror.style.cssText = 'position:absolute;visibility:hidden;top:-9999px;left:0;'
        + 'white-space:pre-wrap;word-wrap:break-word;overflow:hidden;';
      document.body.appendChild(acMirror);
    }
    var cs = window.getComputedStyle ? window.getComputedStyle(ta) : null;
    ['fontFamily', 'fontSize', 'lineHeight', 'paddingTop', 'paddingRight', 'paddingBottom',
      'paddingLeft', 'letterSpacing', 'tabSize'].forEach(function (p) {
      if (cs && cs[p]) acMirror.style[p] = cs[p];
    });
    acMirror.style.width = ta.clientWidth + 'px';
    acMirror.textContent = ta.value.slice(0, ta.selectionStart);
    var span = document.createElement('span');
    span.textContent = '\u200b';
    acMirror.appendChild(span);
    var lh = parseFloat((cs && cs.lineHeight) || 23) || 23;
    return {
      left: span.offsetLeft - ta.scrollLeft,
      top: span.offsetTop - ta.scrollTop + lh
    };
  }

  function acClose() {
    acItems = [];
    acIndex = 0;
    acWord = { start: 0, end: 0 };
    if (acEl) {
      acEl.hidden = true;
      acEl.setAttribute('aria-hidden', 'true');
      acEl.innerHTML = '';
    }
  }

  function acCaretMoved() {
    if (!acItems.length || !acEl || acEl.hidden) return;
    if (codeEl.selectionStart !== acWord.end || codeEl.selectionEnd !== acWord.end) acClose();
  }

  /* 光标位置是否在注释或字符串里：0=代码，1=行注释，2=块注释，3=字符串，4=字符 */
  function acContextAt(src, pos) {
    var state = 0, c, d;
    for (var i = 0; i < pos; i++) {
      c = src.charAt(i);
      d = src.charAt(i + 1);
      if (state === 0) {
        if (c === '/' && d === '/') { state = 1; i++; }
        else if (c === '/' && d === '*') { state = 2; i++; }
        else if (c === '"') state = 3;
        else if (c === "'") state = 4;
      } else if (state === 1) {
        if (c === '\n') state = 0;
      } else if (state === 2) {
        if (c === '*' && d === '/') { state = 0; i++; }
      } else if (state === 3) {
        if (c === '\\') i++;
        else if (c === '"') state = 0;
      } else if (state === 4) {
        if (c === '\\') i++;
        else if (c === "'") state = 0;
      }
    }
    return state;
  }

  function acCurrentWord() {
    var v = codeEl.value, s = codeEl.selectionStart, e = codeEl.selectionEnd;
    if (s !== e) return null;
    var start = s;
    while (start > 0 && /[A-Za-z0-9_]/.test(v.charAt(start - 1))) start--;
    var word = v.slice(start, s);
    if (!word || !/^[A-Za-z_]/.test(word)) return null;
    /* 不只看当前行：跨行块注释、字符串里的单词也不该弹补全 */
    return acContextAt(v, start) === 0 ? { start: start, end: s, word: word } : null;
  }

  function acShow() {
    var info = acCurrentWord();
    if (!info) { acClose(); return; }
    var q = info.word.toLowerCase();
    var hits = completionSymbols().filter(function (it) {
      return it.name !== info.word && it.name.toLowerCase().indexOf(q) === 0;
    }).sort(function (a, b) {
      return a.name.length - b.name.length || cmpName(a.name, b.name);
    }).slice(0, 40);
    if (!hits.length) { acClose(); return; }
    acItems = hits;
    acIndex = 0;
    acWord = info;
    if (!acEl) acEl = $('ac');
    if (!acEl) return;
    acEl.innerHTML = '';
    acEl.scrollTop = 0;
    hits.forEach(function (it, i) {
      var row = document.createElement('div');
      row.className = 'ac-item' + (i === 0 ? ' on' : '');
      var k = document.createElement('span');
      k.className = 'k';
      k.textContent = it.kind === 'fn' ? 'fn' : (it.kind === 'mac' ? 'def'
        : (it.kind === 'reg' ? 'reg' : 'var'));
      var n = document.createElement('span');
      var isSig = it.kind === 'fn' && it.detail && it.detail.charAt(0) === '(';
      n.textContent = it.name + (isSig ? it.detail : '');
      var d = document.createElement('span');
      d.className = 'd';
      d.textContent = isSig ? '' : it.detail;
      row.appendChild(k);
      row.appendChild(n);
      row.appendChild(d);
      row.addEventListener('mousedown', function (ev) {
        if (ev && ev.preventDefault) ev.preventDefault();
        acIndex = i;
        acAccept();
      });
      acEl.appendChild(row);
    });
    var pos = acCaretPos();
    acEl.hidden = false;
    acEl.setAttribute('aria-hidden', 'false');
    acEl.style.left = Math.max(4, Math.min(pos.left, (codeEl.clientWidth || 400) - 210)) + 'px';
    acEl.style.top = Math.min(pos.top, (codeEl.clientHeight || 300) - 214) + 'px';
  }

  function acMove(delta) {
    if (!acItems.length || !acEl) return;
    acIndex = (acIndex + delta + acItems.length) % acItems.length;
    Array.prototype.forEach.call(acEl.children, function (el, i) {
      el.className = 'ac-item' + (i === acIndex ? ' on' : '');
    });
    var row = acEl.children[acIndex];
    if (row && typeof row.scrollIntoView === 'function') {
      row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  function acAccept() {
    if (!acItems.length) return;
    var it = acItems[acIndex];
    var insert = it.name + (it.kind === 'fn' ? '(' : '');
    var next = codeEl.value.slice(0, acWord.start) + insert + codeEl.value.slice(acWord.end);
    var caret = acWord.start + insert.length;
    acClose();
    applyEdit(next, caret);
  }

  function applyEdit(v, s, e) {
    acClose();
    codeEl.value = v;
    codeEl.selectionStart = s;
    codeEl.selectionEnd = (e == null ? s : e);
    var f = fileOf(project.active);
    if (f) f.content = v;
    histRecord();
    refreshGutter(); paintCode(); saveCode(); updateCursor();
    ensureCaretVisible();
    markCodeChanged();
  }

  /* ---------------- 手机软键盘工具条 ----------------
     按钮走和键盘同样的 applyEdit()，撤销栈、行号、着色都跟着更新。 */
  (function initSoftkeys() {
    var bar = $('softkeys');
    if (!bar || !bar.addEventListener) return;
    var PAIRS = {
      tab: ['\t', 0], brace: ['{}', 1], paren: ['()', 1], quote: ['""', 1],
      block: ['/* */', 3], line: ['// ', 0], semi: [';', 0]
    };
    /* 手机上点按钮会先把 textarea 的焦点/选区带走：pointerdown 时记住光标，
       并阻止按钮抢焦点；click 时再按记住的位置插入。 */
    var savedSel = null, lastPointer = 0;
    function rememberSel() {
      savedSel = { s: codeEl.selectionStart, e: codeEl.selectionEnd };
    }
    function keepFocus(e) {
      var b = e.target && e.target.closest ? e.target.closest('button[data-soft]') : null;
      if (!b) return;
      rememberSel();
      lastPointer = Date.now();
      if (e.preventDefault) e.preventDefault();
    }
    bar.addEventListener('pointerdown', keepFocus);
    bar.addEventListener('mousedown', keepFocus);
    function insert(text, back) {
      var v = codeEl.value, s = codeEl.selectionStart, e = codeEl.selectionEnd;
      applyEdit(v.slice(0, s) + text + v.slice(e), s + text.length - back);
      if (codeEl.focus) codeEl.focus();
    }
    function caretMove(dx, dy) {
      var v = codeEl.value, s = codeEl.selectionStart, e = codeEl.selectionEnd, pos;
      if (s !== e) {
        pos = dx < 0 ? s : e;
      } else {
        pos = s;
        if (dx) pos = Math.max(0, Math.min(v.length, pos + dx));
        if (dy) {
          var lineStart = v.lastIndexOf('\n', pos - 1) + 1;
          var col = pos - lineStart;
          if (dy < 0) {
            if (lineStart === 0) return;
            var prevStart = v.lastIndexOf('\n', lineStart - 2) + 1;
            pos = prevStart + Math.min(col, lineStart - 1 - prevStart);
          } else {
            var lineEnd = v.indexOf('\n', pos);
            if (lineEnd < 0) return;
            var nextStart = lineEnd + 1;
            var nextEnd = v.indexOf('\n', nextStart);
            if (nextEnd < 0) nextEnd = v.length;
            pos = nextStart + Math.min(col, nextEnd - nextStart);
          }
        }
      }
      codeEl.selectionStart = codeEl.selectionEnd = pos;
      if (codeEl.focus) codeEl.focus();
      updateCursor();
      ensureCaretVisible();
    }
    bar.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('button[data-soft]') : null;
      if (!b) return;
      e.preventDefault();
      if (savedSel && Date.now() - lastPointer < 800) {
        codeEl.selectionStart = savedSel.s;
        codeEl.selectionEnd = savedSel.e;
      }
      var k = b.getAttribute('data-soft');
      if (k === 'hide') { if (codeEl.blur) codeEl.blur(); return; }
      if (k === 'undo') { histUndo(); if (codeEl.focus) codeEl.focus(); return; }
      if (k === 'redo') { histRedo(); if (codeEl.focus) codeEl.focus(); return; }
      if (k === 'left') { caretMove(-1, 0); return; }
      if (k === 'right') { caretMove(1, 0); return; }
      if (k === 'up') { caretMove(0, -1); return; }
      if (k === 'down') { caretMove(0, 1); return; }
      var p = PAIRS[k];
      if (p) insert(p[0], p[1] || 0);
    });

    /* 软键盘弹出/收起会改变可视高度：等动画结束把光标所在行滚回视野，
       否则 iOS 上光标常常被键盘挡住，只能盲打。 */
    function caretIntoView() {
      if (document.activeElement === codeEl) ensureCaretVisible();
    }
    if (window.visualViewport && window.visualViewport.addEventListener) {
      window.visualViewport.addEventListener('resize', function () {
        setTimeout(caretIntoView, 120);
      });
      window.visualViewport.addEventListener('scroll', caretIntoView);
    }
    if (codeEl.addEventListener) {
      codeEl.addEventListener('focus', function () {
        setTimeout(caretIntoView, 320);
      });
    }
  })();
  codeEl.addEventListener('keydown', function (e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape' && acEl && !acEl.hidden) {
      e.preventDefault();
      acClose();
      return;
    }
    if (acItems.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); acMove(1); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); acMove(-1); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); acAccept(); return; }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight'
        || e.key === 'Home' || e.key === 'End'
        || e.key === 'PageUp' || e.key === 'PageDown') {
        acClose();
      }
    }
    var v = this.value, s = this.selectionStart, en = this.selectionEnd;

    /* --- Tab / Shift+Tab --- */
    if (e.key === 'Tab') {
      e.preventDefault();
      var ls = v.lastIndexOf('\n', s - 1) + 1;
      var le = v.indexOf('\n', en); if (le < 0) le = v.length;
      var multi = v.slice(s, en).indexOf('\n') >= 0;
      if (!multi && !e.shiftKey) {
        applyEdit(v.slice(0, s) + '\t' + v.slice(en), s + 1);
      } else if (!multi && e.shiftKey) {
        var seg = v.slice(ls, le);
        var m = seg.match(/^\t/);
        var cut = m ? 1 : (seg.match(/^ {1,4}/) || [''])[0].length;
        if (!cut) return;
        applyEdit(v.slice(0, ls) + seg.slice(cut) + v.slice(le), Math.max(ls, s - cut));
      } else {
        var chunk = v.slice(ls, le);
        if (e.shiftKey) {
          /* 逐行回退一个缩进单位（\t 或最多 4 个空格） */
          var lines = chunk.split('\n');
          var removals = [], at = ls;
          for (var i = 0; i < lines.length; i++) {
            var one = lines[i].match(/^\t/) || lines[i].match(/^ {1,4}/);
            if (one && one[0].length) {
              removals.push({ at: at, n: one[0].length });
              lines[i] = lines[i].slice(one[0].length);
            }
            at += lines[i].length + 1;
          }
          var rebuilt = lines.join('\n');
          /* 依据各次行首删除量平移光标/选区 */
          function shiftPos(p) {
            var d = p;
            for (var j = 0; j < removals.length; j++) {
              var r = removals[j];
              if (r.at + r.n <= p) d -= r.n;
              else if (r.at < p) d -= (p - r.at);
            }
            return d;
          }
          applyEdit(v.slice(0, ls) + rebuilt + v.slice(le), shiftPos(s), shiftPos(en));
        } else {
          var nv2 = v.slice(0, ls) + chunk.replace(/^/gm, '\t') + v.slice(le);
          var nl = chunk.split('\n').length;
          applyEdit(nv2, s + 1, en + nl);
        }
      }
      return;
    }

    /* --- Ctrl+/ ：整行注释切换 --- */
    if (e.key === '/' && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      var cLs = v.lastIndexOf('\n', s - 1) + 1;
      var cLe = v.indexOf('\n', en); if (cLe < 0) cLe = v.length;
      var cLines = v.slice(cLs, cLe).split('\n');
      /* 只要有一行没注释就整体加注释，全有注释才整体取消 */
      var allC = cLines.every(function (l) {
        var t = l.replace(/^[ \t]+/, '');
        return t === '' || t.slice(0, 2) === '//';
      });
      var edits = [];
      var out = cLines.map(function (l, idx) {
        var t = l.replace(/^[ \t]+/, '');
        if (t === '') return l;
        var ind = l.match(/^[ \t]*/)[0].length;
        var at = cLs;
        for (var j = 0; j < idx; j++) at += cLines[j].length + 1;
        if (allC) {
          var m2 = l.slice(ind).match(/^\/\/ ?/);
          var del = m2 ? m2[0].length : 0;
          edits.push({ at: at + ind, del: del, ins: 0 });
          return l.slice(0, ind) + l.slice(ind + del);
        }
        edits.push({ at: at + ind, del: 0, ins: 3 });
        return l.slice(0, ind) + '// ' + l.slice(ind);
      });
      var adjC = function (p) {
        var d = p;
        for (var j = 0; j < edits.length; j++) {
          var e2 = edits[j];
          if (e2.at < p) d += (e2.ins - Math.min(e2.del, p - e2.at));
        }
        return d;
      };
      applyEdit(v.slice(0, cLs) + out.join('\n') + v.slice(cLe), adjC(s), adjC(en));
      return;
    }

    /* --- 回车：自动缩进 --- */
    if (e.key === 'Enter' && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      var before = v.slice(0, s), after = v.slice(en);
      var ls2 = before.lastIndexOf('\n') + 1;
      var lead = (before.slice(ls2).match(/^[ \t]*/) || [''])[0];
      var cur = before.slice(ls2);
      /* 只看光标所在这一行：行尾是 { 或控制语句（if/else/for/while/do/switch/case）
         才多缩一级；不能拿整段 before 判断，否则 { 后的空行上按回车
         会被误判成“刚打完 {”而多缩一级 */
      var openBrace = /\{\s*$/.test(cur);
      var ctrl = !openBrace && isCtrlLine(cur);
      var unit = (lead.indexOf('\t') >= 0 || lead === '') ? '\t' : '    ';
      var closeNext = after.charAt(0) === '}';
      if (openBrace && closeNext) {
        /* 在 { 和 } 之间回车：拆成三行，光标放中间 */
        var ins = '\n' + lead + unit + '\n' + lead;
        applyEdit(v.slice(0, s) + ins + v.slice(en), s + 1 + lead.length + unit.length);
      } else if (openBrace || ctrl) {
        applyEdit(v.slice(0, s) + '\n' + lead + unit + v.slice(en), s + 1 + lead.length + unit.length);
      } else {
        applyEdit(v.slice(0, s) + '\n' + lead + v.slice(en), s + 1 + lead.length);
      }
      return;
    }

    /* --- 退格：删除空配对 --- */
    if (e.key === 'Backspace' && s === en && s > 0) {
      var prev = v.charAt(s - 1), nxt = v.charAt(s);
      if ((PAIR_OPEN[prev] && PAIR_OPEN[prev] === nxt) || ((prev === '"' || prev === "'") && prev === nxt)) {
        e.preventDefault();
        applyEdit(v.slice(0, s - 1) + v.slice(s + 1), s - 1);
      }
      return;
    }

    var ch = (e.key && e.key.length === 1) ? e.key : null;
    if (!ch) return;

    /* --- 覆盖输入：光标后已是配对字符则跳过 --- */
    if (s === en && (ch === ')' || ch === ']' || ch === '}' || ch === '"' || ch === "'") && v.charAt(s) === ch) {
      e.preventDefault();
      this.selectionStart = this.selectionEnd = s + 1;
      updateCursor();
      return;
    }

    /* --- 输入 { ：在多缩一级的悬空行上自动回到控制语句同级（Allman 风格） --- */
    if (ch === '{' && s === en) {
      var lsB = v.lastIndexOf('\n', s - 1) + 1;
      var leadB = v.slice(lsB, s);
      if (leadB && /^[ \t]+$/.test(leadB)) {
        var pl = prevNonEmptyLine(v, lsB);
        if (pl !== null && isCtrlLine(pl)) {
          var pLead = (pl.match(/^[ \t]*/) || [''])[0];
          if (pLead.length < leadB.length) {
            applyEdit(v.slice(0, lsB) + pLead + '{}' + v.slice(s), lsB + pLead.length + 1);
            e.preventDefault();
            return;
          }
        }
      }
    }

    /* --- 电致回退：在只有空白的行首输入 } 时对齐配对 { 所在行 --- */
    if (ch === '}' && s === en) {
      var ls3 = v.lastIndexOf('\n', s - 1) + 1;
      var lead3 = v.slice(ls3, s);
      if (/^[ \t]+$/.test(lead3)) {
        /* 按未闭合的 { 找目标缩进：无括号 if 体后的 } 也能直接对齐外层块 */
        var bp = enclosingBracePos(v.slice(0, ls3));
        var tLead = null;
        if (bp >= 0) {
          var bl = v.lastIndexOf('\n', bp - 1) + 1;
          tLead = (v.slice(bl).match(/^[ \t]*/) || [''])[0];
        }
        if (tLead !== null && tLead !== lead3) {
          applyEdit(v.slice(0, ls3) + tLead + '}' + v.slice(s), ls3 + tLead.length + 1);
          e.preventDefault();
          return;
        }
        if (tLead === null) {
          var unit3 = lead3.match(/(\t| {1,4})$/);
          if (unit3) {
            var cut3 = lead3.length - unit3[1].length;
            applyEdit(v.slice(0, ls3 + cut3) + '}' + v.slice(s), ls3 + cut3 + 1);
            e.preventDefault();
            return;
          }
        }
      }
    }

    /* --- 自动配对 / 包围 --- */
    if (PAIR_OPEN[ch] || ch === '"' || ch === "'") {
      var close = PAIR_OPEN[ch] || ch;
      if (s !== en) {
        applyEdit(v.slice(0, s) + ch + v.slice(s, en) + close + v.slice(en), s + 1, en + 1);
      } else if (ch === '"' || ch === "'") {
        /* 前面是标识符字符时不自动配对（如输入 don't 这类场景） */
        if (/[A-Za-z0-9_]/.test(v.charAt(s - 1))) return;
        applyEdit(v.slice(0, s) + ch + close + v.slice(s), s + 1);
      } else {
        applyEdit(v.slice(0, s) + ch + close + v.slice(s), s + 1);
      }
      e.preventDefault();
      return;
    }
  });

  function markLine(line) {
    if (line === lastGutterLine) return;
    lastGutterLine = line;
    paintMarks();
    var rows = gutter.children;
    for (var i = 0; i < rows.length; i++) {
      var n = +rows[i].dataset.l;
      var cls = gutterCls(n);
      if (n === line) cls = (cls ? cls + ' ' : '') + 'cur';
      rows[i].className = cls;
    }
  }

  /* ---------------- 按键抖动 ----------------
     真实按键在按下/松开的瞬间电平会来回跳几毫秒。
     打开后 hw.readPort 在抖动窗口内返回乱跳的 P3 值，用来检验消抖代码。
  ------------------------------------------------------------------ */
  var bounceOn = false;
  if ($('btn-bounce')) $('btn-bounce').onclick = function () {
    bounceOn = !bounceOn;
    this.textContent = '抖动 ' + (bounceOn ? '开' : '关');
    if (hw && hw.bounce) hw.bounce.on = bounceOn;
    log(bounceOn
      ? '已开启按键抖动：每次按下/松开后的 5~20 ms 内电平会乱跳（5 V 板子上真实按键就是这样），看看你的消抖代码还管不管用。'
      : '已关闭按键抖动：按键电平干净切换，等同理想按键。', bounceOn ? 'warn' : 'dim');
  };

  /* ---------------- 蜂鸣器声音 ---------------- */
  var soundOn = false, actx = null, osc = null, gain = null, lastFlips = 0;
  $('btn-sound').onclick = function () {
    soundOn = !soundOn;
    this.textContent = '声音 ' + (soundOn ? '开' : '关');
    if (soundOn && !actx) {
      try {
        actx = new (window.AudioContext || window.webkitAudioContext)();
        osc = actx.createOscillator();
        gain = actx.createGain();
        osc.type = 'square';
        osc.frequency.value = 1000;
        gain.gain.value = 0;
        osc.connect(gain); gain.connect(actx.destination);
        osc.start();
      } catch (e) { log('当前浏览器不支持音频输出，只显示蜂鸣器动画。', 'dim'); soundOn = false; this.textContent = '声音 关'; }
    }
    if (actx && actx.state === 'suspended') actx.resume();
  };
  /* ---------------- 液晶型号 / 无线模块 ----------------
     12864 与 1602 共用 P0 + P2.5~P2.7；NRF24L01 占 P1.0~P1.4。
     两者都只改 hw 模型，不碰用户代码，切换后强制重绘。 */
  function setLcdKind(kind, save) {
    lcdKind = kind === '12864' ? '12864' : '1602';
    if (hw && hw.setLcdKind) hw.setLcdKind(lcdKind);
    if (lcd1602Group) lcd1602Group.setAttribute('visibility', lcdKind === '1602' ? 'visible' : 'hidden');
    if (lcd64Group) lcd64Group.setAttribute('visibility', lcdKind === '12864' ? 'visible' : 'hidden');
    if (lcdKindLabel) lcdKindLabel.textContent = lcdKind;
    var btn = $('btn-lcd');
    if (btn) btn.textContent = '屏 ' + lcdKind;
    if (save !== false) {
      try { localStorage.setItem('c51lab.lcd', lcdKind); } catch (e) {}
    }
    rLcdKind = ''; rLcd = ['', ''];
    forceRender = true;
  }
  function setNrf(on, save) {
    nrfOn = !!on;
    if (hw && hw.setNrf) hw.setNrf(nrfOn);
    var btn = $('btn-nrf');
    if (btn) btn.textContent = '无线 ' + (nrfOn ? '开' : '关');
    if (save !== false) {
      try { localStorage.setItem('c51lab.nrf', nrfOn ? '1' : '0'); } catch (e) {}
    }
    forceRender = true;
  }
  (function initBoardExtras() {
    try {
      var cunLcd = localStorage.getItem('c51lab.lcd');
      if (cunLcd === '12864') lcdKind = '12864';
      nrfOn = localStorage.getItem('c51lab.nrf') === '1';
    } catch (e) {}
    var lb = $('btn-lcd');
    if (lb) lb.onclick = function () { setLcdKind(lcdKind === '1602' ? '12864' : '1602'); };
    var nb = $('btn-nrf');
    if (nb) nb.onclick = function () { setNrf(!nrfOn); };
    setLcdKind(lcdKind, false);
    setNrf(nrfOn, false);
  })();

  function updateSound() {
    /* 翻转次数要一直更新：render() 用它判断蜂鸣器要不要亮，不能只在开声音时维护 */
    var flips = hw ? hw.buzzer.flips : 0;
    if (!gain) { lastFlips = flips; return; }
    var active = false, freq = 0;
    if (soundOn && vm && hw && state === 'running') {
      var gap = hw.buzzer.lastFlip - hw.buzzer.prevFlip;
      /* 最近一次翻转还在 120ms 内、且相邻两次翻转的间隔够短，才算真的在发声 */
      active = gap > 0.05 && gap < 100 && (vm.vtime - hw.buzzer.lastFlip) < 120;
      /* 声音跟着程序的翻转频率走：半周期 gap(ms) → 频率 1000/(2·gap) Hz。
         软件延时、定时器中断改一下，音高就跟着变；超出人耳/扬声器范围时夹住。 */
      if (active) freq = Math.max(20, Math.min(8000, 1000 / (2 * gap)));
    }
    lastFlips = flips;
    if (osc && freq) osc.frequency.value = freq;
    gain.gain.value = active ? 0.04 : 0;
  }
  /* 浏览器会在切后台时把音频挂起：用户下一次点页面就把声音接回来，免得以为坏了 */
  document.addEventListener('pointerdown', function () {
    if (soundOn && actx && actx.state === 'suspended') actx.resume();
  }, true);

  /* ---------------- 渲染 ----------------
     只有「正在运行」或明确要求重绘（forceRender）时才碰 DOM。
     以前每帧无条件写 80 多个属性，闲着也跑满 60fps；现在停着就完全不写。
  ------------------------------------------------------------------ */
  var forceRender = false;
  /* 渲染缓存：值没变就不写 DOM，避免每帧几百次重复 setAttribute */
  var rLed = [], rSeg = [], rLcd = ['', ''], rPortHex = {}, rPortBits = {},
      rBuzzerFill = null, rBuzzerText = null, rVtime = null, rSteps = null, rFanText = null;
  function resetRenderCache() {
    rLed = []; rSeg = []; rLcd = ['', '']; rPortHex = {}; rPortBits = {};
    rBuzzerFill = null; rBuzzerText = null; rVtime = null; rSteps = null; rFanText = null;
  }
  function paintDot8() {
    if (!hw || !hw.dot8) return;
    for (var r = 0; r < 8; r++) {
      for (var c = 0; c < 8; c++) {
        var el = dotEls[r * 8 + c];
        if (!el) continue;
        var on = ((hw.dot8.fb[r] >> (7 - c)) & 1) === 1;
        if (el._on === on) continue;
        el._on = on;
        el.setAttribute('fill', on ? '#ff4a38' : '#282d34');
      }
    }
  }
  function render() {
    var i, b;
    for (i = 0; i < 8; i++) {
      var on = hw && hw.leds[i] ? 1 : 0;
      if (rLed[i] !== on) {
        rLed[i] = on;
        ledEls[i].setAttribute('fill', on ? '#ff3a22' : '#7d3a30');
        ledHalo[i].setAttribute('opacity', on ? 0.38 : 0);
      }
    }
    for (i = 0; i < 8; i++) {
      var code = 0;
      if (hw && vm && (vm.vtime - hw.nixieTime[i]) < 40) code = hw.nixie[i];
      if (rSeg[i] === code) continue;
      rSeg[i] = code;
      for (var s = 0; s < 7; s++) {
        var lit = (code >> s) & 1;
        segEls[i][SEG_ORDER[s]].setAttribute('fill', lit ? '#ff3d1e' : '#5c6057');
      }
      dpEls[i].setAttribute('fill', ((code >> 7) & 1) ? '#ff3d1e' : '#5c6057');
    }
    if (hw) {
      var kind = (hw.lcd64 && hw.lcd64.kind === '12864') ? '12864' : '1602';
      if (rLcdKind !== kind) {
        rLcdKind = kind;
        if (lcd1602Group) lcd1602Group.setAttribute('visibility', kind === '1602' ? 'visible' : 'hidden');
        if (lcd64Group) lcd64Group.setAttribute('visibility', kind === '12864' ? 'visible' : 'hidden');
        if (lcdKindLabel) lcdKindLabel.textContent = kind;
        rLcd = ['', ''];
      }
      if (kind === '12864' && hw.lcd64Text) {
        var rows64 = hw.lcd64Text();
        for (var lr = 0; lr < 4; lr++) {
          var rv = rows64[lr] || '';
          if (rLcd[lr] !== rv) { rLcd[lr] = rv; lcd64Lines[lr].textContent = rv; }
        }
      } else {
        var lines = hw.lcdText();
        if (rLcd[0] !== lines[0]) { rLcd[0] = lines[0]; lcdLines[0].textContent = lines[0]; }
        if (rLcd[1] !== lines[1]) { rLcd[1] = lines[1]; lcdLines[1].textContent = lines[1]; }
      }
      var buzzing = state === 'running' && hw.buzzer.flips - lastFlips > 0;
      var fill = buzzing ? '#f0b429' : '#333941';
      if (rBuzzerFill !== fill) { rBuzzerFill = fill; buzzerEl.setAttribute('fill', fill); }
      var btext = '蜂鸣器 翻转 ' + hw.buzzer.flips + ' 次' + (hw.buzzer.flips > 0 && !soundOn ? ' · 声音关' : '');
      if (rBuzzerText !== btext) { rBuzzerText = btext; buzzerText.textContent = btext; }
      paintDot8();
      var msp = hw.motor ? hw.motor.speed : 0;
      fanAngle = (fanAngle + msp * 16) % 360;
      if (fanRotor) fanRotor.setAttribute('transform', 'rotate(' + fanAngle.toFixed(1) + ' 505 642)');
      var mlabel = Math.abs(msp) < 0.02 ? '停'
        : (msp > 0 ? '正转 ' : '反转 ') + Math.round(Math.abs(msp) * 100) + '%';
      var ftxt = '风扇 · ' + mlabel;
      if (rFanText !== ftxt) {
        rFanText = ftxt;
        if (fanText) fanText.textContent = ftxt;
        var motorOut = $('motor-out');
        if (motorOut) {
          motorOut.textContent = mlabel;
          if (motorOut.classList) motorOut.classList.toggle('is-idle', Math.abs(msp) < 0.02);
        }
      }
      syncEeprom();
    }
    if (vm) {
      ['P0', 'P1', 'P2', 'P3'].forEach(function (p) {
        var v = vm.ports[p];
        var hex = '0x' + ('0' + v.toString(16).toUpperCase()).slice(-2);
        if (rPortHex[p] !== hex) { rPortHex[p] = hex; portHex[p].textContent = hex; }
        if (rPortBits[p] === v) return;
        rPortBits[p] = v;
        for (b = 0; b < 8; b++) {
          var bit = (v >> b) & 1;
          var el = portBits[p][b];
          el.textContent = bit;
          el.className = 'bit ' + (bit ? 'one' : 'zero');
        }
      });
      var vt = vm.vtime.toFixed(0);
      if (rVtime !== vt) { rVtime = vt; $('vtime').textContent = vt + ' ms'; }
      if (rSteps !== vm.stepCount) { rSteps = vm.stepCount; $('steps').textContent = vm.stepCount + ' 条语句'; }
      if (state === 'running' || state === 'paused') markLine(vmLocalLine());
      else paintMarks();
    }
    renderWatch();
    updateSound();
  }

  /* ---------------- 主循环 ---------------- */
  var lastTs = 0, lastScopeT = -1, lastScopeState = '';
  var lastDevT = 0, lastRtcReal = 0;
  /* 引脚冲突只在运行中隔几百毫秒查一次，同一组冲突只提示一次 */
  var lastPinCheck = 0, pinWarned = {};
  function frame(ts) {
    var dt = lastTs ? Math.min(60, ts - lastTs) : 16;
    lastTs = ts;
    /* 程序没跑时 DS1302 按真实时间走；跑起来后由虚拟时间推进，避免重复计时 */
    if (hw) {
      var nowReal = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      if (state !== 'running' && lastRtcReal) hw.tickRtc(nowReal - lastRtcReal);
      lastRtcReal = nowReal;
    }
    if (state === 'running' && vm && !vm.done) {
      if (ts - lastPinCheck > 400 && vm.pinConflicts) {
        lastPinCheck = ts;
        var pc = vm.pinConflicts();
        for (var pi = 0; pi < pc.length; pi++) {
          var pkey = pc[pi].pin + '|' + pc[pi].users.join('+');
          if (pinWarned[pkey]) continue;
          pinWarned[pkey] = true;
          log('引脚冲突：' + pc[pi].pin + ' 同时被 ' + pc[pi].users.join('、')
            + ' 占用，真芯片上只有一个能生效', 'warn');
        }
      }
      var pr = vm.pump(3000, dt * speed, checkBp);
      if (pr.stopped) {
        state = 'paused';
        pausedAtBp = true;
        setStatus('paused', '停在断点');
        focusVmLine();
        var bloc = mapUnitLine(vm.line);
        log('停在断点：' + (bloc ? bloc.file + ' 第 ' + bloc.line + ' 行' : '第 ' + vm.line + ' 行'), 'dim');
        forceRender = true;
        renderDebug();
        setBottomTab('debug');
        updateButtons();
      } else if (vm.error) {
        log(vm.error, 'err');
        var rl = mapUnitLine(vm.line);
        errFile = rl ? rl.file : (project.active || '');
        errLine = rl ? rl.line : (vm.line || 0);
        refreshGutter();
        paintMarks();
        buildLine((errFile || 'main.c') + '(' + errLine + '): run error: ' + vm.error, 'err', errLine, errFile);
        addRunProblem(vm.error, errFile, errLine);
        setBuildSum('运行出错', 'err');
        state = 'stopped';
        setStatus('error', '运行出错');
        forceRender = true;
        updateButtons();
      } else if (vm.done && vm.resetBy) {
        /* 看门狗溢出 / 软件复位：真芯片会自己从头跑，模拟器也照做，但要封顶，
           否则一个忘了喂狗的程序会每 30 ms 复位一次，把控制台刷满。 */
        wdtRestarts++;
        var whyText = vm.resetBy === 'software' ? '软件复位（IAP_CONTR.SWRST）' : '看门狗溢出';
        log(whyText + '：程序复位并从 main 重新开始（第 ' + wdtRestarts + ' 次）。', 'warn');
        if (wdtRestarts > 5) {
          log('连续复位超过 5 次，先停住：检查 WDT_CONTR 的 PS 与喂狗位置。', 'err');
          state = 'stopped';
          setStatus('stopped', '连续复位');
          forceRender = true;
          updateButtons();
        } else {
          if (!build()) {
            state = 'stopped';
            setStatus('stopped', '复位后编译失败');
            updateButtons();
          } else {
            state = 'running';
            setStatus('running', '复位后运行中');
            updateButtons();
          }
          forceRender = true;
        }
      } else if (vm.done) {
        log('程序执行完毕（main 已返回）。想让程序一直跑，请在 main 里写 while(1)。', 'dim');
        state = 'stopped';
        setStatus('stopped', '已结束');
        forceRender = true;
        updateButtons();
      }
    }
    if (!isArmProject() && (state === 'running' || forceRender)) {
      render();
      forceRender = false;
    }
    /* 串口有新增输出就刷新监视器；FE 不产生输出，单独每帧刷一下（只在串口标签打开时碰 DOM） */
    if (!isArmProject() && bottomTab === 'serial' && curPage === 'code') {
      updateSerialFe();
      if (vm && vm.serial.length !== lastSerialLen) renderSerial();
    }
    /* 运行中随虚拟时间重画；状态切换（停止/暂停/断点）也重画一次，
       底部「本次运行已结束」才会跟着更新 */
    if (!isArmProject() && curPage === 'scope' && (!vm || vm.vtime !== lastScopeT || state !== lastScopeState)) {
      lastScopeT = vm ? vm.vtime : -1;
      lastScopeState = state;
      drawScope();
    }
    /* 板载器件的时间/滑块读数：只在开发板页每 250ms 刷一次；STM32 板上没有这些器件 */
    if (curPage === 'board' && ts - lastDevT > 250) {
      lastDevT = ts;
      if (!isArmProject()) renderDevices();
    }
    requestAnimationFrame(frame);
  }

  buildBoard();
  buildPorts();
  setPage('code');
  syncBoardChipView();
  syncLineH();
  var hash = (typeof location !== 'undefined' && location.hash) || '';
  var hasSharedProject = /[#&]p=[A-Za-z0-9_-]+/.test(hash);
  var hasSharedCode = /[#&]c=[A-Za-z0-9_-]+/.test(hash);
  /* 没有分享参数时优先恢复浏览器里的 free 工程；没有存档就开一个空白工程 */
  var freeSaved = (!hasSharedProject && !hasSharedCode) ? readProject('free') : null;
  if (!freeSaved || !applyProjectData(freeSaved)) {
    openBlankProject(true);
  } else if (freeSaved.slotId) {
    /* 上次停在某个槽位：把归属接回来，后续自动保存继续刷新该槽位 */
    project.slotId = freeSaved.slotId;
    saveProject();
  }
  renderChipSelect();
  paintCode();
  updateCursor();
  renderWatch();
  updateFsUi();
  restoreDir();
  var pm = /page=(code|notes|board|circuit|scope)/.exec(hash);
  if (pm) openPage(pm[1]);
  var pmatch = /[#&]p=([A-Za-z0-9_-]+)/.exec(hash);
  if (pmatch) {
    try {
      var shared = JSON.parse(b64dec(pmatch[1]));
      if (shared && shared.files && shared.files.length) {
        project = {
          name: shared.name || '分享的工程',
          chipId: normalizeChipId(shared.chipId),
          boardId: shared.boardId || '51lab',
          files: shared.files.filter(function (f) { return f && f.path; })
            .map(function (f) {
              return makeFileRecord(f.path, String(f.content == null ? '' : f.content), {
                encoding: f.encoding, bom: f.bom, eol: f.eol
              });
            }),
          folders: Array.isArray(shared.folders) ? shared.folders : [],
          folderGroup: (shared.folderGroup && typeof shared.folderGroup === 'object'
            && !Array.isArray(shared.folderGroup)) ? shared.folderGroup : {},
          groups: Array.isArray(shared.groups) ? shared.groups : [],
          open: (Array.isArray(shared.open) ? shared.open : []).filter(function (x) {
            return shared.files.some(function (f) { return f.path === x; });
          }),
          active: shared.active || shared.files[0].path
        };
        ensureGroups(project);
        if (!project.open.length) project.open = [project.files[0].path];
        if (!fileOf(project.active)) project.active = project.files[0].path;
        codeEl.value = fileOf(project.active).content;
        renderTabs();
        renderTree();
        refreshGutter();
        paintCode();
        build();
        log('已从分享链接还原工程「' + project.name + '」（' + project.files.length + ' 个文件）。', 'ok');
      }
    } catch (e) {
      log('分享链接里的工程解析失败，当前工程保持不变。', 'err');
    }
  }
  var cm = /[#&]c=([A-Za-z0-9_-]+)/.exec(hash);
  if (cm) {
    try {
      var f0 = fileOf('main.c') || project.files[0];
      f0.content = b64dec(cm[1]);
      project.active = f0.path;
      codeEl.value = f0.content;
      refreshGutter();
      paintCode();
      build();
      log('已从分享链接还原代码（' + codeEl.value.length + ' 个字符）。', 'ok');
    } catch (e) {
      log('分享链接里的代码解析失败，当前工程保持不变。', 'err');
    }
  }
  /* ---------------- 只读分享：链接带 ro=1 时锁编辑，可一键复制成自己的工程 ---------------- */
  if (/[#&]ro=1(?:&|$)/.test(hash)) {
    var roLockIds = ['btn-format', 'btn-new-file', 'btn-new-folder', 'btn-import', 'btn-clean', 'proj-import', 'proj-clean'];
    var roSetLock = function (locked) {
      roLockIds.forEach(function (id) {
        var b = $(id);
        if (b) b.disabled = locked;
      });
    };
    codeEl.readOnly = true;
    roSetLock(true);
    var roBar = document.createElement('div');
    roBar.className = 'ro-bar';
    var roText = document.createElement('span');
    roText.textContent = '这是别人分享的只读工程，可以运行、调试、看开发板；想改代码，先复制成自己的工程。';
    var roFork = document.createElement('button');
    roFork.className = 'btn sm';
    roFork.textContent = '复制为自己的工程';
    roFork.onclick = function () {
      codeEl.readOnly = false;
      roSetLock(false);
      roBar.remove();
      project.name += '（副本）';
      saveProject();
      log('已复制为可编辑工程「' + project.name + '」，随便改。', 'ok');
    };
    roBar.appendChild(roText);
    roBar.appendChild(roFork);
    var roWrap = document.querySelector('.editor-wrap');
    if (roWrap && roWrap.parentNode) roWrap.parentNode.insertBefore(roBar, roWrap);
    log('当前是只读分享模式：运行和调试都能用，编辑请先复制为自己的工程。', 'dim');
  }

  /* ---------------- STM32F103 独立预览（M1） ----------------
     与 8051 工程完全隔离：不进 coreList、不写 project、不参与编译。
     只在切芯菜单里提供一个入口，打开独立面板。 */
  var armPreview = null;

  function armEl(id) { return document.getElementById(id); }

  function armFmt(n) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  /* ---------- 开发板引脚图 ---------- */
  var ARM_PINS = (function () {
    var list = [];
    var i;
    for (i = 0; i < 16; i++) list.push({ port: 'A', pin: i });
    for (i = 0; i < 16; i++) list.push({ port: 'B', pin: i });
    for (i = 13; i < 16; i++) list.push({ port: 'C', pin: i });
    return list;
  })();

  function armPinName(port, pin) { return 'P' + port + pin; }

  /* 引脚配置 → 中文读数；口径与 CRL/CRH 的 MODEy/CNFy 一致 */
  function armModeText(vm, port, pin) {
    if (!vm.gpioClockOn(port)) return '时钟未使能';
    var m = vm.pinMode(port, pin);
    if (m.mode === 0) {
      return m.cnf === 2 ? '上拉输入' : (m.cnf === 1 ? '下拉输入' : '浮空/模拟输入');
    }
    var speed = m.mode === 1 ? '10 MHz' : (m.mode === 2 ? '2 MHz' : '50 MHz');
    var kind = m.cnf === 0 ? '推挽' : (m.cnf === 1 ? '开漏' : (m.cnf === 2 ? '复用推挽' : '复用开漏'));
    return kind + '输出 · ' + speed;
  }

  /* TIM2 四通道当前落在哪些引脚：i 是通道索引 0..3，重映射后跟着变 */
  function armTim2Pins(vm) {
    var map = {};
    for (var i = 0; i < 4; i++) {
      var info = vm.tim2Channel(i);
      map[info.port + info.pin] = { ch: i, enabled: info.enabled, duty: info.duty };
    }
    return map;
  }

  function armBuildPins() {
    var host = armEl('arm-pins');
    if (!host || host.childElementCount) return;
    for (var i = 0; i < ARM_PINS.length; i++) {
      var p = ARM_PINS[i];
      var cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'arm-pin-cell';
      cell.setAttribute('data-pin', p.port + p.pin);
      cell.title = armPinName(p.port, p.pin);
      var pad = document.createElement('i');
      pad.className = 'arm-pin-pad';
      var name = document.createElement('span');
      name.textContent = armPinName(p.port, p.pin);
      var bar = document.createElement('em');
      bar.className = 'arm-pin-bar';
      cell.appendChild(pad);
      cell.appendChild(name);
      cell.appendChild(bar);
      cell.addEventListener('click', armPinPick);
      host.appendChild(cell);
    }
  }

  function armPinPick(e) {
    var st = armPreview;
    if (!st) return;
    st.pinSel = this.getAttribute('data-pin');
    armRenderPins();
  }

  function armRenderPins() {
    var st = armPreview;
    var host = armEl('arm-pins');
    if (!st || !host) return;
    var vm = st.vm;
    var map = armTim2Pins(vm);
    var adc = vm.adcInfo();
    var adcKey = adc.enabled && adc.port !== null ? adc.port + adc.pin : '';
    var idr = { A: vm.readGpio('A', 0x08), B: vm.readGpio('B', 0x08), C: vm.readGpio('C', 0x08) };
    var cells = host.children;
    for (var i = 0; i < cells.length; i++) {
      var cell = cells[i];
      var key = cell.getAttribute('data-pin');
      var port = key.charAt(0);
      var pin = Number(key.slice(1));
      var on = (idr[port] >> pin) & 1;
      var clock = vm.gpioClockOn(port);
      cell.classList.toggle('hi', !!on && clock);
      cell.classList.toggle('off', !clock);
      cell.classList.toggle('sel', st.pinSel === key);
      var bar = cell.lastChild;
      var pw = map[key];
      var sampling = key === adcKey;
      var spi = armSpiRoleOf(vm, port, pin);
      cell.classList.toggle('ana', sampling);
      cell.classList.toggle('spi', !!spi && !sampling);
      bar.className = 'arm-pin-bar' + (sampling ? ' adc' : '');
      if (sampling) {
        bar.style.width = (adc.mv / 33).toFixed(1) + '%';     /* 0~3.3 V 映射成满格 */
      } else {
        bar.style.width = pw && pw.enabled && pw.duty >= 0 ? (pw.duty * 100).toFixed(1) + '%' : '0';
      }
    }
    armPinDetail();
  }

  function armPinDetail() {
    var st = armPreview;
    var box = armEl('arm-pin-detail');
    if (!st || !box) return;
    if (!st.pinSel) {
      box.textContent = '点引脚看配置与电平。';
      return;
    }
    var vm = st.vm;
    var port = st.pinSel.charAt(0);
    var pin = Number(st.pinSel.slice(1));
    var text = armPinName(port, pin) + ' · ' + armModeText(vm, port, pin);
    if (vm.gpioClockOn(port)) {
      var md = vm.pinMode(port, pin);
      /* 模拟输入（mode 0 / cnf 0）没有数字电平，只报电压 */
      if (!(md.mode === 0 && md.cnf === 0)) {
        var idr = vm.readGpio(port, 0x08);
        text += ' · ' + (((idr >> pin) & 1) ? '高' : '低');
      }
    }
    var pw = armTim2Pins(vm)[port + pin];
    if (pw && pw.enabled) {
      text += pw.duty >= 0
        ? ' · TIM2_CH' + (pw.ch + 1) + ' 占空比 ' + (pw.duty * 100).toFixed(1) + '%'
        : ' · TIM2_CH' + (pw.ch + 1) + ' 非 PWM';
    }
    var extiLines = vm.extiInfo();
    for (var i = 0; i < extiLines.length; i++) {
      var el = extiLines[i];
      if (el.port === port && el.pin === pin) {
        text += ' · EXTI' + el.line + ' ' + (el.rising && el.falling ? '双边沿' : (el.rising ? '上升沿' : '下降沿'))
          + ' → IRQ ' + el.irq;
      }
    }
    var adcInfo = vm.adcInfo();
    var adcCh = armAdcChannelOf(vm, port, pin);
    if (adcCh >= 0 && adcInfo.enabled && adcInfo.channel === adcCh) {
      text += ' · ADC_IN' + adcCh + ' ' + (vm.analogGet(port, pin) / 1000).toFixed(3) + ' V';
    }
    var spiRole = armSpiRoleOf(vm, port, pin);
    if (spiRole) text += ' · ' + spiRole;
    box.textContent = text;
  }

  /* 引脚在 SPI1 里担任的角色（SCK/MISO/MOSI，硬件 NSS 时再加 NSS），不是就返回空串 */
  function armSpiRoleOf(vm, port, pin) {
    if (!vm.spiEnabled()) return '';
    var p = vm.spiPins();
    var roles = [['sck', 'SPI1_SCK'], ['miso', 'SPI1_MISO'], ['mosi', 'SPI1_MOSI']];
    if (!(vm.spi.cr1 & 0x200)) roles.push(['nss', 'SPI1_NSS']);   /* SSM=1 时 NSS 引脚不参与 */
    for (var i = 0; i < roles.length; i++) {
      var at = p[roles[i][0]];
      if (at[0] === port && at[1] === pin) return roles[i][1];
    }
    return '';
  }

  /* 引脚 → ADC 通道号（0~9），不是模拟通道就返回 -1 */
  function armAdcChannelOf(vm, port, pin) {
    for (var ch = 0; ch < 10; ch++) {
      var p = vm.adcChannelPin(ch);
      if (p && p.port === port && p.pin === pin) return ch;
    }
    return -1;
  }

  function armRender() {
    var st = armPreview;
    if (!st) return;
    var vm = st.vm;
    var sw = vm.rcc.cfgr & 3;
    var tree = sw === 2 ? 'HSE 8 MHz → PLL ×9 → 72 MHz'
      : (sw === 1 ? 'HSE 8 MHz（旁路 PLL）' : 'HSI 8 MHz（复位默认）');
    if (armEl('arm-tree')) armEl('arm-tree').textContent = tree;
    if (armEl('arm-bus')) {
      armEl('arm-bus').textContent = 'APB1 ' + (vm.pclk1() / 1e6) + ' MHz · APB2 ' + (vm.pclk2() / 1e6) + ' MHz';
    }
    var mhz = vm.sysclk() / 1e6;
    armEl('arm-clk').textContent = (mhz % 1 ? mhz.toFixed(2) : mhz.toFixed(0)) + ' MHz';
    armEl('arm-cycles').textContent = armFmt(vm.cycles);
    armEl('arm-time').textContent = (vm.cycles / vm.hclk() * 1000).toFixed(2) + ' ms';
    armEl('arm-irq').textContent = armFmt(vm.interrupts || 0);
    armEl('arm-txlen').textContent = armFmt(vm.board.tx.length) + ' B';
    armEl('arm-state').textContent = vm.cpu.error ? '出错停机' : (st.running ? '运行中' : '已暂停');
    armEl('arm-run').textContent = st.running ? '暂停' : '运行';

    var led = armEl('arm-led');
    if (led) {
      led.classList.toggle('on', !!vm.board.led);
      armEl('arm-led-state').textContent = vm.board.led ? '点亮' : '熄灭';
    }
    armEl('arm-key-state').textContent = vm.board.key ? '按下' : '未按下';
    armRenderPins();

    var baud = vm.usart1Baud();
    armEl('arm-baud').textContent = baud ? Math.round(baud) + ' · 8N1' : '—';

    armRenderPwm();
    armRenderExti();
    armRenderAdc();
    armRenderSpi();

    var text = vm.board.tx.map(function (x) {
      return String.fromCharCode(x.byte);
    }).join('');
    if (text.length > 1200) text = text.slice(-1200);
    var faults = vm.board.faults.length ? '\n\n[告警] ' + vm.board.faults.join('\n[告警] ') : '';
    var logBox = armEl('arm-log');
    logBox.textContent = st.hint + (text ? '\n\n' + text : '') + faults;
    logBox.scrollTop = logBox.scrollHeight;
  }

  /* TIM2 PWM 卡片：频率、更新次数、三路占空比与波形 */
  function armRenderPwm() {
    var st = armPreview;
    if (!st) return;
    var vm = st.vm;
    var freq = vm.tim2Freq();
    var head = armEl('arm-pwm-freq');
    if (head) {
      head.textContent = freq
        ? (freq >= 1000 ? (freq / 1000).toFixed(freq % 1000 ? 2 : 0) + ' kHz' : freq.toFixed(1) + ' Hz') +
          ' · PSC ' + vm.tim2.pscAct + ' · ARR ' + vm.tim2.arrAct
        : '未运行';
    }
    var upd = armEl('arm-pwm-upd');
    if (upd) upd.textContent = '更新 ' + armFmt(vm.tim2.updates) + ' 次';

    for (var i = 1; i <= 3; i++) {
      var cell = armEl('arm-pwm-duty' + i);
      if (!cell) continue;
      var info = vm.tim2Channel(i);
      cell.textContent = !info.enabled ? '关'
        : (info.duty < 0 ? '非 PWM' : (info.duty * 100).toFixed(1) + '%');
    }
    /* 滑杆没被手动拖过就跟着模型走：载入示例那一刻内核还没跑，第一次同步会停在 0 */
    var ch2 = vm.tim2Channel(1);
    var live = !!(ch2.enabled && ch2.duty >= 0);
    var sliderEl = armEl('arm-pwm-slider');
    if (sliderEl) sliderEl.disabled = !live;
    var card = document.querySelector('#dlg-arm .arm-pwm');
    if (card) card.classList.toggle('idle', !live);
    if (!live) {
      if (armEl('arm-pwm-setv')) armEl('arm-pwm-setv').textContent = '—';
    } else if (st.demo === 'pwm' && !st.sliderTouched) {
      armSyncSlider();
    }
    armDrawWave();
  }

  /* 用最近 3 个周期画三路波形；窗口跟着周期长度走 */
  function armDrawWave() {
    var cv = armEl('arm-pwm-wave');
    if (!cv) return;
    var st = armPreview;
    var vm = st.vm;
    var g = cv.getContext('2d');
    var w = cv.width;
    var h = cv.height;
    g.clearRect(0, 0, w, h);
    var period = vm.tim2PeriodCycles();
    var running = vm.tim2Running() && period > 0;
    var span = running ? period * 3 : 1;
    var end = vm.cycles;
    var start = Math.max(0, end - span);
    var rowH = h / 3;

    g.font = '10px ui-monospace, Consolas, monospace';
    g.textBaseline = 'middle';
    for (var i = 1; i <= 3; i++) {
      var info = vm.tim2Channel(i);
      var top = (i - 1) * rowH;
      g.strokeStyle = 'rgba(255,255,255,.07)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(0, top + rowH - 0.5);
      g.lineTo(w, top + rowH - 0.5);
      g.stroke();

      g.fillStyle = 'rgba(255,255,255,.38)';
      g.fillText('P' + info.name, 6, top + rowH / 2);

      if (!running || !info.driven) continue;
      var wave = vm.board.pwm[i];
      var hi = top + 7;
      var lo = top + rowH - 9;
      g.strokeStyle = '#3f9ad6';
      g.lineWidth = 1.4;
      g.beginPath();
      var level = wave.base;
      var idx = 0;
      while (idx < wave.edges.length && wave.edges[idx].t <= start) {
        level = wave.edges[idx].v;
        idx++;
      }
      g.moveTo(0, level ? hi : lo);
      for (; idx < wave.edges.length; idx++) {
        var e = wave.edges[idx];
        if (e.t > end) break;
        var x = (e.t - start) / span * w;
        g.lineTo(x, level ? hi : lo);
        level = e.v;
        g.lineTo(x, level ? hi : lo);
      }
      g.lineTo(w, level ? hi : lo);
      g.stroke();
    }
    if (!running) {
      g.fillStyle = 'rgba(255,255,255,.32)';
      g.fillText('TIM2 未使能', w / 2 - 32, h / 2);
    }
  }

  /* EXTI 卡片：哪些线被使能、走哪条引脚、哪个边沿、PR 是否挂着 */
  function armRenderExti() {
    var st = armPreview;
    if (!st) return;
    var vm = st.vm;
    var lines = vm.extiInfo();
    var ex = vm.exti;
    var count = armEl('arm-exti-count');
    if (count) count.textContent = armFmt(ex.count) + ' 次';
    var sum = armEl('arm-exti-sum');
    if (sum) {
      sum.textContent = lines.length
        ? lines.length + ' 条线 · 上 ' + ex.rises + ' / 下 ' + ex.falls + ' · NVIC 进 ' + armFmt(vm.interrupts || 0)
        : '未配置（IMR = 0）';
    }
    var host = armEl('arm-exti-lines');
    if (!host) return;
    var sig = lines.map(function (l) { return l.line; }).join(',');
    if (host.getAttribute('data-sig') !== sig) {
      host.setAttribute('data-sig', sig);
      host.innerHTML = '';
      if (!lines.length) {
        var empty = document.createElement('div');
        empty.className = 'arm-exti-line empty';
        empty.textContent = '没有使能的线：EXTI_IMR 还是 0。';
        host.appendChild(empty);
      }
      for (var i = 0; i < lines.length; i++) {
        var l = lines[i];
        var row = document.createElement('div');
        row.className = 'arm-exti-line';
        row.setAttribute('data-line', String(l.line));
        var pinBox = document.createElement('span');
        pinBox.className = 'arm-exti-pin';
        pinBox.textContent = l.port ? armPinName(l.port, l.pin) : '线 ' + l.line;
        var edge = document.createElement('b');
        edge.className = 'arm-exti-edge';
        edge.textContent = l.rising && l.falling ? '双边沿' : (l.rising ? '上升沿' : (l.falling ? '下降沿' : '无边沿'));
        var irq = document.createElement('em');
        irq.className = 'arm-exti-irq';
        irq.textContent = 'IRQ ' + l.irq + ' · 异常 ' + l.exception;
        var flag = document.createElement('i');
        flag.className = 'arm-exti-flag';
        row.appendChild(pinBox);
        row.appendChild(edge);
        row.appendChild(irq);
        row.appendChild(flag);
        host.appendChild(row);
      }
    }
    var rows = host.children;
    for (var j = 0; j < rows.length; j++) {
      var r = rows[j];
      var ln = Number(r.getAttribute('data-line'));
      if (isNaN(ln)) continue;
      var info = lines[j];
      if (!info) continue;
      var f = r.lastChild;
      f.textContent = info.pending ? 'PR 挂起' : (info.enabled ? '已开' : 'NVIC 未使能');
      f.className = 'arm-exti-flag' + (info.pending ? ' pend' : (info.enabled ? ' on' : ''));
    }
    var tip = armEl('arm-exti-tip');
    if (tip) {
      var keyed = lines.some(function (l) { return l.port === 'A' && l.pin === 0; });
      tip.textContent = keyed ? '按住 PA0 按键：内核真的走异常 22' : '点「软件触发」置 PR，运行中才会进中断';
    }
  }

  function armExtiSwier() {
    var st = armPreview;
    if (!st) return;
    var lines = st.vm.extiInfo();
    if (!lines.length) return;
    st.vm.extiTrigger(lines[0].line);
    armRender();
  }

  /* ADC 卡片：采哪个通道、引脚电压、最近一次转换值、转换次数 */
  function armRenderAdc() {
    var st = armPreview;
    if (!st) return;
    var vm = st.vm;
    var info = vm.adcInfo();
    var live = !!(info.enabled && info.port !== null);
    var card = document.querySelector('#dlg-arm .arm-adc');
    if (card) card.classList.toggle('idle', !live);

    var count = armEl('arm-adc-count');
    if (count) count.textContent = live ? armFmt(info.conversions) + ' 次' : '0 次';
    var chan = armEl('arm-adc-chan');
    if (chan) {
      chan.textContent = live
        ? 'ADC_IN' + info.channel + ' · ' + armPinName(info.port, info.pin) + (info.continuous ? ' · 连续' : ' · 单次')
        : '未使能';
    }
    var fill = armEl('arm-adc-fill');
    if (fill) fill.style.width = live ? (info.counts / 4095 * 100).toFixed(1) + '%' : '0';
    var code = armEl('arm-adc-code');
    if (code) code.textContent = live ? String(info.counts) : '—';
    var mV = armEl('arm-adc-mv');
    if (mV) mV.textContent = live ? (info.mv / 1000).toFixed(3) + ' V' : '—';

    var slider = armEl('arm-adc-slider');
    if (slider) slider.disabled = !live;
    if (!live) {
      if (armEl('arm-adc-setv')) armEl('arm-adc-setv').textContent = '—';
    } else if (st.demo === 'adc' && !st.adcTouched) {
      armSyncAdc();
    }
    var tip = armEl('arm-adc-tip');
    if (tip) {
      tip.textContent = live
        ? 'VREF+ 3.3 V · 12 位 · ' + info.sampleTime + ' 周期采样 → 每次 ' +
          (info.sampleTime + 12.5) + ' 个 ADCCLK（' + (info.clockHz / 1e6) + ' MHz）'
        : 'ADC1 未上电：ADON = 0，或 APB2 没开 ADC1EN';
    }
  }

  function armSyncAdc() {
    var st = armPreview;
    var slider = armEl('arm-adc-slider');
    if (!st || !slider) return;
    var mv = st.vm.analogGet('A', 4);
    slider.value = String(mv);
    armEl('arm-adc-setv').textContent = (mv / 1000).toFixed(3) + ' V';
  }

  function armAdcSet(mv) {
    var st = armPreview;
    if (!st) return;
    var info = st.vm.adcInfo();
    var v = Math.max(0, Math.min(3300, Number(mv) || 0));
    if (info.port) st.vm.analogSet(info.port, info.pin, v);
    else st.vm.analogSet('A', 4, v);
    armEl('arm-adc-setv').textContent = (v / 1000).toFixed(3) + ' V';
    armRender();
  }

  /* SPI1 卡片：主机/从机、SCK 频率、最近一帧的 MOSI 位流、收发字节与异常 */
  function armRenderSpi() {
    var st = armPreview;
    if (!st) return;
    var vm = st.vm;
    var info = vm.spiInfo();
    var live = !!info.enabled;
    var card = document.querySelector('#dlg-arm .arm-spi');
    if (card) card.classList.toggle('idle', !live);

    var frames = armEl('arm-spi-frames');
    if (frames) frames.textContent = armFmt(info.frames) + ' 帧';
    var rate = armEl('arm-spi-rate');
    if (rate) {
      rate.textContent = !info.clock ? '未给时钟'
        : (live ? 'SCK ' + armFmtHz(info.clockHz) + ' · /' + info.prescaler
          : '未使能');
    }

    var last = info.log.length ? info.log[info.log.length - 1] : null;
    var seen = last ? last.tx : 0;
    var bits = armEl('arm-spi-bits');
    if (bits) {
      if (bits.getAttribute('data-n') !== String(info.bits)) {
        bits.textContent = '';
        for (var k = 0; k < info.bits; k++) {
          var cell = document.createElement('span');
          cell.className = 'arm-spi-bit';
          bits.appendChild(cell);
        }
        bits.setAttribute('data-n', String(info.bits));
      }
      for (var j = 0; j < info.bits; j++) {
        var b = bits.childNodes[j];
        if (!b) continue;
        var shift = info.lsbFirst ? j : info.bits - 1 - j;
        var bit = (seen >>> shift) & 1;
        b.textContent = last ? String(bit) : '·';
        b.classList.toggle('hi', !!last && bit === 1);
        b.classList.toggle('msb', j === 0);
        b.classList.toggle('cur', false);
      }
    }

    var tx = armEl('arm-spi-tx');
    if (tx) tx.textContent = last ? '0x' + armHex2(last.tx, info.bits) : '—';
    var rx = armEl('arm-spi-rx');
    if (rx) {
      rx.textContent = last ? '0x' + armHex2(last.rx, info.bits) + (last.ovr ? '（丢）' : '') : '—';
    }
    var flag = armEl('arm-spi-flag');
    if (flag) {
      var bad = info.ovr ? 'OVR 溢出' : (info.modf ? 'MODF 模式错' : '');
      flag.textContent = bad || '无';
      flag.classList.toggle('warn', !!bad);
    }

    var mode = armEl('arm-spi-mode');
    if (mode) {
      mode.textContent = (info.slave ? '从机' : '主机') + ' · 模式 ' + info.mode + ' · ' + info.bits + ' 位' +
        (info.lsbFirst ? ' · LSB 先出' : '');
    }
    var pins = armEl('arm-spi-pins');
    if (pins) {
      var p = info.pins;
      pins.textContent = 'SCK ' + armPinName(p.sck[0], p.sck[1]) +
        ' · MISO ' + armPinName(p.miso[0], p.miso[1]) +
        ' · MOSI ' + armPinName(p.mosi[0], p.mosi[1]);
    }

    var tip = armEl('arm-spi-tip');
    if (tip) {
      tip.textContent = !info.clock ? 'SPI1 未上电：APB2 没开 SPI1EN'
        : (live
          ? '虚拟从机把 MOSI 回环到 MISO，读回的就是刚发出去的字节；一帧 = ' + info.bits +
            ' 位 × 1 个 SCK，共 ' + Math.round(vm.hclk() / info.clockHz * info.bits) + ' 个内核周期'
          : 'SPI1 未使能：SPE = 0，或 MSTR = 0（从机模式未建模）');
    }
  }

  function armFmtHz(hz) {
    if (!hz) return '—';
    if (hz >= 1e6) return (hz / 1e6).toFixed(hz % 1e6 ? 2 : 0) + ' MHz';
    if (hz >= 1e3) return (hz / 1e3).toFixed(hz % 1e3 ? 1 : 0) + ' kHz';
    return hz + ' Hz';
  }

  function armHex2(v, n) {
    var s = (v >>> 0).toString(16).toUpperCase();
    var width = n === 16 ? 4 : 2;
    while (s.length < width) s = '0' + s;
    return s;
  }

  /* ==================== 主界面 STM32 板（正式芯片） ====================
     和上面的「试玩」面板共用内核与示例包，但 DOM 是页面里这一块 #board-arm。
     切芯只改显隐与会话，不碰当前工程的源码。 */

  function armBoardEnsure() {
    if (armBoard.built) return true;
    if (!window.ArmBoard) return false;
    var host = $('board-arm');
    if (!host) return false;
    window.ArmBoard.build(host, {});
    armBoard.built = true;

    var run = $('ba-run');
    if (run) run.onclick = function () { armBoardSetRunning(!armBoard.running); };
    var reset = $('ba-reset');
    if (reset) reset.onclick = armBoardReset;
    var exp = $('ba-export');
    if (exp) exp.onclick = armBoardExport;
    var load = $('ba-load');
    var file = $('ba-fw-file');
    if (load && file) {
      load.onclick = function () { try { file.click(); } catch (e) {} };
      file.onchange = function () {
        var f = this.files && this.files[0];
        if (f) armBoardLoadFirmware(f);
        this.value = '';                 /* 允许连续选同一个文件 */
      };
    }
    var clear = $('ba-fw-clear');
    if (clear) clear.onclick = function () { armBoardClearFirmware(); };

    var tabs = document.querySelectorAll('[data-ba-demo]');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].onclick = function () {
        armBoardLoadDemo(this.getAttribute('data-ba-demo'), false);
      };
    }

    var key = $('ba-key');
    if (key) {
      var press = function (e) {
        if (e && e.preventDefault) e.preventDefault();
        if (armBoard.vm) armBoard.vm.setKey(true);
        armBoardRender();
      };
      var release = function () {
        if (armBoard.vm) armBoard.vm.setKey(false);
        armBoardRender();
      };
      key.addEventListener('pointerdown', press);
      key.addEventListener('pointerup', release);
      key.addEventListener('pointerleave', release);
      key.addEventListener('pointercancel', release);
      key.addEventListener('keydown', function (e) {
        if (e.key === ' ' || e.key === 'Enter') press(e);
      });
      key.addEventListener('keyup', release);
    }
    return true;
  }

  function armBoardShow(on) {
    var legacy = $('board');
    var arm = $('board-arm');
    if (legacy) legacy.hidden = !!on;
    if (arm) arm.hidden = !on;
    var tip = $('board-tip');
    if (tip) tip.hidden = !!on;
    var reticle = $('reticle');
    if (reticle) reticle.hidden = !!on;
    var lbtn = document.querySelectorAll('[data-legacy-chip]');
    for (var i = 0; i < lbtn.length; i++) lbtn[i].hidden = !!on;
    var abtn = document.querySelectorAll('[data-arm-chip]');
    for (var j = 0; j < abtn.length; j++) abtn[j].hidden = !on;
    if (document.body && document.body.classList) {
      document.body.classList.toggle('arm-chip', !!on);
    }
    var h2 = document.querySelector('#board-card .panel-h h2');
    if (h2) h2.textContent = on ? '虚拟开发板 · STM32' : '虚拟开发板';
    /* 引脚板是 8051 的 40 脚实验板，STM32 下没有对应页面：按钮置灰，别让人点出破图 */
    var pinTab = document.querySelector('#board-view-tabs button[data-view="pin"]');
    if (pinTab) {
      pinTab.disabled = !!on;
      pinTab.setAttribute('title', on ? 'STM32 没有 8051 引脚板；看板上排针' : '');
    }
    if (on && boardView === 'pin') setBoardView('native');
  }

  /* 切芯、载入存档、刷新页面后统一走这里：只按工程芯片决定给哪块板 */
  function syncBoardChipView() {
    if (isArmProject()) {
      if (!armBoard.built || !armBoard.vm) armBoardEnter(ARM_CHIP_ID);
      else armBoardShow(true);
    } else {
      armBoardLeave();
    }
  }

  function armBoardEnter(chipId) {
    armBoard.chipId = chipId || ARM_CHIP_ID;
    if (!armBoardEnsure()) {
      armBoardShow(true);
      return;
    }
    if (!armBoard.vm) {
      if (!window.STM32F103) return;
      armBoard.vm = new window.STM32F103.STM32F103();
    }
    armBoardShow(true);
    armBoardLoadDemo(armBoard.demo && armBoard.demo !== 'external' ? armBoard.demo : 'blink', true);
    if (armBoard.fw) armBoardReloadFirmware();
  }

  function armBoardLeave() {
    armBoard.running = false;
    if (armBoard.raf) { cancelAnimationFrame(armBoard.raf); armBoard.raf = 0; }
    armBoardShow(false);
  }

  function armBoardRender() {
    if (!window.ArmBoard) return;
    window.ArmBoard.render(armBoard.vm, { running: armBoard.running, hint: armBoard.hint, key: armBoard.vm && armBoard.vm.board.key });
    window.ArmBoard.setRunning(armBoard.running);
  }

  function armBoardFrame() {
    if (!armBoard.running) { armBoard.raf = 0; return; }
    armBoard.raf = requestAnimationFrame(armBoardFrame);
    var vm = armBoard.vm;
    if (!vm) { armBoard.raf = 0; return; }
    /* 与试玩面板同节奏：每帧推进 2 ms 虚拟时间 */
    var target = vm.cycles + Math.round(vm.hclk() / 500);
    var steps = 0;
    while (vm.cycles < target && steps < 120000) {
      var cost = vm.cpu.step();
      if (!cost) break;
      vm.advance(cost);
      steps++;
    }
    if (vm.cpu.error) {
      armBoard.running = false;
      armBoard.raf = 0;
      armBoardRender();
      log('STM32 停机：' + vm.cpu.error.toString(), 'err');
      return;
    }
    armBoardRender();
  }

  function armBoardSetRunning(on) {
    armBoard.running = !!on;
    if (armBoard.running && !armBoard.raf) armBoard.raf = requestAnimationFrame(armBoardFrame);
    armBoardRender();
  }

  function armBoardLoadDemo(name, paused) {
    if (!armBoard.vm || !window.STM32DEMO) return;
    var pkg;
    if (name === 'hello') {
      pkg = window.STM32DEMO.buildHello();
      armBoard.hint = '示例：USART1 · PA9/PA10，连续发送 13 个字节。';
    } else if (name === 'systick') {
      pkg = window.STM32DEMO.buildSystick();
      armBoard.hint = '示例：SysTick 每 1 ms 中断一次，给 0x20000000 计数。';
    } else if (name === 'pwm') {
      pkg = window.STM32DEMO.buildPwm();
      armBoard.hint = '示例：TIM2 1 kHz，PA1/PA2/PA3 输出 25% / 50% / 75%。';
    } else if (name === 'exti') {
      pkg = window.STM32DEMO.buildExti();
      armBoard.hint = '示例：PA0 按键走 EXTI0，双沿触发，异常里翻转 PC13。';
    } else if (name === 'adc') {
      pkg = window.STM32DEMO.buildAdc();
      armBoard.hint = '示例：PA4 模拟输入，ADC1 连续采样，过半量程点亮 PC13。';
    } else if (name === 'spi') {
      pkg = window.STM32DEMO.buildSpi();
      armBoard.hint = '示例：SPI1 主机 · 模式 0 · 8 位，SCK = 562.5 kHz，收发 0xA5 / 0x5A。';
    } else {
      name = 'blink';
      pkg = window.STM32DEMO.buildBlink();
      armBoard.hint = '示例：GPIOC 时钟 + PC13 推挽输出，主循环翻转。';
    }
    armBoard.demo = name;
    armBoard.fw = null;
    if (window.ArmBoard) {
      window.ArmBoard.setFirmware(null);
      window.ArmBoard.setSelected('');
    }
    armBoard.vm.load(pkg.flash);
    if (window.ArmBoard) window.ArmBoard.setDemo(name);
    armBoardSetRunning(!paused);
  }

  function armBoardReset() {
    if (armBoard.demo === 'external') { armBoardReloadFirmware(); return; }
    armBoardLoadDemo(armBoard.demo || 'blink', true);
  }

  function armBoardReloadFirmware() {
    var fw = window.STM32Firmware;
    if (!armBoard.vm || !fw || !armBoard.fw) { armBoardLoadDemo('blink', true); return; }
    try {
      fw.loadInto(armBoard.vm, armBoard.fw.result);
    } catch (e) {
      log('重载 ' + armBoard.fw.name + ' 失败：' + (e && e.message ? e.message : e), 'err');
      return;
    }
    if (window.ArmBoard) {
      window.ArmBoard.setFirmware({
        name: armBoard.fw.name,
        bytes: armBoard.fw.result.bytes,
        sp: armBoard.fw.result.sp,
        entry: armBoard.fw.result.reset
      });
    }
    armBoardSetRunning(false);
    log('已复位到 ' + armBoard.fw.name + ' 的入口。', 'dim');
  }

  function armBoardClearFirmware() {
    armBoard.fw = null;
    if (window.ArmBoard) window.ArmBoard.setFirmware(null);
    armBoardLoadDemo('blink', true);
  }

  /* 载入 .hex / .bin：与试玩面板同一套解析与校验，失败不拿半截镜像去跑 */
  function armBoardLoadFirmware(file) {
    var fw = window.STM32Firmware;
    if (!armBoard.vm || !file) return;
    if (!fw) { log('固件装载模块没有加载，请重新构建页面后再试。', 'err'); return; }
    var reader = new FileReader();
    reader.onload = function () {
      var res = null;
      try {
        res = fw.parse(file.name, new Uint8Array(reader.result));
      } catch (e) {
        log('载入 ' + file.name + ' 失败：' + (e && e.message ? e.message : e), 'err');
        return;
      }
      if (!res.ok) {
        log('载入 ' + file.name + ' 被拒绝：' + res.errors.slice(0, 3).join('；'), 'err');
        return;
      }
      try {
        fw.loadInto(armBoard.vm, res);
      } catch (e2) {
        log('写入 Flash 失败：' + (e2 && e2.message ? e2.message : e2), 'err');
        return;
      }
      armBoard.demo = 'external';
      armBoard.fw = { name: file.name, result: res };
      armBoard.hint = '外部固件：' + file.name + '，入口 0x' + hexPad(res.reset, 8) + '。';
      if (window.ArmBoard) {
        window.ArmBoard.setFirmware({ name: file.name, bytes: res.bytes, sp: res.sp, entry: res.reset });
        window.ArmBoard.setDemo('');
      }
      armBoardSetRunning(true);
      log('已载入 ' + file.name + '：' + res.bytes + ' 字节，SP 0x' + hexPad(res.sp, 8)
        + '，入口 0x' + hexPad(res.reset, 8) + '。', 'ok');
    };
    reader.onerror = function () {
      log('读不了 ' + file.name + '。', 'err');
    };
    reader.readAsArrayBuffer(file);
  }

  /* 打包给编译器：导出包的文件清单，main.c 换成编辑器里的内容 */
  function armProjectFiles() {
    var builder = window.STM32ProjectExport;
    if (!builder || typeof builder.build !== 'function') return null;
    var id = armBoard.demo && armBoard.demo !== 'external' ? armBoard.demo : 'blink';
    var built = builder.build(id);
    var files = built.files.slice();
    var edited = codeEl && codeEl.value ? codeEl.value : '';
    if (edited) {
      for (var i = 0; i < files.length; i++) {
        if (files[i].name === 'main.c' || /(^|\/)main\.c$/.test(files[i].name)) {
          files[i] = { name: files[i].name, content: edited };
          break;
        }
      }
    }
    return { base: built.base, files: files, edited: !!edited };
  }

  /* 桌面版：把工程交给本机 arm-none-eabi-gcc 真编译，产物直接装进虚拟 Flash。
     没有桌面通道（网页版）返回 false，让 build() 走原来的提示。 */
  function armBoardCompile() {
    var desk = window.c51Desktop;
    if (!desk || typeof desk.compileArm !== 'function') return false;
    var pack = armProjectFiles();
    if (!pack) {
      buildLine('导出模块没有加载，请重新构建页面后再试。', 'err');
      return true;
    }
    var files = pack.files.filter(function (f) {
      return f && typeof f.content === 'string' && !/readme\.md$/i.test(f.name) && !/\.keep$/i.test(f.name);
    }).map(function (f) { return { path: f.name, content: f.content }; });
    buildLine('编译目标 \'STM32F103C8T6\'（本机 ARM 编译器，' + files.length + ' 个文本文件）', 'dim');
    setBuildSum('编译中…', '');
    setStatus('stopped', 'STM32 · 编译中');
    desk.compileArm({ files: files }).then(function (r) {
      if (!r) {
        buildLine('error: 本机编译器没有返回结果', 'err');
        setBuildSum('1 Error(s)', 'err');
        setStatus('error', '编译失败');
        return;
      }
      if (r.missing) {
        buildLine('error: ' + r.log, 'err');
        buildLine('装好 arm-none-eabi-gcc 后重启程序即可自动识别；网页版仍然可以走「导出工程」。', 'dim');
        setBuildSum('未编译（缺工具链）', 'err');
        setStatus('stopped', 'STM32 · 缺工具链');
        return;
      }
      if (!r.ok) {
        String(r.log || '').replace(/\r\n/g, '\n').split('\n').forEach(function (line) {
          if (line.trim()) buildLine(line, 'err');
        });
        buildLine('error: 编译失败，按上面的行号改 main.c 再试', 'err');
        setBuildSum('1 Error(s)', 'err');
        setStatus('error', '编译失败');
        return;
      }
      String(r.log || '').replace(/\r\n/g, '\n').split('\n').forEach(function (line) {
        if (line.trim()) buildLine(line, 'warn');
      });
      buildLine('linking... ' + (r.size ? r.size.text + ' B text / ' + r.size.data + ' B data / ' + r.size.bss + ' B bss' : ''), 'dim');
      var fw = window.STM32Firmware;
      var res = null;
      try {
        res = fw ? fw.parse('firmware.hex', r.hex) : null;
      } catch (e) {
        res = null;
      }
      if (!res || !res.ok) {
        buildLine('error: 产物校验不通过' + (res && res.errors && res.errors[0] ? '：' + res.errors[0] : '（固件模块缺失）'), 'err');
        setBuildSum('1 Error(s)', 'err');
        setStatus('error', '镜像不合法');
        return;
      }
      if (!armBoard.vm) armBoardEnter(ARM_CHIP_ID);
      try {
        fw.loadInto(armBoard.vm, res);
      } catch (e2) {
        buildLine('error: 写入虚拟 Flash 失败 ' + (e2 && e2.message ? e2.message : e2), 'err');
        setBuildSum('1 Error(s)', 'err');
        setStatus('error', '装载失败');
        return;
      }
      var name = pack.base + '.hex';
      armBoard.demo = 'external';
      armBoard.fw = { name: name, result: res, built: true };
      armBoard.hint = '本机编译器产物：' + name + '，入口 0x' + hexPad(res.reset, 8) + '。';
      if (window.ArmBoard) {
        window.ArmBoard.setFirmware({ name: name, bytes: res.bytes, sp: res.sp, entry: res.reset });
        window.ArmBoard.setDemo('');
      }
      armBoardSetRunning(true);
      setBuildSum('0 Error(s)', 'ok');
      setStatus('running', 'STM32 · 运行中');
      log('编译完成并已装载：' + res.bytes + ' 字节，SP 0x' + hexPad(res.sp, 8)
        + '，入口 0x' + hexPad(res.reset, 8) + '。', 'ok');
    }).catch(function (e) {
      buildLine('error: 调用本机编译器失败 ' + (e && e.message ? e.message : e), 'err');
      setBuildSum('1 Error(s)', 'err');
      setStatus('error', '编译失败');
    });
    return true;
  }

  /* 导出：优先按示例出包；示例不覆盖编辑器里改过的 main.c 时，把编辑器内容一起放进去 */
  function armBoardExport() {
    var builder = window.STM32ProjectExport;
    if (!builder || typeof builder.build !== 'function') {
      log('导出模块没有加载，请重新构建页面后再试。', 'err');
      return;
    }
    if (armBoard.demo === 'external' && !(armBoard.fw && armBoard.fw.built)) {
      log('外部固件没有源码可导出；先点一个示例，或直接复制当前的 main.c。', 'err');
      return;
    }
    try {
      var built = builder.build(armBoard.demo || 'blink');
      var files = built.files.slice();
      var edited = codeEl && codeEl.value ? codeEl.value : '';
      if (edited) {
        for (var i = 0; i < files.length; i++) {
          if (files[i].name === 'main.c' || /(^|\/)main\.c$/.test(files[i].name)) {
            files[i] = { name: files[i].name, content: edited };
            break;
          }
        }
      }
      var blob = zipBlob(files);
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = built.base + '.zip';
      if (document.body) document.body.appendChild(a);
      a.click();
      if (document.body && a.parentNode) document.body.removeChild(a);
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 5000);
      log('已导出 ' + built.base + '.zip（' + files.length + ' 个文件'
        + (edited ? '，main.c 用编辑器里的内容' : '') + '）。', 'ok');
    } catch (e) {
      log('导出失败：' + (e && e.message ? e.message : e), 'err');
    }
  }

  function armFrame() {
    var st = armPreview;
    if (!st) return;
    if (!st.running) { st.raf = 0; return; }
    st.raf = requestAnimationFrame(armFrame);
    var vm = st.vm;
    /* 每帧推进 2 ms 虚拟时间，保证不同机器上波形节奏一致 */
    var target = vm.cycles + Math.round(vm.hclk() / 500);
    var steps = 0;
    while (vm.cycles < target && steps < 120000) {
      var cost = vm.cpu.step();
      if (!cost) break;
      vm.advance(cost);
      steps++;
    }
    if (vm.cpu.error) {
      st.running = false;
      st.raf = 0;
      armRender();
      log('STM32 预览停机：' + vm.cpu.error.toString(), 'err');
      return;
    }
    armRender();
  }

  function armSetRunning(on) {
    var st = armPreview;
    if (!st) return;
    st.running = !!on;
    if (st.running && !st.raf) st.raf = requestAnimationFrame(armFrame);
    armRender();
  }

  /* 外部固件条：载入成功后显示文件名、字节数、SP 与入口；失败时显示第一条错误。 */
  function armFwBar(file, res) {
    var box = armEl('arm-fw');
    if (!box) return;
    box.hidden = false;
    box.classList.toggle('bad', !(res && res.ok));
    var nameEl = armEl('arm-fw-name');
    if (nameEl) nameEl.textContent = file ? file.name : '—';
    var meta = armEl('arm-fw-meta');
    if (meta) {
      if (res && res.ok) {
        meta.textContent = res.bytes + ' B · SP 0x' + hexPad(res.sp, 8) + ' · 入口 0x' + hexPad(res.reset, 8)
          + (res.warnings.length ? ' · ' + res.warnings[0] : '');
      } else {
        meta.textContent = res && res.errors && res.errors.length ? res.errors[0] : '未载入';
      }
    }
  }

  /* 载入 .hex / .bin：解析 → 校验 → 写 Flash → 按向量表复位 → 开跑。
     校验不过就停在原地，把原因写进串口输出，不拿半截镜像去跑。 */
  function armLoadFirmware(file) {
    var st = armPreview;
    var fw = window.STM32Firmware;
    if (!st || !file) return;
    if (!fw) {
      log('固件装载模块没有加载，请重新构建页面后再试。', 'err');
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var res = null;
      try {
        res = fw.parse(file.name, new Uint8Array(reader.result));
      } catch (e) {
        armFwBar(file, { ok: false, errors: ['解析失败：' + (e && e.message ? e.message : e)] });
        log('载入 ' + file.name + ' 失败：' + (e && e.message ? e.message : e), 'err');
        return;
      }
      armFwBar(file, res);
      if (!res.ok) {
        var why = res.errors.slice(0, 3).join('；');
        log('载入 ' + file.name + ' 被拒绝：' + why, 'err');
        if (res.errors.length > 3) log('还有 ' + (res.errors.length - 3) + ' 条问题没列出来。', 'dim');
        return;
      }
      try {
        fw.loadInto(st.vm, res);
      } catch (e2) {
        log('写入 Flash 失败：' + (e2 && e2.message ? e2.message : e2), 'err');
        armFwBar(file, { ok: false, errors: [String(e2 && e2.message ? e2.message : e2)] });
        return;
      }
      st.demo = 'external';
      st.fw = { name: file.name, result: res };
      st.sliderTouched = false;
      st.adcTouched = false;
      st.hint = '外部固件：' + file.name + '（' + res.bytes + ' 字节），入口 0x' + hexPad(res.reset, 8)
        + '。按向量表复位后直接运行；中止后按「复位」会重载同一份镜像。';
      var tabs = document.querySelectorAll('[data-arm-demo]');
      for (var i = 0; i < tabs.length; i++) tabs[i].classList.remove('on');
      armRender();
      armSetRunning(true);
      log('已载入 ' + file.name + '：' + res.bytes + ' 字节，' + (res.format === 'hex' ? 'Intel HEX' : '裸 bin')
        + '，' + res.segments.length + ' 段，SP 0x' + hexPad(res.sp, 8) + '，入口 0x' + hexPad(res.reset, 8) + '。', 'ok');
      if (res.warnings.length) log(res.warnings.join('；'), 'dim');
    };
    reader.onerror = function () {
      log('读不了 ' + file.name + '：' + (reader.error && reader.error.message ? reader.error.message : '文件读取错误'), 'err');
    };
    reader.readAsArrayBuffer(file);
  }

  function armClearFirmware() {
    var st = armPreview;
    if (!st) return;
    var box = armEl('arm-fw');
    if (box) box.hidden = true;
    st.fw = null;
    armLoadDemo('blink', true);
  }

  /* 复位外部固件：同一份镜像重写入 Flash，按向量表重来一遍，保持暂停 */
  function armReloadFirmware() {
    var st = armPreview;
    var fw = window.STM32Firmware;
    if (!st || !fw) return;
    if (!st.fw) { armLoadDemo('blink', true); return; }
    try {
      fw.loadInto(st.vm, st.fw.result);
    } catch (e) {
      log('重载 ' + st.fw.name + ' 失败：' + (e && e.message ? e.message : e), 'err');
      return;
    }
    armFwBar({ name: st.fw.name }, st.fw.result);
    armSetRunning(false);
    log('已复位到 ' + st.fw.name + ' 的入口 0x' + hexPad(st.fw.result.reset, 8) + '。', 'dim');
  }

  function armLoadDemo(name, paused) {
    var st = armPreview;
    if (!st || !window.STM32DEMO) return;
    var pkg;
    if (name === 'hello') {
      pkg = window.STM32DEMO.buildHello();
      st.hint = '示例：开 USART1 时钟、配 PA9 复用推挽、写 BRR 与 CR1，然后连续发送 13 个字节。';
    } else if (name === 'systick') {
      pkg = window.STM32DEMO.buildSystick();
      st.hint = '示例：SysTick 每 1 ms 触发一次中断，处理函数给 0x20000000 的计数加一。';
    } else if (name === 'pwm') {
      pkg = window.STM32DEMO.buildPwm();
      st.hint = '示例：TIM2 1 kHz，PA1/PA2/PA3 分别输出 25% / 50% / 75%，并开更新中断（异常 44）。';
    } else if (name === 'exti') {
      pkg = window.STM32DEMO.buildExti();
      st.hint = '示例：PA0 上拉输入接 EXTI 线 0，双沿都置 PR；异常 22 里清 PR、翻转 PC13、给 0x20000000 计数加一。';
    } else if (name === 'adc') {
      pkg = window.STM32DEMO.buildAdc();
      st.hint = '示例：PA4 配成模拟输入接板上电位器，ADC1 用 ADCCLK 12 MHz、55.5 周期采样、连续 + 软件触发；' +
        '主循环轮询 EOC 读 DR，值存 0x20000004、次数存 0x20000008，过半量程点亮 PC13。';
    } else if (name === 'spi') {
      pkg = window.STM32DEMO.buildSpi();
      st.hint = '示例：SPI1 主机、软件管理 NSS、模式 0、8 位，SCK = 72 MHz / 128 = 562.5 kHz；' +
        '主循环交替发 0xA5 / 0x5A，等 RXNE 读 DR（虚拟从机回环），收到的字节存 0x20000000、帧数存 0x20000004。';
    } else {
      name = 'blink';
      pkg = window.STM32DEMO.buildBlink();
      st.hint = '示例：开 GPIOC 时钟、配 PC13 推挽输出，主循环延时翻转 BSRR。';
    }
    st.demo = name;
    st.fw = null;
    var fwBox = armEl('arm-fw');
    if (fwBox) fwBox.hidden = true;
    st.sliderTouched = false;
    st.adcTouched = false;
    st.vm.load(pkg.flash);
    var tabs = document.querySelectorAll('[data-arm-demo]');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('on', tabs[i].getAttribute('data-arm-demo') === name);
    }
    if (name === 'pwm') armSyncSlider();
    if (name === 'adc') armSyncAdc();
    st.running = false;
    armSetRunning(!paused);
  }

  /* 滑杆按当前 ARR 换算成 CCR2；ARR 变了要重新同步 */
  function armSyncSlider() {
    var st = armPreview;
    var slider = armEl('arm-pwm-slider');
    if (!st || !slider) return;
    var info = st.vm.tim2Channel(1);
    var pct = info.duty >= 0 ? Math.round(info.duty * 100) : 0;
    slider.value = String(pct);
    armEl('arm-pwm-setv').textContent = pct + '%';
  }

  function armSetDuty(pct) {
    var st = armPreview;
    if (!st) return;
    var vm = st.vm;
    var total = vm.tim2.arr + 1;
    var ccr = Math.round(total * Math.max(0, Math.min(100, pct)) / 100);
    vm.write32(0x40000038, ccr);            /* TIM2_CCR2 */
    armEl('arm-pwm-setv').textContent = Math.round(pct) + '%';
    armRender();
  }

  function armPreviewClose() {
    var st = armPreview;
    if (st) {
      st.running = false;
      if (st.raf) { cancelAnimationFrame(st.raf); st.raf = 0; }
    }
    var mask = armEl('dlg-arm');
    if (mask) {
      mask.classList.remove('on');
      mask.setAttribute('aria-hidden', 'true');
    }
    if ($('chip-btn')) { try { $('chip-btn').focus(); } catch (e) {} }
  }

  /* 把当前示例导出成 MDK-ARM 工程包：.uvprojx + main.c + 寄存器头 + 启动文件 + 说明。
     只含已建模外设，寄存器取值和面板上看到的一致；不含厂商库，也不含烧写工具。 */
  function armExportProject() {
    var st = armPreview;
    var builder = window.STM32ProjectExport;
    if (!builder || typeof builder.build !== 'function') {
      log('导出模块没有加载，请重新构建页面后再试。', 'err');
      return;
    }
    if (!st) return;
    if (st.demo === 'external') {
      log('外部固件没有对应的源码，导出不了工程；先点一个示例再导出。', 'err');
      return;
    }
    var btn = armEl('arm-export');
    try {
      var built = builder.build(st.demo);
      var blob = zipBlob(built.files);
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = built.base + '.zip';
      if (document.body) document.body.appendChild(a);
      a.click();
      if (document.body && a.parentNode) document.body.removeChild(a);
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 5000);
      log('已导出 MDK-ARM 工程：' + built.base + '.zip（' + built.files.length
        + ' 个文件，示例「' + built.demoName + '」）。', 'ok');
      if (btn) {
        // 只换两个字，避免按钮变宽把底部说明挤成两行（1440 / 900 宽都保持单行）
        btn.textContent = '已导出';
        btn.title = '已导出 ' + built.files.length + ' 个文件：' + built.base + '.zip';
        setTimeout(function () {
          btn.textContent = '导出工程';
          btn.title = '把当前示例导出为 MDK-ARM 工程包';
        }, 2400);
      }
    } catch (e) {
      log('导出 MDK-ARM 工程失败：' + (e && e.message ? e.message : e), 'err');
    }
  }

  function armPreviewCreate() {
    var st = {
      vm: new window.STM32F103.STM32F103(),
      demo: 'blink',
      running: false,
      raf: 0,
      hint: '',
      sliderTouched: false,
      adcTouched: false,
      fw: null,
      pinSel: ''
    };
    armPreview = st;
    armBuildPins();

    armEl('arm-run').onclick = function () {
      armSetRunning(!st.running);
    };
    armEl('arm-reset').onclick = function () {
      if (st.demo === 'external') armReloadFirmware();
      else armLoadDemo(st.demo, true);
    };
    armEl('arm-export').onclick = armExportProject;
    armEl('arm-close').onclick = armPreviewClose;

    var loadBtn = armEl('arm-load');
    var fileInput = armEl('arm-fw-file');
    if (loadBtn && fileInput) {
      loadBtn.onclick = function () { try { fileInput.click(); } catch (e) {} };
      fileInput.onchange = function () {
        var f = this.files && this.files[0];
        if (f) armLoadFirmware(f);
        this.value = '';               /* 允许连续选同一个文件 */
      };
    }
    var clearBtn = armEl('arm-fw-clear');
    if (clearBtn) clearBtn.onclick = armClearFirmware;

    var tabs = document.querySelectorAll('[data-arm-demo]');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].onclick = function () {
        armLoadDemo(this.getAttribute('data-arm-demo'), false);
      };
    }

    var slider = armEl('arm-pwm-slider');
    if (slider) {
      slider.oninput = function () {
        st.sliderTouched = true;          /* 手动拖过就不再被模型回写 */
        armSetDuty(Number(this.value));
      };
      slider.onchange = function () {
        st.sliderTouched = true;
        armSetDuty(Number(this.value));
      };
    }

    var key = armEl('arm-key');
    function keyDown(e) {
      if (e && e.preventDefault) e.preventDefault();
      st.vm.setKey(true);
      armRender();
    }
    function keyUp() {
      st.vm.setKey(false);
      armRender();
    }
    key.addEventListener('pointerdown', keyDown);
    key.addEventListener('pointerup', keyUp);
    key.addEventListener('pointerleave', keyUp);
    key.addEventListener('pointercancel', keyUp);
    key.addEventListener('keydown', function (e) {
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); keyDown(); }
    });
    key.addEventListener('keyup', keyUp);

    var mask = armEl('dlg-arm');
    if (mask) mask.addEventListener('click', function (e) {
      if (e.target === mask) armPreviewClose();
    });

    var swi = armEl('arm-exti-swi');
    if (swi) swi.onclick = armExtiSwier;

    var adcSlider = armEl('arm-adc-slider');
    if (adcSlider) {
      adcSlider.oninput = function () {
        st.adcTouched = true;              /* 手动拖过就不再被模型回写 */
        armAdcSet(Number(this.value));
      };
      adcSlider.onchange = function () {
        st.adcTouched = true;
        armAdcSet(Number(this.value));
      };
    }
  }

  function armPreviewOpen() {
    if (!window.STM32F103 || !window.STM32DEMO) {
      log('STM32 预览模块未加载，请刷新页面后重试。', 'err');
      return;
    }
    var mask = armEl('dlg-arm');
    if (!mask) return;
    if (!armPreview) armPreviewCreate();
    mask.classList.add('on');
    mask.setAttribute('aria-hidden', 'false');
    if (armPreview.demo === 'external' && armPreview.fw) armReloadFirmware();
    else armLoadDemo(armPreview.demo || 'blink', false);
    try { armEl('arm-close').focus({ preventScroll: true }); } catch (e) { try { armEl('arm-close').focus(); } catch (e2) {} }
    log('STM32F103C8T6 预览：独立板级，不会改动当前工程。', 'dim');
  }

  log('已就绪', 'ok');
  log('F5 运行 · F9 断点 · F11 单步 · Ctrl+F 查找', 'dim');
  log('从空白的 main.c 开始写代码；硬件实验在「开发板」，快捷键看右上角 ?', 'dim');
  requestAnimationFrame(frame);
  if (/autorun/.test(hash)) startRun();
})();
