import { Router, type Request, type Response } from 'express';
import { config } from './config.js';
import { cartera, detalleCliente, eventosRecientes, recaudoPorPeriodo } from './cartera/consultas.js';
import { casosParaRevisar } from './cartera/casos.js';
import { procesarEvento } from './pasarela/procesar.js';
import { validarSobre } from './pasarela/normalizar.js';

export const rutas = Router();

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

function corteDe(consulta: unknown): string {
  const valor = typeof consulta === 'string' ? consulta.trim() : '';
  if (valor === '') return config.fechaCortePorDefecto;
  if (!FECHA.test(valor)) {
    throw new Error('La fecha de corte debe tener el formato AAAA-MM-DD.');
  }
  return valor;
}

/**
 * Recibe un evento de PagoNorte. La pasarela exige 2xx en menos de 5 segundos,
 * asi que se responde rapido y el trabajo real queda en la base.
 */
rutas.post('/api/eventos', async (req: Request, res: Response) => {
  const { evento, error } = validarSobre(req.body);
  if (!evento) {
    res.status(400).json({ ok: false, error });
    return;
  }

  const resultado = await procesarEvento(evento);
  res.status(resultado.duplicado ? 200 : 202).json({
    ok: true,
    id: evento.id,
    tipo: evento.type,
    resultado: resultado.resultado,
    detalle: resultado.detalle,
  });
});

rutas.get('/api/cartera', async (req: Request, res: Response) => {
  const corte = corteDe(req.query.corte);
  const resultado = await cartera(corte);
  const estado = typeof req.query.estado === 'string' ? req.query.estado : '';
  const clientes = estado ? resultado.clientes.filter((c) => c.estado === estado) : resultado.clientes;
  res.json({ ...resultado, clientes });
});

rutas.get('/api/cartera/:documento', async (req: Request, res: Response) => {
  const corte = corteDe(req.query.corte);
  const documento = String(req.params.documento ?? '');
  const detalle = await detalleCliente(documento, corte);
  if (!detalle) {
    res.status(404).json({ ok: false, error: 'Cliente no encontrado.' });
    return;
  }
  res.json(detalle);
});

rutas.get('/api/recaudo', async (req: Request, res: Response) => {
  const corte = corteDe(req.query.corte);
  res.json({ corte, periodos: await recaudoPorPeriodo(corte) });
});

rutas.get('/api/casos', async (req: Request, res: Response) => {
  const corte = corteDe(req.query.corte);
  res.json({ corte, casos: await casosParaRevisar(corte) });
});

rutas.get('/api/eventos', async (req: Request, res: Response) => {
  const limite = Number(req.query.limite ?? 100);
  res.json({ eventos: await eventosRecientes(Number.isFinite(limite) ? limite : 100) });
});

rutas.get('/api/salud', (_req: Request, res: Response) => {
  res.json({ ok: true, zona_horaria: config.zonaHoraria, fecha_corte: config.fechaCortePorDefecto });
});
