'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Database } from 'lucide-react';
import { importarConsumoAccion } from '@/app/(sistema)/acciones';
import { useAccion } from '../useAccion';
import { Aviso } from '../ui';

export function ImportarConsumo({ cargados, fechaCorte, puede }: { cargados: number; fechaCorte: string | null; puede: boolean }) {
  const router = useRouter();
  const { pendiente, estado, ejecutar } = useAccion();
  const [resumen, setResumen] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[14px] text-tenue">Consumo mensual por clave de junio 2025 al 11/12/2026, tomado del archivo de máximos y mínimos de la farmacia, con sus parámetros (tiempo de entrega 5 días, revisión cada 7, niveles de servicio). Con esto el SIIF calcula mínimo, punto de reorden y máximo, y los compara con la existencia del momento. Volver a importar reemplaza el consumo cargado.</p>
      {estado && <Aviso tono={estado.tono}>{estado.texto}</Aviso>}
      {resumen && <Aviso tono="exito">{resumen}</Aviso>}
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primario" disabled={!puede || pendiente} onClick={() => ejecutar(() => importarConsumoAccion(), (r) => {
          setResumen(`Listo: consumo cargado para ${r.cargados.toLocaleString('es-MX')} productos. ${r.sinCatalogo.toLocaleString('es-MX')} claves del archivo no están en el catálogo del SIIF y se omitieron.`);
          router.refresh();
        })}><Database size={16} aria-hidden />{pendiente ? 'Importando…' : cargados ? 'Volver a importar consumo' : 'Importar consumo histórico'}</button>
        <span className="text-[13px] text-tenue">Productos con consumo: <span className="font-mono text-tinta">{cargados.toLocaleString('es-MX')}</span>{fechaCorte && <> · corte {fechaCorte}</>}</span>
      </div>
    </div>
  );
}
