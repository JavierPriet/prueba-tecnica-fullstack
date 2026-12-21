import { consultar } from '../db.js';
import { CTE_CARTERA } from './consultas.js';

export type Severidad = 'alta' | 'media' | 'baja';

export interface CasoParaRevisar {
  codigo: string;
  severidad: Severidad;
  documento: string | null;
  cliente_nombre: string | null;
  titulo: string;
  detalle: string;
  evidencia: Record<string, unknown>;
}

/**
 * Situaciones que una persona de cartera deberia mirar.
 * Cada regla es determinista: sale de comparar los eventos con el padron de
 * clientes y con las reglas de negocio, no de un heuristic "parece raro".
 */
export async function casosParaRevisar(corte: string): Promise<CasoParaRevisar[]> {
  return consultar<CasoParaRevisar>(
    `${CTE_CARTERA},
caso_pago_sin_cliente AS (
  SELECT 'pago_sin_cliente'::text AS codigo,
         'alta'::text AS severidad,
         NULL::text AS documento,
         NULL::text AS cliente_nombre,
         'Pago que no corresponde a ningun cliente'::text AS titulo,
         ('El pago ' || p.payment_id || ' (suscripcion ' || COALESCE(p.subscription_id, 'sin dato') ||
          ', documento ' || COALESCE(p.documento_asis, 'sin dato') || ') no tiene una suscripcion ni un documento registrado.')::text AS detalle,
         jsonb_build_object('payment_id', p.payment_id, 'subscription_id', p.subscription_id,
                            'documento', p.documento_asis, 'monto_cents', p.monto_cents,
                            'periodo', p.periodo, 'evento_id', p.evento_id) AS evidencia
  FROM pagos p
  WHERE NOT EXISTS (SELECT 1 FROM clientes c WHERE c.subscription_id = p.subscription_id)
    AND NOT EXISTS (SELECT 1 FROM clientes c WHERE c.documento_normalizado = p.documento)
),
caso_devolucion_sin_pago AS (
  SELECT 'devolucion_sin_pago'::text AS codigo,
         'alta'::text AS severidad,
         NULL::text AS documento,
         NULL::text AS cliente_nombre,
         'Devolucion de un pago que no aparece'::text AS titulo,
         ('Se devolvieron ' || r.monto_cents || ' centavos del pago ' || r.payment_id ||
          ' (motivo: ' || COALESCE(r.motivo, 'sin dato') || '), pero ese pago no llego en el flujo de eventos.')::text AS detalle,
         jsonb_build_object('refund_id', r.refund_id, 'payment_id', r.payment_id,
                            'monto_cents', r.monto_cents, 'motivo', r.motivo,
                            'fecha', r.fecha_devolucion, 'evento_id', r.evento_id) AS evidencia
  FROM devoluciones r
  WHERE NOT EXISTS (SELECT 1 FROM pagos p WHERE p.payment_id = r.payment_id)
),
caso_fallo_sin_atribuir AS (
  SELECT 'cobro_fallido_sin_atribuir'::text AS codigo,
         'media'::text AS severidad,
         NULL::text AS documento,
         NULL::text AS cliente_nombre,
         'Intento de cobro fallido que no se puede atribuir'::text AS titulo,
         ('El evento ' || f.evento_id || ' registra un cobro rechazado de ' ||
          COALESCE(f.monto_cents::text, 'un monto desconocido') ||
          ' centavos, pero no trae suscripcion ni documento: no se sabe a quien corresponde.')::text AS detalle,
         jsonb_build_object('evento_id', f.evento_id, 'monto_cents', f.monto_cents,
                            'codigo', f.failure_code, 'fecha', f.fecha_fallo) AS evidencia
  FROM cobros_fallidos f
  WHERE f.subscription_id IS NULL AND f.documento IS NULL
),
caso_pago_posterior_cancelacion AS (
  SELECT 'pago_posterior_a_cancelacion'::text AS codigo,
         'alta'::text AS severidad,
         pm.cliente_documento AS documento,
         pm.cliente_nombre AS cliente_nombre,
         'Cobro de un periodo que ya no estaba vigente'::text AS titulo,
         ('La suscripcion de ' || pm.cliente_nombre || ' se cancelo el ' || cn.fecha_cancelacion ||
          ', pero llego un cobro de ' || pm.monto_cents || ' centavos por el periodo ' || pm.periodo || '.')::text AS detalle,
         jsonb_build_object('payment_id', pm.payment_id, 'periodo', pm.periodo,
                            'monto_cents', pm.monto_cents, 'fecha_cancelacion', cn.fecha_cancelacion,
                            'evento_id', pm.evento_id) AS evidencia
  FROM pagos_movimiento pm
  JOIN cancelaciones cn ON cn.subscription_id = pm.cliente_suscripcion
  WHERE pm.periodo > to_char(cn.fecha_cancelacion, 'YYYY-MM')
),
caso_pago_anterior_inicio AS (
  SELECT 'pago_anterior_al_inicio'::text AS codigo,
         'media'::text AS severidad,
         pm.cliente_documento AS documento,
         pm.cliente_nombre AS cliente_nombre,
         'Cobro de un periodo anterior al inicio del plan'::text AS titulo,
         ('El plan de ' || pm.cliente_nombre || ' empezo el ' || c.fecha_inicio ||
          ', pero hay un cobro del periodo ' || pm.periodo || '.')::text AS detalle,
         jsonb_build_object('payment_id', pm.payment_id, 'periodo', pm.periodo,
                            'monto_cents', pm.monto_cents, 'fecha_inicio', c.fecha_inicio,
                            'evento_id', pm.evento_id) AS evidencia
  FROM pagos_movimiento pm
  JOIN clientes c ON c.documento = pm.cliente_documento
  WHERE pm.periodo < to_char(c.fecha_inicio, 'YYYY-MM')
),
caso_pago_anticipado AS (
  SELECT 'pago_anticipado'::text AS codigo,
         'baja'::text AS severidad,
         pm.cliente_documento AS documento,
         pm.cliente_nombre AS cliente_nombre,
         'Cobro de un periodo que todavia no esta exigible'::text AS titulo,
         ('Se cobraron ' || pm.monto_cents || ' centavos del periodo ' || pm.periodo ||
          ', que a la fecha de corte aun no es exigible para ' || pm.cliente_nombre || '.')::text AS detalle,
         jsonb_build_object('payment_id', pm.payment_id, 'periodo', pm.periodo,
                            'monto_cents', pm.monto_cents, 'evento_id', pm.evento_id) AS evidencia
  FROM pagos_movimiento pm
  WHERE pm.periodo > to_char((SELECT corte FROM params), 'YYYY-MM')
),
caso_doble_cobro AS (
  SELECT 'doble_cobro_periodo'::text AS codigo,
         'alta'::text AS severidad,
         pm.cliente_documento AS documento,
         pm.cliente_nombre AS cliente_nombre,
         'Mas de un cobro para el mismo periodo'::text AS titulo,
         ('El periodo ' || pm.periodo || ' de ' || pm.cliente_nombre || ' tiene ' ||
          COUNT(*)::text || ' cobros distintos (' || string_agg(pm.payment_id, ', ' ORDER BY pm.fecha_pago) ||
          '). Puede ser un cobro duplicado.')::text AS detalle,
         jsonb_build_object('periodo', pm.periodo, 'pagos',
           jsonb_agg(jsonb_build_object('payment_id', pm.payment_id, 'monto_cents', pm.monto_cents, 'fecha', pm.fecha_pago))) AS evidencia
  FROM pagos_movimiento pm
  GROUP BY pm.cliente_suscripcion, pm.cliente_documento, pm.cliente_nombre, pm.periodo
  HAVING COUNT(*) > 1
),
caso_monto_distinto AS (
  SELECT 'monto_distinto_al_plan'::text AS codigo,
         'media'::text AS severidad,
         pm.cliente_documento AS documento,
         pm.cliente_nombre AS cliente_nombre,
         'Cobro por un monto distinto al valor del plan'::text AS titulo,
         ('El plan ' || c.plan || ' vale ' || c.valor_plan_cents ||
          ' centavos, pero el cobro ' || pm.payment_id || ' del periodo ' || pm.periodo || ' fue de ' ||
          pm.monto_cents || ' centavos (' ||
          CASE WHEN pm.monto_cents < c.valor_plan_cents THEN 'quedo faltando ' || (c.valor_plan_cents - pm.monto_cents)
               ELSE 'se cobraron ' || (pm.monto_cents - c.valor_plan_cents) || ' de mas' END || ').')::text AS detalle,
         jsonb_build_object('payment_id', pm.payment_id, 'periodo', pm.periodo,
                            'monto_cents', pm.monto_cents, 'valor_plan_cents', c.valor_plan_cents,
                            'evento_id', pm.evento_id) AS evidencia
  FROM pagos_movimiento pm
  JOIN clientes c ON c.documento = pm.cliente_documento
  WHERE pm.monto_cents <> c.valor_plan_cents
),
caso_documento_distinto AS (
  SELECT 'documento_distinto_al_titular'::text AS codigo,
         'alta'::text AS severidad,
         pm.cliente_documento AS documento,
         pm.cliente_nombre AS cliente_nombre,
         'El documento del cobro no es el del titular'::text AS titulo,
         ('El cobro ' || pm.payment_id || ' de la suscripcion ' || pm.cliente_suscripcion ||
          ' trae el documento ' || COALESCE(pm.documento_asis, 'sin dato') ||
          ', que no corresponde a ' || pm.cliente_nombre || ' (' || c.documento || ').')::text AS detalle,
         jsonb_build_object('payment_id', pm.payment_id, 'documento_del_cobro', pm.documento_asis,
                            'documento_del_titular', c.documento, 'evento_id', pm.evento_id) AS evidencia
  FROM pagos_movimiento pm
  JOIN clientes c ON c.documento = pm.cliente_documento
  WHERE pm.documento <> ''
    AND pm.documento IS DISTINCT FROM pm.cliente_doc_normalizado
),
caso_cobro_sin_documento AS (
  SELECT 'cobro_sin_documento'::text AS codigo,
         'media'::text AS severidad,
         pm.cliente_documento AS documento,
         pm.cliente_nombre AS cliente_nombre,
         'Cobro sin documento del pagador'::text AS titulo,
         ('El cobro ' || pm.payment_id || ' de ' || pm.cliente_nombre || ' no trae documento de quien pago.')::text AS detalle,
         jsonb_build_object('payment_id', pm.payment_id, 'periodo', pm.periodo,
                            'monto_cents', pm.monto_cents, 'evento_id', pm.evento_id) AS evidencia
  FROM pagos_movimiento pm
  WHERE pm.documento = ''
),
caso_documento_formato AS (
  SELECT 'documento_con_otro_formato'::text AS codigo,
         'baja'::text AS severidad,
         pm.cliente_documento AS documento,
         pm.cliente_nombre AS cliente_nombre,
         'Documento escrito de otra forma en el cobro'::text AS titulo,
         ('El cobro ' || pm.payment_id || ' trae el documento "' || pm.documento_asis ||
          '" y queda registrado como ' || c.documento || '.')::text AS detalle,
         jsonb_build_object('payment_id', pm.payment_id, 'documento_del_cobro', pm.documento_asis,
                            'documento_del_titular', c.documento, 'evento_id', pm.evento_id) AS evidencia
  FROM pagos_movimiento pm
  JOIN clientes c ON c.documento = pm.cliente_documento
  WHERE pm.documento = pm.cliente_doc_normalizado
    AND pm.documento_asis IS DISTINCT FROM c.documento
),
caso_pago_tardio AS (
  SELECT 'pago_despues_del_dia_de_cobro'::text AS codigo,
         'baja'::text AS severidad,
         pm.cliente_documento AS documento,
         pm.cliente_nombre AS cliente_nombre,
         'Pago despues del dia de cobro'::text AS titulo,
         ('El periodo ' || cp.periodo || ' de ' || pm.cliente_nombre || ' era exigible el ' ||
          cp.fecha_exigencia || ' y se cobro el ' || pm.fecha_pago || '.')::text AS detalle,
         jsonb_build_object('periodo', cp.periodo, 'fecha_exigencia', cp.fecha_exigencia,
                            'fecha_pago', pm.fecha_pago, 'payment_id', pm.payment_id) AS evidencia
  FROM pagos_movimiento pm
  JOIN cliente_periodo cp
    ON cp.subscription_id = pm.cliente_suscripcion AND cp.periodo = pm.periodo
  WHERE pm.fecha_pago > cp.fecha_exigencia
),
caso_cliente_sin_cobros AS (
  SELECT 'cliente_sin_cobros'::text AS codigo,
         'alta'::text AS severidad,
         c.documento AS documento,
         c.nombre AS cliente_nombre,
         'Cliente sin ningun cobro registrado'::text AS titulo,
         ('El plan de ' || c.nombre || ' empezo el ' || c.fecha_inicio ||
          ' y no hay ningun pago ni intento de cobro en el flujo de eventos.')::text AS detalle,
         jsonb_build_object('fecha_inicio', c.fecha_inicio, 'dia_cobro', c.dia_cobro,
                            'valor_plan_cents', c.valor_plan_cents) AS evidencia
  FROM clientes c
  WHERE NOT EXISTS (SELECT 1 FROM pagos_movimiento pm WHERE pm.cliente_suscripcion = c.subscription_id)
    AND NOT EXISTS (
      SELECT 1 FROM cobros_fallidos f
      WHERE f.subscription_id = c.subscription_id
        AND f.fecha_fallo <= (SELECT corte FROM params))
),
caso_periodo_mora_sin_intentos AS (
  SELECT 'periodo_en_mora_sin_intentos'::text AS codigo,
         'media'::text AS severidad,
         cp.documento AS documento,
         c.nombre AS cliente_nombre,
         'Periodo en mora sin intentos de cobro'::text AS titulo,
         ('El periodo ' || cp.periodo || ' de ' || c.nombre || ' esta sin cubrir y no hay ningun intento de cobro registrado.')::text AS detalle,
         jsonb_build_object('periodo', cp.periodo, 'fecha_exigencia', cp.fecha_exigencia) AS evidencia
  FROM cliente_periodo cp
  JOIN clientes c ON c.documento = cp.documento
  WHERE NOT cp.cubierto
    AND NOT EXISTS (
      SELECT 1 FROM cobros_fallidos f
      WHERE f.billing_period = cp.periodo
        AND f.fecha_fallo <= (SELECT corte FROM params)
        AND (f.subscription_id = cp.subscription_id
             OR f.documento = c.documento_normalizado))
),
caso_evento_reintentado AS (
  SELECT 'evento_reintentado'::text AS codigo,
         'baja'::text AS severidad,
         NULL::text AS documento,
         NULL::text AS cliente_nombre,
         'La pasarela reintento un evento'::text AS titulo,
         ('El evento ' || r.evento_id || ' llego ' || COUNT(*)::text || ' veces. Se aplico una sola vez.')::text AS detalle,
         jsonb_build_object('evento_id', r.evento_id, 'veces', COUNT(*)) AS evidencia
  FROM recepciones r
  GROUP BY r.evento_id
  HAVING COUNT(*) > 1
),
caso_evento_reemitido AS (
  SELECT 'evento_reemitido'::text AS codigo,
         'media'::text AS severidad,
         pm.cliente_documento AS documento,
         pm.cliente_nombre AS cliente_nombre,
         'La pasarela reemitio un evento de un pago ya conocido'::text AS titulo,
         ('El pago ' || pm.payment_id || ' llego en ' || COUNT(*)::text ||
          ' eventos distintos. Se contabiliza una sola vez para no duplicar el recaudo.')::text AS detalle,
         jsonb_build_object('payment_id', pm.payment_id, 'eventos',
           jsonb_agg(jsonb_build_object('evento_id', e.id, 'tipo', e.tipo))) AS evidencia
  FROM eventos e
  JOIN pagos_movimiento pm ON pm.payment_id = e.payload->'data'->>'payment_id'
  WHERE e.tipo = 'payment.succeeded'
  GROUP BY pm.payment_id, pm.cliente_documento, pm.cliente_nombre
  HAVING COUNT(*) > 1
),
caso_tipo_no_documentado AS (
  SELECT 'tipo_evento_no_documentado'::text AS codigo,
         'media'::text AS severidad,
         NULL::text AS documento,
         NULL::text AS cliente_nombre,
         'Tipo de evento que la pasarela no documenta'::text AS titulo,
         ('Llego el evento ' || e.evento_id || ' de tipo "' || e.tipo ||
          '", que no esta en la documentacion de la pasarela. Se guardo, pero no se aplico a la cartera.')::text AS detalle,
         jsonb_build_object('evento_id', e.evento_id, 'tipo', e.tipo, 'payload', e.payload) AS evidencia
  FROM eventos_otros e
  WHERE e.fecha_evento <= (SELECT corte FROM params)
),
caso_disputa AS (
  SELECT 'disputa_abierta'::text AS codigo,
         'alta'::text AS severidad,
         pm.cliente_documento AS documento,
         pm.cliente_nombre AS cliente_nombre,
         'Disputa abierta sobre un cobro'::text AS titulo,
         ('Hay una disputa por ' || (e.payload->'data'->>'amount') || ' centavos sobre el pago ' ||
          (e.payload->'data'->>'payment_id') || ' de ' || COALESCE(pm.cliente_nombre, 'un cliente desconocido') ||
          ' (motivo: ' || COALESCE(e.payload->'data'->>'reason', 'sin dato') || ').')::text AS detalle,
         jsonb_build_object('evento_id', e.evento_id, 'payload', e.payload) AS evidencia
  FROM eventos_otros e
  LEFT JOIN pagos_movimiento pm ON pm.payment_id = e.payload->'data'->>'payment_id'
  WHERE e.tipo = 'payment.disputed'
    AND e.fecha_evento <= (SELECT corte FROM params)
),
caso_mora_con_cobro_posterior AS (
  SELECT 'mora_con_cobro_de_periodo_posterior'::text AS codigo,
         'media'::text AS severidad,
         cp.documento AS documento,
         c.nombre AS cliente_nombre,
         'Cobro de un periodo posterior a un periodo sin cubrir'::text AS titulo,
         ('A ' || c.nombre || ' le falta el periodo ' || ARRAY_AGG(cp.periodo ORDER BY cp.periodo)::text ||
          ' pero si hay cobros de periodos posteriores.')::text AS detalle,
         jsonb_build_object('periodos_sin_cobrar',
           ARRAY_AGG(cp.periodo ORDER BY cp.periodo)) AS evidencia
  FROM cliente_periodo cp
  JOIN clientes c ON c.documento = cp.documento
  WHERE NOT cp.cubierto
  GROUP BY cp.documento, c.nombre, cp.subscription_id
  HAVING EXISTS (
    SELECT 1 FROM pagos_movimiento pm
    WHERE pm.cliente_suscripcion = cp.subscription_id
      AND pm.periodo > (
        SELECT MAX(cp2.periodo) FROM cliente_periodo cp2
        WHERE cp2.subscription_id = cp.subscription_id AND NOT cp2.cubierto))
)
SELECT * FROM (
SELECT * FROM caso_pago_sin_cliente
UNION ALL SELECT * FROM caso_devolucion_sin_pago
UNION ALL SELECT * FROM caso_fallo_sin_atribuir
UNION ALL SELECT * FROM caso_pago_posterior_cancelacion
UNION ALL SELECT * FROM caso_pago_anterior_inicio
UNION ALL SELECT * FROM caso_pago_anticipado
UNION ALL SELECT * FROM caso_doble_cobro
UNION ALL SELECT * FROM caso_monto_distinto
UNION ALL SELECT * FROM caso_documento_distinto
UNION ALL SELECT * FROM caso_cobro_sin_documento
UNION ALL SELECT * FROM caso_documento_formato
UNION ALL SELECT * FROM caso_pago_tardio
UNION ALL SELECT * FROM caso_cliente_sin_cobros
UNION ALL SELECT * FROM caso_periodo_mora_sin_intentos
UNION ALL SELECT * FROM caso_evento_reintentado
UNION ALL SELECT * FROM caso_evento_reemitido
UNION ALL SELECT * FROM caso_tipo_no_documentado
UNION ALL SELECT * FROM caso_disputa
UNION ALL SELECT * FROM caso_mora_con_cobro_posterior
) AS todos_los_casos
ORDER BY CASE severidad WHEN 'alta' THEN 1 WHEN 'media' THEN 2 ELSE 3 END, documento NULLS LAST, cliente_nombre NULLS LAST, codigo`,
    [corte],
  );
}
