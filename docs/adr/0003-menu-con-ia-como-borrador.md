# 0003. El menú con IA es un borrador

## Contexto

Capturar un menú producto por producto es lo que más tarda al arrancar. Casi todos los negocios ya tienen su menú en PDF o en una foto.

## Decisión

El dueño sube una foto o un PDF de hasta 10 páginas. El backend lo lee con Claude de Anthropic y devuelve un borrador de catálogo con categorías, productos y precios.

- Nada se guarda hasta que el dueño lo revisa.
- Lo dudoso queda marcado «Revisar precio».
- Solo el dueño puede usar la lectura.

## Consecuencias

- De un PDF a un catálogo listo para cobrar en minutos. En la prueba: 60 productos en 12 categorías.
- Un precio mal leído no llega a un cobro sin que el dueño lo vea.
- La llave de Anthropic vive solo en el backend.

## Estado

Aceptada.
