// ساحل کارتابل — نسخه ویندوز (Electron)
// فایل‌های داشبورد داخل خود برنامه‌اند؛ فقط به آدرس‌های Google Apps Script وصل می‌شود.
const { app, BrowserWindow, Menu, session, shell, ipcMain, safeStorage, dialog, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

// برای اعلان‌های ویندوز (Toast) لازم است
app.setAppUserModelId('ir.sahel.cartable');

// فقط یک نمونه از برنامه اجرا شود
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let win;

// ---------- ذخیرهٔ امن کاربران (رمزنگاری با Windows DPAPI از طریق safeStorage) ----------
const credsFile = () => path.join(app.getPath('userData'), 'creds.bin');
const normEmail = (e) => String(e || '').trim().toLowerCase();

function readCreds() {
  try {
    if (!safeStorage.isEncryptionAvailable() || !fs.existsSync(credsFile())) return {};
    const obj = JSON.parse(safeStorage.decryptString(fs.readFileSync(credsFile())));
    return obj && typeof obj === 'object' ? obj : {};
  } catch (e) { return {}; }
}
function writeCreds(obj) {
  if (!safeStorage.isEncryptionAvailable()) return false;
  fs.writeFileSync(credsFile(), safeStorage.encryptString(JSON.stringify(obj)));
  return true;
}
function fromOurPage(e) {
  try { return e.senderFrame && String(e.senderFrame.url).startsWith('file://'); } catch (_) { return false; }
}

ipcMain.handle('creds:list', (e) => (fromOurPage(e) ? Object.keys(readCreds()) : []));
ipcMain.handle('creds:get', (e, email) => (fromOurPage(e) ? (readCreds()[normEmail(email)] || '') : ''));
ipcMain.handle('creds:save', (e, email, password) => {
  if (!fromOurPage(e) || !normEmail(email) || !password) return false;
  const all = readCreds();
  all[normEmail(email)] = String(password);
  return writeCreds(all);
});
ipcMain.handle('creds:remove', (e, email) => {
  if (!fromOurPage(e)) return false;
  const all = readCreds();
  delete all[normEmail(email)];
  return writeCreds(all);
});

// ---------- ذخیرهٔ فایل از اپ‌ها (PDF / CSV / PNG ...) ----------
// Web Share در ویندوز نیست؛ پنجرهٔ «ذخیره» باز می‌شود و بعد فایل در پوشه نمایش داده می‌شود
ipcMain.handle('file:save', async (e, name, data /*, mode */) => {
  if (!fromOurPage(e)) return 'error';
  try {
    const safe = (String(name || 'file').replace(/[\\/:*?\"<>|\u0000-\u001f]+/g, '-').slice(0, 120)) || 'file';
    const res = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), safe) });
    if (res.canceled || !res.filePath) return 'cancel';
    fs.writeFileSync(res.filePath, Buffer.from(data));
    shell.showItemInFolder(res.filePath);
    return 'ok';
  } catch (err) { return 'error'; }
});

// ---------- پیام‌رسان: عدد نخوانده روی آیکن نوار وظیفه، چشمک‌زدن و آوردن پنجره جلو ----------
ipcMain.handle('win:badge', (e, dataUrl, text) => {
  if (!fromOurPage(e) || !win || win.isDestroyed()) return false;
  try {
    if (!dataUrl) win.setOverlayIcon(null, '');
    else win.setOverlayIcon(nativeImage.createFromDataURL(String(dataUrl)), String(text || ''));
    return true;
  } catch (err) { return false; }
});
ipcMain.handle('win:flash', (e) => {
  if (!fromOurPage(e) || !win || win.isDestroyed()) return false;
  if (!win.isFocused()) win.flashFrame(true);
  return true;
});
ipcMain.handle('win:focus', (e) => {
  if (!fromOurPage(e) || !win || win.isDestroyed()) return false;
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
  return true;
});

// ---------- باز کردن برنامه در پنجرهٔ بدون نوار آدرس (Chrome یا Edge) ----------
function findBrowser() {
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const exes = ['Google\\Chrome\\Application\\chrome.exe', 'Microsoft\\Edge\\Application\\msedge.exe'];
  for (const exe of exes) {
    for (const root of roots) {
      const full = path.join(root, exe);
      if (fs.existsSync(full)) return full;
    }
  }
  return null;
}

ipcMain.handle('app:window', (e, url) => {
  if (!fromOurPage(e)) return false;
  let u;
  try { u = new URL(String(url)); } catch (_) { return false; }
  if (u.protocol !== 'https:') return false;
  const exe = findBrowser();
  if (!exe) { shell.openExternal(u.href); return true; }
  const child = spawn(exe, ['--app=' + u.href], { detached: true, stdio: 'ignore' });
  child.on('error', () => shell.openExternal(u.href));
  child.unref();
  return true;
});

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 380,
    minHeight: 560,
    backgroundColor: '#0B3D42',
    title: 'ساحل کارتابل',
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'www', 'preload.js'),
      spellcheck: false
    }
  });

  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, 'www', 'index.html'));
  win.once('ready-to-show', () => win.show());
  // خطای بارگذاری قاب (دیپلوی گوگل) ← صفحهٔ آفلاین؛ اگر از کش لود شود خطایی نیست
  win.webContents.on('did-fail-load', (e, code, desc, url, isMainFrame) => {
    if (isMainFrame || [-106, -105, -109, -118, -102, -101, -7].indexOf(code) === -1) return;
    if (!/script\.google\.com|googleusercontent\.com/.test(url)) return;
    win.webContents.executeJavaScript('window.sahelFrameError&&window.sahelFrameError(' + JSON.stringify(url) + ')').catch(() => {});
  });
  win.on('focus', () => { try { win.flashFrame(false); } catch (e) {} });

  // (لینک‌های بیرونی و پنجرهٔ چاپ در app.on('web-contents-created') مدیریت می‌شوند)

  // اگر اپی داخل iframe به صفحه ورود گوگل رفت، به داشبورد خبر بده
  win.webContents.session.webRequest.onBeforeRequest(
    { urls: ['https://accounts.google.com/*'] },
    (details, callback) => {
      if (details.resourceType === 'subFrame' &&
          /ServiceLogin|signin|AccountChooser/i.test(details.url) &&
          win && !win.isDestroyed()) {
        win.webContents.send('google-login-needed');
      }
      callback({});
    }
  );

  // F11 = تمام‌صفحه ، Ctrl+R = بارگذاری مجدد
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') win.setFullScreen(!win.isFullScreen());
    if ((input.control || input.meta) && input.key.toLowerCase() === 'r') win.webContents.reload();
  });
}

// دسترسی‌های مجاز (میکروفن و ...) — بدون این، Electron درخواست میکروفن را بی‌صدا رد می‌کند
const ALLOWED_PERMISSIONS = new Set([
  'media', 'audioCapture', 'microphone', 'clipboard-read', 'clipboard-sanitized-write',
  'fullscreen', 'notifications'
]);

// لینک‌های خارجی (target=_blank) در مرورگر پیش‌فرض باز شوند؛
// پنجرهٔ خالی (about:blank / blob:) که اپ‌ها برای «پیش‌نمایش و چاپ» باز می‌کنند مجاز است
app.on('web-contents-created', (_e, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) { shell.openExternal(url); return { action: 'deny' }; }
    if (!url || url === 'about:blank' || /^blob:/i.test(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1000, height: 760, autoHideMenuBar: true, backgroundColor: '#ffffff',
          icon: path.join(__dirname, 'icon.png'),
          webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
        }
      };
    }
    return { action: 'deny' };
  });
});

app.whenReady().then(() => {
  if (!gotLock) return;

  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback) => {
    callback(ALLOWED_PERMISSIONS.has(permission));
  });
  ses.setPermissionCheckHandler((wc, permission) => ALLOWED_PERMISSIONS.has(permission));

  // صفحه از file:// بارگذاری می‌شود و مرورگر برای درخواست به Apps Script
  // هدر CORS می‌خواهد؛ این‌جا فقط برای پاسخ‌های گوگل اجازه‌اش را اضافه می‌کنیم.
  session.defaultSession.webRequest.onHeadersReceived(
    { urls: ['https://script.google.com/*', 'https://*.googleusercontent.com/*'] },
    (details, callback) => {
      const headers = {};
      for (const k of Object.keys(details.responseHeaders || {})) {
        if (k.toLowerCase() === 'access-control-allow-origin') continue;
        headers[k] = details.responseHeaders[k];
      }
      headers['Access-Control-Allow-Origin'] = ['*'];
      callback({ responseHeaders: headers });
    }
  );

  // دانلودهایی که خود مرورگر انجام می‌دهد (مثلاً لینک مستقیم فایل): بعد از اتمام در پوشه نمایش داده شود
  ses.on('will-download', (_ev, item) => {
    item.once('done', (_e2, state) => {
      if (state === 'completed') { try { shell.showItemInFolder(item.getSavePath()); } catch (err) {} }
    });
  });

  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});

app.on('before-quit', () => {
  try { session.defaultSession.flushStorageData(); session.defaultSession.cookies.flushStore(); } catch (e) {}
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
