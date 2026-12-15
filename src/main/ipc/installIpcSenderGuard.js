import { app, ipcMain } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import logger from '../utils/logger.js';
import { installIpcSenderGuard } from './ipcSenderGuard.js';

// DESK-04: imported first by index.js so the guard is in place before any service
// registers an IPC handler. This module is bundled into out/main/index.js, so the
// renderer lives at ../renderer/index.html relative to the bundle, as in window.js.
installIpcSenderGuard(ipcMain, {
  isDev: !app.isPackaged,
  rendererDevUrl: process.env.ELECTRON_RENDERER_URL,
  rendererFile: path.join(path.dirname(fileURLToPath(import.meta.url)), '../renderer/index.html'),
}, (channel, url) => logger.warn(`IPC rechazado: ${channel} desde ${url || 'origen desconocido'}`));
