import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  decryptOfflineBuffer,
  encryptOfflineBuffer,
  isEncryptedBuffer,
} from './offlineCrypto.js';
import { writeDurableAtomicFile } from './localDataRecovery.js';

const KEY_PREFIX = 'safe:';
// DESK-04: once every known file has been re-encrypted, plaintext JSON is no longer
// accepted, so a hand-edited queue file cannot be injected after the migration.
const LEGACY_MIGRATION_MARKER = 'offline-storage.migrated';

// Electron-free core so it can be tested; secureLocalStorage.js wires app and safeStorage.
export class SecureLocalStorage {
  constructor({ getUserDataPath, safeStorage }) {
    this.getUserDataPath = getUserDataPath;
    this.safeStorage = safeStorage;
    this.key = null;
  }

  _keyPath() {
    return path.join(this.getUserDataPath(), 'offline-storage.key');
  }

  _markerPath() {
    return path.join(this.getUserDataPath(), LEGACY_MIGRATION_MARKER);
  }

  isLegacyPlaintextAccepted() {
    return !fs.existsSync(this._markerPath());
  }

  // Re-encrypts the given legacy files and, only if all succeed, records that the
  // one-time migration is done. Returns true when the marker exists afterwards.
  completeLegacyMigration(filePaths = []) {
    if (!this.isLegacyPlaintextAccepted()) return true;
    for (const filePath of filePaths) this.migrateFile(filePath);
    this._atomicWrite(this._markerPath(), Buffer.from(new Date().toISOString(), 'utf8'));
    return true;
  }

  _getKey() {
    if (this.key) return this.key;
    if (!this.safeStorage.isEncryptionAvailable()) {
      throw new Error('El cifrado seguro del sistema operativo no esta disponible');
    }

    const keyPath = this._keyPath();
    if (fs.existsSync(keyPath)) {
      const stored = fs.readFileSync(keyPath, 'utf8').trim();
      if (!stored.startsWith(KEY_PREFIX)) {
        throw new Error('Formato de clave offline invalido');
      }
      const protectedKey = Buffer.from(stored.slice(KEY_PREFIX.length), 'base64');
      this.key = Buffer.from(this.safeStorage.decryptString(protectedKey), 'base64');
      if (this.key.length !== 32) throw new Error('Clave offline invalida');
      return this.key;
    }

    this.key = crypto.randomBytes(32);
    const protectedKey = this.safeStorage.encryptString(this.key.toString('base64'));
    this._atomicWrite(keyPath, Buffer.from(`${KEY_PREFIX}${protectedKey.toString('base64')}`));
    return this.key;
  }

  _atomicWrite(filePath, data) {
    writeDurableAtomicFile(filePath, data);
  }

  writeBuffer(filePath, value) {
    this._atomicWrite(filePath, encryptOfflineBuffer(value, this._getKey()));
  }

  readBuffer(filePath) {
    return decryptOfflineBuffer(fs.readFileSync(filePath), this._getKey());
  }

  writeJson(filePath, value) {
    this.writeBuffer(filePath, Buffer.from(JSON.stringify(value), 'utf8'));
  }

  readJson(filePath, fallback = []) {
    if (!fs.existsSync(filePath)) return fallback;
    const stored = fs.readFileSync(filePath);
    if (isEncryptedBuffer(stored)) {
      return JSON.parse(decryptOfflineBuffer(stored, this._getKey()).toString('utf8'));
    }

    if (!this.isLegacyPlaintextAccepted()) {
      // Keep the file for diagnosis but never load it.
      try { fs.renameSync(filePath, `${filePath}.rejected-${Date.now()}`); } catch { /* best effort */ }
      return fallback;
    }
    const legacyValue = JSON.parse(stored.toString('utf8'));
    try {
      this.writeJson(filePath, legacyValue);
    } catch {
      // Se conserva el archivo heredado si safeStorage aun no esta disponible.
    }
    return legacyValue;
  }

  migrateFile(filePath) {
    if (!filePath || !fs.existsSync(filePath)) return false;
    const stored = fs.readFileSync(filePath);
    if (isEncryptedBuffer(stored)) return false;
    this.writeBuffer(filePath, stored);
    return true;
  }
}
