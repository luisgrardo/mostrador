# Declaración de originalidad · Mostrador

Proyecto para Hackatón México 2026. Este documento separa lo que se construyó durante el hackatón de
lo que ya existía.

## Qué es Mostrador

Mostrador es una terminal de cobro CoDi para negocios, construida como **capa delgada sobre el API
de pey** (<https://docs.pey.mx>). El dueño sube su menú en PDF o foto, la IA arma el catálogo y se
puede cobrar de cuatro formas, todas con el mismo backend:

1. **App Flutter** (Android): arma el pedido, muestra el QR CoDi y ve **¡Pagado!** en tiempo real.
2. **Liga de pago** para enviar por WhatsApp cuando el cliente no está en el mostrador.
3. **Ticket impreso** con el QR en una térmica ESC/POS de 80 mm.
4. **Servidor MCP**: un asistente de IA cotiza con el catálogo del servidor, confirma el cobro tras el
   «sí» del operador y lo consulta.

## Construido durante el hackatón (nuevo)

Todo el código de este repositorio es nuevo. El historial de git empieza el 4 de diciembre de 2026 con
el commit `cc0ad82`, que crea el monorepo vacío.

| Parte | Contenido |
|---|---|
| `backend/` | API Fastify + SQLite: cobros con dinero en centavos, integración con `POST /codi/qr` y `GET /transaction/codi/qr/{id}` de pey, webhook firmado (Standard Webhooks) e idempotente, conciliación por consulta, expiración, cancelación local, eventos SSE, negocios configurables con cotizaciones de precio congelado, operadores con token propio, estado *incierto* sin QR duplicados, migración de esquema, `MockProvider` para desarrollo, pruebas (Vitest), Dockerfile y `fly.toml` |
| `mcp/` | Servidor MCP con las herramientas `listar_negocios`, `cotizar`, `confirmar_cobro`, `consultar_cobro`, `listar_cobros`, `cancelar_cobro` y `resumen_dia` (stdio y HTTP con token propio y límite por minuto), QR como imagen, pruebas, scripts de punta a punta y de verificación remota, Dockerfile y `fly.toml` |
| `backend/` (lectura de menús) | Foto o PDF de hasta 10 páginas → borrador de catálogo con Claude de Anthropic (`@anthropic-ai/sdk`), solo para el dueño |
| `app/` | App Flutter: negocios, catálogo editable e importado de PDF o foto, venta, QR a pantalla completa, liga de pago por WhatsApp, impresión ESC/POS por USB o red, seguimiento en tiempo real, «¡Pagado!» con sonido y vibración, comprobante para compartir, cobros, resumen del día, ajustes y operadores |
| `herramientas/` | Puente de impresión en red para una térmica USB conectada a una laptop |
| `docs/` | Esta declaración, arquitectura y diagramas, API de pey usada, seguridad, decisiones (ADR), instrucciones de prueba y matriz de pruebas finales |

La integración CoDi con pey es nueva: no existía antes del hackatón ni forma parte de otro producto.

## Preexistente (no es obra del equipo)

- **API de pey**: servicio de terceros que genera los QR CoDi, recibe los pagos y envía los webhooks.
  Mostrador solo lo consume con la API key del dueño.
- **Bibliotecas de código abierto**, usadas sin modificar y declaradas en `package.json` y `pubspec.yaml`:
  Fastify, better-sqlite3, zod, standardwebhooks, @anthropic-ai/sdk, @modelcontextprotocol/sdk, qrcode,
  Vitest, tsx, TypeScript, Flutter/Dart, http, qr_flutter, qr, shared_preferences, share_plus,
  audioplayers, path_provider, intl, image_picker y file_picker.
- **Claude de Anthropic**: modelo que lee los menús, consumido por API con la llave del dueño.
- **Letra Caveat** (licencia OFL, `app/assets/fuentes/OFL.txt`) para el logotipo y «¡Pagado!».
- **Plantillas generadas por herramientas**: el esqueleto inicial del proyecto Flutter (`flutter create`)
  y los archivos de Gradle que trae.

No se reutilizó código de proyectos anteriores.

## Uso de inteligencia artificial

El desarrollo se hizo con asistencia de IA (Claude Code, de Anthropic) para escribir código, pruebas y
documentación. El equipo definió el producto, las reglas de negocio y la arquitectura, y revisó, probó
y decidió qué entraba en cada commit. El historial completo de git está disponible para el jurado.

## Cumplimiento con las reglas de uso de pey

- Mostrador **no revende** el API ni lo ofrece como servicio a terceros. No cobra en nombre de nadie:
  usa **la API key del propio dueño** y el dinero llega directo a su cuenta CoDi.
- No es infraestructura de mensajería CoDi. Toda la comunicación con CoDi la hace pey.
- Los negocios solo cobran a cuentas de esa misma API key, verificadas en pey.
- Crear un negocio no abre ni activa ninguna cuenta. Sin cuenta autorizada, el negocio solo cotiza.
- Mostrador **no es un producto oficial** de pey ni de Banxico, y no está afiliado a ellos.
- La entrega funciona en **producción** con el API real de pey, en la cuenta de pruebas de pey.
