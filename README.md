# Mostrador

Tu menú, listo para cobrar. Cobros CoDi con el API de pey desde el celular, por liga de WhatsApp o desde tu asistente de IA.

Cobrar por transferencia hoy es así: le pasas tu CLABE al cliente, la da de alta en su banco, hace la transferencia y te manda el comprobante para que lo revises. Con Mostrador, el cliente escanea un QR CoDi, autoriza en su banco y el pago se confirma solo. El dueño sube su menú en PDF o foto, la IA arma el catálogo y desde ese momento puede cobrar desde la app, mandar una liga por WhatsApp, imprimir el QR en un ticket o pedirle el cobro a su asistente de IA por MCP. El dinero va de la cuenta del cliente a la del negocio por CoDi, a través de [pey](https://docs.pey.mx). Mostrador nunca lo toca.

Proyecto para el Hackatón México 2026. Mostrador no es un producto oficial de pey ni de Banxico.

## Un cobro real

El 13 de diciembre de 2026 creamos un negocio nuevo («Cafeteria de prueba») con un menú real en PDF, dejamos un producto en $0.01 y lo cobramos de punta a punta por QR (16:53), por liga de WhatsApp (16:58) y desde un asistente de IA por MCP (17:01). Los datos personales y bancarios están tapados.

<table>
<tr>
<td width="25%"><img src="docs/fotos/1-menu-ia.jpg" alt="Borrador del catálogo leído del menú en PDF, con avisos de Revisar precio"></td>
<td width="25%"><img src="docs/fotos/2-qr.jpg" alt="QR CoDi de $0.01 generado con el API de pey"></td>
<td width="25%"><img src="docs/fotos/4-banca.jpg" alt="El cliente autoriza el pago en la app de su banco"></td>
<td width="25%"><img src="docs/fotos/5-pagado.jpg" alt="La app pasa sola a ¡Pagado! con su comprobante"></td>
</tr>
<tr>
<td>1. La IA lee el menú (PDF o foto)</td>
<td>2. Se genera el QR CoDi con el API de pey</td>
<td>3. El cliente autoriza en su banco</td>
<td>4. La app pasa sola a «¡Pagado!»</td>
</tr>
</table>

<table>
<tr>
<td width="60%"><img src="docs/fotos/6-asistente.jpg" alt="Conversación con el asistente: cotiza, pide confirmación y genera el QR"></td>
</tr>
<tr>
<td>Desde un asistente de IA (MCP): cotiza, pide tu «sí» y genera el QR</td>
</tr>
</table>

## Qué hace

- **Lee tu menú con IA.** Subes una foto o un PDF de hasta 10 páginas. El backend lo lee con Claude de Anthropic y arma un borrador con categorías, productos y precios. Lo dudoso queda marcado «Revisar precio» y tú solo revisas y guardas. En la prueba, un PDF dio 60 productos en 12 categorías.
- **Cobra con CoDi a través del API de pey.** El total lo calcula el servidor con el catálogo. El QR vence a los 10 minutos y el pago viaja por SPEI.
- **Avisa solo cuando entra el pago.** pey manda un webhook firmado y la app se entera en vivo por SSE: «¡Pagado!» con sonido, vibración y comprobante para compartir.
- **Manda una liga de pago por WhatsApp** cuando el cliente no está en el mostrador. La liga acepta CoDi o tarjeta y el pago también se confirma solo.
- **Imprime el QR** en una térmica ESC/POS de 80 mm, por USB OTG o por red.
- **Cobra desde tu asistente de IA** con un servidor MCP. Le pides el cobro, te muestra el total, tú confirmas y genera el QR. El pago lo sigue autorizando el cliente en su banco.
- **Operadores con token propio.** El dueño decide en qué negocios puede cobrar cada operador, incluido el asistente. En «Cobros» queda registrado quién cobró.

## Seguridad

- **Nada se cobra sin el «sí» del operador.** El agente solo cotiza; `confirmar_cobro` exige una cotización vigente y genera a lo más un QR.
- **El agente no decide montos ni cuentas.** Los precios salen del catálogo del servidor y la cuenta destino la decide el servidor según el negocio.
- **Webhooks verificados** con Standard Webhooks (HMAC-SHA256, ±5 min), idempotentes por `webhook-id` y por `transactionId`.
- **Sin QR duplicados a ciegas.** Si pey no responde, el cobro queda *incierto* y solo se regenera cuando el operador lo decide.
- **Dinero en centavos enteros**, nunca flotantes. Las cotizaciones congelan los precios.
- **Alertas** por doble pago, pago después de cancelar o monto distinto.
- **Tope por cobro** (`MAX_COBRO`) y **kill switch** (`COBROS_ACTIVOS=0`).
- **Secretos fuera del código.** La API key de pey solo vive en el backend y no aparece en logs. La app y el MCP usan tokens propios. El MCP HTTP tiene token y límite de 60 peticiones por minuto.

El detalle está en [docs/seguridad.md](docs/seguridad.md).

## Cómo está hecho

```mermaid
flowchart LR
    APP["App Flutter<br/>Android e iOS"]
    IA["Asistente de IA"]
    MCP["Servidor MCP"]
    BE["Backend Mostrador<br/>Fastify + SQLite"]
    CL["Claude"]
    PEY["API de pey<br/>CoDi y SPEI"]
    APP -->|REST + token| BE
    IA --> MCP
    MCP -->|token de operador| BE
    BE -->|en vivo SSE| APP
    BE -->|lee menús| CL
    BE -->|QR CoDi y ligas| PEY
    PEY -->|webhook firmado| BE
```

- **App** Flutter (Android e iOS).
- **Backend** Node 20 + TypeScript + Fastify + SQLite, en Fly.io.
- **API de pey** para CoDi (QR), ligas de pago y consulta de transacciones.
- **Claude** (`claude-opus-5-5`) para leer menús; solo el dueño puede usarlo.
- **Servidor MCP** (stdio y HTTP) para asistentes de IA.

Hay diagramas en texto de la [arquitectura, un cobro paso a paso y los estados de un cobro](docs/diagramas/README.md). Los campos de pey que sí usamos están en [docs/pey-api.md](docs/pey-api.md) y las decisiones de diseño en [docs/adr/](docs/adr/).

## Pruebas

- Pruebas automáticas: Vitest en `backend/` y `mcp/`, y `flutter test` en `app/`.
- Pruebas reales: la [matriz de pruebas finales](docs/MATRIZ_PRUEBAS_FINALES.md) se recorrió con cobros reales de $0.01. Aprobadas: B3 (menú en PDF), C1 y C2 (QR y pago), C5 (resumen del día), D1 y D2 (liga), E2 (asignar negocios al asistente) y G2 a G5 (asistente por MCP: ve los cambios, cotiza, cobra y verifica).

## Cómo probarlo

1. Instala la app desde la prueba cerrada: Google Play (Android) o TestFlight (iOS). Ya viene conectada al servidor; no hay que configurar nada.
2. Agrega un negocio y sube su menú en PDF o foto. Revisa el borrador y guarda.
3. Pon un producto en $0.01, arma un pedido y genera el cobro: QR CoDi o liga por WhatsApp.
4. Paga desde la app de tu banco. La app pasa sola a «¡Pagado!».

La API key de pey apunta a la **cuenta de pruebas de pey**: lo que se pague ahí no se devuelve, por eso las pruebas son de $0.01. El paso a paso está en [docs/INSTRUCCIONES_DE_PRUEBA.md](docs/INSTRUCCIONES_DE_PRUEBA.md).

## Cómo se le habla al asistente

El servidor MCP tiene 7 herramientas. El asistente solo ve los negocios que el dueño le asignó en «Quién puede cobrar». Como entra con su propio token de operador, el corte del día solo suma los cobros que él generó, y la lista de cobros solo muestra los de sus negocios.

| Qué quieres | Ejemplo de lo que le dices | Herramienta |
|---|---|---|
| Ver tus negocios, productos y precios | «¿Qué negocios tengo?» · «¿Qué productos y precios hay en Cafeteria de prueba?» · «¿Cuánto cuesta el Matcha frío?» | `listar_negocios` |
| Saber cuánto cobrar, sin cobrar todavía | «¿Cuánto serían 2 Americanos y 1 Espresso?» | `cotizar` |
| Cobrar productos del catálogo | «Cobra 1 Matcha frío en Cafeteria de prueba» → te muestra el total → «Sí» | `cotizar` + `confirmar_cobro` |
| Cobrar un monto que tú dictas | «Cobra 350 del pedido 12, pastel de chocolate» → «Sí» | `cotizar` (monto libre) + `confirmar_cobro` |
| Mandar una liga de pago | «Mejor mándale una liga de pago» → te da la liga y el texto para que tú la envíes por WhatsApp | `confirmar_cobro` (canal liga) |
| Saber si ya pagaron | «¿Ya pagaron?» | `consultar_cobro` |
| Ver los últimos cobros | «¿Qué cobros siguen pendientes?» · «Muéstrame los últimos 10 cobros» | `listar_cobros` |
| Cancelar un cobro pendiente | «Cancela ese cobro, ya no va a pagar» | `cancelar_cobro` |
| Corte del día | «¿Cuánto llevamos hoy?» · «¿Quién cobró hoy?» | `resumen_dia` |

Lo que el asistente **no** puede hacer:

- Inventar precios: usa los del catálogo o el monto exacto que dictas. Si no dices el monto, te lo pregunta.
- Elegir la cuenta que recibe el dinero: la decide el servidor según el negocio.
- Cobrar sin tu «sí»: siempre muestra el total antes.
- Dar un cobro por pagado sin consultarlo.
- Cambiar precios, catálogos, negocios o permisos: eso solo lo hace el dueño desde la app.
- Enviar mensajes: la liga te la da a ti para que la compartas.
- Cancelar un cobro ya pagado. Además, CoDi no anula un QR emitido: Mostrador lo marca como cancelado y el QR vence solo.

Conectar Claude Code al servidor MCP (el token se entrega por el portal del hackatón):

```bash
claude mcp add --transport http mostrador https://mostrador-mcp.fly.dev/mcp --header "Authorization: Bearer <TOKEN>"
```

## Estructura

| Carpeta | Qué contiene |
|---|---|
| [`backend/`](backend/) | API Fastify + SQLite: cobros, cotizaciones, negocios, operadores, lectura de menús, webhook de pey, SSE y conciliación |
| [`mcp/`](mcp/) | Servidor MCP con las 7 herramientas, stdio y HTTP |
| [`app/`](app/) | App Flutter: negocios, catálogo, venta, QR, liga, impresión, «¡Pagado!», cobros y ajustes |
| [`herramientas/`](herramientas/) | Puente de impresión en red para una térmica USB conectada a una laptop |
| [`docs/`](docs/) | Arquitectura, pey, seguridad, decisiones, pruebas y entrega |

## Documentación de pey

- Lo que usa este repo: [docs/pey-api.md](docs/pey-api.md)
- Referencia: https://docs.pey.mx
