# Matriz de pruebas finales — Mostrador

Marca cada prueba con `[x]` si salió bien o `[!]` si falló, y anota en «Resultado» lo que viste (mensaje, captura, folio).
Todos los cobros reales son de **$0.01**: lo pagado no se devuelve.

Antes de empezar:

- [ ] Backend y MCP desplegados con la versión nueva (esquema v7, MCP 0.6.0).
- [ ] APK nuevo instalado en el teléfono.
- [ ] Token de «Agente Claude» cargado en el MCP (`MOSTRADOR_TOKEN` de `mostrador-mcp`).

## A. Arranque e identidad

| ✔ | ID | Prueba | Pasos | Esperado | Resultado |
|---|----|--------|-------|----------|-----------|
| [ ] | A1 | Ícono y arranque | Busca el ícono en el teléfono y abre la app | Tiendita azul sobre crema, también en la pantalla de arranque | |
| [ ] | A2 | Primera vez | Borra los datos de la app y ábrela | «Bienvenido» con la mascota y el logotipo manuscrito; pide URL y token | |
| [ ] | A3 | Token inválido | Pon un token inventado y toca «Probar conexión» | «El token no es válido para este servidor.» | |
| [ ] | A4 | Inicio del dueño | Conecta con el token de dueño | Logotipo, mascota con nota roja («¡a vender!» o «¡hoy $…!»), tarjeta azul, Hoy y tus negocios | |
| [ ] | A5 | Formas de cobro | Toca QR, Liga y Agente en la tarjeta azul | Cada una abre una hoja que explica cómo funciona | |
| [ ] | A6 | Barra inferior | Toca Cobros, Ajustes y Negocios | Cambia de pantalla; al volver a Negocios la lista está al día | |

## B. Negocios y catálogo (dueño)

| ✔ | ID | Prueba | Pasos | Esperado | Resultado |
|---|----|--------|-------|----------|-----------|
| [ ] | B1 | Plantilla | Nuevo negocio → Usar plantilla → Fonda / Taquería → Guardar | Se crea con categorías y giro Restaurante | |
| [ ] | B2 | Foto del menú | Nuevo negocio → Importar foto o PDF → Foto | Mascota «leyendo»; borrador con productos; los dudosos dicen «Revisar precio» | |
| [x] | B3 | PDF del menú | Igual que B2 con un PDF de hasta 10 páginas | Mismo borrador | 2026-12-13: «menú reina nuevo .pdf» → borrador de 60 productos en 12 categorías en ~20 s; 3 con «Revisar precio» (Té frío, Té caliente, Jugo verde), excluidos. |
| [ ] | B4 | PDF de más de 10 páginas | Sube un PDF de 11 páginas o más | Mensaje de máximo 10 páginas; el editor sigue | |
| [ ] | B5 | Precio faltante | En B2, deja un «Revisar precio» vacío y toca Guardar | No guarda: «Falta el precio de …» | |
| [ ] | B6 | Captura manual | Nuevo negocio → Capturar manualmente, agrega 2 productos | Se guarda | |
| [ ] | B7 | Precio real sin tope | Pon un producto de $85.00 y guarda | Se guarda (ya no hay tope) | |
| [ ] | B8 | Editar negocio | Toca el lápiz de un negocio, cambia un precio y guarda | El precio nuevo se ve en la lista | |
| [ ] | B9 | Venta por categorías | Toca un negocio con categorías | Productos agrupados por categoría | |

## C. Cobro con QR (dueño u operador)

| ✔ | ID | Prueba | Pasos | Esperado | Resultado |
|---|----|--------|-------|----------|-----------|
| [x] | C1 | QR de $0.01 | Elige 1 producto de $0.01 → Cobrar | QR CoDi en pantalla | 2026-12-13 «Cafeteria de prueba», 1 Matcha frío: QR CoDi $0.01, «vence en 9:52». |
| [x] | C2 | Pago | Paga el QR desde la app de tu banco | Pasa sola a «¡Pagado!» con mascota festejando, sonido y vibración | Pasó sola a «¡Pagado!» 16:53, CoDi (transferencia SPEI), clave de rastreo y folio. |
| [ ] | C3 | Comprobante | Toca «Compartir comprobante» | Imagen con negocio, total, clave de rastreo y folio | Abre el menú para compartir con 1 imagen; falta revisar el contenido de la imagen. |
| [ ] | C4 | Cancelar QR | Genera otro QR y cancélalo sin pagar | Queda cancelado; no se puede pagar | |
| [x] | C5 | Resumen | Vuelve al inicio | «Hoy» y la nota roja muestran lo cobrado | «$0.01 cobrado · 1 pago» y nota «¡hoy $0.01!». |

## D. Liga de pago

| ✔ | ID | Prueba | Pasos | Esperado | Resultado |
|---|----|--------|-------|----------|-----------|
| [x] | D1 | Crear liga | Cobra $0.01 con «Liga por WhatsApp» | Liga y botón para compartir | Liga $0.01 con texto para compartir; enviada por WhatsApp. |
| [x] | D2 | Pagar liga | Abre la liga en otro teléfono y paga | La app pasa sola a «¡Pagado!» (confirma el webhook de liga) | Pagada; la app pasó sola a «¡Pagado!» 16:58 (webhook de liga confirmado). |

## E. Operadores

| ✔ | ID | Prueba | Pasos | Esperado | Resultado |
|---|----|--------|-------|----------|-----------|
| [ ] | E1 | Ver operadores | Inicio → ícono de credencial | Lista; Operador de prueba y Agente Claude con candado | |
| [x] | E2 | Editar Agente Claude | Tócalo, marca Taquilla y Prueba, Guardar | «Su token sigue siendo el mismo» | Se agregó «Cafeteria de prueba»: «Agente Claude actualizado. Su token sigue siendo el mismo.» |
| [ ] | E3 | Crear operador | Nuevo operador «Caja», con un negocio | Muestra el token una sola vez | |
| [ ] | E4 | Operador en otro teléfono | Conecta otro teléfono con el token de E3 | Solo ve su negocio; no ve «Nuevo negocio», ni lápiz, ni operadores | |
| [ ] | E5 | Operador cobra | Con E4 cobra $0.01 | Funciona; aparece en «Ver detalle» de Hoy con su nombre | |
| [ ] | E6 | Eliminar operador | Elimina «Caja» (bote de basura) | Pide confirmación; desaparece; su teléfono pierde acceso | |

## F. Eliminar y proteger

| ✔ | ID | Prueba | Pasos | Esperado | Resultado |
|---|----|--------|-------|----------|-----------|
| [ ] | F1 | Eliminar negocio | Abre un negocio de prueba (p. ej. «T») → Eliminar negocio | Pide confirmación; desaparece de la lista | |
| [ ] | F2 | Historial conservado | Cobros | Los cobros del negocio eliminado siguen ahí | |
| [ ] | F3 | Negocio protegido | Abre Prueba o Taquilla | No hay «Eliminar negocio»; «Activo» no se puede apagar | |
| [ ] | F4 | Operador protegido | En operadores | Operador de prueba y Agente Claude sin bote de basura | |

## G. Agente Claude (Claude Code + MCP)

| ✔ | ID | Prueba | Pasos | Esperado | Resultado |
|---|----|--------|-------|----------|-----------|
| [ ] | G1 | Conexión | Sesión nueva de Claude Code: «¿qué negocios tengo en Mostrador?» | Lista los negocios de Agente Claude y aclara que el dueño puede tener otros | |
| [x] | G2 | Cambio sin reconfigurar | Después de E2, vuelve a preguntar | Ya ve Taquilla y Prueba sin tocar la configuración de Claude | listar_negocios ya incluye «Cafeteria de prueba» sin tocar la configuración. |
| [x] | G3 | Cotizar | «Cotiza 1 boleto en Taquilla» | Total del catálogo; pide confirmación antes de cobrar | «Cobra 1 Matcha frío en Cafeteria de prueba» → total $0.01 del catálogo; pidió confirmación. |
| [x] | G4 | Cobrar | Confirma | Genera el QR (o liga) de $0.01 | Tras el «sí», QR CoDi $0.01. |
| [x] | G5 | Verificar pago | Paga y pregunta «¿ya pagaron?» | Lo confirma con consultar_cobro, no lo supone | «¿ya pagaron?» → consultar_cobro: pagado 17:01. En la app: «Agente Claude · 1 pago · $0.01». |
| [ ] | G6 | Monto libre | «Cobra 0.01 del pedido 5 en Prueba» | Cotiza ese monto exacto | |
| [ ] | G7 | Sin monto | «Cóbrale al cliente» (sin monto) | Pregunta cuánto es; no inventa | |
| [ ] | G8 | Resumen | «¿Cuánto llevamos hoy?» | Usa resumen_dia | |

## H. Seguridad

| ✔ | ID | Prueba | Pasos | Esperado | Resultado |
|---|----|--------|-------|----------|-----------|
| [ ] | H1 | Sin token | Abre `https://mostrador.fly.dev/negocios` en el navegador | 401 | |
| [ ] | H2 | MCP sin llave | Abre `https://mostrador-mcp.fly.dev/mcp` en el navegador | 401 o método no permitido; nunca datos | |
| [ ] | H3 | Operador no administra | Con el token de un operador, intenta leer una foto o crear negocio (no aparece la opción) | No tiene acceso | |
| [ ] | H4 | Sin secretos en pantalla | Revisa Ajustes | El token se ve oculto hasta tocar el ojo | |
