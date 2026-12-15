# 0002. El agente de IA cotiza; el operador confirma

## Contexto

Queremos que un asistente de IA pueda cobrar («cobra un Matcha frío») por MCP. Un modelo puede equivocarse con un precio, inventar un monto u obedecer texto que no viene del operador.

## Decisión

El flujo es en dos pasos: `cotizar` → el operador confirma en la conversación → `confirmar_cobro`.

- El total lo calcula el servidor con el catálogo, o usa el monto exacto que dicta el operador.
- El agente no elige la cuenta destino.
- La cotización congela los precios y vence a los 10 minutos.
- Cada agente usa un token de operador limitado a los negocios que el dueño le asigna.
- Cada cobro registra quién lo hizo.

## Consecuencias

- El agente nunca mueve dinero por su cuenta: el cliente sigue autorizando el pago en su banco.
- Las reglas viven en el backend, no en el prompt, así que valen aunque el modelo no las siga.
- Hay un paso más que en un cobro directo, a cambio de que el operador vea el total antes de cobrar.

## Estado

Aceptada. Servidor MCP 0.6.0.
