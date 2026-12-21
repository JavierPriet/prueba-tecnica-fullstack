export interface ClienteCsv {
  documento: string;
  nombre: string;
  plan: string;
  valor_plan_cents: number;
  fecha_inicio: string;
  dia_cobro: number;
  subscription_id: string;
}

export function parsearCsv(texto: string): string[][] {
  const filas: string[][] = [];
  let campo = '';
  let fila: string[] = [];
  let enComillas = false;

  for (let i = 0; i < texto.length; i++) {
    const caracter = texto[i]!;
    if (enComillas) {
      if (caracter === '"') {
        if (texto[i + 1] === '"') {
          campo += '"';
          i++;
        } else {
          enComillas = false;
        }
      } else {
        campo += caracter;
      }
    } else if (caracter === '"') {
      enComillas = true;
    } else if (caracter === ',') {
      fila.push(campo);
      campo = '';
    } else if (caracter === '\n') {
      fila.push(campo);
      filas.push(fila);
      fila = [];
      campo = '';
    } else if (caracter !== '\r') {
      campo += caracter;
    }
  }
  if (campo !== '' || fila.length > 0) {
    fila.push(campo);
    filas.push(fila);
  }
  return filas;
}

export function leerClientes(csv: string): ClienteCsv[] {
  const filas = parsearCsv(csv);
  const encabezado = filas[0] ?? [];
  const indice = (columna: string) => encabezado.indexOf(columna);

  const clientes: ClienteCsv[] = [];
  for (const fila of filas.slice(1)) {
    if (fila.length === 0 || fila.every((valor) => valor.trim() === '')) continue;
    const documento = (fila[indice('documento')] ?? '').trim();
    if (documento === '') continue;

    const valorPesos = Number((fila[indice('valor_plan')] ?? '0').trim());
    if (!Number.isFinite(valorPesos) || valorPesos <= 0) {
      throw new Error(`El valor del plan de ${documento} no es un numero valido.`);
    }

    clientes.push({
      documento,
      nombre: (fila[indice('nombre')] ?? '').trim(),
      plan: (fila[indice('plan')] ?? '').trim(),
      // El padron viene en pesos; la base guarda centavos.
      valor_plan_cents: Math.round(valorPesos * 100),
      fecha_inicio: (fila[indice('fecha_inicio')] ?? '').trim(),
      dia_cobro: Number((fila[indice('dia_cobro')] ?? '0').trim()),
      subscription_id: (fila[indice('subscription_id')] ?? '').trim(),
    });
  }
  return clientes;
}
