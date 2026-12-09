# Entrega al jurado · accesos

Plantilla para el formulario del portal del hackatón. **Los tokens se entregan solo por el canal
privado del portal; no van en el repositorio.**

| Dato | Valor |
|---|---|
| Backend | `https://mostrador.fly.dev` (salud: `/health` → `"proveedor":"pey"`) |
| Servidor MCP | `https://mostrador-mcp.fly.dev/mcp` (HTTP, sin sesiones) |
| Usuario | **Operador de prueba** (rol operador), con acceso solo al negocio **Prueba** (*Boleto de prueba*, $1.00) |
| Token MCP del jurado | `<TOKEN_JURADO>` (valor de `MCP_HTTP_TOKEN`, en `.secrets/mcp-http-token.txt`) |
| App Android | APK en *Releases* o enlace de Google Play Beta (tester: david@mipey.mx) |
| Instrucciones | `docs/INSTRUCCIONES_DE_PRUEBA.md`, sección A3 |

Conectar con Claude Code:

```bash
claude mcp add --transport http mostrador https://mostrador-mcp.fly.dev/mcp --header "Authorization: Bearer <TOKEN_JURADO>"
```

Qué puede hacer el jurado con ese token: listar el negocio Prueba, cotizar, confirmar un cobro real
de $1.00 (genera un QR CoDi), consultarlo, listarlo y cancelarlo. No ve las mesas, otros negocios ni
sus cobros, y no puede cobrar montos libres ni cambiar la configuración. Límite: 60 peticiones por minuto.

## Revocar el acceso

1. Desactiva el **Operador de prueba**: en la app, **Otros negocios** → operadores, o con
   `DELETE /operadores/<id>` y el token de dueño. El MCP deja de alcanzar el backend.
2. Rota el token de los clientes MCP:

   ```powershell
   $nuevo = node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   fly secrets set --app mostrador-mcp MCP_HTTP_TOKEN="$nuevo"
   Set-Content -NoNewline ..\.secrets\mcp-http-token.txt $nuevo
   Remove-Variable nuevo
   ```

   `fly secrets set` reinicia la máquina con el token nuevo; el anterior deja de funcionar.
