import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import QRCode from 'qrcode';
import { z } from 'zod';
import { ErrorBackend, type ClienteBackend, type Cobro, type Cotizacion } from './backend.js';

const ESTADOS = ['pendiente', 'pagado', 'cancelado', 'expirado', 'error', 'incierto'] as const;

const ALERTAS: Record<string, string> = {
  pago_tras_cancelacion: 'ATENCIÓN: se recibió un pago después de cancelar el cobro; revisa si hay que devolverlo.',
  pago_duplicado: 'ATENCIÓN: el QR se pagó más de una vez; revisa si hay que devolver un pago.',
  monto_distinto: 'ATENCIÓN: el monto recibido es distinto al del cobro.',
};

/** Versión compacta del cobro para el agente (sin el detalle interno). */
function resumen(c: Cobro) {
  return {
    id: c.id,
    estado: c.estado,
    monto: c.monto,
    moneda: c.moneda,
    concepto: c.concepto,
    referencia: c.referencia,
    qr: c.qr,
    expiraEn: c.expiraEn,
    pagadoEn: c.pagadoEn,
    alerta: c.alerta,
    error: c.error,
    pagos: c.pagos.map((p) => ({ monto: p.monto, pagadoEn: p.pagadoEn, claveRastreo: p.claveRastreo })),
    ...(c.proveedor === 'mock' ? { aviso: 'Cobro SIMULADO (modo desarrollo): el QR no es pagable.' } : {}),
  };
}

function lineaEstado(c: Cobro): string {
  const base = `Cobro ${c.id}: $${c.monto} MXN, "${c.concepto}", estado ${c.estado.toUpperCase()}.`;
  const alerta = c.alerta ? ` ${ALERTAS[c.alerta] ?? c.alerta}` : '';
  return base + alerta;
}

function ok(texto: string, datos: unknown, extra: CallToolResult['content'] = []): CallToolResult {
  return {
    content: [{ type: 'text', text: `${texto}\n\n${JSON.stringify(datos, null, 2)}` }, ...extra],
    structuredContent: datos as Record<string, unknown>,
  };
}

function fallo(e: unknown): CallToolResult {
  const mensaje =
    e instanceof ErrorBackend ? `No se pudo completar (${e.codigo}): ${e.message}` : `Error inesperado: ${(e as Error)?.message ?? String(e)}`;
  return { isError: true, content: [{ type: 'text', text: mensaje }] };
}

const MODO: Record<string, string> = {
  real: 'cobro real con CoDi',
  simulado: 'cobro SIMULADO (servidor en modo desarrollo: el QR no es pagable)',
  solo_cotizacion: 'SOLO COTIZACIÓN: este negocio no tiene una cuenta de cobro autorizada y no puede generar QR',
};

function textoCotizacion(c: Cotizacion): string {
  const lineas = c.lineas.map((l) => `- ${l.cantidad} × ${l.nombre} a $${l.precioUnitario} = $${l.subtotal}`).join('\n');
  const siguiente =
    c.cobro === 'solo_cotizacion'
      ? 'Informa al operador que es solo una cotización: no se puede cobrar en este negocio.'
      : 'Muéstrale este desglose al operador y pídele confirmación explícita. Solo si confirma, llama a confirmar_cobro con este cotizacionId.';
  return `Cotización ${c.id} de ${c.negocio} (${MODO[c.cobro] ?? c.cobro}):\n${lineas}\nTotal: $${c.total} MXN. Vence ${c.venceEn}.\n${siguiente}`;
}

export function crearServidorMcp(backend: ClienteBackend): McpServer {
  const server = new McpServer(
    { name: 'mostrador', version: '0.2.0' },
    {
      instructions:
        'Mostrador cobra con CoDi (pagos SPEI desde la app del banco) a través del API de pey, para los negocios que ' +
        'el dueño configuró (catálogo, precios y cuenta de cobro). ' +
        'Flujo: listar_negocios -> cotizar (el servidor calcula el total con su catálogo) -> mostrar el desglose al operador ' +
        'y pedir confirmación -> confirmar_cobro (genera el QR) -> consultar_cobro hasta "pagado". ' +
        'Nunca inventes precios ni montos: solo existen los del catálogo. Nunca llames a confirmar_cobro sin que el operador ' +
        'haya confirmado ese total en la conversación. Nunca digas que un cobro se pagó sin confirmarlo con consultar_cobro. ' +
        'Si un cobro queda "incierto", no generes otro: explícale al operador y deja que decida.',
    },
  );

  server.registerTool(
    'listar_negocios',
    {
      title: 'Listar negocios',
      description:
        'Lista los negocios en los que puedes cobrar, con su catálogo (id, nombre y precio de cada producto) y si cobran de ' +
        'verdad, en modo simulado o solo cotizan. Llámalo al empezar para conocer los ids que pide cotizar.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        const negocios = await backend.listarNegocios();
        const texto =
          negocios.length === 0
            ? 'No tienes negocios configurados. El dueño los da de alta desde la app de Mostrador.'
            : negocios
                .map(
                  (n) =>
                    `${n.nombre} (id ${n.id}) — ${MODO[n.cobro] ?? n.cobro}\n` +
                    (n.productos.length
                      ? n.productos.map((p) => `  - ${p.nombre}: $${p.precio} (productoId ${p.id})`).join('\n')
                      : '  (sin productos)'),
                )
                .join('\n');
        return ok(texto, {
          negocios: negocios.map((n) => ({
            id: n.id,
            nombre: n.nombre,
            cobro: n.cobro,
            productos: n.productos.map((p) => ({ id: p.id, nombre: p.nombre, precio: p.precio })),
          })),
        });
      } catch (e) {
        return fallo(e);
      }
    },
  );

  server.registerTool(
    'cotizar',
    {
      title: 'Cotizar',
      description:
        'Calcula cuánto cobrar por productos y cantidades de un negocio, con los precios actuales de su catálogo. ' +
        'No cobra ni genera QR. Ejemplo: "cobra dos boletos" -> cotizar con el productoId del boleto y cantidad 2. ' +
        'Devuelve un cotizacionId, el desglose y el total que debes mostrarle al operador antes de confirmar.',
      inputSchema: {
        negocioId: z.string().trim().min(1).describe('Id del negocio, tomado de listar_negocios (p. ej. "neg_...").'),
        articulos: z
          .array(
            z.object({
              productoId: z.string().trim().min(1).describe('Id del producto, tomado de listar_negocios (p. ej. "prd_...").'),
              cantidad: z.number().int().min(1).max(999).describe('Cuántas unidades.'),
            }),
          )
          .min(1)
          .max(50)
          .describe('Productos y cantidades a cobrar.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ negocioId, articulos }) => {
      try {
        const c = await backend.cotizar({ negocioId, articulos });
        return ok(textoCotizacion(c), c);
      } catch (e) {
        return fallo(e);
      }
    },
  );

  server.registerTool(
    'confirmar_cobro',
    {
      title: 'Confirmar cobro (genera el QR)',
      description:
        'Genera el QR CoDi de una cotización que el operador ya confirmó. Úsalo solo después de mostrar el total y recibir ' +
        'un "sí". Es seguro repetirlo: una cotización genera a lo más un cobro, y repetir devuelve el mismo. ' +
        'Devuelve el id del cobro y el QR como imagen para mostrarlo al cliente.',
      inputSchema: {
        cotizacionId: z.string().trim().min(1).describe('Id devuelto por cotizar (p. ej. "cot_...").'),
      },
      annotations: { title: 'Confirmar cobro', destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ cotizacionId }) => {
      try {
        const { cobro: c, repetido } = await backend.confirmar(cotizacionId);
        if (c.estado === 'incierto') {
          return ok(
            `${lineaEstado(c)} pey no confirmó si creó el QR. NO vuelvas a intentarlo ni crees otro cobro. ` +
              'Dile al operador que no hay QR que mostrar; si decide reintentar, cancela este cobro con cancelar_cobro y cotiza de nuevo. ' +
              'Si el cliente llegara a pagarlo, consultar_cobro lo mostrará como pagado.',
            { ...resumen(c), repetido },
          );
        }
        const extra: CallToolResult['content'] = [];
        if (c.qr && c.estado === 'pendiente') {
          const png = await QRCode.toBuffer(c.qr, { type: 'png', width: 512, margin: 2, errorCorrectionLevel: 'M' });
          extra.push({ type: 'image', data: png.toString('base64'), mimeType: 'image/png' });
        }
        const aviso = repetido ? 'Esta cotización ya tenía un cobro: no se generó otro QR. ' : '';
        const siguiente =
          c.estado === 'pendiente'
            ? `Muestra el QR al cliente para que lo escanee con la app de su banco (CoDi). Vence ${c.expiraEn}. Luego usa consultar_cobro.`
            : '';
        return ok(`${aviso}${lineaEstado(c)} ${siguiente}`.trim(), { ...resumen(c), repetido }, extra);
      } catch (e) {
        return fallo(e);
      }
    },
  );

  server.registerTool(
    'consultar_cobro',
    {
      title: 'Consultar cobro',
      description:
        'Consulta el estado actual de un cobro por su id: pendiente, pagado, cancelado, expirado, error o incierto. ' +
        'Úsalo para confirmar si el cliente ya pagó antes de entregar el producto o cerrar la cuenta.',
      inputSchema: { id: z.string().trim().min(1).describe('Id del cobro devuelto por confirmar_cobro, por ejemplo "cob_..."') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ id }) => {
      try {
        const c = await backend.consultarCobro(id);
        return ok(lineaEstado(c), resumen(c));
      } catch (e) {
        return fallo(e);
      }
    },
  );

  server.registerTool(
    'listar_cobros',
    {
      title: 'Listar cobros',
      description:
        'Lista los cobros más recientes, del más nuevo al más viejo. Puedes filtrar por estado. ' +
        'Útil para revisar pendientes o hacer un corte de lo cobrado.',
      inputSchema: {
        estado: z.enum(ESTADOS).optional().describe('Filtra por estado: pendiente, pagado, cancelado, expirado, error o incierto.'),
        limite: z.number().int().min(1).max(100).optional().describe('Cuántos cobros devolver (1 a 100, por omisión 20).'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ estado, limite }) => {
      try {
        const cobros = await backend.listarCobros({ estado, limite });
        const pagados = cobros.filter((c) => c.estado === 'pagado');
        const totalCent = pagados.reduce((s, c) => {
          const [e, d] = c.monto.split('.');
          return s + Number(e) * 100 + Number(d);
        }, 0);
        const total = `${Math.floor(totalCent / 100)}.${String(totalCent % 100).padStart(2, '0')}`;
        const texto =
          cobros.length === 0
            ? 'No hay cobros con ese filtro.'
            : `${cobros.length} cobro(s). Pagados en esta lista: ${pagados.length} por $${total} MXN.\n` +
              cobros.map((c) => `- ${lineaEstado(c)}`).join('\n');
        return ok(texto, { cobros: cobros.map(resumen), totalPagado: total });
      } catch (e) {
        return fallo(e);
      }
    },
  );

  server.registerTool(
    'cancelar_cobro',
    {
      title: 'Cancelar cobro',
      description:
        'Cancela un cobro pendiente o incierto (por ejemplo, si el cliente ya no va a pagar o hay que corregir la cuenta). ' +
        'No se puede cancelar un cobro ya pagado. Nota: CoDi no permite anular un QR ya emitido; Mostrador lo marca ' +
        'como cancelado y el QR vence solo. Si aun así llega un pago, el cobro aparecerá con una alerta.',
      inputSchema: { id: z.string().trim().min(1).describe('Id del cobro a cancelar, por ejemplo "cob_..."') },
      annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ id }) => {
      try {
        const c = await backend.cancelarCobro(id);
        return ok(lineaEstado(c), resumen(c));
      } catch (e) {
        return fallo(e);
      }
    },
  );

  return server;
}
