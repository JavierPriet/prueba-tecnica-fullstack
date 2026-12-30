# DECISIONES

El enunciado deja varios puntos abiertos. Este documento dice qué decidí y por qué, para
que las decisiones no queden escondidas en el código.

## 1. Reglas de negocio que tuve que interpretar

| Situación | Decisión | Por qué |
|---|---|---|
| Periodo exigible | El primero exige el día de `fecha_inicio`; los siguientes, el día de cobro de ese mes. Si el día de cobro no existe en el mes, se usa el último día. | El enunciado dice que el primer cobro es el día en que inicia el plan y los demás caen en su día de cobro. |
| Un periodo está cubierto | Si **al menos uno** de sus pagos no fue devuelto por completo. Una devolución parcial no lo descubre. | El enunciado dice que un pago devuelto por completo deja de cubrir su periodo; no dice que una devolución parcial lo haga. |
| Pago por menos del valor del plan | El periodo **queda cubierto** (hubo un pago aprobado), pero el faltante se reporta como caso para revisar. | La regla escrita es "tiene un pago aprobado". Cambiar la regla de cobertura por un monto parcial sería inventar una regla de negocio. |
| Suscripción cancelada | Los periodos cuyo día de exigibilidad es **posterior o igual** a la fecha de cancelación no son exigibles. El estado es "Cancelado". | La cancelación de Irene es a las `2026-10-01T04:59:59Z`, que en Bogotá es el 30 de septiembre a las 11:59 p. m.: el 1 de octubre ya no le tocaba pagar. |
| Periodo de la versión 2024-06 | Se deriva de `paid_at` en la zona horaria del comercio (Bogotá), no de UTC. | La documentación de la pasarela lo dice así, y es la clave: el pago de Gloria del `2026-11-01T02:40Z` es el 31 de octubre en Bogotá y por eso cubre **octubre**, no noviembre. Con UTC se habría concluido que ella estaba en mora. |
| Documento del pagador | Se comparan solo dígitos: `"1.045.778.210"` y `"CC 1045778210"` son el mismo titular que `1045778210`. | La pasarela dice que el documento es "tal como se escribió en el formulario de pago". |
| Evento que no se puede aplicar | Se guarda y se reporta como caso; la respuesta a la pasarela es 2xx. | Un evento incompleto va a seguir incompleto en los 8 reintentos. Devolver 2xx evita 8 reintentos inútiles y deja el caso visible en la pantalla en vez de perderlo. |
| Tipo de evento no documentado | Se guarda sin aplicar. `payment.disputed` **no** quita la cobertura. | La pasarela puede agregar tipos sin aviso, y la documentación no dice que una disputa equivalga a una devolución. La dispute se reporta como caso de severidad alta. |
| Recaudo neto por periodo | Es lo cobrado menos lo devuelto, **contando cada pago una sola vez**, por `payment_id`. | El histórico incluye un evento reemitido y un evento reintentado; sumarlos inflaría el recaudo. |
| Devolución de un pago que nunca llegó | No se descuenta de ningún periodo (no se sabe a cuál corresponde) y se reporta como caso de severidad alta. | No se puede descontar de donde no se sabe. Inventar el periodo sería peor. |

Identificación de clientes: primero por `subscription_id` y, si no aparece, por documento
normalizado. La atribución se recalcula en cada consulta, no al guardar el evento, para que un
evento que llega antes de cargar el padron de clientes no quede huérfano para siempre.

## 2. Decisiones técnicas

- **TypeScript + Express + PostgreSQL**, sin ORM: el cálculo de cartera es un SQL con CTE que se
  puede leer y discutir en la sustentación, y no una capa de abstracción que esconde la lógica.
- **El cálculo es una consulta, no un estado guardado.** La base guarda los hechos (eventos,
  pagos, devoluciones, cancelaciones) y el estado a una fecha de corte se deriva de esos hechos.
  Así el mismo servicio sirve cualquier fecha de corte y no queda desactualizado.
- **Idempotencia en dos niveles**: por `id` de evento (el reintento) y por `payment_id` /
  `refund_id` (la reemisión, que llega con un id nuevo).
- **Montos en centavos, enteros.** El enunciado mezcla centavos y pesos según la versión de la
  API; en la base todo es centavos.
- **Fechas locales guardadas junto a los instantes UTC.** `fecha_pago`, `fecha_cancelacion` y
  `fecha_exigencia` son fechas en Bogotá, que es lo que se compara con el día de cobro. Así la
  zona horaria se decide en un solo lugar y no se repite en cada fórmula.
- **Pantalla sin framework** (HTML, CSS y JavaScript servido por el mismo Express): el enunciado
  no pide una SPA y así el arranque en un equipo limpio es `npm install && npm start`.

## 3. Qué dejé por fuera

1. **Autenticación.** El endpoint de eventos no valida que quien llama sea PagoNorte (se
   documenta que en producción debería hacerse con un secreto compartido o IP allowlist), y la
   pantalla no tiene login. Es lo primero que pondría antes de exponerlo.
2. **Cola de trabajos.** El endpoint responde rápido porque el evento se guarda en una
   transacción corta, pero no hay reintento interno si una escritura falla a mitad de camino.
3. **Reconciliación con la pasarela.** No hay una forma de pedirle a PagoNorte el estado real de
   un cobro; el servicio solo conoce lo que le llega.
4. **Histórico de estados.** Se puede consultar cualquier fecha de corte que se le pida, y la
   consulta es "as-of": solo cuentan los hechos que **ya habían ocurrido** a esa fecha. Un pago
   cuenta si su fecha de cobro es anterior al corte; una devolución, si se devolvió antes del
   corte; una cancelación, solo si ya era efectiva. Por eso a un corte del 30 de octubre Gloria
   Nieto aparece en mora (pagó el 31) y a un corte del 1 de agosto Irene Cabrera todavía no
   aparece como cancelada (se canceló el 30 de septiembre). Lo que **no** se guarda es una foto
   del estado: si un evento llega tarde, el histórico se recalcula con esa información nueva.
5. **Alertas y recordatorios.** La pantalla es de consulta: no dispara recordatorios, ni cobros, ni paso a juridico.
6. **Monedas.** Se asume que todo es COP. El campo `currency` se guarda, pero no se convierte.

Antes de producción, en este orden: autenticación, cola con reintentos, respaldo de la base,
alertas cuando un evento llega incompleto, y pruebas de carga del endpoint (la pasarela exige
responder en menos de 5 segundos).

## 4. Cómo comprobé que los resultados son correctos

1. **Cotejo a mano.** Antes de escribir el código, calcule el estado de los 15 clientes a la
   fecha de corte del 18 de noviembre de 2026 leyendo el enunciado y los datos. Ese cálculo está
   escrito en `app/src/esperado.ts` y sirve de vara de medir.
2. **Pruebas automáticas.** `npm test` corre 12 pruebas unitarias (normalización de documentos,
   montos en las dos versiones de la API, el periodo derivado en hora de Bogotá, el sobre del
   evento, la lectura del CSV) y 4 pruebas de integración contra la base real, que comparan el
   estado, los periodos sin cubrir y el recaudo de cada cliente contra lo esperado, que
   verifican que se detecten los 13 tipos de caso que se disparan con estos datos, y que
   comprueban el estado en una fecha de corte anterior. **16 de 16 pasan.**
3. **Verificación de punta a punta.** `npm run verificar` imprime la cartera completa a la fecha
   de corte y sale con código de error si un solo número difiere de lo esperado.
4. **Reproducción del histórico.** Se reprodujeron los 65 eventos uno por uno, en el orden del
   archivo, contra el endpoint real por HTTP. Los 65 respondieron 2xx y el desglose fue:
   **61 aplicados, 1 reemitido** (el evento de Carla Mendoza con id nuevo y mismo `payment_id`),
   **1 duplicado** (el reintento de Bruno Salcedo, mismo id), **1 de tipo no documentado**
   (`payment.disputed`) y **1 incompleto** (el `payment.failed` sin datos para atribuirlo).
   Ninguno se aplicó dos veces: el recaudo por periodo cuadra con lo esperado y el número de
   clientes en mora no cambia al reenviar el histórico entero.
5. **Revisión de la pantalla.** Se abrió la pantalla en el navegador y se comprobó que los
   indicadores, el filtro "solo en mora", la ficha de cada cliente (con el "por qué" y el recaudo
   por periodo) y las cuatro pestañas cuadran con la salida de la API.
6. **La verificación encontró un error mío.** El primer `npm run verificar` falló: mi tabla de
   resultados esperados decía 3 clientes en mora y 11 al día, cuando son 4 y 10 (había dejado
   fuera a Elena Vargas, que está en mora por la devolución de septiembre). El código estaba bien
   y la vara de medir mal. Esa es justo la razón de comparar contra un resultado calculado por
   aparte y no contra lo que el servicio devuelve.

**Resultado a la fecha de corte 2026-11-18:** 15 clientes, 10 al día, **4 en mora** (Diego Paredes
con octubre; Elena Vargas con septiembre; Hugo Lozano con noviembre; Luis Barrera con septiembre,
octubre y noviembre), 1 cancelado (Irene Cabrera). Recaudo neto de $2.704.900 y saldo por cobrar
de $259.400.
