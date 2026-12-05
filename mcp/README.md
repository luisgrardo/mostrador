# Mostrador · servidor MCP

Permite que un agente de IA compatible con MCP cobre con CoDi en los negocios que el dueño configuró
(por ejemplo, una taquilla). Es una capa delgada sobre el backend de Mostrador: **no guarda secretos de pey**,
solo usa un token de Mostrador para hablar con el backend.

**El agente no decide montos.** Elige productos y cantidades; el backend calcula el total con su catálogo,
el operador lo confirma y solo entonces se genera el QR.

## Herramientas

| Herramienta | Qué hace | ¿Llama a pey? |
|---|---|---|
| `listar_negocios()` | Negocios permitidos, su catálogo con ids y precios, y si cobran `real`, `simulado` o `solo_cotizacion` | No |
| `cotizar(negocioId, articulos[{productoId, cantidad}])` | Desglose y total calculados por el backend. No cobra | No |
| `confirmar_cobro(cotizacionId)` | Genera el QR (texto e imagen PNG). **Idempotente**: repetirlo devuelve el mismo cobro | Sí |
| `consultar_cobro(id)` | Estado: pendiente, pagado, cancelado, expirado, error o incierto | No |
| `listar_cobros(estado?, limite?)` | Últimos cobros visibles para el token y total pagado | No |
| `cancelar_cobro(id)` | Cancela un pendiente o incierto (CoDi no anula el QR; vence solo) | No |

- Un negocio sin cuenta de cobro autorizada **solo cotiza**: `confirmar_cobro` responde `NEGOCIO_SOLO_COTIZACION`.
- Si pey no responde al generar el QR, el cobro queda **incierto**: la herramienta le indica al agente que no
  reintente y que el operador decida (cancelar y cotizar de nuevo).
- Ya no existe una herramienta con monto libre. El cobro directo con monto (flujo del restaurante) es solo para
  la app con el token del dueño.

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
`MCP_PORT` (HTTP, por omisión 8787) y `MCP_HTTP_TOKEN` (por omisión, el mismo `MOSTRADOR_TOKEN`).

### stdio (Claude Desktop, Claude Code, etc.)

```json
{
  "mcpServers": {
    "mostrador": {
      "command": "npx",
      "args": ["tsx", "C:/proyectos/mostrador/mcp/src/stdio.ts"],
      "env": { "MOSTRADOR_URL": "https://TU-APP.fly.dev", "MOSTRADOR_TOKEN": "op_..." }
    }
  }
}
```

### HTTP (Streamable HTTP, sin sesiones)

```bash
npm run http      # POST http://localhost:8787/mcp con Authorization: Bearer <MCP_HTTP_TOKEN>
```
