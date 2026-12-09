import { describe, expect, it } from 'vitest';
import { auth, crearEntorno } from './helpers.js';

type Cfg = { MAX_COBRO?: string; COBROS_ACTIVOS?: '0' | '1' };

function entorno(config: Cfg = {}) {
  const e = crearEntorno({ config });
  let llamadasPey = 0;
  const original = e.mock.crearQr.bind(e.mock);
  e.mock.crearQr = async (x) => {
    llamadasPey++;
    return original(x);
  };
  const pedir = async (method: string, url: string, payload?: unknown, headers: Record<string, string> = auth) => {
    const r = await e.app.inject({ method: method as any, url, headers, ...(payload !== undefined ? { payload: payload as any } : {}) });
    return { status: r.statusCode, body: r.json() };
  };
  return { ...e, pedir, llamadasPey: () => llamadasPey };
}

async function preparar(config: Cfg = {}) {
  const t = entorno(config);
  const negocio = (await t.pedir('POST', '/negocios', { nombre: 'Repostería', destino: { modo: 'principal' } })).body;
  const otro = (await t.pedir('POST', '/negocios', { nombre: 'Otro giro', destino: { modo: 'principal' } })).body;
  const op = (await t.pedir('POST', '/operadores', { nombre: 'Operador de prueba', negocios: [negocio.id] })).body;
  return { t, negocio, otro, h: { authorization: `Bearer ${op.token}` } };
}

describe('cobro con monto libre', () => {
  it('el operador cotiza un monto en su negocio, confirma una vez y la confirmación es idempotente', async () => {
    const { t, negocio, h } = await preparar();
    const c = await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, monto: '0.01', referencia: 'Pedido 12', detalle: 'Pastel de 3 leches' }, h);
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({
      tipo: 'monto',
      total: '0.01',
      referencia: 'Pedido 12',
      detalle: 'Pastel de 3 leches',
      concepto: 'Repostería: Pastel de 3 leches',
      lineas: [{ productoId: null, nombre: 'Pastel de 3 leches', cantidad: 1, precioUnitario: '0.01', subtotal: '0.01' }],
    });
    expect(t.llamadasPey()).toBe(0); // cotizar no llama a pey

    const r1 = await t.pedir('POST', `/cotizaciones/${c.body.id}/confirmar`, undefined, h);
    expect(r1.status).toBe(201);
    expect(r1.body.cobro).toMatchObject({ monto: '0.01', referencia: 'Pedido 12', negocioId: negocio.id, estado: 'pendiente' });
    const r2 = await t.pedir('POST', `/cotizaciones/${c.body.id}/confirmar`, undefined, h);
    expect(r2.status).toBe(200);
    expect(r2.body).toMatchObject({ repetido: true, cobro: { id: r1.body.cobro.id } });
    expect(t.llamadasPey()).toBe(1);
  });

  it('solo el monto es obligatorio; sin referencia el cobro usa el id de la cotización', async () => {
    const { t, negocio, h } = await preparar();
    const c = await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, monto: 25 }, h);
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ tipo: 'monto', total: '25.00', referencia: null, detalle: null, concepto: 'Repostería: Cobro' });
    const r = await t.pedir('POST', `/cotizaciones/${c.body.id}/confirmar`, undefined, h);
    expect(r.body.cobro.referencia).toBe(c.body.id);
  });

  it('valida la forma: monto o artículos, no ambos ni ninguno; montos inválidos', async () => {
    const { t, negocio, h } = await preparar();
    expect((await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id }, h)).status).toBe(400);
    expect((await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, monto: '1', articulos: [{ productoId: 'x', cantidad: 1 }] }, h)).status).toBe(400);
    for (const monto of ['0', '-5', '1.001', 'abc', '1e3']) {
      const r = await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, monto }, h);
      expect(r.status, monto).toBe(400);
      expect(r.body.error.codigo).toBe('MONTO_INVALIDO');
    }
  });

  it('el operador no puede cobrar monto libre en negocios ajenos', async () => {
    const { t, otro, h } = await preparar();
    const r = await t.pedir('POST', '/cotizaciones', { negocioId: otro.id, monto: '0.01' }, h);
    expect(r.status).toBe(404);
  });

  it('negocio sin cuenta autorizada: el monto libre solo cotiza', async () => {
    const { t } = await preparar();
    const sin = (await t.pedir('POST', '/negocios', { nombre: 'Sin cuenta' })).body;
    const c = await t.pedir('POST', '/cotizaciones', { negocioId: sin.id, monto: '0.01' });
    expect(c.body.cobro).toBe('solo_cotizacion');
    expect((await t.pedir('POST', `/cotizaciones/${c.body.id}/confirmar`)).body.error.codigo).toBe('NEGOCIO_SOLO_COTIZACION');
  });
});

describe('tope por cobro (MAX_COBRO)', () => {
  it('aplica a monto libre, catálogo y POST /charges, y /yo lo informa', async () => {
    const { t, negocio, h } = await preparar({ MAX_COBRO: '1.00' });
    expect((await t.pedir('GET', '/yo', undefined, h)).body.limites).toEqual({ maxCobro: '1.00', cobrosActivos: true });

    const libre = await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, monto: '1.01' }, h);
    expect(libre.status).toBe(422);
    expect(libre.body.error.codigo).toBe('MONTO_SOBRE_TOPE');
    expect((await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, monto: '1.00' }, h)).status).toBe(201);

    // Catálogo: no se puede dar de alta un precio por encima del tope…
    const caro = await t.pedir('PUT', `/negocios/${negocio.id}/productos`, { productos: [{ nombre: 'Pastel', precio: '350' }] });
    expect(caro.status).toBe(422);
    // …y un total de catálogo que lo pase tampoco se cotiza.
    const ok = await t.pedir('PUT', `/negocios/${negocio.id}/productos`, { productos: [{ nombre: 'Galleta', precio: '0.60' }] });
    const galleta = ok.body.productos[0].id;
    const dos = await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, articulos: [{ productoId: galleta, cantidad: 2 }] }, h);
    expect(dos.body.error.codigo).toBe('MONTO_SOBRE_TOPE');

    const directo = await t.crearCobro({ monto: '5.00', concepto: 'Mesa 1' });
    expect(directo.status).toBe(422);
    expect((await t.crearCobro({ monto: '0.50', concepto: 'Mesa 1' })).status).toBe(201);
    expect(t.llamadasPey()).toBe(1);
  });
});

describe('interruptor COBROS_ACTIVOS=0', () => {
  it('bloquea cobros nuevos por cualquier camino, pero no consultas ni pagos en curso', async () => {
    // Un cobro creado con cobros activos y pagado después de pausar sigue aplicándose.
    const activo = entorno();
    const enCurso = await activo.crearCobro({ monto: '0.01', concepto: 'antes de pausar' });
    expect(enCurso.status).toBe(201);

    const { t, negocio, h } = await preparar({ COBROS_ACTIVOS: '0' });
    expect((await t.pedir('GET', '/yo', undefined, h)).body.limites.cobrosActivos).toBe(false);
    const directo = await t.crearCobro({ monto: '0.01', concepto: 'x' });
    expect(directo.status).toBe(503);
    expect(directo.body.error.codigo).toBe('COBROS_PAUSADOS');

    // Cotizar sí funciona (no cobra); confirmar no genera QR y la cotización queda libre.
    const c = await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, monto: '0.01' }, h);
    expect(c.status).toBe(201);
    const r = await t.pedir('POST', `/cotizaciones/${c.body.id}/confirmar`, undefined, h);
    expect(r.status).toBe(503);
    expect((await t.pedir('GET', `/cotizaciones/${c.body.id}`, undefined, h)).body.cobroId).toBeNull();
    expect(t.llamadasPey()).toBe(0);
    expect((await t.pedir('GET', '/charges', undefined, h)).status).toBe(200);
    expect((await t.pedir('GET', '/health')).status).toBe(200);
  });

  it('los webhooks se procesan con cobros pausados', async () => {
    // Mismo servicio: se crea el cobro, se "pausa" y llega el pago.
    const t = entorno();
    const cobro = (await t.crearCobro({ monto: '0.01', concepto: 'x' })).body;
    (t.cobros as any).opciones.cobrosActivos = false;
    await t.mock.simularPago(cobro.idPey);
    expect((await t.pedir('GET', `/charges/${cobro.id}`)).body.estado).toBe('pagado');
  });
});
