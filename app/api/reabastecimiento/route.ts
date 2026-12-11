import { NextResponse, type NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { usuarioActual } from '@/lib/servidor';
import { tienePermiso } from '@/lib/permisos';
import { ESTADOS_REORDEN, tableroReabasto, type FilaReabasto } from '@/lib/reabastecimiento';

export const dynamic = 'force-dynamic';

/**
 * GET /api/reabastecimiento — estado de reabastecimiento calculado contra la existencia del momento.
 * Requiere sesión iniciada del SIIF (cookie) y permiso de consulta del catálogo. Nunca se cachea.
 * Parámetros opcionales: estado (urgente, reordenar, ok, exceso, insuficiente, sin_movimiento, sin_datos, alertas, todos),
 * marca (critico, controlado, alto_riesgo, lasa, refrigerado), clave, q, formato=csv.
 */
export async function GET(req: NextRequest) {
  const u = await usuarioActual();
  if (!u || u.debe_cambiar_contrasena) return NextResponse.json({ error: 'Inicia sesión en el SIIF.' }, { status: 401, headers: SIN_CACHE });
  if (!tienePermiso(u.rol, 'catalogo.ver')) return NextResponse.json({ error: 'Sin permiso para consultar el catálogo.' }, { status: 403, headers: SIN_CACHE });

  const p = req.nextUrl.searchParams;
  const estado = p.get('estado') ?? 'todos', marca = p.get('marca') ?? '', clave = p.get('clave');
  const q = (p.get('q') ?? '').toUpperCase().trim().split(/\s+/).filter(Boolean);
  const { config, filas } = await tableroReabasto(await db());
  const lista = filas
    .filter((f) => estado === 'todos' || (estado === 'alertas' ? f.estado === 'urgente' || f.estado === 'reordenar' : f.estado === estado))
    .filter((f) => !marca || (marca === 'critico' ? f.nivel === 'critico' : (f as unknown as Record<string, unknown>)[marca] === true))
    .filter((f) => !clave || f.clave === clave)
    .filter((f) => q.every((t) => (f.clave ?? '').includes(t) || f.descripcion.toUpperCase().includes(t)));

  if (p.get('formato') === 'csv') {
    const cols: [string, (f: FilaReabasto) => unknown][] = [
      ['Clave', (f) => f.clave], ['Descripción', (f) => f.descripcion], ['Unidad', (f) => f.unidad_minima], ['Estado', (f) => ESTADOS_REORDEN[f.estado].texto],
      ['Existencia', (f) => f.existencia], ['Fuente existencia', (f) => f.fuente_existencia === 'kardex' ? 'Kárdex SIIF' : `Referencia ${f.fecha_ref ?? ''}`.trim()],
      ['Existencia Hospitalaria', (f) => f.existencia_hosp], ['Existencia Urgencias', (f) => f.existencia_urg],
      ['Mínimo', (f) => Math.ceil(f.minimo)], ['Punto de reorden', (f) => Math.ceil(f.punto_reorden)], ['Máximo', (f) => Math.ceil(f.maximo)],
      ['Sugerido a pedir', (f) => f.sugerido], ['Costo unitario', (f) => f.costo_unitario], ['Costo sugerido', (f) => Math.round(f.sugerido * f.costo_unitario * 100) / 100],
      ['Días de cobertura', (f) => f.dias_cobertura], ['Consumo prom./mes', (f) => f.consumo_prom_mes], ['Desv. estándar', (f) => f.desv_est], ['Meses con dato', (f) => f.meses_dato],
      ['Nivel', (f) => f.nivel], ['Controlado', (f) => f.controlado ? 'Sí' : ''], ['Alto riesgo', (f) => f.alto_riesgo ? 'Sí' : ''], ['LASA', (f) => f.lasa ? 'Sí' : ''],
      ['Cadena fría', (f) => f.refrigerado ? 'Sí' : ''], ['Proveedor', (f) => f.proveedor],
    ];
    const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const csv = '﻿' + [cols.map((c) => c[0]).join(','), ...lista.map((f) => cols.map(([, g]) => esc(g(f))).join(','))].join('\r\n');
    const hoy = new Date().toISOString().slice(0, 10);
    return new NextResponse(csv, { headers: { ...SIN_CACHE, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="reabastecimiento-${hoy}.csv"` } });
  }
  return NextResponse.json({ generado: new Date().toISOString(), parametros: config, total: lista.length, filas: lista }, { headers: SIN_CACHE });
}

const SIN_CACHE = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
