# Mostrador · servidor MCP

Permite que un agente de IA compatible con MCP cobre con CoDi en los negocios que el dueño configuró
(por ejemplo, una taquilla). Es una capa delgada sobre el backend de Mostrador: **no guarda secretos de pey**,
solo usa un token de Mostrador para hablar con el backend.

**El agente no inventa montos ni elige la cuenta.** Cotiza productos del catálogo (el backend pone los precios)
o el monto exacto que dicta el operador; si falta el monto, pregunta. El operador confirma el total y solo
entonces se genera el QR. La cuenta destino la decide el servidor según el negocio.

## Herramientas

| Herramienta | Qué hace | ¿Llama a pey? |
|---|---|---|
| `listar_negocios()` | Negocios permitidos, su catálogo con ids y precios, y si cobran `real`, `simulado` o `solo_cotizacion` | No |
| `cotizar(negocioId, articulos[{productoId, cantidad}])` o `cotizar(negocioId, monto, referencia?, detalle?)` | Total calculado por el backend (catálogo) o monto libre dictado por el operador, validado contra el tope. No cobra | No |
| `confirmar_cobro(cotizacionId, canal?)` | Genera el QR (texto e imagen PNG) o, con canal `liga`, una liga de pago para que el operador la comparta. **Idempotente**: repetirlo devuelve el mismo cobro | Sí |
| `consultar_cobro(id)` | Estado: pendiente, pagado, cancelado, expirado, error o incierto | No |
| `listar_cobros(estado?, limite?)` | Últimos cobros visibles para el token y total pagado | No |
| `cancelar_cobro(id)` | Cancela un pendiente o incierto (CoDi no anula el QR; vence solo) | No |
| `resumen_dia()` | Lo cobrado hoy, número de cobros, pendientes y quién cobró; lo suma el servidor | No |

- Un negocio sin cuenta de cobro autorizada **solo cotiza**: `confirmar_cobro` responde `NEGOCIO_SOLO_COTIZACION`.
- Si pey no responde al generar el QR, el cobro queda **incierto**: la herramienta le indica al agente que no
  reintente y que el operador decida (cancelar y cotizar de nuevo).
- El tope por cobro (`MAX_COBRO`) y el interruptor `COBROS_ACTIVOS=0` los aplica el backend; el agente
  informa el rechazo (`MONTO_SOBRE_TOPE`, `COBROS_PAUSADOS`) y no divide un cobro para esquivarlo.

## Tokens

Usa el **token de un operador**: el agente solo verá y cobrará en los negocios de ese operador, y no podrá cambiar precios ni cuentas. Además, el servidor HTTP pide su propio token y acepta 60 peticiones por minuto.

## Conectar

Servidor publicado: `https://mostrador-mcp.fly.dev/mcp` (Streamable HTTP, sin sesiones). Responde 401 sin token válido, 405 a GET y 429 al pasar el límite.

```bash
claude mcp add --transport http mostrador https://mostrador-mcp.fly.dev/mcp --header "Authorization: Bearer <TOKEN>"
```

Pruebas: `npm test` (Vitest).
