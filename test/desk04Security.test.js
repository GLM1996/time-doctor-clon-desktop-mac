import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SecureLocalStorage } from '../src/main/services/secureLocalStorageCore.js';
import { installIpcSenderGuard, isTrustedIpcSender } from '../src/main/ipc/ipcSenderGuard.js';
import { normalizeLoginPayload } from '../src/main/ipc/payloadValidation.js';

// DESK-04: migración única del almacenamiento, remitente IPC y contraseña recordada.
const fakeSafeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: value => Buffer.from(`enc:${value}`),
  decryptString: buffer => buffer.toString().slice(4),
};

function storageIn(dir) {
  return new SecureLocalStorage({ getUserDataPath: () => dir, safeStorage: fakeSafeStorage });
}

test('DESK-04: antes de la migración se acepta JSON en claro y se vuelve a cifrar', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyt-sec-'));
  const file = path.join(dir, 'activity-queue.json');
  fs.writeFileSync(file, JSON.stringify([{ id: 1 }]));
  const storage = storageIn(dir);
  assert.deepEqual(storage.readJson(file), [{ id: 1 }]);
  assert.notEqual(fs.readFileSync(file, 'utf8'), JSON.stringify([{ id: 1 }]));
  assert.deepEqual(storage.readJson(file), [{ id: 1 }]);
});

test('DESK-04: tras la migración un JSON en claro se rechaza y se aparta', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyt-sec-'));
  const legacy = path.join(dir, 'pending-sessions.json');
  fs.writeFileSync(legacy, JSON.stringify([{ legit: true }]));
  const storage = storageIn(dir);
  assert.equal(storage.completeLegacyMigration([legacy, path.join(dir, 'missing.json')]), true);
  assert.deepEqual(storage.readJson(legacy), [{ legit: true }]);
  // Un archivo editado a mano después de la migración ya no se carga.
  const injected = path.join(dir, 'activity-queue.json');
  fs.writeFileSync(injected, JSON.stringify([{ fake: true }]));
  assert.deepEqual(storage.readJson(injected, []), []);
  assert.equal(fs.existsSync(injected), false);
  assert.ok(fs.readdirSync(dir).some(name => name.startsWith('activity-queue.json.rejected-')));
});

test('DESK-04: sin cifrado del sistema no se marca la migración', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyt-sec-'));
  const file = path.join(dir, 'activity-queue.json');
  fs.writeFileSync(file, '[]');
  const storage = new SecureLocalStorage({ getUserDataPath: () => dir,
    safeStorage: { ...fakeSafeStorage, isEncryptionAvailable: () => false } });
  assert.throws(() => storage.completeLegacyMigration([file]));
  assert.equal(storage.isLegacyPlaintextAccepted(), true);
});

const rendererFile = path.join(os.tmpdir(), 'app', 'renderer', 'index.html');
const frame = (url, parent = null) => ({ senderFrame: { url, parent } });

test('DESK-04: solo la página propia en el marco principal es remitente válido', () => {
  const options = { isDev: false, rendererFile };
  const own = `${pathToFileURL(rendererFile).href}?activityBar=1`;
  assert.equal(isTrustedIpcSender(frame(own), options), true);
  assert.equal(isTrustedIpcSender(frame(own, {}), options), false);
  assert.equal(isTrustedIpcSender(frame('https://evil.test/'), options), false);
  assert.equal(isTrustedIpcSender(frame(pathToFileURL(path.join(os.tmpdir(), 'other.html')).href), options), false);
  assert.equal(isTrustedIpcSender({}, options), false);
  assert.equal(isTrustedIpcSender(frame('http://localhost:5173/'), { isDev: true, rendererDevUrl: 'http://localhost:5173' }), true);
});

test('DESK-04: el guard bloquea handle y on de remitentes ajenos', async () => {
  const handlers = new Map(); const listeners = new Map(); const rejected = [];
  const ipcMain = { handle: (c, l) => handlers.set(c, l), on: (c, l) => listeners.set(c, l) };
  assert.equal(installIpcSenderGuard(ipcMain, { isDev: false, rendererFile }, c => rejected.push(c)), true);
  assert.equal(installIpcSenderGuard(ipcMain, { isDev: false, rendererFile }), false);
  let calls = 0;
  ipcMain.handle('auth:login', () => { calls += 1; return 'ok'; });
  ipcMain.on('app:quit', () => { calls += 1; });
  assert.equal(await handlers.get('auth:login')(frame(pathToFileURL(rendererFile).href)), 'ok');
  await assert.rejects(async () => handlers.get('auth:login')(frame('https://evil.test/')), /no autorizado/);
  listeners.get('app:quit')(frame('https://evil.test/'));
  assert.equal(calls, 1);
  assert.deepEqual(rejected, ['auth:login', 'app:quit']);
});

test('DESK-04: el login acepta pedir la contraseña guardada sin recibirla', () => {
  assert.equal(normalizeLoginPayload({ email: 'a@b.com', useSavedPassword: true }).useSavedPassword, true);
  assert.equal(normalizeLoginPayload({ email: 'a@b.com', useSavedPassword: 'yes' }).useSavedPassword, false);
});
