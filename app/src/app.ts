import express, { type NextFunction, type Request, type Response } from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { rutas } from './rutas.js';

const aqui = dirname(fileURLToPath(import.meta.url));
const publicDir = resolve(aqui, '../../public');

export function crearApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // El router ya define las rutas con el prefijo /api.
  app.use(rutas);
  app.use(express.static(publicDir));

  app.use((req: Request, res: Response) => {
    if (req.path.startsWith('/api/')) {
      res.status(404).json({ ok: false, error: 'Ruta no encontrada.' });
      return;
    }
    res.sendFile(resolve(publicDir, 'index.html'));
  });

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const mensaje = error instanceof Error ? error.message : 'Error inesperado.';
    console.error('Error en la peticion:', mensaje);
    const esJsonInvalido = error instanceof SyntaxError && 'body' in error;
    res.status(esJsonInvalido ? 400 : 500).json({ ok: false, error: mensaje });
  });

  return app;
}
