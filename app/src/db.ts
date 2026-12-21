import pg from 'pg';
import { config } from './config.js';

const { Pool } = pg;

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 10,
  idleTimeoutMillis: 30_000,
});

pool.on('error', (error) => {
  console.error('Error inesperado en el pool de Postgres:', error.message);
});

export async function consultar<T>(texto: string, parametros: unknown[] = []): Promise<T[]> {
  const resultado = await pool.query(texto, parametros);
  return resultado.rows as T[];
}

export async function consultarUna<T>(texto: string, parametros: unknown[] = []): Promise<T | undefined> {
  const filas = await consultar<T>(texto, parametros);
  return filas[0];
}

export async function cerrarPool(): Promise<void> {
  await pool.end();
}
