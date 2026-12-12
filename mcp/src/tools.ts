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
    canal: c.canal ?? 'qr',
    qr: c.qr,
    liga: c.liga ?? null,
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
  const lineas =
    c.tipo === 'monto'
      ? `- Monto dictado por el operador: $${c.total}${c.referencia ? ` · ${c.referencia}` : ''}${c.detalle ? ` · ${c.detalle}` : ''}`
      : c.lineas.map((l) => `- ${l.cantidad} × ${l.nombre} a $${l.precioUnitario} = $${l.subtotal}`).join('\n');
  const siguiente =
    c.cobro === 'solo_cotizacion'
      ? 'Informa al operador que es solo una cotización: no se puede cobrar en este negocio.'
      : 'Muéstrale este desglose al operador y pídele confirmación explícita. Solo si confirma, llama a confirmar_cobro con este cotizacionId.';
  return `Cotización ${c.id} de ${c.negocio} (${MODO[c.cobro] ?? c.cobro}):\n${lineas}\nTotal: $${c.total} MXN. Vence ${c.venceEn}.\n${siguiente}`;
}

/** Mensaje que el operador envía al cliente junto con la liga (lo arma el MCP; no se envía solo). */
function textoParaCompartir(c: Cobro): string {
  const ref = c.referencia && !c.referencia.startsWith('cot_') ? ` (${c.referencia})` : '';
  return `Hola, te comparto la liga para pagar $${c.monto} MXN de ${c.concepto}${ref}: ${c.liga ?? ''}`;
}

export function crearServidorMcp(backend: ClienteBackend): McpServer {
  const server = new McpServer(
    { name: 'mostrador', version: '0.6.0' },
    {
      instructions:
        'Mostrador cobra con CoDi (pagos SPEI desde la app del banco) a través del API de pey, para los negocios que ' +
        'el dueño configuró (catálogo, precios y cuenta de cobro). ' +
        'Flujo: listar_negocios -> cotizar -> mostrar el total al operador y pedir confirmación -> confirmar_cobro (genera ' +
        'el QR) -> consultar_cobro hasta "pagado". cotizar acepta dos formas: artículos del catálogo (el servidor calcula ' +
        'el total) o un monto libre que el operador te dicte (por ejemplo "cobra 350 del pedido 12"). ' +
        'Nunca inventes precios ni montos: usa solo los del catálogo o el monto exacto que dijo el operador. Si pide un ' +
        'cobro sin decir el monto y no corresponde a productos del catálogo, pregúntale cuánto es; no lo calcules ni lo supongas. ' +
        'Tú no eliges la cuenta destino: la decide el servidor según el negocio. ' +
        'Nunca llames a confirmar_cobro sin que el operador haya confirmado ese total en la conversación. Nunca digas que un ' +
        'cobro se pagó sin confirmarlo con consultar_cobro. Si un cobro queda "incierto", no generes otro: explícale al ' +
        'operador y deja que decida. Si el servidor rechaza un monto por el tope o porque los cobros están pausados, díselo ' +
        'tal cual al operador; no lo dividas en varios cobros para esquivar el tope. ' +
        'Para "¿cuánto llevamos hoy?" usa resumen_dia: el servidor ya suma; no recalcules a partir de listar_cobros. ' +
        'Si el cliente no está en el mostrador, confirmar_cobro con canal "liga" crea una liga de pago para enviar por ' +
        'WhatsApp: tú no envías mensajes; dale al operador la liga y el texto para que él la comparta.',
    },
  );

  server.registerTool(
    'listar_negocios',
    {
      title: 'Listar negocios',
      description:
        'Lista los negocios en los que este agente tiene permiso de cobrar, con su catálogo (id, nombre y precio de cada ' +
        'producto) y si cobran de verdad, en modo simulado o solo cotizan. Llámalo al empezar para conocer los ids que pide ' +
        'cotizar. Son solo los negocios que el dueño le asignó a este agente: el comercio puede tener otros que no ves; ' +
        'no digas que no existen.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        const negocios = await backend.listarNegocios();
        const texto =
          negocios.length === 0
            ? 'Este agente no tiene negocios asignados. El dueño se los asigna desde la app de Mostrador, en «Quién puede cobrar».'
            : 'Negocios donde este agente puede cobrar (el dueño puede tener otros que no le asignó):\n' +
              negocios
                .map(
                  (n) =>
                    `${n.nombre} (id ${n.id}) — ${MODO[n.cobro] ?? n.cobro}\n` +
                    (n.productos.length
                      ? n.productos.map((p) => `  - ${p.categoria ? `[${p.categoria}] ` : ''}${p.nombre}: $${p.precio} (productoId ${p.id})`).join('\n')
                      : '  (sin productos)'),
                )
                .join('\n');
        return ok(texto, {
          negocios: negocios.map((n) => ({
            id: n.id,
            nombre: n.nombre,
            cobro: n.cobro,
            productos: n.productos.map((p) => ({ id: p.id, nombre: p.nombre, precio: p.precio, categoria: p.categoria ?? null })),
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
        'Calcula cuánto cobrar en un negocio, sin cobrar ni generar QR. Usa UNA de dos formas: ' +
        '(1) articulos: productos y cantidades del catálogo; el servidor pone los precios. Ejemplo: "cobra dos boletos". ' +
        '(2) monto: el monto exacto que dictó el operador, con referencia y detalle opcionales. Ejemplo: "cobra 350 del ' +
        'pedido 12, pastel de chocolate" -> monto "350.00", referencia "Pedido 12", detalle "Pastel de chocolate". ' +
        'Si el operador no dijo el monto, pregúntaselo antes de llamar a esta herramienta. ' +
        'Devuelve un cotizacionId y el total que debes mostrarle al operador antes de confirmar.',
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
          .optional()
          .describe('Forma 1: productos y cantidades del catálogo. No lo mandes junto con monto.'),
        monto: z
          .string()
          .trim()
          .regex(/^\d+(\.\d{1,2})?$/, 'monto como texto con máximo 2 decimales, por ejemplo "350.00"')
          .optional()
          .describe('Forma 2: monto exacto en MXN que dictó el operador, como texto ("350.00"). Nunca lo inventes.'),
        referencia: z.string().trim().max(60).optional().describe('Solo con monto: referencia corta, p. ej. "Pedido 12".'),
        detalle: z.string().trim().max(140).optional().describe('Solo con monto: qué se cobra, p. ej. "Pastel de chocolate".'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ negocioId, articulos, monto, referencia, detalle }) => {
      try {
        if (articulos && monto) {
          return fallo(new ErrorBackend(400, 'SOLICITUD_INVALIDA', 'Manda articulos o monto, no ambos.'));
        }
        if (!articulos && !monto) {
          return fallo(
            new ErrorBackend(
              400,
              'FALTA_MONTO',
              'Falta el monto o los artículos. Pregúntale al operador cuánto quiere cobrar (o qué productos); no lo supongas.',
            ),
          );
        }
        const c = await backend.cotizar(articulos ? { negocioId, articulos } : { negocioId, monto: monto!, referencia, detalle });
        return ok(textoCotizacion(c), c);
      } catch (e) {
        return fallo(e);
      }
    },
  );

  server.registerTool(
    'confirmar_cobro',
    {
      title: 'Confirmar cobro (genera el QR o la liga de pago)',
      description:
        'Genera el QR CoDi de una cotización que el operador ya confirmó. Úsalo solo después de mostrar el total y recibir ' +
        'un "sí". Es seguro repetirlo: una cotización genera a lo más un cobro, y repetir devuelve el mismo. ' +
        'Devuelve el id del cobro y el QR como imagen para mostrarlo al cliente. Con canal "liga" devuelve en cambio una ' +
        'liga de pago de pey y un texto listo para que el operador lo envíe (p. ej. por WhatsApp); tú no envías nada. ' +
        'La liga puede pagarse con CoDi o con tarjeta (con tarjeta el cliente paga una comisión), no se puede anular y ' +
        'Mostrador la da por vencida a las 24 h.',
      inputSchema: {
        cotizacionId: z.string().trim().min(1).describe('Id devuelto por cotizar (p. ej. "cot_...").'),
        canal: z
          .enum(['qr', 'liga'])
          .optional()
          .describe('qr (por omisión): QR para el cliente en el mostrador. liga: liga de pago para enviar al cliente.'),
      },
      annotations: { title: 'Confirmar cobro', destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ cotizacionId, canal }) => {
      try {
        const { cobro: c, repetido } = await backend.confirmar(cotizacionId, canal);
        if (c.estado === 'incierto') {
          return ok(
            `${lineaEstado(c)} pey no confirmó si creó el QR. NO vuelvas a intentarlo ni crees otro cobro. ` +
              'Dile al operador que no hay QR que mostrar; si decide reintentar, cancela este cobro con cancelar_cobro y cotiza de nuevo. ' +
              'Si el cliente llegara a pagarlo, consultar_cobro lo mostrará como pagado.',
            { ...resumen(c), repetido },
          );
        }
        if (c.canal === 'liga') {
          const texto = textoParaCompartir(c);
          const aviso = repetido ? 'Esta cotización ya tenía un cobro: no se generó otra liga. ' : '';
          const siguiente =
            c.estado === 'pendiente' && c.liga
              ? `Dale al operador esta liga y el texto para que él lo envíe al cliente (tú no envías mensajes):\n${c.liga}\n\nTexto:\n${texto}\n\n` +
                'Avísale que el cliente puede pagar con CoDi o tarjeta y que la liga no se puede anular. Luego usa consultar_cobro.'
              : '';
          return ok(`${aviso}${lineaEstado(c)} ${siguiente}`.trim(), { ...resumen(c), repetido, textoParaCompartir: texto });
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

  server.registerTool(
    'resumen_dia',
    {
      title: 'Resumen del día',
      description:
        'Corte del día en hora de la Ciudad de México: total pagado, número de cobros, pendientes y quién cobró. ' +
        'Lo calcula el servidor. Con el token de un operador solo incluye los cobros que ese operador generó.',
      inputSchema: {
        fecha: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, 'Usa el formato AAAA-MM-DD')
          .optional()
          .describe('Día a consultar (AAAA-MM-DD). Por omisión, hoy en la Ciudad de México.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ fecha }) => {
      try {
        const r = await backend.resumenDia({ fecha });
        const linea = (x: { nombre: string; pagado: { total: string; cobros: number }; pendiente: { total: string; cobros: number } }) =>
          `- ${x.nombre}: $${x.pagado.total} en ${x.pagado.cobros} cobro(s) pagado(s)` +
          (x.pendiente.cobros ? `, ${x.pendiente.cobros} pendiente(s) por $${x.pendiente.total}` : '');
        const texto =
          `Resumen del ${r.fecha} (hora de la Ciudad de México):\n` +
          `Pagado: $${r.pagado.total} MXN en ${r.pagado.cobros} cobro(s). ` +
          `Pendiente: $${r.pendiente.total} MXN en ${r.pendiente.cobros} cobro(s).` +
          (r.porPersona.length ? `\nQuién cobró:\n${r.porPersona.map(linea).join('\n')}` : '') +
          (r.porNegocio.length > 1 ? `\nPor negocio:\n${r.porNegocio.map(linea).join('\n')}` : '');
        return ok(texto, r as unknown as Record<string, unknown>);
      } catch (e) {
        return fallo(e);
      }
    },
  );

  return server;
}
