import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { createHash, timingSafeEqual } from 'node:crypto';
import { z, ZodError } from 'zod';
import { ESTADOS, ServicioCobros, type Cobro } from './charges.js';
import type { Config } from './config.js';
import type { Db } from './db.js';
import { ErrorMostrador } from './errors.js';
import { MontoInvalidoError, aCentavos } from './money.js';
import { MockProvider } from './pey/mock.js';
import type { PaymentProvider } from './pey/types.js';
import { ProcesadorWebhooks } from './webhooks.js';

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: string;
  }
}

export interface Dependencias {
  config: Pick<Config, 'MOSTRADOR_TOKEN' | 'PEY_WEBHOOK_SECRET' | 'CHARGE_EXPIRATION_SECONDS'> & { CORS_ORIGINS?: string };
  db: Db;
  /** Recibe el logger de Fastify para que el cliente de pey registre requestIds. */
  crearProveedor: (log: FastifyInstance['log']) => PaymentProvider;
  logger?: FastifyServerOptions['logger'];
  ahora?: () => number;
}

const esquemaCrear = z.object({
  monto: z.union([z.string(), z.number()], { required_error: 'monto es obligatorio' }),
  concepto: z
    .string({ required_error: 'concepto es obligatorio' })
    .trim()
    .min(1, 'concepto no puede ir vacío')
    .max(140, 'concepto admite máximo 140 caracteres (pey muestra los primeros 40)'),
  referencia: z.string().trim().max(60, 'referencia admite máximo 60 caracteres').nullish(),
});

const esquemaListar = z.object({
  estado: z.enum(ESTADOS).optional(),
  limite: z.coerce.number().int().min(1).max(100).optional(),
});

function hash(s: string) {
  return createHash('sha256').update(s).digest();
}

export function construirApp(d: Dependencias) {
  const app = Fastify({
    logger: d.logger ?? false,
    bodyLimit: 256 * 1024,
  });

  const proveedor = d.crearProveedor(app.log);
  const cobros = new ServicioCobros(d.db, proveedor, { expiracionSegundos: d.config.CHARGE_EXPIRATION_SECONDS }, d.ahora);
  const webhooks = new ProcesadorWebhooks(d.config.PEY_WEBHOOK_SECRET, d.db, cobros, app.log);
  const tokenEsperado = hash(d.config.MOSTRADOR_TOKEN);

  // Guardamos el cuerpo crudo: la firma del webhook se calcula sobre los bytes exactos.
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, cuerpo, done) => {
    const texto = cuerpo as string;
    req.rawBody = texto;
    if (!texto) return done(null, undefined);
    try {
      done(null, JSON.parse(texto));
    } catch {
      done(new ErrorMostrador(400, 'JSON_INVALIDO', 'El cuerpo no es JSON válido'), undefined);
    }
  });

  // CORS solo si se configura (vista previa web de la app en desarrollo). La app Android no lo necesita.
  const origenes = new Set((d.config.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  if (origenes.size) {
    app.addHook('onRequest', async (req, reply) => {
      const origen = req.headers.origin;
      if (origen && (origenes.has('*') || origenes.has(origen))) {
        reply.header('Access-Control-Allow-Origin', origen);
        reply.header('Vary', 'Origin');
        reply.header('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept');
        reply.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      }
      if (req.method === 'OPTIONS') return reply.code(204).send();
    });
  }

  app.addHook('onRequest', async (req) => {
    const ruta = req.routeOptions.url ?? req.url;
    if (ruta === '/health' || ruta === '/webhooks/pey') return;
    const auth = req.headers.authorization ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!token || !timingSafeEqual(hash(token), tokenEsperado)) {
      throw new ErrorMostrador(401, 'NO_AUTORIZADO', 'Falta o es inválido el token de Mostrador (Authorization: Bearer ...)');
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ErrorMostrador) {
      const cobro = (err as ErrorMostrador & { cobro?: Cobro }).cobro;
      if (err.status >= 500) req.log.warn({ codigo: err.codigo, peyRequestId: err.requestId }, err.message);
      return reply.status(err.status).send({ ...err.toJSON(), ...(cobro ? { cobro } : {}) });
    }
    if (err instanceof MontoInvalidoError) {
      return reply.status(400).send({ error: { codigo: 'MONTO_INVALIDO', mensaje: (err as Error).message } });
    }
    if (err instanceof ZodError) {
      const mensaje = err.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; ');
      return reply.status(400).send({ error: { codigo: 'SOLICITUD_INVALIDA', mensaje } });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.status(status).send({ error: { codigo: 'SOLICITUD_INVALIDA', mensaje: (err as Error).message } });
    }
    req.log.error({ err }, 'error no controlado');
    return reply.status(500).send({ error: { codigo: 'ERROR_INTERNO', mensaje: 'Error interno de Mostrador' } });
  });

  app.get('/health', async () => ({ ok: true, proveedor: proveedor.nombre }));

  app.post('/charges', async (req, reply) => {
    const datos = esquemaCrear.parse(req.body ?? {});
    const cobro = await cobros.crear(datos);
    // 202: no sabemos si pey creó el QR (estado incierto). No es un error para reintentar a ciegas.
    return reply.status(cobro.estado === 'incierto' ? 202 : 201).send(cobro);
  });

  app.get('/charges', async (req) => {
    const f = esquemaListar.parse(req.query ?? {});
    return { cobros: cobros.listar(f) };
  });

  app.get<{ Params: { id: string } }>('/charges/:id', async (req) => cobros.obtener(req.params.id));

  app.post<{ Params: { id: string } }>('/charges/:id/cancel', async (req) => cobros.cancelar(req.params.id));

  app.post('/webhooks/pey', async (req, reply) => {
    const r = webhooks.procesar(req.rawBody ?? '', req.headers);
    return reply.status(r.status).send(r.body);
  });

  // Estado en tiempo real para la app (Server-Sent Events). ?cobroId= filtra un cobro.
  app.get<{ Querystring: { cobroId?: string } }>('/events', (req, reply) => {
    const filtro = req.query.cobroId;
    const inicial = filtro ? cobros.obtener(filtro) : undefined; // 404 si no existe, antes de abrir el stream
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    const enviar = (c: Cobro) => {
      if (filtro && c.id !== filtro) return;
      res.write(`event: cobro\ndata: ${JSON.stringify(c)}\n\n`);
    };
    // Enviamos el estado actual de inmediato para no perder un pago ocurrido antes de conectar.
    if (inicial) enviar(inicial);
    cobros.bus.on('cobro', enviar);
    const latido = setInterval(() => res.write(': ping\n\n'), 15_000);
    const cerrar = () => {
      clearInterval(latido);
      cobros.bus.off('cobro', enviar);
    };
    req.raw.on('close', cerrar);
    res.on('error', cerrar);
  });

  // Solo desarrollo: simula que un cliente pagó el QR del cobro.
  if (proveedor instanceof MockProvider) {
    app.post<{ Params: { id: string }; Body: { monto?: string } | undefined }>('/dev/mock/pay/:id', async (req) => {
      const c = cobros.obtener(req.params.id);
      if (!c.idPey) throw new ErrorMostrador(409, 'SIN_QR', 'El cobro no tiene QR');
      const monto = req.body?.monto != null ? aCentavos(req.body.monto) : undefined;
      const pago = await proveedor.simularPago(c.idPey, monto);
      return { ok: true, transactionId: pago.transactionId };
    });
  }

  app.addHook('onClose', async () => {
    if (proveedor instanceof MockProvider) proveedor.cerrar();
  });

  return { app, cobros, proveedor, webhooks };
}
