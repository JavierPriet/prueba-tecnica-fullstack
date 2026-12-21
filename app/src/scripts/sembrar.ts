import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { pool } from '../db.js';
import { rutaArchivo } from '../util/rutaDatos.js';
import { normalizarDocumento } from '../pasarela/normalizar.js';
import { leerClientes } from '../util/clientesCsv.js';

async function main(): Promise<void> {
  const csv = await readFile(rutaArchivo('clientes.csv'), 'utf8');
  const clientes = leerClientes(csv);

  for (const cliente of clientes) {
    await pool.query(
      `INSERT INTO clientes (documento, documento_normalizado, nombre, plan, valor_plan_cents,
                              fecha_inicio, dia_cobro, subscription_id)
       VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8)
       ON CONFLICT (documento) DO UPDATE SET
         documento_normalizado = EXCLUDED.documento_normalizado,
         nombre = EXCLUDED.nombre,
         plan = EXCLUDED.plan,
         valor_plan_cents = EXCLUDED.valor_plan_cents,
         fecha_inicio = EXCLUDED.fecha_inicio,
         dia_cobro = EXCLUDED.dia_cobro,
         subscription_id = EXCLUDED.subscription_id`,
      [
        cliente.documento,
        normalizarDocumento(cliente.documento),
        cliente.nombre,
        cliente.plan,
        cliente.valor_plan_cents,
        cliente.fecha_inicio,
        cliente.dia_cobro,
        cliente.subscription_id,
      ],
    );
  }

  console.log(`${clientes.length} clientes cargados.`);
  await pool.end();
}

// Ojo: import.meta.url viene percent-encoded (los espacios), asi que se compara
// con la ruta real del archivo y no con la cadena cruda.
const esEjecucionDirecta =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (esEjecucionDirecta) {
  main().catch(async (error: unknown) => {
    console.error('Falló la carga de clientes:', (error as Error).message);
    await pool.end().catch(() => undefined);
    process.exit(1);
  });
}
