export function activityBarBounds(area, saved) {
  const width = Math.min(440, area.width);
  const height = Math.min(44, area.height);
  const x = Number.isFinite(saved?.x) ? saved.x : area.x + (area.width - width) / 2;
  const y = Number.isFinite(saved?.y) ? saved.y : area.y + area.height - height - 12;
  return {
    width, height,
    x: Math.round(Math.max(area.x, Math.min(x, area.x + area.width - width))),
    y: Math.round(Math.max(area.y, Math.min(y, area.y + area.height - height))),
  };
}

// Dependencies are supplied by the Electron service; the lifecycle can be tested without Electron.
export class ActivityBarController {
  constructor({ createWindow, getArea, preferences, authenticated, timer, showMain, notify, getConnectionStatus = () => null, report = () => {} }) {
    Object.assign(this, { createWindow, getArea, preferences, authenticated, timer, showMain, notify, getConnectionStatus, report });
    this.window = null;
    this.busy = false;
  }

  getSetting() {
    return { enabled: this.preferences.getActivityBarEnabled() };
  }

  setEnabled(enabled) {
    if (typeof enabled !== 'boolean') throw new Error('La visibilidad debe ser verdadera o falsa.');
    this.preferences.setActivityBarEnabled(enabled);
    this.report('preferencia', { enabled });
    this.refresh();
    const setting = this.getSetting();
    this.notify(setting);
    return setting;
  }

  refresh() {
    const enabled = this.getSetting().enabled;
    const authenticated = this.authenticated();
    if (!enabled || !authenticated) {
      if (this.window?.isVisible()) this.report('ocultada', { reason: !enabled ? 'preferencia_desactivada' : 'sin_sesion' });
      this.window?.hide();
      return;
    }
    if (!this.window || this.window.isDestroyed()) {
      const saved = this.preferences.getActivityBarPosition();
      const bounds = activityBarBounds(this.getArea(saved), saved);
      const window = this.createWindow(bounds);
      this.window = window;
      this.report('creada', { bounds });
      window.once('ready-to-show', () => this.refresh());
      window.on('moved', () => {
        this.reposition();
        const { x, y } = window.getBounds();
        this.preferences.setActivityBarPosition({ x, y });
      });
      window.on('closed', () => {
        this.report('cerrada');
        if (this.window === window) this.window = null;
      });
    }
    if (!this.window.webContents.isLoading()) {
      this.window.webContents.send('event:activity-bar-status', {
        ...this.timer.getStatus(), connected: this.getConnectionStatus(),
      });
      if (!this.window.isVisible()) {
        this.reposition();
        this.window.showInactive();
        this.report('mostrada', { bounds: this.window.getBounds() });
      }
    }
  }

  reposition() {
    if (!this.window || this.window.isDestroyed()) return;
    const saved = this.window.getBounds();
    const bounds = activityBarBounds(this.getArea(saved), saved);
    if (['x', 'y', 'width', 'height'].some(key => saved[key] !== bounds[key])) {
      this.report('posicion_corregida', { before: saved, after: bounds });
      this.window.setBounds(bounds);
    }
  }

  resetAndShow() {
    this.report('restablecida_en_pantalla_principal');
    this.preferences.setActivityBarPosition(null);
    this.destroy();
    return this.setEnabled(true);
  }

  async control() {
    if (this.busy) return { success: false, message: 'Hay una operación en curso.' };
    if (!this.authenticated()) {
      this.showMain();
      return { success: false, message: 'Inicia sesión para continuar.' };
    }
    this.busy = true;
    try {
      const status = this.timer.getStatus();
      if (status.isRunning && !status.isPaused) await this.timer.stop('manual', '');
      else if (status.isPaused) this.showMain();
      else await this.timer.start({}, this.timer.workSelection || {});
      return { success: true };
    } catch (error) {
      return { success: false, message: error.message || 'No se pudo cambiar el seguimiento.' };
    } finally {
      this.busy = false;
      this.refresh();
    }
  }

  destroy() {
    this.window?.destroy();
    this.window = null;
  }
}
