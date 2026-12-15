# Entrega al jurado · accesos

Texto para el formulario del portal del hackatón. **Los tokens reales se escriben solo en el portal; en este repositorio van como `<TOKEN_…>`.**

## Lo que recibe el jurado

| Dato | Valor |
|---|---|
| App Android | Prueba cerrada de Google Play (tester: david@mipey.mx) |
| App iOS | Prueba cerrada de TestFlight |
| Servidor | `https://mostrador.fly.dev` (ya viene configurado en la app) |
| Servidor MCP | `https://mostrador-mcp.fly.dev/mcp` |
| Token del dueño | `<TOKEN_DUENO>`: ya viene precargado en la app; se da por si hay que volver a escribirlo en Ajustes |
| Token del operador | `<TOKEN_OPERADOR>`: operador que ve todos los negocios, para probar la app como quien solo cobra |
| Token para Claude (MCP) | `<TOKEN_MCP>` |
| Instrucciones | [INSTRUCCIONES_DE_PRUEBA.md](INSTRUCCIONES_DE_PRUEBA.md) |

## Notas para el portal

- **La app abre lista.** La app de las pruebas cerradas trae precargados la URL del servidor y el token del dueño. Solo hay que abrirla, agregar un negocio, subir su menú y generar un cobro.
- **Cuenta de pruebas de pey.** La API key de pey del servidor apunta a la **cuenta de pruebas de pey** (su CLABE de pruebas), no a la cuenta de un negocio real. Lo que se pague ahí no se devuelve: por eso todos los precios de prueba son de **$0.01**.
- **Riesgo aceptado.** El token del dueño viaja dentro de la app compilada, y quien tenga la app podría extraerlo. Se acepta porque las pruebas de Android e iOS son cerradas y solo las instala el jurado. Al terminar la evaluación se revoca ese token.

## Conectar Claude Code

```bash
claude mcp add --transport http mostrador https://mostrador-mcp.fly.dev/mcp --header "Authorization: Bearer <TOKEN_MCP>"
```
