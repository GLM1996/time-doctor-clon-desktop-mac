import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../src/main/services/inactivityAlert.js', import.meta.url), 'utf8')
  .replace(/^import .*;$/gm, '')
  .replaceAll('import.meta.url', '""')
  .replaceAll('export function ', 'function ')
  .replaceAll('export async function ', 'async function ');

function setup(platform, foreground) {
  const primary = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 } };
  const secondary = { id: 2, workArea: { x: -1280, y: 0, width: 1280, height: 900 } };
  const windows = [];
  const order = [];
  const mainWindow = {
    isDestroyed: () => false,
    isMinimized: () => true,
    restore: () => order.push('restore-main'),
    showInactive: () => order.push('show-main'),
    moveTop: () => order.push('raise-main'),
  };
  const screen = Object.assign(new EventEmitter(), {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => primary,
    getDisplayMatching: rect => rect.x < 0 ? secondary : primary,
    screenToDipRect: (_window, rect) => ({ ...rect, x: rect.x / 2 }),
    getAllDisplays: () => [primary, secondary],
  });
  class BrowserWindow extends EventEmitter {
    constructor(bounds) {
      super();
      this.bounds = bounds;
      this.messages = [];
      this.webContents = Object.assign(new EventEmitter(), {
        send: (_channel, message) => this.messages.push(message),
        setWindowOpenHandler() {},
      });
      windows.push(this);
    }
    setAlwaysOnTop(value) { this.alwaysOnTop = value; }
    setVisibleOnAllWorkspaces(_value, options) { this.visibleOnFullScreen = options.visibleOnFullScreen; }
    showInactive() { this.shown = true; order.push('show-alert'); }
    async loadFile() { this.webContents.emit('did-finish-load'); }
    destroy() { this.emit('closed'); }
  }
  const context = vm.createContext({
    app: { isPackaged: true }, process: { platform }, BrowserWindow, screen,
    activeWindow: foreground, getMainWindow: () => mainWindow,
    logger: { debug() {}, warn: message => assert.fail(message) },
    path: { dirname: () => '', join: () => '' }, fileURLToPath: () => '',
  });
  vm.runInContext(source, context);
  return { context, windows, order };
}

test('the countdown stays on the foreground monitor after the journey closes', async () => {
  const { context, windows, order } = setup('win32', async () => ({
    bounds: { x: -2000, y: 0, width: 1200, height: 800 },
  }));
  context.updateInactivityWarning(57);
  await new Promise(setImmediate);
  const [window] = windows;
  assert.equal(window.bounds.x, -840);
  assert.equal(window.alwaysOnTop, true);
  assert.equal(window.shown, true);
  assert.equal(window.messages.at(-1).seconds, 57);

  const closing = context.beginInactivityClosure();
  context.clearInactivityWarning();
  const workSelection = { projectId: 'project', taskId: 'task' };
  context.finishInactivityClosure(closing, workSelection);
  assert.equal(windows.length, 1);
  assert.equal(window.messages.at(-1).phase, 'closed');
  assert.equal(window.messages.at(-1).workSelection, workSelection);
  assert.deepEqual(order, ['restore-main', 'show-main', 'raise-main', 'show-alert']);
});

test('macOS falls back to the pointer and drops a warning canceled before the window loads', async () => {
  let resolveForeground;
  const { context, windows } = setup('darwin', () => new Promise(resolve => { resolveForeground = resolve; }));
  context.updateInactivityWarning(60);
  context.clearInactivityWarning();
  resolveForeground(null);
  await new Promise(setImmediate);
  assert.equal(windows.length, 0);

  context.updateInactivityWarning(59);
  resolveForeground(null);
  await new Promise(setImmediate);
  assert.equal(windows[0].bounds.x, 760);
  assert.equal(windows[0].visibleOnFullScreen, true);
});
