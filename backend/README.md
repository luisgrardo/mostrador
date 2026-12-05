# Mostrador · backend

Node 20 + TypeScript + Fastify + SQLite. Capa delgada sobre el API CoDi de pey.

```bash
cp ../.env.example .env   # llena MOSTRADOR_TOKEN; PROVIDER=mock para desarrollo
npm install
npm run dev               # http://localhost:8080
npm test
```

| Método | Ruta | Descripción |
|---|---|---|
| POST | `/charges` | `{monto: "150.00", concepto, referencia?}` → cobro con `qr` (qrString de pey) |
| GET | `/charges/:id` | Detalle con pagos |
| GET | `/charges?estado=&limite=` | Listado (estados: pendiente, pagado, cancelado, expirado, error) |
| POST | `/charges/:id/cancel` | Cancela en Mostrador (pey no tiene cancelación; el QR expira solo) |
| GET | `/events?cobroId=` | SSE `event: cobro` con el estado en tiempo real |
| POST | `/webhooks/pey` | Webhook de pey firmado con Standard Webhooks (sin token) |
| POST | `/dev/mock/pay/:id` | Solo `PROVIDER=mock`: simula el pago |

### Negocios configurables (taquilla, etc.)

El backend guarda el catálogo y **calcula el importe**; quien cobra solo elige productos y cantidades.

| Método | Ruta | Quién | Descripción |
|---|---|---|---|
| GET | `/yo` | todos | Rol (`admin` u `operador`) y negocios permitidos |
| GET | `/negocios`, `/negocios/:id` | todos | Catálogo y modo de cobro: `real`, `simulado` o `solo_cotizacion` |
| POST | `/negocios` | admin | `{nombre, destino: {modo: ninguno|principal|cuenta, bankAccountId?}, productos}` |
| PUT | `/negocios/:id` | admin | Cambia nombre, `activo` o destino (una `cuenta` se verifica en pey: misma API key y CoDi `ACTIVE`) |
| PUT | `/negocios/:id/productos` | admin | Reemplaza el catálogo; los que faltan se desactivan |
| POST | `/cotizaciones` | todos | `{negocioId, articulos: [{productoId, cantidad}]}` → líneas y total. No llama a pey |
| POST | `/cotizaciones/:id/confirmar` | todos | Genera el QR **una sola vez**: repetir devuelve el mismo cobro (`repetido: true`) |
| GET/POST/DELETE | `/operadores` | admin | Operadores con token propio y negocios permitidos (el token se muestra una sola vez) |

- Una cotización copia los precios del momento: cambiar el catálogo no altera cotizaciones ni cobros previos.
- Un negocio con destino `ninguno` solo cotiza. Crear un negocio **no abre ni activa** ninguna cuenta.
- Si pey no responde al crear el QR, el cobro queda `incierto` (HTTP 202): no se genera otro a ciegas.
  Para reintentar, cancélalo y crea uno nuevo. Si llega un pago a ese cobro, se registra.

Todas las rutas salvo `/health` y `/webhooks/pey` piden `Authorization: Bearer <token>`:
`MOSTRADOR_TOKEN` (dueño, todo) o el token de un operador (solo sus negocios; no puede usar `POST /charges` ni cambiar la configuración).
