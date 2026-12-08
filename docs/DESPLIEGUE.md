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

Edita `backend/fly.toml` y cambia `app = "mostrador-cambia-este-nombre"` por un nombre único,
por ejemplo `mostrador-tunegocio`. Tu URL será `https://mostrador-tunegocio.fly.dev`.

```powershell
fly apps create mostrador-tunegocio
fly volumes create mostrador_data --region qro --size 1 --app mostrador-tunegocio
```

## 2. Registrar el webhook en pey (antes del primer despliegue)

Al crear el webhook, pey muestra el secreto con el que firma. El backend lo necesita para arrancar
en modo `pey`, así que este paso va primero.

1. Entra a <https://portal.pey.mx/developers> (sección **Desarrollador**).
2. Haz clic en el **engrane** de tu API key.
3. En URL escribe `https://mostrador-tunegocio.fly.dev/webhooks/pey` y pulsa **Crear Webhook**.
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
$app   = "mostrador-tunegocio"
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
fly deploy --app mostrador-tunegocio
fly scale count 1 --app mostrador-tunegocio
curl https://mostrador-tunegocio.fly.dev/health      # {"ok":true,"proveedor":"pey"}
fly logs --app mostrador-tunegocio
```

Los logs incluyen el `peyRequestId` de cada llamada a pey. Nunca muestran la API key, el secreto
ni el token.

## 5. Conectar la app y el MCP

- **App**: Ajustes → URL `https://mostrador-tunegocio.fly.dev` y el token → *Probar conexión*.
  Debe decir "Modo de cobro: pey (producción)".
- **MCP**: `MOSTRADOR_URL=https://mostrador-tunegocio.fly.dev` y `MOSTRADOR_TOKEN=<token>`
  (ver `mcp/README.md`).

## 6. Prueba de $1 en producción

1. En la app abre "Para llevar" → Postres → **Prueba CoDi $1** → Cobrar.
2. Escanea el QR con la app de tu banco (CoDi) y paga.
3. La app debe pasar a **PAGADO**. En `fly logs` aparece `webhook de pago procesado` y en el portal
   de pey, en Webhook Logs, la respuesta 200.

Si no llega el webhook, la conciliación consulta pey cada 20 s (`RECONCILE_INTERVAL_SECONDS`) y marca
el pago de todos modos.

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
