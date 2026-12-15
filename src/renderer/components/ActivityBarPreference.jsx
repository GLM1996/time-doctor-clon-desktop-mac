import React, { useEffect, useState } from 'react';

export default function ActivityBarPreference() {
  const api = window.electronAPI;
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const unsubscribe = api.events.onActivityBarSetting(result => {
      if (active) setEnabled(result.enabled);
    });
    api.getActivityBarSetting().then(result => {
      if (active) setEnabled(result.enabled);
    }).catch(() => { if (active) setError('No se pudo cargar la preferencia.'); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; unsubscribe(); };
  }, [api]);
  const toggle = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await api.setActivityBarEnabled(!enabled);
      setEnabled(result.enabled);
    } catch { setError('No se pudo guardar la preferencia.'); }
    finally { setBusy(false); }
  };
  return (
    <div className="rounded-2xl border border-[#ded9cd] bg-white px-4 py-4">
      <div className="flex items-start justify-between gap-5">
        <div>
          <p className="text-sm font-semibold text-[#3f423b]">Barra de actividad flotante</p>
          <p className="mt-1 text-xs leading-5 text-[#777970]">Mantén el tiempo y el estado de tu jornada a la vista sobre otras ventanas. Arrastra el asa para moverla. Ocultarla no detiene el seguimiento.</p>
          <p className="mt-2 text-[10px] text-[#777970]">También puedes mostrarla desde el icono de LogYourTime en la bandeja del sistema.</p>
        </div>
        <button type="button" role="switch" aria-checked={enabled} aria-label="Mostrar barra de actividad"
          disabled={busy} onClick={toggle}
          className={`relative mt-0.5 h-7 w-12 shrink-0 rounded-full border transition-colors focus:outline-none focus:ring-4 focus:ring-[#94602a]/15 disabled:opacity-60 ${enabled ? 'border-[#617258] bg-[#6f8064]' : 'border-[#aaa9a2] bg-[#b8b7b0]'}`}>
          <span className={`absolute left-1 top-1 h-[18px] w-[18px] rounded-full bg-white shadow transition-transform ${enabled ? 'translate-x-5' : ''}`} />
        </button>
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-[#98483a]">{error}</p>}
    </div>
  );
}
