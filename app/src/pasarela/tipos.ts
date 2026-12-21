export interface EventoPasarela {
  id: string;
  api_version: string;
  type: string;
  created_at: string;
  data: Record<string, unknown>;
}

export type ResultadoProcesamiento =
  | 'aplicado'
  | 'duplicado'
  | 'reemitido'
  | 'tipo_no_documentado'
  | 'incompleto';

export interface ResultadoEvento {
  resultado: ResultadoProcesamiento;
  detalle: string;
  duplicado: boolean;
}
