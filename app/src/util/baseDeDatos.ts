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
    if (codigo === '28000' || codigo === '28P01') {
      throw new Error(mensajeDeAcceso(objetivo, nombre));
    }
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

/**
 * Explica que revisar cuando el servidor de PostgreSQL no acepta el usuario o
 * la contrasena de DATABASE_URL.
 */
function mensajeDeAcceso(objetivo: URL, nombreBase: string): string {
  const usuario = decodeURIComponent(objetivo.username || 'postgres');
  const host = objetivo.host;
  const detalle = `el usuario "${usuario}" no existe o su contrasena no es correcta`;
  return [
    `PostgreSQL no acepto la conexion a ${host} (${detalle}).`,
    'Revisa DATABASE_URL en app/.env: usuario, contrasena y puerto.',
    `Si el usuario todavia no existe, crealo una vez con un superusuario:`,
    `    CREATE ROLE ${usuario} LOGIN PASSWORD 'la-contrasena-que-elijas' CREATEDB;`,
    `y deja en .env:  DATABASE_URL=postgres://${usuario}:la-contrasena-que-elijas@${host}/${nombreBase}`,
  ].join('\n');
}
