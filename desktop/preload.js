/* 渲染进程只暴露桌面能力和只读信息，不开放 Node API。 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('c51Desktop', {
  isDesktop: true,
  platform: process.platform,
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  minimize: () => ipcRenderer.send('c51-window', 'minimize'),
  toggleMaximize: () => ipcRenderer.send('c51-window', 'maximize'),
  close: () => ipcRenderer.send('c51-window', 'close'),
  getWindowState: () => ipcRenderer.invoke('c51-window-state'),
  getAppInfo: () => ipcRenderer.invoke('c51-app-info'),
  checkUpdate: () => ipcRenderer.invoke('c51-check-update'),
  openProjectFile: () => ipcRenderer.invoke('c51-open-project'),
  saveProjectFile: (payload) => ipcRenderer.invoke('c51-save-project', payload),
  /* 桌面版直接读盘：给渲染进程一个"按路径访问文件夹"的接口 */
  pickFolder: () => ipcRenderer.invoke('c51-pick-folder'),
  getLastDir: () => ipcRenderer.invoke('c51-last-dir'),
  setLastDir: (dir) => ipcRenderer.invoke('c51-set-last-dir', dir),
  clearLastDir: () => ipcRenderer.invoke('c51-clear-last-dir'),
  pathExists: (p) => ipcRenderer.invoke('c51-path-exists', p),
  listDir: (p) => ipcRenderer.invoke('c51-list-dir', p),
  readText: (p) => ipcRenderer.invoke('c51-read-text', p),
  writeText: (p, text) => ipcRenderer.invoke('c51-write-text', p, text),
  readBytes: (p) => ipcRenderer.invoke('c51-read-bytes', p),
  writeBytes: (p, base64) => ipcRenderer.invoke('c51-write-bytes', p, base64),
  mkdir: (p) => ipcRenderer.invoke('c51-mkdir', p),
  /* 用本机装的 C51 编译器真编译一遍工程源码，只报错、不产出可执行文件 */
  compile: (payload) => ipcRenderer.invoke('c51-compile', payload),
  /* 用本机 ARM 编译器真编 STM32 工程，产出 hex 给虚拟 Flash */
  compileArm: (payload) => ipcRenderer.invoke('c51-arm-compile', payload),
  armStatus: () => ipcRenderer.invoke('c51-arm-status'),
  onWindowState: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('c51-window-state', listener);
    return () => ipcRenderer.removeListener('c51-window-state', listener);
  },
  onDownload: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, info) => callback(info);
    ipcRenderer.on('c51-download', listener);
    return () => ipcRenderer.removeListener('c51-download', listener);
  }
});
