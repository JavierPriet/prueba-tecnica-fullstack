import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Ubica la carpeta "datos" del repositorio: sirve dentro del contenedor
// (/datos) y en local (../datos desde la carpeta app/).
export function carpetaDatos(): string {
  const candidatas: string[] = [];
  if (process.env.RUTA_DATOS) candidatas.push(process.env.RUTA_DATOS);

  const aqui = dirname(fileURLToPath(import.meta.url));
  candidatas.push(resolve(aqui, '../../..', 'datos'));   // dist/src/util -> app/datos
  candidatas.push(resolve(process.cwd(), '..', 'datos'));
  candidatas.push(resolve(process.cwd(), 'datos'));
  candidatas.push('/datos');

  for (const ruta of candidatas) {
    if (existsSync(ruta)) return ruta;
  }
  throw new Error(
    'No se encontro la carpeta "datos". Defina RUTA_DATOS con su ruta.',
  );
}

export function rutaArchivo(nombre: string): string {
  return resolve(carpetaDatos(), nombre);
}
