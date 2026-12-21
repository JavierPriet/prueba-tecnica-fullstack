import fs from 'node:fs';
import pg from 'pg';
const URL_EVENTOS = 'http://localhost:3000/api/eventos';
const eventos = JSON.parse(fs.readFileSync('../datos/eventos.json', 'utf8'));
const c = new pg.Client({ connectionString: 'postgres://amparo:amparo_dev@localhost:5432/amparo' });
await c.connect();
const cuenta = async () => (await c.query('SELECT (SELECT COUNT(*) FROM eventos) e, (SELECT COUNT(*) FROM recepciones) r, (SELECT COUNT(*) FROM pagos) p, (SELECT COUNT(*) FROM devoluciones) d')).rows[0];
const post = async (cuerpo, crudo = false) => {
  const a = performance.now();
  const res = await fetch(URL_EVENTOS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: crudo ? cuerpo : JSON.stringify(cuerpo) });
  const texto = await res.text();
  const ms = Math.round(performance.now() - a);
  let cuerpo2 = {}; try { cuerpo2 = JSON.parse(texto); } catch { cuerpo2 = { texto }; }
  return { status: res.status, ms, cuerpo: cuerpo2 };
};
const linea = (etiqueta, valor) => console.log('  ' + etiqueta.padEnd(58, '.') + ' ' + valor);

console.log('== 1. Un POST por evento, cuerpo JSON con un solo evento ==');
const antes = await cuenta();
const r1 = await post(eventos[0]);
linea('POST evento -> codigo', r1.status + ' (' + r1.cuerpo.resultado + ')');
linea('eventos en la base antes/despues', antes.e + ' -> ' + (await cuenta()).e);

console.log('== 2. Codigo 2xx en menos de 5 segundos (65 eventos reales) ==');
const lat = [];
let no2xx = 0;
for (const ev of eventos) { const r = await post(ev); lat.push(r.ms); if (r.status < 200 || r.status >= 300) no2xx++; }
lat.sort((a,b) => a-b);
linea('respuestas fuera de 2xx', String(no2xx));
linea('latencia min / mediana / max', lat[0] + ' / ' + lat[34] + ' / ' + lat[64] + ' ms');
linea('pasan los 5 s?', (lat[64] < 5000 ? 'SI' : 'NO'));

console.log('== 3. Reintento: el mismo evento, conserva su id ==');
const pago = eventos.find(e => e.type === 'payment.succeeded');
const antesReintento = await cuenta();
const r3 = await post(pago);
const despuesReintento = await cuenta();
linea('POST repetido -> codigo', r3.status + ' (' + r3.cuerpo.resultado + ')');
linea('filas de pagos antes/despues', antesReintento.p + ' -> ' + despuesReintento.p + ' (no se duplica)');

console.log('== 4. Reemision: id nuevo, mismo payment_id ==');
const reemitido = { ...pago, id: 'evt_prueba_reemision_' + Date.now() };
const antesReemision = await cuenta();
const r4 = await post(reemitido);
const despuesReemision = await cuenta();
linea('POST con id nuevo -> codigo', r4.status + ' (' + r4.cuerpo.resultado + ')');
linea('filas de pagos antes/despues', antesReemision.p + ' -> ' + despuesReemision.p + ' (no se duplica)');

console.log('== 5. Tipo de evento que la pasarela no documento ==');
const r5 = await post({ id: 'evt_prueba_desconocido', api_version: '2026-01', type: 'payment.disputed', created_at: '2026-12-01T00:00:00Z', data: { dispute_id: 'dsp_x', payment_id: 'pay_x', amount: 1000 } });
linea('POST tipo no documentado', r5.status + ' (' + r5.cuerpo.resultado + ')');

console.log('== 6. Evento con datos incompletos ==');
const r6 = await post({ id: 'evt_prueba_incompleto', api_version: '2026-01', type: 'payment.failed', created_at: '2026-12-01T00:00:00Z', data: { amount: 4990000, currency: 'COP' } });
linea('POST sin payment_id/suscripcion', r6.status + ' (' + r6.cuerpo.resultado + ')');

console.log('== 7. Sobre invalido y cuerpo que no es JSON ==');
const r7a = await post({ type: 'payment.succeeded', api_version: '2026-01', data: {} });
const r7b = await post('esto no es json', true);
const r7c = await post([{ id: 'a' }]);
linea('POST sin id', r7a.status + ' -> ' + r7a.cuerpo.error);
linea('POST cuerpo no JSON', r7b.status + ' -> ' + r7b.cuerpo.error);
linea('POST con un arreglo', r7c.status + ' -> ' + r7c.cuerpo.error);

console.log('== 8. Version 2024-06: monto en texto y periodo derivado de paid_at ==');
const r8 = await post({ id: 'evt_prueba_2024', api_version: '2024-06', type: 'payment.succeeded', created_at: '2026-12-02T00:00:00Z', data: { payment_id: 'pay_prueba_2024', subscription_id: 'sub_prueba_2024', customer_document: 'CC 99.999.999', amount: '49900.00', currency: 'COP', paid_at: '2026-12-02T02:40:00Z' } });
linea('POST version 2024-06', r8.status + ' (' + r8.cuerpo.resultado + ')');
const guard = await c.query("SELECT monto_cents, periodo, fecha_pago, documento, documento_asis FROM pagos WHERE payment_id = 'pay_prueba_2024'");
linea('como quedo guardado', JSON.stringify(guard.rows[0]));

console.log('== 9. Orden de entrega: un evento puede llegar antes que otro ==');
const orden = eventos.map((e, i) => i + ':' + e.id).filter(s => s.includes('evt_7143d1d8c47a88') || s.includes('evt_c11bbc07054fdf'));
linea('posiciones en el archivo', orden.join('  '));
const dev = await c.query("SELECT r.refund_id, r.fecha_devolucion, p.payment_id, p.fecha_pago FROM devoluciones r LEFT JOIN pagos p ON p.payment_id = r.payment_id WHERE r.refund_id = 'rfd_7143d1d8c47a88'");
linea('devolucion recibida antes que su pago', JSON.stringify(dev.rows[0]));
await c.end();