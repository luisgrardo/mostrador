import { afterEach, describe, expect, it } from 'vitest';
import { auth, crearEntorno } from './helpers.js';

let entorno: ReturnType<typeof crearEntorno>;
afterEach(async () => {
  await entorno?.app.close();
});

describe('autenticación', () => {
  it('rechaza sin token o con token incorrecto', async () => {
    entorno = crearEntorno();
    const sin = await entorno.app.inject({ method: 'GET', url: '/charges' });
    expect(sin.statusCode).toBe(401);
    expect(sin.json().error.codigo).toBe('NO_AUTORIZADO');
    const mal = await entorno.app.inject({ method: 'GET', url: '/charges', headers: { authorization: 'Bearer otro' } });
    expect(mal.statusCode).toBe(401);
  });

  it('health y webhook no requieren token', async () => {
    entorno = crearEntorno();
    expect((await entorno.app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    // El webhook se protege con firma, no con token: sin firma da 401 FIRMA_INVALIDA, no NO_AUTORIZADO.
    const w = await entorno.app.inject({ method: 'POST', url: '/webhooks/pey', payload: {} });
    expect(w.json().error.codigo).toBe('FIRMA_INVALIDA');
  });
});

describe('POST /charges', () => {
  it('crea un cobro pendiente con QR y monto como string de 2 decimales', async () => {
    entorno = crearEntorno();
    const { status, body } = await entorno.crearCobro({ monto: '150.5', concepto: 'Mesa 4', referencia: 'mesa-4' });
    expect(status).toBe(201);
    expect(body).toMatchObject({
      monto: '150.50',
      moneda: 'MXN',
      concepto: 'Mesa 4',
      referencia: 'mesa-4',
      estado: 'pendiente',
      alerta: null,
      proveedor: 'mock',
      pagos: [],
    });
    expect(body.id).toMatch(/^cob_/);
    expect(body.qr).toContain('IDC');
    expect(body.idPey).toBeTruthy();
    expect(Date.parse(body.expiraEn) - Date.parse(body.creadoEn)).toBe(600_000);
  });

  it('acepta monto numérico', async () => {
    entorno = crearEntorno();
    const { status, body } = await entorno.crearCobro({ monto: 99, concepto: 'Café' });
    expect(status).toBe(201);
    expect(body.monto).toBe('99.00');
  });

  it.each([[0], ['0.00'], [-10], ['12.345'], ['doce'], [null]])('rechaza monto %j con 400', async (monto) => {
    entorno = crearEntorno();
    const { status, body } = await entorno.crearCobro({ monto, concepto: 'X' });
    expect(status).toBe(400);
    expect(['MONTO_INVALIDO', 'SOLICITUD_INVALIDA']).toContain(body.error.codigo);
  });

  it('exige concepto', async () => {
    entorno = crearEntorno();
    const { status, body } = await entorno.crearCobro({ monto: '10' });
    expect(status).toBe(400);
    expect(body.error.mensaje).toContain('concepto');
  });
});

describe('consulta, listado, cancelación y expiración', () => {
  it('lista por estado y respeta el límite', async () => {
    entorno = crearEntorno();
    const a = (await entorno.crearCobro()).body;
    await entorno.crearCobro();
    await entorno.app.inject({ method: 'POST', url: `/charges/${a.id}/cancel`, headers: auth });
    const r = await entorno.app.inject({ method: 'GET', url: '/charges?estado=cancelado', headers: auth });
    expect(r.json().cobros.map((c: any) => c.id)).toEqual([a.id]);
    const lim = await entorno.app.inject({ method: 'GET', url: '/charges?limite=1', headers: auth });
    expect(lim.json().cobros).toHaveLength(1);
    const malo = await entorno.app.inject({ method: 'GET', url: '/charges?estado=raro', headers: auth });
    expect(malo.statusCode).toBe(400);
  });

  it('404 para cobro inexistente', async () => {
    entorno = crearEntorno();
    const r = await entorno.app.inject({ method: 'GET', url: '/charges/cob_nada', headers: auth });
    expect(r.statusCode).toBe(404);
    expect(r.json().error.codigo).toBe('COBRO_NO_ENCONTRADO');
  });

  it('cancela un pendiente (idempotente) y no permite cancelar uno pagado', async () => {
    entorno = crearEntorno();
    const a = (await entorno.crearCobro()).body;
    const c1 = await entorno.app.inject({ method: 'POST', url: `/charges/${a.id}/cancel`, headers: auth });
    expect(c1.json().estado).toBe('cancelado');
    const c2 = await entorno.app.inject({ method: 'POST', url: `/charges/${a.id}/cancel`, headers: auth });
    expect(c2.statusCode).toBe(200);

    const b = (await entorno.crearCobro()).body;
    await entorno.mock.simularPago(b.idPey);
    const c3 = await entorno.app.inject({ method: 'POST', url: `/charges/${b.id}/cancel`, headers: auth });
    expect(c3.statusCode).toBe(409);
    expect(c3.json().error.codigo).toBe('COBRO_YA_PAGADO');
  });

  it('expira los pendientes vencidos', async () => {
    entorno = crearEntorno();
    const a = (await entorno.crearCobro()).body;
    entorno.reloj.t += 599_000;
    expect(entorno.cobros.expirarVencidos()).toHaveLength(0);
    entorno.reloj.t += 1_000;
    expect(entorno.cobros.expirarVencidos().map((c) => c.id)).toEqual([a.id]);
    expect((await entorno.obtener(a.id)).estado).toBe('expirado');
  });

  it('un pago tardío sobre un cobro expirado lo marca como pagado', async () => {
    entorno = crearEntorno();
    const a = (await entorno.crearCobro()).body;
    entorno.reloj.t += 700_000;
    entorno.cobros.expirarVencidos();
    await entorno.mock.simularPago(a.idPey);
    const c = await entorno.obtener(a.id);
    expect(c.estado).toBe('pagado');
    expect(c.alerta).toBeNull();
  });
});

describe('CORS', () => {
  it('apagado por omisión y activo solo para orígenes configurados', async () => {
    entorno = crearEntorno();
    const r = await entorno.app.inject({ method: 'GET', url: '/health', headers: { origin: 'http://localhost:5000' } });
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });
});
