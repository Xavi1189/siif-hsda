import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import crypto from 'node:crypto';
import type { Db } from '@/lib/db-core';
import type { Actor } from '@/lib/catalogo';
import { combinarCortes, importarCatalogoSiho, type CorteSiho } from '@/lib/siho';
import { calcularReorden, importarConsumo, leerConfigReorden, nivelDe, tableroReabasto, type ArchivoConsumo, type ConfigReorden } from '@/lib/reabastecimiento';
import { baseDePrueba, crearUsuarioPrueba } from './helpers';

const oct: CorteSiho = JSON.parse(fs.readFileSync('data/siho-catalogo-2026-10-15.json', 'utf8'));
const dic: CorteSiho = JSON.parse(fs.readFileSync('data/siho-catalogo-2026-12-08.json', 'utf8'));
const consumo: ArchivoConsumo = JSON.parse(fs.readFileSync('data/reorden-consumo-2026-12-11.json', 'utf8'));

const CFG: ConfigReorden = { lead_time_dias: 5, revision_dias: 7, z_critico: 2.33, z_moderado: 1.96, z_estandar: 1.65, meses_minimos: 3, fuente: null, fecha_corte: null };

describe('cálculo de máximos, mínimos y punto de reorden (mismas fórmulas que el Excel)', () => {
  it('GRATEN 10MG/10ML: 22.8 pzas/mes, desv. 26.09, 10 meses, nivel estándar', () => {
    const r = calcularReorden(CFG, { consumo_prom_mes: 22.8, desv_est: 26.0902, meses_dato: 10, existencia: 0, nivel: 'estandar' });
    const ss = 1.65 * 26.0902 * Math.sqrt(5 / 30);
    expect(r.stock_seguridad).toBeCloseTo(ss, 2);
    expect(r.minimo).toBe(r.stock_seguridad);
    expect(r.punto_reorden).toBeCloseTo((22.8 / 30) * 5 + ss, 2);
    expect(r.maximo).toBeCloseTo((22.8 / 30) * 12 + ss, 2);
    expect(r.estado).toBe('urgente');
    expect(r.sugerido).toBe(Math.ceil((22.8 / 30) * 12 + ss));
  });

  it('semáforo: urgente ≤ mínimo < reordenar ≤ P. reorden < OK ≤ máximo < exceso', () => {
    const base = { consumo_prom_mes: 300, desv_est: 60, meses_dato: 12, nivel: 'estandar' as const };
    const r = calcularReorden(CFG, { ...base, existencia: 0 });
    expect(calcularReorden(CFG, { ...base, existencia: Math.floor(r.minimo) }).estado).toBe('urgente');
    expect(calcularReorden(CFG, { ...base, existencia: Math.floor(r.punto_reorden) }).estado).toBe('reordenar');
    expect(calcularReorden(CFG, { ...base, existencia: Math.floor(r.maximo) }).estado).toBe('ok');
    expect(calcularReorden(CFG, { ...base, existencia: Math.ceil(r.maximo) + 1 }).estado).toBe('exceso');
    expect(calcularReorden(CFG, { ...base, existencia: Math.ceil(r.maximo) + 1 }).sugerido).toBe(0);
    expect(calcularReorden(CFG, { ...base, existencia: 100 }).dias_cobertura).toBe(10);
  });

  it('no fuerza alertas con pocos datos o sin consumo', () => {
    expect(calcularReorden(CFG, { consumo_prom_mes: 5, desv_est: 1, meses_dato: 2, existencia: 0, nivel: 'estandar' }).estado).toBe('insuficiente');
    expect(calcularReorden(CFG, { consumo_prom_mes: 0, desv_est: 0, meses_dato: 0, existencia: 0, nivel: 'estandar' }).estado).toBe('sin_movimiento');
    expect(calcularReorden(CFG, { consumo_prom_mes: null, desv_est: null, meses_dato: null, existencia: 0, nivel: 'estandar' }).estado).toBe('sin_datos');
  });

  it('nivel de servicio por riesgo clínico', () => {
    expect(nivelDe({ controlado: true, alto_riesgo: false, lasa: false, refrigerado: true })).toBe('critico');
    expect(nivelDe({ controlado: false, alto_riesgo: false, lasa: true, refrigerado: false })).toBe('critico');
    expect(nivelDe({ controlado: false, alto_riesgo: false, lasa: false, refrigerado: true })).toBe('moderado');
    expect(nivelDe({ controlado: false, alto_riesgo: false, lasa: false, refrigerado: false })).toBe('estandar');
    const a = calcularReorden(CFG, { consumo_prom_mes: 30, desv_est: 10, meses_dato: 6, existencia: 0, nivel: 'critico' });
    expect(a.z).toBe(2.33);
  });
});

describe('importación del consumo y tablero contra la existencia del momento', () => {
  let db: Db, admin: Actor, auxiliar: Actor;
  beforeAll(async () => {
    db = await baseDePrueba();
    admin = { id: await crearUsuarioPrueba(db, 'administrador'), rol: 'administrador' };
    auxiliar = { id: await crearUsuarioPrueba(db, 'auxiliar'), rol: 'auxiliar' };
    await db.tx((tx) => importarCatalogoSiho(tx, admin, combinarCortes(oct, dic)));
  });
  afterAll(async () => { await db.cerrar(); });

  it('solo quien puede importar el catálogo carga el consumo', async () => {
    await expect(db.tx((tx) => importarConsumo(tx, auxiliar, consumo))).rejects.toThrow(/permiso/i);
  });

  it('carga las claves que existen en el catálogo, omite las demás y es idempotente', async () => {
    const r = await db.tx((tx) => importarConsumo(tx, admin, consumo));
    expect(r.cargados).toBeGreaterThan(800);
    expect(r.cargados + r.sinCatalogo).toBe(Object.keys(consumo.claves).length);
    const r2 = await db.tx((tx) => importarConsumo(tx, admin, consumo));
    expect(r2.cargados).toBe(r.cargados);
    expect((await db.query<{ n: number }>('SELECT count(*)::int n FROM reorden_consumo')).rows[0].n).toBe(r.cargados);
    const c = await leerConfigReorden(db);
    expect(c.lead_time_dias).toBe(5); expect(c.revision_dias).toBe(7); expect(c.fecha_corte).toBe('2026-12-11');
    expect((await db.query<{ n: number }>(`SELECT count(*)::int n FROM auditoria WHERE accion = 'reabasto.importar_consumo'`)).rows[0].n).toBe(2);
  });

  it('sin kárdex usa la existencia de referencia; con kárdex usa la existencia real de las ubicaciones surtibles', async () => {
    const { filas } = await tableroReabasto(db);
    const g = filas.find((f) => f.clave === '1010100097')!;
    expect(g.fuente_existencia).toBe('referencia');
    expect(g.estado).toBe('urgente');

    // Entrada de 40 en Hospitalaria y 5 en cuarentena de Urgencias (no surtible)
    const prod = g.producto_id;
    const lote = (await db.query<{ id: number }>(`INSERT INTO lotes (producto_id, numero_lote, caducidad) VALUES ($1, 'P-1', '2028-01-31') RETURNING id`, [prod])).rows[0].id;
    const ub = async (area: string, cod: string) => (await db.query<{ id: number; area_id: number }>(
      `SELECT u.id, u.area_id FROM ubicaciones u JOIN areas a ON a.id = u.area_id WHERE a.codigo = $1 AND u.codigo = $2`, [area, cod])).rows[0];
    const gen = await ub('HOSP', 'GENERAL'), cua = await ub('URG', 'CUARENTENA');
    const concepto = (await db.query<{ id: number }>(`SELECT id FROM conceptos WHERE codigo = 'COMPRA'`)).rows[0].id;
    await db.tx(async (tx) => {
      const op = (await tx.query<{ id: string }>(`INSERT INTO operaciones (clave_idempotencia, concepto_id, area_id, usuario_id) VALUES ($1, $2, $3, $4) RETURNING id`,
        [crypto.randomUUID(), concepto, gen.area_id, admin.id])).rows[0].id;
      await tx.query(`INSERT INTO movimientos (operacion_id, ubicacion_id, lote_id, producto_id, cantidad) VALUES ($1, $2, $3, $4, 40), ($1, $5, $3, $4, 5)`, [op, gen.id, lote, prod, cua.id]);
    });
    const g2 = (await tableroReabasto(db)).filas.find((f) => f.producto_id === prod)!;
    expect(g2.fuente_existencia).toBe('kardex');
    expect(g2.existencia).toBe(40);
    expect(g2.existencia_hosp).toBe(40);
    expect(g2.existencia_urg).toBe(0);
    expect(g2.estado).toBe('exceso'); // máximo ≈ 26.7
    expect(g2.sugerido).toBe(0);
  });

  it('las etiquetas del catálogo del SIIF suben el nivel de servicio', async () => {
    const prod = (await db.query<{ id: number }>(`SELECT p.id FROM productos p JOIN reorden_consumo rc ON rc.producto_id = p.id
      WHERE NOT p.controlado AND NOT rc.ref_controlado AND NOT rc.ref_lasa AND NOT rc.ref_alto_riesgo AND NOT rc.ref_refrigerado LIMIT 1`)).rows[0].id;
    expect((await tableroReabasto(db)).filas.find((f) => f.producto_id === prod)!.nivel).toBe('estandar');
    await db.query(`INSERT INTO producto_etiquetas (producto_id, etiqueta_id) SELECT $1, id FROM etiquetas WHERE codigo = 'CADENA_FRIA'`, [prod]);
    expect((await tableroReabasto(db)).filas.find((f) => f.producto_id === prod)!.nivel).toBe('moderado');
    await db.query(`UPDATE productos SET controlado = true WHERE id = $1`, [prod]);
    expect((await tableroReabasto(db)).filas.find((f) => f.producto_id === prod)!.nivel).toBe('critico');
  });
});
