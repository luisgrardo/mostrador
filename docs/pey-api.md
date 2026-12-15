# El API de pey que usa Mostrador

Solo se llaman los endpoints de esta página. Si un endpoint no está aquí, el código no lo usa. Referencia completa: https://docs.pey.mx.

Todo vive en [`backend/src/pey/client.ts`](../backend/src/pey/client.ts). La API key va en `Authorization: Bearer …` y solo existe en el backend. Cada llamada tiene un tiempo límite de 15 s y se registra con su `requestId`, sin la llave.

## Llamadas

| Para qué | Método y ruta | Campos que mandamos | Lo que usamos de la respuesta |
|---|---|---|---|
| Crear el QR CoDi de un cobro | `POST /codi/qr` | `amount` (pesos con 2 decimales), `concept` (máx. 40 caracteres), `expiration` (segundos, mínimo 360; usamos 600), `numRef` (opcional), `bankAccountId` (opcional), `metadata` (con el id del cobro de Mostrador) | `id`, `qrString` |
| Consultar los pagos de un QR (conciliación) | `GET /transaction/codi/qr/{id}` | `nextToken` para paginar (hasta 10 páginas) | `items[].id`, `status`, `amountBreakdown.base` o `amount`, `datePaid`, `metadata.trackingKey` |
| Crear una liga de pago | `POST /payment-link/create` | `amount`, `successUrl`, `backUrl`, `hasTip: false`, `isMultiplePayments: false`, `clientReferenceId`, `metadata` | `id`, `url` |
| Consultar los pagos de una liga | `GET /payment-link/{id}` | — | `transactions[]` (mismo mapeo que el QR) |
| Verificar una cuenta de cobro | `GET /bank-account/{id}` | — | `id`, `alias`, últimos 4 de `clabe`, `codiStatus` |

Para conciliar se usa el **monto base** (`amountBreakdown.base`), sin propina ni la comisión que paga el cliente con tarjeta en la liga.

## Webhooks que recibimos

Ruta: `POST <PUBLIC_URL>/webhooks/pey` ([`backend/src/webhooks.ts`](../backend/src/webhooks.ts)).

| Evento | Qué hace Mostrador |
|---|---|
| `codi.qr.payment_received` y `codi.pn.payment_received` | Marca el cobro como *pagado* (lo encuentra por `codiQrId` o por `metadata.externalMetadata.mostradorCobroId`) |
| `payment_link.status_updated` con `status` `PAID` o `PARTIAL` | Registra cada transacción pagada de la liga |
| Cualquier otro | Se guarda como visto y se ignora |

Cada webhook se verifica con Standard Webhooks: cabeceras `webhook-id`, `webhook-timestamp` y `webhook-signature`, HMAC-SHA256 sobre `id.timestamp.cuerpo`, con tolerancia de ±5 minutos. Los repetidos se descartan por `webhook-id` y por `transactionId`.

Si un webhook se pierde, la conciliación consulta a pey cada `RECONCILE_INTERVAL_SECONDS` (20 s) los cobros pendientes.

## Errores de pey

[`backend/src/errors.ts`](../backend/src/errors.ts) traduce los errores de pey a mensajes en español con su `requestId`. Ejemplos: `INVALID_STATE`, `BANK_ACCOUNT_NOT_FOUND`, `INVALID_AMOUNT`, `CALL_LIMIT_REACHED`, `SERVICE_UNAVAILABLE`, `CODI_QR_NOT_FOUND`.

Si pey no contesta al crear un QR, no se sabe si lo creó. El cobro queda *incierto* y no se genera otro hasta que el operador lo decida.

## Pagos de prueba

Las pruebas reales se hacen con $0.01 y no se devuelven. La API key de la cuenta de pruebas vive solo como secreto del servidor y nunca se copia al repositorio.
