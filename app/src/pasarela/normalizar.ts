import type { EventoPasarela } from './tipos.js';

export const API_ACTUAL = '2026-01';
export const API_ANTERIOR = '2024-06';

/**
 * El documento llega como lo escribe la persona en el formulario de pago:
 * "1045778210", "1.045.778.210", "CC 1045778210". Comparamos solo digitos.
 */
export function normalizarDocumento(valor: unknown): string {
  if (typeof valor === 'number') return String(valor);
  if (typeof valor !== 'string') return '';
  return valor.replace(/\D/g, '');
}

/**
 * 2026-01: entero en centavos. 2024-06: texto con pesos y dos decimales.
 * En ambos casos devolvemos centavos enteros.
 */
export function normalizarMonto(valor: unknown, apiVersion: string): number | null {
  if (valor === null || valor === undefined) return null;

  let numero: number;
  if (typeof valor === 'number') {
    numero = valor;
  } else if (typeof valor === 'string') {
    const limpio = valor.trim().replace(/[^\d.,-]/g, '');
    if (limpio === '' || limpio === '-' || limpio === '.') return null;
    // Acepta "49900.00" y "49.900,00".
    const normalizado =
      limpio.includes(',') && limpio.lastIndexOf(',') > limpio.lastIndexOf('.')
        ? limpio.replace(/\./g, '').replace(',', '.')
        : limpio;
    numero = Number(normalizado);
    if (!Number.isFinite(numero)) return null;
  } else {
    return null;
  }

  if (apiVersion === API_ACTUAL) return Math.round(numero);
  return Math.round(numero * 100);
}

/** Fecha (AAAA-MM-DD) de un instante en la zona horaria del comercio. */
export function fechaLocal(iso: string | null | undefined, zona: string): string | null {
  if (!iso) return null;
  const instante = new Date(iso);
  if (Number.isNaN(instante.getTime())) return null;
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: zona,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instante);
  const valor = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? '';
  return `${valor('year')}-${valor('month')}-${valor('day')}`;
}

/** Periodo (AAAA-MM) de un instante en la zona horaria del comercio. */
export function periodoEnZona(iso: string | null | undefined, zona: string): string | null {
  const fecha = fechaLocal(iso, zona);
  return fecha ? fecha.slice(0, 7) : null;
}

export interface EventoIncompleto {
  completo: boolean;
  faltantes: string[];
}

export interface DatosPagoNormalizados {
  paymentId: string | null;
  subscriptionId: string | null;
  documento: string;
  documentoAsis: string;
  montoCents: number | null;
  moneda: string | null;
  periodo: string | null;
  paidAt: string | null;
  fechaPago: string | null;
  apiVersion: string;
  faltantes: string[];
}

function texto(valor: unknown): string {
  return typeof valor === 'string' ? valor.trim() : '';
}

/**
 * Normaliza el contenido de un evento segun su version de API.
 * No lanza excepciones: devuelve que campos faltar para poder registrar el
 * evento como incompleto y dejar el caso visible para el equipo de cartera.
 */
export function normalizarPago(data: Record<string, unknown>, apiVersion: string, zona: string): DatosPagoNormalizados {
  const faltantes: string[] = [];

  const paymentId = texto(data.payment_id) || null;
  const subscriptionId = texto(data.subscription_id) || null;
  const documentoAsis = texto(data.customer_document);
  const documento = normalizarDocumento(documentoAsis);
  const montoCents = normalizarMonto(data.amount, apiVersion);
  const moneda = texto(data.currency) || null;
  const paidAt = texto(data.paid_at) || null;
  const fechaPago = fechaLocal(paidAt, zona);

  if (!paymentId) faltantes.push('payment_id');
  if (!subscriptionId) faltantes.push('subscription_id');
  if (!documento) faltantes.push('customer_document');
  if (montoCents === null) faltantes.push('amount');
  if (!paidAt) faltantes.push('paid_at');

  // 2026-01 trae el periodo; 2024-06 no, y se deriva de la fecha local del pago.
  const billingPeriod = texto(data.billing_period);
  const periodo = billingPeriod !== '' ? billingPeriod : periodoEnZona(paidAt, zona);
  if (!periodo) faltantes.push('billing_period');

  return {
    paymentId,
    subscriptionId,
    documento,
    documentoAsis,
    montoCents,
    moneda,
    periodo,
    paidAt,
    fechaPago,
    apiVersion,
    faltantes,
  };
}

export interface DatosFalloNormalizados {
  paymentId: string | null;
  subscriptionId: string | null;
  documento: string;
  montoCents: number | null;
  billingPeriod: string | null;
  failureCode: string | null;
  failedAt: string | null;
  fechaFallo: string | null;
  faltantes: string[];
}

export function normalizarFallo(data: Record<string, unknown>, apiVersion: string, zona: string): DatosFalloNormalizados {
  const faltantes: string[] = [];
  const paymentId = texto(data.payment_id) || null;
  const subscriptionId = texto(data.subscription_id) || null;
  const documento = normalizarDocumento(data.customer_document);
  const montoCents = normalizarMonto(data.amount, apiVersion);
  const billingPeriod = texto(data.billing_period) || null;
  const failureCode = texto(data.failure_code) || null;
  const failedAt = texto(data.failed_at) || null;
  const fechaFallo = fechaLocal(failedAt, zona);

  if (!paymentId) faltantes.push('payment_id');
  if (!subscriptionId) faltantes.push('subscription_id');
  if (!documento) faltantes.push('customer_document');
  if (!failedAt) faltantes.push('failed_at');

  return {
    paymentId,
    subscriptionId,
    documento,
    montoCents,
    billingPeriod,
    failureCode,
    failedAt,
    fechaFallo,
    faltantes,
  };
}

export interface DatosDevolucionNormalizados {
  refundId: string | null;
  paymentId: string | null;
  montoCents: number | null;
  moneda: string | null;
  motivo: string | null;
  refundedAt: string | null;
  fechaDevolucion: string | null;
  faltantes: string[];
}

export function normalizarDevolucion(data: Record<string, unknown>, apiVersion: string, zona: string): DatosDevolucionNormalizados {
  const faltantes: string[] = [];
  const refundId = texto(data.refund_id) || null;
  const paymentId = texto(data.payment_id) || null;
  const montoCents = normalizarMonto(data.amount, apiVersion);
  const moneda = texto(data.currency) || null;
  const motivo = texto(data.reason) || null;
  const refundedAt = texto(data.refunded_at) || null;
  const fechaDevolucion = fechaLocal(refundedAt, zona);

  if (!refundId) faltantes.push('refund_id');
  if (!paymentId) faltantes.push('payment_id');
  if (montoCents === null) faltantes.push('amount');
  if (!refundedAt) faltantes.push('refunded_at');

  return { refundId, paymentId, montoCents, moneda, motivo, refundedAt, fechaDevolucion, faltantes };
}

export interface DatosCancelacionNormalizados {
  subscriptionId: string | null;
  documento: string;
  motivo: string | null;
  effectiveAt: string | null;
  fechaCancelacion: string | null;
  faltantes: string[];
}

export function normalizarCancelacion(data: Record<string, unknown>, zona: string): DatosCancelacionNormalizados {
  const faltantes: string[] = [];
  const subscriptionId = texto(data.subscription_id) || null;
  const documento = normalizarDocumento(data.customer_document);
  const motivo = texto(data.reason) || null;
  const effectiveAt = texto(data.effective_at) || null;
  const fechaCancelacion = fechaLocal(effectiveAt, zona);

  if (!subscriptionId) faltantes.push('subscription_id');
  if (!effectiveAt) faltantes.push('effective_at');

  return { subscriptionId, documento, motivo, effectiveAt, fechaCancelacion, faltantes };
}

/** Valida el sobre del evento. Devuelve el motivo si no es utilizable. */
export function validarSobre(evento: unknown): { evento?: EventoPasarela; error?: string } {
  if (typeof evento !== 'object' || evento === null) {
    return { error: 'El cuerpo debe ser un objeto JSON con un evento.' };
  }
  const e = evento as Record<string, unknown>;
  if (typeof e.id !== 'string' || e.id.trim() === '') {
    return { error: 'Falta el campo "id" del evento.' };
  }
  if (typeof e.type !== 'string' || e.type.trim() === '') {
    return { error: 'Falta el campo "type" del evento.' };
  }
  if (typeof e.api_version !== 'string' || e.api_version.trim() === '') {
    return { error: 'Falta el campo "api_version" del evento.' };
  }
  const data = typeof e.data === 'object' && e.data !== null ? (e.data as Record<string, unknown>) : {};

  return {
    evento: {
      id: e.id.trim(),
      api_version: e.api_version.trim(),
      type: e.type.trim(),
      created_at: typeof e.created_at === 'string' ? e.created_at : '',
      data,
    },
  };
}
