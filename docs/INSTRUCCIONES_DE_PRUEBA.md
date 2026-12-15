# Instrucciones de prueba · Mostrador

Los cobros son reales: CoDi a través del API de pey, en la **cuenta de pruebas de pey**. Lo que se pague no se devuelve, así que usa precios de **$0.01**.

## Lo que necesitas

- La app de Mostrador desde la prueba cerrada de Google Play (Android) o TestFlight (iOS). Ya viene conectada al servidor: no hay que configurar nada.
- Un celular con la app de un banco que acepte CoDi y $0.01 MXN.
- Para probar el asistente: Claude Code (u otro cliente MCP) y el token para Claude que viene en el portal.

## 1. Agrega un negocio con su menú

1. Abre la app y toca **Nuevo negocio**.
2. Escribe el nombre.
3. En **Catálogo** toca **Importar foto o PDF** y elige una foto o un PDF de un menú (hasta 10 páginas y 8 MB). La IA lee los productos y sus precios en unos segundos.
4. Revisa el borrador. Lo dudoso aparece con «Revisar precio»: complétalo o exclúyelo.
5. Cambia el precio de un producto a **0.01**.
6. En **Cuenta de cobro** elige **Cuenta principal del comercio**. Con «Sin cuenta: solo cotiza» el negocio no genera QR.
7. Toca **Guardar**.

## 2. Cobra con QR CoDi

1. Abre el negocio, suma el producto de $0.01 y toca **Cotizar 1 artículo**.
2. Revisa el total, que calcula el servidor, y toca **Confirmar y cobrar $0.01**.
3. Escanea el QR con la app de tu banco (CoDi) y autoriza el pago.
4. La app cambia sola a **¡Pagado!**, con sonido, vibración y un comprobante que se puede compartir.
5. En **Cobros** aparece el pago y quién cobró.

## 3. Cobra con liga por WhatsApp

1. Cotiza otra vez y, en lugar del QR, toca **Enviar liga por WhatsApp**.
2. Abre la liga en otro teléfono y paga.
3. La app también pasa sola a **¡Pagado!**.

La liga acepta CoDi o tarjeta. Si se paga con tarjeta, pey cobra una comisión.

## 4. Cobra desde Claude (MCP)

1. En la lista de negocios toca el ícono **Quién puede cobrar** (arriba), toca **Agente Claude**, marca el negocio que creaste y guarda. Su token no cambia.
2. Conecta Claude Code:

   ```bash
   claude mcp add --transport http mostrador https://mostrador-mcp.fly.dev/mcp --header "Authorization: Bearer <TOKEN_MCP>"
   ```

3. Pídele: *«Cobra 1 [producto] en [tu negocio]»*. Te muestra el total del catálogo y te pide confirmación.
4. Responde *«sí»*. Solo entonces genera el QR.
5. Paga y pregunta *«¿ya pagaron?»*. Lo confirma con `consultar_cobro`.

El asistente no puede inventar precios ni elegir la cuenta. Si el negocio no está asignado al Agente Claude, no lo ve.

## 5. Casos que puedes provocar

- **Cancelar:** en la pantalla del QR toca **Cancelar cobro**. Si alguien lo paga después, Mostrador registra el pago con una alerta.
- **Expiración:** espera 10 minutos sin pagar y el QR pasa a *expirado*.
- **Operador:** en Ajustes cambia el token por el del operador. Puede cobrar, pero no crear negocios, leer menús ni administrar operadores.

## Qué revisar en el código

| Tema | Archivo |
|---|---|
| Llamadas a pey | `backend/src/pey/client.ts` |
| Verificación del webhook e idempotencia | `backend/src/webhooks.ts` |
| Reglas de cobro, alertas y conciliación | `backend/src/charges.ts` |
| Dinero en centavos | `backend/src/money.ts` |
| Negocios, cotizaciones y operadores | `backend/src/negocios.ts` |
| Lectura del menú con IA | `backend/src/menu-ia.ts` |
| Herramientas MCP | `mcp/src/tools.ts` |
| Pantalla del QR y tiempo real | `app/lib/pantallas/cobro.dart`, `app/lib/api.dart` |

Las pruebas automáticas se corren con `npm test` en `backend/` y `mcp/`, y con `flutter test` en `app/`.
