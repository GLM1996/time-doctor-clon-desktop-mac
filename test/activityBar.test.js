import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { ActivityBarController, activityBarBounds } from '../src/main/services/activityBarController.js';

function fixture() {
  let enabled = false, authenticated = true, opened = 0, stops = 0, starts = 0;
  let status = { isRunning: true, elapsedSeconds: 125 };
  let connected = true;
  const windows = [], settings = [], positions = [];
  const controller = new ActivityBarController({
    preferences: {
      getActivityBarEnabled: () => enabled,
      setActivityBarEnabled: value => { enabled = value; },
      getActivityBarPosition: () => null,
      setActivityBarPosition(value) { positions.push(value); },
    },
    getArea: () => ({ x: 0, y: 0, width: 1920, height: 1040 }),
    authenticated: () => authenticated,
    getConnectionStatus: () => connected,
    showMain: () => { opened++; },
    notify: value => settings.push(value),
    timer: {
      getStatus: () => status,
      workSelection: { projectId: 'project-1', taskId: 'task-1' },
      start: async (_device, selection) => {
        assert.deepEqual(selection, { projectId: 'project-1', taskId: 'task-1' });
        starts++; status = { isRunning: true, elapsedSeconds: 0 };
      },
      stop: async () => { stops++; status = { isRunning: false, elapsedSeconds: 0 }; },
    },
    createWindow(bounds) {
      const window = new EventEmitter();
      Object.assign(window, {
        visible: false, destroyed: false, bounds, messages: [],
        hide() { this.visible = false; },
        showInactive() { this.visible = true; },
        isVisible() { return this.visible; },
        isDestroyed() { return this.destroyed; },
        getBounds() { return this.bounds; },
        setBounds(value) { this.bounds = value; this.emit('moved'); },
        destroy() { this.destroyed = true; this.emit('closed'); },
        webContents: { isLoading: () => false, send: (...args) => window.messages.push(args) },
      });
      windows.push(window);
      return window;
    },
  });
  return {
    controller, windows, settings, positions,
    get opened() { return opened; }, get stops() { return stops; },
    get starts() { return starts; },
    set authenticated(value) { authenticated = value; },
    set status(value) { status = value; },
    set connected(value) { connected = value; },
  };
}

test('hiding and restoring the bar preserves tracking and reuses its window', () => {
  const f = fixture();
  f.controller.refresh();
  assert.equal(f.windows.length, 0);
  f.controller.setEnabled(true);
  const window = f.windows[0];
  assert.equal(window.isVisible(), true);
  assert.deepEqual(window.messages.at(-1), ['event:activity-bar-status', { isRunning: true, elapsedSeconds: 125, connected: true }]);
  f.controller.setEnabled(false);
  assert.equal(window.isVisible(), false);
  assert.equal(f.stops, 0);
  f.controller.setEnabled(true);
  assert.equal(f.windows.length, 1);
  assert.equal(window.isVisible(), true);
  assert.deepEqual(f.settings.map(item => item.enabled), [true, false, true]);
  assert.throws(() => f.controller.setEnabled('true'));
});

test('connection comes from connectivity checks rather than pending local session synchronization', () => {
  const f = fixture();
  f.status = { isRunning: true, isOffline: true, elapsedSeconds: 10 };
  f.controller.setEnabled(true);
  assert.equal(f.windows[0].messages.at(-1)[1].connected, true);
  f.connected = false;
  f.controller.refresh();
  assert.equal(f.windows[0].messages.at(-1)[1].connected, false);
  f.connected = true;
  f.controller.refresh();
  assert.equal(f.windows[0].messages.at(-1)[1].connected, true);
});

test('logout hides the bar and blocks tracking controls; login restores the preference', async () => {
  const f = fixture();
  f.controller.setEnabled(true);
  f.authenticated = false;
  f.controller.refresh();
  assert.equal(f.windows[0].isVisible(), false);
  assert.equal((await f.controller.control()).success, false);
  assert.equal(f.stops, 0);
  f.authenticated = true;
  f.controller.refresh();
  assert.equal(f.windows[0].isVisible(), true);
  f.controller.destroy();
  assert.equal(f.windows[0].destroyed, true);
});

test('the bar can pause and restart tracking while preserving project and task', async () => {
  const f = fixture();
  assert.equal((await f.controller.control()).success, true);
  assert.equal(f.stops, 1);
  await f.controller.control();
  assert.equal(f.starts, 1);
  assert.equal(f.opened, 0);
  f.status = { isRunning: false, isPaused: true };
  await f.controller.control();
  assert.equal(f.opened, 1);
});

test('concurrent controls are serialized and policy failures are reported', async () => {
  let reject;
  const f = fixture();
  f.controller.timer.stop = () => new Promise((_resolve, rejectOperation) => { reject = rejectOperation; });
  const pending = f.controller.control();
  assert.equal((await f.controller.control()).success, false);
  reject(new Error('Debes agregar una nota para detener la jornada.'));
  assert.deepEqual(await pending, { success: false, message: 'Debes agregar una nota para detener la jornada.' });
  assert.equal(f.controller.busy, false);
});

test('saved positions are clamped to the current work area, including negative monitor coordinates', () => {
  assert.deepEqual(activityBarBounds({ x: 0, y: 0, width: 1920, height: 1040 }, { x: 2500, y: 1500 }),
    { x: 1480, y: 996, width: 440, height: 44 });
  assert.deepEqual(activityBarBounds({ x: -1280, y: 0, width: 1280, height: 1024 }, { x: -900, y: -100 }),
    { x: -900, y: 0, width: 440, height: 44 });
});

test('dragging past an edge keeps the entire bar on screen and persists the corrected position', () => {
  const f = fixture();
  f.controller.setEnabled(true);
  const window = f.windows[0];
  window.setBounds({ x: 1900, y: 1030, width: 440, height: 44 });
  assert.deepEqual(window.getBounds(), { x: 1480, y: 996, width: 440, height: 44 });
  assert.deepEqual(f.positions.at(-1), { x: 1480, y: 996 });
});

test('moving between monitors and restoring the bar fits it to the new work area', () => {
  const f = fixture();
  f.controller.setEnabled(true);
  const window = f.windows[0];
  let area = { x: -1280, y: -200, width: 1280, height: 900 };
  f.controller.getArea = () => area;
  window.setBounds({ x: -100, y: 680, width: 440, height: 44 });
  assert.deepEqual(window.getBounds(), { x: -440, y: 656, width: 440, height: 44 });
  f.controller.setEnabled(false);
  area = { x: 0, y: 0, width: 1024, height: 728 };
  f.controller.setEnabled(true);
  assert.deepEqual(window.getBounds(), { x: 0, y: 656, width: 440, height: 44 });
});

test('reset destroys the old window and recreates an enabled bar on the primary display', () => {
  const f = fixture();
  f.controller.setEnabled(true);
  const oldWindow = f.windows[0];
  let requestedPosition = 'not_called';
  f.controller.preferences.getActivityBarPosition = () => f.positions.at(-1);
  f.controller.getArea = saved => {
    requestedPosition = saved;
    return { x: 0, y: 0, width: 1920, height: 1040 };
  };
  f.controller.setEnabled(false);
  assert.deepEqual(f.controller.resetAndShow(), { enabled: true });
  assert.equal(oldWindow.isDestroyed(), true);
  assert.equal(f.windows.length, 2);
  assert.equal(f.positions.at(-1), null);
  assert.equal(f.windows[1].isVisible(), true);
  assert.deepEqual(f.windows[1].getBounds(), { x: 740, y: 984, width: 440, height: 44 });
  assert.equal(f.stops, 0);
  assert.equal(f.starts, 0);
});

test('reset respects logout and waits for authentication to show the bar', () => {
  const f = fixture();
  f.authenticated = false;
  assert.deepEqual(f.controller.resetAndShow(), { enabled: true });
  assert.equal(f.windows.length, 0);
  f.authenticated = true;
  f.controller.refresh();
  assert.equal(f.windows[0].isVisible(), true);
});
