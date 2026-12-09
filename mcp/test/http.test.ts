import { describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { ClienteBackend } from '../src/backend.js';
import { cargarConfigMcp, validarConfigHttp } from '../src/config.js';
import { crearLimitador, crearServidorHttp, type OpcionesHttp } from '../src/http.js';

const TOKEN_BACKEND = 'op_' + 'b'.repeat(48);
const TOKEN_HTTP = 'h'.repeat(64);

/** Estas pruebas no llegan a las herramientas: basta un backend vacío. */
const backendVacio = {} as ClienteBackend;

async function conServidor(o: OpcionesHttp, prueba: (base: string) => Promise<void>) {
  const http = crearServidorHttp(backendVacio, TOKEN_HTTP, o);
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  const { port } = http.address() as AddressInfo;
  try {
    await prueba(`http://127.0.0.1:${port}`);
  } finally {
    http.close();
  }
}

const ping = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: {} });
const cabeceras = (token?: string) => ({
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
  ...(token ? { authorization: `Bearer ${token}` } : {}),
});

describe('transporte HTTP publicado', () => {
  it('/health responde sin token', async () => {
    await conServidor({}, async (base) => {
      const r = await fetch(`${base}/health`);
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ ok: true });
    });
  });

  it('401 sin token y con token incorrecto; 405 con GET y token correcto', async () => {
    await conServidor({}, async (base) => {
      expect((await fetch(`${base}/mcp`, { method: 'POST', headers: cabeceras(), body: ping })).status).toBe(401);
      expect((await fetch(`${base}/mcp`, { method: 'POST', headers: cabeceras('x'.repeat(64)), body: ping })).status).toBe(401);
      expect((await fetch(`${base}/mcp`, { method: 'GET', headers: cabeceras(TOKEN_HTTP) })).status).toBe(405);
      const ok = await fetch(`${base}/mcp`, { method: 'POST', headers: cabeceras(TOKEN_HTTP), body: ping });
      expect(ok.status).toBe(200);
    });
  });

  it('429 al pasar el límite por minuto, con Retry-After, y se libera en la siguiente ventana', async () => {
    let t = 1_000_000;
    await conServidor({ limitePorMinuto: 3, ahora: () => t }, async (base) => {
      const pedir = () => fetch(`${base}/mcp`, { method: 'POST', headers: cabeceras(TOKEN_HTTP), body: ping });
      for (let i = 0; i < 3; i++) expect((await pedir()).status).toBe(200);
      const r = await pedir();
      expect(r.status).toBe(429);
      expect(r.headers.get('retry-after')).toBe('60');
      // Los intentos sin token válido no gastan el cupo del token: siguen dando 401.
      expect((await fetch(`${base}/mcp`, { method: 'POST', headers: cabeceras(), body: ping })).status).toBe(401);
      t += 60_000;
      expect((await pedir()).status).toBe(200);
    });
  });

  it('el limitador cuenta por clave', () => {
    const limitar = crearLimitador(1, 60_000, () => 0);
    expect(limitar('a').ok).toBe(true);
    expect(limitar('b').ok).toBe(true);
    expect(limitar('a')).toEqual({ ok: false, reintentarEnS: 60 });
  });
});

describe('configuración del transporte HTTP', () => {
  const base = { MOSTRADOR_TOKEN: TOKEN_BACKEND, MOSTRADOR_URL: 'https://mostrador.fly.dev' };

  it('puerto: MCP_PORT, luego PORT, luego 8787; escucha en 0.0.0.0', () => {
    expect(cargarConfigMcp({ ...base }).puertoHttp).toBe(8787);
    expect(cargarConfigMcp({ ...base, PORT: '9000' }).puertoHttp).toBe(9000);
    expect(cargarConfigMcp({ ...base, PORT: '9000', MCP_PORT: '8788' }).puertoHttp).toBe(8788);
    expect(cargarConfigMcp({ ...base }).hostHttp).toBe('0.0.0.0');
    expect(cargarConfigMcp({ ...base }).limitePorMinuto).toBe(60);
  });

  it('en desarrollo, sin MCP_HTTP_TOKEN usa MOSTRADOR_TOKEN (uso local)', () => {
    const c = cargarConfigMcp({ ...base });
    expect(c.tokenHttp).toBe(TOKEN_BACKEND);
    expect(() => validarConfigHttp(c, { ...base })).not.toThrow();
  });

  it('en producción exige MCP_HTTP_TOKEN propio, largo y distinto de MOSTRADOR_TOKEN', () => {
    const prod = { ...base, NODE_ENV: 'production' };
    expect(() => validarConfigHttp(cargarConfigMcp(prod), prod)).toThrow(/falta MCP_HTTP_TOKEN/);

    const igual = { ...prod, MCP_HTTP_TOKEN: TOKEN_BACKEND };
    expect(() => validarConfigHttp(cargarConfigMcp(igual), igual)).toThrow(/no puede ser igual/);

    const corto = { ...prod, MCP_HTTP_TOKEN: 'corto-pero-de-16+' };
    expect(() => validarConfigHttp(cargarConfigMcp(corto), corto)).toThrow(/demasiado corto/);

    const bien = { ...prod, MCP_HTTP_TOKEN: TOKEN_HTTP };
    const c = cargarConfigMcp(bien);
    expect(() => validarConfigHttp(c, bien)).not.toThrow();
    expect(c.tokenHttp).toBe(TOKEN_HTTP);
  });
});
