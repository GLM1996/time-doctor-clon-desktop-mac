import React, { useEffect, useRef, useState } from 'react';
import { GripVertical, Pause, Play, X } from 'lucide-react';
import './ActivityBar.css';
import useTodaySummary from '../hooks/useTodaySummary.js';
import useTimerSession from '../hooks/useTimerSession.js';

const noop = () => {};

export default function ActivityBar() {
  const api = window.electronAPI;
  const [status, setStatus] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mountedRef = useRef(true);
  const operationRef = useRef('');
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const { total, reload, commitClosedSession } = useTodaySummary({
    apiAvailable: true, electronAPI: api, mountedRef,
  });
  const session = useTimerSession({
    apiAvailable: true, electronAPI: api, mountedRef, operationRef,
    loadTodayTotal: reload, commitClosedSession,
    clearTransientStates: noop, setActiveBreak: noop, setActivityStatus: noop,
  });
  useEffect(() => {
    const unsubscribeStatus = api.events.onActivityBarStatus(setStatus);
    const unsubscribeTimer = api.events.onTimerUpdate(data => {
      setStatus(previous => ({ ...previous, ...data }));
    });
    const unsubscribeConnection = api.events.onConnectionStatus(data => {
      setStatus(previous => ({ ...previous, connected: data.connected ?? data.isConnected }));
    });
    return () => { unsubscribeStatus(); unsubscribeTimer(); unsubscribeConnection(); };
  }, [api]);
  const active = session.isRunning && !status.isPaused;
  const label = status.isPaused ? 'En descanso' : active ? 'Seguimiento activo' : 'Iniciar jornada';
  const control = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await api.controlActivityBar();
      if (!result?.success) setError(result?.message || 'No se pudo cambiar el seguimiento.');
    } catch (error) {
      setError(error.message || 'No se pudo cambiar el seguimiento.');
    } finally { setBusy(false); }
  };
  const seconds = total + (session.isRunning || session.pendingAction === 'stop' ? session.elapsedSeconds : 0);
  const time = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
  return (
    <div className="activity-bar" aria-label="Barra de actividad de LogYourTime">
      <div className="activity-bar-grip" title="Arrastra para mover la barra"><GripVertical size={16} /></div>
      <button className="activity-bar-control" onClick={control} disabled={busy || session.isLoading}
        aria-label={active ? 'Pausar seguimiento' : status.isPaused ? 'Abrir descanso' : 'Iniciar jornada'}
        title={active ? 'Pausar seguimiento' : status.isPaused ? 'Abrir descanso' : 'Iniciar jornada'}>
        {active ? <Pause size={16} /> : <Play size={16} />}
      </button>
      <button className="activity-bar-label" aria-label="Abrir LogYourTime" onClick={() => api.openMainWindow()} title={error || 'Abrir LogYourTime'}>
        <span className={`activity-bar-dot ${active ? 'is-active' : ''} ${error ? 'has-error' : ''}`} />
        <span role={error ? 'alert' : undefined}>{error || label}</span>
        {status.connected === false && !error && <span className="activity-bar-offline">Sin conexión</span>}
      </button>
      <span className="activity-bar-time" title="Total trabajado hoy" aria-label={`Tiempo de hoy: ${time}`}>{time}</span>
      <button className="activity-bar-close" aria-label="Ocultar barra de actividad" title="Ocultar barra; el seguimiento continúa"
        onClick={async () => {
          try { await api.setActivityBarEnabled(false); }
          catch (error) { setError(error.message || 'No se pudo ocultar la barra.'); }
        }}><X size={16} /></button>
    </div>
  );
}
