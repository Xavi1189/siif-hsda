'use client';
import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw } from 'lucide-react';

/** Vuelve a leer las existencias cada cierto tiempo (y al regresar a la pestaña), sin recargar la página. */
export function Actualizar({ segundos = 60, generado }: { segundos?: number; generado: string }) {
  const router = useRouter();
  const [pendiente, iniciar] = useTransition();
  const [auto, setAuto] = useState(true);
  useEffect(() => {
    if (!auto) return;
    const refrescar = () => { if (document.visibilityState === 'visible') iniciar(() => router.refresh()); };
    const t = setInterval(refrescar, segundos * 1000);
    document.addEventListener('visibilitychange', refrescar);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', refrescar); };
  }, [auto, segundos, router]);
  return (
    <div className="flex flex-wrap items-center gap-3 text-[13px] text-tenue">
      <span>Existencias leídas a las <span className="font-mono text-tinta">{generado}</span></span>
      <label className="flex items-center gap-1.5"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="h-4 w-4 accent-clinico" />Actualizar cada minuto</label>
      <button type="button" className="btn-secundario btn-chico" disabled={pendiente} onClick={() => iniciar(() => router.refresh())}>
        <RefreshCw size={14} aria-hidden className={pendiente ? 'animate-spin' : ''} />{pendiente ? 'Actualizando…' : 'Actualizar ahora'}
      </button>
    </div>
  );
}
