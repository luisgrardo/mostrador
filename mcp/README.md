# Mostrador · servidor MCP

Permite que cualquier agente de IA compatible con MCP cobre con CoDi. Es una capa delgada sobre el
backend de Mostrador: **no guarda secretos de pey**, solo usa `MOSTRADOR_TOKEN` para hablar con el backend.

## Herramientas

| Herramienta | Qué hace |
|---|---|
| `crear_cobro(monto, concepto, referencia?)` | Crea el cobro y devuelve id, estado, el `qr` (texto) y el QR como imagen PNG |
| `consultar_cobro(id)` | Estado actual: pendiente, pagado, cancelado, expirado o error |
| `listar_cobros(estado?, limite?)` | Últimos cobros y total pagado de la lista |
| `cancelar_cobro(id)` | Cancela un pendiente (CoDi no anula el QR; vence solo) |

`monto` se valida con zod: mayor a 0, máximo 2 decimales y hasta 1,000,000. Se normaliza a `"150.00"`.

## Uso

```bash
npm install
npm test          # pruebas unitarias
npm run probar    # prueba de punta a punta: backend mock + cliente MCP por stdio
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
      "env": { "MOSTRADOR_URL": "https://TU-APP.fly.dev", "MOSTRADOR_TOKEN": "..." }
    }
  }
}
```

### HTTP (Streamable HTTP, sin sesiones)

```bash
npm run http      # POST http://localhost:8787/mcp con Authorization: Bearer <MCP_HTTP_TOKEN>
```
