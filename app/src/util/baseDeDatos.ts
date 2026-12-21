import pg from 'pg';
import { config } from '../config.js';

const { Client } = pg;

/**
 * Si la base no existe, la crea. Para que "npm run migrar" funcione en una
 * maquina limpia sin pasos manuales.
 */
export async function asegurarBaseDeDatos(): Promise<void> {
  const objetivo = new URL(config.databaseUrl);
  const nombre = decodeURIComponent(objetivo.pathname.replace(/^\//, '')) || 'postgres';

  const directo = new Client({ connectionString: config.databaseUrl });
  try {
    await directo.connect();
    await directo.end();
    return;
  } catch (error) {
    await directo.end().catch(() => undefined);
    const codigo = (error as { code?: string }).code;
    if (codigo !== '3D000') throw error;
  }

  const admin = new URL(config.databaseUrl);
  admin.pathname = '/postgres';
  const clienteAdmin = new Client({ connectionString: admin.toString() });
  await clienteAdmin.connect();
  const identificador = '"' + nombre.replace(/"/g, '""') + '"';
  await clienteAdmin.query(`CREATE DATABASE ${identificador}`);
  await clienteAdmin.end();
  console.log(`Base de datos ${nombre} creada.`);
}
