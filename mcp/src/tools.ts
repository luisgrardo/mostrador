import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import QRCode from 'qrcode';
import { z } from 'zod';
import { ErrorBackend, type ClienteBackend, type Cobro } from './backend.js';
import { esquemaMonto } from './monto.js';

const ESTADOS = ['pendiente', 'pagado', 'cancelado', 'expirado', 'error'] as const;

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

export function crearServidorMcp(backend: ClienteBackend): McpServer {
  const server = new McpServer(
    { name: 'mostrador', version: '0.1.0' },
    {
      instructions:
        'Mostrador cobra con CoDi (pagos SPEI desde la app del banco) a través del API de pey. ' +
        'Flujo típico: crear_cobro -> mostrar el QR al cliente -> consultar_cobro hasta que el estado sea "pagado". ' +
        'Los montos son en pesos mexicanos (MXN) con máximo 2 decimales. Nunca inventes que un cobro se pagó: confírmalo con consultar_cobro.',
    },
  );

  server.registerTool(
    'crear_cobro',
    {
      title: 'Crear cobro CoDi',
      description:
        'Crea un cobro CoDi en pesos mexicanos y devuelve su id, estado y el QR que el cliente escanea con la app de su banco. ' +
        'Úsalo cuando haya que cobrarle a alguien un monto concreto. El cobro queda "pendiente" hasta que el cliente paga y ' +
        'vence a los pocos minutos (ver expiraEn). Cada llamada crea un cobro nuevo: no la repitas para el mismo consumo; ' +
        'si necesitas saber si ya pagaron, usa consultar_cobro.',
      inputSchema: {
        monto: esquemaMonto.describe(
          'Monto a cobrar en MXN, mayor a 0 y con máximo 2 decimales. Preferible como texto, por ejemplo "150.00".',
        ),
        concepto: z
          .string()
          .trim()
          .min(1)
          .max(140)
          .describe('Qué se cobra, visible para el cliente en su banco (se muestran los primeros 40 caracteres). Ej. "Mesa 4 - comida".'),
        referencia: z
          .string()
          .trim()
          .max(60)
          .optional()
          .describe('Opcional: referencia interna como número de mesa u orden. Si son solo dígitos (hasta 7) también se envía como referencia numérica CoDi.'),
      },
      annotations: { title: 'Crear cobro CoDi', destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ monto, concepto, referencia }) => {
      try {
        const c = await backend.crearCobro({ monto, concepto, ...(referencia ? { referencia } : {}) });
        const extra: CallToolResult['content'] = [];
        if (c.qr) {
          const png = await QRCode.toBuffer(c.qr, { type: 'png', width: 512, margin: 2, errorCorrectionLevel: 'M' });
          extra.push({ type: 'image', data: png.toString('base64'), mimeType: 'image/png' });
        }
        return ok(
          `${lineaEstado(c)} Muestra el QR al cliente para que lo escanee con la app de su banco (CoDi). Vence ${c.expiraEn}.`,
          resumen(c),
          extra,
        );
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
        'Consulta el estado actual de un cobro por su id: pendiente, pagado, cancelado, expirado o error. ' +
        'Úsalo para confirmar si el cliente ya pagó antes de entregar el producto o cerrar la cuenta.',
      inputSchema: { id: z.string().trim().min(1).describe('Id del cobro devuelto por crear_cobro, por ejemplo "cob_..."') },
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
        estado: z.enum(ESTADOS).optional().describe('Filtra por estado: pendiente, pagado, cancelado, expirado o error.'),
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
        'Cancela un cobro pendiente (por ejemplo, si el cliente ya no va a pagar o se equivocó el monto). ' +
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
