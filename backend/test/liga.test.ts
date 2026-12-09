import { describe, expect, it } from 'vitest';
import { auth, crearEntorno } from './helpers.js';

function entorno(config: { MAX_COBRO?: string; COBROS_ACTIVOS?: '0' | '1' } = {}) {
  const e = crearEntorno({ config });
  let ligasCreadas = 0;
  const original = e.mock.crearLiga.bind(e.mock);
  e.mock.crearLiga = async (x) => {
    ligasCreadas++;
    return original(x);
  };
  const pedir = async (method: string, url: string, payload?: unknown, headers: Record<string, string> = auth) => {
    const r = await e.app.inject({ method: method as any, url, headers, ...(payload !== undefined ? { payload: payload as any } : {}) });
    let body: any;
    try {
      body = r.json();
    } catch {
      body = r.body;
    }
    return { status: r.statusCode, body, headers: r.headers };
  };
  return { ...e, pedir, ligasCreadas: () => ligasCreadas };
}

async function preparar(config: { MAX_COBRO?: string; COBROS_ACTIVOS?: '0' | '1' } = {}) {
  const t = entorno(config);
  const negocio = (await t.pedir('POST', '/negocios', { nombre: 'Dulce Temporada', destino: { modo: 'principal' } })).body;
  const op = (await t.pedir('POST', '/operadores', { nombre: 'Operador de prueba', negocios: [negocio.id] })).body;
  const h = { authorization: `Bearer ${op.token}` };
  const cotizar = async (monto = '0.01') =>
    (await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, monto, referencia: 'Pedido 12' }, h)).body;
  return { t, negocio, h, cotizar };
}

describe('liga de pago', () => {
  it('el operador confirma por liga: una sola liga por cotización, sin QR', async () => {
    const { t, h, cotizar } = await preparar();
    const c = await cotizar();
    const r1 = await t.pedir('POST', `/cotizaciones/${c.id}/confirmar`, { canal: 'liga' }, h);
    expect(r1.status).toBe(201);
    expect(r1.body.cobro).toMatchObject({ canal: 'liga', qr: null, monto: '0.01', estado: 'pendiente', referencia: 'Pedido 12' });
    expect(r1.body.cobro.liga).toMatch(/^https:\/\//);
    // Vigencia de 24 h en Mostrador (la liga de pey no vence sola).
    expect(Date.parse(r1.body.cobro.expiraEn) - Date.parse(r1.body.cobro.creadoEn)).toBe(24 * 60 * 60 * 1000);
    const r2 = await t.pedir('POST', `/cotizaciones/${c.id}/confirmar`, { canal: 'liga' }, h);
    expect(r2.status).toBe(200);
    expect(r2.body).toMatchObject({ repetido: true, cobro: { id: r1.body.cobro.id } });
    expect(t.ligasCreadas()).toBe(1);
  });

  it('el webhook payment_link.status_updated PAID marca pagado; PROCESSING no; repetido es idempotente', async () => {
    const { t, h, cotizar } = await preparar();
    const c = await cotizar();
    const cobro = (await t.pedir('POST', `/cotizaciones/${c.id}/confirmar`, { canal: 'liga' }, h)).body.cobro;

    await t.mock.enviarFirmado({ type: 'payment_link.status_updated', paymentLinkId: cobro.idPey, status: 'PROCESSING', transactions: [] });
    expect((await t.pedir('GET', `/charges/${cobro.id}`)).body.estado).toBe('pendiente');

    await t.mock.simularPagoLiga(cobro.idPey);
    const pagado = (await t.pedir('GET', `/charges/${cobro.id}`)).body;
    expect(pagado).toMatchObject({ estado: 'pagado', alerta: null });
    expect(pagado.pagos).toHaveLength(1);
    expect(pagado.pagos[0].origen).toBe('webhook');

    // pey reenvía el mismo pago con otro webhook-id: no se duplica.
    const tx = pagado.pagos[0].transactionId;
    await t.mock.enviarFirmado({
      type: 'payment_link.status_updated',
      paymentLinkId: cobro.idPey,
      status: 'PAID',
      clientReferenceId: cobro.id,
      transactions: [{ transactionId: tx, datePaid: 1796790000, amount: 0.01, amountBreakdown: { base: 0.01 } }],
    });
    expect((await t.pedir('GET', `/charges/${cobro.id}`)).body.pagos).toHaveLength(1);
  });

  it('con tarjeta, la comisión del cliente no cuenta: se concilia con el monto base', async () => {
    const { t, h, cotizar } = await preparar();
    const c = await cotizar();
    const cobro = (await t.pedir('POST', `/cotizaciones/${c.id}/confirmar`, { canal: 'liga' }, h)).body.cobro;
    await t.mock.enviarFirmado({
      type: 'payment_link.status_updated',
      paymentLinkId: cobro.idPey,
      status: 'PAID',
      clientReferenceId: cobro.id,
      transactions: [
        { transactionId: '01TARJETA', paymentMethod: 'CARD', datePaid: 1796790000, amount: 1.01, amountBreakdown: { base: 0.01, fee: 1 } },
      ],
    });
    expect((await t.pedir('GET', `/charges/${cobro.id}`)).body).toMatchObject({ estado: 'pagado', alerta: null });
  });

  it('si se pierde el webhook, la conciliación consulta la liga en pey', async () => {
    const { t, h, cotizar } = await preparar();
    const c = await cotizar();
    const cobro = (await t.pedir('POST', `/cotizaciones/${c.id}/confirmar`, { canal: 'liga' }, h)).body.cobro;
    await t.mock.simularPagoLiga(cobro.idPey, { enviarWebhook: false });
    expect((await t.pedir('GET', `/charges/${cobro.id}`)).body.estado).toBe('pendiente');
    expect(await t.cobros.conciliar()).toBe(1);
    const c2 = (await t.pedir('GET', `/charges/${cobro.id}`)).body;
    expect(c2.estado).toBe('pagado');
    expect(c2.pagos[0].origen).toBe('conciliacion');
  });

  it('mismo tope y mismo interruptor que el QR', async () => {
    const tope = await preparar({ MAX_COBRO: '1.00' });
    expect((await tope.t.pedir('POST', '/cotizaciones', { negocioId: tope.negocio.id, monto: '5' }, tope.h)).body.error.codigo).toBe(
      'MONTO_SOBRE_TOPE',
    );
    const pausa = await preparar({ COBROS_ACTIVOS: '0' });
    const c = await pausa.cotizar();
    const r = await pausa.t.pedir('POST', `/cotizaciones/${c.id}/confirmar`, { canal: 'liga' }, pausa.h);
    expect(r.status).toBe(503);
    expect(pausa.t.ligasCreadas()).toBe(0);
  });

  it('un negocio que cobra a otra cuenta no puede usar liga (pey deposita en la principal)', async () => {
    const t = entorno();
    const n = (await t.pedir('POST', '/negocios', { nombre: 'Sucursal', destino: { modo: 'cuenta', bankAccountId: 'CUENTA_X' } })).body;
    const c = (await t.pedir('POST', '/cotizaciones', { negocioId: n.id, monto: '0.01' })).body;
    const r = await t.pedir('POST', `/cotizaciones/${c.id}/confirmar`, { canal: 'liga' });
    expect(r.status).toBe(409);
    expect(r.body.error.codigo).toBe('LIGA_SOLO_CUENTA_PRINCIPAL');
    expect(t.ligasCreadas()).toBe(0);
    expect((await t.pedir('POST', `/cotizaciones/${c.id}/confirmar`, { canal: 'fax' })).status).toBe(400);
  });

  it('las páginas de regreso son públicas, no marcan nada como pagado y no se guardan en caché', async () => {
    const { t, h, cotizar } = await preparar();
    const c = await cotizar();
    const cobro = (await t.pedir('POST', `/cotizaciones/${c.id}/confirmar`, { canal: 'liga' }, h)).body.cobro;
    const listo = await t.app.inject({ method: 'GET', url: '/pago/listo' });
    expect(listo.statusCode).toBe(200);
    expect(listo.headers['content-type']).toContain('text/html');
    expect(listo.headers['cache-control']).toBe('no-store');
    expect((await t.app.inject({ method: 'GET', url: '/pago/regreso' })).statusCode).toBe(200);
    expect((await t.pedir('GET', `/charges/${cobro.id}`)).body.estado).toBe('pendiente');
  });
});
