# REVISION

## Decision

**No se puede unir todavia.** Hay un token de produccion escrito en el codigo, una inyeccion SQL
en el filtro por plan y una prueba que no comprueba nada; ademas, lo que la descripcion promete
("no escribirle dos veces el mismo dia") no lo garantiza ni la base de datos ni el codigo.

## Comentarios

### 1. Token de WhatsApp en el codigo — **bloquea**
`recordatorios.ts:4-6`

```ts
const whatsapp = new WhatsApp({ token: "wa_live_8f3b2c91d04e4a7f9c55e1b0a6d2f713" });
```

El prefijo `wa_live_` es de produccion, y el token queda en el repositorio y en el historial de
git de forma permanente aunque despues se borre el archivo. Cualquiera con acceso al repositorio
puede mandar WhatsApps a cualquier numero y gastar saldo. Propongo sacarlo a una variable de
entorno, **rotar el token actual** (ya se filtro) y, si el mensaje es de pruebas, usar el sandbox del
proveedor.

### 2. Inyeccion SQL en el filtro por plan — **bloquea**
`recordatorios.ts:27-29`

```ts
consulta += ` WHERE plan = '${plan}'`;
```

El valor de `req.query.plan` va concatenado. Con `?plan=x' OR '1'='1` la consulta trae a todos
los clientes y el endpoint les manda un WhatsApp a cada uno; con un payload mas elaborado se
puede llegar a alterar otras consultas. El endpoint no tiene autenticacion (comentario 9), asi
que el filtro no es una barrera. Propongo `WHERE plan = $1` con el valor como parametro.

### 3. La prueba no prueba nada — **bloquea**
`recordatorios.test.ts:12-21`

```ts
const resultado = await enviarRecordatorios(db);
expect(resultado).toBeDefined();
```

`toBeDefined()` siempre pasa. Ademas `clientesEnMora` esta simulado para devolver `[]`, asi
que nunca se ejercita el envio del mensaje, ni el calculo del monto, ni el INSERT del
recordatorio, ni el caso que la descripcion dice cuidar: que a un cliente no se le escriba dos
veces el mismo dia. La prueba "pasa" y no dice nada. Propongo al menos tres casos: un cliente en
mora recibe un mensaje con el monto correcto; el mismo cliente al dia siguiente vuelve a
recibirlo; y un cliente que ya tiene registro de hoy no recibe nada.

### 4. El dedupe no esta garantizado por la base de datos — **bloquea**
`migracion.sql:1-7` y `recordatorios.ts:36-45`

La tabla no tiene ninguna restriccion de unicidad sobre `(documento, fecha)`, y el codigo
implementa el control como un SELECT seguido de un INSERT. Entre el SELECT y el INSERT hay una
ventana en la que otra peticion puede pasar el filtro: el cron de las 8:00 y una llamada manual
al mismo tiempo mandan dos WhatsApps al mismo cliente. La promesa de "no escribirle dos veces el
mismo dia" depende de que nunca haya dos llamadas simultaneas. Propongo
`UNIQUE (documento, fecha)` en la tabla y un `INSERT ... ON CONFLICT DO NOTHING`, de modo que la
base sea la que garantiza la regla.

### 5. Los errores se tragan y se responde exito — **bloquea**
`rutas.ts:10-15`

```ts
} catch (e) {
  res.json({ enviados: 0 });
}
```

Si la base esta caida o el token esta mal, la peticion responde 200 con `{ enviados: 0 }`: el
cron registra "todo bien" y nadie se entera. Tampoco queda rastro del error. Propongo registrar
el error con su mensaje y responder 500 con un mensaje util.

### 6. Si el registro falla, el mensaje ya salio — **importante**
`recordatorios.ts:48-62`

El envio ocurre antes del INSERT. Si el INSERT falla (una violacion de la unicidad que propongo en
el comentario 4, o la base caida en ese instante), el cliente ya recibio el WhatsApp pero no
queda registro: en la siguiente corrida se le vuelve a mandar. Con el `Promise.all` actual, un
solo numero invalido hace que la promesa entera rechace, y los envios que si salieron quedan sin
registrar. Propongo registrar la intencion antes de enviar (estado `pendiente`/`enviado`), o
envolver cada envio en su propio `try/catch` y registrar el error de cada cliente.

### 7. Se envian todos los mensajes a la vez — **importante**
`recordatorios.ts:48-63`

`Promise.all` abre una conexion por cliente en mora. Con varios cientos de clientes el
proveedor corta con limites de tasa, quedan mensajes sin enviar y el endpoint se puede pasar de
los 5 segundos. Propongo un limite de concurrencia (por ejemplo 5) y revisar los errores que
devuelva el proveedor.

### 8. Las fechas se calculan en UTC, no en Bogota — **importante**
`recordatorios.ts:10-12` y `recordatorios.ts:33`

```ts
function hoy(): string { return new Date().toISOString().slice(0, 10); }
...
const enMora = await clientesEnMora(db, clientes, new Date(fecha));
```

Dos problemas distintos. Primero, `new Date('2026-11-18')` es la medianoche **UTC**, que en
Bogota son las 7:00 p. m. del 17: asi que un cliente cuyo dia de cobro es el 18 todavia no
aparece en mora, aunque su periodo ya sea exigible. Segundo, `hoy()` devuelve la fecha en UTC:
una llamada manual a las 9:00 p. m. en Bogota registra el mensaje con la fecha del dia siguiente,
y el cron de las 8:00 de ese dia ve que ya existe un registro y no le manda el recordatorio de la
mañana. Propongo trabajar con la fecha en America/Bogota (`Intl.DateTimeFormat` con
`timeZone`) y, en la base, con `DATE` mas una `UNIQUE` que ya propuse.

### 9. El endpoint no tiene autenticacion — **importante**
`rutas.ts:5-13`

Cualquiera que alcance `POST /recordatorios/enviar` dispara mensajes a todos los clientes en
mora. No hay sesion, ni llave, ni rol; el unico filtro es el plan, que como vimos se puede
manipular. Propongo protegerlo (llave de servicio o sesion del equipo) y dejar el uso manual
para un rol con menos permisos que el cron.

### 10. El monto del mensaje depende de la unidad con la que se guarde el plan — **importante**
`recordatorios.ts:49-50`

```ts
const total = cliente.periodos.length * cliente.valor_plan;
...
`"$" + (valor / 100).toFixed(2)`
```

Si `valor_plan` se guarda en pesos (49.900 en el padron de clientes), el mensaje dice "$499.00"
cuando debe decir "$49.900": el valor sale dividido entre 100 de mas. Si se guarda en centavos,
esta bien. No pude confirmar la unidad en la tabla `clientes`, asi que lo dejo como pregunta
(mas abajo). En cualquier caso, el calculo multiplica periodos por el valor del plan sin
descontar pagos parciales ni devoluciones: con el servicio nuevo, un periodo puede quedar
parcialmente cubierto y el mensaje diria que se debe el total.

### 11. Log con datos personales — **menor**
`recordatorios.ts:55`

`console.log("Enviando recordatorio", cliente)` escribe nombre, telefono y documento en texto
plano en los logs. Propongo loguear solo el documento o el id del cliente.

### 12. La migracion no es idempotente y no ata el documento al cliente — **menor**
`migracion.sql:1-7`

`CREATE TABLE` sin `IF NOT EXISTS` falla si se corre dos veces. Y `documento` no tiene llave
foranea hacia `clientes(documento)`, asi que quedan registros de recordatorios de clientes que ya
no existen. Propongo `IF NOT EXISTS` (o el archivo de migraciones que use el servicio) y la
llave foranea con `ON DELETE CASCADE`.

### 13. "periodo(s)" y un conteo que no cuenta mensajes — **menor**
`recordatorios.ts:46-52` y `recordatorios.ts:64`

El texto le dice al cliente "tienes 2 periodo(s) pendiente(s)"; basta con pluralizar. Y
`{ enviados: pendientes.length }` cuenta clientes pendientes, no mensajes enviados: si uno falla
no se refleja en el numero. Propongo devolver ambos numeros (enviados y fallidos).

## Lo que no pude confirmar

1. **La unidad de `valor_plan` en la tabla `clientes`** (pesos o centavos). Define si el
   mensaje dice "$49.900" o "$499.00" (comentario 10). Es lo primero que confirmaria.
2. **Que hace exactamente `clientesEnMora`**: si compara contra un periodo exigible o contra
   una fecha cruda, y si trabaja en UTC o en hora local. De eso depende que el desfase de zona
   horaria del comentario 8 solo excluya clientes del dia equivocado o tambien los calcula mal.
3. **Si el token de WhatsApp es de produccion o de pruebas.** Por el prefijo `wa_live_` parece
   de produccion; si es de pruebas, el comentario 1 baja de gravedad, pero el token tampoco
   deberia estar en el codigo.
4. **Si el endpoint queda detras de un proxy con autenticacion** en el despliegue actual. Si es
   asi, el comentario 9 es menos grave, pero conviene que la proteccion no dependa de la
   infraestructura.
5. **Si hay mas de un consumidor**: si el cron llama a `enviarRecordatorios` directamente o por
   HTTP. Si es por HTTP, el comentario 4 (la carrera) tiene dos ventanas de entrada.
6. **Que hace el cliente HTTP de WhatsApp ante un 429 o un timeout**, y si reintenta solo. No
   esta en el codigo revisado y cambia la severidad del comentario 7.
