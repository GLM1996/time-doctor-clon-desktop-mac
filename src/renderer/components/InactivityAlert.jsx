import React, { useEffect, useRef, useState } from 'react';

export default function InactivityAlert() {
  const [alert, setAlert] = useState(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const startingRef = useRef(false);
  const api = window.electronAPI;

  useEffect(() => api.onInactivityAlert(setAlert), [api]);

  useEffect(() => {
    if (alert?.phase !== 'warning') return undefined;
    // Wait until React's warning has been painted before capturing the monitors.
    let secondFrame;
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        void api.reportInactivityWarningVisible().catch(() => {});
      });
    });
    return () => {
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame !== undefined) window.cancelAnimationFrame(secondFrame);
    };
  }, [alert?.phase, api]);

  async function confirm() {
    if (startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    setError('');
    try {
      const result = await api.confirmPresence();
      if (!result?.success) throw new Error(result?.message || 'No se pudo confirmar. Inténtalo de nuevo.');
    } catch (confirmationError) {
      setError(confirmationError.message);
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  }

  async function start() {
    if (startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    setError('');
    try {
      const result = await api.startTimer(alert.workSelection);
      if (!result?.success) throw new Error(result?.message || 'No se pudo iniciar la jornada.');
    } catch (startError) {
      setError(startError.message);
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  }

  async function dismiss() {
    if (startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    setError('');
    try {
      const result = await api.dismissInactivityAlert();
      if (!result?.success) throw new Error(result?.message || 'No se pudo cerrar el aviso.');
    } catch (dismissError) {
      setError(dismissError.message);
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  }

  if (!alert) return null;
  const closed = alert.phase === 'closed';
  return (
    <main className="h-screen overflow-auto bg-[#22241f] px-6 py-4 text-white">
      <p className="mb-1 text-xs font-semibold text-[#cfd3c3]">LogYourTime</p>
      <h1 className="text-xl font-semibold">
        {closed ? 'Jornada cerrada por inactividad' : alert.phase === 'closing' ? 'Cerrando jornada' : '¿Sigues trabajando?'}
      </h1>
      {alert.phase === 'warning' && (
        <>
          <p className="mt-2 text-sm text-[#e0e4d8]">
            Confirma para mantener tu jornada activa. Se cerrará en <strong>{alert.seconds} s</strong>.
          </p>
          <button type="button" onClick={confirm} disabled={starting}
            className="mt-3 rounded-md bg-[#d9f27a] px-4 py-2 text-sm font-semibold text-[#22241f] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d9f27a] disabled:opacity-60">
            {starting ? 'Confirmando…' : 'Sigo trabajando'}
          </button>
        </>
      )}
      {closed && (
        <>
          <button
            className="mt-3 rounded-md bg-[#d9f27a] px-4 py-2 text-sm font-semibold text-[#22241f] disabled:opacity-60"
            disabled={starting}
            onClick={start}
            type="button"
          >
            {starting ? 'Iniciando…' : 'Iniciar jornada'}
          </button>
        </>
      )}
      {(alert.phase === 'warning' || closed) && (
          <button
            className="ml-2 mt-3 rounded-md border border-[#737968] px-4 py-2 text-sm font-semibold text-[#e0e4d8] hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d9f27a] disabled:opacity-60"
            disabled={starting}
            onClick={dismiss}
            type="button"
          >
            Cerrar aviso
          </button>
      )}
      {error && <p className="mt-2 text-sm text-[#ffc6bb]" role="alert">{error}</p>}
    </main>
  );
}
