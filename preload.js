// Arayüz (index.html) Node.js'e doğrudan erişemez; yalnızca buradaki izinli kanallar üzerinden
// ana süreçle konuşur. Böylece arayüzdeki olası bir açık bilgisayara erişim anlamına gelmez.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const SEND_CHANNELS = new Set([
  'update-hitbox', 'set-language', 'set-display', 'set-autostart', 'start-file-drag', 'show-in-folder',
  'open-dropped-file', 'open-shortcut', 'take-screenshot', 'clipboard-copy', 'clipboard-remove',
  'clipboard-clear', 'set-clipboard-enabled', 'set-volume', 'media-control', 'media-seek', 'quick-toggle',
  'onboarding-done', 'panel-expanded', 'open-notification', 'set-output'
]);

const INVOKE_CHANNELS = new Set([
  'get-settings', 'get-displays', 'get-autostart', 'get-file-icon', 'get-clipboard-history', 'stat-files'
]);

const RECEIVE_CHANNELS = new Set([
  'weather-data', 'media-title', 'media-cover', 'media-state', 'osd-update', 'sync-volume-slider',
  'privacy-status', 'audio-status', 'radio-status', 'notification', 'notif-access', 'download-complete',
  'displays-changed', 'autostart-changed', 'clipboard-history', 'screenshot-saved', 'screenshot-failed',
  'toggle-panel-shortcut', 'panel-shortcut', 'mouse-entered', 'mouse-left', 'show-onboarding', 'device-connected',
  'download-progress', 'audio-outputs', 'battery-present', 'file-drag-ended'
]);

contextBridge.exposeInMainWorld('island', {
  send: (channel, ...args) => { if (SEND_CHANNELS.has(channel)) ipcRenderer.send(channel, ...args); },
  invoke: (channel, ...args) => INVOKE_CHANNELS.has(channel) ? ipcRenderer.invoke(channel, ...args) : Promise.reject(new Error('blocked channel')),
  on: (channel, callback) => {
    if (RECEIVE_CHANNELS.has(channel)) ipcRenderer.on(channel, (event, ...args) => callback(...args));
  },
  // Sürüklenen / seçilen dosyanın diskteki yolu
  getPathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch (e) { return ''; } },
  // Depodaki dosyaların boyutları (silinmişse null, klasörse -2, şu an ulaşılamıyorsa -1)
  statFiles: (paths) => ipcRenderer.invoke('stat-files', paths)
});
