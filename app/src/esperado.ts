/**
 * Resultado esperado a la fecha de corte de la sustentacion (2026-11-18).
 *
 * Se calculo aparte, a mano, con el enunciado y los datos de
 * datos/clientes.csv y datos/eventos.json, y se usa como vara de medir:
 * si el codigo cambia estos numeros, el cambio es el que hay que revisar.
 */
export interface ClienteEsperado {
  estado: 'Al día' | 'En mora' | 'Cancelado';
  mora: string[];
}

export const CORTE_ESPERADO = '2026-11-18';

export const CLIENTES_ESPERADOS: Record<string, ClienteEsperado> = {
  '1012345001': { estado: 'Al día', mora: [] },                    // Ana Rojas
  '1012345002': { estado: 'Al día', mora: [] },                    // Bruno Salcedo
  '1012345003': { estado: 'Al día', mora: [] },                    // Carla Mendoza
  '1012345004': { estado: 'En mora', mora: ['2026-10'] },          // Diego Paredes
  '1012345005': { estado: 'En mora', mora: ['2026-09'] },          // Elena Vargas (devolucion)
  '1012345006': { estado: 'Al día', mora: [] },                    // Fabio Quintero (devolucion parcial)
  '52345007': { estado: 'Al día', mora: [] },                      // Gloria Nieto (api 2024-06)
  '1012345008': { estado: 'En mora', mora: ['2026-11'] },          // Hugo Lozano
  '1012345009': { estado: 'Cancelado', mora: [] },                 // Irene Cabrera
  '1012345010': { estado: 'Al día', mora: [] },                    // Jorge Almanza (doble cobro)
  '1045778210': { estado: 'Al día', mora: [] },                    // Karen Ospina (documento con formato)
  '1012345012': { estado: 'En mora', mora: ['2026-09', '2026-10', '2026-11'] }, // Luis Barrera
  '1012345013': { estado: 'Al día', mora: [] },                    // Marta Cifuentes (disputa)
  '1012345014': { estado: 'Al día', mora: [] },                    // Nicolas Herrera (pago corto)
  '1012345015': { estado: 'Al día', mora: [] },                    // Olga Pinzon (pago tardio)
};

export const TOTALES_ESPERADOS = {
  clientes: 15,
  al_dia: 10,
  en_mora: 4,
  cancelados: 1,
  clientes_en_mora: 4,
  cobrado_cents: 275_480_000,
  devuelto_cents: 4_990_000,
  neto_cents: 270_490_000,
  saldo_cobrar_cents: 25_940_000,
};
