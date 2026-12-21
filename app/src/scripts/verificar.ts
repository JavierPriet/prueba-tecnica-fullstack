import { cartera, recaudoPorPeriodo } from '../cartera/consultas.js';
import { casosParaRevisar } from '../cartera/casos.js';
import { pool } from '../db.js';
import { CLIENTES_ESPERADOS, CORTE_ESPERADO, TOTALES_ESPERADOS } from '../esperado.js';

const pesos = (centavos: number) =>
  (centavos / 100).toLocaleString('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });

function linea(etiqueta: string, valor: string): string {
  return `  ${etiqueta.padEnd(34, '.')} ${valor}`;
}

async function main(): Promise<void> {
  const corte = CORTE_ESPERADO;
  const { resumen, clientes } = await cartera(corte);
  const casos = await casosParaRevisar(corte);
  const recaudo = await recaudoPorPeriodo(corte);

  console.log(`\nCartera a la fecha de corte ${corte}\n`);
  console.log(linea('Clientes', String(resumen.total_clientes)));
  console.log(linea('Al dia', String(resumen.al_dia)));
  console.log(linea('En mora', String(resumen.en_mora)));
  console.log(linea('Cancelados', String(resumen.cancelados)));
  console.log(linea('Clientes con periodos sin cubrir', String(resumen.clientes_en_mora)));
  console.log(linea('Saldo por cobrar', pesos(resumen.saldo_cobrar_cents)));
  console.log(linea('Recaudo neto', pesos(resumen.recaudo_neto_cents)));

  console.log('\nEstado por cliente');
  for (const cliente of clientes) {
    const mora = cliente.periodos_sin_cobrar.length > 0 ? ` (sin cubrir: ${cliente.periodos_sin_cobrar.join(', ')})` : '';
    console.log(`  ${cliente.documento}  ${cliente.nombre.padEnd(20, ' ')} ${cliente.estado.padEnd(12, ' ')}${mora}`);
  }

  console.log('\nRecaudo por periodo');
  for (const periodo of recaudo) {
    console.log(
      `  ${periodo.periodo}  cobrado ${pesos(periodo.cobrado_cents).padStart(14, ' ')}  devuelto ${pesos(periodo.devuelto_cents).padStart(12, ' ')}  neto ${pesos(periodo.neto_cents).padStart(14, ' ')}  clientes ${periodo.clientes}  sin cubrir ${periodo.periodos_sin_cobrar}`,
    );
  }

  console.log(`\nCasos para revisar (${casos.length})`);
  for (const caso of casos) {
    console.log(`  [${caso.severidad.padEnd(4, ' ')}] ${caso.codigo.padEnd(34, ' ')} ${caso.cliente_nombre ?? caso.documento ?? '(sin cliente)'}`);
  }

  const problemas: string[] = [];

  if (clientes.length !== TOTALES_ESPERADOS.clientes) {
    problemas.push(`clientes: ${clientes.length} != ${TOTALES_ESPERADOS.clientes}`);
  }
  if (resumen.al_dia !== TOTALES_ESPERADOS.al_dia) problemas.push(`al dia: ${resumen.al_dia} != ${TOTALES_ESPERADOS.al_dia}`);
  if (resumen.en_mora !== TOTALES_ESPERADOS.en_mora) problemas.push(`en mora: ${resumen.en_mora} != ${TOTALES_ESPERADOS.en_mora}`);
  if (resumen.cancelados !== TOTALES_ESPERADOS.cancelados) problemas.push(`cancelados: ${resumen.cancelados} != ${TOTALES_ESPERADOS.cancelados}`);
  if (resumen.clientes_en_mora !== TOTALES_ESPERADOS.clientes_en_mora) problemas.push(`clientes con mora: ${resumen.clientes_en_mora} != ${TOTALES_ESPERADOS.clientes_en_mora}`);

  const cobrado = clientes.reduce((s, c) => s + Number(c.cobrado_cents), 0);
  const devuelto = clientes.reduce((s, c) => s + Number(c.devuelto_cents), 0);
  const neto = clientes.reduce((s, c) => s + Number(c.neto_cents), 0);
  const saldo = clientes.reduce((s, c) => s + Number(c.saldo_cobrar_cents), 0);

  if (cobrado !== TOTALES_ESPERADOS.cobrado_cents) problemas.push(`cobrado: ${cobrado} != ${TOTALES_ESPERADOS.cobrado_cents}`);
  if (devuelto !== TOTALES_ESPERADOS.devuelto_cents) problemas.push(`devuelto: ${devuelto} != ${TOTALES_ESPERADOS.devuelto_cents}`);
  if (neto !== TOTALES_ESPERADOS.neto_cents) problemas.push(`neto: ${neto} != ${TOTALES_ESPERADOS.neto_cents}`);
  if (saldo !== TOTALES_ESPERADOS.saldo_cobrar_cents) problemas.push(`saldo: ${saldo} != ${TOTALES_ESPERADOS.saldo_cobrar_cents}`);

  for (const cliente of clientes) {
    const esperado = CLIENTES_ESPERADOS[cliente.documento];
    if (!esperado) {
      problemas.push(`${cliente.documento}: no estaba en el resultado esperado`);
      continue;
    }
    if (cliente.estado !== esperado.estado) {
      problemas.push(`${cliente.documento} (${cliente.nombre}): estado ${cliente.estado} != ${esperado.estado}`);
    }
    const mora = [...cliente.periodos_sin_cobrar].sort();
    const moraEsperada = [...esperado.mora].sort();
    if (mora.join(',') !== moraEsperada.join(',')) {
      problemas.push(`${cliente.documento} (${cliente.nombre}): mora [${mora.join(', ')}] != [${moraEsperada.join(', ')}]`);
    }
  }

  for (const [documento, esperado] of Object.entries(CLIENTES_ESPERADOS)) {
    if (!clientes.some((c) => c.documento === documento)) {
      problemas.push(`${documento}: no aparece en la cartera`);
    }
  }

  console.log('');
  if (problemas.length > 0) {
    console.log('DIFIERENCIAS CONTRA EL RESULTADO ESPERADO:');
    for (const problema of problemas) console.log(`  - ${problema}`);
    await pool.end();
    process.exit(1);
  }

  console.log('El resultado coincide con el esperado a la fecha de corte.');
  await pool.end();
}

main().catch(async (error: unknown) => {
  console.error('Falló la verificacion:', (error as Error).message);
  await pool.end().catch(() => undefined);
  process.exit(1);
});
