# Diagramas

Cómo está armado Mostrador y cómo viaja un cobro. Si el código cambia y el diagrama no, el diagrama miente: se rehace en el mismo cambio.

GitHub dibuja estos bloques Mermaid.

## Arquitectura

```mermaid
flowchart LR
    subgraph Negocio
        APP["App Flutter<br/>Android e iOS"]
        IA["Asistente de IA"] --> MCP["Servidor MCP<br/>stdio · HTTP"]
        IMP["Impresora térmica<br/>ESC/POS 80 mm"]
    end
    APP -- "USB OTG o red" --> IMP
    APP -- "REST + token" --> BE
    MCP -- "REST + token de operador" --> BE
    BE -- "SSE: estado en vivo" --> APP

    subgraph Backend["Backend Mostrador (Fly.io)"]
        BE["Fastify<br/>cobros · cotizaciones · negocios<br/>webhook · SSE · conciliación"] --- DB[("SQLite<br/>volumen")]
    end

    BE -- "foto o PDF del menú" --> CL["Claude<br/>(Anthropic)"]
    BE -- "POST /codi/qr<br/>POST /payment-link/create<br/>GET de transacciones" --> PEY["API de pey"]
    PEY -- "webhook firmado" --> BE
    PEY <--> CODI["CoDi / SPEI"]
    CLIENTE["Cliente<br/>app de su banco"] -- "escanea y autoriza" --> CODI
```

## Un cobro por QR, paso a paso

```mermaid
sequenceDiagram
    actor O as Operador (app o asistente)
    participant B as Backend Mostrador
    participant P as API de pey
    actor C as Cliente (app de su banco)

    O->>B: POST /cotizaciones (productos y cantidades)
    B-->>O: total con precios del catálogo, vence en 10 min
    O->>B: POST /cotizaciones/:id/confirmar (el operador dijo «sí»)
    B->>B: guarda el cobro como pendiente
    B->>P: POST /codi/qr (monto, concepto, vigencia, metadata)
    P-->>B: id y qrString
    B-->>O: QR CoDi
    C->>P: escanea y autoriza el pago
    P->>B: webhook codi.qr.payment_received (firmado)
    B->>B: verifica firma, descarta repetidos, marca pagado
    B-->>O: SSE «pagado» → ¡Pagado! con comprobante
    Note over B,P: Si el webhook se pierde, la conciliación consulta<br/>GET /transaction/codi/qr/{id} cada 20 s
```

La liga de pago sigue el mismo camino con `POST /payment-link/create` y el webhook `payment_link.status_updated`.

## Estados de un cobro

```mermaid
stateDiagram-v2
    [*] --> pendiente: pey creó el QR o la liga
    [*] --> incierto: pey no respondió a tiempo
    [*] --> error: pey rechazó la petición
    pendiente --> pagado: webhook o conciliación
    pendiente --> cancelado: el operador lo cancela
    pendiente --> expirado: pasó la vigencia
    incierto --> cancelado: el operador decide
    incierto --> expirado: pasó la vigencia
    cancelado --> pagado: pago tardío (con alerta)
    expirado --> pagado: pago tardío
    pagado --> [*]
```

Los estados están en `ESTADOS` de [`backend/src/charges.ts`](../../backend/src/charges.ts). Un pago que llega a un cobro *cancelado* o ya *pagado* no se pierde: se registra y el cobro queda con alerta (`pago_tras_cancelacion` o `pago_duplicado`). La conciliación revisa los cobros pendientes y, durante 15 minutos, los recién expirados o cancelados.
