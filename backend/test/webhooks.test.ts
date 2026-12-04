import { afterEach, describe, expect, it } from 'vitest';
import { Webhook } from 'standardwebhooks';
import type { AddressInfo } from 'node:net';
import { auth, crearEntorno } from './helpers.js';

let entorno: ReturnType<typeof crearEntorno>;
afterEach(async () => {
  await entorno?.app.close();
});

function payloadPago(codiQrId: string, extra: Record<string, unknown> = {}) {
  return {
    type: 'codi.qr.payment_received',
    amount: 150.5,
    apiKeyId: '01TEST',
    codiQrId,
    concept: 'Mesa 4',
    datePaid: Math.floor(Date.now() / 1000),
    numRef: '0',
    transactionId: '01TXPRUEBA0000000000000001',
    metadata: { trackingKey: 'RASTREO1' },
    ...extra,
  };
}

describe('webhook de pey', () => {
  it('un webhook firmado válido marca el cobro como pagado', async () => {
    entorno = crearEntorno();
    const a = (await entorno.crearCobro()).body;
    await entorno.mock.simularPago(a.idPey);
    const c = await entorno.obtener(a.id);
    expect(c.estado).toBe('pagado');
    expect(c.pagadoEn).toBeTruthy();
    expect(c.pagos).toHaveLength(1);
    expect(c.pagos[0]).toMatchObject({ monto: '150.50', origen: 'webhook' });
  });

  it('rechaza firma inválida y no toca el cobro', async () => {
    entorno = crearEntorno();
    const a = (await entorno.crearCobro()).body;
    const otro = new Webhook('whsec_' + Buffer.from('otro-secreto-de-32-bytes-xxxxxxx').toString('base64'));
    const cuerpo = JSON.stringify(payloadPago(a.idPey));
    const ahora = new Date();
    const r = await entorno.enviarWebhook({
      cuerpo,
      headers: {
        'content-type': 'application/json',
        'webhook-id': 'msg_falso',
        'webhook-timestamp': String(Math.floor(ahora.getTime() / 1000)),
        'webhook-signature': otro.sign('msg_falso', ahora, cuerpo),
      },
    });
    expect(r.statusCode).toBe(401);
    expect((await entorno.obtener(a.id)).estado).toBe('pendiente');
  });

  it('rechaza un cuerpo alterado aunque la firma sea de un mensaje real', async () => {
    entorno = crearEntorno({ perderWebhooks: true });
    const a = (await entorno.crearCobro()).body;
    await entorno.mock.simularPago(a.idPey);
    const real = entorno.entregas[0]!;
    const alterado = real.cuerpo.replace('150.5', '1.5');
    const r = await entorno.enviarWebhook({ cuerpo: alterado, headers: real.headers });
    expect(r.statusCode).toBe(401);
  });

  it('rechaza replays con timestamp viejo (más de 5 minutos)', async () => {
    entorno = crearEntorno({ perderWebhooks: true });
    const a = (await entorno.crearCobro()).body;
    const hace10min = new Date(Date.now() - 10 * 60 * 1000);
    await entorno.mock.enviarFirmado(payloadPago(a.idPey), 'msg_viejo', hace10min);
    const r = await entorno.enviarWebhook(entorno.entregas[0]!);
    expect(r.statusCode).toBe(401);
    expect((await entorno.obtener(a.id)).estado).toBe('pendiente');
  });

  it('es idempotente por webhook-id: reenviar el mismo evento no duplica', async () => {
    entorno = crearEntorno();
    const a = (await entorno.crearCobro()).body;
    await entorno.mock.simularPago(a.idPey);
    const r = await entorno.enviarWebhook(entorno.entregas[0]!);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ duplicado: true });
    expect((await entorno.obtener(a.id)).pagos).toHaveLength(1);
  });

  it('es idempotente por transactionId aunque cambie el webhook-id', async () => {
    entorno = crearEntorno();
    const a = (await entorno.crearCobro()).body;
    await entorno.mock.enviarFirmado(payloadPago(a.idPey), 'msg_1');
    await entorno.mock.enviarFirmado(payloadPago(a.idPey), 'msg_2');
    const c = await entorno.obtener(a.id);
    expect(c.pagos).toHaveLength(1);
    expect(c.alerta).toBeNull();
    const eventos = entorno.db.prepare('SELECT result FROM webhook_events ORDER BY id').all();
    expect(eventos).toEqual([{ result: 'aplicado' }, { result: 'duplicado' }]);
  });

  it('marca alerta si el QR se paga dos veces', async () => {
    entorno = crearEntorno();
    const a = (await entorno.crearCobro()).body;
    await entorno.mock.simularPago(a.idPey);
    await entorno.mock.simularPago(a.idPey);
    const c = await entorno.obtener(a.id);
    expect(c.estado).toBe('pagado');
    expect(c.alerta).toBe('pago_duplicado');
    expect(c.pagos).toHaveLength(2);
  });

  it('marca alerta si pagan un cobro ya cancelado (pey no permite cancelar el QR)', async () => {
    entorno = crearEntorno();
    const a = (await entorno.crearCobro()).body;
    await entorno.app.inject({ method: 'POST', url: `/charges/${a.id}/cancel`, headers: auth });
    await entorno.mock.simularPago(a.idPey);
    const c = await entorno.obtener(a.id);
    expect(c.estado).toBe('pagado');
    expect(c.alerta).toBe('pago_tras_cancelacion');
  });

  it('marca alerta si el monto pagado es distinto', async () => {
    entorno = crearEntorno();
    const a = (await entorno.crearCobro()).body;
    await entorno.mock.simularPago(a.idPey, 1000);
    expect((await entorno.obtener(a.id)).alerta).toBe('monto_distinto');
  });

  it('acepta (200) un pago de un QR desconocido sin romper', async () => {
    entorno = crearEntorno();
    await entorno.mock.enviarFirmado(payloadPago('qr-ajeno'), 'msg_x');
    const ev = entorno.db.prepare('SELECT result FROM webhook_events').get();
    expect(ev).toEqual({ result: 'cobro_desconocido' });
  });

  it('acepta otros tipos de evento sin acción', async () => {
    entorno = crearEntorno();
    await entorno.mock.enviarFirmado({ type: 'bank.account.updated', bankAccountId: '01X' }, 'msg_b');
    expect(entorno.db.prepare('SELECT type, result FROM webhook_events').get()).toEqual({
      type: 'bank.account.updated',
      result: 'ignorado',
    });
  });

  it('la conciliación recupera un pago cuyo webhook se perdió', async () => {
    entorno = crearEntorno({ perderWebhooks: true });
    const a = (await entorno.crearCobro()).body;
    await entorno.mock.simularPago(a.idPey);
    expect((await entorno.obtener(a.id)).estado).toBe('pendiente');
    expect(await entorno.cobros.conciliar()).toBe(1);
    const c = await entorno.obtener(a.id);
    expect(c.estado).toBe('pagado');
    expect(c.pagos[0].origen).toBe('conciliacion');
    // Si después llega el webhook, no se duplica.
    const r = await entorno.enviarWebhook(entorno.entregas[0]!);
    expect(r.json().resultado).toBe('duplicado');
    expect(await entorno.cobros.conciliar()).toBe(0);
  });
});

describe('SSE /events', () => {
  it('envía el estado actual y luego el cambio a pagado', async () => {
    entorno = crearEntorno();
    const a = (await entorno.crearCobro()).body;
    await entorno.app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = entorno.app.server.address() as AddressInfo;
    const ctrl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/events?cobroId=${a.id}`, { headers: auth, signal: ctrl.signal });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const lector = res.body!.getReader();
    const dec = new TextDecoder();
    let texto = '';
    const leerHasta = async (patron: string) => {
      while (!texto.includes(patron)) {
        const { value, done } = await lector.read();
        if (done) break;
        texto += dec.decode(value);
      }
    };
    await leerHasta('"estado":"pendiente"');
    await entorno.mock.simularPago(a.idPey);
    await leerHasta('"estado":"pagado"');
    expect(texto).toContain('event: cobro');
    ctrl.abort();
  });

  it('requiere token', async () => {
    entorno = crearEntorno();
    const r = await entorno.app.inject({ method: 'GET', url: '/events' });
    expect(r.statusCode).toBe(401);
  });
});
