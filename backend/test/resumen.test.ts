import { describe, expect, it } from 'vitest';
import { diaEnMexico, rangoDelDia } from '../src/resumen.js';
import { auth, crearEntorno } from './helpers.js';

function entorno() {
  const e = crearEntorno();
  const pedir = async (method: string, url: string, payload?: unknown, headers: Record<string, string> = auth) => {
    const r = await e.app.inject({ method: method as any, url, headers, ...(payload !== undefined ? { payload: payload as any } : {}) });
    return { status: r.statusCode, body: r.json() };
  };
  return { ...e, pedir };
}

async function preparar() {
  const t = entorno();
  const negocio = (await t.pedir('POST', '/negocios', { nombre: 'Dulce Temporada', giro: 'reposteria', destino: { modo: 'principal' } })).body;
  const ana = (await t.pedir('POST', '/operadores', { nombre: 'Ana', negocios: [negocio.id] })).body;
  const beto = (await t.pedir('POST', '/operadores', { nombre: 'Beto', negocios: [negocio.id] })).body;
  const h = (op: { token: string }) => ({ authorization: `Bearer ${op.token}` });
  /** Cotiza y confirma un monto como el operador dado; si pagar, simula el pago. */
  const cobrar = async (op: { token: string }, monto: string, pagar: boolean) => {
    const c = (await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, monto }, h(op))).body;
    const cobro = (await t.pedir('POST', `/cotizaciones/${c.id}/confirmar`, undefined, h(op))).body.cobro;
    if (pagar) await t.mock.simularPago(cobro.idPey);
    return cobro;
  };
  return { t, negocio, ana, beto, h, cobrar };
}

describe('día en la Ciudad de México', () => {
  it('el día empieza a las 00:00 de CDMX (06:00 UTC), no a medianoche UTC', () => {
    expect(rangoDelDia('2026-12-04')).toEqual({
      desde: Date.UTC(2026, 11, 4, 6, 0, 0),
      hasta: Date.UTC(2026, 11, 5, 6, 0, 0),
    });
    expect(diaEnMexico(Date.UTC(2026, 11, 5, 5, 30))).toBe('2026-12-04'); // 23:30 en CDMX
    expect(diaEnMexico(Date.UTC(2026, 11, 5, 6, 30))).toBe('2026-12-05'); // 00:30 en CDMX
  });
});

describe('GET /resumen', () => {
  it('el dueño ve el total del día, pendientes y quién cobró; calculado en el servidor', async () => {
    const { t, ana, beto, cobrar } = await preparar();
    await cobrar(ana, '0.01', true);
    await cobrar(ana, '0.02', false);
    await cobrar(beto, '0.05', true);
    const directo = (await t.crearCobro({ monto: '0.10', concepto: 'Mostrador' })).body;
    await t.mock.simularPago(directo.idPey);

    const r = await t.pedir('GET', '/resumen');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      fecha: '2026-12-04',
      zona: 'America/Mexico_City',
      pagado: { total: '0.16', cobros: 3 },
      pendiente: { total: '0.02', cobros: 1 },
    });
    expect(r.body.porPersona).toEqual([
      { id: 'admin', nombre: 'Dueño', pagado: { total: '0.10', cobros: 1 }, pendiente: { total: '0.00', cobros: 0 } },
      { id: expect.stringMatching(/^opr_/), nombre: 'Beto', pagado: { total: '0.05', cobros: 1 }, pendiente: { total: '0.00', cobros: 0 } },
      { id: expect.stringMatching(/^opr_/), nombre: 'Ana', pagado: { total: '0.01', cobros: 1 }, pendiente: { total: '0.02', cobros: 1 } },
    ]);
    expect(r.body.porNegocio.map((n: any) => [n.nombre, n.pagado.total])).toEqual([
      ['Cobro directo', '0.10'],
      ['Dulce Temporada', '0.06'],
    ]);
  });

  it('el operador solo ve los cobros que él generó', async () => {
    const { t, ana, beto, h, cobrar } = await preparar();
    await cobrar(ana, '0.01', true);
    await cobrar(ana, '0.02', false);
    await cobrar(beto, '0.05', true);
    const r = await t.pedir('GET', '/resumen', undefined, h(ana));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ pagado: { total: '0.01', cobros: 1 }, pendiente: { total: '0.02', cobros: 1 } });
    expect(r.body.porPersona.map((p: any) => p.nombre)).toEqual(['Ana']);
  });

  it('los cobros cancelados no cuentan y cada día es aparte; fecha inválida da 400', async () => {
    const { t, ana, cobrar } = await preparar();
    const c = await cobrar(ana, '0.03', false);
    await t.pedir('POST', `/charges/${c.id}/cancel`);
    t.reloj.t = Date.UTC(2026, 11, 5, 7, 0); // 01:00 del 5 en CDMX
    await cobrar(ana, '0.04', true);

    const hoy = await t.pedir('GET', '/resumen');
    expect(hoy.body).toMatchObject({ fecha: '2026-12-05', pagado: { total: '0.04', cobros: 1 }, pendiente: { cobros: 0 } });
    const ayer = await t.pedir('GET', '/resumen?fecha=2026-12-04');
    expect(ayer.body).toMatchObject({ pagado: { total: '0.00', cobros: 0 }, pendiente: { total: '0.00', cobros: 0 } });
    expect((await t.pedir('GET', '/resumen?fecha=2026-02-30')).status).toBe(400);
    expect((await t.pedir('GET', '/resumen', undefined, { authorization: 'Bearer malo' })).status).toBe(401);
  });
});
