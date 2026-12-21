# Servicio de cartera de Amparo

Recibe los eventos de la pasarela PagoNorte y muestra el estado de cada cliente a una fecha de
corte: al dia, en mora o cancelado, con el detalle de por que, el recaudo neto por periodo y
una lista de casos para revisar.

## Como ponerlo a andar

Todos los comandos se corren desde esta carpeta (`app/`).

### Opcion 1: Node y PostgreSQL (la ruta que use para desarrollar)

Requiere Node 20 o superior y PostgreSQL 14 o superior, con el servicio de PostgreSQL
corriendo.

```bash
npm install
cp .env.example .env          # ajusta DATABASE_URL: usuario, contrasena y puerto
npm run build
npm run migrar                # crea la base "amparo" si falta y aplica el esquema
npm run sembrar               # carga datos/clientes.csv
npm start                     # el servicio queda en http://localhost:3000
```

`npm run migrar` es idempotente: si la base ya existe, solo aplica el esquema.

En una maquina donde el usuario de `DATABASE_URL` todavia no existe, crealo una vez con un
superusuario de PostgreSQL (`psql -U postgres -d postgres`):

```sql
CREATE ROLE amparo LOGIN PASSWORD 'amparo' CREATEDB;
```

y deja en `.env`:

```
DATABASE_URL=postgres://amparo:amparo@localhost:5432/amparo
```

El permiso `CREATEDB` solo hace falta para que `npm run migrar` pueda crear la base; con un
superusuario no hace falta.

### Opcion 2: Docker

Requiere Docker Desktop. Desde esta carpeta:

```bash
docker compose up --build
```

Levanta PostgreSQL 17 y el servicio. El API queda en <http://localhost:3000> y la base en
`localhost:5432` (usuario `postgres`, contrasena `postgres`, base `amparo`).

Esta ruta la dejo documentada, pero la que verifique de punta a punta es la Opcion 1.

### Si estas en Windows y Node no esta en el PATH

Abre una terminal nueva: al instalar Node se agrega `C:\Program Files\nodejs` al PATH del
sistema, y las terminales que estaban abiertas antes de la instalacion no lo tienen.

### Si PowerShell dice "no se puede cargar npm.ps1"

Es la politica de ejecucion de scripts de PowerShell, no el proyecto. Cualquiera de estas dos
salidas sirve:

- Usar `npm.cmd` en lugar de `npm`: `npm.cmd start`, `npm.cmd run reproducir`.
- Habilitar scripts locales para tu usuario, sin permisos de administrador:

  ```powershell
  Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
  ```

  Para volverlo a como estaba: `Set-ExecutionPolicy -Scope CurrentUser Restricted`.

### Reproducir el historico

Con el servicio arriba, en otra terminal:

```bash
npm run reproducir            # envia los 65 eventos de datos/eventos.json, uno por uno y en orden
```

Y para revisar el resultado contra lo esperado:

```bash
npm run verificar
```

## Comandos

| Comando | Que hace |
|---|---|
| `npm run build` | Compila TypeScript a `dist/`. |
| `npm start` | Levanta el servidor en `PORT` (3000 por defecto). |
| `npm run migrar` | Aplica `sql/001_esquema.sql`. Crea la base si no existe. |
| `npm run sembrar` | Carga los clientes de `datos/clientes.csv`. |
| `npm run reproducir` | Envia `datos/eventos.json` al endpoint, evento por evento. |
| `npm run reproducir -- --limpiar` | Borra los eventos anteriores antes de reproducir. |
| `npm run reproducir -- --url http://otra:3000/api/eventos` | Envia a otra direccion. |
| `npm run verificar` | Compara la cartera a la fecha de corte con el resultado esperado y sale con error si difieren. |
| `npm test` | Pruebas unitarias y pruebas de integracion contra la base. |

## API

| Ruta | Que hace |
|---|---|
| `POST /api/eventos` | Recibe un evento de PagoNorte. Responde 202 si se aplico, 200 si ya estaba, 400 si el sobre no es valido. |
| `GET /api/cartera?corte=AAAA-MM-DD` | Lista de clientes con su estado. |
| `GET /api/cartera/:documento?corte=...` | Detalle: periodos, pagos, por que esta en mora. |
| `GET /api/recaudo?corte=...` | Recaudo neto por periodo. |
| `GET /api/casos?corte=...` | Casos para revisar. |
| `GET /api/eventos?limite=100` | Ultimos eventos recibidos. |

El endpoint de eventos responde rapido: el evento se guarda y se aplica en una transaccion
corta, para no pasar de los 5 segundos que exige la pasarela. Es idempotente por `id` de evento
(reintento) y por `payment_id`/`refund_id` (reemision).

## Configuracion

Todo se puede cambiar por variables de entorno (ver `.env.example`):

| Variable | Por defecto | Que hace |
|---|---|---|
| `DATABASE_URL` | `postgres://postgres:postgres@localhost:5432/amparo` | Conexion a PostgreSQL. |
| `PORT` | `3000` | Puerto del servidor. |
| `ZONA_HORARIA` | `America/Bogota` | Zona del comercio; define como se deriva el periodo de los pagos de la version 2024-06 y las fechas de cobro. |
| `FECHA_CORTE` | `2026-11-18` | Fecha de corte por defecto en la pantalla. |
| `RUTA_DATOS` | se detecta sola | Carpeta con `clientes.csv` y `eventos.json`. |

## Estructura

```
app/
  sql/001_esquema.sql     Esquema de la base
  src/
    app.ts                 Aplicacion Express
    servidor.ts            Arranque
    rutas.ts               Rutas HTTP
    pasarela/              Normalizacion y aplicacion de eventos
    cartera/consultas.ts   Calculo del estado, del recaudo y del detalle
    cartera/casos.ts       Reglas de "casos para revisar"
    scripts/               migrar, sembrar, reproducir, verificar
  public/                  Pantalla de cartera
  test/                    Pruebas unitarias y de integracion
```

Las decisiones de calculo estan explicadas en `../DECISIONES.md`.
