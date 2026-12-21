-- Esquema del servicio de cartera de Amparo.
-- Todos los montos se guardan en centavos (entero) para evitar errores de redondeo.
-- Las fechas locales (fecha_pago, fecha_cancelacion) son la fecha del evento
-- expresada en la zona horaria del comercio: es la que se compara con el dia de cobro.

CREATE TABLE IF NOT EXISTS clientes (
  documento             TEXT PRIMARY KEY,
  documento_normalizado TEXT NOT NULL UNIQUE,
  nombre                TEXT NOT NULL,
  plan                  TEXT NOT NULL,
  valor_plan_cents      BIGINT NOT NULL CHECK (valor_plan_cents > 0),
  fecha_inicio          DATE NOT NULL,
  dia_cobro             INTEGER NOT NULL CHECK (dia_cobro BETWEEN 1 AND 31),
  subscription_id       TEXT NOT NULL UNIQUE,
  creado_en             TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Un renglon por evento aplicado. El id es la clave natural de idempotencia:
-- la pasarela reintenta el mismo evento conservando su id.
CREATE TABLE IF NOT EXISTS eventos (
  id          TEXT PRIMARY KEY,
  api_version TEXT NOT NULL,
  tipo        TEXT NOT NULL,
  created_at  TIMESTAMPTZ,
  recibido_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  payload     JSONB NOT NULL,
  fecha_evento DATE,              -- fecha local del evento (zona del comercio)
  resultado   TEXT NOT NULL DEFAULT 'aplicado',
  detalle     TEXT
);

-- Bitacora de cada entrega recibida, incluidos los duplicados.
-- Permite ver que la pasarela reintento un evento.
CREATE TABLE IF NOT EXISTS recepciones (
  id          BIGSERIAL PRIMARY KEY,
  evento_id   TEXT,
  api_version TEXT,
  tipo        TEXT,
  resultado   TEXT NOT NULL,
  recibido_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Un pago aprobado. payment_id es la clave natural: si la pasarela reemite
-- el evento con un id nuevo, el pago no se duplica.
CREATE TABLE IF NOT EXISTS pagos (
  payment_id      TEXT PRIMARY KEY,
  subscription_id TEXT,
  documento       TEXT,            -- documento normalizado (solo digitos)
  documento_asis  TEXT,            -- documento tal como lo envio la pasarela
  monto_cents     BIGINT NOT NULL,
  moneda          TEXT,
  periodo         TEXT NOT NULL,   -- AAAA-MM
  paid_at         TIMESTAMPTZ,
  fecha_pago      DATE,            -- fecha local del cobro (zona del comercio)
  api_version     TEXT NOT NULL,
  evento_id       TEXT REFERENCES eventos(id)
);

CREATE TABLE IF NOT EXISTS devoluciones (
  refund_id    TEXT PRIMARY KEY,
  payment_id   TEXT,
  monto_cents  BIGINT NOT NULL,
  moneda       TEXT,
  motivo       TEXT,
  refunded_at  TIMESTAMPTZ,
  fecha_devolucion DATE,
  evento_id    TEXT REFERENCES eventos(id)
);

-- Un intento de cobro rechazado. La clave es el evento: un intento fallido
-- sin payment_id no se puede identificar por su intento.
CREATE TABLE IF NOT EXISTS cobros_fallidos (
  evento_id       TEXT PRIMARY KEY REFERENCES eventos(id),
  payment_id      TEXT,
  subscription_id TEXT,
  documento       TEXT,
  monto_cents     BIGINT,
  billing_period  TEXT,
  failure_code    TEXT,
  failed_at       TIMESTAMPTZ,
  fecha_fallo     DATE
);

CREATE TABLE IF NOT EXISTS cancelaciones (
  subscription_id  TEXT PRIMARY KEY,
  documento        TEXT,
  motivo           TEXT,
  effective_at     TIMESTAMPTZ,
  fecha_cancelacion DATE,
  evento_id        TEXT REFERENCES eventos(id)
);

-- Tipos de evento que la pasarela no documenta (puede agregarlos sin aviso).
CREATE TABLE IF NOT EXISTS eventos_otros (
  evento_id   TEXT PRIMARY KEY REFERENCES eventos(id),
  tipo        TEXT NOT NULL,
  created_at  TIMESTAMPTZ,
  fecha_evento DATE,
  payload     JSONB NOT NULL
);

-- Para bases creadas antes de que existiera la columna.
ALTER TABLE eventos       ADD COLUMN IF NOT EXISTS fecha_evento DATE;
ALTER TABLE eventos_otros ADD COLUMN IF NOT EXISTS fecha_evento DATE;

CREATE INDEX IF NOT EXISTS idx_pagos_suscripcion   ON pagos (subscription_id, periodo);
CREATE INDEX IF NOT EXISTS idx_pagos_periodo        ON pagos (periodo);
CREATE INDEX IF NOT EXISTS idx_devoluciones_pago    ON devoluciones (payment_id);
CREATE INDEX IF NOT EXISTS idx_fallidos_suscripcion ON cobros_fallidos (subscription_id, billing_period);
CREATE INDEX IF NOT EXISTS idx_recepciones_evento   ON recepciones (evento_id);
CREATE INDEX IF NOT EXISTS idx_eventos_tipo         ON eventos (tipo);
