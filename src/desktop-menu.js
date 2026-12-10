/* 桌面版单行标题栏里的「菜单」下拉。
   从 app.js 里拆出来，只通过 deps 调用宿主动作，避免菜单和 IDE 状态机继续长在一起。 */
(function (root, factory) {
  root.C51DesktopMenu = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function init(deps) {
    if (!deps || !deps.isDesktopShell) return;
    var $ = deps.$;
    if (typeof $ !== 'function') return;

    /* 亮暗开关原来在网页页头里，桌面版页头是隐藏的：搬进标题栏，别直接藏掉 */
    var themeBtn = $('btn-theme');
    var themeSlot = $('dt-theme-slot');
    if (themeBtn && themeSlot) themeSlot.appendChild(themeBtn);
    var slot = $('dt-status-slot'), status = $('status');
    if (slot && status) slot.appendChild(status);

    var menu = $('desktop-menu');
    var trigger = $('dt-menu-btn');
    if (!menu || !trigger) return;

    var labels = { file: '文件', edit: '编辑', view: '视图', run: '运行', help: '帮助' };
    var items = {
      file: [
        { label: '打开文件夹…', action: 'open-dir' },
        { label: '打开工程文件…', action: 'open-proj' },
        { label: '保存工程文件', action: 'save-proj' },
        { label: '关闭工程，回到空白工程', action: 'close-proj' },
        { sep: true },
        { label: '新建文件', action: 'new-file' },
        { label: '导出源码 ZIP', action: 'export' },
        { label: '导出 C51 工程（.uvproj）', action: 'export-keil' },
        { label: '导出 SDCC 工程（实验性）', action: 'export-sdcc' },
        { label: '导出实验报告', action: 'report' },
        { label: '复制分享链接', action: 'share' },
        { sep: true },
        { label: '退出应用', action: 'quit' }
      ],
      edit: [
        { label: '撤销', action: 'undo', key: 'Ctrl+Z' },
        { label: '重做', action: 'redo', key: 'Ctrl+Y' },
        { sep: true },
        { label: '查找 / 替换', action: 'find', key: 'Ctrl+F' }
      ],
      view: [
        { label: 'IDE（写代码）', action: 'page-code' },
        { label: '　讲义', action: 'page-notes' },
        { label: '开发板', action: 'page-board' },
        { label: '　时序图', action: 'page-scope' },
        { label: '电路实验台', action: 'page-circuit' },
        { sep: true },
        { label: '显示 / 隐藏工程树', action: 'tree' }
      ],
      run: [
        { label: '运行', action: 'run', key: 'F5' },
        { label: '更新代码', action: 'apply' },
        { label: '编译', action: 'build' },
        { label: '暂停', action: 'pause' },
        { sep: true },
        { label: '单步进入', action: 'step', key: 'F11' },
        { label: '单步越过', action: 'step-over', key: 'F10' },
        { label: '复位', action: 'reset' }
      ],
      help: [
        { label: '快捷键一览', action: 'keys' },
        { label: '检查更新…', action: 'update' },
        { label: '关于 MCU 实验台', action: 'about' }
      ]
    };

    function setMenuOpen(open) {
      trigger.classList.toggle('on', !!open);
      trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    function closeMenu(focusTrigger) {
      if (menu.hidden) return;
      menu.hidden = true;
      setMenuOpen(false);
      if (focusTrigger !== false) trigger.focus();
    }
    function positionMenu() {
      var rect = trigger.getBoundingClientRect();
      var width = menu.offsetWidth || 232;
      menu.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) + 'px';
    }
    function addMenuItem(item) {
      if (item.sep) {
        var sep = document.createElement('div');
        sep.className = 'dm-sep';
        menu.appendChild(sep);
        return;
      }
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'dm-item';
      button.setAttribute('role', 'menuitem');
      var label = document.createElement('span');
      label.textContent = item.label;
      button.appendChild(label);
      if (item.key) {
        var key = document.createElement('span');
        key.className = 'dm-key';
        key.textContent = item.key;
        button.appendChild(key);
      }
      button.onclick = function (event) {
        if (event && event.stopPropagation) event.stopPropagation();
        closeMenu(false);
        runAction(item.action);
      };
      menu.appendChild(button);
    }
    function renderRoot() {
      menu.textContent = '';
      Object.keys(items).forEach(function (name) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'dm-group';
        button.setAttribute('role', 'menuitem');
        var label = document.createElement('span');
        label.textContent = labels[name] || name;
        var chevron = document.createElement('span');
        chevron.className = 'dm-chev';
        chevron.setAttribute('aria-hidden', 'true');
        chevron.textContent = '›';
        button.appendChild(label);
        button.appendChild(chevron);
        button.onclick = function (event) {
          if (event && event.stopPropagation) event.stopPropagation();
          openGroup(name);
        };
        menu.appendChild(button);
      });
      menu.hidden = false;
      setMenuOpen(true);
      positionMenu();
      var first = menu.querySelector('.dm-group');
      if (first) first.focus();
    }
    function openGroup(name) {
      if (!items[name]) return;
      menu.textContent = '';
      var row = document.createElement('div');
      row.className = 'dm-backrow';
      var back = document.createElement('button');
      back.type = 'button';
      back.className = 'dm-back';
      back.setAttribute('aria-label', '返回菜单');
      back.textContent = '‹';
      back.onclick = function (event) {
        if (event && event.stopPropagation) event.stopPropagation();
        renderRoot();
      };
      var title = document.createElement('span');
      title.className = 'dm-title';
      title.textContent = labels[name] || name;
      row.appendChild(back);
      row.appendChild(title);
      menu.appendChild(row);
      items[name].forEach(addMenuItem);
      menu.hidden = false;
      setMenuOpen(true);
      positionMenu();
      var first = menu.querySelector('.dm-item');
      if (first) first.focus();
    }
    function clickId(id) {
      var element = $(id);
      if (element && element.click) element.click();
    }
    function runAction(action) {
      if (action === 'undo') { deps.histUndo(); return; }
      if (action === 'redo') { deps.histRedo(); return; }
      if (action === 'find') { deps.openFind(); return; }
      if (action === 'page-code') { deps.setPage('code'); return; }
      if (action === 'page-notes') { deps.setPage('notes'); return; }
      if (action === 'page-board') { deps.setPage('board'); return; }
      if (action === 'page-circuit') { deps.openPage('circuit'); return; }
      if (action === 'page-scope') { deps.setPage('scope'); return; }
      if (action === 'tree') {
        var panel = $('editor-panel');
        deps.applyTree(!(panel && panel.classList && panel.classList.contains('tree-off')));
        return;
      }
      if (action === 'close-proj') { deps.closeProject(); return; }
      if (action === 'quit') { window.close(); return; }
      if (action === 'about') { deps.showDesktopAbout(); return; }
      if (action === 'update') { deps.showUpdateDialog(); return; }
      if (action === 'export') { deps.exportSourceZip(); return; }
      if (action === 'export-keil') { deps.exportKeil(); return; }
      if (action === 'export-sdcc') { deps.exportSdcc(); return; }
      var map = {
        'open-dir': 'btn-open-dir',
        'open-proj': 'btn-load-proj',
        'save-proj': 'btn-save-proj',
        'new-file': 'btn-new-file',
        'report': 'btn-report',
        'share': 'btn-share',
        'keys': 'btn-keys',
        'run': 'btn-run',
        'apply': 'btn-save-apply',
        'build': 'btn-build',
        'pause': 'btn-pause',
        'step': 'btn-step',
        'step-over': 'btn-step-over',
        'reset': 'btn-reset'
      };
      if (map[action]) clickId(map[action]);
    }
    function openMenu() {
      if (!menu.hidden) { closeMenu(true); return; }
      renderRoot();
    }

    trigger.onclick = function (event) {
      if (event && event.stopPropagation) event.stopPropagation();
      openMenu();
    };
    document.addEventListener('click', function (event) {
      if (menu.hidden) return;
      if (menu.contains && menu.contains(event.target)) return;
      closeMenu(false);
    });
    document.addEventListener('keydown', function (event) {
      if (event && event.key === 'Escape' && !menu.hidden) closeMenu(true);
    });
    window.addEventListener('resize', function () {
      if (!menu.hidden) positionMenu();
    });
  }

  return { init: init };
}));
