import { isAllowedRendererNavigation } from '../windowNavigationPolicy.js';

// DESK-04: only the app's own renderer page, in a top-level frame, may call the main
// process. A page that reached a window by navigation or an embedded frame cannot.
export function isTrustedIpcSender(event, options = {}) {
  const frame = event?.senderFrame;
  if (!frame || frame.parent) return false;
  return isAllowedRendererNavigation(frame.url, options);
}

// Wraps ipcMain.handle/on once, before any handler is registered, so every channel
// (including those registered by services) gets the same check.
export function installIpcSenderGuard(ipcMain, options = {}, onRejected = () => {}) {
  if (ipcMain.__logYourTimeSenderGuard) return false;
  const handle = ipcMain.handle.bind(ipcMain);
  const on = ipcMain.on.bind(ipcMain);
  ipcMain.handle = (channel, listener) => handle(channel, (event, ...args) => {
    if (!isTrustedIpcSender(event, options)) {
      onRejected(channel, event?.senderFrame?.url || null);
      throw new Error('Remitente IPC no autorizado');
    }
    return listener(event, ...args);
  });
  ipcMain.on = (channel, listener) => on(channel, (event, ...args) => {
    if (!isTrustedIpcSender(event, options)) {
      onRejected(channel, event?.senderFrame?.url || null);
      return undefined;
    }
    return listener(event, ...args);
  });
  Object.defineProperty(ipcMain, '__logYourTimeSenderGuard', { value: true });
  return true;
}
