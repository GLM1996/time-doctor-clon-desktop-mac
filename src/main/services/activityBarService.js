import { app, BrowserWindow, screen } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getMainWindow } from '../window.js';
import { appPreferenceStore, authStore } from './store.js';
import timerService from './timerService.js';
import connectionService from './connectionService.js';
import { ActivityBarController } from './activityBarController.js';
import logger from '../utils/logger.js';

const directory = path.dirname(fileURLToPath(import.meta.url));
function showMain() {
  const window = getMainWindow();
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

const controller = new ActivityBarController({
  preferences: appPreferenceStore,
  authenticated: () => authStore.isAuthenticated(),
  timer: timerService,
  getConnectionStatus: () => connectionService.getStatus(),
  report: (event, data = {}) => logger.info(`Barra de actividad: ${event} ${JSON.stringify(data)}`),
  showMain,
  getArea: (saved) => (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)
    ? screen.getDisplayMatching({
      x: saved.x, y: saved.y, width: saved.width || 440, height: saved.height || 44,
    })
    : screen.getPrimaryDisplay()).workArea,
  notify: (setting) => BrowserWindow.getAllWindows().forEach(window => {
    if (!window.isDestroyed()) window.webContents.send('event:activity-bar-setting', setting);
  }),
  createWindow: (bounds) => {
    const window = new BrowserWindow({
      ...bounds, title: 'LogYourTime · Barra de actividad',
      frame: false, resizable: false, maximizable: false, fullscreenable: false,
      alwaysOnTop: true, skipTaskbar: true, show: false, backgroundColor: '#22241f',
      webPreferences: {
        preload: path.join(directory, '../preload/preload.cjs'),
        contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false,
      },
    });
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    window.webContents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
      if (isMainFrame) logger.error(`Barra de actividad: fallo de carga (${code}): ${description}`);
    });
    window.webContents.on('render-process-gone', (_event, details) => {
      logger.error(`Barra de actividad: renderer terminado (${details.reason}, salida ${details.exitCode})`);
    });
    window.on('hide', () => logger.info('Barra de actividad: evento hide'));
    window.on('minimize', () => logger.info('Barra de actividad: evento minimize'));
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    // This module is bundled into out/main/index.js, alongside the main window module.
    if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
      const url = new URL(process.env.ELECTRON_RENDERER_URL);
      url.searchParams.set('activityBar', '1');
      window.loadURL(url.toString()).catch(error => logger.error(`Barra de actividad: no se pudo abrir: ${error.message}`));
    } else {
      window.loadFile(path.join(directory, '../renderer/index.html'), { query: { activityBar: '1' } })
        .catch(error => logger.error(`Barra de actividad: no se pudo abrir: ${error.message}`));
    }
    return window;
  },
});

let interval;
let unsubscribe;
const reposition = () => controller.reposition();

export default {
  initialize() {
    if (interval) return;
    controller.refresh();
    unsubscribe = timerService.onStatusChange(() => controller.refresh());
    interval = setInterval(() => controller.refresh(), 1000);
    screen.on('display-removed', reposition);
    screen.on('display-metrics-changed', reposition);
  },
  getSetting: () => controller.getSetting(),
  setEnabled: (enabled) => controller.setEnabled(enabled),
  resetAndShow: () => controller.resetAndShow(),
  control: () => controller.control(),
  showMain,
  destroy() {
    clearInterval(interval);
    interval = null;
    unsubscribe?.();
    unsubscribe = null;
    screen.removeListener('display-removed', reposition);
    screen.removeListener('display-metrics-changed', reposition);
    controller.destroy();
  },
};
