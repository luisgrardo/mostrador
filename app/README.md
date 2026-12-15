# Mostrador · app Flutter

App de cobro CoDi para Android e iOS. Habla solo con el backend de Mostrador, nunca con la API key de pey.

## Flujo

1. **Negocios**: la pantalla de inicio lista los negocios. El dueño crea uno con su catálogo: plantilla, foto o PDF del menú (leído con IA) o captura manual.
2. **Venta**: suma productos y cotiza; el total lo calcula el servidor.
3. **Cobro**: «Confirmar y cobrar» muestra el QR CoDi a pantalla completa con la cuenta regresiva, o envía una liga de pago por WhatsApp. El QR también se puede imprimir en una térmica ESC/POS de 80 mm (USB OTG o red).
4. **Tiempo real**: escucha `GET /events` (SSE).
5. **¡Pagado!**: mascota, sonido, vibración y comprobante que se comparte como imagen.
6. **Cobros y resumen del día**, con quién cobró. El dueño administra operadores y sus negocios en «Quién puede cobrar».

Para las pruebas cerradas, la URL del servidor y el token se precargan al compilar (`--dart-define=MOSTRADOR_URL=…` y `--dart-define=MOSTRADOR_TOKEN=…`); nunca se escriben en el código.

Pruebas: `flutter test`.
