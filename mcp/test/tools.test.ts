import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { AddressInfo } from 'node:net';
import { ErrorBackend, type ClienteBackend, type Cobro } from '../src/backend.js';
import { crearServidorHttp } from '../src/http.js';
import { esquemaMonto } from '../src/monto.js';
import { crearServidorMcp } from '../src/tools.js';

function cobro(p: Partial<Cobro> = {}): Cobro {
  return {
    id: 'cob_1',
    monto: '150.50',
    moneda: 'MXN',
    concepto: 'Mesa 4',
    referencia: null,
    estado: 'pendiente',
    alerta: null,
    proveedor: 'mock',
    qr: '{"TYP":1,"IDC":"abc"}',
    idPey: 'abc',
    error: null,
    creadoEn: '2026-12-04T18:00:00.000Z',
    actualizadoEn: '2026-12-04T18:00:00.000Z',
    expiraEn: '2026-12-04T18:10:00.000Z',
    pagadoEn: null,
    canceladoEn: null,
    pagos: [],
    ...p,
  };
}

/** Backend falso que registra las llamadas. */
function backendFalso() {
  const llamadas: { op: string; args: unknown }[] = [];
  const b: ClienteBackend = {
    async crearCobro(d) {
      llamadas.push({ op: 'crear', args: d });
      return cobro({ monto: d.monto, concepto: d.concepto, referencia: d.referencia ?? null });
    },
    async consultarCobro(id) {
      llamadas.push({ op: 'consultar', args: id });
      if (id === 'cob_x') throw new ErrorBackend(404, 'COBRO_NO_ENCONTRADO', 'No existe el cobro cob_x');
      return cobro({ id, estado: 'pagado', pagadoEn: '2026-12-04T18:01:00.000Z' });
    },
    async listarCobros(f) {
      llamadas.push({ op: 'listar', args: f });
      return [cobro({ estado: 'pagado' }), cobro({ id: 'cob_2', monto: '49.50', estado: 'pagado' }), cobro({ id: 'cob_3' })];
    },
    async cancelarCobro(id) {
      llamadas.push({ op: 'cancelar', args: id });
      if (id === 'cob_pagado') throw new ErrorBackend(409, 'COBRO_YA_PAGADO', 'El cobro ya fue pagado; no se puede cancelar.');
      return cobro({ id, estado: 'cancelado' });
    },
  };
  return { b, llamadas };
}

let cliente: Client | undefined;
afterEach(async () => {
  await cliente?.close();
  cliente = undefined;
});

async function conectar(backend: ClienteBackend) {
  const server = crearServidorMcp(backend);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  cliente = new Client({ name: 'prueba', version: '1.0.0' });
  await cliente.connect(ct);
  return cliente;
}

const texto = (r: any) => r.content.find((c: any) => c.type === 'text')?.text as string;

describe('esquemaMonto', () => {
  it.each([
    ['150', '150.00'],
    ['150.5', '150.50'],
    [150.5, '150.50'],
    ['0.01', '0.01'],
  ])('normaliza %j a %s', (e, s) => {
    expect(esquemaMonto.parse(e)).toBe(s);
  });

  it.each([[0], ['0'], [-1], ['-1'], ['1.001'], [1.005], ['abc'], ['1e2'], ['1000000.01'], [null]])('rechaza %j', (e) => {
    expect(esquemaMonto.safeParse(e).success).toBe(false);
  });
});

describe('herramientas MCP', () => {
  it('expone las 4 herramientas con descripción en español', async () => {
    const c = await conectar(backendFalso().b);
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['cancelar_cobro', 'consultar_cobro', 'crear_cobro', 'listar_cobros']);
    for (const t of tools) expect(t.description!.length).toBeGreaterThan(60);
  });

  it('crear_cobro normaliza el monto, devuelve id, estado y QR como imagen', async () => {
    const { b, llamadas } = backendFalso();
    const c = await conectar(b);
    const r: any = await c.callTool({ name: 'crear_cobro', arguments: { monto: 150.5, concepto: 'Mesa 4', referencia: '4' } });
    expect(r.isError).toBeFalsy();
    expect(llamadas[0]).toEqual({ op: 'crear', args: { monto: '150.50', concepto: 'Mesa 4', referencia: '4' } });
    expect(r.structuredContent).toMatchObject({ id: 'cob_1', estado: 'pendiente', monto: '150.50', qr: expect.any(String) });
    const img = r.content.find((x: any) => x.type === 'image');
    expect(img.mimeType).toBe('image/png');
    expect(Buffer.from(img.data, 'base64').subarray(1, 4).toString()).toBe('PNG');
  });

  it.each([[0], [-5], ['12.345'], ['gratis']])('crear_cobro rechaza monto %j sin llamar al backend', async (monto) => {
    const { b, llamadas } = backendFalso();
    const c = await conectar(b);
    const r: any = await c.callTool({ name: 'crear_cobro', arguments: { monto, concepto: 'X' } });
    expect(r.isError).toBe(true);
    expect(llamadas).toHaveLength(0);
  });

  it('consultar_cobro informa el estado y los errores del backend', async () => {
    const c = await conectar(backendFalso().b);
    const r: any = await c.callTool({ name: 'consultar_cobro', arguments: { id: 'cob_1' } });
    expect(texto(r)).toContain('PAGADO');
    const e: any = await c.callTool({ name: 'consultar_cobro', arguments: { id: 'cob_x' } });
    expect(e.isError).toBe(true);
    expect(texto(e)).toContain('COBRO_NO_ENCONTRADO');
  });

  it('listar_cobros pasa filtros y suma lo pagado sin floats', async () => {
    const { b, llamadas } = backendFalso();
    const c = await conectar(b);
    const r: any = await c.callTool({ name: 'listar_cobros', arguments: { estado: 'pagado', limite: 5 } });
    expect(llamadas[0]).toEqual({ op: 'listar', args: { estado: 'pagado', limite: 5 } });
    expect(r.structuredContent.totalPagado).toBe('200.00');
    const malo: any = await c.callTool({ name: 'listar_cobros', arguments: { estado: 'raro' } });
    expect(malo.isError).toBe(true);
  });

  it('cancelar_cobro cancela y explica cuando no se puede', async () => {
    const c = await conectar(backendFalso().b);
    const r: any = await c.callTool({ name: 'cancelar_cobro', arguments: { id: 'cob_1' } });
    expect(r.structuredContent.estado).toBe('cancelado');
    const e: any = await c.callTool({ name: 'cancelar_cobro', arguments: { id: 'cob_pagado' } });
    expect(e.isError).toBe(true);
    expect(texto(e)).toContain('ya fue pagado');
  });
});

describe('transporte HTTP', () => {
  it('exige token y responde tools/list', async () => {
    const http = crearServidorHttp(backendFalso().b, 'token-http-de-pruebas-123');
    await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
    const { port } = http.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}/mcp`;
    const cuerpo = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    try {
      const sin = await fetch(url, { method: 'POST', headers, body: cuerpo });
      expect(sin.status).toBe(401);
      const con = await fetch(url, {
        method: 'POST',
        headers: { ...headers, authorization: 'Bearer token-http-de-pruebas-123' },
        body: cuerpo,
      });
      expect(con.status).toBe(200);
      const json: any = await con.json();
      expect(json.result.tools).toHaveLength(4);
    } finally {
      http.close();
    }
  });
});
