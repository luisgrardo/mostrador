# Mostrador

**Terminal de cobro CoDi para cualquier negocio, desde el celular o desde un agente de IA.**

Mostrador es una capa delgada sobre el [API de pey](https://docs.pey.mx).

- **Desde el celular**: armas la cuenta, muestras el QR y en segundos ves **PAGADO**.
- **Desde un agente de IA**: el mismo cobro se puede hacer con un agente compatible con MCP, por
  ejemplo *"cóbrale $350 a la mesa 4"*.

Sin terminal física ni comisiones de tarjeta. El dinero llega por CoDi directo a la cuenta del comercio.

> Proyecto para Hackatón México 2026. Mostrador no es un producto oficial de pey ni de Banxico.

## Cómo funciona

```mermaid
flowchart LR
    subgraph Comercio
        APP["App Flutter<br/>(Android)"]
        IA["Agente de IA<br/>(Claude, etc.)"] --> MCP["Servidor MCP<br/>/mcp"]
    end

    APP -- "REST + token" --> BE
    MCP -- "REST + token" --> BE
    BE -- "SSE: estado en tiempo real" --> APP

    subgraph Backend["Backend Mostrador (Fly.io)"]
        BE["Fastify<br/>cobros · webhook · SSE"] --- DB[("SQLite<br/>volumen")]
    end

    BE -- "POST /codi/qr<br/>GET /transaction/codi/qr/{id}" --> PEY["API pey"]
    PEY -- "webhook firmado<br/>codi.qr.payment_received" --> BE
    PEY <--> CODI["CoDi / SPEI<br/>(Banxico)"]
    CLIENTE["Cliente<br/>app de su banco"] -- "escanea y paga" --> CODI
```

1. La app o el agente piden un cobro: `POST /charges {monto, concepto}`.
2. El backend lo guarda como *pendiente* y pide el QR a pey con `POST /codi/qr`.
3. El cliente escanea el QR con la app de su banco y paga por CoDi.
4. pey avisa con un **webhook firmado**. El backend verifica la firma, descarta los repetidos y marca
   el cobro como *pagado*.
5. La app se entera al instante por **SSE** y muestra **PAGADO**. El agente lo ve con `consultar_cobro`.

Si se pierde un webhook, la **conciliación** consulta a pey cada 20 s y marca el pago de todos modos.

## Detalles que importan con dinero

- **Centavos enteros** en todo el sistema, nunca flotantes. Hacia fuera, los montos viajan como texto `"150.50"`.
- **Webhooks verificados** con Standard Webhooks, con tolerancia de ±5 min, e **idempotentes** por
  `webhook-id` y por `transactionId`.
- **Alertas** cuando el pago no es el esperado: doble pago del mismo QR, pago después de cancelar o
  monto distinto.
- **Secretos fuera del código**: la API key de pey vive solo en el backend y nunca aparece en logs.
  La app y el MCP usan un token propio.
- **Errores de pey en español** y con su `requestId`, por ejemplo "CoDi no habilitado" o
  "cuenta no encontrada".

## Estructura

| Carpeta | Qué contiene |
|---|---|
| [`backend/`](backend/) | Node 20 + TypeScript + Fastify + better-sqlite3, con `PeyProvider` (real) y `MockProvider` (desarrollo) |
| [`mcp/`](mcp/) | Servidor MCP (stdio y HTTP) con `crear_cobro`, `consultar_cobro`, `listar_cobros` y `cancelar_cobro` |
| [`app/`](app/) | App Flutter: mesas, cuenta, QR, PAGADO con sonido y vibración, comprobante e historial |
| [`docs/`](docs/) | [Declaración](docs/DECLARACION.md), [instrucciones de prueba](docs/INSTRUCCIONES_DE_PRUEBA.md), [despliegue](docs/DESPLIEGUE.md) y [guion del video](docs/GUION_VIDEO.md) |

## Inicio rápido (modo simulado)

```bash
cd backend && cp ../.env.example .env   # pon MOSTRADOR_TOKEN; PROVIDER=mock
npm install && npm test && npm run dev

cd ../mcp && npm install && npm run probar

cd ../app && flutter pub get && flutter run
```

Para producción con pey sigue [docs/DESPLIEGUE.md](docs/DESPLIEGUE.md).

## Alcance

Hoy cada despliegue atiende a **un solo comercio**, con **su propia API key** de pey. Mostrador no
revende el API ni cobra en nombre de terceros. El soporte para varios negocios queda como visión a futuro.
