import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { AddressInfo } from 'node:net';
import { ErrorBackend, type ClienteBackend, type Cobro, type Cotizacion, type Negocio } from '../src/backend.js';
import { crearServidorHttp } from '../src/http.js';
import { crearServidorMcp } from '../src/tools.js';

function cobro(p: Partial<Cobro> = {}): Cobro {
  return {
    id: 'cob_1',
    monto: '160.00',
    moneda: 'MXN',
    concepto: 'Taquilla Teatro: 2 Boleto general',
    referencia: 'cot_1',
    estado: 'pendiente',
    alerta: null,
    proveedor: 'mock',
    qr: '{"TYP":1,"IDC":"abc"}',
    idPey: 'abc',
    error: null,
    creadoEn: '2026-12-05T18:00:00.000Z',
    actualizadoEn: '2026-12-05T18:00:00.000Z',
    expiraEn: '2026-12-05T18:10:00.000Z',
    pagadoEn: null,
    canceladoEn: null,
    negocioId: 'neg_1',
    cotizacionId: 'cot_1',
    pagos: [],
    ...p,
  };
}

const taquilla: Negocio = {
  id: 'neg_1',
  nombre: 'Taquilla Teatro',
  tipo: 'por_cantidad',
  cobro: 'simulado',
  destino: { modo: 'principal', descripcion: 'Cuenta principal del comercio' },
  activo: true,
  productos: [
    { id: 'prd_boleto', nombre: 'Boleto general', precio: '80.00', activo: true },
    { id: 'prd_pay', nombre: 'Pay de queso', precio: '0.01', activo: true, categoria: 'Pays' },
  ],
};

function cotizacion(p: Partial<Cotizacion> = {}): Cotizacion {
  return {
    id: 'cot_1',
    negocioId: 'neg_1',
    negocio: 'Taquilla Teatro',
    lineas: [{ productoId: 'prd_boleto', nombre: 'Boleto general', cantidad: 2, precioUnitario: '80.00', subtotal: '160.00' }],
    total: '160.00',
    moneda: 'MXN',
    concepto: 'Taquilla Teatro: 2 Boleto general',
    cobro: 'simulado',
    venceEn: '2026-12-05T18:10:00.000Z',
    cobroId: null,
    ...p,
  };
}

/** Backend falso que registra las llamadas. */
function backendFalso(opc: { confirmar?: ClienteBackend['confirmar']; cobroModo?: Cotizacion['cobro'] } = {}) {
  const llamadas: { op: string; args: unknown }[] = [];
  const b: ClienteBackend = {
    async listarNegocios() {
      llamadas.push({ op: 'negocios', args: null });
      return [taquilla];
    },
    async cotizar(d) {
      llamadas.push({ op: 'cotizar', args: d });
      if ('monto' in d) {
        if (d.monto === '9999.00') throw new ErrorBackend(422, 'MONTO_SOBRE_TOPE', 'El monto ($9999.00) supera el tope por cobro de $1.00.');
        return cotizacion({
          tipo: 'monto',
          referencia: d.referencia ?? null,
          detalle: d.detalle ?? null,
          total: d.monto,
          lineas: [{ productoId: null, nombre: d.detalle ?? 'Cobro', cantidad: 1, precioUnitario: d.monto, subtotal: d.monto }],
          cobro: opc.cobroModo ?? 'simulado',
        });
      }
      if (d.articulos.some((a) => a.productoId === 'prd_x')) {
        throw new ErrorBackend(404, 'PRODUCTO_NO_ENCONTRADO', 'El producto prd_x no está en el catálogo. Disponibles: Boleto general (prd_boleto).');
      }
      return cotizacion({ cobro: opc.cobroModo ?? 'simulado' });
    },
    confirmar:
      opc.confirmar ??
      (async (id) => {
        llamadas.push({ op: 'confirmar', args: id });
        return { cobro: cobro(), repetido: false };
      }),
    async consultarCobro(id) {
      llamadas.push({ op: 'consultar', args: id });
      if (id === 'cob_x') throw new ErrorBackend(404, 'COBRO_NO_ENCONTRADO', 'No existe el cobro cob_x');
      return cobro({ id, estado: 'pagado', pagadoEn: '2026-12-05T18:01:00.000Z' });
    },
    async listarCobros(f) {
      llamadas.push({ op: 'listar', args: f });
      return [cobro({ estado: 'pagado' }), cobro({ id: 'cob_2', monto: '40.00', estado: 'pagado' }), cobro({ id: 'cob_3' })];
    },
    async resumenDia(f) {
      llamadas.push({ op: 'resumen', args: f });
      const t = (total: string, cobros: number) => ({ total, cobros });
      return {
        fecha: f.fecha ?? '2026-12-09',
        zona: 'America/Mexico_City',
        pagado: t('0.06', 2),
        pendiente: t('0.02', 1),
        porPersona: [{ id: 'opr_1', nombre: 'Operador de prueba', pagado: t('0.06', 2), pendiente: t('0.02', 1) }],
        porNegocio: [{ id: 'neg_1', nombre: 'Taquilla', pagado: t('0.06', 2), pendiente: t('0.02', 1) }],
      };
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
const HERRAMIENTAS = ['cancelar_cobro', 'confirmar_cobro', 'consultar_cobro', 'cotizar', 'listar_cobros', 'listar_negocios', 'resumen_dia'];

describe('herramientas MCP', () => {
  it('expone el flujo cotizar/confirmar; solo cotizar recibe un monto (el que dicta el operador)', async () => {
    const c = await conectar(backendFalso().b);
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(HERRAMIENTAS);
    for (const t of tools) expect(t.description!.length).toBeGreaterThan(60);
    // Solo cotizar recibe monto; confirmar_cobro y el resto no pueden fijar importes.
    for (const t of tools) {
      const props = Object.keys((t.inputSchema as any).properties ?? {});
      if (t.name === 'cotizar') expect(props).toEqual(expect.arrayContaining(['monto', 'referencia', 'detalle', 'articulos']));
      else expect(props).not.toContain('monto');
    }
    const ins = c.getInstructions() ?? '';
    expect(ins).toMatch(/Nunca inventes precios ni montos/);
    expect(ins).toMatch(/pregúntale cuánto es/);
  });

  it('listar_negocios muestra catálogo con ids y modo de cobro', async () => {
    const c = await conectar(backendFalso().b);
    const r: any = await c.callTool({ name: 'listar_negocios', arguments: {} });
    expect(texto(r)).toContain('Boleto general: $80.00 (productoId prd_boleto)');
    expect(texto(r)).toContain('SIMULADO');
    expect(r.structuredContent.negocios[0]).toMatchObject({ id: 'neg_1', cobro: 'simulado' });
    // Deja claro que son los negocios asignados, no todos los del comercio.
    expect(texto(r)).toContain('Negocios donde este agente puede cobrar');
  });

  it('listar_negocios muestra la categoría; los productos sin categoría salen igual', async () => {
    const c = await conectar(backendFalso().b);
    const r: any = await c.callTool({ name: 'listar_negocios', arguments: {} });
    expect(texto(r)).toContain('[Pays] Pay de queso: $0.01 (productoId prd_pay)');
    expect(texto(r)).toContain('  - Boleto general: $80.00');
    expect(r.structuredContent.negocios[0].productos).toEqual([
      { id: 'prd_boleto', nombre: 'Boleto general', precio: '80.00', categoria: null },
      { id: 'prd_pay', nombre: 'Pay de queso', precio: '0.01', categoria: 'Pays' },
    ]);
  });

  it('cotizar pasa productos y cantidades, y pide confirmación antes de cobrar', async () => {
    const { b, llamadas } = backendFalso();
    const c = await conectar(b);
    const r: any = await c.callTool({
      name: 'cotizar',
      arguments: { negocioId: 'neg_1', articulos: [{ productoId: 'prd_boleto', cantidad: 2 }] },
    });
    expect(llamadas.at(-1)).toEqual({ op: 'cotizar', args: { negocioId: 'neg_1', articulos: [{ productoId: 'prd_boleto', cantidad: 2 }] } });
    expect(texto(r)).toContain('2 × Boleto general a $80.00 = $160.00');
    expect(texto(r)).toContain('confirmación explícita');
    expect(r.structuredContent.total).toBe('160.00');
  });

  it('cotizar en un negocio sin cuenta lo marca como solo cotización', async () => {
    const c = await conectar(backendFalso({ cobroModo: 'solo_cotizacion' }).b);
    const r: any = await c.callTool({
      name: 'cotizar',
      arguments: { negocioId: 'neg_1', articulos: [{ productoId: 'prd_boleto', cantidad: 1 }] },
    });
    expect(texto(r)).toContain('SOLO COTIZACIÓN');
    expect(texto(r)).not.toContain('confirmar_cobro con este');
  });

  it.each([[0], [-1], [1.5]])('cotizar rechaza cantidad %j sin llamar al backend', async (cantidad) => {
    const { b, llamadas } = backendFalso();
    const c = await conectar(b);
    const r: any = await c.callTool({ name: 'cotizar', arguments: { negocioId: 'neg_1', articulos: [{ productoId: 'prd_boleto', cantidad }] } });
    expect(r.isError).toBe(true);
    expect(llamadas).toHaveLength(0);
  });

  it('cotizar con un producto inexistente devuelve los disponibles', async () => {
    const c = await conectar(backendFalso().b);
    const r: any = await c.callTool({ name: 'cotizar', arguments: { negocioId: 'neg_1', articulos: [{ productoId: 'prd_x', cantidad: 1 }] } });
    expect(r.isError).toBe(true);
    expect(texto(r)).toContain('Boleto general (prd_boleto)');
  });

  it('cotizar con monto libre pasa monto, referencia y detalle, y pide confirmación', async () => {
    const { b, llamadas } = backendFalso();
    const c = await conectar(b);
    const r: any = await c.callTool({
      name: 'cotizar',
      arguments: { negocioId: 'neg_1', monto: '0.01', referencia: 'Pedido 12', detalle: 'Pastel de chocolate' },
    });
    expect(r.isError).toBeFalsy();
    expect(llamadas.at(-1)).toEqual({
      op: 'cotizar',
      args: { negocioId: 'neg_1', monto: '0.01', referencia: 'Pedido 12', detalle: 'Pastel de chocolate' },
    });
    expect(texto(r)).toContain('Monto dictado por el operador: $0.01 · Pedido 12 · Pastel de chocolate');
    expect(texto(r)).toContain('pídele confirmación explícita');
    expect(r.structuredContent.tipo).toBe('monto');
  });

  it('cotizar sin monto ni artículos pide preguntar el monto; con ambos, error; tope del servidor tal cual', async () => {
    const { b, llamadas } = backendFalso();
    const c = await conectar(b);
    const sin: any = await c.callTool({ name: 'cotizar', arguments: { negocioId: 'neg_1' } });
    expect(sin.isError).toBe(true);
    expect(texto(sin)).toMatch(/FALTA_MONTO.*Pregúntale al operador cuánto/);
    const ambos: any = await c.callTool({
      name: 'cotizar',
      arguments: { negocioId: 'neg_1', monto: '1.00', articulos: [{ productoId: 'prd_boleto', cantidad: 1 }] },
    });
    expect(ambos.isError).toBe(true);
    expect(llamadas.filter((l) => l.op === 'cotizar')).toHaveLength(0);
    const tope: any = await c.callTool({ name: 'cotizar', arguments: { negocioId: 'neg_1', monto: '9999.00' } });
    expect(texto(tope)).toContain('MONTO_SOBRE_TOPE');
    const malo: any = await c.callTool({ name: 'cotizar', arguments: { negocioId: 'neg_1', monto: 'trescientos' } });
    expect(malo.isError).toBe(true);
  });

  it('confirmar_cobro devuelve el cobro y el QR como imagen', async () => {
    const c = await conectar(backendFalso().b);
    const r: any = await c.callTool({ name: 'confirmar_cobro', arguments: { cotizacionId: 'cot_1' } });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({ id: 'cob_1', estado: 'pendiente', monto: '160.00', repetido: false });
    const img = r.content.find((x: any) => x.type === 'image');
    expect(img.mimeType).toBe('image/png');
    expect(Buffer.from(img.data, 'base64').subarray(1, 4).toString()).toBe('PNG');
  });

  it('confirmar_cobro repetido avisa que no se generó otro QR', async () => {
    const c = await conectar(backendFalso({ confirmar: async () => ({ cobro: cobro(), repetido: true }) }).b);
    const r: any = await c.callTool({ name: 'confirmar_cobro', arguments: { cotizacionId: 'cot_1' } });
    expect(texto(r)).toContain('no se generó otro QR');
    expect(r.structuredContent.repetido).toBe(true);
  });

  it('confirmar_cobro incierto: sin QR y con instrucción de no reintentar', async () => {
    const incierto = cobro({ estado: 'incierto', qr: null, idPey: null, error: { codigo: 'PEY_INALCANZABLE', mensaje: '...' } });
    const c = await conectar(backendFalso({ confirmar: async () => ({ cobro: incierto, repetido: false }) }).b);
    const r: any = await c.callTool({ name: 'confirmar_cobro', arguments: { cotizacionId: 'cot_1' } });
    expect(r.isError).toBeFalsy();
    expect(texto(r)).toContain('NO vuelvas a intentarlo');
    expect(r.content.find((x: any) => x.type === 'image')).toBeUndefined();
  });

  it('confirmar_cobro informa errores del backend (p. ej. negocio sin cuenta)', async () => {
    const c = await conectar(
      backendFalso({
        confirmar: async () => {
          throw new ErrorBackend(409, 'NEGOCIO_SOLO_COTIZACION', 'Taquilla no tiene una cuenta de cobro autorizada');
        },
      }).b,
    );
    const r: any = await c.callTool({ name: 'confirmar_cobro', arguments: { cotizacionId: 'cot_1' } });
    expect(r.isError).toBe(true);
    expect(texto(r)).toContain('NEGOCIO_SOLO_COTIZACION');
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

  it('confirmar_cobro con canal liga devuelve la liga y el texto para compartir, sin QR', async () => {
    const pedidos: unknown[] = [];
    const { b } = backendFalso({
      confirmar: async (id, canal) => {
        pedidos.push({ id, canal });
        return {
          cobro: cobro({ canal: 'liga', qr: null, liga: 'https://app.pey.mx/payment-link/01LIGA', referencia: 'Pedido 12', monto: '0.01' }),
          repetido: false,
        };
      },
    });
    const c = await conectar(b);
    const r: any = await c.callTool({ name: 'confirmar_cobro', arguments: { cotizacionId: 'cot_1', canal: 'liga' } });
    expect(pedidos).toEqual([{ id: 'cot_1', canal: 'liga' }]);
    expect(r.content.some((x: any) => x.type === 'image')).toBe(false);
    expect(texto(r)).toContain('https://app.pey.mx/payment-link/01LIGA');
    expect(texto(r)).toContain('tú no envías mensajes');
    expect(r.structuredContent.textoParaCompartir).toContain('$0.01 MXN');
    expect(r.structuredContent.textoParaCompartir).toContain('(Pedido 12)');
  });

  it('resumen_dia muestra lo que suma el servidor y pasa la fecha', async () => {
    const { b, llamadas } = backendFalso();
    const c = await conectar(b);
    const r: any = await c.callTool({ name: 'resumen_dia', arguments: {} });
    expect(texto(r)).toContain('Pagado: $0.06 MXN en 2 cobro(s)');
    expect(texto(r)).toContain('Pendiente: $0.02 MXN en 1 cobro(s)');
    expect(texto(r)).toContain('- Operador de prueba: $0.06');
    expect(r.structuredContent.fecha).toBe('2026-12-09');
    await c.callTool({ name: 'resumen_dia', arguments: { fecha: '2026-12-08' } });
    expect(llamadas.filter((l) => l.op === 'resumen').map((l) => l.args)).toEqual([{}, { fecha: '2026-12-08' }]);
    const malo: any = await c.callTool({ name: 'resumen_dia', arguments: { fecha: 'ayer' } });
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
      expect(json.result.tools).toHaveLength(HERRAMIENTAS.length);
    } finally {
      http.close();
    }
  });
});
