import type { PoolClient } from 'pg';
import { pool } from '../db.js';
import { config } from '../config.js';
import type { EventoPasarela, ResultadoEvento } from './tipos.js';
import {
  fechaLocal,
  normalizarCancelacion,
  normalizarDevolucion,
  normalizarFallo,
  normalizarPago,
} from './normalizar.js';

/**
 * Aplica un evento de la pasarela.
 *
 * Idempotencia en dos niveles:
 *  1. Por id de evento: un reintento conserva el id, y el evento no se vuelve a aplicar.
 *  2. Por id de objeto: una reemision cambia el id del evento pero conserva el
 *     payment_id / refund_id, y el movimiento tampoco se duplica.
 *
 * Un evento que no se puede aplicar (datos incompletos) no es un error: se guarda
 * y queda visible en "casos para revisar". Asi la pasarela no reintenta 8 veces
 * algo que va a seguir fallando.
 */
export async function procesarEvento(evento: EventoPasarela): Promise<ResultadoEvento> {
  const conexion = await pool.connect();
  try {
    await conexion.query('BEGIN');

    const insertados = await conexion.query<{ id: string }>(
      `INSERT INTO eventos (id, api_version, tipo, created_at, fecha_evento, payload)
       VALUES ($1, $2, $3, $4::timestamptz, $5::date, $6::jsonb)
       ON CONFLICT (id) DO NOTHING
       RETURNING id`,
      [
        evento.id,
        evento.api_version,
        evento.type,
        evento.created_at || null,
        fechaLocal(evento.created_at, config.zonaHoraria),
        JSON.stringify(evento),
      ],
    );

    if (insertados.rowCount === 0) {
      await registrarRecepcion(conexion, evento, 'duplicado');
      await conexion.query('COMMIT');
      return {
        resultado: 'duplicado',
        detalle: 'El evento ya habia sido recibido; no se aplico de nuevo.',
        duplicado: true,
      };
    }

    const resultado = await aplicar(conexion, evento);

    await conexion.query('UPDATE eventos SET resultado = $2, detalle = $3 WHERE id = $1', [
      evento.id,
      resultado.resultado,
      resultado.detalle,
    ]);
    await registrarRecepcion(conexion, evento, resultado.resultado);

    await conexion.query('COMMIT');
    return resultado;
  } catch (error) {
    await conexion.query('ROLLBACK');
    throw error;
  } finally {
    conexion.release();
  }
}

async function registrarRecepcion(
  conexion: PoolClient,
  evento: EventoPasarela,
  resultado: string,
): Promise<void> {
  await conexion.query(
    `INSERT INTO recepciones (evento_id, api_version, tipo, resultado)
     VALUES ($1, $2, $3, $4)`,
    [evento.id, evento.api_version, evento.type, resultado],
  );
}

async function aplicar(conexion: PoolClient, evento: EventoPasarela): Promise<ResultadoEvento> {
  const zona = config.zonaHoraria;

  switch (evento.type) {
    case 'payment.succeeded': {
      const d = normalizarPago(evento.data, evento.api_version, zona);
      if (d.faltantes.length > 0 || !d.paymentId || d.montoCents === null || !d.periodo) {
        return {
          resultado: 'incompleto',
          detalle: `No se pudo registrar el pago: faltan ${d.faltantes.join(', ')}.`,
          duplicado: false,
        };
      }
      const insertado = await conexion.query(
        `INSERT INTO pagos (payment_id, subscription_id, documento, documento_asis, monto_cents,
                              moneda, periodo, paid_at, fecha_pago, api_version, evento_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9::date, $10, $11)
         ON CONFLICT (payment_id) DO NOTHING
         RETURNING payment_id`,
        [
          d.paymentId,
          d.subscriptionId,
          d.documento,
          d.documentoAsis,
          d.montoCents,
          d.moneda,
          d.periodo,
          d.paidAt,
          d.fechaPago,
          d.apiVersion,
          evento.id,
        ],
      );
      if (insertado.rowCount === 0) {
        return {
          resultado: 'reemitido',
          detalle: `El pago ${d.paymentId} ya estaba registrado; la pasarela reemitio el evento con un id nuevo. No se duplico.`,
          duplicado: false,
        };
      }
      return {
        resultado: 'aplicado',
        detalle: `Pago ${d.paymentId} por el periodo ${d.periodo}.`,
        duplicado: false,
      };
    }

    case 'payment.failed': {
      const d = normalizarFallo(evento.data, evento.api_version, zona);
      await conexion.query(
        `INSERT INTO cobros_fallidos (evento_id, payment_id, subscription_id, documento, monto_cents,
                                       billing_period, failure_code, failed_at, fecha_fallo)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9::date)
         ON CONFLICT (evento_id) DO NOTHING`,
        [
          evento.id,
          d.paymentId,
          d.subscriptionId,
          d.documento || null,
          d.montoCents,
          d.billingPeriod,
          d.failureCode,
          d.failedAt,
          d.fechaFallo,
        ],
      );
      if (d.faltantes.length > 0) {
        return {
          resultado: 'incompleto',
          detalle: `Intento de cobro sin ${d.faltantes.join(', ')}: no se sabe a que cliente corresponde.`,
          duplicado: false,
        };
      }
      return {
        resultado: 'aplicado',
        detalle: `Intento de cobro rechazado (${d.failureCode}) para el periodo ${d.billingPeriod}.`,
        duplicado: false,
      };
    }

    case 'payment.refunded': {
      const d = normalizarDevolucion(evento.data, evento.api_version, zona);
      if (d.faltantes.length > 0 || !d.refundId || d.montoCents === null) {
        return {
          resultado: 'incompleto',
          detalle: `No se pudo registrar la devolucion: faltan ${d.faltantes.join(', ')}.`,
          duplicado: false,
        };
      }
      const insertado = await conexion.query(
        `INSERT INTO devoluciones (refund_id, payment_id, monto_cents, moneda, motivo, refunded_at,
                                    fecha_devolucion, evento_id)
         VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::date, $8)
         ON CONFLICT (refund_id) DO NOTHING
         RETURNING refund_id`,
        [
          d.refundId,
          d.paymentId,
          d.montoCents,
          d.moneda,
          d.motivo,
          d.refundedAt,
          d.fechaDevolucion,
          evento.id,
        ],
      );
      if (insertado.rowCount === 0) {
        return {
          resultado: 'reemitido',
          detalle: `La devolucion ${d.refundId} ya estaba registrada.`,
          duplicado: false,
        };
      }
      return {
        resultado: 'aplicado',
        detalle: `Devolucion ${d.refundId} de ${d.montoCents} centavos sobre el pago ${d.paymentId}.`,
        duplicado: false,
      };
    }

    case 'subscription.cancelled': {
      const d = normalizarCancelacion(evento.data, zona);
      if (d.faltantes.length > 0 || !d.subscriptionId) {
        return {
          resultado: 'incompleto',
          detalle: `No se pudo registrar la cancelacion: faltan ${d.faltantes.join(', ')}.`,
          duplicado: false,
        };
      }
      const insertado = await conexion.query(
        `INSERT INTO cancelaciones (subscription_id, documento, motivo, effective_at, fecha_cancelacion, evento_id)
         VALUES ($1, $2, $3, $4::timestamptz, $5::date, $6)
         ON CONFLICT (subscription_id) DO NOTHING
         RETURNING subscription_id`,
        [d.subscriptionId, d.documento || null, d.motivo, d.effectiveAt, d.fechaCancelacion, evento.id],
      );
      if (insertado.rowCount === 0) {
        return {
          resultado: 'reemitido',
          detalle: `La cancelacion de ${d.subscriptionId} ya estaba registrada.`,
          duplicado: false,
        };
      }
      return {
        resultado: 'aplicado',
        detalle: `Suscripcion ${d.subscriptionId} cancelada con efecto el ${d.fechaCancelacion}.`,
        duplicado: false,
      };
    }

    default: {
      await conexion.query(
        `INSERT INTO eventos_otros (evento_id, tipo, created_at, fecha_evento, payload)
         VALUES ($1, $2, $3::timestamptz, $4::date, $5::jsonb)
         ON CONFLICT (evento_id) DO NOTHING`,
        [
          evento.id,
          evento.type,
          evento.created_at || null,
          fechaLocal(evento.created_at, zona),
          JSON.stringify(evento),
        ],
      );
      return {
        resultado: 'tipo_no_documentado',
        detalle: `El tipo "${evento.type}" no esta documentado por la pasarela: se guardo sin aplicar.`,
        duplicado: false,
      };
    }
  }
}
