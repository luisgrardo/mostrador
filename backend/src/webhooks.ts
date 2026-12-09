import { Webhook, WebhookVerificationError } from 'standardwebhooks';
import { aPagoDeLiga } from './pey/client.js';
import type { ServicioCobros } from './charges.js';
import type { Db } from './db.js';
import { desdeNumeroPey } from './money.js';

export interface RespuestaWebhook {
  status: number;
  body: Record<string, unknown>;
}

interface LoggerMinimo {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
}

/**
 * Procesa webhooks de pey. pey firma con Standard Webhooks (headers webhook-id,
 * webhook-timestamp, webhook-signature; HMAC-SHA256 sobre "id.timestamp.cuerpo").
 * - Firma inválida o timestamp fuera de ±5 min -> 401 (protege contra replays viejos).
 * - webhook-id ya procesado -> 200 sin reprocesar (idempotencia y replays recientes).
 * - Además, cada pago es único por transactionId.
 */
export class ProcesadorWebhooks {
  private readonly verificador: Webhook;

  constructor(
    secreto: string,
    private readonly db: Db,
    private readonly cobros: ServicioCobros,
    private readonly log?: LoggerMinimo,
  ) {
    this.verificador = new Webhook(secreto);
  }

  procesar(cuerpoCrudo: string, headers: Record<string, string | string[] | undefined>): RespuestaWebhook {
    const h: Record<string, string> = {};
    for (const k of ['webhook-id', 'webhook-timestamp', 'webhook-signature']) {
      const v = headers[k];
      if (typeof v === 'string') h[k] = v;
    }
    const idEvento = h['webhook-id'];

    let evento: any;
    try {
      evento = this.verificador.verify(cuerpoCrudo, h);
    } catch (e) {
      const motivo = e instanceof WebhookVerificationError ? e.message : 'payload inválido';
      this.log?.warn({ idEvento, motivo }, 'webhook rechazado');
      return { status: 401, body: { error: { codigo: 'FIRMA_INVALIDA', mensaje: 'Firma o timestamp del webhook inválidos' } } };
    }

    const yaVisto = this.db.prepare('SELECT result FROM webhook_events WHERE id = ?').get(idEvento) as
      | { result: string }
      | undefined;
    if (yaVisto) {
      this.log?.info({ idEvento }, 'webhook duplicado ignorado');
      return { status: 200, body: { ok: true, duplicado: true } };
    }

    const tipo = String(evento?.type ?? 'desconocido');
    let resultado = 'ignorado';

    if (tipo === 'codi.qr.payment_received' || tipo === 'codi.pn.payment_received') {
      const r = this.cobros.registrarPago({
        providerRef: evento.codiQrId ?? undefined,
        cobroId: evento.metadata?.externalMetadata?.mostradorCobroId ?? undefined,
        transactionId: String(evento.transactionId),
        amountCents: desdeNumeroPey(Number(evento.amount)),
        paidAt: typeof evento.datePaid === 'number' ? evento.datePaid * 1000 : Date.now(),
        trackingKey: evento.metadata?.trackingKey,
        origen: 'webhook',
      });
      resultado = r.resultado;
      this.log?.info(
        { idEvento, tipo, transactionId: evento.transactionId, cobroId: r.cobro?.id, resultado },
        'webhook de pago procesado',
      );
    } else if (tipo === 'payment_link.status_updated') {
      // Liga de pago: PROCESSING no es pago; PAID/PARTIAL traen las transacciones pagadas.
      const resultados: string[] = [];
      if (evento.status === 'PAID' || evento.status === 'PARTIAL') {
        for (const t of Array.isArray(evento.transactions) ? evento.transactions : []) {
          const p = aPagoDeLiga(t);
          const r = this.cobros.registrarPago({
            providerRef: evento.paymentLinkId ?? undefined,
            cobroId: evento.clientReferenceId ?? t?.metadata?.externalMetadata?.mostradorCobroId ?? undefined,
            transactionId: p.transactionId,
            amountCents: p.amountCents,
            paidAt: p.paidAt ?? Date.now(),
            trackingKey: p.trackingKey,
            origen: 'webhook',
          });
          resultados.push(r.resultado);
          this.log?.info(
            { idEvento, tipo, transactionId: p.transactionId, cobroId: r.cobro?.id, resultado: r.resultado },
            'webhook de pago procesado',
          );
        }
      }
      resultado = resultados.length ? resultados.join(',') : `sin_pago:${String(evento.status ?? '')}`;
      if (!resultados.length) this.log?.info({ idEvento, tipo, estado: evento.status }, 'liga sin pago todavía');
    } else {
      this.log?.info({ idEvento, tipo }, 'webhook sin acción para Mostrador');
    }

    this.db
      .prepare('INSERT OR IGNORE INTO webhook_events (id, type, received_at, payload, result) VALUES (?, ?, ?, ?, ?)')
      .run(idEvento, tipo, Date.now(), cuerpoCrudo, resultado);

    return { status: 200, body: { ok: true, resultado } };
  }
}
