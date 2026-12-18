// Electron entry for the desktop app (Windows, macOS, Linux).
// Runs the same server in-process and shows the web UI in a native window.

import { app, BrowserWindow, Menu, shell, dialog, clipboard, screen } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/app.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isMac = process.platform === 'darwin';
const REPO_URL = 'https://github.com/mrhoups/magicq-layouts';
const DOCS_URL = 'https://docs.chamsys.co.uk/magicq/';

let srv = null;
let win = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(boot);
}

async function boot() {
  try {
    srv = await startServer({
      dataDir: process.env.MQL_DATA ? path.resolve(process.env.MQL_DATA) : path.join(app.getPath('userData'), 'data'),
      port: 8077,
      portFallback: true,
      defaultShare: false, // the desktop app stays private until the user turns sharing on
      app: { desktop: true, platform: process.platform },
      log: (m) => console.log(m),
    });
  } catch (err) {
    dialog.showErrorBox('MagicQ Layouts could not start', err.message);
    app.quit();
    return;
  }
  srv.onRelisten = () => {
    if (win && !win.webContents.getURL().startsWith(srv.url)) win.loadURL(srv.url);
    buildMenu();
  };
  createWindow();
  buildMenu();
}

// ---- Window ---------------------------------------------------------------------------------
const stateFile = () => path.join(app.getPath('userData'), 'window.json');

function loadBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    // Only restore if the window would be visible on a current display.
    const visible = screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width - 100 && b.x + b.width > a.x + 100 && b.y >= a.y - 20 && b.y < a.y + a.height - 100);
    return visible ? b : { width: b.width, height: b.height, maximized: b.maximized };
  } catch {
    return { width: 1440, height: 900 };
  }
}

function saveBounds() {
  if (!win) return;
  try {
    fs.writeFileSync(stateFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
  } catch { /* not important */ }
}

function createWindow() {
  const b = loadBounds();
  win = new BrowserWindow({
    ...b,
    minWidth: 900,
    minHeight: 600,
    title: 'MagicQ Layouts',
    backgroundColor: '#0f1115',
    show: false,
    icon: isMac ? undefined : path.join(ROOT, 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  if (b.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('close', saveBounds);
  win.on('closed', () => { win = null; });

  // Keep the window on the app. Links to the web open in the default browser.
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(srv.url)) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    // The Print / PDF export opens a blank window and writes the plot into it.
    if (url === '' || url === 'about:blank') {
      return { action: 'allow', overrideBrowserWindowOptions: { width: 1100, height: 800, autoHideMenuBar: true, backgroundColor: '#ffffff', title: 'Print' } };
    }
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.loadURL(srv.url);
}

// ---- Menu -----------------------------------------------------------------------------------
const run = (action) => win?.webContents.executeJavaScript(`window.mql && window.mql.action(${JSON.stringify(action)})`).catch(() => {});

// Undo / select-all go to text fields when one is focused, otherwise to the layout editor.
const editAction = (textCmd, appAction) => () => win?.webContents.executeJavaScript(
  `(() => { const a = document.activeElement; if (a && /^(INPUT|TEXTAREA)$/.test(a.tagName)) document.execCommand(${JSON.stringify(textCmd)}); else window.mql && window.mql.action(${JSON.stringify(appAction)}); })()`,
).catch(() => {});

function buildMenu() {
  const shared = srv?.shared;
  const lanUrls = srv?.lanUrls() || [];
  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'Cmd+,', click: () => run('settings') },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Show…', accelerator: 'CmdOrCtrl+N', click: () => run('newShow') },
        { label: 'Import Patch CSV…', accelerator: 'CmdOrCtrl+I', click: () => run('import') },
        { label: 'Export…', accelerator: 'CmdOrCtrl+E', click: () => run('export') },
        { type: 'separator' },
        { label: 'Open Data Folder', click: () => shell.openPath(srv.dataDir) },
        ...(isMac ? [] : [{ type: 'separator' }, { label: 'Settings…', accelerator: 'Ctrl+,', click: () => run('settings') }]),
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: editAction('undo', 'undo') },
        { label: 'Redo', accelerator: isMac ? 'Shift+Cmd+Z' : 'Ctrl+Y', click: editAction('redo', 'redo') },
        { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
        { label: 'Select All', accelerator: 'CmdOrCtrl+A', click: editAction('selectAll', 'selectAll') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Edit Mode', click: () => run('modeEdit') },
        { label: 'Operate Mode', click: () => run('modeOperate') },
        { label: 'Fit Layout', accelerator: 'CmdOrCtrl+0', click: () => run('fit') },
        { type: 'separator' },
        { label: 'Larger Interface', accelerator: 'CmdOrCtrl+=', role: 'zoomIn' },
        { label: 'Smaller Interface', accelerator: 'CmdOrCtrl+-', role: 'zoomOut' },
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+Shift+0', role: 'resetZoom' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'toggleDevTools' },
      ],
    },
    {
      label: 'Network',
      submenu: [
        {
          label: 'Share on Network (for Tablets)', type: 'checkbox', checked: !!shared,
          click: async () => { await srv.setSharing(!srv.shared); buildMenu(); run('refreshInfo'); },
        },
        { type: 'separator' },
        ...(lanUrls.length
          ? lanUrls.map((u) => ({ label: `Copy ${u}`, click: () => clipboard.writeText(u) }))
          : [{ label: shared ? 'No network connection found' : 'Turn on sharing to open on a tablet', enabled: false }]),
        { type: 'separator' },
        { label: 'Open in Web Browser', click: () => shell.openExternal(srv.url) },
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'MagicQ Layouts on GitHub', click: () => shell.openExternal(REPO_URL) },
        { label: 'MagicQ Manual (ChamSys)', click: () => shell.openExternal(DOCS_URL) },
        { type: 'separator' },
        { label: 'Open Data Folder', click: () => shell.openPath(srv.dataDir) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.on('activate', () => { if (!win && srv) createWindow(); });
app.on('window-all-closed', () => { if (!isMac) app.quit(); });
app.on('before-quit', () => { saveBounds(); srv?.close(); });
