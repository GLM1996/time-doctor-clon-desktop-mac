import { app, BrowserWindow, screen } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { activeWindow } from 'get-windows';
import logger from '../utils/logger.js';
import { getMainWindow } from '../window.js';

const directory = path.dirname(fileURLToPath(import.meta.url));
let alert;

export function isInactivityWarningPending() {
  return alert?.state.phase === 'warning';
}

export async function captureVisibleInactivityWarning(sender, capture) {
  const current = alert;
  const isVisible = () => alert === current && current?.loaded &&
    current.state.phase === 'warning' && current.window?.webContents === sender &&
    !current.window.isDestroyed() && current.window.isVisible();
  if (!isVisible() || current.captureRequested) return { success: false };
  current.captureRequested = true;
  current.captureTimer = setTimeout(async () => {
    current.captureTimer = null;
    if (!isVisible()) return;
    try {
      await capture(isVisible);
    } catch (error) {
      logger.warn('No se pudo guardar la captura del aviso de inactividad: ' + error.message);
    }
  }, 30000);
  return { success: true };
}

export function dismissInactivityAlert() {
  const previous = alert;
  alert = null;
  if (previous?.captureTimer) clearTimeout(previous.captureTimer);
  previous?.window?.destroy();
}

export function clearInactivityWarning() {
  if (alert?.state.phase === 'warning') dismissInactivityAlert();
}

export async function dismissInactivityNotice(stopSession) {
  if (alert?.state.phase === 'warning') {
    const current = alert;
    try {
      await stopSession();
      if (alert === current) dismissInactivityAlert();
      return { success: true };
    } catch (error) {
      return { success: false, message: error.message || 'No se pudo detener la jornada.' };
    }
  }
  if (alert?.state.phase !== 'closed') return { success: false };
  dismissInactivityAlert();
  return { success: true };
}

export function updateInactivityWarning(seconds, options) {
  if (alert?.state.phase === 'warning') {
    publish(alert, { phase: 'warning', seconds });
  } else {
    openAlert({ phase: 'warning', seconds }, options);
  }
}

export function beginInactivityClosure(options) {
  return alert ? publish(alert, { phase: 'closing' }) : openAlert({ phase: 'closing' }, options);
}

export function finishInactivityClosure(current, workSelection) {
  if (current && alert === current) publish(current, { phase: 'closed', workSelection });
}

export function cancelInactivityClosure(current) {
  if (current && alert === current) dismissInactivityAlert();
}

function publish(current, state) {
  if (state.phase !== 'warning' && current.captureTimer) {
    clearTimeout(current.captureTimer);
    current.captureTimer = null;
  }
  current.state = state;
  if (current.loaded) current.window.webContents.send('event:inactivity-alert', state);
  return current;
}

function openAlert(state, options) {
  dismissInactivityAlert();
  const current = { state };
  alert = current;
  void showAlert(current, options).catch(error => {
    if (alert === current) dismissInactivityAlert();
    logger.warn('No se pudo mostrar el aviso de inactividad: ' + error.message);
  });
  return current;
}

async function showAlert(current, options) {
  const cursor = screen.getCursorScreenPoint();
  let displayId = screen.getDisplayNearestPoint(cursor)?.id;
  try {
    const foreground = await activeWindow(options);
    const bounds = foreground?.bounds;
    if (bounds?.width > 0 && bounds.height > 0 &&
        [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) {
      const rect = process.platform === 'win32' ? screen.screenToDipRect(null, bounds) : bounds;
      displayId = screen.getDisplayMatching(rect).id;
    }
  } catch (error) {
    logger.debug('Se usará la pantalla del cursor para el aviso: ' + error.message);
  }
  if (alert !== current) return;

  const getBounds = () => {
    const { workArea } = screen.getAllDisplays().find(display => display.id === displayId)
      ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
      ?? screen.getPrimaryDisplay();
    const width = Math.min(400, workArea.width);
    const height = Math.min(218, workArea.height);
    return {
      width, height,
      x: workArea.x + Math.round((workArea.width - width) / 2),
      y: workArea.y + Math.round((workArea.height - height) / 2),
    };
  };

  const window = new BrowserWindow({
    ...getBounds(),
    title: 'LogYourTime · Aviso de inactividad',
    show: false, frame: false, resizable: false, minimizable: false,
    closable: false, maximizable: false, fullscreenable: false, skipTaskbar: true,
    backgroundColor: '#22241f',
    webPreferences: {
      preload: path.join(directory, '../preload/preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  current.window = window;
  window.setAlwaysOnTop(true, 'screen-saver');
  if (process.platform === 'darwin') {
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }
  const reposition = () => window.setBounds(getBounds());
  screen.on('display-removed', reposition);
  screen.on('display-metrics-changed', reposition);
  window.once('closed', () => {
    if (current.captureTimer) clearTimeout(current.captureTimer);
    screen.removeListener('display-removed', reposition);
    screen.removeListener('display-metrics-changed', reposition);
    if (alert === current) alert = null;
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.on('did-finish-load', () => {
    if (alert !== current) return;
    if (!current.loaded) {
      const mainWindow = getMainWindow();
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.showInactive();
        mainWindow.moveTop();
      }
    }
    current.loaded = true;
    publish(current, current.state);
    window.showInactive();
  });

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    const url = new URL(process.env.ELECTRON_RENDERER_URL);
    url.searchParams.set('inactivityAlert', '1');
    await window.loadURL(url.toString());
  } else {
    await window.loadFile(path.join(directory, '../renderer/index.html'), { query: { inactivityAlert: '1' } });
  }
}
