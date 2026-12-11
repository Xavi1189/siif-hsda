-- 007 · Reabastecimiento: parámetros del modelo de máximos, mínimos y punto de reorden (11/12/2026).
-- El consumo histórico viene del archivo de máximos y mínimos de la farmacia (jun-2025 a dic-2026).
-- Mínimo, máximo y punto de reorden NO se guardan: se calculan al consultar, contra la existencia del momento.

CREATE TABLE reorden_config (
  id                smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  lead_time_dias    integer       NOT NULL DEFAULT 5    CHECK (lead_time_dias BETWEEN 0 AND 365),
  revision_dias     integer       NOT NULL DEFAULT 7    CHECK (revision_dias BETWEEN 0 AND 365),
  z_critico         numeric(4,2)  NOT NULL DEFAULT 2.33 CHECK (z_critico BETWEEN 0 AND 5),
  z_moderado        numeric(4,2)  NOT NULL DEFAULT 1.96 CHECK (z_moderado BETWEEN 0 AND 5),
  z_estandar        numeric(4,2)  NOT NULL DEFAULT 1.65 CHECK (z_estandar BETWEEN 0 AND 5),
  meses_minimos     integer       NOT NULL DEFAULT 3    CHECK (meses_minimos BETWEEN 1 AND 36),
  fuente            text,
  fecha_corte       date,
  actualizado       timestamptz   NOT NULL DEFAULT now(),
  actualizado_por   uuid REFERENCES usuarios(id)
);
INSERT INTO reorden_config (id) VALUES (1);

-- Consumo por producto (en unidad mínima), para todo el hospital (ambas farmacias)
CREATE TABLE reorden_consumo (
  producto_id        integer PRIMARY KEY REFERENCES productos(id),
  consumo_prom_mes   numeric(14,4) NOT NULL CHECK (consumo_prom_mes >= 0),
  desv_est           numeric(14,4) NOT NULL CHECK (desv_est >= 0),
  meses_dato         integer       NOT NULL CHECK (meses_dato >= 0),
  -- Existencia del archivo de la farmacia: se usa solo mientras el producto no tenga movimientos en el kárdex
  existencia_ref     integer       NOT NULL DEFAULT 0 CHECK (existencia_ref >= 0),
  fecha_ref          date,
  -- Clasificación del archivo de la farmacia; se suma a la del catálogo del SIIF (controlado y etiquetas)
  ref_controlado     boolean NOT NULL DEFAULT false,
  ref_refrigerado    boolean NOT NULL DEFAULT false,
  ref_alto_riesgo    boolean NOT NULL DEFAULT false,
  ref_lasa           boolean NOT NULL DEFAULT false,
  proveedor          text,
  actualizado        timestamptz NOT NULL DEFAULT now()
);
