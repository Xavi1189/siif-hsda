/** Importa el catálogo del SIHO desde la terminal, a nombre del primer administrador. Equivale al botón de Configuración. */
import fs from 'node:fs';
import { crearConexion, migrar } from '../lib/db-core';
import { asignarGruposTerapeuticos, combinarCortes, importarCatalogoSiho, type CorteSiho, type GruposPorClave } from '../lib/siho';

(async () => {
  const db = await crearConexion({ url: process.env.DATABASE_URL || undefined, dirLocal: process.env.SIIF_DIR_LOCAL || '.siif-local' });
  await migrar(db);
  const admin = (await db.query<{ id: string }>(`SELECT id FROM usuarios WHERE rol = 'administrador' AND activo ORDER BY creado LIMIT 1`)).rows[0];
  if (!admin) { console.error('Primero crea un administrador (npm run crear-admin o /instalacion).'); process.exit(1); }
  const leer = <T,>(p: string) => JSON.parse(fs.readFileSync(p, 'utf8')) as T;
  const corte = combinarCortes(leer<CorteSiho>('data/siho-catalogo-2026-10-15.json'), leer<CorteSiho>('data/siho-catalogo-2026-12-08.json'));
  const actor = { id: admin.id, rol: 'administrador' as const };
  const r = await db.tx(async (tx) => ({ ...(await importarCatalogoSiho(tx, actor, corte)), gruposAsignados:
    (await asignarGruposTerapeuticos(tx, actor, leer<GruposPorClave>('data/grupos-terapeuticos-2026-10-15.json')))
    + (await asignarGruposTerapeuticos(tx, actor, leer<GruposPorClave>('data/grupos-terapeuticos-2026-12-08.json'))) }));
  console.log('Importación SIHO:', r);
  await db.cerrar();
})().catch((e) => { console.error('Error:', e.message ?? e); process.exit(1); });
