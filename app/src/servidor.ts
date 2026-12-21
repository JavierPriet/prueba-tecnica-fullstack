import { crearApp } from './app.js';
import { config } from './config.js';
import { pool } from './db.js';

const servidor = crearApp().listen(config.port, () => {
  console.log(`Cartera Amparo escuchando en http://localhost:${config.port}`);
  console.log(`Fecha de corte por defecto: ${config.fechaCortePorDefecto} (zona ${config.zonaHoraria})`);
});

async function apagar(): Promise<void> {
  servidor.close();
  await pool.end();
  process.exit(0);
}

process.on('SIGINT', apagar);
process.on('SIGTERM', apagar);
