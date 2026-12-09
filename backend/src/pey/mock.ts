import { randomBytes, randomUUID } from 'node:crypto';
import { Webhook } from 'standardwebhooks';
import { aNumeroPey } from '../money.js';
import { ErrorMostrador } from '../errors.js';
import type { CrearLigaEntrada, CrearQrEntrada, CuentaDestino, LigaCreada, PagoProveedor, PaymentProvider, QrCreado } from './types.js';

/** Entrega un webhook firmado (por defecto, POST HTTP al propio backend). */
export type EntregaWebhook = (cuerpo: string, headers: Record<string, string>) => Promise<void>;

interface QrMock {
  entrada: CrearQrEntrada;
  pagos: PagoProveedor[];
}

/**
 * SOLO DESARROLLO. Simula pey: crea QRs falsos y, a los N segundos, dispara un webhook
 * `codi.qr.payment_received` firmado con Standard Webhooks igual que pey, para ejercitar
 * la misma ruta de verificación que en producción.
 */
export class MockProvider implements PaymentProvider {
  readonly nombre = 'mock' as const;
  private readonly qrs = new Map<string, QrMock>();
  private readonly ligas = new Map<string, { entrada: CrearLigaEntrada; pagos: PagoProveedor[] }>();
  private readonly firmador: Webhook;
  private readonly timers = new Set<NodeJS.Timeout>();

  /** Reloj de los pagos simulados (las pruebas lo fijan). */
  ahora: () => number = Date.now;

  constructor(
    secretoWebhook: string,
    private readonly entregar: EntregaWebhook,
    private readonly pagarTrasSegundos = 8,
  ) {
    this.firmador = new Webhook(secretoWebhook);
  }

  async crearQr(e: CrearQrEntrada): Promise<QrCreado> {
    const idc = randomBytes(5).toString('hex');
    this.qrs.set(idc, { entrada: e, pagos: [] });
    if (this.pagarTrasSegundos > 0) {
      const t = setTimeout(() => {
        this.timers.delete(t);
        this.simularPago(idc).catch(() => {});
      }, this.pagarTrasSegundos * 1000);
      t.unref();
      this.timers.add(t);
    }
    return {
      providerRef: idc,
      // Mismo formato que el ejemplo de la spec; NO es un QR CoDi pagable.
      qrString: JSON.stringify({ TYP: 1, v: '01', ic: 0, IDC: idc, MOCK: true }),
      requestId: `mock-${randomUUID()}`,
    };
  }

  async crearLiga(e: CrearLigaEntrada): Promise<LigaCreada> {
    const id = `01MOCKLIGA${randomBytes(8).toString('hex').toUpperCase()}`;
    this.ligas.set(id, { entrada: e, pagos: [] });
    if (this.pagarTrasSegundos > 0) {
      const t = setTimeout(() => {
        this.timers.delete(t);
        this.simularPagoLiga(id).catch(() => {});
      }, this.pagarTrasSegundos * 1000);
      t.unref();
      this.timers.add(t);
    }
    // NO es una liga pagable: solo desarrollo.
    return { providerRef: id, url: `https://mock.pey.invalid/payment-link/${id}`, requestId: `mock-${randomUUID()}` };
  }

  async pagosDeLiga(providerRef: string): Promise<PagoProveedor[]> {
    return [...(this.ligas.get(providerRef)?.pagos ?? [])];
  }

  /** Simula el pago de una liga y envía el webhook payment_link.status_updated firmado. */
  async simularPagoLiga(providerRef: string, opc: { enviarWebhook?: boolean } = {}): Promise<PagoProveedor> {
    const liga = this.ligas.get(providerRef);
    if (!liga) throw new Error(`Liga mock ${providerRef} no existe`);
    const pago: PagoProveedor = {
      transactionId: `01MOCK${randomBytes(10).toString('hex').toUpperCase()}`,
      status: 'PAID',
      amountCents: liga.entrada.amountCents,
      paidAt: this.ahora(),
    };
    liga.pagos.push(pago);
    if (opc.enviarWebhook === false) return pago;
    await this.enviarFirmado({
      apiKeyId: '01MOCKAPIKEY0000000000000',
      type: 'payment_link.status_updated',
      paymentLinkId: providerRef,
      status: 'PAID',
      clientReferenceId: liga.entrada.clientReferenceId,
      remainingAmount: 0,
      transactions: [
        {
          transactionId: pago.transactionId,
          paymentMethod: 'CODI',
          datePaid: Math.floor(pago.paidAt! / 1000),
          amount: aNumeroPey(pago.amountCents),
          amountBreakdown: { base: aNumeroPey(pago.amountCents) },
          applicationFee: null,
          metadata: { externalMetadata: liga.entrada.metadata },
        },
      ],
    });
    return pago;
  }

  /** Simulada: cualquier id existe y está activa, salvo los que empiezan con "NOEXISTE". */
  async verificarCuenta(bankAccountId: string): Promise<CuentaDestino> {
    if (bankAccountId.startsWith('NOEXISTE')) {
      throw new ErrorMostrador(422, 'CUENTA_BANCARIA_NO_ENCONTRADA', 'Esa cuenta no existe en pey o pertenece a otra API key.');
    }
    return { bankAccountId, alias: 'Cuenta simulada', clabeUltimos4: '0000', estadoCodi: 'ACTIVE' };
  }

  async pagosDeQr(providerRef: string): Promise<PagoProveedor[]> {
    return [...(this.qrs.get(providerRef)?.pagos ?? [])];
  }

  /** Simula que alguien pagó el QR y envía el webhook firmado. */
  async simularPago(providerRef: string, amountCents?: number): Promise<PagoProveedor> {
    const qr = this.qrs.get(providerRef);
    if (!qr) throw new Error(`QR mock ${providerRef} no existe`);
    const ahora = this.ahora();
    const pago: PagoProveedor = {
      transactionId: `01MOCK${randomBytes(10).toString('hex').toUpperCase()}`,
      status: 'PAID',
      amountCents: amountCents ?? qr.entrada.amountCents,
      paidAt: ahora,
      trackingKey: `MOCK${randomBytes(4).toString('hex')}`,
    };
    qr.pagos.push(pago);
    const payload = {
      type: 'codi.qr.payment_received',
      amount: aNumeroPey(pago.amountCents),
      apiKeyId: '01MOCKAPIKEY0000000000000',
      codiQrId: providerRef,
      concept: qr.entrada.concept,
      datePaid: Math.floor(ahora / 1000),
      numRef: qr.entrada.numRef ?? '0',
      transactionId: pago.transactionId,
      metadata: {
        clabe: '000000000000000000',
        bankCode: 40012,
        accountType: 40,
        description: qr.entrada.concept,
        trackingKey: pago.trackingKey,
        externalMetadata: qr.entrada.metadata,
      },
    };
    await this.enviarFirmado(payload);
    return pago;
  }

  async enviarFirmado(payload: unknown, msgId = `msg_${randomUUID()}`, cuando = new Date()): Promise<void> {
    const cuerpo = JSON.stringify(payload);
    const headers = {
      'content-type': 'application/json',
      'webhook-id': msgId,
      'webhook-timestamp': String(Math.floor(cuando.getTime() / 1000)),
      'webhook-signature': this.firmador.sign(msgId, cuando, cuerpo),
    };
    await this.entregar(cuerpo, headers);
  }

  cerrar(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }
}

/** Entrega por HTTP al endpoint de webhooks del propio backend. */
export function entregaHttp(url: string): EntregaWebhook {
  return async (cuerpo, headers) => {
    const res = await fetch(url, { method: 'POST', headers, body: cuerpo });
    if (!res.ok) throw new Error(`Webhook mock rechazado: HTTP ${res.status}`);
  };
}
