# Mostrador

**La pieza de cobro CoDi reutilizable: cambia la regla del negocio, no la integración de pagos.**

Mostrador es una capa delgada sobre el [API de pey](https://docs.pey.mx).

- **Desde el celular**: armas la cuenta de una mesa, muestras el QR y en segundos ves **PAGADO**.
- **Otros negocios sin otra app**: das de alta una taquilla (nombre, catálogo, precios, quién cobra
  y a qué cuenta) y cobras "por cantidad" con el mismo flujo.
- **Desde un agente de IA** (MCP): *"cobra dos boletos"*. El agente recupera la configuración del
  servidor, el servidor calcula el total, el operador confirma y se genera el QR. El agente nunca
  decide montos ni la cuenta destino.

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

1. La app pide un cobro con el total de la mesa (`POST /charges`), o la app o el agente **cotizan**
   productos y cantidades de un negocio (`POST /cotizaciones`) y, tras la confirmación del operador,
   lo **confirman** (`POST /cotizaciones/:id/confirmar`).
2. El backend guarda el cobro como *pendiente* y pide el QR a pey con `POST /codi/qr`.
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
- **Sin QR duplicados a ciegas**: confirmar una cotización genera a lo más un QR. Si pey no responde,
  el cobro queda *incierto* y solo se regenera cuando el operador lo decide.
- **Precios congelados**: la cotización copia los precios. Cambiar el catálogo afecta cobros nuevos,
  nunca un QR ya emitido.

## Negocios configurables

| | Restaurante (mesas) | Taquilla u otro negocio |
|---|---|---|
| Configuración | Menú en la app | Catálogo en el servidor (`/negocios`) |
| Quién calcula el total | La app suma la cuenta | El servidor cotiza |
| Agente de IA | — | `listar_negocios` → `cotizar` → `confirmar_cobro` |
| Cuenta de cobro | Principal del comercio | Ninguna (solo cotiza), principal u otra cuenta **de la misma API key**, verificada en pey |
| Quién cobra | Dueño | Operadores con token propio, limitados a sus negocios |

Crear un negocio no abre ni activa ninguna cuenta. Sin cuenta autorizada, el negocio solo cotiza.

## Estructura

| Carpeta | Qué contiene |
|---|---|
| [`backend/`](backend/) | Node 20 + TypeScript + Fastify + better-sqlite3, con `PeyProvider` (real) y `MockProvider` (desarrollo) |
| [`mcp/`](mcp/) | Servidor MCP (stdio y HTTP, publicado en `https://mostrador-mcp.fly.dev/mcp`) con `listar_negocios`, `cotizar`, `confirmar_cobro`, `consultar_cobro`, `listar_cobros` y `cancelar_cobro` |
| [`app/`](app/) | App Flutter: mesas, cuenta, QR, PAGADO con sonido y vibración, comprobante, historial, negocios, venta por cantidad y operadores |
| [`docs/`](docs/) | [Declaración](docs/DECLARACION.md), [instrucciones de prueba](docs/INSTRUCCIONES_DE_PRUEBA.md), [despliegue](docs/DESPLIEGUE.md), [entrega al jurado](docs/ENTREGA_JURADO.md) y [guion del video](docs/GUION_VIDEO.md) |

## Inicio rápido (modo simulado)

```bash
cd backend && cp ../.env.example .env   # pon MOSTRADOR_TOKEN; PROVIDER=mock
npm install && npm test && npm run dev

cd ../mcp && npm install && npm run probar

cd ../app && flutter pub get && flutter run
```

Para producción con pey sigue [docs/DESPLIEGUE.md](docs/DESPLIEGUE.md).

## Alcance

Cada despliegue atiende a **un solo comercio**, con **su propia API key** de pey. Ese comercio puede
tener varios giros (restaurante, taquilla…), pero todos cobran a cuentas de esa misma API key.
Mostrador no revende el API, no cobra en nombre de terceros ni concentra cobros de distintos comercios.
Que el agente cobre la cuenta de una mesa (cuentas abiertas en el servidor) y varios comercios por
despliegue quedan como visión a futuro.
