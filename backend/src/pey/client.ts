import { ErrorMostrador, PeyApiError, mapearErrorPey } from '../errors.js';
import { aNumeroPey, desdeNumeroPey } from '../money.js';
import type { CrearLigaEntrada, CrearQrEntrada, CuentaDestino, LigaCreada, PagoProveedor, PaymentProvider, QrCreado } from './types.js';

export interface LoggerMinimo {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
}

export interface PeyClientOpciones {
  apiKey: string;
  baseUrl: string;
  bankAccountId?: string;
  timeoutMs?: number;
  logger?: LoggerMinimo;
  fetchImpl?: typeof fetch;
}

/**
 * Cliente HTTP del API de pey (https://docs.pey.mx/openapi.json, versión 2026-10-20).
 * Solo cubre lo que Mostrador usa. Nunca registra la API key.
 */
export class PeyClient {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly o: PeyClientOpciones) {
    this.fetchImpl = o.fetchImpl ?? fetch;
  }

  async request<T>(metodo: 'GET' | 'POST', ruta: string, cuerpo?: unknown): Promise<{ data: T; requestId?: string }> {
    const url = new URL(ruta, this.o.baseUrl);
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: metodo,
        headers: {
          Authorization: `Bearer ${this.o.apiKey}`,
          Accept: 'application/json',
          ...(cuerpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 15_000),
      });
    } catch (e) {
      this.o.logger?.warn({ ruta, err: (e as Error).message }, 'pey: fallo de red');
      throw new ErrorMostrador(
        502,
        'PEY_INALCANZABLE',
        'pey no respondió a tiempo o no se pudo contactar.',
        undefined,
        true, // la petición pudo llegar a pey aunque no recibimos respuesta
      );
    }

    const texto = await res.text();
    let json: any = undefined;
    try {
      json = texto ? JSON.parse(texto) : undefined;
    } catch {
      /* cuerpo no JSON */
    }
    const requestId: string | undefined =
      json?.error?.requestId ??
      res.headers.get('x-request-id') ??
      res.headers.get('x-amzn-requestid') ??
      res.headers.get('apigw-requestid') ??
      undefined;

    this.o.logger?.info({ metodo, ruta, status: res.status, peyRequestId: requestId }, 'pey: respuesta');

    if (!res.ok) {
      throw new PeyApiError(res.status, json?.error?.type ?? '', json?.error?.message ?? texto.slice(0, 200), requestId);
    }
    return { data: json as T, requestId };
  }
}

export class PeyProvider implements PaymentProvider {
  readonly nombre = 'pey' as const;

  constructor(
    private readonly client: PeyClient,
    private readonly bankAccountId?: string,
  ) {}

  async crearQr(e: CrearQrEntrada): Promise<QrCreado> {
    try {
      const { data, requestId } = await this.client.request<{ id: string; qrString: string }>('POST', '/codi/qr', {
        amount: aNumeroPey(e.amountCents),
        concept: e.concept.slice(0, 40).trimEnd(),
        expiration: e.expirationSeconds,
        ...(e.numRef ? { numRef: e.numRef } : {}),
        ...((e.bankAccountId ?? this.bankAccountId) ? { bankAccountId: e.bankAccountId ?? this.bankAccountId } : {}),
        metadata: e.metadata,
      });
      if (!data?.id || !data?.qrString) {
        throw new ErrorMostrador(502, 'RESPUESTA_PEY_INVALIDA', 'pey respondió sin id o qrString al crear el QR', requestId, true);
      }
      return { providerRef: data.id, qrString: data.qrString, requestId };
    } catch (err) {
      throw err instanceof PeyApiError ? mapearErrorPey(err) : err;
    }
  }

  async crearLiga(e: CrearLigaEntrada): Promise<LigaCreada> {
    try {
      const { data, requestId } = await this.client.request<{ id: string; url: string }>('POST', '/payment-link/create', {
        amount: aNumeroPey(e.amountCents),
        successUrl: e.successUrl,
        backUrl: e.backUrl,
        hasTip: false,
        isMultiplePayments: false,
        clientReferenceId: e.clientReferenceId,
        metadata: e.metadata,
      });
      if (!data?.id || !data?.url) {
        throw new ErrorMostrador(502, 'RESPUESTA_PEY_INVALIDA', 'pey respondió sin id o url al crear la liga', requestId, true);
      }
      return { providerRef: data.id, url: data.url, requestId };
    } catch (err) {
      throw err instanceof PeyApiError ? mapearErrorPey(err) : err;
    }
  }

  async pagosDeLiga(providerRef: string): Promise<PagoProveedor[]> {
    try {
      const { data } = await this.client.request<{ transactions?: any[] }>('GET', `/payment-link/${encodeURIComponent(providerRef)}`);
      return (data.transactions ?? []).map((t) => aPagoDeLiga(t));
    } catch (err) {
      throw err instanceof PeyApiError ? mapearErrorPey(err) : err;
    }
  }

  async verificarCuenta(bankAccountId: string): Promise<CuentaDestino> {
    try {
      const { data } = await this.client.request<{ id: string; alias?: string; clabe?: string; codiStatus?: string }>(
        'GET',
        `/bank-account/${encodeURIComponent(bankAccountId)}`,
      );
      return {
        bankAccountId: data.id ?? bankAccountId,
        alias: data.alias ?? '',
        clabeUltimos4: (data.clabe ?? '').slice(-4),
        estadoCodi: data.codiStatus ?? 'PENDING',
      };
    } catch (err) {
      if (err instanceof PeyApiError && (err.httpStatus === 404 || err.type === 'BANK_ACCOUNT_NOT_FOUND' || err.type === 'NOT_FOUND')) {
        throw new ErrorMostrador(
          422,
          'CUENTA_BANCARIA_NO_ENCONTRADA',
          'Esa cuenta no existe en pey o pertenece a otra API key. Solo puedes usar cuentas de tu propio comercio.',
          err.requestId,
        );
      }
      throw err instanceof PeyApiError ? mapearErrorPey(err) : err;
    }
  }

  async pagosDeQr(providerRef: string): Promise<PagoProveedor[]> {
    const pagos: PagoProveedor[] = [];
    let nextToken: string | null | undefined;
    try {
      for (let pagina = 0; pagina < 10; pagina++) {
        const qs = nextToken ? `?nextToken=${encodeURIComponent(nextToken)}` : '';
        const { data } = await this.client.request<{ items: any[]; nextToken: string | null }>(
          'GET',
          `/transaction/codi/qr/${encodeURIComponent(providerRef)}${qs}`,
        );
        for (const t of data.items ?? []) {
          pagos.push({
            transactionId: String(t.id),
            status: t.status === 'PAID' ? 'PAID' : 'PENDING',
            // Para conciliar contra el cobro usamos el monto base (sin propina ni comisión al pagador).
            amountCents: desdeNumeroPey(Number(t.amountBreakdown?.base ?? t.amount)),
            paidAt: typeof t.datePaid === 'number' ? t.datePaid * 1000 : undefined,
            trackingKey: t.metadata?.trackingKey,
          });
        }
        nextToken = data.nextToken;
        if (!nextToken) break;
      }
      return pagos;
    } catch (err) {
      throw err instanceof PeyApiError ? mapearErrorPey(err) : err;
    }
  }
}

/**
 * Transacción pagada de una liga (respuesta de GET /payment-link/{id} y webhook payment_link.status_updated).
 * Se concilia con el monto base: sin propina ni la comisión que paga el cliente con tarjeta.
 */
export function aPagoDeLiga(t: any): PagoProveedor {
  return {
    transactionId: String(t.transactionId),
    status: 'PAID',
    amountCents: desdeNumeroPey(Number(t.amountBreakdown?.base ?? t.amount)),
    paidAt: typeof t.datePaid === 'number' ? t.datePaid * 1000 : undefined,
    trackingKey: t.metadata?.trackingKey,
  };
}
