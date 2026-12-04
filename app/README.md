# Mostrador · app Flutter

Terminal de cobro CoDi para el celular (Android primero). Habla solo con el backend de Mostrador,
nunca con la API key de pey.

## Flujo

1. **Mesas**: toca una mesa para abrir su cuenta.
2. **Cuenta**: agrega consumos del menú (`assets/menu.json`, editable también desde Ajustes → Editar menú).
3. **Cobrar**: crea el cobro y muestra el QR CoDi a pantalla completa con el monto y la cuenta regresiva.
4. **Tiempo real**: en Android escucha `GET /events` (SSE); en web consulta cada 2 s.
5. **PAGADO**: animación, sonido, vibración y comprobante digital que se comparte como imagen.
6. Estados: pendiente, pagado, cancelado, expirado y error, con botón para cancelar.

## Correr

```bash
flutter pub get
flutter test
flutter run            # emulador Android: URL del servidor http://10.0.2.2:8080
```

La primera vez pide la URL del backend y el `MOSTRADOR_TOKEN`. Con el backend en `PROVIDER=mock`
aparece el botón "Simular pago (solo desarrollo)".

Vista previa en navegador: `flutter build web`, sirve `build/web` y arranca el backend con
`CORS_ORIGINS=http://localhost:<puerto>`.

El sonido de pago se genera con `node tool/generar_sonido.mjs`.
