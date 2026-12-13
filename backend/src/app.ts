import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { createHash, timingSafeEqual } from 'node:crypto';
import { z, ZodError } from 'zod';
import { CANALES, ESTADOS, ServicioCobros, type Cobro } from './charges.js';
import type { Config } from './config.js';
import type { Db } from './db.js';
import { ErrorMostrador } from './errors.js';
import { LecturaFallida, MAX_PAGINAS_PDF, TIPOS_ARCHIVO, paginasPdf, type LectorMenu } from './menu-ia.js';
import { MontoInvalidoError, aCentavos, aTexto } from './money.js';
import { GIROS, ServicioNegocios, type EntradaCotizar, type Principal } from './negocios.js';
import { MockProvider } from './pey/mock.js';
import type { PaymentProvider } from './pey/types.js';
import { ServicioResumen } from './resumen.js';
import { ProcesadorWebhooks } from './webhooks.js';

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: string;
    principal: Principal;
  }
}

export interface Dependencias {
  config: Pick<Config, 'MOSTRADOR_TOKEN' | 'PEY_WEBHOOK_SECRET' | 'CHARGE_EXPIRATION_SECONDS'> & {
    CORS_ORIGINS?: string;
    MAX_COBRO?: string;
    COBROS_ACTIVOS?: '0' | '1';
    PUBLIC_URL?: string;
    PROTEGIDOS?: string;
  };
  db: Db;
  /** Recibe el logger de Fastify para que el cliente de pey registre requestIds. */
  crearProveedor: (log: FastifyInstance['log']) => PaymentProvider;
  logger?: FastifyServerOptions['logger'];
  ahora?: () => number;
  /** Lector de fotos de menú (IA). null/undefined: la importación por foto no está disponible. */
  lectorMenu?: LectorMenu | null;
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

const esquemaDestino = z.object({
  modo: z.enum(['ninguno', 'principal', 'cuenta']),
  bankAccountId: z.string().trim().max(64).nullish(),
});

const esquemaProducto = z.object({
  id: z.string().max(64).optional(),
  nombre: z.string().trim().min(1, 'nombre de producto obligatorio').max(60),
  precio: z.union([z.string(), z.number()]),
  activo: z.boolean().optional(),
  categoria: z.string().trim().max(40).nullish(),
});

const esquemaNegocio = z.object({
  nombre: z.string().trim().min(1, 'nombre es obligatorio').max(60),
  giro: z.enum(GIROS).optional(),
  destino: esquemaDestino.optional(),
  productos: z.array(esquemaProducto).max(100).optional(),
});

const esquemaActualizarNegocio = z.object({
  nombre: z.string().trim().min(1).max(60).optional(),
  giro: z.enum(GIROS).optional(),
  activo: z.boolean().optional(),
  destino: esquemaDestino.optional(),
});

// Exactamente una forma: artículos del catálogo o un monto libre dictado por el operador.
const esquemaCotizar = z
  .object({
    negocioId: z.string().min(1, 'negocioId es obligatorio'),
    articulos: z
      .array(z.object({ productoId: z.string().min(1), cantidad: z.number().int() }))
      .min(1, 'indica al menos un artículo')
      .max(50)
      .optional(),
    monto: z.union([z.string(), z.number()]).optional(),
    referencia: z.string().trim().max(60, 'referencia admite máximo 60 caracteres').optional(),
    detalle: z.string().trim().max(140, 'detalle admite máximo 140 caracteres').optional(),
  })
  .superRefine((e, ctx) => {
    if ((e.articulos === undefined) === (e.monto === undefined)) {
      ctx.addIssue({ code: 'custom', message: 'indica articulos (catálogo) o monto (monto libre), pero no ambos' });
    }
    if (e.articulos && (e.referencia || e.detalle)) {
      ctx.addIssue({ code: 'custom', message: 'referencia y detalle solo aplican con monto libre' });
    }
  });

const esquemaOperador = z.object({
  nombre: z.string().trim().min(1, 'nombre es obligatorio').max(60),
  negocios: z.array(z.string()).max(50),
});
const esquemaEditarOperador = esquemaOperador.partial().refine((e) => e.nombre !== undefined || e.negocios !== undefined, {
  message: 'Manda nombre o negocios para editar el operador.',
});

const ADMIN: Principal = { rol: 'admin', nombre: 'Administrador' };

function soloAdmin(req: { principal: Principal }) {
  if (req.principal.rol !== 'admin') {
    throw new ErrorMostrador(403, 'SOLO_ADMINISTRADOR', 'Esta operación la hace solo el dueño del comercio (MOSTRADOR_TOKEN), no un operador.');
  }
}

function hash(s: string) {
  return createHash('sha256').update(s).digest();
}

export function construirApp(d: Dependencias) {
  const app = Fastify({
    logger: d.logger ?? false,
    bodyLimit: 256 * 1024,
  });

  const proveedor = d.crearProveedor(app.log);
  const cobros = new ServicioCobros(
    d.db,
    proveedor,
    {
      expiracionSegundos: d.config.CHARGE_EXPIRATION_SECONDS,
      maxCentavos: d.config.MAX_COBRO ? aCentavos(d.config.MAX_COBRO) : undefined,
      cobrosActivos: d.config.COBROS_ACTIVOS !== '0',
      urlPublica: d.config.PUBLIC_URL,
    },
    d.ahora,
  );
  const webhooks = new ProcesadorWebhooks(d.config.PEY_WEBHOOK_SECRET, d.db, cobros, app.log);
  const negocios = new ServicioNegocios(
    d.db,
    proveedor,
    cobros,
    {
      vigenciaCotizacionSegundos: 600,
      protegidos: (d.config.PROTEGIDOS ?? '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    },
    d.ahora,
  );
  const resumen = new ServicioResumen(d.db, d.ahora);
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
        reply.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      }
      if (req.method === 'OPTIONS') return reply.code(204).send();
    });
  }

  app.addHook('onRequest', async (req) => {
    const ruta = req.routeOptions.url ?? req.url;
    if (ruta === '/health' || ruta === '/webhooks/pey' || ruta === '/pago/listo' || ruta === '/pago/regreso') return;
    const auth = req.headers.authorization ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (token && timingSafeEqual(hash(token), tokenEsperado)) {
      req.principal = ADMIN;
      return;
    }
    const operador = token ? negocios.autenticarOperador(token) : null;
    if (!operador) {
      throw new ErrorMostrador(401, 'NO_AUTORIZADO', 'Falta o es inválido el token de Mostrador (Authorization: Bearer ...)');
    }
    req.principal = operador;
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

  // Quién soy: rol y negocios en los que puedo cobrar.
  // Quién soy y los límites vigentes (la app y el agente los muestran antes de cobrar).
  app.get('/yo', async (req) => ({
    ...req.principal,
    limites: { maxCobro: aTexto(cobros.maxCentavos), cobrosActivos: cobros.cobrosActivos },
  }));

  // Cobro directo con monto calculado por el cliente (flujo del restaurante). Solo el dueño.
  app.post('/charges', async (req, reply) => {
    soloAdmin(req);
    const datos = esquemaCrear.parse(req.body ?? {});
    const cobro = await cobros.crear(datos);
    // 202: no sabemos si pey creó el QR (estado incierto). No es un error para reintentar a ciegas.
    return reply.status(cobro.estado === 'incierto' ? 202 : 201).send(cobro);
  });

  app.get('/charges', async (req) => {
    const f = esquemaListar.parse(req.query ?? {});
    const p = req.principal;
    return { cobros: cobros.listar({ ...f, ...(p.rol === 'operador' ? { negocios: p.negocios } : {}) }) };
  });

  app.get<{ Params: { id: string } }>('/charges/:id', async (req) => negocios.exigirCobro(req.principal, cobros.obtener(req.params.id)));

  app.post<{ Params: { id: string } }>('/charges/:id/cancel', async (req) => {
    negocios.exigirCobro(req.principal, cobros.obtener(req.params.id));
    return cobros.cancelar(req.params.id);
  });

  // Resumen del día (hora de la Ciudad de México). El operador ve solo los cobros que él generó.
  app.get('/resumen', async (req) => {
    const q = z
      .object({ fecha: z.string().optional(), negocioId: z.string().max(40).optional() })
      .parse(req.query ?? {});
    return resumen.delDia(req.principal, q);
  });

  // ---------- negocios configurables ----------

  app.get('/negocios', async (req) => ({ negocios: negocios.listar(req.principal) }));

  app.get<{ Params: { id: string } }>('/negocios/:id', async (req) => negocios.obtener(req.principal, req.params.id));

  app.post('/negocios', async (req, reply) => {
    soloAdmin(req);
    return reply.status(201).send(await negocios.crear(esquemaNegocio.parse(req.body ?? {})));
  });

  app.put<{ Params: { id: string } }>('/negocios/:id', async (req) => {
    soloAdmin(req);
    return negocios.actualizar(req.params.id, esquemaActualizarNegocio.parse(req.body ?? {}));
  });

  // Elimina el negocio: deja de aparecer en la app, el MCP y los operadores. Los cobros pasados se conservan.
  app.delete<{ Params: { id: string } }>('/negocios/:id', async (req) => {
    soloAdmin(req);
    return negocios.eliminar(req.params.id);
  });

  app.put<{ Params: { id: string } }>('/negocios/:id/productos', async (req) => {
    soloAdmin(req);
    const { productos } = z.object({ productos: z.array(esquemaProducto).max(100) }).parse(req.body ?? {});
    return negocios.reemplazarProductos(req.params.id, productos);
  });

  // Foto o PDF del menú → borrador de catálogo. Solo el dueño. No guarda nada: el dueño revisa en el editor.
  // 8 MB de archivo ≈ 10.7 MB en base64.
  const esquemaFoto = z.object({
    imagen: z.string().min(100, 'archivo vacío').max(11_000_000, 'el archivo es demasiado grande (máximo 8 MB)'),
    tipo: z.enum(TIPOS_ARCHIVO),
  });
  app.post('/catalogo/leer-foto', { bodyLimit: 12 * 1024 * 1024 }, async (req) => {
    soloAdmin(req);
    const { imagen, tipo } = esquemaFoto.parse(req.body ?? {});
    if (!d.lectorMenu) {
      throw new ErrorMostrador(503, 'IA_NO_DISPONIBLE', 'La lectura de fotos no está configurada en el servidor. Captura el catálogo a mano.');
    }
    const datos = imagen.replace(/^data:[^,]*,/, '').replace(/\s/g, '');
    if (!/^[A-Za-z0-9+/]+=*$/.test(datos)) throw new ErrorMostrador(400, 'SOLICITUD_INVALIDA', 'El archivo debe venir en base64.');
    if (tipo === 'application/pdf') {
      const pdf = Buffer.from(datos, 'base64');
      if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new ErrorMostrador(400, 'SOLICITUD_INVALIDA', 'El archivo no es un PDF.');
      const paginas = paginasPdf(pdf);
      if (paginas !== null && paginas > MAX_PAGINAS_PDF) {
        throw new ErrorMostrador(
          422,
          'PDF_DEMASIADAS_PAGINAS',
          `El PDF tiene ${paginas} páginas; el máximo es ${MAX_PAGINAS_PDF}. Sube solo las páginas del menú.`,
        );
      }
    }
    try {
      return { borrador: await d.lectorMenu.leer({ datos, tipo }), lector: d.lectorMenu.nombre };
    } catch (e) {
      const que = tipo === 'application/pdf' ? 'el PDF' : 'la imagen';
      const mensaje = e instanceof LecturaFallida ? e.message : `No se pudo leer ${que} en este momento. Intenta de nuevo o captura el catálogo a mano.`;
      req.log.warn({ lector: d.lectorMenu.nombre, tipoError: (e as Error)?.constructor?.name }, 'lectura de menú fallida');
      throw new ErrorMostrador(502, 'LECTURA_FALLIDA', mensaje);
    }
  });

  // Cotizar: el backend calcula el importe con su catálogo. No llama a pey.
  app.post('/cotizaciones', async (req, reply) => {
    const e = esquemaCotizar.parse(req.body ?? {});
    const entrada: EntradaCotizar = e.articulos
      ? { negocioId: e.negocioId, articulos: e.articulos }
      : { negocioId: e.negocioId, monto: e.monto, referencia: e.referencia, detalle: e.detalle };
    return reply.status(201).send(negocios.cotizar(req.principal, entrada));
  });

  app.get<{ Params: { id: string } }>('/cotizaciones/:id', async (req) => negocios.obtenerCotizacion(req.principal, req.params.id));

  // Confirmar: genera el QR una sola vez por cotización (repetir devuelve el mismo cobro).
  app.post<{ Params: { id: string } }>('/cotizaciones/:id/confirmar', async (req, reply) => {
    const { canal } = z.object({ canal: z.enum(CANALES).optional() }).parse(req.body ?? {});
    const r = await negocios.confirmar(req.principal, req.params.id, canal);
    const status = r.repetido ? 200 : r.cobro.estado === 'incierto' ? 202 : 201;
    return reply.status(status).send(r);
  });

  app.get('/operadores', async (req) => {
    soloAdmin(req);
    return { operadores: negocios.listarOperadores() };
  });

  app.post('/operadores', async (req, reply) => {
    soloAdmin(req);
    return reply.status(201).send(negocios.crearOperador(esquemaOperador.parse(req.body ?? {})));
  });

  // Cambia nombre y negocios del operador; su token sigue siendo el mismo (el agente no se reconfigura).
  app.patch<{ Params: { id: string } }>('/operadores/:id', async (req) => {
    soloAdmin(req);
    return negocios.editarOperador(req.params.id, esquemaEditarOperador.parse(req.body ?? {}));
  });

  // Nuevo token para el mismo operador (mismo id, negocios y protección); el anterior deja de servir.
  app.post<{ Params: { id: string } }>('/operadores/:id/token', async (req) => {
    soloAdmin(req);
    return negocios.regenerarToken(req.params.id);
  });

  // Elimina: revoca el token y lo quita de la lista. Sus cobros pasados se conservan en el historial.
  app.delete<{ Params: { id: string } }>('/operadores/:id', async (req) => {
    soloAdmin(req);
    return negocios.eliminarOperador(req.params.id);
  });

  // Páginas a las que pey regresa al cliente tras la liga de pago. No marcan nada como pagado:
  // el pago solo se confirma con el webhook firmado o con la conciliación contra pey.
  const pagina = (titulo: string, texto: string) =>
    `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>${titulo}</title><style>body{font-family:system-ui,sans-serif;background:#F6F4EF;color:#1C1B19;display:grid;place-items:center;` +
    `min-height:100vh;margin:0}main{max-width:26rem;padding:2rem;text-align:center}h1{color:#0E7C5A}</style></head>` +
    `<body><main><h1>${titulo}</h1><p>${texto}</p></main></body></html>`;
  app.get('/pago/listo', async (_req, reply) =>
    reply
      .type('text/html; charset=utf-8')
      .header('Cache-Control', 'no-store')
      .send(pagina('Gracias', 'Recibimos tu regreso desde pey. El negocio verá el pago en cuanto pey lo confirme. Ya puedes cerrar esta página.')),
  );
  app.get('/pago/regreso', async (_req, reply) =>
    reply
      .type('text/html; charset=utf-8')
      .header('Cache-Control', 'no-store')
      .send(pagina('Pago no completado', 'No se hizo ningún cargo desde esta página. Si quieres pagar, vuelve a abrir la liga que te enviaron.')),
  );

  app.post('/webhooks/pey', async (req, reply) => {
    const r = webhooks.procesar(req.rawBody ?? '', req.headers);
    return reply.status(r.status).send(r.body);
  });

  // Estado en tiempo real para la app (Server-Sent Events). ?cobroId= filtra un cobro.
  app.get<{ Querystring: { cobroId?: string } }>('/events', (req, reply) => {
    const filtro = req.query.cobroId;
    const p = req.principal;
    if (p.rol === 'operador' && !filtro) {
      throw new ErrorMostrador(400, 'SOLICITUD_INVALIDA', 'Un operador debe indicar ?cobroId=');
    }
    // 404 si no existe o no es suyo, antes de abrir el stream
    const inicial = filtro ? negocios.exigirCobro(p, cobros.obtener(filtro)) : undefined;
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
      const c = negocios.exigirCobro(req.principal, cobros.obtener(req.params.id));
      if (!c.idPey) throw new ErrorMostrador(409, 'SIN_QR', 'El cobro no tiene QR');
      const monto = req.body?.monto != null ? aCentavos(req.body.monto) : undefined;
      const pago = await proveedor.simularPago(c.idPey, monto);
      return { ok: true, transactionId: pago.transactionId };
    });
  }

  app.addHook('onClose', async () => {
    if (proveedor instanceof MockProvider) proveedor.cerrar();
  });

  return { app, cobros, negocios, proveedor, webhooks };
}
