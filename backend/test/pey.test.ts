import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorMostrador } from '../src/errors.js';
import { PeyClient, PeyProvider } from '../src/pey/client.js';
import { crearEntorno } from './helpers.js';

const API_KEY = 'pey_live_SECRETO_que_no_debe_aparecer';

function respuesta(status: number, cuerpo: unknown) {
  return new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } });
}

function proveedorCon(fetchImpl: typeof fetch, logs: unknown[] = []) {
  const logger = { info: (o: object) => logs.push(o), warn: (o: object) => logs.push(o) };
  return new PeyProvider(new PeyClient({ apiKey: API_KEY, baseUrl: 'https://api.pey.mx', fetchImpl, logger }), '01BANK');
}

const errorPey = (type: string, message: string) => ({ error: { type, message, requestId: 'req-123' } });

describe('PeyProvider (fetch simulado, según openapi.json 2026-10-20)', () => {
  it('crea el QR con el cuerpo esperado y Bearer', async () => {
    const fetchImpl = vi.fn(async () => respuesta(201, { id: 'AB12CD34EF', qrString: '{"IDC":"AB12CD34EF"}' }));
    const logs: unknown[] = [];
    const p = proveedorCon(fetchImpl as unknown as typeof fetch, logs);
    const qr = await p.crearQr({
      amountCents: 15050,
      concept: 'Mesa 4 - una cuenta con un concepto muy largo que excede',
      expirationSeconds: 600,
      numRef: '4',
      metadata: { mostradorCobroId: 'cob_1' },
    });
    expect(qr).toMatchObject({ providerRef: 'AB12CD34EF', qrString: '{"IDC":"AB12CD34EF"}' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe('https://api.pey.mx/codi/qr');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${API_KEY}`);
    const body = JSON.parse(String(init.body));
    expect(body).toEqual({
      amount: 150.5,
      concept: 'Mesa 4 - una cuenta con un concepto muy',
      expiration: 600,
      numRef: '4',
      bankAccountId: '01BANK',
      metadata: { mostradorCobroId: 'cob_1' },
    });
    expect(body.concept.length).toBeLessThanOrEqual(40);
    expect(JSON.stringify(logs)).not.toContain(API_KEY);
  });

  it.each([
    ['INVALID_STATE', 'API key does not have CoDi enabled', 422, 'CODI_NO_HABILITADO'],
    ['PEY_CONSISTENCY_ERROR', 'Missing bankAccountId in API key', 422, 'SIN_CUENTA_CODI'],
    ['BANK_ACCOUNT_NOT_FOUND', 'Bank Account not found', 422, 'CUENTA_BANCARIA_NO_ENCONTRADA'],
    ['INVALID_AMOUNT', 'Amount must be greater than 0', 400, 'MONTO_INVALIDO'],
    ['CALL_LIMIT_REACHED', 'API call limit reached for the current period', 429, 'LIMITE_PEY'],
    ['SERVICE_UNAVAILABLE', 'maintenance', 503, 'PEY_NO_DISPONIBLE'],
  ])('mapea %s a un error claro', async (type, message, status, codigo) => {
    const http = type === 'CALL_LIMIT_REACHED' ? 429 : type === 'SERVICE_UNAVAILABLE' ? 503 : 400;
    const p = proveedorCon((async () => respuesta(http, errorPey(type, message))) as unknown as typeof fetch);
    const err = await p
      .crearQr({ amountCents: 100, concept: 'x', expirationSeconds: 600, metadata: {} })
      .catch((e: unknown) => e as ErrorMostrador) as ErrorMostrador;
    expect(err).toBeInstanceOf(ErrorMostrador);
    expect(err).toMatchObject({ status, codigo, requestId: 'req-123' });
    expect(err.message).not.toContain(API_KEY);
  });

  it('API key rechazada (401) da un mensaje claro', async () => {
    const p = proveedorCon((async () => respuesta(401, { message: 'Unauthorized' })) as unknown as typeof fetch);
    const err = await p.crearQr({ amountCents: 100, concept: 'x', expirationSeconds: 600, metadata: {} }).catch((e) => e);
    expect(err.codigo).toBe('API_KEY_INVALIDA');
  });

  it('falla de red da PEY_INALCANZABLE', async () => {
    const p = proveedorCon((async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch);
    const err = await p.crearQr({ amountCents: 100, concept: 'x', expirationSeconds: 600, metadata: {} }).catch((e) => e);
    expect(err.codigo).toBe('PEY_INALCANZABLE');
  });

  it('lee y pagina los pagos de un QR', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        respuesta(200, {
          items: [{ id: 'TX1', status: 'PAID', amount: 102.5, amountBreakdown: { base: 100, fee: 2.5 }, datePaid: 1704067260, metadata: { trackingKey: 'K1' } }],
          nextToken: 'abc',
        }),
      )
      .mockResolvedValueOnce(respuesta(200, { items: [{ id: 'TX2', status: 'PENDING', amount: 100 }], nextToken: null }));
    const pagos = await proveedorCon(fetchImpl as unknown as typeof fetch).pagosDeQr('AB12');
    expect(pagos).toEqual([
      { transactionId: 'TX1', status: 'PAID', amountCents: 10000, paidAt: 1704067260000, trackingKey: 'K1' },
      { transactionId: 'TX2', status: 'PENDING', amountCents: 10000, paidAt: undefined, trackingKey: undefined },
    ]);
    expect(String(fetchImpl.mock.calls[1]![0])).toBe('https://api.pey.mx/transaction/codi/qr/AB12?nextToken=abc');
  });
});

describe('POST /charges con error de pey', () => {
  let entorno: ReturnType<typeof crearEntorno>;
  afterEach(async () => {
    await entorno?.app.close();
  });

  it('devuelve el error claro y deja el cobro en estado error', async () => {
    const p = proveedorCon((async () => respuesta(400, errorPey('INVALID_STATE', 'API key does not have CoDi enabled'))) as unknown as typeof fetch);
    entorno = crearEntorno({ proveedor: p });
    const { status, body } = await entorno.crearCobro();
    expect(status).toBe(422);
    expect(body.error).toMatchObject({ codigo: 'CODI_NO_HABILITADO', requestIdPey: 'req-123' });
    expect(body.cobro.estado).toBe('error');
    expect((await entorno.obtener(body.cobro.id)).error.codigo).toBe('CODI_NO_HABILITADO');
  });
});

describe('PeyProvider: destino por cobro y verificación de cuenta', () => {
  it('un bankAccountId por cobro tiene prioridad sobre el del servidor', async () => {
    const fetchImpl = vi.fn(async () => respuesta(201, { id: 'IDC1', qrString: 'qr' }));
    await proveedorCon(fetchImpl as unknown as typeof fetch).crearQr({
      amountCents: 8000,
      concept: 'Taquilla',
      expirationSeconds: 600,
      metadata: {},
      bankAccountId: '01TAQUILLA',
    });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(JSON.parse(String(init.body)).bankAccountId).toBe('01TAQUILLA');
  });

  it('verifica la cuenta sin guardar la CLABE completa', async () => {
    const fetchImpl = vi.fn(async () =>
      respuesta(200, { id: '01CTA', alias: 'Taquilla', clabe: '012180001234567891', codiStatus: 'ACTIVE' }),
    );
    const c = await proveedorCon(fetchImpl as unknown as typeof fetch).verificarCuenta('01CTA');
    expect(c).toEqual({ bankAccountId: '01CTA', alias: 'Taquilla', clabeUltimos4: '7891', estadoCodi: 'ACTIVE' });
    expect(String((fetchImpl.mock.calls[0] as unknown as [URL])[0])).toBe('https://api.pey.mx/bank-account/01CTA');
  });

  it('una cuenta de otra API key se reporta como no encontrada', async () => {
    const fetchImpl = vi.fn(async () => respuesta(404, errorPey('BANK_ACCOUNT_NOT_FOUND', 'Bank account not found')));
    await expect(proveedorCon(fetchImpl as unknown as typeof fetch).verificarCuenta('01AJENA')).rejects.toMatchObject({
      codigo: 'CUENTA_BANCARIA_NO_ENCONTRADA',
      status: 422,
    });
  });

  it('timeout o 5xx genérico al crear el QR se marca como incierto', async () => {
    const timeout = vi.fn(async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    });
    await expect(
      proveedorCon(timeout as unknown as typeof fetch).crearQr({ amountCents: 100, concept: 'x', expirationSeconds: 600, metadata: {} }),
    ).rejects.toMatchObject({ codigo: 'PEY_INALCANZABLE', incierto: true });
    const e500 = vi.fn(async () => respuesta(500, errorPey('INTERNAL_ERROR', 'boom')));
    await expect(
      proveedorCon(e500 as unknown as typeof fetch).crearQr({ amountCents: 100, concept: 'x', expirationSeconds: 600, metadata: {} }),
    ).rejects.toMatchObject({ incierto: true });
    const e503 = vi.fn(async () => respuesta(503, errorPey('SERVICE_UNAVAILABLE', 'mantenimiento')));
    await expect(
      proveedorCon(e503 as unknown as typeof fetch).crearQr({ amountCents: 100, concept: 'x', expirationSeconds: 600, metadata: {} }),
    ).rejects.toMatchObject({ codigo: 'PEY_NO_DISPONIBLE', incierto: false });
  });
});
