import { consultar, consultarUna } from '../db.js';
import { config } from '../config.js';

/**
 * Base comun de los reportes de cartera.
 *
 * Decisiones de calculo (documentadas en DECISIONES.md):
 *  - Un periodo se vuelve exigible el dia de cobro del cliente; el primero, el dia
 *    en que inicio el plan.
 *  - Un periodo queda cubierto si tiene al menos un pago aprobado que no se haya
 *    devuelto por completo. Una devolucion parcial no lo descubre.
 *  - Si la suscripcion se cancelo, los periodos cuyo dia de exigibilidad es
 *    posterior a la cancelacion no son exigibles.
 *  - Los montos son centavos; "neto" es lo cobrado menos lo devuelto.
 */
export const CTE_CARTERA = `WITH params AS (
  SELECT $1::date AS corte
),
periodos AS (
  SELECT c.documento,
         c.subscription_id,
         to_char(date_trunc('month', s.periodo), 'YYYY-MM') AS periodo,
         CASE
           WHEN date_trunc('month', s.periodo)::date = date_trunc('month', c.fecha_inicio)::date
             THEN c.fecha_inicio
           ELSE make_date(
                  EXTRACT(YEAR FROM s.periodo)::int,
                  EXTRACT(MONTH FROM s.periodo)::int,
                  least(c.dia_cobro,
                        (EXTRACT(DAY FROM (date_trunc('month', s.periodo) + interval '1 month' - interval '1 day')))::int))
         END AS fecha_exigencia
  FROM clientes c
  CROSS JOIN LATERAL generate_series(
      date_trunc('month', c.fecha_inicio)::timestamp,
      date_trunc('month', (SELECT corte FROM params))::timestamp,
      interval '1 month'
  ) AS s(periodo)
),
periodos_exigibles AS (
  SELECT p.documento, p.subscription_id, p.periodo, p.fecha_exigencia
  FROM periodos p
  LEFT JOIN cancelaciones cn ON cn.subscription_id = p.subscription_id
  WHERE p.fecha_exigencia <= (SELECT corte FROM params)
    AND (
      cn.fecha_cancelacion IS NULL
      OR cn.fecha_cancelacion > (SELECT corte FROM params)
      OR p.fecha_exigencia < cn.fecha_cancelacion
    )
),
pagos_con_cliente AS (
  SELECT p.payment_id,
         p.subscription_id,
         p.documento,
         p.documento_asis,
         p.monto_cents,
         p.moneda,
         p.periodo,
         p.paid_at,
         p.fecha_pago,
         p.api_version,
         p.evento_id,
         COALESCE(c1.subscription_id, c2.subscription_id) AS cliente_suscripcion,
         COALESCE(c1.documento, c2.documento)             AS cliente_documento,
         COALESCE(c1.documento_normalizado, c2.documento_normalizado) AS cliente_doc_normalizado,
         COALESCE(c1.nombre, c2.nombre)                   AS cliente_nombre
  FROM pagos p
  LEFT JOIN clientes c1 ON c1.subscription_id = p.subscription_id
  LEFT JOIN clientes c2 ON c2.documento_normalizado = p.documento
),
pagos_movimiento AS (
  SELECT pc.*,
         COALESCE(d.devuelto, 0)::bigint AS devuelto
  FROM pagos_con_cliente pc
  LEFT JOIN LATERAL (
    SELECT SUM(r.monto_cents) AS devuelto
    FROM devoluciones r
    WHERE r.payment_id = pc.payment_id
      AND r.fecha_devolucion <= (SELECT corte FROM params)
  ) d ON TRUE
  WHERE pc.cliente_documento IS NOT NULL
    AND pc.fecha_pago <= (SELECT corte FROM params)
),
periodo_resumen AS (
  SELECT cliente_suscripcion AS subscription_id,
         periodo,
         SUM(monto_cents)::bigint AS cobrado,
         SUM(devuelto)::bigint AS devuelto,
         (SUM(monto_cents) - SUM(devuelto))::bigint AS neto,
         COUNT(*)::int AS num_pagos,
         BOOL_OR(monto_cents - devuelto > 0) AS cubierto
  FROM pagos_movimiento
  GROUP BY 1, 2
),
cliente_periodo AS (
  SELECT pe.documento,
         pe.subscription_id,
         pe.periodo,
         pe.fecha_exigencia,
         COALESCE(pr.cobrado, 0)::bigint   AS cobrado,
         COALESCE(pr.devuelto, 0)::bigint  AS devuelto,
         COALESCE(pr.neto, 0)::bigint      AS neto,
         COALESCE(pr.num_pagos, 0)::int    AS num_pagos,
         COALESCE(pr.cubierto, false)      AS cubierto
  FROM periodos_exigibles pe
  LEFT JOIN periodo_resumen pr
         ON pr.subscription_id = pe.subscription_id
        AND pr.periodo = pe.periodo
),
cliente_resumen AS (
  SELECT documento,
         COUNT(*)::int AS num_periodos,
         COUNT(*) FILTER (WHERE NOT cubierto)::int AS num_periodos_sin_cobrar,
         COALESCE(ARRAY_AGG(periodo ORDER BY periodo) FILTER (WHERE NOT cubierto), ARRAY[]::text[]) AS periodos_sin_cobrar
  FROM cliente_periodo
  GROUP BY documento
),
cliente_dinero AS (
  SELECT cliente_documento AS documento,
         SUM(monto_cents)::bigint AS cobrado,
         SUM(devuelto)::bigint AS devuelto,
         (SUM(monto_cents) - SUM(devuelto))::bigint AS neto
  FROM pagos_movimiento
  GROUP BY 1
)`;

export type Estado = 'Al día' | 'En mora' | 'Cancelado';

export interface ClienteCartera {
  documento: string;
  nombre: string;
  plan: string;
  valor_plan_cents: number;
  fecha_inicio: string;
  dia_cobro: number;
  subscription_id: string;
  estado: Estado;
  fecha_cancelacion: string | null;
  motivo_cancelacion: string | null;
  num_periodos: number;
  num_periodos_sin_cobrar: number;
  periodos_sin_cobrar: string[];
  saldo_cobrar_cents: number;
  cobrado_cents: number;
  devuelto_cents: number;
  neto_cents: number;
}

export interface ResumenCartera {
  corte: string;
  total_clientes: number;
  al_dia: number;
  en_mora: number;
  cancelados: number;
  clientes_en_mora: number;
  saldo_cobrar_cents: number;
  recaudo_neto_cents: number;
 periodos_exigibles: number;
}

export async function cartera(corte: string): Promise<{ resumen: ResumenCartera; clientes: ClienteCartera[] }> {
  const clientes = await consultar<ClienteCartera>(
    `${CTE_CARTERA}
     SELECT c.documento,
            c.nombre,
            c.plan,
            c.valor_plan_cents,
            c.fecha_inicio,
            c.dia_cobro,
            c.subscription_id,
            cn.fecha_cancelacion,
            cn.motivo AS motivo_cancelacion,
            COALESCE(cr.num_periodos, 0) AS num_periodos,
            COALESCE(cr.num_periodos_sin_cobrar, 0) AS num_periodos_sin_cobrar,
            COALESCE(cr.periodos_sin_cobrar, ARRAY[]::text[]) AS periodos_sin_cobrar,
            COALESCE(cd.cobrado, 0)::bigint AS cobrado_cents,
            COALESCE(cd.devuelto, 0)::bigint AS devuelto_cents,
            COALESCE(cd.neto, 0)::bigint AS neto_cents,
            CASE
              WHEN cn.fecha_cancelacion IS NOT NULL
                   AND cn.fecha_cancelacion <= (SELECT corte FROM params) THEN 'Cancelado'
              WHEN COALESCE(cr.num_periodos_sin_cobrar, 0) > 0 THEN 'En mora'
              ELSE 'Al día'
            END AS estado,
            (COALESCE(cr.num_periodos_sin_cobrar, 0) * c.valor_plan_cents)::bigint AS saldo_cobrar_cents
     FROM clientes c
     LEFT JOIN cliente_resumen cr ON cr.documento = c.documento
     LEFT JOIN cliente_dinero  cd ON cd.documento = c.documento
     LEFT JOIN cancelaciones cn ON cn.subscription_id = c.subscription_id
     ORDER BY (COALESCE(cr.num_periodos_sin_cobrar, 0) > 0) DESC, c.nombre`,
    [corte],
  );

  const resumen: ResumenCartera = {
    corte,
    total_clientes: clientes.length,
    al_dia: clientes.filter((c) => c.estado === 'Al día').length,
    en_mora: clientes.filter((c) => c.estado === 'En mora').length,
    cancelados: clientes.filter((c) => c.estado === 'Cancelado').length,
    clientes_en_mora: clientes.filter((c) => c.num_periodos_sin_cobrar > 0).length,
    saldo_cobrar_cents: clientes.reduce((s, c) => s + Number(c.saldo_cobrar_cents), 0),
    recaudo_neto_cents: clientes.reduce((s, c) => s + Number(c.neto_cents), 0),
    periodos_exigibles: clientes.reduce((s, c) => s + c.num_periodos, 0),
  };

  return { resumen, clientes };
}

export interface PeriodoDetalle {
  periodo: string;
  fecha_exigencia: string;
  cobrado_cents: number;
  devuelto_cents: number;
  neto_cents: number;
  num_pagos: number;
  cubierto: boolean;
  intentos_fallidos: unknown[];
  pagos: unknown[];
}

export interface DetalleCliente {
  cliente: ClienteCartera;
  periodos: PeriodoDetalle[];
  cobros_fuera_de_periodo: unknown[];
}

export async function detalleCliente(documento: string, corte: string): Promise<DetalleCliente | undefined> {
  const { clientes } = await cartera(corte);
  const cliente = clientes.find((c) => c.documento === documento);
  if (!cliente) return undefined;

  const periodos = await consultar<PeriodoDetalle>(
    `${CTE_CARTERA}
     SELECT cp.periodo,
            cp.fecha_exigencia,
            cp.cobrado AS cobrado_cents,
            cp.devuelto AS devuelto_cents,
            cp.neto AS neto_cents,
            cp.num_pagos,
            cp.cubierto,
            COALESCE((
              SELECT jsonb_agg(jsonb_build_object(
                       'payment_id', f.payment_id,
                       'codigo', f.failure_code,
                       'fecha', f.fecha_fallo,
                       'monto_cents', f.monto_cents)
                     ORDER BY f.fecha_fallo)
              FROM cobros_fallidos f
              WHERE f.billing_period = cp.periodo
                AND f.fecha_fallo <= (SELECT corte FROM params)
                AND (f.subscription_id = cp.subscription_id
                     OR f.documento = (SELECT documento_normalizado FROM clientes WHERE documento = $2))
            ), '[]'::jsonb) AS intentos_fallidos,
            COALESCE((
              SELECT jsonb_agg(jsonb_build_object(
                       'payment_id', pm.payment_id,
                       'monto_cents', pm.monto_cents,
                       'devuelto_cents', pm.devuelto,
                       'neto_cents', pm.monto_cents - pm.devuelto,
                       'fecha', pm.fecha_pago,
                       'api_version', pm.api_version,
                       'evento_id', pm.evento_id)
                     ORDER BY pm.fecha_pago)
              FROM pagos_movimiento pm
              WHERE pm.cliente_suscripcion = cp.subscription_id
                AND pm.periodo = cp.periodo
            ), '[]'::jsonb) AS pagos
     FROM cliente_periodo cp
     WHERE cp.documento = $2
     ORDER BY cp.periodo`,
    [corte, documento],
  );

  const cobros_fuera_de_periodo = await consultar(
    `${CTE_CARTERA}
     SELECT pm.payment_id,
            pm.periodo,
            pm.monto_cents,
            pm.devuelto AS devuelto_cents,
            (pm.monto_cents - pm.devuelto) AS neto_cents,
            pm.fecha_pago,
            pm.evento_id
     FROM pagos_movimiento pm
     WHERE pm.cliente_suscripcion = $2
       AND NOT EXISTS (
         SELECT 1 FROM cliente_periodo cp
         WHERE cp.subscription_id = pm.cliente_suscripcion AND cp.periodo = pm.periodo)
     ORDER BY pm.periodo`,
    [corte, cliente.subscription_id],
  );

  return { cliente, periodos, cobros_fuera_de_periodo };
}

export interface RecaudoPeriodo {
  periodo: string;
  cobrado_cents: number;
  devuelto_cents: number;
  neto_cents: number;
  clientes: number;
  periodos_sin_cobrar: number;
}

export async function recaudoPorPeriodo(corte: string): Promise<RecaudoPeriodo[]> {
  return consultar<RecaudoPeriodo>(
    `${CTE_CARTERA}
     SELECT p.periodo,
            SUM(p.cobrado)::bigint AS cobrado_cents,
            SUM(p.devuelto)::bigint AS devuelto_cents,
            (SUM(p.cobrado) - SUM(p.devuelto))::bigint AS neto_cents,
            COUNT(*)::int AS clientes,
            (SELECT COUNT(*)::int FROM cliente_periodo cp2
              WHERE cp2.periodo = p.periodo AND NOT cp2.cubierto) AS periodos_sin_cobrar
     FROM (
       SELECT cp.periodo, cp.cobrado, cp.devuelto, cp.neto
       FROM cliente_periodo cp
       UNION ALL
       SELECT pm.periodo, pm.monto_cents, pm.devuelto, (pm.monto_cents - pm.devuelto)
       FROM pagos_movimiento pm
       WHERE NOT EXISTS (
         SELECT 1 FROM cliente_periodo cp2
         WHERE cp2.subscription_id = pm.subscription_id AND cp2.periodo = pm.periodo)
     ) p
     GROUP BY p.periodo
     ORDER BY p.periodo`,
    [corte],
  );
}

export interface EventoReciente {
  id: string;
  tipo: string;
  api_version: string;
  created_at: string | null;
  recibido_en: string;
  resultado: string;
  detalle: string | null;
  veces_recibido: number;
}

export async function eventosRecientes(limite = 100): Promise<EventoReciente[]> {
  return consultar<EventoReciente>(
    `SELECT e.id,
            e.tipo,
            e.api_version,
            e.created_at,
            e.recibido_en,
            e.resultado,
            e.detalle,
            (SELECT COUNT(*)::int FROM recepciones r WHERE r.evento_id = e.id) AS veces_recibido
     FROM eventos e
     ORDER BY e.recibido_en DESC, e.id
     LIMIT $1`,
    [limite],
  );
}

export async function cortesUsados(): Promise<string[]> {
  const filas = await consultar<{ periodo: string }>(
    `SELECT DISTINCT periodo FROM pagos ORDER BY periodo`,
  );
  return filas.map((f) => f.periodo);
}

export const fechaCortePorDefecto = config.fechaCortePorDefecto;
