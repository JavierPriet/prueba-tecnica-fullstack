import { readFile } from 'node:fs/promises';
import { pool } from '../db.js';
import { rutaArchivo } from '../util/rutaDatos.js';

interface Argumentos {
  url: string;
  archivo: string;
  espera: number;
  limpiar: boolean;
}

function leerArgumentos(): Argumentos {
  const argumentos = process.argv.slice(2);
  const valor = (nombre: string, porDefecto: string) => {
    const indice = argumentos.indexOf(`--${nombre}`);
    return indice >= 0 && argumentos[indice + 1] ? argumentos[indice + 1]! : porDefecto;
  };
  const puerto = process.env.PORT ?? '3000';
  return {
    url: valor('url', `http://localhost:${puerto}/api/eventos`),
    archivo: valor('archivo', rutaArchivo('eventos.json')),
    espera: Number(valor('espera', '0')),
    limpiar: argumentos.includes('--limpiar'),
  };
}

const TABLAS = [
  'recepciones',
  'eventos_otros',
  'cancelaciones',
  'cobros_fallidos',
  'devoluciones',
  'pagos',
  'eventos',
];

async function limpiar(): Promise<void> {
  await pool.query(`TRUNCATE TABLE ${TABLAS.join(', ')} RESTART IDENTITY CASCADE`);
  console.log('Eventos anteriores borrados.');
}

async function main(): Promise<void> {
  const argumentos = leerArgumentos();
  if (argumentos.limpiar) await limpiar();

  const crudo = await readFile(argumentos.archivo, 'utf8');
  const eventos = JSON.parse(crudo) as Array<Record<string, unknown>>;
  console.log(`Enviando ${eventos.length} eventos a ${argumentos.url}...\n`);

  const conteo = new Map<string, number>();
  let fallidos = 0;

  for (const [indice, evento] of eventos.entries()) {
    const id = String(evento.id ?? 'sin-id');
    const tipo = String(evento.type ?? 'sin-tipo');
    let respuesta: string;

    try {
      const res = await fetch(argumentos.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(evento),
      });
      const cuerpo = (await res.json()) as { resultado?: string; detalle?: string; error?: string };
      const resultado = cuerpo.resultado ?? cuerpo.error ?? `HTTP ${res.status}`;
      conteo.set(resultado, (conteo.get(resultado) ?? 0) + 1);
      if (!res.ok) fallidos++;
      respuesta = resultado;
    } catch (error) {
      fallidos++;
      respuesta = `ERROR ${(error as Error).message}`;
      conteo.set('ERROR', (conteo.get('ERROR') ?? 0) + 1);
    }

    console.log(
      `${String(indice + 1).padStart(3, ' ')}/${eventos.length}  ${tipo.padEnd(24, ' ')} ${id.padEnd(18, ' ')} -> ${respuesta}`,
    );
    if (argumentos.espera > 0) await new Promise((r) => setTimeout(r, argumentos.espera));
  }

  console.log('\nResumen por resultado:');
  for (const [resultado, cantidad] of conteo) {
    console.log(`  ${resultado.padEnd(24, ' ')} ${cantidad}`);
  }
  if (fallidos > 0) {
    console.log(`\n${fallidos} peticiones no salieron con 2xx.`);
    process.exitCode = 1;
  }
  await pool.end();
}

main().catch(async (error: unknown) => {
  console.error('Falló la reproduccion:', (error as Error).message);
  await pool.end().catch(() => undefined);
  process.exit(1);
});
