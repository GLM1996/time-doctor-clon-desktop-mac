import { app, safeStorage } from 'electron';
import { SecureLocalStorage } from './secureLocalStorageCore.js';

export default new SecureLocalStorage({
  getUserDataPath: () => app.getPath('userData'),
  safeStorage,
});
