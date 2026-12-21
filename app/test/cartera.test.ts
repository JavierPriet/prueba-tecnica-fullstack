import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pool } from '../src/db.js';
import { cartera } from '../src/cartera/consultas.js';
import { casosParaRevisar } from '../src/cartera/casos.js';
import { CLIENTES_ESPERADOS, CORTE_ESPERADO, TOTALES_ESPERADOS } from '../src/esperado.js';

/**
 * Pruebas contra la base real. Requieren que la base este cargada:
 *   npm run migrar && npm run sembrar && npm run reproducir
 */
describe('cartera a la fecha de corte', () => {
  let disponible = false;

  before(async () => {
    try {
      const resultado = await pool.query('SELECT COUNT(*)::int AS total FROM clientes');
      disponible = Number(resultado.rows[0]?.total ?? 0) > 0;
    } catch {
      disponible = false;
    }
  });

  after(async () => {
    await pool.end();
  });

  it('clasifica a cada cliente como corresponde', async (t) => {
    if (!disponible) {
      t.skip('La base no esta cargada (ejecuta npm run todo y npm run reproducir).');
      return;
    }
    const { clientes } = await cartera(CORTE_ESPERADO);
    assert.equal(clientes.length, TOTALES_ESPERADOS.clientes);

    for (const cliente of clientes) {
      const esperado = CLIENTES_ESPERADOS[cliente.documento];
      assert.ok(esperado, `${cliente.documento} no estaba en el resultado esperado`);
      assert.equal(cliente.estado, esperado.estado, `estado de ${cliente.nombre}`);
      assert.deepEqual(
        [...cliente.periodos_sin_cobrar].sort(),
        [...esperado.mora].sort(),
        `periodos sin cubrir de ${cliente.nombre}`,
      );
    }
  });

  it('suma el recaudo sin contar dos veces los eventos repetidos', async (t) => {
    if (!disponible) {
      t.skip('La base no esta cargada.');
      return;
    }
    const { clientes } = await cartera(CORTE_ESPERADO);
    const cobrado = clientes.reduce((s, c) => s + Number(c.cobrado_cents), 0);
    const devuelto = clientes.reduce((s, c) => s + Number(c.devuelto_cents), 0);
    const neto = clientes.reduce((s, c) => s + Number(c.neto_cents), 0);
    const saldo = clientes.reduce((s, c) => s + Number(c.saldo_cobrar_cents), 0);

    assert.equal(cobrado, TOTALES_ESPERADOS.cobrado_cents);
    assert.equal(devuelto, TOTALES_ESPERADOS.devuelto_cents);
    assert.equal(neto, TOTALES_ESPERADOS.neto_cents);
    assert.equal(saldo, TOTALES_ESPERADOS.saldo_cobrar_cents);
  });

  it('detecta los casos que hay que revisar', async (t) => {
    if (!disponible) {
      t.skip('La base no esta cargada.');
      return;
    }
    const casos = await casosParaRevisar(CORTE_ESPERADO);
    const codigos = new Set(casos.map((c) => c.codigo));

    for (const esperado of [
      'pago_sin_cliente',
      'devolucion_sin_pago',
      'cobro_fallido_sin_atribuir',
      'pago_posterior_a_cancelacion',
      'doble_cobro_periodo',
      'monto_distinto_al_plan',
      'documento_con_otro_formato',
      'pago_despues_del_dia_de_cobro',
      'cliente_sin_cobros',
      'evento_reintentado',
      'evento_reemitido',
      'tipo_evento_no_documentado',
      'disputa_abierta',
    ]) {
      assert.ok(codigos.has(esperado), `no se detecto el caso ${esperado}`);
    }
  });

  it('responde el estado de una fecha de corte anterior con lo que ya habia ocurrido', async (t) => {
    if (!disponible) {
      t.skip('La base no esta cargada.');
      return;
    }

    // Al 1 de agosto solo estaba exigible el periodo de agosto: nadie estaba en mora
    // y Irene todavia no se habia cancelado (se cancelo el 30 de septiembre).
    const agosto = await cartera('2026-08-01');
    const ireneEnAgosto = agosto.clientes.find((c) => c.documento === '1012345009');
    assert.equal(ireneEnAgosto?.estado, 'Al día');
    assert.equal(agosto.resumen.en_mora, 0);
    assert.equal(agosto.resumen.cancelados, 0);

    // Al 30 de octubre Gloria aun no habia pagado octubre: pago el 31.
    const octubre = await cartera('2026-10-30');
    const gloria = octubre.clientes.find((c) => c.documento === '52345007');
    assert.equal(gloria?.estado, 'En mora');
    assert.deepEqual(gloria?.periodos_sin_cobrar, ['2026-10']);
  });
});
