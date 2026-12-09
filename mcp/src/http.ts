import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { crearClienteBackend, type ClienteBackend } from './backend.js';
import { cargarConfigMcp, validarConfigHttp } from './config.js';
import { crearServidorMcp } from './tools.js';

const hash = (s: string) => createHash('sha256').update(s).digest();

function responder(res: ServerResponse, status: number, cuerpo: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(cuerpo));
}

async function leerJson(req: IncomingMessage): Promise<unknown> {
  const partes: Buffer[] = [];
  let tam = 0;
  for await (const p of req) {
    tam += (p as Buffer).length;
    if (tam > 1024 * 1024) throw new Error('cuerpo demasiado grande');
    partes.push(p as Buffer);
  }
  const texto = Buffer.concat(partes).toString('utf8');
  return texto ? JSON.parse(texto) : undefined;
}

export interface OpcionesHttp {
  /** Peticiones por minuto por token (60 por omisión). */
  limitePorMinuto?: number;
  ahora?: () => number;
}

/** Límite de ventana fija por clave, en memoria (una sola máquina). */
export function crearLimitador(limite: number, ventanaMs = 60_000, ahora: () => number = Date.now) {
  const ventanas = new Map<string, { inicio: number; cuenta: number }>();
  return (clave: string): { ok: true } | { ok: false; reintentarEnS: number } => {
    const t = ahora();
    let v = ventanas.get(clave);
    if (!v || t - v.inicio >= ventanaMs) {
      if (ventanas.size > 1000) ventanas.clear(); // evita crecer sin límite
      v = { inicio: t, cuenta: 0 };
      ventanas.set(clave, v);
    }
    v.cuenta += 1;
    if (v.cuenta <= limite) return { ok: true };
    return { ok: false, reintentarEnS: Math.max(1, Math.ceil((v.inicio + ventanaMs - t) / 1000)) };
  };
}

/**
 * Transporte Streamable HTTP sin estado en POST /mcp, protegido con Bearer token y con un límite de
 * peticiones por minuto por token. Cada petición crea su propio servidor MCP (las herramientas no
 * guardan estado).
 */
export function crearServidorHttp(backend: ClienteBackend, tokenHttp: string, o: OpcionesHttp = {}): Server {
  const esperado = hash(tokenHttp);
  const limitar = crearLimitador(o.limitePorMinuto ?? 60, 60_000, o.ahora);
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/health') return responder(res, 200, { ok: true });
    if (url.pathname !== '/mcp') return responder(res, 404, { error: 'No encontrado' });

    const auth = req.headers.authorization ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!token || !timingSafeEqual(hash(token), esperado)) {
      return responder(res, 401, { jsonrpc: '2.0', error: { code: -32001, message: 'Token inválido' }, id: null });
    }
    // La clave es el hash del token: el token en claro no se guarda.
    const limite = limitar(esperado.toString('hex'));
    if (!limite.ok) {
      res.setHeader('Retry-After', String(limite.reintentarEnS));
      return responder(res, 429, {
        jsonrpc: '2.0',
        error: { code: -32029, message: `Demasiadas peticiones: intenta de nuevo en ${limite.reintentarEnS} s` },
        id: null,
      });
    }
    if (req.method !== 'POST') {
      return responder(res, 405, { jsonrpc: '2.0', error: { code: -32000, message: 'Usa POST (servidor sin sesiones)' }, id: null });
    }

    let cuerpo: unknown;
    try {
      cuerpo = await leerJson(req);
    } catch {
      return responder(res, 400, { jsonrpc: '2.0', error: { code: -32700, message: 'JSON inválido' }, id: null });
    }
    const server = crearServidorMcp(backend);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, cuerpo);
    } catch (e) {
      console.error('[mostrador-mcp] error HTTP:', (e as Error).message);
      if (!res.headersSent) responder(res, 500, { jsonrpc: '2.0', error: { code: -32603, message: 'Error interno' }, id: null });
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let config: ReturnType<typeof cargarConfigMcp>;
  try {
    config = cargarConfigMcp();
    validarConfigHttp(config);
  } catch (e) {
    console.error(`[mostrador-mcp] no arranca: ${(e as Error).message}`);
    process.exit(1);
  }
  const http = crearServidorHttp(crearClienteBackend(config.backendUrl, config.token), config.tokenHttp, {
    limitePorMinuto: config.limitePorMinuto,
  });
  http.listen(config.puertoHttp, config.hostHttp, () => {
    // Sin tokens en el log: solo dirección, backend y límite.
    console.error(
      `[mostrador-mcp] HTTP listo en ${config.hostHttp}:${config.puertoHttp}/mcp; backend ${config.backendUrl}; límite ${config.limitePorMinuto}/min`,
    );
  });
}
