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

Todas las rutas salvo `/health` y `/webhooks/pey` piden `Authorization: Bearer $MOSTRADOR_TOKEN`.
