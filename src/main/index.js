import './ipc/installIpcSenderGuard.js';
import './services/installNetworkPolicy.js';
import { dismissInactivityAlert } from './services/inactivityAlert.js';
import { app, BrowserWindow, session, Menu } from 'electron';
import { explainMacPermissions } from './services/macPermissionsService.js';
import { createMainWindow } from './window.js';
import { showAuthExpiredWindow } from './authExpiredWindow.js';
import { registerIpcHandlers } from './ipc/handlers.js';
import logger from './utils/logger.js';
import { appPreferenceStore, authStore } from './services/store.js';
import apiClient from './services/apiClient.js';
import timerService from './services/timerService.js';
import trayService from './services/trayService.js';
import activityBarService from './services/activityBarService.js';
import connectionService from './services/connectionService.js';
import screenshotService from './services/screenshotService.js';
import captureRealtimeService from './services/captureRealtimeService.js';
import crashReporterService from './services/crashReporterService.js';
import configService from './services/configService.js';
import { IPC_CHANNELS } from './ipc/channels.js';
import { settleWithTimeout } from './services/shutdownPolicy.js';
import autoUpdateService from './services/autoUpdateService.js'; // 👇 NUEVO
import activityService from './services/activityService.js';
import browserDomainBridge from './services/browserDomainBridge.js';
import windowsBrowserUrlService from './services/windowsBrowserUrlService.js';
import windowsStartupService from './services/windowsStartupService.js';

import path from 'node:path';
import secureLocalStorage from './services/secureLocalStorage.js';

const gotTheLock = app.requestSingleInstanceLock();

process.on('uncaughtException', (error) => {
  logger.error(`Error no controlado: ${error.stack || error.message}`);
  crashReporterService.capture({ eventType: 'uncaughtException', message: error.message, stack: error.stack, processType: 'main', severity: 'fatal' });
});

process.on('unhandledRejection', (reason) => {
  logger.error(
    `Promesa rechazada sin controlar: ${
      reason instanceof Error ? reason.stack || reason.message : String(reason)
    }`,
  );
  crashReporterService.capture({ eventType: 'unhandledRejection', message: reason instanceof Error ? reason.message : String(reason), stack: reason instanceof Error ? reason.stack : null, processType: 'main', severity: 'error' });
});

if (!gotTheLock) {
  app.quit();
} else {
  let mainWindow = null;
  let isQuitting = false;
  let unsubscribeNativeBrowserCollector = null;

  const requestQuit = async () => {
    if (isQuitting) return;
    isQuitting = true;

    const forcedExitTimer = setTimeout(() => app.exit(0), 2000);
    forcedExitTimer.unref?.();
    try { timerService.prepareForShutdown(); }
    catch (error) { logger.warn('No se pudo guardar el último avance al salir: ' + error.message); }

    app.quit();
  };

  const createWindow = () =>
    createMainWindow({
      shouldQuit: () => isQuitting,
      onCloseToTray: () => trayService.notifyCloseToTray(),
    });

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    crashReporterService.start();
    try {
      // DESK-04: one-time migration of plaintext offline queues; afterwards plaintext is rejected.
      const userData = app.getPath('userData');
      secureLocalStorage.completeLegacyMigration(['activity-queue.json', 'pending-sessions.json',
        'session-events.json', 'screenshot-queue.json'].map(name => path.join(userData, name)));
    } catch (error) {
      logger.warn(`Migración de almacenamiento local pendiente: ${error.message}`);
    }
    windowsStartupService.setEnabled(appPreferenceStore.getStartWithWindows());
    if (app.isPackaged) {
      session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
        callback({
          responseHeaders: {
            ...details.responseHeaders,
            'Content-Security-Policy': [
              "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
            ],
          },
        });
      });
    }

    if (process.platform === 'darwin') {
      Menu.setApplicationMenu(Menu.buildFromTemplate([
        { role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
      ]));
    }

    logger.info('🚀 Electron listo');
    // safeStorage is available after Electron is ready. Keep pending events intact on failure.
    timerService.initializeSessionJournal();
    logger.info(`📝 Ambiente: ${process.env.NODE_ENV || 'development'}`);

    browserDomainBridge.start({
      onDomain: (message) => activityService.updateBrowserDomain(message),
    });
    unsubscribeNativeBrowserCollector = timerService.onStatusChange((status) => {
      if (status.isRunning) {
        windowsBrowserUrlService.start({
          onDomain: (message) => activityService.updateNativeBrowserDomain(message),
        });
      } else {
        windowsBrowserUrlService.stop();
      }
    });

    // Restaurar token del store al iniciar
    const savedToken = authStore.getToken();
    if (savedToken) {
      apiClient.setToken(savedToken);
      crashReporterService.flush().catch(() => {});
      logger.info('🔑 Token restaurado desde el almacenamiento');
    }

    // 👇 Auto-update: solo en producción
    captureRealtimeService.start();
    if (app.isPackaged && import.meta.env.VITE_MAC_TEST_BUILD !== 'true') {
      autoUpdateService.setBeforeInstallHandler(async () => {
        if (timerService.getStatus().isRunning) {
          try {
            await settleWithTimeout(
              timerService.stop('system'),
              5000,
              'Tiempo de espera agotado preparando la actualización.',
            );
          } catch (error) {
            logger.warn(`El cierre remoto se sincronizará después: ${error.message}`);
            timerService.prepareForShutdown();
          }
        }
      });
      autoUpdateService.startPeriodicCheck(60);
    } else {
      logger.info('🔄 Modo desarrollo: auto-update desactivado');
    }

    // Registrar handlers IPC
    registerIpcHandlers({ onQuit: requestQuit });

    // Crear ventana principal
    mainWindow = createWindow();
    if (process.platform === 'darwin') {
      mainWindow.once('ready-to-show', () => {
        explainMacPermissions(mainWindow).catch(error => logger.warn(error.message));
      });
    }
    if (app.isPackaged) autoUpdateService.beginStartupHealthCheck();
    trayService.initialize({
      getMainWindow: () => mainWindow,
      onQuit: requestQuit,
    });
    activityBarService.initialize();
    const syncPendingData = async () => {
      const timerStatus = timerService.getStatus();
      if (timerService.getSyncStatus().pendingTotal === 0 && !timerStatus.isOffline) {
        await crashReporterService.flush();
        return;
      }
      await Promise.allSettled([
        timerService.syncPendingData(),
        screenshotService.processQueue(),
        crashReporterService.flush(),
      ]);
    };
    connectionService.start({
      onReconnect: syncPendingData,
      onHealthy: syncPendingData,
    });
    apiClient.onAuthExpired(() => {
      dismissInactivityAlert();
      timerService.prepareForShutdown();
      trayService.refreshIdentity();
      BrowserWindow.getAllWindows().forEach((window) => {
        if (!window.isDestroyed()) {
          window.webContents.send(IPC_CHANNELS.EVENT_AUTH_EXPIRED, {
            message: 'Tu sesi\u00f3n se cerr\u00f3 y el tracking se detuvo. Inicia sesi\u00f3n nuevamente para continuar.',
          });
        }
      });
      showAuthExpiredWindow(mainWindow);
    });
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow();
    } else {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  // 👇 NUEVO: Limpiar auto-update al cerrar
  app.on('before-quit', () => {
    isQuitting = true;
    for (const cleanup of [
      () => dismissInactivityAlert(), () => timerService.prepareForShutdown(), () => screenshotService.destroy(),
      () => captureRealtimeService.destroy(), () => configService.destroy(),
      () => activityBarService.destroy(), () => autoUpdateService.destroy(), () => trayService.destroy(),
      () => connectionService.destroy(), () => browserDomainBridge.stop(),
      () => unsubscribeNativeBrowserCollector?.(), () => windowsBrowserUrlService.stop(),
    ]) {
      try { cleanup(); } catch (error) { logger.warn('Limpieza al salir: ' + error.message); }
    }
    unsubscribeNativeBrowserCollector = null;
    logger.info('👋 Cerrando aplicación...');
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
