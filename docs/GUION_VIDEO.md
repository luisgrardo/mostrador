# Guion del video · Mostrador (3:00)

Formato: grabación de pantalla del celular (scrcpy o la grabadora de Android) más cámara o pantalla de
la PC para el agente. Todo en **producción**, con `PROVIDER=pey`. Pago real de $1 a $5.

Antes de grabar:

- Backend desplegado y `/health` mostrando `"proveedor":"pey"`.
- Historial con 2 o 3 cobros reales previos, para que la toma final no se vea vacía.
- Volumen del celular arriba para que se oiga el sonido de pago.
- Cerrar notificaciones y poner el celular en modo No molestar.

| Tiempo | Imagen | Voz (aprox.) |
|---|---|---|
| **0:00–0:15** | Mostrador de una fonda. El cliente pregunta "¿aceptan tarjeta?" | "Millones de negocios en México no aceptan pagos digitales: la terminal cuesta y la comisión duele. CoDi es gratis y lo tienen todos los bancos, pero casi nadie lo usa para cobrar." |
| **0:15–0:30** | Logo y título: *Mostrador: cobra con CoDi desde tu celular o desde un agente de IA* | "Mostrador convierte el celular del negocio en terminal de cobro CoDi, sobre el API de pey." |
| **0:30–0:55** | App: pantalla de mesas → Mesa 3 → agrega 2 tacos al pastor y un agua → total | "Abro la mesa, agrego lo que consumió el cliente y el total se calcula solo." |
| **0:55–1:10** | Pulsa **Cobrar** → QR CoDi a pantalla completa, monto grande y cuenta regresiva | "Al cobrar, el backend le pide a pey un QR CoDi real. Lo muestro a pantalla completa." |
| **1:10–1:35** | **Segundo celular**: la app del banco escanea el QR, muestra monto y concepto, confirma el pago | "El cliente lo escanea con la app de su banco, la que ya tiene, y paga. No instala nada más." |
| **1:35–1:50** | Celular del negocio: cambia solo a **PAGADO**, con animación, sonido y vibración. Toma cercana | "En segundos pey nos avisa con un webhook firmado. Mostrador lo verifica y la pantalla cambia sola. Sin refrescar y sin capturas de transferencia." |
| **1:50–2:00** | Comprobante → **Compartir** → WhatsApp | "El comprobante se comparte como imagen." |
| **2:00–2:15** | Rápido: portal de pey en *Webhook Logs* con la respuesta 200, y `fly logs` con "webhook de pago procesado" | "Por dentro: firma verificada, idempotencia y conciliación por si un aviso se pierde. Nadie cobra dos veces ni pierde un pago." |
| **2:15–2:25** | App: **Otros negocios** → la *Taquilla* ya configurada (Boleto $1, cuenta principal, operadora Ana) | "El mismo cobro sirve para otro negocio sin otra app: una taquilla con su catálogo, sus precios y quién puede cobrar." |
| **2:25–2:45** | Claude Desktop con el token de Ana: *"En la taquilla, cobra dos boletos"*. El agente muestra el total de $2 calculado por el servidor, se responde *"sí"*, aparece el QR en el chat, se paga y el agente responde *"Pagado ✅"* | "Y desde un agente de IA, por MCP. El agente no inventa precios ni elige la cuenta: el servidor cotiza, la operadora confirma y solo entonces se genera el QR." |
| **2:45–3:00** | Historial con total cobrado → cierre con el logo | "Cobro CoDi real, en producción, desde el celular o desde un agente. Mostrador, para que cualquier negocio cobre digital mañana mismo." |

## Notas de grabación

- Muestra el QR y el pago en **una sola toma continua** (de 0:55 a 1:50). Es la prueba de que la
  integración es real.
- No muestres en pantalla la API key, el token, `fly secrets` ni el secreto del webhook. En los logs y
  el portal, recorta o desenfoca lo sensible.
- Si el banco tarda en confirmar, corta en la espera pero deja visible el cambio a PAGADO.
- Para la escena MCP, crea antes la taquilla y la operadora en la app y configura el cliente con el
  token `op_…` de la operadora (ver `mcp/README.md`). No muestres el token en pantalla.
