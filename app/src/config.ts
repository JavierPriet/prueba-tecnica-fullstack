import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Carga el .env si existe, sin depender de ninguna libreria externa.
const rutaEnv = resolve(process.cwd(), '.env');
if (existsSync(rutaEnv)) {
  try {
    process.loadEnvFile(rutaEnv);
  } catch (error) {
    console.warn('No se pudo leer el .env:', (error as Error).message);
  }
}

function leer(nombre: string, porDefecto: string): string {
  const valor = process.env[nombre];
  return valor !== undefined && valor.trim() !== '' ? valor.trim() : porDefecto;
}

export interface Config {
  databaseUrl: string;
  port: number;
  zonaHoraria: string;
  fechaCortePorDefecto: string;
}

export const config: Config = {
  databaseUrl: leer('DATABASE_URL', 'postgres://postgres:postgres@localhost:5432/amparo'),
  port: Number(leer('PORT', '3000')),
  zonaHoraria: leer('ZONA_HORARIA', 'America/Bogota'),
  fechaCortePorDefecto: leer('FECHA_CORTE', '2026-11-18'),
};
