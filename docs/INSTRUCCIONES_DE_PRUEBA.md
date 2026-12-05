# Instrucciones de prueba · Mostrador

Hay dos formas de probar Mostrador:

- **A. Producción**: cobros CoDi reales con pey, desde la app o desde un agente de IA.
- **B. Local en modo simulado**: sin cuenta CoDi ni dinero real, para revisar el código y las pruebas.

## Requisitos

- Node.js 20 o más reciente.
- Flutter 3.29 o más reciente, solo si vas a compilar la app (para A puedes usar el APK incluido).
- Para A: un celular con la app de un banco que acepte CoDi y $1.00 MXN.

## A. Prueba en producción (CoDi real)

Datos que entrega el equipo:

| Dato | Valor |
|---|---|
| URL del backend | `https://<APP>.fly.dev` |
| Token de acceso | se entrega por el canal privado del hackatón |
| APK Android | sección *Releases* del repositorio |

### A1. Salud del backend

```bash
curl https://<APP>.fly.dev/health
# {"ok":true,"proveedor":"pey"}
```

`"proveedor":"pey"` confirma que el backend habla con el API real de pey, no con el simulador.

### A2. Cobro desde la app

1. Instala el APK y ábrelo.
2. En **Ajustes** escribe la URL y el token y pulsa **Probar conexión**. Debe decir
   *Modo de cobro: pey (producción)*.
3. Toca la mesa **Para llevar** → pestaña **Postres** → **Prueba CoDi $1** → **Cobrar**.
4. Aparece el QR CoDi a pantalla completa con el monto y la cuenta regresiva.
5. Escanéalo con la app de tu banco (opción CoDi o "Cobrar/Pagar con QR") y paga.
6. En segundos la app cambia sola a **PAGADO**, con sonido, vibración y comprobante. El comprobante
   se puede compartir como imagen.
7. En **Historial** aparece el cobro como pagado.

Qué pasa por dentro: la app pide el cobro al backend, el backend llama a `POST /codi/qr` de pey, pey
avisa del pago con el webhook firmado `codi.qr.payment_received`, el backend lo verifica y la app se
entera al instante por SSE.

### A3. Taquilla y cobro desde un agente de IA (MCP)

1. En la app toca **Otros negocios** (icono de tienda) → **Nuevo negocio**. Nombre *Taquilla*,
   producto *Boleto* a $1, cuenta de cobro **Principal** → **Guardar**.
2. Toca la taquilla, sube *Boleto* a 2 → **Cotizar** → el servidor calcula $2 → **Confirmar y
   cobrar** → paga el QR. Sale **PAGADO** con el comprobante de la taquilla.
3. En **Otros negocios** → icono de operadores → crea a *Ana* con acceso a la taquilla. Copia el
   token `op_…`; solo se muestra una vez.

Con Claude Desktop o cualquier cliente MCP:

```bash
git clone <repo> && cd mostrador/mcp && npm install
```

Agrega a la configuración del cliente:

```json
{
  "mcpServers": {
    "mostrador": {
      "command": "npx",
      "args": ["tsx", "<ruta>/mostrador/mcp/src/stdio.ts"],
      "env": { "MOSTRADOR_URL": "https://<APP>.fly.dev", "MOSTRADOR_TOKEN": "op_..." }
    }
  }
}
```

Luego pídele al agente, por ejemplo:

> En la taquilla, cobra dos boletos.

El agente usa `listar_negocios` y `cotizar`, y te muestra el total que calculó el servidor. Solo
cuando dices "sí" llama a `confirmar_cobro`, que devuelve el QR como imagen. Paga y el agente lo
confirma con `consultar_cobro`. El agente no puede cobrar montos libres ni elegir la cuenta, y con el
token de Ana no ve los cobros del restaurante.

Después cambia en la app el precio del boleto a $2 y abre una conversación nueva: "dos boletos" ya
cotiza $4, y el cobro anterior sigue en $2.

### A4. Casos de error que puedes provocar

- **Cancelar**: en la pantalla del QR pulsa **Cancelar**. El cobro queda cancelado en Mostrador. pey
  no permite anular un QR, así que si alguien lo paga después, Mostrador registra el pago y lo marca
  con una alerta.
- **Expiración**: espera 10 minutos sin pagar y el QR pasa a *expirado*.
- **Token incorrecto**: en Ajustes cambia un carácter del token. La conexión falla con 401.

## B. Prueba local en modo simulado

No necesita cuenta de pey. El simulador firma los webhooks igual que pey, así que se ejercita el
mismo código de verificación.

### B1. Backend y pruebas

```bash
cd backend
cp ../.env.example .env
# En .env pon MOSTRADOR_TOKEN con 16 caracteres o más y deja PROVIDER=mock
npm install
npm test        # 92 pruebas
npm run dev     # http://localhost:8080
```

Las pruebas cubren:

- dinero en centavos (nunca flotantes);
- webhook con firma válida, firma inválida, cuerpo alterado y timestamp viejo;
- idempotencia por `webhook-id` y por `transactionId`;
- doble pago, pago después de cancelar y monto distinto;
- conciliación cuando se pierde el webhook;
- SSE y mapeo de errores de pey.

También verifican que la API key nunca aparezca en los logs.

### B2. Cobro por curl

```bash
TOKEN=<tu MOSTRADOR_TOKEN>
curl -s -X POST localhost:8080/charges -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"monto":"150.50","concepto":"Mesa 3"}'
```

A los 8 segundos el simulador "paga". Consulta el cobro con
`curl -s localhost:8080/charges/<id> -H "Authorization: Bearer $TOKEN"` y verás `"estado":"pagado"`.

### B3. Servidor MCP

```bash
cd mcp
npm install
npm test         # 16 pruebas
npm run probar   # levanta el backend simulado y un cliente MCP real por stdio
```

`npm run probar` arma una taquilla y un operador, cobra "dos boletos" por MCP con el token del
operador, cambia el precio, comprueba que el QR viejo no cambia y muestra cada verificación con ✔.

### B4. App

```bash
cd app
flutter pub get
flutter test
flutter run      # emulador Android; la URL del backend es http://10.0.2.2:8080
```

Con el backend en modo simulado, la pantalla del QR muestra la etiqueta **SIMULADO** y el botón
**Simular pago (solo desarrollo)**. Ninguno de los dos aparece en producción.

## Qué revisar en el código

| Tema | Archivo |
|---|---|
| Llamadas a pey y paginación | `backend/src/pey/client.ts` |
| Verificación del webhook e idempotencia | `backend/src/webhooks.ts` |
| Reglas de cobro, alertas y conciliación | `backend/src/charges.ts` |
| Dinero en centavos | `backend/src/money.ts` |
| Negocios, cotizaciones y operadores | `backend/src/negocios.ts` |
| Herramientas MCP | `mcp/src/tools.ts` |
| Pantalla del QR y tiempo real | `app/lib/pantallas/cobro.dart`, `app/lib/api.dart` |

Más contexto en `docs/DECLARACION.md` y `docs/DESPLIEGUE.md`.
