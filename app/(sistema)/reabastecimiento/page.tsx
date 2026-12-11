import Link from 'next/link';
import { CircleAlert, CircleCheck, Download, Eye, PackageSearch, ShieldAlert, ShoppingCart, Snowflake, TrendingUp, TriangleAlert } from 'lucide-react';
import { db } from '@/lib/db';
import { exigirUsuario } from '@/lib/servidor';
import { tienePermiso } from '@/lib/permisos';
import { fecha, mxn, num, ZONA } from '@/lib/formato';
import { ESTADOS_REORDEN, tableroReabasto, type EstadoReorden, type FilaReabasto } from '@/lib/reabastecimiento';
import { Aviso, Encabezado, Insignia, Kpi, Vacio } from '@/components/ui';
import { Actualizar } from '@/components/reabasto/Actualizar';

export const metadata = { title: 'Reabastecimiento' };
export const dynamic = 'force-dynamic';

const ORDEN: Record<EstadoReorden, number> = { urgente: 0, reordenar: 1, ok: 2, exceso: 3, insuficiente: 4, sin_movimiento: 5, sin_datos: 6 };
const FILTROS: [string, string][] = [
  ['alertas', 'Urgente y reordenar'], ['urgente', 'Urgente'], ['reordenar', 'Reordenar'], ['ok', 'OK'], ['exceso', 'Exceso'],
  ['insuficiente', 'Dato insuficiente'], ['sin_movimiento', 'Sin consumo'], ['sin_datos', 'Sin historial'], ['todos', 'Todos'],
];
const MARCAS: [string, string][] = [['', 'Cualquier clasificación'], ['critico', 'Críticos (controlado, alto riesgo o LASA)'], ['controlado', 'Controlados'], ['alto_riesgo', 'Alto riesgo'], ['lasa', 'LASA'], ['refrigerado', 'Cadena fría']];
const LIMITE = 400;

export default async function Reabastecimiento({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const u = await exigirUsuario('catalogo.ver');
  const sp = await searchParams;
  const { config, filas } = await tableroReabasto(await db());
  const generado = new Intl.DateTimeFormat('es-MX', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date());

  const cuenta = (e: EstadoReorden) => filas.filter((f) => f.estado === e).length;
  const alertas = filas.filter((f) => f.estado === 'urgente' || f.estado === 'reordenar');
  const costoSugerido = alertas.reduce((s, f) => s + f.sugerido * f.costo_unitario, 0);
  const conKardex = filas.filter((f) => f.fuente_existencia === 'kardex').length;
  const conConsumo = filas.filter((f) => f.estado !== 'sin_datos').length;

  const est = sp.estado ?? 'alertas';
  const marca = sp.marca ?? '';
  const q = (sp.q ?? '').toUpperCase().trim().split(/\s+/).filter(Boolean);
  const lista = filas
    .filter((f) => est === 'todos' || (est === 'alertas' ? f.estado === 'urgente' || f.estado === 'reordenar' : f.estado === est))
    .filter((f) => !marca || (marca === 'critico' ? f.nivel === 'critico' : f[marca as 'controlado' | 'alto_riesgo' | 'lasa' | 'refrigerado']))
    .filter((f) => q.every((t) => (f.clave ?? '').includes(t) || f.descripcion.toUpperCase().includes(t) || (f.proveedor ?? '').toUpperCase().includes(t)))
    .sort((a, b) => ORDEN[a.estado] - ORDEN[b.estado] || (a.dias_cobertura ?? 1e9) - (b.dias_cobertura ?? 1e9) || b.sugerido * b.costo_unitario - a.sugerido * a.costo_unitario);
  const enlace = (estado: string) => '/reabastecimiento?' + new URLSearchParams(Object.fromEntries(Object.entries({ ...sp, estado }).filter(([, v]) => v)) as Record<string, string>) + '#lista';
  const api = '/api/reabastecimiento?' + new URLSearchParams(Object.fromEntries(Object.entries({ estado: est, marca, q: sp.q, formato: 'csv' }).filter(([, v]) => v)) as Record<string, string>);

  return (
    <>
      <Encabezado titulo="Reabastecimiento"
        descripcion={<>Mínimo, punto de reorden y máximo calculados con el consumo histórico, contra la existencia del momento en ambas farmacias. Tiempo de entrega {config.lead_time_dias} días, revisión cada {config.revision_dias} días. Sin compras automáticas: la sugerencia siempre requiere autorización.</>}
        acciones={<a href={api} className="btn-secundario"><Download size={16} aria-hidden />Descargar CSV</a>} />

      <div className="mb-4"><Actualizar generado={generado} /></div>

      {conConsumo === 0 ? (
        <div className="mb-4"><Aviso tono="alerta" titulo="Falta cargar el consumo histórico">
          {tienePermiso(u.rol, 'catalogo.importar')
            ? <>Impórtalo desde <Link href="/configuracion#consumo" className="text-clinico underline">Configuración → Consumo para reabastecimiento</Link>.</>
            : 'Pide a un administrador o al Responsable Sanitario que lo importe desde Configuración.'}
        </Aviso></div>
      ) : conKardex < filas.length && (
        <div className="mb-4"><Aviso tono="info" titulo={conKardex === 0 ? 'Existencias de referencia' : `${num(filas.length - conKardex)} productos usan existencia de referencia`}>
          Mientras un producto no tenga movimientos en el kárdex del SIIF (inventario inicial, entradas o salidas), se usa la existencia del archivo de la farmacia{config.fecha_corte ? ` al ${fecha(config.fecha_corte)}` : ''} y se marca como <em>ref.</em> En cuanto se registre su primer movimiento, el cálculo usa la existencia real del SIIF.
        </Aviso></div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 xl:grid-cols-5">
        <Kpi icono={<CircleAlert size={22} />} tono="peligro" rotulo="Urgente" valor={num(cuenta('urgente'))} detalle="En o bajo el mínimo" href={enlace('urgente')} />
        <Kpi icono={<TriangleAlert size={22} />} tono="alerta" rotulo="Reordenar" valor={num(cuenta('reordenar'))} detalle="En o bajo el punto de reorden" href={enlace('reordenar')} />
        <Kpi icono={<CircleCheck size={22} />} tono="exito" rotulo="OK" valor={num(cuenta('ok'))} href={enlace('ok')} />
        <Kpi icono={<TrendingUp size={22} />} tono="info" rotulo="Exceso" valor={num(cuenta('exceso'))} detalle="Arriba del máximo" href={enlace('exceso')} />
        <Kpi icono={<ShoppingCart size={22} />} rotulo="Claves por pedir" valor={num(alertas.length)} detalle={`Costo estimado ${mxn(costoSugerido)}`} href={enlace('alertas')} />
      </div>

      <div id="lista" className="tarjeta scroll-mt-28 overflow-hidden">
        <form key={JSON.stringify(sp)} method="get" className="flex flex-wrap items-center gap-3 border-b border-[#ECE8E1] p-4">
          <div className="min-w-[220px] flex-[2_1_260px]">
            <label htmlFor="q" className="sr-only">Buscar</label>
            <input id="q" name="q" type="search" defaultValue={sp.q} className="campo rounded-full" placeholder="Clave, nombre o proveedor" />
          </div>
          <Seleccion nombre="estado" valor={est} rotulo="Estado" opciones={FILTROS} />
          <Seleccion nombre="marca" valor={marca} rotulo="Clasificación" opciones={MARCAS} />
          <button className="btn-primario">Filtrar</button>
        </form>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-1 pt-3 text-[13px] text-tenue">
          <span><span className="font-semibold text-tinta">{num(lista.length)}</span> productos{lista.length > LIMITE && ` · se muestran los primeros ${LIMITE}; descarga el CSV para verlos todos`}</span>
          <span>Cantidades en unidad mínima</span>
        </div>
        {lista.length === 0 ? (
          <Vacio icono={<PackageSearch size={36} />} titulo="Ningún producto en este filtro">{est === 'alertas' ? 'No hay claves en urgente ni por reordenar.' : 'Prueba con otro estado o quita la búsqueda.'}</Vacio>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] text-[14px]">
              <thead className="bg-[#F6F4F0] text-left text-[11px] uppercase tracking-wide text-tenue">
                <tr>
                  <th className="px-3 py-2">Estado</th><th className="px-3 py-2">Producto</th>
                  <th className="px-3 py-2 text-right">Existencia</th><th className="px-3 py-2 text-right">Mínimo</th><th className="px-3 py-2 text-right">P. reorden</th>
                  <th className="px-3 py-2 text-right">Máximo</th><th className="px-3 py-2 text-right">Sugerido</th><th className="px-3 py-2 text-right">Cobertura</th>
                  <th className="px-3 py-2 text-right">Consumo/mes</th><th className="px-3 py-2">Proveedor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECE8E1]">
                {lista.slice(0, LIMITE).map((f) => <Fila key={f.producto_id} f={f} />)}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="mt-3 text-[12px] text-tenue">
        Mínimo = stock de seguridad = Z × desv. estándar mensual × √(entrega/30). Punto de reorden = consumo diario × entrega + stock de seguridad. Máximo = consumo diario × (entrega + revisión) + stock de seguridad.
        Z = {config.z_critico} para controlados, alto riesgo y LASA; {config.z_moderado} para cadena fría; {config.z_estandar} para el resto. Se requieren {config.meses_minimos} meses con consumo para emitir alerta.
        Consumo: {config.fuente ?? 'sin cargar'}{config.fecha_corte ? ` (corte ${fecha(config.fecha_corte)})` : ''}. Requiere revisión farmacéutica antes de uso operativo.
      </p>
    </>
  );
}

function Fila({ f }: { f: FilaReabasto }) {
  const e = ESTADOS_REORDEN[f.estado];
  const alerta = f.estado === 'urgente' || f.estado === 'reordenar';
  const d = (n: number) => num(Math.ceil(n));
  return (
    <tr className="align-top">
      <td className="px-3 py-2"><Insignia tono={e.tono} titulo={e.ayuda}>{e.texto}</Insignia></td>
      <td className="px-3 py-2">
        <Link href={`/catalogo/${f.producto_id}`} className="font-medium leading-snug hover:text-clinico hover:underline">{f.descripcion}</Link>
        <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-tenue">
          <span className="font-mono text-clinico">{f.clave ?? 'sin clave'}</span>
          {f.controlado && <Insignia tono="peligro" icono={<ShieldAlert size={11} aria-hidden />}>Controlado</Insignia>}
          {f.alto_riesgo && <Insignia tono="peligro" icono={<TriangleAlert size={11} aria-hidden />}>Alto riesgo</Insignia>}
          {f.lasa && <Insignia tono="alerta" icono={<Eye size={11} aria-hidden />}>LASA</Insignia>}
          {f.refrigerado && <Insignia tono="frio" icono={<Snowflake size={11} aria-hidden />}>Cadena fría</Insignia>}
        </span>
      </td>
      <td className="px-3 py-2 text-right font-mono tabular-nums">
        {num(f.existencia)}{f.fuente_existencia === 'referencia' && <span className="ml-1 text-[11px] text-tenue" title={`Existencia del archivo de la farmacia${f.fecha_ref ? ' al ' + fecha(f.fecha_ref) : ''}: el producto aún no tiene movimientos en el kárdex`}>ref.</span>}
        {f.fuente_existencia === 'kardex' && <span className="block text-[11px] text-tenue">H {num(f.existencia_hosp)} · U {num(f.existencia_urg)}</span>}
        <span className="block text-[11px] text-tenue">{f.unidad_minima.toLowerCase()}</span>
      </td>
      <td className="px-3 py-2 text-right font-mono tabular-nums">{f.estado === 'sin_datos' ? '—' : d(f.minimo)}</td>
      <td className="px-3 py-2 text-right font-mono tabular-nums">{f.estado === 'sin_datos' ? '—' : d(f.punto_reorden)}</td>
      <td className="px-3 py-2 text-right font-mono tabular-nums">{f.estado === 'sin_datos' ? '—' : d(f.maximo)}</td>
      <td className={`px-3 py-2 text-right font-mono tabular-nums ${alerta ? 'font-semibold text-tinta' : 'text-tenue'}`}>
        {alerta ? num(f.sugerido) : '—'}{alerta && f.costo_unitario > 0 && <span className="block text-[11px] font-normal text-tenue">{mxn(f.sugerido * f.costo_unitario)}</span>}
      </td>
      <td className="px-3 py-2 text-right font-mono tabular-nums">{f.dias_cobertura == null ? '—' : `${num(f.dias_cobertura)} d`}</td>
      <td className="px-3 py-2 text-right font-mono tabular-nums">{f.consumo_prom_mes == null ? '—' : num(Math.round(f.consumo_prom_mes * 10) / 10)}<span className="block text-[11px] text-tenue">{f.meses_dato ?? 0} meses</span></td>
      <td className="max-w-[220px] px-3 py-2 text-[13px] text-tenue">{f.proveedor ?? '—'}</td>
    </tr>
  );
}

function Seleccion({ nombre, valor, rotulo, opciones }: { nombre: string; valor?: string; rotulo: string; opciones: [string, string][] }) {
  return (
    <div className="min-w-[170px] flex-[1_1_170px]">
      <label htmlFor={nombre} className="sr-only">{rotulo}</label>
      <select id={nombre} name={nombre} defaultValue={valor ?? ''} className="campo">
        {opciones.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </div>
  );
}
