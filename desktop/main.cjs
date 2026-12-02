const { app, BrowserWindow, shell, dialog } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');

let server = null;
let quitting = false;

function probe(attempt = 0) {
  return new Promise((resolve, reject) => {
    const req = http.get('http://127.0.0.1:3000/api/health', { timeout: 1200 }, res => {
      res.resume();
      res.statusCode === 200 ? resolve() : retry();
    });
    req.on('timeout', () => { req.destroy(); retry(); });
    req.on('error', retry);
    function retry() {
      if (attempt >= 80) reject(new Error('El motor local no ha podido iniciarse.'));
      else setTimeout(() => probe(attempt + 1).then(resolve, reject), 200);
    }
  });
}

async function createWindow() {
  const root = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..');
  const runtime = app.isPackaged
    ? path.join(process.resourcesPath, 'desktop-runtime', 'python')
    : path.join(root, 'desktop-runtime', 'python');
  const env = {
    ...process.env,
    AUTOCRATE_STATIC_ROOT: path.join(root, 'dist', 'public'),
    YT_DLP_PATH: process.platform === 'win32' ? path.join(runtime, 'python.exe') : 'python3',
    YT_DLP_SCRIPT: process.platform === 'win32' ? path.join(runtime, 'yt-dlp.py') : path.join(root, 'python', 'yt_dlp', '__main__.py'),
    PYTHONPATH: runtime,
    PYTHONUTF8: '1',
  };
  const entry = path.join(root, 'dist', 'boot.js');
  if (!fs.existsSync(entry)) {
    dialog.showErrorBox('AUTO_CRATE DIGGER', 'Falta el motor de la aplicación. Reinstala el programa.');
    app.quit();
    return;
  }
  server = spawn(process.execPath, [entry], {
    cwd: root,
    env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout.on('data', chunk => { serverLog = (serverLog + chunk).slice(-12000); });
  server.stderr.on('data', chunk => { serverLog = (serverLog + chunk).slice(-12000); });
  server.on('error', err => {
    if (!quitting) dialog.showErrorBox('AUTO_CRATE DIGGER', err.message);
  });

  const win = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 940,
    minHeight: 650,
    backgroundColor: '#0b100d',
    title: 'AUTO_CRATE DIGGER',
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('http://127.0.0.1:3000')) {
      event.preventDefault();
      if (/^https:\/\//i.test(url)) shell.openExternal(url);
    }
  });
  try {
    await probe();
    await win.loadURL('http://127.0.0.1:3000');
  } catch (err) {
    dialog.showErrorBox('AUTO_CRATE DIGGER', `${err.message}\n${serverLog.slice(-1000)}`);
    app.quit();
  }
}

const lock = app.requestSingleInstanceLock();
if (!lock) app.quit();
else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(createWindow);
}

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { quitting = true; if (server && !server.killed) server.kill(); });
