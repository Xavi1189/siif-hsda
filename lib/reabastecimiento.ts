import type { Tx } from './db-core';
import { auditar } from './auditoria';
import { ErrorPermiso, tienePermiso } from './permisos';
import type { Actor } from './catalogo';

/**
 * Reabastecimiento: máximos, mínimos y punto de reorden calculados al momento contra la existencia actual.
 * Mismas fórmulas que el archivo de máximos y mínimos de la farmacia:
 *   Stock de seguridad (= Mínimo) = Z × desv. estándar mensual × √(tiempo de entrega / 30)
 *   Punto de reorden = consumo diario × tiempo de entrega + stock de seguridad
 *   Máximo = consumo diario × (tiempo de entrega + intervalo de revisión) + stock de seguridad
 *   Sugerido a pedir = Máximo − existencia (si la existencia está en o bajo el punto de reorden)
 */

export interface ConfigReorden {
  lead_time_dias: number; revision_dias: number; z_critico: number; z_moderado: number; z_estandar: number; meses_minimos: number;
  fuente: string | null; fecha_corte: string | null;
}

export type Nivel = 'critico' | 'moderado' | 'estandar';
export type EstadoReorden = 'urgente' | 'reordenar' | 'ok' | 'exceso' | 'insuficiente' | 'sin_movimiento' | 'sin_datos';

export const ESTADOS_REORDEN: Record<EstadoReorden, { texto: string; tono: 'peligro' | 'alerta' | 'exito' | 'info' | 'neutro'; ayuda: string }> = {
  urgente: { texto: 'Urgente', tono: 'peligro', ayuda: 'Existencia en o bajo el mínimo: reabastecer de inmediato.' },
  reordenar: { texto: 'Reordenar', tono: 'alerta', ayuda: 'Existencia en o bajo el punto de reorden: generar pedido.' },
  ok: { texto: 'OK', tono: 'exito', ayuda: 'Existencia entre el punto de reorden y el máximo.' },
  exceso: { texto: 'Exceso', tono: 'info', ayuda: 'Existencia arriba del máximo.' },
  insuficiente: { texto: 'Dato insuficiente', tono: 'neutro', ayuda: 'Menos meses con consumo que el mínimo configurado: no se fuerza una alerta.' },
  sin_movimiento: { texto: 'Sin consumo', tono: 'neutro', ayuda: 'No registró consumo en el periodo analizado.' },
  sin_datos: { texto: 'Sin historial', tono: 'neutro', ayuda: 'Producto sin historial de consumo cargado.' },
};

export interface EntradaCalculo {
  consumo_prom_mes: number | null; desv_est: number | null; meses_dato: number | null;
  existencia: number; nivel: Nivel;
}
export interface ResultadoCalculo {
  z: number; consumo_diario: number; stock_seguridad: number; minimo: number; punto_reorden: number; maximo: number;
  estado: EstadoReorden; sugerido: number; dias_cobertura: number | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function zDe(c: Pick<ConfigReorden, 'z_critico' | 'z_moderado' | 'z_estandar'>, nivel: Nivel): number {
  return nivel === 'critico' ? Number(c.z_critico) : nivel === 'moderado' ? Number(c.z_moderado) : Number(c.z_estandar);
}

/** Nivel de servicio: crítico (controlado, alto riesgo o LASA), moderado (cadena fría), estándar (el resto). */
export function nivelDe(f: { controlado: boolean; alto_riesgo: boolean; lasa: boolean; refrigerado: boolean }): Nivel {
  if (f.controlado || f.alto_riesgo || f.lasa) return 'critico';
  if (f.refrigerado) return 'moderado';
  return 'estandar';
}

export function calcularReorden(c: ConfigReorden, e: EntradaCalculo): ResultadoCalculo {
  const z = zDe(c, e.nivel);
  const prom = Number(e.consumo_prom_mes ?? 0), sd = Number(e.desv_est ?? 0), meses = Number(e.meses_dato ?? 0);
  const diario = prom / 30;
  const ss = z * sd * Math.sqrt(c.lead_time_dias / 30);
  const pr = diario * c.lead_time_dias + ss;
  const max = diario * (c.lead_time_dias + c.revision_dias) + ss;
  const ex = e.existencia;
  let estado: EstadoReorden;
  if (e.consumo_prom_mes === null) estado = 'sin_datos';
  else if (meses === 0) estado = 'sin_movimiento';
  else if (meses < c.meses_minimos) estado = 'insuficiente';
  else if (ex <= ss) estado = 'urgente';
  else if (ex <= pr) estado = 'reordenar';
  else if (ex > max) estado = 'exceso';
  else estado = 'ok';
  const sugerido = estado === 'urgente' || estado === 'reordenar' ? Math.max(0, Math.ceil(max - ex)) : 0;
  return {
    z, consumo_diario: r2(diario), stock_seguridad: r2(ss), minimo: r2(ss), punto_reorden: r2(pr), maximo: r2(max), estado, sugerido,
    dias_cobertura: diario > 0 ? Math.floor(ex / diario) : null,
  };
}

export async function leerConfigReorden(q: Pick<Tx, 'query'>): Promise<ConfigReorden> {
  const r = await q.query<ConfigReorden>(
    `SELECT lead_time_dias, revision_dias, z_critico::float8 z_critico, z_moderado::float8 z_moderado, z_estandar::float8 z_estandar,
            meses_minimos, fuente, to_char(fecha_corte, 'YYYY-MM-DD') fecha_corte FROM reorden_config WHERE id = 1`);
  return r.rows[0];
}

export interface FilaReabasto extends ResultadoCalculo {
  producto_id: number; clave: string | null; descripcion: string; unidad_minima: string; grupo_terapeutico: string | null;
  costo_unitario: number; proveedor: string | null;
  controlado: boolean; alto_riesgo: boolean; lasa: boolean; refrigerado: boolean; nivel: Nivel;
  consumo_prom_mes: number | null; desv_est: number | null; meses_dato: number | null;
  existencia: number; existencia_hosp: number; existencia_urg: number;
  /** kardex: existencia real del SIIF; referencia: archivo de la farmacia (el producto aún no tiene movimientos) */
  fuente_existencia: 'kardex' | 'referencia';
  fecha_ref: string | null;
}

/**
 * Lee la existencia del momento (suma de ubicaciones surtibles de ambas farmacias; excluye cuarentena y tránsito)
 * y calcula el estado de cada producto activo.
 */
export async function tableroReabasto(q: Pick<Tx, 'query'>): Promise<{ config: ConfigReorden; filas: FilaReabasto[] }> {
  const config = await leerConfigReorden(q);
  const r = await q.query<{
    producto_id: number; clave: string | null; descripcion: string; unidad_minima: string; grupo_terapeutico: string | null; costo_unitario: string;
    controlado: boolean; alto_riesgo: boolean; lasa: boolean; refrigerado: boolean; proveedor: string | null;
    consumo_prom_mes: string | null; desv_est: string | null; meses_dato: number | null; existencia_ref: number | null; fecha_ref: string | null;
    con_kardex: boolean; ex_hosp: number; ex_urg: number;
  }>(
    `WITH ex AS (
       SELECT e.producto_id, a.codigo area, sum(e.cantidad)::int cantidad
         FROM existencias e JOIN ubicaciones u ON u.id = e.ubicacion_id JOIN areas a ON a.id = u.area_id
        WHERE u.permite_surtido AND NOT a.virtual GROUP BY 1, 2
     ), et AS (
       SELECT pe.producto_id,
              bool_or(e.codigo IN ('ALTO_RIESGO', 'ELECTROLITO_CONC')) alto_riesgo, bool_or(e.codigo = 'LASA') lasa, bool_or(e.codigo = 'CADENA_FRIA') frio
         FROM producto_etiquetas pe JOIN etiquetas e ON e.id = pe.etiqueta_id WHERE e.activa GROUP BY 1
     )
     SELECT p.id producto_id, p.clave, p.descripcion, p.unidad_minima, p.grupo_terapeutico, p.costo_unitario,
            (p.controlado OR coalesce(rc.ref_controlado, false)) controlado,
            (coalesce(et.alto_riesgo, false) OR coalesce(rc.ref_alto_riesgo, false)) alto_riesgo,
            (coalesce(et.lasa, false) OR coalesce(rc.ref_lasa, false)) lasa,
            (coalesce(et.frio, false) OR coalesce(rc.ref_refrigerado, false)) refrigerado,
            rc.proveedor,
            rc.consumo_prom_mes, rc.desv_est, rc.meses_dato, rc.existencia_ref, to_char(rc.fecha_ref, 'YYYY-MM-DD') fecha_ref,
            EXISTS (SELECT 1 FROM movimientos m WHERE m.producto_id = p.id) con_kardex,
            coalesce((SELECT cantidad FROM ex WHERE ex.producto_id = p.id AND ex.area = 'HOSP'), 0) ex_hosp,
            coalesce((SELECT cantidad FROM ex WHERE ex.producto_id = p.id AND ex.area = 'URG'), 0) ex_urg
       FROM productos p LEFT JOIN reorden_consumo rc ON rc.producto_id = p.id LEFT JOIN et ON et.producto_id = p.id
      WHERE p.estatus = 'activo'`);
  const filas = r.rows.map((x): FilaReabasto => {
    const nivel = nivelDe(x);
    const kardex = x.con_kardex;
    const existencia = kardex ? x.ex_hosp + x.ex_urg : Number(x.existencia_ref ?? 0);
    const consumo = x.consumo_prom_mes === null ? null : Number(x.consumo_prom_mes);
    const desv = x.desv_est === null ? null : Number(x.desv_est);
    const calc = calcularReorden(config, { consumo_prom_mes: consumo, desv_est: desv, meses_dato: x.meses_dato, existencia, nivel });
    return {
      ...calc, producto_id: x.producto_id, clave: x.clave, descripcion: x.descripcion, unidad_minima: x.unidad_minima, grupo_terapeutico: x.grupo_terapeutico,
      costo_unitario: Number(x.costo_unitario), proveedor: x.proveedor, controlado: x.controlado, alto_riesgo: x.alto_riesgo, lasa: x.lasa, refrigerado: x.refrigerado,
      nivel, consumo_prom_mes: consumo, desv_est: desv, meses_dato: x.meses_dato, existencia, existencia_hosp: x.ex_hosp, existencia_urg: x.ex_urg,
      fuente_existencia: kardex ? 'kardex' : 'referencia', fecha_ref: kardex ? null : x.fecha_ref,
    };
  });
  return { config, filas };
}

// ---------------------------------------------------------------------------
// Importación del consumo histórico (archivo de máximos y mínimos de la farmacia)
// ---------------------------------------------------------------------------

/** [consumo_prom_mes, desv_est, meses_dato, existencia_ref, controlado, refrigerado, alto_riesgo, lasa, proveedor] */
export type RenglonConsumo = [number, number, number, number, boolean, boolean, boolean, boolean, string];
export interface ArchivoConsumo {
  fuente: string; fecha_corte: string;
  parametros: Omit<ConfigReorden, 'fuente' | 'fecha_corte'>;
  claves: Record<string, RenglonConsumo>;
}
export interface ResumenConsumo { cargados: number; sinCatalogo: number; fecha_corte: string }

/**
 * Carga o reemplaza el consumo histórico por clave. Es idempotente: volver a importar el mismo archivo deja lo mismo.
 * Las claves que no existen en el catálogo del SIIF se omiten (se informan en el resumen).
 */
export async function importarConsumo(tx: Tx, a: Actor, d: ArchivoConsumo): Promise<ResumenConsumo> {
  if (!tienePermiso(a.rol, 'catalogo.importar')) throw new ErrorPermiso('catalogo.importar');
  const claves = Object.keys(d.claves);
  const col = <T>(i: number) => claves.map((c) => d.claves[c][i] as T);
  const r = await tx.query<{ n: string }>(
    `WITH t AS (
       SELECT * FROM unnest($1::text[], $2::numeric[], $3::numeric[], $4::int[], $5::int[], $6::bool[], $7::bool[], $8::bool[], $9::bool[], $10::text[])
         AS x(clave, prom, sd, meses, ex, ctrl, frio, ar, lasa, prov)
     ), ins AS (
       INSERT INTO reorden_consumo AS rc (producto_id, consumo_prom_mes, desv_est, meses_dato, existencia_ref, fecha_ref,
                                          ref_controlado, ref_refrigerado, ref_alto_riesgo, ref_lasa, proveedor, actualizado)
       SELECT p.id, t.prom, t.sd, t.meses, greatest(t.ex, 0), $11::date, t.ctrl, t.frio, t.ar, t.lasa, nullif(trim(t.prov), ''), now()
         FROM t JOIN productos p ON p.clave = t.clave
       ON CONFLICT (producto_id) DO UPDATE SET consumo_prom_mes = EXCLUDED.consumo_prom_mes, desv_est = EXCLUDED.desv_est,
         meses_dato = EXCLUDED.meses_dato, existencia_ref = EXCLUDED.existencia_ref, fecha_ref = EXCLUDED.fecha_ref,
         ref_controlado = EXCLUDED.ref_controlado, ref_refrigerado = EXCLUDED.ref_refrigerado, ref_alto_riesgo = EXCLUDED.ref_alto_riesgo,
         ref_lasa = EXCLUDED.ref_lasa, proveedor = EXCLUDED.proveedor, actualizado = now()
       RETURNING 1)
     SELECT count(*) n FROM ins`,
    [claves, col<number>(0), col<number>(1), col<number>(2), col<number>(3).map((v) => Math.round(v)), col<boolean>(4), col<boolean>(5), col<boolean>(6), col<boolean>(7), col<string>(8), d.fecha_corte]);
  const p = d.parametros;
  await tx.query(
    `UPDATE reorden_config SET lead_time_dias = $1, revision_dias = $2, z_critico = $3, z_moderado = $4, z_estandar = $5, meses_minimos = $6,
            fuente = $7, fecha_corte = $8, actualizado = now(), actualizado_por = $9 WHERE id = 1`,
    [p.lead_time_dias, p.revision_dias, p.z_critico, p.z_moderado, p.z_estandar, p.meses_minimos, d.fuente, d.fecha_corte, a.id]);
  const cargados = Number(r.rows[0].n);
  const resumen: ResumenConsumo = { cargados, sinCatalogo: claves.length - cargados, fecha_corte: d.fecha_corte };
  await auditar(tx, { usuarioId: a.id, accion: 'reabasto.importar_consumo', entidad: 'reabastecimiento', detalle: { fuente: d.fuente, ...resumen }, ip: a.ip });
  return resumen;
}
