# ARQUITECTURA

Documento tecnico del servicio de cartera de Amparo: que hace, como esta armado, que reglas
aplica y como resuelve cada caso que aparece en los datos.

Complementa a `DECISIONES.md` (por que se decidio lo que se decidio) y a `REVISION.md` (la
revision del cambio de recordatorios).

---

## 1. Que resuelve el sistema

Hoy Amparo lleva el control de cartera en una hoja de calculo y el equipo no sabe con certeza
quien esta en mora. Este servicio reemplaza esa hoja:

1. **Recibe** las notificaciones de la pasarela PagoNorte, una por peticion.
2. **Reproduce** el historico de eventos contra ese endpoint, en orden.
3. **Calcula** el estado de cada cliente a una fecha de corte: **Al dia**, **En mora** o
   **Cancelado**.
4. **Muestra** el resultado al equipo de cartera, con el detalle de *por que* un cliente esta en
   mora, el recaudo neto por periodo y una lista de **casos para revisar**.

El punto de partida son 15 clientes y 65 eventos entre agosto y noviembre de 2026.

---

## 2. Flujo de extremo a extremo de un evento

```
PagoNorte
   |
   |  POST /api/eventos        (un evento, cuerpo JSON)
   v
[validarSobre]      -> el sobre tiene id, type, api_version?  si no: 400
   |
[procesarEvento]    -> BEGIN
   |                   1. INSERT INTO eventos ... ON CONFLICT (id) DO NOTHING
   |                      - si no inserto: es un REINTENTO -> resultado 'duplicado', COMMIT
   |                   2. INSERT INTO recepciones (bitacora de la entrega)
   |                   3. [aplicar] segun el tipo del evento
   |                   4. UPDATE eventos SET resultado, detalle
   |                   COMMIT
   v
tabla de hechos: pagos | devoluciones | cobros_fallidos | cancelaciones | eventos_otros
   |
   |  (no hay estado guardado: el estado se DERIVA en cada consulta)
   v
[CTE_CARTERA]  ->  periodos exigibles + cobertura + dinero por cliente
   |
   +--> GET /api/cartera          lista con estado
   +--> GET /api/cartera/:doc     detalle y "por que esta en mora"
   +--> GET /api/recaudo          recaudo neto por periodo
   +--> GET /api/casos            casos para revisar
   v
pantalla (4 pestanas)
```

**La idea central:** la base guarda **hechos** (lo que la pasarela conto), no un estado. El estado
a una fecha de corte se calcula con una consulta. Eso permite preguntar por cualquier fecha sin
tener que reprocesar nada, y evita que el estado quede viejo si se carga un evento atrasado.

---

## 3. Arquitectura por capas

```
app/
  sql/001_esquema.sql        esquema (8 tablas + indices)
  src/
    config.ts                variables de entorno y valores por defecto
    db.ts                    pool de PostgreSQL + helpers consultar/consultarUna
    app.ts                   construccion de la app Express (rutas + estaticos + errores)
    servidor.ts              arranque y apagado limpio
    rutas.ts                 endpoints HTTP
    pasarela/
      tipos.ts               forma del evento y resultados posibles
      normalizar.ts          normalizacion por version de API (funciones puras)
      procesar.ts            aplicacion transaccional del evento + idempotencia
    cartera/
      consultas.ts           el calculo del estado (CTE_CARTERA) y los reportes
      casos.ts               las 19 reglas de "casos para revisar"
    scripts/
      migrar.ts              aplica el esquema (y crea la base si no existe)
      sembrar.ts             carga datos/clientes.csv
      reproducir.ts          envia datos/eventos.json al endpoint, uno por uno
      verificar.ts           compara contra el resultado esperado y falla si difiere
    util/
      baseDeDatos.ts         creacion de la base si falta
      clientesCsv.ts         parser de CSV y lectura del padron de clientes
      rutaDatos.ts           encuentra la carpeta datos/ (local o contenedor)
  public/                    pantalla (HTML + CSS + JS sin framework)
  test/                      pruebas unitarias y de integracion
```

**Reglas de dependencias:** las capas se miran hacia adentro.

- `pasarela/` no sabe nada de cartera: solo entiende eventos.
- `cartera/` no sabe nada de HTTP: son funciones que reciben una fecha y devuelven datos.
- `rutas.ts` es el unico que traduce HTTP <-> dominio.
- `scripts/` usa el dominio, no al reves.

Eso permite cambiar el motor de calculo (por ejemplo, moverlo a TypeScript puro) sin tocar la
pasarela, ni la base, ni la pantalla.

---

## 4. Modelo de datos

| Tabla | Que guarda | Clave | Invariante |
|---|---|---|---|
| `clientes` | el padron de clientes | `documento` | `subscription_id` unico; `documento_normalizado` unico |
| `eventos` | un renglon por evento **aplicado** | `id` del evento | un evento se aplica una sola vez |
| `recepciones` | una fila por **entrega recibida** | id serial | evidencia los reintentos |
| `pagos` | un pago aprobado | `payment_id` | un pago se cuenta una sola vez |
| `devoluciones` | una devolucion | `refund_id` | referencia a `pagos.payment_id` (puede no existir) |
| `cobros_fallidos` | un intento de cobro rechazado | `evento_id` | un intento fallido sin `payment_id` se identifica por su evento |
| `cancelaciones` | la cancelacion de una suscripcion | `subscription_id` | una sola cancelacion vigente |
| `eventos_otros` | tipos de evento no documentados | `evento_id` | se guardan, no se aplican |

### Por que dos tablas (`eventos` y `recepciones`)

La pasarela reintenta un evento **conservando su id**. Si solo guardamos `eventos`, ese reintento
desapareceria y no habria forma de saber que la pasarela tuvo problemas. `recepciones` es una
bitacora de_append-only_: una fila por POST recibido, con el resultado. Asi el caso
`evento_reintentado` sale de contar filas, no de adivinar.

Con los datos reales:

| Tabla | Filas | Por que |
|---|---|---|
| `recepciones` | 65 | una por cada POST recibido |
| `eventos` | 64 | el reintento de Bruno Salcedo comparte id, no crea fila nueva |
| `pagos` | 53 | 55 eventos `payment.succeeded`, menos 1 reemision y 1 reintento |
| `devoluciones` | 3 | Elena, Fabio y una devolucion sin pago asociado |
| `cobros_fallidos` | 5 | Diego x2, Olga, Hugo y uno sin atribuir |
| `cancelaciones` | 1 | Irene Cabrera |
| `eventos_otros` | 1 | `payment.disputed` |

### Decisiones de almacenamiento

- **Montos en centavos, enteros.** La API 2026-01 manda centavos; la 2024-06 manda pesos con dos
  decimales como texto. En la base todo es entero en centavos: no hay punto flotante ni redondeos.
- **Se guarda el instante y la fecha local.** `paid_at` es `timestamptz`; `fecha_pago` es la
  fecha en `America/Bogota`. Lo que se compara con el dia de cobro es la fecha local, y la zona se
  decide en un solo lugar (`config.ts`).
- **El documento se guarda dos veces.** `documento` (solo digitos, para comparar) y
  `documento_asis` (como lo mando la pasarela, para poder mostrar que estaba escrito distinto).

---

## 5. Normalizacion de eventos (`pasarela/normalizar.ts`)

La pasarela manda dos versiones del formato a la vez. Cada una tiene su propia lectura de monto y
su propia forma de saber el periodo.

| | 2026-01 (actual) | 2024-06 (anterior) |
|---|---|---|
| `amount` | entero en centavos: `4990000` | texto en pesos: `"49900.00"` |
| `billing_period` | presente | no existe |
| Periodo | el que viene en el campo | **el mes de `paid_at` en hora de Bogota** |

Las funciones son puras (sin base de datos) para poder probarlas solas:

- `normalizarMonto(valor, apiVersion)` -> centavos enteros, siempre.
- `normalizarDocumento(valor)` -> solo digitos. `"1.045.778.210"` y `"CC 1045778210"` se
  vuelven `1045778210`.
- `periodoEnZona(iso, zona)` / `fechaLocal(iso, zona)` -> el mes y la fecha local.
- `normalizarPago / normalizarFallo / normalizarDevolucion / normalizarCancelacion` -> datos ya
  limpios **y la lista de campos que faltar**.
- `validarSobre(cuerpo)` -> valida el sobre del evento y separa los errores que son del
  transportador de los que son del evento.

### El caso que cambia el resultado: Gloria Nieto

Gloria esta en la version 2024-06, asi que su periodo se deriva de `paid_at`:

| Evento | `paid_at` | Mes en UTC | Mes en Bogota | Periodo real |
|---|---|---|---|---|
| `evt_b148d4901ed96f` | 2026-11-01T02:40:00Z | noviembre | **octubre** | 2026-10 |
| `evt_2dd90d98188116` | 2026-11-03T15:00:21Z | noviembre | noviembre | 2026-11 |

Su primer cobro de octubre llego a las 9:40 p. m. del **31 de octubre** en Bogota (son las 2:40
a. m. en UTC). Si se usara UTC, ese pago se asignaria a noviembre, ella quedaria sin cubrir
octubre y apareceria "en mora". Con la zona del comercio, cubre octubre y esta **al dia**.

Es la razon por la que la zona horaria se resuelve una sola vez, en la normalizacion, y no se
recalcula en cada consulta.

---

## 6. Idempotencia: reintento vs reemision

Son dos cosas distintas y la pasarela las hace las dos. El sistema las maneja en dos niveles.

### 6.1 Reintento — mismo `id` de evento

```sql
INSERT INTO eventos (id, ...) VALUES ($1, ...) ON CONFLICT (id) DO NOTHING RETURNING id
```

Si no devuelve filas, el evento ya estaba: se registra la recepcion como `duplicado` y **no se
vuelve a aplicar nada**. Es lo que paso con `evt_304a259ba5af9f` (Bruno Salcedo, el 5 de
octubre), que llego dos veces.

### 6.2 Reemision — id nuevo, mismo `payment_id`

La pasarela puede reemitir un evento que ya habia enviado, conservando los identificadores del
objeto. Como el id del evento es nuevo, el nivel 1 no lo detecta: por eso cada tabla de hechos
tiene su propia clave natural.

```sql
INSERT INTO pagos (...) VALUES (...) ON CONFLICT (payment_id) DO NOTHING RETURNING payment_id
```

Si no devuelve filas, el pago ya estaba: el resultado es `reemitido` y **el recaudo no se
duplica**. Paso con `pay_64a8d32c6f71b9` (Carla Mendoza, periodo 2026-10), que llego en
`evt_fc6496845d9ff1` y `evt_8b10ee8378470c`.

Lo mismo para `devoluciones` (`refund_id`), `cancelaciones` (`subscription_id`) y
`cobros_fallidos` (`evento_id`).

### 6.3 Por que importa

Si no se hiciera, la cartera de Carla Mendoza sumaria $15.980 en octubre en vez de $7.990, y el
saldo por cobrar de los clientes seria incorrecto. El historico de pruebas incluye estos dos casos
a proposito.

### 6.4 Que se responde a la pasarela

| Situacion | Codigo | Por que |
|---|---|---|
| Evento nuevo y aplicado | 202 | se guardo |
| Evento ya recibido (reintento) | 200 | no hay nada que hacer, pero no es un error |
| Sobre invalido (sin id, sin type) | 400 | ni siquiera es un evento |
| Evento con datos incompletos | 202 | se guardo como `incompleto` y queda visible en "casos para revisar" |

La pasarela exige 2xx en menos de 5 segundos y reintenta hasta 8 veces en 24 horas. Un evento con
datos incompletos **va a seguir incompleto** en los 8 reintentos, asi que devolver 2xx evita
insistir y, sobre todo, evita perder el caso: queda guardado y a la vista.

---

## 7. El calculo del estado (`cartera/consultas.ts`)

Todo el calculo esta en un CTE compartido (`CTE_CARTERA`) que usan el listado, el detalle, el
recaudo y los casos. Son siete etapas:

### Etapa 1 - `periodos`: que periodos existen y cuando se exigen

```sql
CROSS JOIN LATERAL generate_series(
    date_trunc('month', c.fecha_inicio)::timestamp,
    date_trunc('month', (SELECT corte FROM params))::timestamp,
    interval '1 month') AS s(periodo)
```

Un renglon por mes desde el inicio del plan hasta el mes del corte. La fecha de exigibilidad es:

- el primer periodo: `fecha_inicio` (el dia en que inicia el plan);
- los siguientes: el dia de cobro de ese mes (`make_date` con `least(dia_cobro, ultimo dia del
  mes)`).

### Etapa 2 - `periodos_exigibles`: que periodos hay que cobrar a la fecha de corte

```sql
WHERE p.fecha_exigencia <= (SELECT corte FROM params)
  AND (cn.fecha_cancelacion IS NULL OR p.fecha_exigencia < cn.fecha_cancelacion)
```

Filtra por la fecha de corte y por la cancelacion. La comparacion es estricta (`<`): un periodo
exigible el mismo dia de la cancelacion ya no se cobra.

Ejemplo de Irene Cabrera: se cancelo el `2026-10-01T04:59:59Z`, que en Bogota es el 30 de
septiembre a las 11:59 p. m. -&gt; `fecha_cancelacion = 2026-09-30`. El periodo 2026-09 se exige
el 1 de septiembre (`2026-09-01 < 2026-09-30`): sigue exigible. El 2026-10 se exige el 1 de
octubre (`2026-10-01 < 2026-09-30` es falso): **ya no se cobra**.

### Etapa 2b - el filtro "as-of": solo lo que ya habia ocurrido

Las tres etapas siguientes filtran por fecha de corte, para que una consulta a una fecha pasada
muestre el estado **de ese dia**, no el estado de hoy con datos de hoy:

```sql
-- el pago solo cuenta si ya se habia cobrado
AND pc.fecha_pago <= (SELECT corte FROM params)
-- la devolucion solo descuenta si ya se habia hecho
AND r.fecha_devolucion <= (SELECT corte FROM params)
-- la cancelacion solo aplica si ya era efectiva
OR cn.fecha_cancelacion > (SELECT corte FROM params)
```

Ejemplo: Gloria Nieto pago el periodo de octubre el **31 de octubre**. A un corte del 30 de
octubre aparece en mora; a un corte del 18 de noviembre esta al dia. Y la cancelacion de Irene
(30 de septiembre) solo aplica a los cortes del 30 de septiembre en adelante.

### Etapa 3 - `pagos_con_cliente`: a quien pertenece cada pago

```sql
LEFT JOIN clientes c1 ON c1.subscription_id = p.subscription_id
LEFT JOIN clientes c2 ON c2.documento_normalizado = p.documento
```

Primero por `subscription_id` (lo mas confiable); si no, por documento normalizado. Si ninguno
coincide, el pago queda sin cliente (`cliente_documento IS NULL`) y se excluye del calculo.

La atribucion se hace **en la consulta**, no al guardar el evento. Si un evento llega antes de que
se cargue el padron de clientes, el pago no queda huerfano para siempre.

### Etapa 4 - `pagos_movimiento`: cuanto se cobro de verdad

```sql
LEFT JOIN LATERAL (
  SELECT SUM(r.monto_cents) AS devuelto
  FROM devoluciones r WHERE r.payment_id = pc.payment_id
) d ON TRUE
```

Se suma lo devuelto **por pago**, no por periodo. Es lo que permite distinguir devolucion completa
de parcial.

### Etapa 5 - `periodo_resumen`: la cobertura de cada periodo

```sql
BOOL_OR(monto_cents - devuelto > 0) AS cubierto
```

Aqui esta la regla central: un periodo esta cubierto si **al menos uno** de sus pagos quedo con
saldo positivo. Un pago devuelto por completo deja saldo 0 y no cubre; uno devuelto partially si.
Si en un periodo hay dos pagos y solo uno se devolvio completo, el periodo sigue cubierto.

### Etapa 6 - `cliente_resumen`: cuantos periodos sin cubrir tiene cada cliente

```sql
COUNT(*) FILTER (WHERE NOT cubierto) AS num_periodos_sin_cobrar,
ARRAY_AGG(periodo ORDER BY periodo) FILTER (WHERE NOT cubierto) AS periodos_sin_cobrar
```

### Etapa 7 - el estado

```sql
CASE
  WHEN cn.fecha_cancelacion IS NOT NULL THEN 'Cancelado'
  WHEN COALESCE(cr.num_periodos_sin_cobrar, 0) > 0 THEN 'En mora'
  ELSE 'Al día'
END AS estado
```

Cancelado tiene precedencia. Si un cliente cancelado debia plata, los periodos sin cubrir siguen
visibles en la ficha (y en el saldo por cobrar), pero su estado es "Cancelado".

### El saldo por cobrar

```sql
(COALESCE(cr.num_periodos_sin_cobrar, 0) * c.valor_plan_cents) AS saldo_cobrar_cents
```

Periodos sin cubrir por el valor del plan. **No** descuenta pagos parciales: Nicolas Herrera pago
$19.900 de un plan de $29.900, su periodo de noviembre esta cubierto y no aparece en el saldo; el
faltante sale como caso "monto distinto al plan".

### Resultado con los datos reales (corte 2026-11-18)

| Cliente | Estado | Periodos sin cubrir | Saldo |
|---|---|---|---|
| Diego Paredes | En mora | 2026-10 | $49.900 |
| Elena Vargas | En mora | 2026-09 | $29.900 |
| Hugo Lozano | En mora | 2026-11 | $29.900 |
| Luis Barrera | En mora | 2026-09, 2026-10, 2026-11 | $149.700 |
| Irene Cabrera | Cancelado | - | $0 |
| Ana, Bruno, Carla, Fabio, Gloria, Jorge, Karen, Marta, Nicolas, Olga | Al dia | - | $0 |

Total: **15 clientes, 10 al dia, 4 en mora, 1 cancelado**, saldo $259.400, recaudo neto
$2.704.900.

---

## 8. Los casos para revisar (`cartera/casos.ts`)

19 reglas deterministas. Cada una es una CTE que se une con `UNION ALL` y produce la misma forma:
codigo, severidad, cliente, titulo, detalle y evidencia en JSON.

Con los datos reales se disparan **22 casos**: 6 de severidad alta, 10 media y 6 baja.

### Severidad alta (6) — plata o identidad en riesgo

| Codigo | Que detecta | Como lo detecta | Caso real |
|---|---|---|---|
| `pago_sin_cliente` | un pago que no pertenece a nadie | el `subscription_id` no esta en `clientes` y tampoco el documento | `pay_ef5ef238aca55a`, documento `1099999999` |
| `devolucion_sin_pago` | se devolvio dinero de un pago que nunca llego | el `payment_id` de la devolucion no esta en `pagos` | `rfd_dfdd640d1fc67f`, $49.900, motivo "duplicate" |
| `doble_cobro_periodo` | mas de un cobro para el mismo periodo | `GROUP BY` por cliente y periodo con `HAVING COUNT(*) > 1` | Jorge Almanza, 2026-11, dos cobros de $79.900 con dos minutos de diferencia |
| `pago_posterior_a_cancelacion` | cobro de un periodo que ya no estaba vigente | el periodo del pago es posterior a la fecha de cancelacion | Irene Cabrera: se cancelo el 30 de septiembre y le llego un cobro de octubre |
| `cliente_sin_cobros` | cliente sin un solo cobro ni intento | no hay pagos ni cobros fallidos para su suscripcion | Luis Barrera: empezo el 1 de septiembre y no aparece en el flujo |
| `disputa_abierta` | una disputa sin resolver sobre un cobro | evento `payment.disputed` contra un pago conocido | Marta Cifuentes, $79.900, "unrecognized_charge" |

### Severidad media (10) — hay que confirmar antes de actuar

| Codigo | Que detecta | Como lo detecta | Caso real |
|---|---|---|---|
| `evento_reemitido` | la pasarela reemitio un evento de un pago ya conocido | dos eventos `payment.succeeded` con el mismo `payment_id` | Carla Mendoza, 2026-10 |
| `monto_distinto_al_plan` | cobro por un monto distinto al plan | `monto_cents <> valor_plan_cents` | Nicolas Herrera: $19.900 en vez de $29.900 |
| `cobro_fallido_sin_atribuir` | intento de cobro rechazado que no se puede atribuir | sin `subscription_id` ni documento | `evt_ae93801a5376c8`, $49.900 |
| `tipo_evento_no_documentado` | tipo de evento que la pasarela no documenta | filas en `eventos_otros` | `payment.disputed` |
| `mora_con_cobro_de_periodo_posterior` | debe un periodo pero pago uno posterior | existe un pago de un periodo mayor al ultimo sin cubrir | Diego Paredes (debe oct, pago nov) y Elena Vargas (debe sep, pago oct y nov) |
| `periodo_en_mora_sin_intentos` | periodo sin cubrir y sin ningun intento de cobro | periodo no cubierto sin `cobros_fallidos` para ese periodo | Elena Vargas (2026-09) y los 3 periodos de Luis Barrera |
| `documento_distinto_al_titular` | el documento del cobro no es el del titular | documento normalizado distinto al del cliente | no se dispara con estos datos |
| `cobro_sin_documento` | cobro sin documento de quien pago | documento normalizado vacio | no se dispara con estos datos |
| `pago_anterior_al_inicio` | cobro de un periodo anterior al inicio del plan | periodo anterior al mes de `fecha_inicio` | no se dispara con estos datos |
| `pago_anticipado` | cobro de un periodo que aun no es exigible | periodo posterior al mes de la fecha de corte | no se dispara con estos datos |

### Severidad baja (6) — informativo

| Codigo | Que detecta | Caso real |
|---|---|---|
| `pago_despues_del_dia_de_cobro` | el pago llego despues de la fecha de exigibilidad | Gloria Nieto (2 veces: pago del 31 de octubre y del 3 de noviembre) y Olga Pinzon (pago del 3 de octubre) |
| `documento_con_otro_formato` | el documento vino escrito de otra forma pero es el mismo | Karen Ospina: `"1.045.778.210"` y `"CC 1045778210"` |
| `evento_reintentado` | la pasarela reintento un evento | `evt_304a259ba5af9f`, 2 entregas |

### Como se leen los casos

- **Severidad = a quien le duele.** Un caso de plata (doble cobro, devolucion sin pago) o de
  identidad (documento que no es el del titular) es de una persona del equipo; lo demas lo puede
  revisar quien mira los logs.
- **La evidencia es el dato crudo**: el `payment_id`, el `evento_id`, las fechas. Para hablar con
  la pasarela o con el cliente hay que poder citar exactamente que evento lo dice.
- **Las reglas no se apagan.** Cada caso dice que le paso, no solo que "algo raro". Por eso el
  detalle esta en texto y no solo en un codigo.

### Lo que **no** se implemento como caso, y por que

- **Una devolucion parcial no deja al cliente en mora.** Fabio Quintero recibio una devolucion de
  $20.000 sobre un plan de $79.900: su periodo sigue cubierto y solo se ve el faltante en el
  recaudo. Cambiar eso seria inventar una regla de negocio.
- **Un `payment.disputed` no quita la cobertura.** La documentacion de la pasarela no lo dice, asi
  que se reporta como caso de severidad alta y se decide a mano. Si se confirmara que una disputa
  equivale a un contracargo, la regla seria una linea: contarla como devolucion.

---

## 9. API HTTP

| Metodo y ruta | Que hace | Respuesta |
|---|---|---|
| `POST /api/eventos` | recibe un evento de PagoNorte | 202 aplicado, 200 duplicado, 400 sobre invalido |
| `GET /api/cartera?corte=AAAA-MM-DD` | lista de clientes con estado y resumen | `{resumen, clientes}` |
| `GET /api/cartera/:documento?corte=...` | ficha del cliente: periodos, pagos, intentos, por que esta en mora | `{cliente, periodos, cobros_fuera_de_periodo}` |
| `GET /api/recaudo?corte=...` | recaudo neto por periodo | `{corte, periodos}` |
| `GET /api/casos?corte=...` | casos para revisar | `{corte, casos}` |
| `GET /api/eventos?limite=100` | ultimos eventos recibidos y cuantas veces llego cada uno | `{eventos}` |
| `GET /api/salud` | zona horaria y fecha de corte por defecto | `{ok, zona_horaria, fecha_corte}` |

Todos los reportes aceptan `corte`; si no se manda, se usa `FECHA_CORTE` (por defecto
2026-11-18).

### El detalle de un cliente

Ademas de los periodos, la ficha trae:

- `intentos_fallidos`: por periodo, los rechazos con su `failure_code` y su fecha. Es lo que
  permite decir "no es que no le cobraron, es que el cobro fue rechazado dos veces".
- `pagos`: por periodo, cada pago con su monto, lo devuelto, su fecha y la version de API con la
  que llego.
- `cobros_fuera_de_periodo`: pagos de periodos que no son exigibles (por ejemplo, el cobro de
  octubre de Irene, que llego despues de la cancelacion). Muestra plata recibida que no corresponde
  a nada cobrable.

---

## 10. La pantalla

Sin framework: HTML + CSS + JavaScript servido por el mismo Express. Sin paso de build, para que en
un equipo limpio la puesta en marcha sea `npm install && npm start`.

Cuatro pestanas:

1. **Clientes** — indicadores arriba (clientes, al dia, en mora, cancelados, saldo por cobrar,
   recaudo neto), filtro de estado, casilla "solo en mora", buscador por nombre o documento, y la
   tabla. Al hacer click en una fila se abre la ficha lateral con el "por que esta asi" y el
   recaudo por periodo.
2. **Recaudo por periodo** — lo cobrado, lo devuelto y el neto de cada mes, con cuantos clientes
   pagaron y cuantos periodos quedaron sin cubrir.
3. **Casos para revisar** — tarjetas ordenadas por severidad, con la evidencia plegable.
4. **Eventos recibidos** — bitacora con el resultado de cada evento y cuantas veces llego.

La fecha de corte es un selector de fecha en la cabecera: cambiarlo recarga todo con ese corte,
que es la forma de responder "¿y a esa fecha?".

---

## 11. Scripts y pruebas

| Comando | Que hace |
|---|---|
| `npm run migrar` | aplica `sql/001_esquema.sql`; crea la base si no existe |
| `npm run sembrar` | carga `datos/clientes.csv` (upsert) |
| `npm run reproducir` | envia los 65 eventos al endpoint, en orden; `--limpiar` borra antes; `--url` apunta a otro destino |
| `npm run verificar` | imprime la cartera y **falla con codigo de error** si un numero difiere de lo esperado |
| `npm test` | 12 pruebas unitarias + 3 de integracion contra la base |

### `app/src/esperado.ts`: la vara de medir

El resultado esperado a la fecha de corte esta escrito a mano en codigo, **calculado aparte** antes
de escribir el servicio:

```ts
export const CLIENTES_ESPERADOS: Record<string, ClienteEsperado> = {
  '1012345004': { estado: 'En mora', mora: ['2026-10'] },   // Diego Paredes
  '1012345005': { estado: 'En mora', mora: ['2026-09'] },   // Elena Vargas
  '1012345008': { estado: 'En mora', mora: ['2026-11'] },   // Hugo Lozano
  '1012345012': { estado: 'En mora', mora: ['2026-09','2026-10','2026-11'] }, // Luis Barrera
  ...
};
```

`npm run verificar` compara ese archivo contra lo que devuelve el servicio, numero por numero y
cliente por cliente.

**Esto ya sirvio para algo:** en la primera corrida la verificacion fallo porque mi tabla de
esperados decia 3 clientes en mora y 11 al dia, cuando son 4 y 10 (habia dejado fuera a Elena
Vargas). El codigo estaba bien y la vara mal. Comparar contra un resultado calculado por aparte
(no contra lo que el propio servicio devuelve) es lo que hace que la comparacion sirva de algo.

---

## 12. Como extenderlo

| Si quiero... | Toco... |
|---|---|
| cambiar las reglas de negocio (cobertura, mora, cancelacion) | `cartera/consultas.ts`, etapas 2, 5 y 7 |
| anadir un caso para revisar | una CTE nueva en `cartera/casos.ts` + su `UNION ALL` |
| soportar otra version de la API | `pasarela/normalizar.ts` + `config.ts` |
| agregar un tipo de evento documentado | `pasarela/procesar.ts`, un `case` mas |
| cambiar la pantalla | `public/` (no hay build) |
| autenticar el endpoint | `src/app.ts`, un middleware antes de `app.use(rutas)` |
| mandar recordatorios | un consumidor de `GET /api/cartera?estado=En mora`; el servicio ya expone el "por que" |

---

## 13. Limites conocidos

- **Sin autenticacion.** El endpoint de eventos acepta cualquiera que lo llame. En produccion
  haria falta un secreto compartido o una allowlist de IPs.
- **Sin cola.** El evento se aplica en una transaccion corta y se responde rapido (requisito de la
  pasarela: 5 segundos), pero no hay reintento interno si una escritura falla a mitad de camino.
- **Sin reconciliacion.** El servicio solo conoce lo que la pasarela le manda; no hay forma de
  preguntarle el estado real de un cobro.
- **Sin historico de estados.** Se puede consultar cualquier fecha de corte con semantica "as-of"
  (solo lo que ya habia ocurrido a esa fecha), pero no se guarda una foto inmutable del estado: si
  un evento llega tarde, el historico se recalcula con esa informacion nueva. Con un historico
  que se corrige a posteriori habria que materializar el estado por dia.
- **Solo COP.** El campo `currency` se guarda pero no se convierte.
- **La resolucion de clientes es estatica.** Un pago que llega antes de cargar el padron queda
  huerfano hasta que se carguen los clientes (en este proyecto el padron se carga primero).
- **Un solo corte a la vez.** Cada consulta recalcula desde los hechos; con millones de eventos
  habria que pensar en materializar el estado por periodo.

---

## 14. Glosario

| Termino | Significado en este proyecto |
|---|---|
| **Periodo** | un mes calendario, `AAAA-MM` |
| **Exigible** | el periodo ya paso su dia de cobro y todavia no esta cubierto |
| **Cubierto** | el periodo tiene al menos un pago aprobado que no fue devuelto por completo |
| **Corte** | la fecha hasta la que se pregunta (`2026-11-18` en la sustentacion) |
| **Recaudo neto** | lo cobrado menos lo devuelto, en centavos |
| **Saldo por cobrar** | periodos sin cubrir, valorados a precio del plan |
| **Reintento** | la pasarela manda el mismo evento otra vez, con el mismo id |
| **Reemision** | la pasarela manda otra vez un evento ya enviado, con id nuevo pero los mismos `payment_id`/`refund_id` |
| **Huerfano** | un evento o movimiento que no se puede atribuir a ningun cliente |
