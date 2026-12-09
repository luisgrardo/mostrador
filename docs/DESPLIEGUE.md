# Despliegue del backend (Fly.io) y registro del webhook en pey

pey manda los webhooks de pago a una **URL pública con HTTPS**, así que el backend tiene que estar
desplegado. Esta guía usa Fly.io con un volumen persistente para SQLite.

> Mantén **una sola máquina**. SQLite vive en el volumen de esa máquina y el SSE se reparte en memoria.

## 1. Preparar Fly

```powershell
iwr https://fly.io/install.ps1 -useb | iex      # instala flyctl
fly auth login
cd backend
```

En `backend/fly.toml`, `app` es el nombre de la app; debe ser único en Fly. Usamos `mostrador`,
así que la URL es `https://mostrador.fly.dev`.

```powershell
fly apps create mostrador
fly volumes create mostrador_data --region dfw --size 1 --app mostrador
```

## 2. Registrar el webhook en pey (antes del primer despliegue)

Al crear el webhook, pey muestra el secreto con el que firma. El backend lo necesita para arrancar
en modo `pey`, así que este paso va primero.

1. Entra a <https://portal.pey.mx/developers> (sección **Desarrollador**).
2. Haz clic en el **engrane** de tu API key.
3. En URL escribe `https://mostrador.fly.dev/webhooks/pey` y pulsa **Crear Webhook**.
4. Copia el **secreto** (empieza con `whsec_`). Cada API key admite un solo webhook. Si rotas el
   secreto, actualízalo también en Fly (paso 3).

En esa misma pantalla, **Webhook Logs** muestra cada intento de entrega y la respuesta de Mostrador.
Úsalo para depurar.

## 3. Secretos

Los secretos se guardan cifrados en Fly. No van en `fly.toml` ni en el repositorio.
Ejecútalo en tu terminal; no pegues tus llaves en chats ni en issues.

Desde la carpeta `backend`, este bloque toma la API key de `backend/.env` y te pide el `whsec_` sin
mostrarlo. Así nada queda en el historial de PowerShell:

```powershell
$app   = "mostrador"
$key   = (Select-String -Path .env -Pattern '^PEY_API_KEY=(.+)$').Matches[0].Groups[1].Value.Trim().Trim('"')
$whsec = [Net.NetworkCredential]::new('', (Read-Host "Secreto whsec_ del portal" -AsSecureString)).Password
$token = node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
fly secrets set --app $app PEY_API_KEY="$key" PEY_WEBHOOK_SECRET="$whsec" MOSTRADOR_TOKEN="$token" PUBLIC_URL="https://$app.fly.dev"
Set-Clipboard $token
Remove-Variable key, whsec, token
```

El `MOSTRADOR_TOKEN` queda copiado en el portapapeles: guárdalo en tu gestor de contraseñas. La app y
el MCP lo usan para entrar.
Si cobras a una cuenta CoDi distinta de la ligada a la API key, agrega `PEY_BANK_ACCOUNT_ID`.

## 4. Desplegar y verificar

```powershell
fly deploy --app mostrador
fly scale count 1 --app mostrador
curl https://mostrador.fly.dev/health      # {"ok":true,"proveedor":"pey"}
fly logs --app mostrador
```

Los logs incluyen el `peyRequestId` de cada llamada a pey. Nunca muestran la API key, el secreto
ni el token.

## 5. Conectar la app y el MCP

- **App**: Ajustes → URL `https://mostrador.fly.dev` y el token → *Probar conexión*.
  Debe decir "Modo de cobro: pey (producción)".
- **MCP**: `MOSTRADOR_URL=https://mostrador.fly.dev` y `MOSTRADOR_TOKEN=<token>`
  (ver `mcp/README.md`).

## 6. Cuenta de pruebas de pey (mientras la cuenta propia se activa)

Registrar una cuenta CoDi propia tarda unos 5 días hábiles con Banxico. Mientras tanto, pey publica una
**cuenta de pruebas** que se activa de inmediato:
<https://docs.pey.mx/docs/tutorials/getting-started/create-an-api-key/>.

> Lo que se paga a esa cuenta **no se devuelve**, porque es de pey y no del comercio. Por eso todas las
> pruebas son de **$0.01**. Mientras se usa, el dinero de prueba no llega a la cuenta del comercio.

Cada API key se liga a **una** cuenta CoDi y admite **un** webhook. Para cambiar de cuenta se usa una
API key nueva, no se edita la que ya existe:

1. En el portal, **Finanzas** → crea una cuenta de pago **codi** con la CLABE y el nombre de la
   cuenta de pruebas que muestra la guía de pey.
2. **Desarrollador** → **Crear API Key** → vincúlala a esa cuenta de pruebas.
3. En el engrane de la key nueva, crea el webhook `https://mostrador.fly.dev/webhooks/pey` y copia
   su `whsec_`.
4. Pon la key nueva y su `whsec_` en `backend/.env` (`PEY_API_KEY`, `PEY_WEBHOOK_SECRET`) y cárgalas
   en Fly desde `backend`. El `MOSTRADOR_TOKEN` no cambia:

   ```powershell
   $leer = { param($k) (Select-String -Path .env -Pattern "^$k=(.+)$").Matches[0].Groups[1].Value.Trim().Trim('"') }
   $key = & $leer PEY_API_KEY; $whsec = & $leer PEY_WEBHOOK_SECRET
   fly secrets set --app mostrador PEY_API_KEY="$key" PEY_WEBHOOK_SECRET="$whsec"
   Remove-Variable key, whsec
   ```

5. Comprueba que **no** exista `PEY_BANK_ACCOUNT_ID` (`fly secrets list --app mostrador`). Si existe,
   el cobro iría a esa cuenta y no a la ligada a la key.

**Volver a la cuenta propia** cuando el portal la muestre **Activa**: repite los pasos 3 a 5 con la
API key ligada a tu cuenta. El webhook de esa key ya apunta a la misma URL; si lo borraste, créalo de
nuevo. Después:

- sube los precios de prueba a montos normales;
- ajusta el tope `MAX_COBRO`;
- desactiva la key de pruebas en el portal.

Los cobros pendientes que se crearon con la otra key solo expiran; no hay que migrar nada.

## 7. Prueba de $0.01 en producción

1. En la app abre "Para llevar" → Postres → **Prueba CoDi $0.01** → Cobrar.
2. Escanea el QR con la app de tu banco (CoDi) y paga.
3. La app debe pasar a **PAGADO**. En `fly logs` aparece `webhook de pago procesado` y en el portal
   de pey, en Webhook Logs, la respuesta 200.

Si no llega el webhook, la conciliación consulta pey cada 20 s (`RECONCILE_INTERVAL_SECONDS`) y marca
el pago de todos modos.

## 8. Publicar el MCP

El MCP corre como **segunda app de Fly** (`mostrador-mcp`, sin volumen), con `mcp/Dockerfile` y
`mcp/fly.toml`. Llama al backend con el token de un **operador** y pide a sus clientes un token propio
(`MCP_HTTP_TOKEN`). En producción no arranca si ese token falta o es igual al del backend.

1. Crea la app:

   ```powershell
   cd mcp
   fly apps create mostrador-mcp --org personal
   ```

2. Crea el negocio **Prueba** (un *Boleto de prueba* de $0.01) y el **Operador de prueba**, que solo
   tiene acceso a ese negocio. El script usa el token de dueño del backend desde tu terminal y guarda
   los tokens nuevos en `.secrets/` (ignorada por git). Solo muestra sus últimos 4 caracteres:

   ```powershell
   $env:MOSTRADOR_TOKEN = Read-Host "Token de dueño del backend"
   npm install
   npm run preparar:operador
   Remove-Item Env:MOSTRADOR_TOKEN
   ```

3. Carga los secretos desde `.secrets/` y despliega con una sola máquina:

   ```powershell
   $op   = (Get-Content ..\.secrets\operador-op.txt -Raw).Trim()
   $http = (Get-Content ..\.secrets\mcp-http-token.txt -Raw).Trim()
   fly secrets set --app mostrador-mcp --stage MOSTRADOR_URL="https://mostrador.fly.dev" MOSTRADOR_TOKEN="$op" MCP_HTTP_TOKEN="$http"
   Remove-Variable op, http
   fly deploy --app mostrador-mcp --ha=false
   ```

4. Verifica con un cliente MCP real. No llama a `confirmar_cobro`:

   ```powershell
   curl.exe https://mostrador-mcp.fly.dev/health
   $env:MCP_HTTP_TOKEN_FILE = "..\.secrets\mcp-http-token.txt"
   npm run verificar:remoto
   ```

**Revocar el acceso del jurado:** desactiva el operador (`DELETE /operadores/<id>` o en la app,
**Otros negocios** → operadores) y rota el token de los clientes con
`fly secrets set --app mostrador-mcp MCP_HTTP_TOKEN=<nuevo>`.

## Errores frecuentes

| Mensaje en la app | Qué hacer |
|---|---|
| `CODI_NO_HABILITADO` | Tu API key no tiene CoDi habilitado: actívalo con pey. |
| `SIN_CUENTA_CODI` | La API key no tiene cuenta CoDi ligada: liga una o configura `PEY_BANK_ACCOUNT_ID`. |
| `CUENTA_BANCARIA_NO_ENCONTRADA` | El `PEY_BANK_ACCOUNT_ID` no existe o es de otra API key. |
| `API_KEY_INVALIDA` | Revisa `PEY_API_KEY` con `fly secrets`. |
| Webhook con 401 en Webhook Logs | `PEY_WEBHOOK_SECRET` no coincide con el del portal (¿lo rotaste?). |

## Alternativa: Railway

Usa el mismo `backend/Dockerfile`. Crea un servicio desde el repositorio con raíz `backend`, agrega un
**Volume** montado en `/data`, define las mismas variables y usa el dominio HTTPS que asigna Railway
para el webhook.
