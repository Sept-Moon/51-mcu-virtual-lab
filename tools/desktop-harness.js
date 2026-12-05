/* 启动真实 Electron 窗口，供桌面回归测试和 README 截图复用。
   只使用远程调试端口 + 独立 userData，不修改应用运行逻辑。 */
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const puppeteer = require('puppeteer');

const ROOT = path.join(__dirname, '..');
const ELECTRON = require('electron');

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        if (res.statusCode !== 200) reject(new Error('HTTP ' + res.statusCode));
        else {
          try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(1500, () => req.destroy(new Error('timeout')));
  });
}

async function waitForEndpoint(url, timeout) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try {
      await getJson(url);
      return;
    } catch (e) {
      last = e;
      await wait(200);
    }
  }
  throw last || new Error('等待 Electron 调试端口超时');
}

async function launchDesktop(options = {}) {
  const port = options.port || 9333;
  const userDataDir = options.userDataDir
    || fs.mkdtempSync(path.join(os.tmpdir(), 'c51lab-desktop-'));
  const child = spawn(ELECTRON, [ROOT], {
    cwd: ROOT,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, {
      C51_DEBUG_PORT: String(port),
      C51_USER_DATA_DIR: userDataDir
    })
  });
  let stderr = '';
  child.stderr.on('data', chunk => {
    stderr += chunk.toString();
    if (stderr.length > 8000) stderr = stderr.slice(-8000);
  });

  try {
    await waitForEndpoint('http://127.0.0.1:' + port + '/json/version', 30000);
  } catch (e) {
    try { child.kill(); } catch (err) { /* ignore */ }
    throw new Error('Electron 启动失败：' + (e && e.message ? e.message : e) + (stderr ? '\n' + stderr : ''));
  }

  let browser;
  let page;
  try {
    browser = await puppeteer.connect({
      browserURL: 'http://127.0.0.1:' + port,
      defaultViewport: null
    });
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const pages = await browser.pages();
      page = pages.find(p => /\/index\.html(?:\?|#|$)/.test(p.url())) || pages[0];
      if (page) break;
      await wait(150);
    }
    if (!page) throw new Error('没有找到应用页面');
    await page.waitForSelector('#dt-menu-btn', { visible: true, timeout: 15000 });
    if (options.width && options.height) {
      await page.setViewport({
        width: options.width,
        height: options.height,
        deviceScaleFactor: options.deviceScaleFactor || 1
      });
    }
    await wait(options.settleMs === undefined ? 500 : options.settleMs);
  } catch (e) {
    try { if (browser) await browser.disconnect(); } catch (err) { /* ignore */ }
    try { child.kill(); } catch (err) { /* ignore */ }
    throw e;
  }

  let stopped = false;
  async function stop() {
    if (stopped) return;
    stopped = true;
    try { await browser.disconnect(); } catch (e) { /* ignore */ }
    try { child.kill(); } catch (e) { /* ignore */ }
    await new Promise(resolve => {
      if (child.exitCode !== null) return resolve();
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      child.once('exit', finish);
      setTimeout(() => {
        if (process.platform === 'win32') {
          try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }); } catch (e) { /* ignore */ }
        }
        finish();
      }, 1500);
    });
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) { /* Windows 可能还占着文件 */ }
  }

  return { child, browser, page, port, userDataDir, stop };
}

module.exports = { launchDesktop, wait };
