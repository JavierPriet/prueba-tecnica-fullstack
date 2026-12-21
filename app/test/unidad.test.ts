import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  fechaLocal,
  normalizarDocumento,
  normalizarMonto,
  periodoEnZona,
  validarSobre,
} from '../src/pasarela/normalizar.js';
import { leerClientes } from '../src/util/clientesCsv.js';

const BOGOTA = 'America/Bogota';

describe('normalizarDocumento', () => {
  it('deja solo los digitos', () => {
    assert.equal(normalizarDocumento('1045778210'), '1045778210');
    assert.equal(normalizarDocumento('1.045.778.210'), '1045778210');
    assert.equal(normalizarDocumento('CC 1045778210'), '1045778210');
  });

  it('devuelve vacio cuando no hay documento', () => {
    assert.equal(normalizarDocumento(undefined), '');
    assert.equal(normalizarDocumento(null), '');
    assert.equal(normalizarDocumento({}), '');
  });
});

describe('normalizarMonto', () => {
  it('lee centavos de la version 2026-01', () => {
    assert.equal(normalizarMonto(4990000, '2026-01'), 4990000);
  });

  it('lee pesos con dos decimales de la version 2024-06', () => {
    assert.equal(normalizarMonto('49900.00', '2024-06'), 4990000);
    assert.equal(normalizarMonto('49.900,00', '2024-06'), 4990000);
  });

  it('devuelve null cuando el monto no es un numero', () => {
    assert.equal(normalizarMonto('mucho', '2026-01'), null);
    assert.equal(normalizarMonto(undefined, '2026-01'), null);
  });
});

describe('periodoEnZona', () => {
  it('usa la hora de Bogota, no la de UTC', () => {
    // 2026-11-01T02:40:00Z es 2026-10-31 21:40 en Bogota: el periodo es octubre.
    assert.equal(periodoEnZona('2026-11-01T02:40:00Z', BOGOTA), '2026-10');
    assert.equal(periodoEnZona('2026-11-03T15:00:21Z', BOGOTA), '2026-11');
    assert.equal(periodoEnZona('2026-08-01T14:05:10Z', BOGOTA), '2026-08');
  });

  it('devuelve la fecha local', () => {
    assert.equal(fechaLocal('2026-11-01T02:40:00Z', BOGOTA), '2026-10-31');
  });
});

describe('validarSobre', () => {
  it('acepta un evento completo', () => {
    const { evento, error } = validarSobre({
      id: 'evt_1',
      api_version: '2026-01',
      type: 'payment.succeeded',
      created_at: '2026-08-01T13:00:03Z',
      data: {},
    });
    assert.equal(error, undefined);
    assert.equal(evento?.id, 'evt_1');
  });

  it('rechaza un evento sin id', () => {
    const { error } = validarSobre({ type: 'payment.succeeded', api_version: '2026-01', data: {} });
    assert.match(String(error), /id/);
  });

  it('acepta un evento sin data', () => {
    const { evento } = validarSobre({ id: 'evt_2', api_version: '2026-01', type: 'otro' });
    assert.deepEqual(evento?.data, {});
  });
});

describe('leerClientes', () => {
  it('convierte el valor del plan a centavos', () => {
    const clientes = leerClientes(
      'documento,nombre,plan,valor_plan,fecha_inicio,dia_cobro,subscription_id\n' +
        '1012345001,Ana Rojas,Familiar,49900,2026-08-01,1,sub_1\n',
    );
    assert.equal(clientes.length, 1);
    assert.equal(clientes[0]?.valor_plan_cents, 4_990_000);
    assert.equal(clientes[0]?.dia_cobro, 1);
  });

  it('acepta campos entre comillas', () => {
    const clientes = leerClientes(
      'documento,nombre,plan,valor_plan,fecha_inicio,dia_cobro,subscription_id\n' +
        '1,"Perez, Ana",Familiar,49900,2026-08-01,1,sub_1\n',
    );
    assert.equal(clientes[0]?.nombre, 'Perez, Ana');
  });
});
