# Declaración de originalidad · Mostrador

Proyecto para Hackatón México 2026. Este documento separa lo que se construyó durante el hackatón de
lo que ya existía.

## Qué es Mostrador

Mostrador es una terminal de cobro CoDi para negocios, construida como **capa delgada sobre el API
de pey** (<https://docs.pey.mx>). Se puede cobrar de dos formas:

1. **App Flutter** (Android): el negocio arma la cuenta, muestra el QR CoDi y ve **PAGADO** en tiempo real.
2. **Servidor MCP**: cualquier agente de IA compatible con MCP puede cotizar con el catálogo del
   servidor, confirmar el cobro tras el OK del operador y consultarlo.

Además del restaurante, el comercio puede configurar otros negocios (por ejemplo una taquilla) con su
catálogo, su cuenta de cobro y sus operadores.

Las dos usan el mismo backend.

## Construido durante el hackatón (nuevo)

Todo el código de este repositorio es nuevo. El historial de git empieza el 4 de diciembre de 2026 con
el commit `cc0ad82`, que crea el monorepo vacío.

| Parte | Contenido |
|---|---|
| `backend/` | API Fastify + SQLite: cobros con dinero en centavos, integración con `POST /codi/qr` y `GET /transaction/codi/qr/{id}` de pey, webhook firmado (Standard Webhooks) e idempotente, conciliación por consulta, expiración, cancelación local, eventos SSE, negocios configurables con cotizaciones de precio congelado, operadores con token propio, estado *incierto* sin QR duplicados, migración de esquema, `MockProvider` para desarrollo, pruebas (Vitest), Dockerfile y `fly.toml` |
| `mcp/` | Servidor MCP con las herramientas `listar_negocios`, `cotizar`, `confirmar_cobro`, `consultar_cobro`, `listar_cobros` y `cancelar_cobro` (stdio y HTTP con token propio y límite por minuto), QR como imagen, pruebas, scripts de punta a punta y de verificación remota, Dockerfile y `fly.toml` |
| `app/` | App Flutter: mesas, cuenta con menú editable en JSON, QR a pantalla completa, seguimiento en tiempo real, pantalla PAGADO con sonido y vibración, comprobante para compartir, historial, ajustes, negocios, venta por cantidad y operadores |
| `docs/` | Esta declaración, guía de despliegue, instrucciones de prueba y guion del video |

La integración CoDi con pey es nueva: no existía antes del hackatón ni forma parte de otro producto.

## Preexistente (no es obra del equipo)

- **API de pey**: servicio de terceros que genera los QR CoDi, recibe los pagos y envía los webhooks.
  Mostrador solo lo consume con la API key del propio comercio.
- **Bibliotecas de código abierto**, usadas sin modificar y declaradas en `package.json` y `pubspec.yaml`:
  Fastify, better-sqlite3, zod, standardwebhooks, @modelcontextprotocol/sdk, qrcode, Vitest, tsx,
  TypeScript, Flutter/Dart, http, qr_flutter, shared_preferences, share_plus, audioplayers,
  path_provider e intl.
- **Plantillas generadas por herramientas**: el esqueleto inicial del proyecto Flutter (`flutter create`)
  y los archivos de Gradle que trae.

No se reutilizó código de proyectos anteriores.

## Uso de inteligencia artificial

El desarrollo se hizo con asistencia de IA (Claude Code, de Anthropic) para escribir código, pruebas y
documentación. El equipo definió el producto, las reglas de negocio y la arquitectura, y revisó, probó
y decidió qué entraba en cada commit. El historial completo de git está disponible para el jurado.

## Cumplimiento con las reglas de uso de pey

- Mostrador **no revende** el API ni lo ofrece como servicio a terceros. No cobra en nombre de nadie:
  cada comercio despliega su propio backend con **su propia API key** y recibe el dinero directo en su
  cuenta CoDi.
- No es infraestructura de mensajería CoDi. Toda la comunicación con CoDi la hace pey.
- Hoy atiende a **un solo comercio** por despliegue. Sus negocios (restaurante, taquilla…) solo cobran a
  cuentas de esa misma API key, verificadas en pey. Varios comercios por despliegue es visión a futuro.
- Crear un negocio no abre ni activa ninguna cuenta. Sin cuenta autorizada, el negocio solo cotiza.
- Mostrador **no es un producto oficial** de pey ni de Banxico, y no está afiliado a ellos.
- El modo simulado (`PROVIDER=mock`) es solo para desarrollo. La entrega funciona en **producción** con
  `PROVIDER=pey`.
