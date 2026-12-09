/** Contrato mínimo que Mostrador necesita de un proveedor de cobros CoDi. */
export interface PaymentProvider {
  readonly nombre: 'pey' | 'mock';
  /** Crea un QR CoDi de monto fijo. */
  crearQr(entrada: CrearQrEntrada): Promise<QrCreado>;
  /** Pagos recibidos por un QR (para conciliar si se perdió un webhook). */
  pagosDeQr(providerRef: string): Promise<PagoProveedor[]>;
  /**
   * Crea una liga de pago de un solo pago (POST /payment-link/create). pey no acepta cuenta destino:
   * el dinero va a la cuenta principal ligada a la API key. La liga no vence ni se anula por API.
   */
  crearLiga(entrada: CrearLigaEntrada): Promise<LigaCreada>;
  /** Pagos de una liga (GET /payment-link/{id}), para conciliar si se perdió un webhook. */
  pagosDeLiga(providerRef: string): Promise<PagoProveedor[]>;
  /** Consulta una cuenta CoDi destino; falla si no existe o es de otra API key. */
  verificarCuenta(bankAccountId: string): Promise<CuentaDestino>;
}

export interface CuentaDestino {
  bankAccountId: string;
  alias: string;
  /** Solo los últimos 4 dígitos: Mostrador no guarda la CLABE completa. */
  clabeUltimos4: string;
  /** Estado del registro CoDi en Banxico. Solo ACTIVE recibe pagos. */
  estadoCodi: 'PENDING' | 'PROCESSING' | 'ACTIVE' | 'ERROR' | string;
}

export interface CrearQrEntrada {
  amountCents: number;
  /** Máximo 40 caracteres (límite de pey). */
  concept: string;
  /** 0 = sin expiración; si no, mínimo 360. */
  expirationSeconds: number;
  /** Referencia numérica de 1 a 7 dígitos. */
  numRef?: string;
  /** Datos propios que pey regresa en el webhook como metadata.externalMetadata. */
  metadata: Record<string, string>;
  /** Cuenta CoDi destino; sin valor, la configurada en el servidor o la ligada a la API key. */
  bankAccountId?: string;
}

export interface CrearLigaEntrada {
  amountCents: number;
  /** HTTPS: a dónde vuelve el cliente al pagar o al regresar. No prueban el pago. */
  successUrl: string;
  backUrl: string;
  /** Nuestro id de cobro; pey lo regresa en el webhook. */
  clientReferenceId: string;
  metadata: Record<string, string>;
}

export interface LigaCreada {
  /** id (ULID) de la liga en pey. */
  providerRef: string;
  url: string;
  requestId?: string;
}

export interface QrCreado {
  /** IDC del QR asignado por Banxico. */
  providerRef: string;
  qrString: string;
  requestId?: string;
}

export interface PagoProveedor {
  transactionId: string;
  status: 'PENDING' | 'PAID';
  amountCents: number;
  /** epoch ms */
  paidAt?: number;
  trackingKey?: string;
}
