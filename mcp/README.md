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
| `confirmar_cobro(cotizacionId)` | Genera el QR (texto e imagen PNG). **Idempotente**: repetirlo devuelve el mismo cobro | Sí |
| `consultar_cobro(id)` | Estado: pendiente, pagado, cancelado, expirado, error o incierto | No |
| `listar_cobros(estado?, limite?)` | Últimos cobros visibles para el token y total pagado | No |
| `cancelar_cobro(id)` | Cancela un pendiente o incierto (CoDi no anula el QR; vence solo) | No |

- Un negocio sin cuenta de cobro autorizada **solo cotiza**: `confirmar_cobro` responde `NEGOCIO_SOLO_COTIZACION`.
- Si pey no responde al generar el QR, el cobro queda **incierto**: la herramienta le indica al agente que no
  reintente y que el operador decida (cancelar y cotizar de nuevo).
- El tope por cobro (`MAX_COBRO`) y el interruptor `COBROS_ACTIVOS=0` los aplica el backend; el agente
  informa el rechazo (`MONTO_SOBRE_TOPE`, `COBROS_PAUSADOS`) y no divide un cobro para esquivarlo.

## Tokens

Usa el **token de un operador** (lo crea el dueño desde la app; empieza con `op_`): el agente solo verá
y cobrará en los negocios de ese operador, y no podrá cambiar precios ni cuentas. `MOSTRADOR_TOKEN`
(dueño) también funciona, pero da acceso a todo.

## Uso

```bash
npm install
npm test          # pruebas unitarias
npm run probar    # punta a punta: backend mock, taquilla, operador y agente por stdio (cotizar, confirmar, cambio de precio)
```

Variables: `MOSTRADOR_URL` (por omisión `http://localhost:8080`), `MOSTRADOR_TOKEN`,
`MCP_PORT` o `PORT` (HTTP, por omisión 8787), `MCP_HOST` (por omisión `0.0.0.0`),
`MCP_LIMITE_POR_MINUTO` (60) y `MCP_HTTP_TOKEN`. En desarrollo, `MCP_HTTP_TOKEN` toma por omisión el valor
de `MOSTRADOR_TOKEN`. Con `NODE_ENV=production` es obligatorio, de 32 caracteres o más y distinto de `MOSTRADOR_TOKEN`.

### stdio (Claude Desktop, Claude Code, etc.)

```json
{
  "mcpServers": {
    "mostrador": {
      "command": "npx",
      "args": ["tsx", "C:/proyectos/mostrador/mcp/src/stdio.ts"],
      "env": { "MOSTRADOR_URL": "https://mostrador.fly.dev", "MOSTRADOR_TOKEN": "op_..." }
    }
  }
}
```

### HTTP (Streamable HTTP, sin sesiones)

```bash
npm run http      # POST http://localhost:8787/mcp con Authorization: Bearer <MCP_HTTP_TOKEN>
```

Publicado en **https://mostrador-mcp.fly.dev/mcp** (`Dockerfile` y `fly.toml` de esta carpeta; guía en
`docs/DESPLIEGUE.md`, sección 8). Responde 401 sin token válido, 405 a GET y 429 al pasar el límite.

```bash
claude mcp add --transport http mostrador https://mostrador-mcp.fly.dev/mcp --header "Authorization: Bearer <TOKEN>"
MCP_HTTP_TOKEN_FILE=../.secrets/mcp-http-token.txt npm run verificar:remoto   # cliente MCP real contra la URL publicada
```
