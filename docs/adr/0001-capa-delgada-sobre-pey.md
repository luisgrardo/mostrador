# 0001. Capa delgada sobre el API de pey

## Contexto

Un negocio pequeño cobra por transferencia: pasa su CLABE, el cliente la da de alta, transfiere y manda un comprobante que alguien revisa a mano. CoDi resuelve eso, y pey ya ofrece el QR CoDi, la liga de pago y el aviso por webhook.

## Decisión

Mostrador no procesa pagos. Es una capa delgada sobre el API de pey: arma el cobro con el catálogo del negocio, pide el QR o la liga a pey y escucha el webhook firmado. El dinero va directo de la cuenta del cliente a la del negocio.

Se usa la API key de pey del dueño.

## Consecuencias

- No guardamos dinero ni datos de tarjeta, y no revendemos el API.
- Dependemos de que pey responda. Por eso existen el estado *incierto*, que no genera QR duplicados a ciegas, y la conciliación cada 20 s.

## Estado

Aceptada desde el inicio del proyecto (4 de diciembre de 2026).
