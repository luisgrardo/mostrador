import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import type { Db } from './db.js';
import { ErrorMostrador } from './errors.js';
import { MAX_CENTAVOS, aCentavos, aTexto } from './money.js';
import type { PaymentProvider } from './pey/types.js';

/**
 * incierto: pey no respondió al crear el QR y no sabemos si lo creó. No se muestra QR ni se genera otro
 * a ciegas; si llega un pago, se aplica a este cobro (pey devuelve nuestro id en la metadata).
 */
export const ESTADOS = ['pendiente', 'pagado', 'cancelado', 'expirado', 'error', 'incierto'] as const;
export type Estado = (typeof ESTADOS)[number];

/** Avisos sobre pagos atípicos: el dinero sí llegó, pero alguien debe revisarlo. */
/** qr: QR CoDi en el mostrador. liga: liga de pago de pey para enviar (p. ej. por WhatsApp). */
export const CANALES = ['qr', 'liga'] as const;
export type Canal = (typeof CANALES)[number];

/** La liga de pey no vence: Mostrador la da por vencida a las 24 h (si llega un pago después, se registra con alerta). */
export const VIGENCIA_LIGA_SEGUNDOS = 24 * 60 * 60;

export type Alerta = 'pago_tras_cancelacion' | 'pago_duplicado' | 'monto_distinto';

export interface Pago {
  transactionId: string;
  monto: string;
  pagadoEn: string;
  claveRastreo: string | null;
  origen: 'webhook' | 'conciliacion';
}

export interface Cobro {
  id: string;
  monto: string;
  moneda: 'MXN';
  concepto: string;
  referencia: string | null;
  estado: Estado;
  alerta: Alerta | null;
  proveedor: string;
  canal: Canal;
  /** Contenido a codificar en el QR CoDi (qrString de pey). Solo canal qr. */
  qr: string | null;
  /** Liga de pago para compartir. Solo canal liga. */
  liga: string | null;
  idPey: string | null;
  error: { codigo: string; mensaje: string } | null;
  creadoEn: string;
  actualizadoEn: string;
  expiraEn: string;
  pagadoEn: string | null;
  canceladoEn: string | null;
  /** Negocio configurable que originó el cobro (null = cobro directo, p. ej. el restaurante). */
  negocioId: string | null;
  cotizacionId: string | null;
  pagos: Pago[];
}

interface FilaCobro {
  id: string;
  amount_cents: number;
  currency: string;
  concept: string;
  reference: string | null;
  status: Estado;
  alert: Alerta | null;
  provider: string;
  provider_ref: string | null;
  qr_string: string | null;
  canal: Canal;
  liga_url: string | null;
  error_code: string | null;
  error_message: string | null;
  provider_request_id: string | null;
  created_at: number;
  updated_at: number;
  expires_at: number;
  paid_at: number | null;
  cancelled_at: number | null;
  negocio_id: string | null;
  cotizacion_id: string | null;
}

interface FilaPago {
  transaction_id: string;
  charge_id: string;
  amount_cents: number;
  paid_at: number;
  tracking_key: string | null;
  source: 'webhook' | 'conciliacion';
}

export interface NuevoCobro {
  monto: unknown;
  concepto: string;
  referencia?: string | null;
}

export interface OpcionesCobro {
  negocioId?: string;
  /** Se liga en la misma transacción: si la cotización ya tiene cobro, lanza COTIZACION_YA_CONFIRMADA. */
  cotizacionId?: string;
  /** Cuenta CoDi destino; sin valor se usa la cuenta principal del comercio. */
  bankAccountId?: string;
  /** Por omisión, qr. */
  canal?: Canal;
}

const MENSAJE_INCIERTO =
  'pey no confirmó si creó el QR. No generes otro a ciegas: si el cliente no ve ningún QR, cancela este cobro ' +
  'y crea uno nuevo. Si llega un pago a este cobro, Mostrador lo registra.';

export interface PagoEntrante {
  providerRef?: string;
  cobroId?: string;
  transactionId: string;
  amountCents: number;
  paidAt: number;
  trackingKey?: string;
  origen: 'webhook' | 'conciliacion';
}

export type ResultadoPago = 'aplicado' | 'duplicado' | 'cobro_desconocido';

const iso = (ms: number | null) => (ms == null ? null : new Date(ms).toISOString());

export function nuevoIdCobro(): string {
  // Ordenable por tiempo y sin datos sensibles: cob_<ms en base36><aleatorio>
  return `cob_${Date.now().toString(36)}${randomBytes(6).toString('hex')}`;
}

export interface OpcionesServicioCobros {
  expiracionSegundos: number;
  /** Tope por cobro en centavos (MAX_COBRO). Por omisión, el máximo general. */
  maxCentavos?: number;
  /** false = interruptor COBROS_ACTIVOS=0: no se crean cobros nuevos. */
  cobrosActivos?: boolean;
  /** URL pública HTTPS del backend: ahí están las páginas a las que vuelve el cliente tras pagar una liga. */
  urlPublica?: string;
}

export class ServicioCobros {
  readonly bus = new EventEmitter();

  constructor(
    private readonly db: Db,
    private readonly proveedor: PaymentProvider,
    private readonly opciones: OpcionesServicioCobros,
    private readonly ahora: () => number = Date.now,
  ) {
    this.bus.setMaxListeners(1000);
  }

  get nombreProveedor() {
    return this.proveedor.nombre;
  }

  get maxCentavos(): number {
    return Math.min(this.opciones.maxCentavos ?? MAX_CENTAVOS, MAX_CENTAVOS);
  }

  get cobrosActivos(): boolean {
    return this.opciones.cobrosActivos ?? true;
  }

  /** Tope por cobro: lo usan el cobro directo, la cotización y el catálogo. */
  exigirTope(centavos: number, que = 'El monto'): void {
    if (centavos > this.maxCentavos) {
      throw new ErrorMostrador(
        422,
        'MONTO_SOBRE_TOPE',
        `${que} ($${aTexto(centavos)}) supera el tope por cobro de $${aTexto(this.maxCentavos)}.`,
      );
    }
  }

  /** Interruptor COBROS_ACTIVOS: solo frena cobros nuevos. */
  exigirCobrosActivos(): void {
    if (!this.cobrosActivos) {
      throw new ErrorMostrador(
        503,
        'COBROS_PAUSADOS',
        'Los cobros nuevos están pausados por el comercio (COBROS_ACTIVOS=0). Las consultas y los pagos en curso siguen funcionando.',
      );
    }
  }

  private emitir(c: Cobro) {
    this.bus.emit('cobro', c);
  }

  private fila(id: string): FilaCobro | undefined {
    return this.db.prepare('SELECT * FROM charges WHERE id = ?').get(id) as FilaCobro | undefined;
  }

  private aCobro(f: FilaCobro): Cobro {
    const pagos = this.db.prepare('SELECT * FROM payments WHERE charge_id = ? ORDER BY paid_at').all(f.id) as FilaPago[];
    return {
      id: f.id,
      monto: aTexto(f.amount_cents),
      moneda: 'MXN',
      concepto: f.concept,
      referencia: f.reference,
      estado: f.status,
      alerta: f.alert,
      proveedor: f.provider,
      canal: f.canal,
      qr: f.qr_string,
      liga: f.liga_url,
      idPey: f.provider_ref,
      error: f.error_code ? { codigo: f.error_code, mensaje: f.error_message ?? '' } : null,
      creadoEn: iso(f.created_at)!,
      actualizadoEn: iso(f.updated_at)!,
      expiraEn: iso(f.expires_at)!,
      pagadoEn: iso(f.paid_at),
      canceladoEn: iso(f.cancelled_at),
      negocioId: f.negocio_id,
      cotizacionId: f.cotizacion_id,
      pagos: pagos.map((p) => ({
        transactionId: p.transaction_id,
        monto: aTexto(p.amount_cents),
        pagadoEn: iso(p.paid_at)!,
        claveRastreo: p.tracking_key,
        origen: p.source,
      })),
    };
  }

  obtener(id: string): Cobro {
    const f = this.fila(id);
    if (!f) throw new ErrorMostrador(404, 'COBRO_NO_ENCONTRADO', `No existe el cobro ${id}`);
    return this.aCobro(f);
  }

  /** negocios: si se indica, solo cobros de esos negocios (lo que ve un operador). */
  listar(filtro: { estado?: Estado; limite?: number; negocios?: string[] } = {}): Cobro[] {
    const limite = Math.min(Math.max(filtro.limite ?? 20, 1), 100);
    const cond: string[] = [];
    const args: unknown[] = [];
    if (filtro.estado) {
      cond.push('status = ?');
      args.push(filtro.estado);
    }
    if (filtro.negocios) {
      if (!filtro.negocios.length) return [];
      cond.push(`negocio_id IN (${filtro.negocios.map(() => '?').join(',')})`);
      args.push(...filtro.negocios);
    }
    const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
    const filas = this.db.prepare(`SELECT * FROM charges ${where} ORDER BY created_at DESC LIMIT ?`).all(...args, limite) as FilaCobro[];
    return filas.map((f) => this.aCobro(f));
  }

  async crear(n: NuevoCobro, o: OpcionesCobro = {}): Promise<Cobro> {
    const amountCents = aCentavos(n.monto);
    this.exigirCobrosActivos();
    this.exigirTope(amountCents);
    const concepto = n.concepto.trim();
    const referencia = n.referencia?.trim() || null;
    const canal: Canal = o.canal ?? 'qr';
    const urlPublica = (this.opciones.urlPublica ?? '').replace(/\/+$/, '');
    if (canal === 'liga' && this.proveedor.nombre === 'pey' && !urlPublica.startsWith('https://')) {
      throw new ErrorMostrador(503, 'LIGA_NO_DISPONIBLE', 'Las ligas de pago necesitan PUBLIC_URL con HTTPS en el servidor.');
    }
    const id = nuevoIdCobro();
    const t = this.ahora();
    const exp = canal === 'liga' ? VIGENCIA_LIGA_SEGUNDOS : this.opciones.expiracionSegundos;

    // El cobro se guarda antes de llamar a pey: así un pago siempre encuentra su cobro (por metadata).
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO charges (id, amount_cents, concept, reference, status, provider, created_at, updated_at, expires_at,
                               negocio_id, cotizacion_id, canal)
           VALUES (?, ?, ?, ?, 'pendiente', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          amountCents,
          concepto,
          referencia,
          this.proveedor.nombre,
          t,
          t,
          t + exp * 1000,
          o.negocioId ?? null,
          o.cotizacionId ?? null,
          canal,
        );
      if (o.cotizacionId) {
        const r = this.db.prepare('UPDATE cotizaciones SET cobro_id = ? WHERE id = ? AND cobro_id IS NULL').run(id, o.cotizacionId);
        if (r.changes !== 1) {
          throw new ErrorMostrador(409, 'COTIZACION_YA_CONFIRMADA', 'La cotización ya tiene un cobro.');
        }
      }
    })();

    try {
      if (canal === 'liga') {
        const liga = await this.proveedor.crearLiga({
          amountCents,
          successUrl: `${urlPublica || 'https://localhost'}/pago/listo`,
          backUrl: `${urlPublica || 'https://localhost'}/pago/regreso`,
          clientReferenceId: id,
          metadata: {
            mostradorCobroId: id,
            ...(referencia ? { referencia: referencia.slice(0, 500) } : {}),
          },
        });
        this.db
          .prepare('UPDATE charges SET provider_ref = ?, liga_url = ?, provider_request_id = ?, updated_at = ? WHERE id = ?')
          .run(liga.providerRef, liga.url, liga.requestId ?? null, this.ahora(), id);
      } else {
        const qr = await this.proveedor.crearQr({
          amountCents,
          concept: concepto.slice(0, 40),
          expirationSeconds: exp,
          numRef: referencia && /^\d{1,7}$/.test(referencia) ? referencia : undefined,
          metadata: {
            mostradorCobroId: id,
            ...(referencia ? { referencia: referencia.slice(0, 500) } : {}),
          },
          ...(o.bankAccountId ? { bankAccountId: o.bankAccountId } : {}),
        });
        this.db
          .prepare('UPDATE charges SET provider_ref = ?, qr_string = ?, provider_request_id = ?, updated_at = ? WHERE id = ?')
          .run(qr.providerRef, qr.qrString, qr.requestId ?? null, this.ahora(), id);
      }
    } catch (e) {
      const err =
        e instanceof ErrorMostrador
          ? e
          : new ErrorMostrador(
              502,
              'ERROR_PROVEEDOR',
              canal === 'liga' ? 'No se pudo crear la liga de pago.' : 'No se pudo crear el QR de cobro.',
              undefined,
              true,
            );
      if (err.incierto) {
        // No sabemos si el QR existe: no es un error definitivo ni se debe reintentar solo.
        this.db
          .prepare(
            "UPDATE charges SET status = 'incierto', error_code = ?, error_message = ?, provider_request_id = ?, updated_at = ? WHERE id = ?",
          )
          .run(err.codigo, MENSAJE_INCIERTO, err.requestId ?? null, this.ahora(), id);
        const cobro = this.obtener(id);
        this.emitir(cobro);
        return cobro;
      }
      this.db
        .prepare(
          "UPDATE charges SET status = 'error', error_code = ?, error_message = ?, provider_request_id = ?, updated_at = ? WHERE id = ?",
        )
        .run(err.codigo, err.message, err.requestId ?? null, this.ahora(), id);
      if (o.cotizacionId) {
        // Error definitivo: pey no creó el QR, así que la cotización queda libre para confirmarse de nuevo.
        this.db.transaction(() => {
          this.db.prepare('UPDATE cotizaciones SET cobro_id = NULL WHERE id = ? AND cobro_id = ?').run(o.cotizacionId, id);
          this.db.prepare('UPDATE charges SET cotizacion_id = NULL WHERE id = ?').run(id);
        })();
      }
      const cobro = this.obtener(id);
      this.emitir(cobro);
      throw Object.assign(err, { cobro });
    }
    const cobro = this.obtener(id);
    this.emitir(cobro);
    return cobro;
  }

  cancelar(id: string): Cobro {
    const f = this.fila(id);
    if (!f) throw new ErrorMostrador(404, 'COBRO_NO_ENCONTRADO', `No existe el cobro ${id}`);
    if (f.status === 'cancelado') return this.aCobro(f);
    if (f.status === 'pagado') throw new ErrorMostrador(409, 'COBRO_YA_PAGADO', 'El cobro ya fue pagado; no se puede cancelar.');
    if (f.status !== 'pendiente' && f.status !== 'incierto') {
      throw new ErrorMostrador(409, 'COBRO_NO_CANCELABLE', `El cobro está ${f.status}; solo se cancelan cobros pendientes o inciertos.`);
    }
    // pey no tiene endpoint para cancelar un QR: se cancela en Mostrador y el QR expira solo
    // (siempre se crea con expiración). Si aun así llega un pago, se marca con alerta.
    const t = this.ahora();
    this.db.prepare("UPDATE charges SET status = 'cancelado', cancelled_at = ?, updated_at = ? WHERE id = ?").run(t, t, id);
    const cobro = this.obtener(id);
    this.emitir(cobro);
    return cobro;
  }

  /** Aplica un pago confirmado por pey. Idempotente por transactionId. */
  registrarPago(p: PagoEntrante): { resultado: ResultadoPago; cobro?: Cobro } {
    const aplicar = this.db.transaction((): { resultado: ResultadoPago; id?: string } => {
      let f: FilaCobro | undefined;
      if (p.providerRef) {
        f = this.db.prepare('SELECT * FROM charges WHERE provider = ? AND provider_ref = ?').get(this.proveedor.nombre, p.providerRef) as
          FilaCobro | undefined;
      }
      if (!f && p.cobroId) f = this.fila(p.cobroId);
      if (!f) return { resultado: 'cobro_desconocido' };

      const ins = this.db
        .prepare(
          `INSERT OR IGNORE INTO payments (transaction_id, charge_id, amount_cents, paid_at, tracking_key, source, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(p.transactionId, f.id, p.amountCents, p.paidAt, p.trackingKey ?? null, p.origen, this.ahora());
      if (ins.changes === 0) return { resultado: 'duplicado', id: f.id };

      let alerta: Alerta | null = f.alert;
      if (f.status === 'pagado') alerta = 'pago_duplicado';
      else if (f.status === 'cancelado') alerta = 'pago_tras_cancelacion';
      else if (p.amountCents !== f.amount_cents) alerta = 'monto_distinto';

      this.db
        .prepare("UPDATE charges SET status = 'pagado', alert = ?, paid_at = COALESCE(paid_at, ?), updated_at = ? WHERE id = ?")
        .run(alerta, p.paidAt, this.ahora(), f.id);
      return { resultado: 'aplicado', id: f.id };
    });

    const r = aplicar();
    if (!r.id) return { resultado: r.resultado };
    const cobro = this.obtener(r.id);
    if (r.resultado === 'aplicado') this.emitir(cobro);
    return { resultado: r.resultado, cobro };
  }

  /** Marca como expirados los cobros pendientes vencidos. */
  expirarVencidos(): Cobro[] {
    const t = this.ahora();
    const filas = this.db.prepare("SELECT id FROM charges WHERE status IN ('pendiente','incierto') AND expires_at <= ?").all(t) as {
      id: string;
    }[];
    const upd = this.db.prepare(
      "UPDATE charges SET status = 'expirado', updated_at = ? WHERE id = ? AND status IN ('pendiente','incierto')",
    );
    const cambiados: Cobro[] = [];
    for (const { id } of filas) {
      if (upd.run(t, id).changes) {
        const c = this.obtener(id);
        cambiados.push(c);
        this.emitir(c);
      }
    }
    return cambiados;
  }

  /**
   * Respaldo por si se pierde un webhook: consulta en pey los pagos de los QR pendientes
   * (y de los que vencieron o se cancelaron hace poco, por si los pagaron justo al límite).
   */
  async conciliar(): Promise<number> {
    const t = this.ahora();
    const filas = this.db
      .prepare(
        `SELECT id, provider_ref, canal FROM charges
         WHERE provider_ref IS NOT NULL
           AND (status = 'pendiente' OR (status IN ('expirado','cancelado') AND updated_at > ?))
         ORDER BY created_at DESC LIMIT 50`,
      )
      .all(t - 15 * 60 * 1000) as {
      id: string;
      provider_ref: string;
      canal: Canal;
    }[];
    let aplicados = 0;
    for (const f of filas) {
      const pagos = f.canal === 'liga' ? await this.proveedor.pagosDeLiga(f.provider_ref) : await this.proveedor.pagosDeQr(f.provider_ref);
      for (const p of pagos) {
        if (p.status !== 'PAID') continue;
        const r = this.registrarPago({
          cobroId: f.id,
          providerRef: f.provider_ref,
          transactionId: p.transactionId,
          amountCents: p.amountCents,
          paidAt: p.paidAt ?? t,
          trackingKey: p.trackingKey,
          origen: 'conciliacion',
        });
        if (r.resultado === 'aplicado') aplicados++;
      }
    }
    return aplicados;
  }
}
