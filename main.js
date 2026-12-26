const { app, BrowserWindow, screen, ipcMain, nativeImage, shell, Tray, Menu, clipboard, ClipboardItem, desktopCapturer, globalShortcut, session, powerMonitor } = require('electron')
const { spawn } = require('child_process')
const https = require('https')
const fs = require('fs')
const path = require('path')

// 1.1.0'a kadar veriler "DynamicIsland-for-Windows" klasöründeydi; ad değişince ayarlar kaybolmasın diye taşınır.
// Taşınamazsa (ör. eski sürüm hâlâ açık) eski klasörle devam edilir.
{
  const userData = app.getPath('userData');
  const legacy = path.join(app.getPath('appData'), 'DynamicIsland-for-Windows');
  if (!fs.existsSync(userData) && fs.existsSync(legacy)) {
    try { fs.renameSync(legacy, userData); } catch (e) { app.setPath('userData', legacy); }
  }
}

// Aynı anda yalnızca tek ada çalışsın
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

app.setAppUserModelId('com.muhammedsunay.dynamicisland');

// === HATA GÜNLÜĞÜ ===
// Destek için userData/island.log dosyasına yazılır; 512 KB'ı geçince bir öncekinin üzerine döner.
const logPath = path.join(app.getPath('userData'), 'island.log');
function log(...parts) {
  try {
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > 512 * 1024) fs.renameSync(logPath, logPath + '.old');
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${parts.map(p => (p && p.stack) || String(p)).join(' ')}\n`);
  } catch (e) {}
}

process.on('uncaughtException', (error) => { log('Hata:', error); });
process.on('unhandledRejection', (reason) => { log('Reddedildi:', reason); });

let win;
let windowWidth = 880;
let windowHeight = 540;

// Renderer'dan gelen, pencereye göre koordinatlar: { island: {x,y,w,h}, popover: {x,y,w,h}|null, dropzone }
let hitbox = { island: { x: 342, y: 0, w: 195, h: 42 }, popover: null, dropzone: false };

let tray;
let panelShortcut = null;
let isQuitting = false;
let userHidden = false;
// Tam ekranda ada gizlidir; kısayolla çağrılınca panel kapanana kadar geçici olarak görünür
let fullscreenActive = false;
let fullscreenPeek = false;
let helperProcess;

// === ANA SÜREÇ AYARLARI (dil ve ekran seçimi, userData/settings.json) ===
const settingsPath = path.join(app.getPath('userData'), 'settings.json');
let settings = { lang: null, displayId: null, onboarded: false };
try { settings = Object.assign(settings, JSON.parse(fs.readFileSync(settingsPath, 'utf8'))); } catch (e) {}

function saveSettings() {
  try { fs.writeFileSync(settingsPath, JSON.stringify(settings)); } catch (e) {}
}

function getLang() {
  if (settings.lang === 'tr' || settings.lang === 'en') return settings.lang;
  return app.getLocale().toLowerCase().startsWith('tr') ? 'tr' : 'en';
}

const TRAY_TEXT = {
  tr: { open: 'Paneli Aç', hide: 'Adayı Gizle', autostart: 'Windows ile Başlat', tour: 'Tanıtımı Göster', quit: 'Çıkış' },
  en: { open: 'Open Panel', hide: 'Hide Island', autostart: 'Start with Windows', tour: 'Show Welcome Tour', quit: 'Quit' }
};

function sendToProcess(proc, line) {
  if (proc && proc.stdin && proc.stdin.writable) proc.stdin.write(line + '\n');
}

function send(channel, ...args) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

// === ÇOKLU MONİTÖR ===
function getTargetDisplay() {
  return screen.getAllDisplays().find(d => d.id === settings.displayId) || screen.getPrimaryDisplay();
}

function positionWindow() {
  if (!win || win.isDestroyed()) return;
  const wa = getTargetDisplay().workArea;
  const bounds = { x: Math.round(wa.x + (wa.width - windowWidth) / 2), y: wa.y, width: windowWidth, height: windowHeight };
  win.setBounds(bounds);
  // Farklı ölçekli bir monitöre geçilirken ilk çağrı boyutu eski ölçekle hesaplayabilir
  const now = win.getBounds();
  if (now.width !== windowWidth || now.height !== windowHeight || now.x !== bounds.x) win.setBounds(bounds);
}

function getDisplayList() {
  const primaryId = screen.getPrimaryDisplay().id;
  const activeId = getTargetDisplay().id;
  return screen.getAllDisplays().map((d, i) => ({
    id: d.id, index: i + 1,
    width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor),
    primary: d.id === primaryId, active: d.id === activeId
  }));
}

// Fare imleci (pencereye göre koordinatlarla) adanın ya da ayarlar panelinin üzerinde mi?
// Ada gizliyken bile en az 195x42'lik alan ve çevresindeki pay algılanır ki fare yaklaşınca açılabilsin.
function isPointInHitbox(rx, ry, hb) {
  const isl = hb.island;
  const centerX = isl.x + isl.w / 2;
  const bottom = isl.y + isl.h;
  const activeW = hb.dropzone ? Math.max(isl.w, 420) : ( Math.max(isl.w, 195) + 40 );
  const activeH = hb.dropzone ? Math.max(bottom, 290) : ( Math.max(bottom, 42) + 18 );
  if (rx >= centerX - activeW / 2 && rx <= centerX + activeW / 2 && ry >= 0 && ry <= activeH) return true;
  const pop = hb.popover;
  return Boolean(pop && rx >= pop.x && rx <= pop.x + pop.w && ry >= pop.y && ry <= pop.y + pop.h);
}

const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// İzleyici süreçleri çökerse 5 sn'den başlayıp 60 sn'ye kadar artan aralıklarla yeniden başlatılır
function restartDelay(current) { return Math.min(current * 2, 60000); }

// Windows API'lerini okuyan yardımcı süreç (helper/IslandHelper.cs). Paketlenmiş sürümde asar dışına
// açılmış kopyası çalıştırılır (exe'ler asar arşivinin içinden başlatılamaz).
const helperPath = path.join(__dirname, 'helper', 'IslandHelper.exe').replace('app.asar', 'app.asar.unpacked');

// Store (MSIX) sürümünde Windows ile başlatma, paketteki StartupTask üzerinden yönetilir.
// Görev kimliği, electron-builder'ın addAutoLaunchExtension seçeneğiyle eklediği "SlackStartup"tır.
// Store dışı sürümde Electron'un oturum açma ayarı kullanılır.
function runStartupTask(action) {
  return new Promise((resolve) => {
    let out = '';
    const child = spawn(helperPath, ['startup', action], { windowsHide: true });
    const timer = setTimeout(() => { try { child.kill(); } catch (e) {} }, 15000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', d => { out += d; });
    child.on('error', () => { clearTimeout(timer); resolve(false); });
    child.on('close', () => {
      clearTimeout(timer);
      out = out.trim();
      if (out === 'Error' || !out) log('StartupTask', action, 'başarısız:', out);
      resolve(out === 'Enabled' || out === 'EnabledByPolicy');
    });
  });
}

async function getAutostart() {
  if (process.windowsStore) return runStartupTask('get');
  try { return app.getLoginItemSettings().openAtLogin; } catch (e) { return false; }
}

async function setAutostart(enable) {
  if (process.windowsStore) return runStartupTask(enable ? 'enable' : 'disable');
  try { app.setLoginItemSettings({ openAtLogin: enable, path: process.execPath }); } catch (e) {}
  return getAutostart();
}

function getIslandHwnd() {
  const buf = win.getNativeWindowHandle();
  return (buf.length >= 8 ? buf.readBigUInt64LE(0) : buf.readUInt32LE(0)).toString();
}

function createWindow () {
  log(`Başlatıldı: sürüm ${app.getVersion()}, Electron ${process.versions.electron}, ${process.windowsStore ? 'Store' : 'masaüstü'} sürümü`);
  const wa = getTargetDisplay().workArea;

  win = new BrowserWindow({
    width: windowWidth, height: windowHeight,
    x: Math.round(wa.x + (wa.width - windowWidth) / 2), y: wa.y,
    transparent: true, frame: false,
    alwaysOnTop: true, skipTaskbar: true, resizable: false, show: false,
    maximizable: false, minimizable: false, thickFrame: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: !app.isPackaged
    }
  });

  // Arayüz başka bir sayfaya gidemez, yeni pencere açamaz (ör. üzerine bir bağlantı sürüklenirse)
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // Arayüz hiçbir izin (kamera, mikrofon, konum...) isteyemez; cihaz bilgileri yardımcı süreçten gelir
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  // Arayüz çökerse ya da donarsa kendini yeniden yükler. Donmada önce kısa bir süre beklenir:
  // bilgisayar yoğunken (ör. oturum açılışı) geciken arayüz çoğu zaman kendiliğinden toparlanır.
  const UNRESPONSIVE_GRACE_MS = 12000;
  let unresponsiveTimer = null;
  let resyncOnLoad = false;
  const clearUnresponsive = () => { clearTimeout(unresponsiveTimer); unresponsiveTimer = null; };
  win.webContents.on('render-process-gone', (event, details) => {
    clearUnresponsive();
    log('Arayüz kapandı:', details.reason);
    resyncOnLoad = true;
    if (!isQuitting && details.reason !== 'clean-exit') setTimeout(() => { if (win && !win.isDestroyed()) win.reload(); }, 1000);
  });
  win.on('unresponsive', () => {
    if (unresponsiveTimer) return;
    log('Arayüz yanıt vermiyor, bekleniyor');
    unresponsiveTimer = setTimeout(() => {
      unresponsiveTimer = null;
      if (isQuitting || !win || win.isDestroyed()) return;
      log('Arayüz hâlâ yanıt vermiyor, yeniden yükleniyor');
      win.webContents.forcefullyCrashRenderer();
    }, UNRESPONSIVE_GRACE_MS);
  });
  win.on('responsive', () => {
    if (!unresponsiveTimer) return;
    clearUnresponsive();
    log('Arayüz kendiliğinden toparlandı');
  });

  win.loadFile('index.html');
  win.once('ready-to-show', () => {
      win.show();
      win.setAlwaysOnTop(true, 'screen-saver');
      win.setIgnoreMouseEvents(true, { forward: true });
      createTray();   // önce tepsi: sonrakilerden biri başarısız olsa bile uygulamadan çıkılabilsin
      startHelper();
      startDownloadsWatcher();
      startClipboardWatcher();
      registerPanelShortcut();
  });

  // Paneli klavyeden aç/kapat. Kombinasyon başka bir uygulamada kayıtlıysa sıradaki denenir;
  // kaydedilen kısayol ayarlar panelinde gösterilir.
  function registerPanelShortcut() {
      for (const accelerator of ['CommandOrControl+Alt+Space', 'Alt+Shift+Space', 'Super+Alt+I']) {
          try {
              if (globalShortcut.register(accelerator, () => { if (!userHidden) summonPanel(); })) {
                  panelShortcut = accelerator.replace('CommandOrControl', 'Ctrl').replace('Super', 'Win');
                  send('panel-shortcut', panelShortcut);
                  return;
              }
          } catch (e) {}
      }
  }

  const onDisplaysChanged = () => { positionWindow(); send('displays-changed', getDisplayList()); };
  screen.on('display-added', onDisplaysChanged);
  screen.on('display-removed', onDisplaysChanged);
  screen.on('display-metrics-changed', onDisplaysChanged);

  // Tam ekranda çağrılan panel kapanınca (kapanma animasyonu bittikten sonra) ada yeniden gizlenir
  let peekHideTimer;
  ipcMain.on('panel-expanded', (event, expanded) => {
      clearTimeout(peekHideTimer);
      if (expanded || !fullscreenPeek) return;
      peekHideTimer = setTimeout(() => {
          fullscreenPeek = false;
          if (fullscreenActive && win && !win.isDestroyed() && win.isVisible()) win.hide();
      }, 2100);
  });

  ipcMain.on('update-hitbox', (event, data) => {
      if (data && data.island) hitbox = data;
  });

  // === DİL VE EKRAN AYARLARI ===
  ipcMain.handle('get-settings', () => ({
      lang: getLang(), displays: getDisplayList(), shortcut: panelShortcut,
      version: app.getVersion(), onboarded: Boolean(settings.onboarded)
  }));
  ipcMain.handle('get-displays', () => getDisplayList());

  ipcMain.on('onboarding-done', () => { settings.onboarded = true; saveSettings(); });

  // Depodaki dosyaların boyutu: silinmiş/taşınmış dosya null, klasör -2. Sürücüsü takılı olmayan ya da
  // ağdan ulaşılamayan dosya -1 döner ki geçici bir kopukluk yüzünden depodan silinmesin.
  ipcMain.handle('stat-files', async (event, paths) => {
      const result = {};
      await Promise.all((Array.isArray(paths) ? paths : []).filter(p => typeof p === 'string').map(async p => {
          try {
              const st = await fs.promises.stat(p);
              result[p] = st.isDirectory() ? -2 : st.size;
          } catch (e) {
              result[p] = -1;
              if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') return;
              try { await fs.promises.access(path.parse(p).root); result[p] = null; } catch (rootError) {}
          }
      }));
      return result;
  });

  // Uykudan dönünce hava durumunu yenile ve konumu düzelt (ekran düzeni değişmiş olabilir)
  powerMonitor.on('resume', () => { log('Uykudan dönüldü'); positionWindow(); setTimeout(fetchWeather, 5000); });

  ipcMain.on('set-language', (event, lang) => {
      if (lang !== 'tr' && lang !== 'en') return;
      settings.lang = lang; saveSettings();
      updateTrayMenu();
      fetchWeather();
  });

  ipcMain.on('set-display', (event, id) => {
      if (!screen.getAllDisplays().some(d => d.id === id)) return;
      settings.displayId = id; saveSettings();
      positionWindow();
      send('displays-changed', getDisplayList());
  });

  // === WINDOWS İLE OTOMATİK BAŞLATMA (AUTOSTART) ===
  ipcMain.on('set-autostart', async (event, enable) => {
      const enabled = await setAutostart(Boolean(enable));
      // Kullanıcı Windows ayarlarından kapattıysa uygulama yeniden açamaz; arayüz bunu belirtir
      send('autostart-changed', enabled, Boolean(enable) && !enabled);
      updateTrayMenu();
  });

  ipcMain.handle('get-autostart', () => getAutostart());

  // === GEÇİCİ DEPO (DROPZONE) IPC KOMUTLARI ===
  ipcMain.on('start-file-drag', async (event, filePath) => {
      if (!filePath || !fs.existsSync(filePath)) return;
      try {
          const icon = await app.getFileIcon(filePath, { size: 'normal' });
          event.sender.startDrag({
              file: filePath,
              icon: icon
          });
      } catch (err) {
          const fallbackIcon = nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAAXNSR0IArs4c6QAAABdJREFUOE9jZKAQMFKon2HUAIbRMAAAEAAAEW6fK5kAAAAASUVORK5CYII=');
          try {
              event.sender.startDrag({ file: filePath, icon: fallbackIcon });
          } catch (e) {}
      }
      // startDrag sürükleme bitince döner; arayüz bundan sonra gelen dosyaları yeniden "dışarıdan" sayar
      send('file-drag-ended');
  });

  ipcMain.on('show-in-folder', (event, filePath) => {
      if (filePath && fs.existsSync(filePath)) {
          shell.showItemInFolder(filePath);
      }
  });

  ipcMain.on('open-dropped-file', (event, filePath) => {
      if (filePath && fs.existsSync(filePath)) {
          shell.openPath(filePath);
      }
  });

  // === UYGULAMA KISAYOLLARI ===
  // Hedef bir web adresi, bilgisayardaki bir dosya/uygulama ya da "spotify:" gibi bir protokol olabilir
  ipcMain.on('open-shortcut', (event, target) => {
      if (typeof target !== 'string' || !target.trim()) return;
      target = target.trim();
      if (/^https?:\/\//i.test(target)) shell.openExternal(target);
      else if (fs.existsSync(target)) shell.openPath(target);
      else if (/^[a-z][a-z0-9+.-]+:/i.test(target) && !/^(file|javascript|data|vbscript):/i.test(target)) shell.openExternal(target).catch(() => {});
  });

  ipcMain.handle('get-file-icon', async (event, filePath) => {
      try {
          if (!filePath || !fs.existsSync(filePath)) return null;
          return (await app.getFileIcon(filePath, { size: 'normal' })).toDataURL();
      } catch (e) {
          return null;
      }
  });

  // === EKRAN GÖRÜNTÜSÜ ===
  // Adanın bulunduğu ekranı tam çözünürlükte yakalar, Resimler klasörüne kaydeder ve panoya kopyalar.
  // Çekim sırasında ada görünmez yapılır ki görüntüye girmesin.
  let screenshotBusy = false;
  ipcMain.on('take-screenshot', async () => {
      if (screenshotBusy) return;
      screenshotBusy = true;
      const display = getTargetDisplay();
      win.setOpacity(0);
      try {
          await wait(250);
          const size = { width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) };
          const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
          const source = sources.find(s => s.display_id === String(display.id)) || sources[0];
          if (!source || source.thumbnail.isEmpty()) throw new Error('no source');

          const png = source.thumbnail.toPNG();
          const now = new Date();
          const pad = (n) => String(n).padStart(2, '0');
          const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
          const name = `DynamicIsland_${stamp}.png`;
          const filePath = path.join(app.getPath('pictures'), name);
          fs.writeFileSync(filePath, png);
          try { await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]); } catch (e) {}
          send('screenshot-saved', { name, path: filePath });
      } catch (e) {
          send('screenshot-failed');
      } finally {
          win.setOpacity(1);
          screenshotBusy = false;
      }
  });

  // === PANO GEÇMİŞİ ===
  // Yalnızca bellekte tutulur (diske yazılmaz). Parola yöneticilerinin "izlenmesin" veya
  // "geçmişe eklenmesin" diye işaretlediği kopyalar kaydedilmez.
  let clipboardEnabled = true;
  let clipboardHistory = [];
  let lastClip = null;
  const rawFormat = (f) => `electron application/osclipboard;format="${f}"`;

  async function isPrivateClip() {
      try {
          if (await clipboard.has(rawFormat('ExcludeClipboardContentFromMonitorProcessing'))) return true;
          if (await clipboard.has(rawFormat('CanIncludeInClipboardHistory'))) {
              const [item] = await clipboard.read();
              const blob = await item.getType(rawFormat('CanIncludeInClipboardHistory'));
              const buf = Buffer.from(await blob.arrayBuffer());
              if (buf.length >= 4 && buf.readUInt32LE(0) === 0) return true;
          }
      } catch (e) { return null; }   // okunamadı: kaydetme, sonraki turda yeniden dene
      return false;
  }

  const MAX_CLIP_LENGTH = 200000;   // daha uzun metinler geçmişe alınmaz (yarım kopya saklanmaz)
  function startClipboardWatcher() {
      let busy = false;
      setInterval(async () => {
          if (busy || !clipboardEnabled) return;
          busy = true;
          try {
              const text = await clipboard.readText();
              if (lastClip === null) { lastClip = text; return; }
              if (!text || text === lastClip) return;
              const isPrivate = await isPrivateClip();
              // İşaretler okunurken pano değiştiyse metin ile işaret eşleşmeyebilir; sonraki turda yeniden bakılır
              if (isPrivate === null || await clipboard.readText() !== text) return;
              lastClip = text;
              if (isPrivate || !text.trim() || text.length > MAX_CLIP_LENGTH || !clipboardEnabled) return;
              clipboardHistory = [text, ...clipboardHistory.filter(t => t !== text)].slice(0, 20);
              send('clipboard-history', clipboardHistory);
          } catch (e) {
          } finally {
              busy = false;
          }
      }, 1000);
  }

  ipcMain.handle('get-clipboard-history', () => clipboardHistory);

  ipcMain.on('clipboard-copy', async (event, text) => {
      if (typeof text !== 'string') return;
      lastClip = text;
      try { await clipboard.writeText(text); } catch (e) {}
      if (!clipboardEnabled) return;
      clipboardHistory = [text, ...clipboardHistory.filter(t => t !== text)].slice(0, 20);
      send('clipboard-history', clipboardHistory);
  });

  ipcMain.on('clipboard-remove', (event, text) => {
      clipboardHistory = clipboardHistory.filter(t => t !== text);
      send('clipboard-history', clipboardHistory);
  });

  ipcMain.on('clipboard-clear', () => {
      clipboardHistory = [];
      send('clipboard-history', clipboardHistory);
  });

  ipcMain.on('set-clipboard-enabled', (event, enabled) => {
      clipboardEnabled = Boolean(enabled);
      if (!clipboardEnabled) { clipboardHistory = []; lastClip = null; send('clipboard-history', clipboardHistory); }
  });

  // Ses ayarı, medya ve hızlı geçiş komutları, zaten çalışan izleyici süreçlerinin stdin'ine yazılır
  ipcMain.on('set-volume', (event, val) => {
      const vol = Math.round(Number(val));
      if (Number.isFinite(vol)) sendToProcess(helperProcess, `vol ${vol}`);
  });

  ipcMain.on('media-control', (event, action) => {
    if (['play-pause', 'next', 'prev'].includes(action)) sendToProcess(helperProcess, action);
  });

  ipcMain.on('media-seek', (event, seconds) => {
    const sec = Number(seconds);
    if (Number.isFinite(sec) && sec >= 0) sendToProcess(helperProcess, `seek ${sec.toFixed(1)}`);
  });

  // Bildirimi gönderen uygulamayı açar (uygulama kimliğini yardımcı süreç bildirim numarasından bulur)
  ipcMain.on('open-notification', (event, id) => {
    if (Number.isInteger(id) && id >= 0) sendToProcess(helperProcess, `notif-open ${id}`);
  });

  // Ses çıkışını değiştirir; yalnızca yardımcı sürecin bildirdiği cihazlar kabul edilir
  let lastOutputs = [];
  ipcMain.on('set-output', (event, id) => {
    if (lastOutputs.some(o => o.id === id)) sendToProcess(helperProcess, `output ${id}`);
  });

  ipcMain.on('quick-toggle', (event, name, on) => {
    const state = on ? 'On' : 'Off';
    if (name === 'wifi') sendToProcess(helperProcess, `radio WiFi ${state}`);
    else if (name === 'bt') sendToProcess(helperProcess, `radio Bluetooth ${state}`);
    else if (name === 'mute') sendToProcess(helperProcess, `mute ${on ? 1 : 0}`);
    else if (name === 'mic') sendToProcess(helperProcess, `micmute ${on ? 1 : 0}`);
    // Düğme hemen değişir; Windows değişikliği reddettiyse gerçek durum yeniden gönderilip düzeltilir
    clearTimeout(toggleResync);
    toggleResync = setTimeout(() => {
      lastRadios = ''; lastAudioStatus = '';
      if (lastSysState) processSystemState(lastSysState);
    }, 2500);
  });

  // Hava durumu 30 dakikada bir yenilenir; bağlantı yoksa 2 dakika sonra tekrar denenir
  let toggleResync;
  let weatherRetry;
  function fetchWeather() {
    clearTimeout(weatherRetry);
    const retry = () => { clearTimeout(weatherRetry); weatherRetry = setTimeout(fetchWeather, 120000); };
    const req = https.get(`https://wttr.in/?format=%t+%C&lang=${getLang()}`, (res) => {
      res.setEncoding('utf8');
      let data = ''; res.on('data', chunk => data += chunk);
      res.on('end', () => {
        const text = data.trim();
        if (res.statusCode === 200 && text && text.length < 60 && /°/.test(text)) send('weather-data', text);
        else retry();
      });
    });
    req.on('error', retry); req.setTimeout(5000, () => { req.destroy(); });
  }
  setInterval(fetchWeather, 1800000); setTimeout(fetchWeather, 3000);

  let lastMediaName;
  let lastRadios = '';
  let helperRestartDelay = 5000;
  let lastNotifAccess = '';

  // Yardımcı süreci başlatır ve satır satır gelen JSON mesajlarını ilgili işleyiciye yönlendirir.
  // Süreç kapanırsa 5 sn'den başlayıp 60 sn'ye kadar artan aralıklarla yeniden başlatılır.
  function startHelper() {
    const startedAt = Date.now();
    const scheduleRestart = () => {
        if (Date.now() - startedAt > 60000) helperRestartDelay = 5000;   // uzun süre sorunsuz çalıştıysa baştan başla
        setTimeout(startHelper, helperRestartDelay);
        helperRestartDelay = restartDelay(helperRestartDelay);
    };
    try { helperProcess = spawn(helperPath, [], { windowsHide: true }); }
    catch (error) { log('Yardımcı başlatılamadı:', error); scheduleRestart(); return; }
    helperProcess.on('error', (error) => log('Yardımcı başlatılamadı:', error));
    // Tam ekran kontrolü yalnızca adanın bulunduğu monitörde yapılsın
    sendToProcess(helperProcess, `hwnd ${getIslandHwnd()}`);

    let buffer = '';
    helperProcess.stdout.setEncoding('utf8');   // iki parçaya bölünen Türkçe harfler bozulmasın
    helperProcess.stdout.on('data', (data) => {
        buffer += data;
        let newline;
        while ((newline = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, newline).trim();
            buffer = buffer.slice(newline + 1);
            if (!line) continue;
            let message;
            try { message = JSON.parse(line); } catch (e) { continue; }
            if (message.t === 'winrt') processWinrtOutput(message);
            else if (message.t === 'sys') processSystemState(message);
            else if (message.t === 'bright') processBrightness(message.v);
            else if (message.t === 'device') processDeviceConnected(message.kind, message.name);
            else if (message.t === 'outputs') { lastOutputs = message.list || []; send('audio-outputs', lastOutputs); }
        }
    });
    helperProcess.on('close', (code) => {
        if (isQuitting) return;
        log('Yardımcı süreç kapandı, kod:', code, '- yeniden başlatılacak:', helperRestartDelay, 'ms');
        scheduleRestart();
    });
  }

  // Medya, radyo ve bildirim durumu (saniyede bir)
  function processWinrtOutput(data) {
      if (!win || win.isDestroyed()) return;

      processMediaInfo(data.media);

      const radios = JSON.stringify(data.radios || {});
      if (radios !== lastRadios) { lastRadios = radios; send('radio-status', data.radios || {}); }

      if (data.notifAccess && data.notifAccess !== lastNotifAccess) { lastNotifAccess = data.notifAccess; send('notif-access', data.notifAccess); }
      // Windows'ta "Rahatsız Etmeyin" / odak modu açıksa (Unrestricted dışı) bildirimler adada da gösterilmez
      if (data.notifMode && data.notifMode !== 'Unrestricted') return;
      (data.notifs || []).forEach(n => send('notification', { id: n.id, canOpen: Boolean(n.canOpen), app: n.app || '', title: n.title || '', body: n.body || '' }));
  }

  // Medya yoksa renderer'a başlık olarak null gönderilir; metni renderer kendi dilinde gösterir
  // Son gönderilen kapak saklanır (arayüz yeniden yüklenirse aynı parça için geri gönderilir)
  let lastCoverSent = null;
  let pendingCoverRestore = null;
  function sendCover(cover) {
      lastCoverSent = cover;
      send('media-cover', cover);
  }

  let emptyMediaCount = 0;
  function processMediaInfo(info) {
      if (!info || !info.title) {
          // Oturum parça değişirken bir anlığına kaybolabilir; iki kez üst üste boş gelmeden temizlenmez
          if (++emptyMediaCount < 2 && lastMediaName) return;
          if (lastMediaName !== null) {
              lastMediaName = null;
              send('media-title', null);
              sendCover(null);
          }
          pendingCoverRestore = null;
          send('media-state', { playing: false, position: 0, duration: 0 });
          return;
      }

      emptyMediaCount = 0;
      const name = info.artist ? `${info.artist} - ${info.title}` : info.title;
      if (name !== lastMediaName) {
          lastMediaName = name;
          send('media-title', name, { title: info.title, artist: info.artist || '' });
          if (!info.thumb) sendCover(pendingCoverRestore);
      }
      pendingCoverRestore = null;
      if (info.thumb === 'none') fetchItunesCover(name);
      else if (info.thumb) sendCover(info.thumb);

      send('media-state', { playing: info.playing, position: info.position, duration: info.duration });
  }

  function fetchItunesCover(name) {
      const query = encodeURIComponent(name.replace(/ - /g, ' '));
      const req = https.get(`https://itunes.apple.com/search?term=${query}&limit=1&entity=song`, (res) => {
          res.setEncoding('utf8');
          let data = ''; res.on('data', chunk => data += chunk);
          res.on('end', () => {
              if (name !== lastMediaName) return;
              try {
                  const json = JSON.parse(data);
                  if (json.results && json.results.length > 0) {
                      let cover = json.results[0].artworkUrl100.replace('100x100bb', '400x400bb');
                      sendCover(cover);
                  } else { sendCover(null); }
              } catch (e) { sendCover(null); }
          });
      });
      req.on('error', () => { if (name === lastMediaName) sendCover(null); });
      req.setTimeout(5000, () => { req.destroy(); });
  }

  // === İNDİRMELER KLASÖRÜ İZLEYİCİSİ ===
  // Tarayıcılar indirirken geçici uzantı kullanır (.crdownload, .part...). Dosya son adını alıp
  // boyutu sıfırdan büyük olduğunda ve yanında geçici dosyası kalmadığında indirme tamamlanmış sayılır.
  function startDownloadsWatcher() {
    let dir;
    // Klasör yoksa ya da izleme koparsa (taşındı, sürücüsü çıkarıldı) dakikada bir yeniden denenir
    let retried = false;
    const retryLater = () => { if (!retried) { retried = true; setTimeout(startDownloadsWatcher, 60000); } };
    try { dir = app.getPath('downloads'); } catch (e) { retryLater(); return; }
    if (!dir || !fs.existsSync(dir)) { retryLater(); return; }

    const tempExt = /\.(crdownload|part|partial|tmp|download|opdownload)$/i;
    const timers = new Map();
    const reported = new Set();
    let lastTempEvent = 0;   // son geçici indirme dosyası hareketi

    // Süren indirmeler: tarayıcının geçici dosyası büyüdükçe boyut ve hız arayüze bildirilir.
    // Toplam boyut bu dosyadan bilinemediği için yüzde gösterilmez. Büyümeyen (duraklatılmış) indirme listeden çıkar.
    const activeExt = /\.(crdownload|part|partial|opdownload)$/i;
    const active = new Map();
    let pollTimer = null;
    let lastSentCount = 0;

    // Chrome/Edge asıl adı bitene kadar gizleyebilir ("Onaylanmadı 123456.crdownload"); Firefox rastgele ad kullanır
    const downloadName = (filename) => (/\.part$/i.test(filename) || /^\D+ \d{4,}\.\w+$/.test(filename)) ? '' : filename.replace(activeExt, '');

    const trackDownload = (filename) => {
      if (!active.has(filename)) active.set(filename, { size: null, time: 0, speed: 0, grewAt: 0, addedAt: Date.now() });
      if (!pollTimer) pollTimer = setTimeout(pollDownloads, 500);
    };

    async function pollDownloads() {
      const now = Date.now();
      for (const [filename, d] of active) {
        let size;
        try { size = (await fs.promises.stat(path.join(dir, filename))).size; } catch (e) { active.delete(filename); continue; }
        if (d.size !== null && size > d.size) {
          const speed = (size - d.size) / Math.max(0.2, (now - d.time) / 1000);
          d.speed = d.speed ? d.speed * 0.6 + speed * 0.4 : speed;
          d.grewAt = now;
        }
        d.size = size; d.time = now;
      }
      const running = [...active].filter(([, d]) => now - d.grewAt < 8000)
        .map(([filename, d]) => ({ id: filename, name: downloadName(filename), received: d.size, speed: Math.round(d.speed) }));
      if (running.length || lastSentCount) send('download-progress', running);
      lastSentCount = running.length;
      // Yeni ya da süren indirme varken saniyede bir, yalnızca duraklatılmışlar kaldıysa daha seyrek bakılır
      const lively = running.length || [...active.values()].some(d => now - d.addedAt < 10000);
      pollTimer = active.size ? setTimeout(pollDownloads, lively ? 1000 : 3000) : null;
    }

    fs.readdir(dir, (err, names) => { if (!err) names.filter(n => activeExt.test(n)).forEach(trackDownload); });

    const check = (filename) => {
      const full = path.join(dir, filename);
      fs.stat(full, (err, st) => {
        if (err) { reported.delete(full); return; }   // silindi: aynı adla yeniden inerse bildirilsin
        if (!st.isFile() || st.size === 0) return;
        if (['.crdownload', '.part', '.download'].some(ext => fs.existsSync(full + ext))) return;
        // Yeni oluşmuş ya da az önce geçici dosyadan dönüşmüş olmalı; klasördeki eski bir belgeyi kaydetmek indirme sayılmaz
        if (Date.now() - st.birthtimeMs > 120000 && Date.now() - lastTempEvent > 10000) return;
        if (reported.has(full)) return;
        reported.add(full);
        send('download-complete', { name: filename, path: full });
      });
    };

    try {
      const watcher = fs.watch(dir, (eventType, filename) => {
        if (filename && tempExt.test(filename)) lastTempEvent = Date.now();
        if (filename && activeExt.test(filename)) trackDownload(filename);
        if (!filename || tempExt.test(filename) || filename.startsWith('.') || filename.startsWith('~$') || filename.toLowerCase() === 'desktop.ini') return;
        clearTimeout(timers.get(filename));
        timers.set(filename, setTimeout(() => { timers.delete(filename); check(filename); }, 1500));
      });
      watcher.on('error', (error) => { log('İndirmeler izlenemiyor:', error); try { watcher.close(); } catch (e) {} retryLater(); });
    } catch (e) { retryLater(); }
  }

  let lastBrightness = -1;
  let lastVol = -1;
  let lastMuted = null;
  let lastAudioStatus = '';
  let lastPrivacy = '';
  let lastBattery = null;

  // Sistem durumu (yalnızca değiştiğinde gelir): tam ekran, ses, hoparlör/mikrofon sessiz, kamera/mikrofon kullanımı
  let lastSysState = null;
  function processSystemState(state) {
      if (!win || win.isDestroyed()) return;
      lastSysState = state;

      const privacy = JSON.stringify({ micActive: state.mic, camActive: state.cam });
      if (privacy !== lastPrivacy) { lastPrivacy = privacy; send('privacy-status', { micActive: Boolean(state.mic), camActive: Boolean(state.cam) }); }

      const audioStatus = JSON.stringify({ muted: state.muted, micMuted: state.micMuted });
      if (audioStatus !== lastAudioStatus) { lastAudioStatus = audioStatus; send('audio-status', { muted: state.muted, micMuted: state.micMuted }); }
      if (typeof state.battery === 'boolean' && state.battery !== lastBattery) { lastBattery = state.battery; send('battery-present', state.battery); }

      // Adanın olduğu monitörde tam ekran bir uygulama varsa (oyun, video, sunum) ada gizlenir
      fullscreenActive = Boolean(state.fs);
      if (!fullscreenActive) fullscreenPeek = false;
      const shouldShow = (!state.fs || fullscreenPeek) && !userHidden;
      if (!shouldShow && win.isVisible()) {
          win.hide();
      } else if (shouldShow && !win.isVisible()) {
          win.showInactive();
          win.setAlwaysOnTop(true, 'screen-saver');
      }

      const vol = Number(state.vol);
      if (Number.isFinite(vol) && vol !== -1) {
          if (lastVol === -1) { lastVol = vol; lastMuted = state.muted; send('sync-volume-slider', vol); }
          else if (vol !== lastVol || state.muted !== lastMuted) {
              lastVol = vol; lastMuted = state.muted;
              send('osd-update', { type: 'volume', value: vol, muted: Boolean(state.muted) });
              send('sync-volume-slider', vol);
          }
      }
  }

  // Yeni bağlanan cihaz. Windows adları genelde "Kulaklık (WH-1000XM4)" biçimindedir; parantez içindeki model adı
  // daha anlamlı olduğundan o gösterilir. Aynı cihazın hoparlör ve mikrofonu art arda gelirse tek bildirim gösterilir.
  const recentDevices = new Map();
  function processDeviceConnected(kind, rawName) {
      const name = String(rawName || '');
      const open = name.indexOf('('), close = name.lastIndexOf(')');
      const label = (open >= 0 && close > open ? name.slice(open + 1, close) : name).trim() || name.trim();
      if (!label) return;
      const now = Date.now();
      if (now - (recentDevices.get(label) || 0) < 5000) return;
      recentDevices.set(label, now);
      send('device-connected', { kind, name: label });
  }

  // Parlaklık; ilk değer yalnızca başlangıç noktasıdır, sonraki değişiklikler göstergede görünür
  function processBrightness(value) {
      const brightness = Number(value);
      if (!Number.isFinite(brightness)) return;
      if (lastBrightness === -1) { lastBrightness = brightness; return; }
      if (brightness !== lastBrightness) {
          lastBrightness = brightness;
          send('osd-update', { type: 'brightness', value: brightness, muted: false });
      }
  }

  // Fare adanın (veya ayarlar panelinin) üstündeyken pencere tıklanabilir olur, değilse tıklamalar alttaki pencereye geçer
  // İmleç adaya yakınken 25 ms'de bir, uzaktayken 100 ms'de bir kontrol edilir (boşta işlemci tasarrufu)
  let wasInBox = false;
  (function trackCursor() {
    let nextCheck = 100;
    try {
        if (win && !win.isDestroyed() && win.isVisible()) {
            const cursor = screen.getCursorScreenPoint();
            const bounds = win.getBounds();
            const rx = cursor.x - bounds.x, ry = cursor.y - bounds.y;
            const inBox = isPointInHitbox(rx, ry, hitbox);
            const near = rx > -150 && rx < bounds.width + 150 && ry > -150 && ry < bounds.height + 150;
            if (inBox || near) nextCheck = 25;

            if (inBox && !wasInBox) {
                wasInBox = true;
                win.setIgnoreMouseEvents(false);
                win.webContents.send('mouse-entered');
            } else if (!inBox && wasInBox) {
                wasInBox = false;
                win.setIgnoreMouseEvents(true, { forward: true });
                win.webContents.send('mouse-left');
            }
        }
    } catch(e) {}
    setTimeout(trackCursor, nextCheck);
  })();

  // Arayüz yeniden yüklenirse (çökme sonrası) son bilinen durum tekrar gönderilir;
  // yardımcı süreç sistem durumunu yalnızca değişince bildirdiği için bu gereklidir.
  // İlk yükleme bitmeden çökme olduysa (resyncOnLoad) sonraki yükleme de yeniden yükleme sayılır.
  let loadedOnce = false;
  win.webContents.on('did-finish-load', () => {
      const isReload = loadedOnce || resyncOnLoad;
      loadedOnce = true;
      resyncOnLoad = false;
      if (!isReload) return;
      log('Arayüz yeniden yüklendi, durum yeniden gönderiliyor');
      lastPrivacy = ''; lastAudioStatus = ''; lastRadios = ''; lastNotifAccess = ''; lastBattery = null;
      pendingCoverRestore = lastCoverSent;
      lastMediaName = undefined;
      if (lastSysState) { lastVol = -1; processSystemState(lastSysState); }
      if (panelShortcut) send('panel-shortcut', panelShortcut);
      send('audio-outputs', lastOutputs);
      fetchWeather();
  });
}

// === SİSTEM TEPSİSİ (TRAY) ===
function createTray() {
  if (tray) return;
  // assets/tray.png yanındaki @1.5x / @2x sürümleri, yüksek DPI ekranlarda otomatik seçilir
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png')));
  tray.setToolTip(`DynamicIsland ${app.getVersion()}`);
  tray.on('click', () => setUserHidden(!userHidden));
  updateTrayMenu();
}

async function updateTrayMenu() {
  if (!tray) return;
  const text = TRAY_TEXT[getLang()];
  const autostart = await getAutostart();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `DynamicIsland ${app.getVersion()}`, enabled: false },
    { type: 'separator' },
    { label: text.open, click: () => { setUserHidden(false); summonPanel(true); } },
    { label: text.hide, type: 'checkbox', checked: userHidden, click: (item) => setUserHidden(item.checked) },
    { label: text.autostart, type: 'checkbox', checked: autostart, click: async (item) => {
        const enabled = await setAutostart(item.checked);
        send('autostart-changed', enabled, item.checked && !enabled);
        updateTrayMenu();
    } },
    { label: text.tour, click: () => { setUserHidden(false); send('show-onboarding'); } },
    { type: 'separator' },
    { label: text.quit, click: () => app.quit() }
  ]));
}

// Kısayol / tepsi menüsü: paneli açar. Tam ekranda gizli olan ada önce geçici olarak gösterilir.
// openOnly: "Paneli Aç" açık paneli kapatmaz; kısayol ise açar/kapatır.
function summonPanel(openOnly = false) {
  if (!win || win.isDestroyed()) return;
  if (fullscreenActive && !win.isVisible()) {
    fullscreenPeek = true;
    win.showInactive();
    win.setAlwaysOnTop(true, 'screen-saver');
  }
  send('toggle-panel-shortcut', openOnly);
}

function setUserHidden(hidden) {
  userHidden = hidden;
  if (win && !win.isDestroyed()) {
    if (hidden) win.hide();
    else if (fullscreenActive && !fullscreenPeek) return updateTrayMenu();
    else { win.showInactive(); win.setAlwaysOnTop(true, 'screen-saver'); }
  }
  updateTrayMenu();
}

app.on('second-instance', () => setUserHidden(false));

// Çıkarken yardımcı süreci de kapat
app.on('before-quit', () => {
  isQuitting = true;
  try { if (helperProcess) helperProcess.kill(); } catch (e) {}
});

app.on('will-quit', () => { try { globalShortcut.unregisterAll(); } catch (e) {} });

app.whenReady().then(() => { if (gotLock) createWindow(); })
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
