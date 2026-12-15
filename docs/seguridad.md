# Seguridad de Mostrador

Mostrador mueve dinero real. Estas reglas viven en el servidor y ningún mensaje del operador ni del agente de IA puede cambiarlas.

## Límites del producto

- Mostrador **solicita** cobros. No autoriza pagos por el cliente, no hace transferencias, no devuelve dinero y nunca tiene el dinero: va de la cuenta del cliente a la del negocio por CoDi, a través de pey.
- Usa la API key de pey del dueño; Mostrador no revende el API.
- El agente de IA no tiene autoridad de cobro. Cotiza, pide el «sí» del operador y solo entonces genera el QR o la liga.

## Quién puede hacer qué

| Quién | Token | Puede |
|---|---|---|
| Dueño | `MOSTRADOR_TOKEN` | Todo: negocios, catálogos, cuentas de cobro, operadores, lectura de menús con IA y cobros |
| Operador (persona o asistente de IA) | Token propio; en la base solo se guarda su SHA-256 | Cotizar y cobrar en los negocios que el dueño le asignó, y ver sus cobros |
| Cliente MCP por HTTP | `MCP_HTTP_TOKEN`, con 60 peticiones por minuto | Lo que permite el token de operador con que corre el servidor MCP |

- Los tokens se comparan con `timingSafeEqual` sobre su hash ([`backend/src/app.ts`](../backend/src/app.ts)).
- Las rutas de administración responden `403 SOLO_ADMINISTRADOR` a un operador.
- Los operadores y negocios de la demo están protegidos y no se pueden borrar desde la app.

## El agente de IA

- **No decide montos.** El total sale del catálogo del servidor, o del monto exacto que dicta el operador.
- **No elige la cuenta.** El servidor la decide según el negocio.
- **Confirmación obligatoria.** Una cotización vence a los 10 minutos y `confirmar_cobro` genera a lo más un QR por cotización.
- **Respeta el estado incierto.** Si un cobro queda *incierto*, el agente no genera otro; el operador decide.
- **No envía mensajes.** Con una liga, el agente le da al operador la liga y el texto, y el operador la comparte.
- **No esquiva los límites.** Si el servidor rechaza un monto por el tope o porque los cobros están pausados, el agente lo dice tal cual, sin dividir el cobro.

Estas reglas están en las instrucciones del servidor MCP, pero no dependen de que el modelo las obedezca: el backend las aplica.

## Dinero

- Centavos enteros en todo el sistema. Hacia fuera, los montos viajan como texto `"150.50"`.
- Las cotizaciones congelan los precios: cambiar el catálogo no altera un QR ya emitido.
- Se alerta un doble pago del mismo QR, un pago después de cancelar y un monto distinto al esperado.
- `MAX_COBRO` pone un tope por cobro y `COBROS_ACTIVOS=0` pausa los cobros nuevos. Los webhooks, la conciliación y las consultas siguen funcionando.

## Webhooks de pey

- Se verifican con Standard Webhooks (HMAC-SHA256) y una tolerancia de ±5 minutos.
- Son idempotentes por `webhook-id` y por `transactionId`.
- Un webhook perdido se recupera con la conciliación cada 20 s.

## Lectura de menús

- Solo el dueño puede leer menús.
- Se aceptan fotos y PDF de hasta 10 páginas, con un máximo de 8 MB.
- El resultado es un **borrador**: nada se guarda hasta que el dueño lo revisa, y lo dudoso queda marcado «Revisar precio».

## Secretos y datos

- La API key de pey, el secreto del webhook y la llave de Anthropic solo existen como secretos del backend en Fly.io.
- Los logs ocultan `Authorization` y `webhook-signature`.
- La app y el MCP nunca ven la llave de pey.
- `.env`, `.secrets/`, bases SQLite y llaves de firma de Android están en `.gitignore`.
- De las cuentas de cobro solo se muestran el alias y los últimos 4 dígitos de la CLABE.
- Las fotos del repositorio tapan cuentas, nombres, claves de rastreo, folios, ligas y notificaciones.

## Límites de tamaño

- El cuerpo de las peticiones está limitado a 256 KB.
- La lectura del menú tiene un límite propio de 12 MB.

## Riesgo aceptado: token precargado en la app

Para que el jurado solo abra la app y cobre, las compilaciones de las pruebas cerradas traen la URL del servidor y el token del dueño (`--dart-define` al compilar; nunca en el código). Quien tenga la app podría extraer ese token y administrar los negocios o generar cobros. Se acepta porque las pruebas de Android e iOS son cerradas y la API key apunta a la cuenta de pruebas de pey con cobros de $0.01. Al terminar la evaluación se revoca ese token.
