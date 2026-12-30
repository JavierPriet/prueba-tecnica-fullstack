# PRESENTACION — Cartera Amparo

Material para la sustentación de 45 minutos: guion por secciones, texto de las diapositivas,
casos de uso, guion de la demo en vivo y **banco de preguntas con respuesta**.

Las diapositivas están en [`presentacion/index.html`](presentacion/index.html): un archivo HTML
único, sin build y sin internet. Se abre con doble clic y se avanza con las flechas del teclado.
Para ver el guion de cada diapositiva está la sección 2 de este documento.

---

## 1. Cómo usar este material

| Archivo | Para qué sirve |
|---|---|
| `presentacion/index.html` | Las diapositivas para compartir pantalla en la sustentación. |
| `PRESENTACION.md` (este) | El guion, los datos exactos, la demo y las preguntas con respuesta. |
| `DECISIONES.md` | Qué decidí y por qué. **Es la respuesta a casi todas las preguntas de criterio.** |
| `ARQUITECTURA.md` | Cómo funciona por dentro, para el recorrido por el código. |
| `REVISION.md` | La revisión escrita del PR, con su veredicto y sus 13 comentarios. |

Regla de oro de la sustentación: **si una pregunta es de criterio, la respuesta está en
`DECISIONES.md`**. No hace falta memorizar: hay que saber que está escrito y explicar el "por
qué" con tus palabras.

---

## 2. Guion de los 45 minutos

| Minutos | Bloque | Qué haces |
|---|---|---|
| 0–5 | **El problema** | De la hoja de cálculo a la pantalla. Qué pregunta se responde. |
| 5–10 | **La solución en 30 segundos** | Recibo eventos, guardo hechos, calculo el estado, lo muestro. Diapositivas 1–3. |
| 10–16 | **Decisiones de negocio** | Las 4 que cambian el resultado (zona horaria, devolución completa, pago parcial, cancelación). Diapositivas 4 y 5. |
| 16–22 | **La demo en vivo** | La pantalla: filtro, ficha de un cliente en mora, recaudo, casos. Ver sección 4. |
| 22–28 | **Cómo está construido** | Un CTE de 7 etapas, idempotencia en dos niveles, la zona horaria en un solo lugar. Diapositivas 6–8. |
| 28–34 | **Los casos para revisar** | 19 reglas deterministas, no heurísticas. Diapositiva 9. |
| 34–40 | **Cómo comprobé que los números son correctos** | La vara de medir calculada a mano, `npm run verificar`, las 16 pruebas, y que la verificación me encontró un error a mí. Diapositiva 10. |
| 40–45 | **Qué dejé fuera y qué haría primero** | Autenticación, cola, respaldo, pruebas de carga. Y el veredicto de la revisión. Diapositivas 11–13. |

Si te preguntan algo y no sabes, la respuesta honesta y valorada es: *"eso está fuera del
alcance que me propuse, está escrito en `DECISIONES.md` en la sección 3, y lo haría en este
orden"*.

---

## 3. Texto de las diapositivas

El mazo tiene **13 diapositivas**. En el archivo HTML se avanza con las flechas del teclado (o con
los botones del pie) y con `F` se pone en pantalla completa. `Ctrl+P` imprime una diapositiva
por página.

### Diapositiva 1 — Portada
> **Cartera Amparo** · Estado de cada cliente a una fecha de corte
> PagoNorte → eventos → cartera → pantalla
> TypeScript · PostgreSQL · sin ORM

### Diapositiva 2 — El problema
> Hoy el control de cartera está en una hoja de cálculo y **nadie sabe con certeza quién está en mora**.
>
> - La hoja se actualiza a mano y se desactualiza el mismo día.
> - No hay forma de responder "¿quién estaba en mora el 30 de octubre?".
> - Un cobro devuelto o un cobro doble se descubre cuando el cliente reclama.
>
> **Lo que entregué:** un servicio que recibe los eventos de PagoNorte, sabe en qué estado está
> cada cliente a cualquier fecha de corte, y explica **por qué**.

### Diapositiva 3 — La solución en 30 segundos
> 1. **Recibo** los eventos de la pasarela, uno por petición, y los guardo.
> 2. **Guardo hechos**, no estados: eventos, pagos, devoluciones, cancelaciones, cobros fallidos.
> 3. **Calculo** el estado a la fecha de corte que me pidan, con una consulta.
> 4. **Muestro**: lista de clientes, por qué está en mora, recaudo por periodo y casos para revisar.
>
> **La idea central:** como guardo hechos y no estados, preguntar por otra fecha **no reprocesa
> nada** y nunca queda desactualizado.

### Diapositiva 4 — Las cuatro decisiones que cambian el resultado
> | Situación | Decisión | Por qué |
> |---|---|---|
> | Periodo de la API 2024-06 | Se deriva de `paid_at` en **hora de Bogotá**, no de UTC | Es lo que dice la documentación |
> | Pago devuelto **completo** | El periodo deja de estar cubierto (una devolución parcial no) | El enunciado solo menciona la devolución completa |
> | Pago por menos del valor del plan | El periodo **queda cubierto**; el faltante se reporta como caso | La regla escrita es "tiene un pago aprobado" |
> | Suscripción cancelada | Los periodos exigibles desde la fecha de cancelación ya no se cobran | El 1 de octubre a Irene ya no le tocaba pagar |
>
> Son 3 clientes en mora con una decisión y 4 con la otra.

### Diapositiva 5 — El caso de Gloria: la misma fecha, dos respuestas
> **2026-11-01T02:40Z**
>
> → En Bogotá: **31 de octubre, 9:40 p. m.** Cubre el periodo octubre. **Al día.**
> → En UTC: 1 de noviembre. Se le atribuiría a noviembre, que ya estaba exigible. **En mora.**
>
> La zona horaria se decide en **un solo lugar** (`config.ts`). En la base se guarda el instante
> UTC y también la fecha local, porque lo que se compara con el día de cobro es la fecha local.
> A un corte del 30 de octubre, Gloria aparece en mora: pagó el 31.

### Diapositiva 6 — Cómo está construido
> ```
> POST /api/eventos → validar → normalizar → transacción → 2xx
> ```
>
> **TypeScript + Express + PostgreSQL, sin ORM.** El cálculo de cartera es un SQL con CTE que se
> puede leer y discutir en la sustentación, en vez de una capa de abstracción que esconde la lógica.
>
> - **Validar:** que el sobre sea un evento de PagoNorte; si no, 400.
> - **Normalizar:** montos a centavos, documento sin formato, fecha local de Bogotá.
> - **Transacción:** guardar el evento y aplicar el hecho en la misma transacción.
> - **Responder:** 202 aplicado, 200 duplicado, 400 inválido. Mediana de 4 ms.
>
> 8 tablas: clientes, eventos, recepciones, pagos, devoluciones, cobros_fallidos, cancelaciones,
> eventos_otros.

### Diapositiva 7 — El cálculo: un CTE de 7 etapas
> `params` → `periodos` → `periodos_exigibles` → `pagos_con_cliente` → `pagos_movimiento` →
> `periodo_resumen` → `cliente_periodo` → `cliente_resumen`
>
> - Etapa 1–2: qué periodos existen y cuáles ya son exigibles a la fecha de corte.
> - Etapa 3: a quién pertenece cada pago (por `subscription_id`, y si no, por documento normalizado).
> - Etapa 5: la cobertura de cada periodo (un pago no devuelto por completo lo cubre).
> - Etapa 7: **sin periodos sin cubrir = al día; con alguno = en mora; cancelado = cancelado.**
>
> Todo en **una consulta**. La fecha de corte es un parámetro.

### Diapositiva 8 — Idempotencia: el detalle que nadie ve pero todos preguntan
> La pasarela **reintenta** y **reemite**. Son dos cosas distintas:
>
> | | Qué es | Cómo lo detecto | Dónde lo detengo |
> |---|---|---|---|
> | **Reintento** | el mismo evento otra vez | mismo `id` | `ON CONFLICT (id) DO NOTHING` |
> | **Reemisión** | el mismo pago con id nuevo | mismo `payment_id` | `ON CONFLICT (payment_id) DO NOTHING` |
>
> Sin el segundo nivel, el recaudo de Carla Mendoza se contaría dos veces.
> Además hay una bitácora aparte (`recepciones`) que deja **visible** cada reintento, en vez de
> hacerlo desaparecer.

### Diapositiva 9 — Casos para revisar
> **19 reglas deterministas**, no heurísticas. Cada caso dice qué pasó, con qué evidencia, y en qué
> severidad: **alta** (plata o identidad en riesgo) · **media** (confirmar antes de actuar) ·
> **baja** (informativo).
>
> A la fecha de corte se disparan **22 casos**: 6 alta, 10 media, 6 baja. Ejemplos:
>
> - `pago_posterior_a_cancelacion` — a Irene le llegó un cobro de un periodo que ya no estaba vigente.
> - `doble_cobro_periodo` — a Jorge le llegó dos cobros del mismo periodo.
> - `cliente_sin_cobros` — Luis no tiene **ningún** cobro ni intento de cobro en el flujo.
> - `disputa_abierta` — Marta tiene una disputa abierta por un cobro.

### Diapositiva 10 — Cómo comprobé que los números son correctos
> 1. **Vara de medir a mano**: antes de escribir el código calculé el estado de los 15 clientes
>    leyendo el enunciado y los datos. Está escrito en `app/src/esperado.ts`.
> 2. **`npm run verificar`**: imprime la cartera completa y **sale con error si un solo número
>    difiere**.
> 3. **`npm test`**: 16 pruebas (12 unitarias + 4 de integración contra la base real).
> 4. **Reproducción real**: los 65 eventos de `datos/eventos.json`, uno por uno y en orden, por
>    HTTP contra el endpoint de verdad. 65 respuestas 2xx.
> 5. **Revisión de la pantalla** contra la salida de la API.
>
> **Y la verificación me encontró un error a mí:** mi tabla esperaba 3 en mora y son 4 (faltaba
> Elena Vargas). El código estaba bien; la vara de medir mal. Ese es justo el argumento de
> comparar contra un cálculo independiente y no contra lo que el servicio devuelve.

### Diapositiva 11 — Qué dejé fuera, y qué haría primero
> **Fuera, y escrito en `DECISIONES.md`:**
> 1. **Autenticación** — el endpoint de eventos no valida que quien llama sea PagoNorte.
> 2. **Cola con reintentos** — el endpoint responde rápido, pero no reintenta una escritura a medio hacer.
> 3. **Reconciliación con la pasarela** — solo conozco lo que me llega.
> 4. **Alertas y recordatorios** — la pantalla es de consulta.
> 5. **Monedas** — se asume COP.
>
> **Antes de producción, en este orden:** autenticación → cola con reintentos → respaldo →
> alertas de eventos incompletos → pruebas de carga.
>
> **Medido:** latencia real del endpoint, mediana **4 ms**, máximo **64 ms** (requisito: 2xx en
> menos de 5 s).

### Diapositiva 12 — La revisión del PR: "no se puede unir todavía"
> **Cinco bloqueantes:**
> 1. Token de WhatsApp de producción escrito en el código.
> 2. Inyección SQL en el filtro por plan.
> 3. Una prueba que no prueba nada.
> 4. Dedupe no garantizado por la base de datos.
> 5. Un `catch` que se traga el error y responde 200.
>
> **Y lo que no pude confirmar:** la unidad de `valor_plan`, qué hace exactamente
> `clientesEnMora` y si trabaja en UTC, si el token es de producción o de pruebas, si el
> endpoint queda detrás de un proxy con autenticación, si hay más de un consumidor, y qué hace el
> cliente HTTP ante un 429.
>
> **El problema más caro no es un bug:** la descripción del PR promete "no escribirle dos veces el
> mismo día" y **ni la base ni el código lo garantizan**.

### Diapositiva 13 — Cierre
> **Cartera Amparo** — eventos que se guardan, hechos que se derivan, y una pantalla que dice por qué.
>
> 15 clientes · 10 al día · 4 en mora · 1 cancelado · Saldo $259.400 · Recaudo neto $2.704.900
>
> Código, `DECISIONES.md`, `ARQUITECTURA.md` y `REVISION.md` en el repositorio.


---

## 4. Casos de uso

### Uso 1 — La pasarela avisa que hubo un cobro
> **Quién:** PagoNorte. **Qué:** manda un `payment.succeeded`.
> **Cómo responde el sistema:** 202 en milisegundos, después de guardar y aplicar en una
> transacción corta. La pasarela exige 2xx en menos de 5 segundos: medí la latencia real y la
> mediana es **4 ms** (máximo 64 ms).
> **Qué pasa si lo manda otra vez:** no se aplica dos veces. Si es el mismo `id` es un reintento;
> si es un id nuevo con el mismo `payment_id`, es una reemisión. Las dos se registran como
> entrega, y solo una se aplica.

### Uso 2 — La persona de cartera pregunta: ¿quién me debe?
> **Quién:** el equipo de cartera. **Qué:** abre la pantalla y ve la lista con el estado de los 15
> clientes. Con el interruptor **"Solo en mora"** quedan los 4 que debe contactar hoy.
> **Resultado:** 10 al día, 4 en mora, 1 cancelado. Saldo por cobrar $259.400.

### Uso 3 — La persona de cartera pregunta: ¿por qué está en mora?
> Abre la ficha del cliente y ve la sección **"Por que esta asi"**: qué periodo se exigía, qué
> pasó con sus cobros, cuántos intentos de cobro hubo, cuánto se cobró y cuánto se devolvió, y el
> saldo.
> Ejemplo de la demo: **Elena Vargas** — el periodo 2026-09 se exigía el 1 de septiembre y no
> tiene ningún pago aprobado; no hay intentos de cobro registrados para ese periodo.

### Uso 4 — La persona de cartera quiere ver los casos raros antes de llamar
> La pestaña **"Casos para revisar"** lista 22 situaciones ordenadas por severidad, cada una con
> su detalle y su evidencia. Los casos de severidad alta son los que pueden implicar plata o una
> identidad equivocada, y por eso salen primero.

### Uso 5 — El equipo quiere saber cómo viene el recaudo
> La pestaña **"Recaudo por periodo"**: lo cobrado, lo devuelto y el neto de cada mes, cuántos
> clientes pagaron y cuántos quedaron sin cubrir.
> Agosto $688.700 · Septiembre $658.800 · Octubre $648.700 · Noviembre $708.700 → **neto $2.704.900**.

### Uso 6 — Alguien pregunta por el pasado
> La fecha de corte se puede cambiar en la pantalla. El cálculo es **"as-of"**: a esa fecha solo
> cuentan los hechos que ya habían ocurrido.
> Ejemplo: al **30 de octubre**, Gloria Nieto aparece en mora (pagó el 31). Al **1 de agosto**,
> Irene todavía no aparece como cancelada (se canceló el 30 de septiembre).
> Lo que **no** hay es una foto del estado: si un evento llega tarde, el histórico se recalcula.

### Uso 7 — Alguien audita qué llegó
> La pestaña **"Eventos recibidos"** muestra cada evento, su tipo, la versión de la API, cuándo
> llegó, qué resultado tuvo y **cuántas veces lo entregó la pasarela**.

---

## 5. Demo en vivo (guion de clicks)

1. **Antes de empezar**, en una terminal: `npm start`. En otra: `npm run reproducir -- --limpiar`
   y `npm run verificar` (para tener el "coincide con lo esperado" a la mano si lo preguntan).
2. Abre `http://localhost:3000`. Señala los cuatro indicadores de arriba.
3. Marca **"Solo en mora"** → quedan 4 filas. Di los nombres en voz alta:
   **Diego Paredes** (octubre), **Elena Vargas** (septiembre), **Hugo Lozano** (noviembre),
   **Luis Barrera** (septiembre, octubre y noviembre).
4. **Haz clic en Elena Vargas** → la ficha lateral. Señala **"Por que esta asi"**: el periodo
   2026-09, la fecha en que se exigía, y que no hay ningún pago aprobado ni intentos de cobro.
   Abajo, el resumen: cobrado $119.600, devuelto $29.900, saldo $29.900.
   *Esta es la historia que mejor explica el valor del sistema: no dice "está en mora", dice por qué.*
5. Pestaña **"Recaudo por periodo"**: los cuatro meses y el neto de $2.704.900.
6. Pestaña **"Casos para revisar"**: baja a los de severidad alta y cuenta en voz alta los 6.
   Señala el de Irene Cabrera (cobro de un periodo cancelado) y el de Jorge Almanza (doble cobro).
7. Pestaña **"Eventos recibidos"**: el evento `payment.disputed` que no está en la documentación,
   y el que llegó dos veces.
8. Si preguntan por la fecha de corte: cambia el campo a **2026-10-30** y explica que Gloria
   aparece en mora porque pagó el 31.

---

## 6. Los números que tienes que saber de memoria

| Dato | Valor |
|---|---|
| Clientes | 15 |
| Al día / en mora / cancelados | 10 / 4 / 1 |
| Los 4 en mora | Diego Paredes (2026-10) · Elena Vargas (2026-09) · Hugo Lozano (2026-11) · Luis Barrera (2026-09, 10, 11) |
| Cancelado | Irene Cabrera |
| Saldo por cobrar | $259.400 |
| Recaudo neto | $2.704.900 (ago 688.700 · sep 658.800 · oct 648.700 · nov 708.700) |
| Casos para revisar | 22 = 6 alta + 10 media + 6 baja (19 reglas en el código) |
| Eventos del histórico | 65 = 61 aplicados + 1 reemitido + 1 duplicado + 1 tipo no documentado + 1 incompleto |
| Contenido de la base | 64 eventos · 130 recepciones · 53 pagos · 3 devoluciones · 5 cobros fallidos · 15 clientes |
| Pruebas | 16 (12 unitarias + 4 de integración), 16 pasan |
| Latencia del endpoint | mediana 4 ms · máximo 64 ms (requisito: 2xx en < 5 s) |
| Tablas | 8 · Reglas de casos: 19 · Etapas del CTE: 7 · Endpoints: 6 (1 POST + 5 GET) |

---

## 7. Banco de preguntas y respuestas

### 7.1 Reglas de negocio

**P. ¿Por qué un pago por debajo del valor del plan deja el periodo cubierto?**
Porque la regla escrita del enunciado es "un periodo está cubierto cuando tiene un pago aprobado".
Cambiar la cobertura por un monto parcial sería inventar una regla de negocio que nadie me dio. Lo
que sí hago es **reportar el faltante**: el caso `monto_distinto_al_plan` dice exactamente cuánto
faltó o cuánto se cobró de más, con severidad media. Si negocio decide que un pago parcial no
cubre, es un cambio pequeño: en la etapa 5 del CTE, `periodo_resumen`.

**P. ¿Y una devolución parcial?**
El enunciado dice que *un pago devuelto por completo* deja de cubrir su periodo. No dice que una
devolución parcial lo haga, así que no lo hace: una devolución parcial deja el periodo cubierto y
reduce el recaudo neto. Está en la tabla de `DECISIONES.md`.

**P. ¿Por qué son 4 en mora y no 3?**
Por **Elena Vargas**: pagó septiembre y le devolvieron el 100% de ese pago, así que el periodo
volvió a quedar sin cubrir. Si el cálculo solo mirara "tiene un pago aprobado" sin mirar la
devolución, ella aparecería al día y el equipo de cartera dejaría de cobrarle $29.900.

**P. ¿Cómo definiste cuándo un periodo es exigible?**
El primero se exige el día de `fecha_inicio`; los siguientes, el día de cobro del cliente. Si el
día de cobro no existe en ese mes, uso el último día del mes.

**P. ¿Por qué Gloria Nieto está al día?**
Su pago es del `2026-11-01T02:40Z`, que en Bogotá es el **31 de octubre** a las 9:40 p. m. Esa
es la hora del comercio, y la documentación de la pasarela dice que el periodo se deriva de
`paid_at` en hora local. Con UTC se concluiría que pagó noviembre y que está en mora. Es el
ejemplo que mejor resume la decisión de zona horaria, y está en la diapositiva 4.

**P. ¿Y si la pasarela manda la fecha en UTC?**
Se normaliza a Bogotá en **un solo lugar**: `config.ts` define `ZONA_HORARIA`, y de ahí sale
todo. En la base se guarda el instante UTC y también la fecha local, porque lo que se compara con
el día de cobro es la fecha local.

**P. ¿Cómo se sabe si una suscripción fue cancelada?**
Por el evento `subscription.cancelled`. Los periodos cuyo día de exigibilidad es posterior o
igual a la fecha de cancelación **no son exigibles**. La cancelación de Irene es
`2026-10-01T04:59:59Z`, que en Bogotá es el 30 de septiembre a las 11:59 p. m.: el 1 de octubre
ya no le tocaba pagar. Por eso igual reporto como caso de severidad alta que le llegó un cobro de
octubre.

**P. ¿Qué pasa si un evento llega antes de que se cargue el padrón de clientes?**
No queda huérfano: **la atribución se recalcula en cada consulta**, no al guardar el evento. Por
eso el `payment.sin_cliente` de la demo se resuelve al consultar, no al recibir.

### 7.2 Diseño técnico

**P. ¿Por qué no guardas el estado del cliente en la base?**
Porque el estado depende de la fecha de corte. Si guardo el estado, tengo que recalcularlo y
guardarlo cada vez que llega un evento o cada día, y el histórico quedaría desactualizado. Al
guardar **hechos** (eventos, pagos, devoluciones, cancelaciones, cobros fallidos) y derivar el
estado en la consulta, preguntar por cualquier fecha es la misma consulta con otro parámetro. El
costo es una consulta más pesada; el beneficio es que el histórico siempre es correcto.

**P. ¿Cómo garantizas que un cobro no se cuente dos veces?**
En dos niveles, porque la pasarela hace dos cosas distintas. El **reintento** (mismo `id` de
evento) se detiene con `ON CONFLICT (id) DO NOTHING` sobre la tabla `eventos`. La **reemisión**
(id nuevo, mismo `payment_id`) se detiene con `ON CONFLICT (payment_id) DO NOTHING` sobre `pagos`.
Sin ese segundo nivel, el recaudo de Carla Mendoza se contaría dos veces. Los dos casos aparecen
en la bitácora `recepciones`, así que el reintento queda **visible** en vez de desaparecer.

**P. ¿Por qué dos tablas, `eventos` y `recepciones`?**
Porque son dos cosas distintas: `eventos` es el estado deduplicado (una fila por evento único) y
`recepciones` es la bitácora append-only de **cada entrega** (una fila por petición recibida).
Con una sola tabla no se puede mostrar a la vez "este evento llegó dos veces" y "este pago se
contó una sola vez".

**P. ¿Por qué no usaste un ORM?**
Porque el cálculo de cartera es donde está la lógica del negocio, y con un ORM queda escondido
dentro de un objeto. Con SQL puedo mostrar el CTE de 7 etapas en la sustentación y defender cada
etapa. El resto de la aplicación sí es TypeScript con `pg` parametrizado.

**P. ¿Hay riesgo de inyección SQL?**
No: todas las consultas van parametrizadas (`$1`), y lo único que viene del usuario es la fecha
de corte, que además se valida con una expresión regular (`^\d{4}-\d{2}-\d{2}$`) antes de
usarse. Ningún valor se concatena en la cadena SQL.

**P. ¿Cómo se maneja la concurrencia?**
Cada evento se procesa en **una transacción** (`BEGIN` … `COMMIT`/`ROLLBACK`): si algo falla, no
queda ni el evento ni el pago aplicados a medias. Las restricciones `UNIQUE` con
`ON CONFLICT DO NOTHING` resuelven la carrera entre dos entregas simultáneas del mismo evento.
El pool de conexiones es de 10.

**P. ¿Por qué la pantalla sin framework?**
Porque el enunciado no pide una SPA, y así el arranque en un equipo limpio es
`npm install && npm start`, sin paso de build del front. La pantalla son cuatro pestañas y una
tabla: no justificaba React/Vite.

**P. ¿Por qué el endpoint responde tan rápido?**
La pasarela exige 2xx en menos de 5 segundos. El evento se guarda y se aplica en una transacción
corta, y todo el cálculo de cartera pasa en las consultas de lectura. Medí la latencia real
contra el endpoint: mediana **4 ms**, máximo **64 ms**.

### 7.3 Conformidad con la pasarela

**P. ¿Qué devuelve el endpoint y cuándo?**
- **202** si el evento se aplicó.
- **200** si ya estaba (reintento): se registra la entrega y no se aplica de nuevo.
- **400** si el sobre no es un evento válido (falta el `id`, el `type` no es texto, el cuerpo no
  es un objeto o es un arreglo).
- **202** también para un evento **incompleto** (no trae datos para atribuirlo) o de **tipo no
  documentado**: se guarda, se reporta como caso y no se aplica.

**P. ¿Por qué un evento incompleto responde 2xx y no 4xx?**
Porque la pasarela reintenta hasta 8 veces y un evento incompleto **no se va a arreglar** en
ninguno de esos reintentos. Devolver 4xx insistía en vano, perdía el caso y llenaba la bitácora
de entregas inútiles. Con 2xx el evento queda guardado y visible en "casos para revisar", que es
justo donde el equipo de cartera tiene que mirar. Solo doy 4xx cuando el error es del cliente y
se puede corregir (JSON inválido, sobre mal formado).

**P. ¿Y si llega un tipo de evento que no está en la documentación?**
Se guarda sin aplicar. `payment.disputed` **no** le quita la cobertura al periodo: la
documentación no dice que una disputa equivalga a una devolución, e inventar esa equivalencia
sería inventar una regla de negocio. Se reporta como caso de severidad alta, porque una disputa
abierta sí es un riesgo que alguien tiene que mirar.

**P. ¿La pasarela garantiza el orden?**
No, y se nota en los datos: hay una devolución que llegó **antes** que el pago al que se
refiere. Por eso la atribución y la cobertura se calculan en la consulta, no en el momento de
recibir el evento. Si se calculara al recibir, esa devolución se quedaría sin pago asociado.

**P. ¿Los montos vinieron en dos formatos?**
Sí. La versión **2026-01** manda centavos como número (`4990000`) y la **2024-06** manda pesos
con dos decimales como texto (`"49900.00"`). En la base todo es **centavos enteros**, y la
normalización vive en una función pura con su prueba.

### 7.4 Casos para revisar

**P. ¿Por qué 19 reglas y no un puntaje de riesgo?**
Porque un puntaje no es auditable. Cada regla es determinista: compara los eventos con el padrón
de clientes y con las reglas de negocio, y devuelve qué pasó y con qué evidencia. Una persona de
cartera puede leer "doble cobro del periodo 2026-10" y actuar; con un "riesgo 73/100" no sabe
qué hacer.

**P. ¿Quién decidió qué entra en esa lista?**
Yo, porque el enunciado dice explícitamente "qué entra en esta lista lo decides tú". La regla que
me impuse: **que sea una situación que una persona de cartera debería mirar antes de hablar con
un cliente**. Todo lo demás se queda afuera, y en `ARQUITECTURA.md` §8 está escrito qué no
implementé como caso y por qué.

**P. ¿Qué son los casos de severidad alta?**
Los que pueden implicar plata o una identidad equivocada: `pago_posterior_a_cancelacion`,
`doble_cobro_periodo`, `cliente_sin_cobros`, `disputa_abierta`, `devolucion_sin_pago` y
`pago_sin_cliente`. Con estos datos se disparan los 6.

**P. ¿Y si un caso se repite cada mes?**
Aparece una vez por periodo. Por eso Luis Barrera tiene tres entradas de
`periodo_en_mora_sin_intentos`: una por cada periodo sin cubrir.

### 7.5 Verificación y calidad

**P. ¿Cómo sé que los números son correctos?**
Porque los comparé contra un cálculo **independiente**: antes de escribir el código calculé a mano
el estado de los 15 clientes a la fecha de corte y lo escribí en `app/src/esperado.ts`. Después,
`npm run verificar` imprime la cartera completa y **sale con error si un solo número difiere**, y
`npm test` corre 16 pruebas (12 unitarias de la normalización y 4 de integración contra la base
real). Además reproduje el histórico entero por HTTP contra el endpoint de verdad: 65 eventos,
65 respuestas 2xx, y el desglose de applied/reemitido/duplicado/no documentado/incompleto.

**P. ¿La verificación llegó a encontrar algo?**
Sí, y me encontró a mí. El primer `npm run verificar` falló porque mi tabla de resultados
esperados decía 3 clientes en mora y 11 al día, cuando son **4 y 10**: había dejado fuera a
Elena Vargas, que está en mora por la devolución de septiembre. El código estaba bien; la vara de
medir mal. Lo dejé escrito en `DECISIONES.md` porque es justamente el argumento de comparar
contra un cálculo hecho por aparte y no contra lo que el servicio devuelve.

**P. ¿Hay pruebas de carga?**
No. Medí la latencia real del endpoint (mediana 4 ms, máximo 64 ms) contra el requisito de 5
segundos, pero no hice una prueba de carga formal. Está anotado como pendiente en
`DECISIONES.md`.

**P. ¿Por qué no hay pruebas de la pantalla?**
La pantalla es JavaScript plano sin build: no hay un arnés de pruebas que justifique montar. Lo
que hice fue verificarla a mano contra la salida de la API, y el servicio sí tiene sus pruebas de
integración. Es una debilidad que reconozco.

### 7.6 Producción y límites

**P. ¿Qué falta para poner esto en producción?**
En este orden: **autenticación** (que el endpoint de eventos valide que quien llama es PagoNorte,
con un secreto compartido o una lista de IPs permitidas, y un login para la pantalla), **cola con
reintentos** por si una escritura falla a mitad de camino, **respaldo de la base**, **alertas**
cuando llega un evento incompleto, y **pruebas de carga** del endpoint.

**P. ¿Cómo se reconcilia con la pasarela si algo no cuadra?**
No hay reconciliación: el servicio solo conoce lo que le llega. Si PagoNorte nunca manda un
evento, el servicio no puede saber que ese cobro existe. Es el punto 3 de lo que dejé fuera.

**P. ¿Qué pasa si un evento llega tarde, después de un corte ya consultado?**
El cálculo es "as-of": el histórico se recalcula con la información nueva. Lo que **no** tengo es
una foto del estado guardado; es el trade-off explícito de no guardar estados. Si una auditoría
exigiera esa foto, habría que guardar el estado diario.

**P. ¿Cómo escala?**
El cálculo es una consulta con CTE sobre unos miles de filas: para el volumen de Amparo va bien.
Con volúmenes grandes, el camino sería materializar el estado por periodo (por cliente y por mes)
en lugar de recalcularlo en cada consulta. No está implementado y está anotado.

**P. ¿Maneja otras monedas?**
No. El campo `currency` se guarda, pero se asume que todo es COP y no se convierte.

**P. ¿Por qué no disparas recordatorios ni cobros?**
Porque el enunciado pide una pantalla de consulta. La pantalla informa; la acción la sigue
tomando una persona. Lo dejo anotado como lo siguiente.

### 7.7 La revisión (`REVISION.md`)

**P. ¿Por qué tu veredicto es "no se puede unir todavía"?**
Por cinco cosas bloqueantes: un **token de WhatsApp de producción** escrito en el código (queda en
el historial de git para siempre), una **inyección SQL** en el filtro por plan (concatenando
`req.query.plan`, que con `?plan=x' OR '1'='1` manda WhatsApp a todos los clientes), una **prueba
que no prueba nada** (`expect(resultado).toBeDefined()` siempre pasa, y el cliente está simulado
para devolver `[]`), un **dedupe no garantizado por la base** (un SELECT seguido de un INSERT, sin
`UNIQUE (documento, fecha)`, con una ventana de carrera entre los dos), y un **`catch` que se
traga el error y responde 200** con `{enviados: 0}`, de modo que el cron registra "todo bien" con
la base caída.

**P. ¿Por qué no entregaste el código corregido?**
Porque lo que se pidió fue una revisión. Además, corregir bien un PR exige contexto que no tengo
(¿quién consume el endpoint?, ¿el token es de pruebas?, ¿la unidad de `valor_plan`?). Preferí
señalar el problema con precisión y decir qué no pude confirmar, en vez de entregar un parche
con suposiciones.

**P. ¿Qué no pudiste confirmar?**
Seis cosas, entre ellas: la unidad de `valor_plan` en la tabla `clientes` (pesos o centavos),
qué hace exactamente `clientesEnMora` y si trabaja en UTC, si el token es de producción o de
pruebas, si el endpoint queda detrás de un proxy con autenticación, si hay más de un consumidor
(cron por HTTP o llamada directa), y qué hace el cliente HTTP de WhatsApp ante un 429.

**P. ¿Son comentarios de estilo o de fondo?**
De fondo, y priorizados: 5 bloqueantes, 6 importantes, 2 menores. Cada uno con archivo y línea,
el fragmento de código, por qué es un problema y qué propongo. Y el más caro de todos no es un
bug: es que **la descripción del PR promete "no escribirle dos veces el mismo día" y ni la base
ni el código lo garantizan** — eso es una promesa que el código actual no puede cumplir.

### 7.8 Pregutas incómodas (esto es lo que no sé)

Si te preguntan esto, la respuesta honesta gana más puntos que una respuesta inventada:

1. **No hice pruebas de carga reales.** Medí latencia con el volumen del enunciado.
2. **Docker no está instalado en esta máquina**, así que el `docker-compose.yml` y el `Dockerfile`
   que dejé están **documentados pero no probados**. La ruta que sí verifiqué de punta a punta es
   Node + PostgreSQL. Si el equipo evaluador usa Docker, ese camino no está probado por mí.
3. **No hay autenticación en ninguna parte.** Es la primera cosa que pondría en producción.
4. **La lista de "casos para revisar" no la validó nadie del equipo de cartera.** La definí yo con
   el criterio del enunciado; con usuarios reales, la lista cambiaría.
5. **No hay despliegue real ni plan de despliegue.** Solo un `npm start` local.
6. **No probé el comportamiento con la base caída o lenta**, solo el error de conexión con usuario
   o contraseña equivocados.
7. **No hay alertas**: si un evento llega incompleto, se ve en la pantalla, pero nadie recibe un
   aviso.

### 7.9 Sobre el uso de IA

**P. ¿Usaste IA?**
Sí, y está asumido en las reglas de la prueba. Lo que importa es que **todo lo entregado está
explicado y se puede defender**: cada decisión de negocio está en `DECISIONES.md` con su
razonamiento, la arquitectura está en `ARQUITECTURA.md`, y por qué el código funciona está
justificado, no solo implementado. Si me preguntan por una parte concreta, la respuesta la
tengo en el documento y en el código, no en un chat.

---

## 8. Frases que conviene evitar

| En vez de... | Di... |
|---|---|
| "El sistema siempre funciona bien" | "Con estos datos funciona y lo verifiqué con `npm run verificar` y 16 pruebas; lo que no hice está anotado." |
| "Un cliente está en mora porque no pagó" | "Está en mora porque el periodo 2026-09 no tiene ningún pago aprobado; para Elena Vargas fue una devolución completa." |
| "Los casos los detecta la IA" | "Son 19 reglas deterministas escritas una por una, con severidad y evidencia." |
| "Usé las mejores prácticas" | "El cálculo es un CTE de 7 etapas, todas las consultas van parametrizadas y cada evento se aplica en una transacción." |
| "Se puede mandar a producción ya" | "Antes de producción haría autenticación, cola con reintentos, respaldo, alertas y pruebas de carga, en ese orden." |
| "No sé" | "Eso está fuera del alcance que me propuse; está escrito en `DECISIONES.md` §3 y lo haría en este orden." |
| "El bug era del código" | "Mi vara de medir estaba mal: esperaba 3 en mora y son 4. El código estaba bien." |

---

## 9. Checklist antes de empezar

- [ ] `npm start` corriendo en una terminal propia (no en segundo plano).
- [ ] `npm run reproducir -- --limpiar` y `npm run verificar` ejecutado: "coincide con lo esperado".
- [ ] `npm test` pasa 16/16.
- [ ] Navegador abierto en `http://localhost:3000`, con la pantalla de Clientes.
- [ ] `presentacion/index.html` abierto y listo (o las diapositivas en el portapapeles).
- [ ] Este documento abierto como segunda pantalla, para la parte de preguntas.
- [ ] Los 4 nombres de los clientes en mora memorizados, y Elena Vargas con su historia.
- [ ] `DECISIONES.md` y `REVISION.md` abiertos en otra pestaña, por si te piden "léeme eso".
- [ ] Revisar que el commit esté hecho: `git status` limpio. Lo que no está commiteado no se entrega.