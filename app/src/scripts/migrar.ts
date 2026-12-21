import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../db.js';
import { asegurarBaseDeDatos } from '../util/baseDeDatos.js';

const aqui = dirname(fileURLToPath(import.meta.url));

function rutaEsquema(): string {
  const candidatas = [
    resolve(aqui, '../../../sql/001_esquema.sql'),
    resolve(process.cwd(), 'sql/001_esquema.sql'),
    resolve(process.cwd(), '../sql/001_esquema.sql'),
  ];
  for (const ruta of candidatas) {
    if (existsSync(ruta)) return ruta;
  }
  throw new Error('No se encontro sql/001_esquema.sql');
}

async function main(): Promise<void> {
  await asegurarBaseDeDatos();
  const sql = await readFile(rutaEsquema(), 'utf8');
  await pool.query(sql);
  console.log('Esquema aplicado.');
  await pool.end();
}

main().catch(async (error: unknown) => {
  console.error('Falló la migración:', (error as Error).message);
  await pool.end().catch(() => undefined);
  process.exit(1);
});
