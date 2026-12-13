import { createHash, randomBytes } from 'node:crypto';
import type { Canal, Cobro, ServicioCobros } from './charges.js';
import type { Db } from './db.js';
import { ErrorMostrador } from './errors.js';
import { MAX_CENTAVOS, aCentavos, aTexto } from './money.js';
import type { PaymentProvider } from './pey/types.js';

/**
 * Negocios configurables (p. ej. una taquilla) sobre la misma integración de pagos.
 *
 * Reglas:
 * - El backend calcula el importe con su catálogo; el agente o la app solo eligen productos y cantidades.
 * - Una cotización guarda los precios de ese momento. Cambiar el catálogo no altera cotizaciones ni cobros previos.
 * - Confirmar una cotización crea a lo más un cobro. Repetir la confirmación devuelve el mismo.
 * - Solo se genera un QR si el negocio tiene un destino explícito de la MISMA API key de pey.
 *   Crear un negocio no abre ni activa ninguna cuenta.
 */

export type ModoDestino = 'ninguno' | 'principal' | 'cuenta';
/** real: QR CoDi de verdad · simulado: backend en modo mock · solo_cotizacion: sin destino autorizado. */
export type ModoCobro = 'real' | 'simulado' | 'solo_cotizacion';

/** Giro del negocio: solo cambia el vocabulario de la app (pedido, mesa, folio…), no las reglas de cobro. */
export const GIROS = ['general', 'reposteria', 'restaurante', 'taquilla', 'tienda'] as const;
export type Giro = (typeof GIROS)[number];

export interface Producto {
  id: string;
  nombre: string;
  precio: string;
  activo: boolean;
  /** null: sin categoría (catálogos anteriores a las categorías). */
  categoria: string | null;
}

export interface Negocio {
  id: string;
  nombre: string;
  tipo: 'por_cantidad';
  giro: Giro;
  cobro: ModoCobro;
  destino: {
    modo: ModoDestino;
    /** Solo para el administrador. */
    bankAccountId?: string | null;
    descripcion: string;
    verificadoEn: string | null;
  };
  activo: boolean;
  /** Parte de la demo: se puede editar pero no eliminar ni desactivar. */
  protegido: boolean;
  productos: Producto[];
  creadoEn: string;
  actualizadoEn: string;
}

export interface LineaCotizacion {
  /** null en cotizaciones de monto libre. */
  productoId: string | null;
  nombre: string;
  cantidad: number;
  precioUnitario: string;
  subtotal: string;
}

export type TipoCotizacion = 'catalogo' | 'monto';

export interface Cotizacion {
  id: string;
  negocioId: string;
  negocio: string;
  /** catalogo: artículos con precios del servidor; monto: monto libre dictado por el operador. */
  tipo: TipoCotizacion;
  referencia: string | null;
  detalle: string | null;
  lineas: LineaCotizacion[];
  total: string;
  moneda: 'MXN';
  concepto: string;
  cobro: ModoCobro;
  creadaEn: string;
  venceEn: string;
  cobroId: string | null;
}

export interface Operador {
  id: string;
  nombre: string;
  activo: boolean;
  negocios: string[];
  /** Parte de la demo: se puede editar pero no eliminar. */
  protegido: boolean;
  creadoEn: string;
}

/** Quién hace la petición: el dueño (MOSTRADOR_TOKEN) o un operador con permisos por negocio. */
export type Principal = { rol: 'admin'; nombre: 'Administrador' } | { rol: 'operador'; id: string; nombre: string; negocios: string[] };

export interface DestinoEntrada {
  modo: ModoDestino;
  bankAccountId?: string | null;
}

export interface NegocioEntrada {
  nombre: string;
  giro?: Giro;
  destino?: DestinoEntrada;
  productos?: ProductoEntrada[];
}

export interface ProductoEntrada {
  id?: string;
  nombre: string;
  precio: unknown;
  activo?: boolean;
  categoria?: string | null;
}

interface FilaNegocio {
  id: string;
  nombre: string;
  tipo: 'por_cantidad';
  giro: Giro;
  destino_modo: ModoDestino;
  destino_bank_account_id: string | null;
  destino_alias: string | null;
  destino_verificado_en: number | null;
  activo: number;
  created_at: number;
  updated_at: number;
}

interface FilaProducto {
  id: string;
  negocio_id: string;
  nombre: string;
  precio_cents: number;
  activo: number;
  orden: number;
  categoria: string | null;
}

interface FilaCotizacion {
  id: string;
  negocio_id: string;
  lineas: string;
  total_cents: number;
  concepto: string;
  creada_por: string;
  created_at: number;
  expires_at: number;
  cobro_id: string | null;
  tipo: TipoCotizacion;
  referencia: string | null;
  detalle: string | null;
}

export type EntradaCotizar =
  | { negocioId: string; articulos: { productoId: string; cantidad: number }[]; monto?: undefined }
  | { negocioId: string; monto: unknown; referencia?: string; detalle?: string; articulos?: undefined };

const iso = (ms: number | null) => (ms == null ? null : new Date(ms).toISOString());
const id = (prefijo: string) => `${prefijo}_${Date.now().toString(36)}${randomBytes(5).toString('hex')}`;
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

const MAX_CANTIDAD = 999;
const MAX_PRODUCTOS = 100;

export class ServicioNegocios {
  constructor(
    private readonly db: Db,
    private readonly proveedor: PaymentProvider,
    private readonly cobros: ServicioCobros,
    private readonly opciones: { vigenciaCotizacionSegundos: number; protegidos?: string[] } = { vigenciaCotizacionSegundos: 600 },
    private readonly ahora: () => number = Date.now,
  ) {}

  // ---------- permisos ----------

  puedeUsar(p: Principal, negocioId: string | null): boolean {
    if (p.rol === 'admin') return true;
    return negocioId != null && p.negocios.includes(negocioId);
  }

  private exigir(p: Principal, negocioId: string | null) {
    // Mismo error que "no existe": un operador no debe enterarse de negocios ajenos.
    if (!this.puedeUsar(p, negocioId)) throw new ErrorMostrador(404, 'NEGOCIO_NO_ENCONTRADO', 'No existe ese negocio o no tienes permiso para cobrar en él.');
  }

  /** Un cobro es visible para el operador solo si es de uno de sus negocios. */
  exigirCobro(p: Principal, cobro: Cobro): Cobro {
    if (!this.puedeUsar(p, cobro.negocioId)) throw new ErrorMostrador(404, 'COBRO_NO_ENCONTRADO', `No existe el cobro ${cobro.id}`);
    return cobro;
  }

  // ---------- negocios ----------

  private modoCobro(f: FilaNegocio): ModoCobro {
    if (f.destino_modo === 'ninguno') return 'solo_cotizacion';
    return this.proveedor.nombre === 'mock' ? 'simulado' : 'real';
  }

  private aNegocio(f: FilaNegocio, p: Principal): Negocio {
    const productos = (
      this.db.prepare('SELECT * FROM productos WHERE negocio_id = ? ORDER BY orden, created_at').all(f.id) as FilaProducto[]
    )
      .filter((x) => p.rol === 'admin' || x.activo)
      .map((x) => ({ id: x.id, nombre: x.nombre, precio: aTexto(x.precio_cents), activo: !!x.activo, categoria: x.categoria }));
    const descripcion =
      f.destino_modo === 'ninguno'
        ? 'Sin cuenta de cobro: solo cotiza'
        : f.destino_modo === 'principal'
          ? 'Cuenta principal del comercio'
          : `Cuenta ${f.destino_alias ?? ''}`.trim();
    return {
      id: f.id,
      nombre: f.nombre,
      tipo: f.tipo,
      giro: f.giro,
      cobro: this.modoCobro(f),
      destino: {
        modo: f.destino_modo,
        ...(p.rol === 'admin' ? { bankAccountId: f.destino_bank_account_id } : {}),
        descripcion,
        verificadoEn: iso(f.destino_verificado_en),
      },
      activo: !!f.activo,
      protegido: this.esProtegido(f.id),
      productos,
      creadoEn: iso(f.created_at)!,
      actualizadoEn: iso(f.updated_at)!,
    };
  }

  private esProtegido(id: string): boolean {
    return this.opciones.protegidos?.includes(id) ?? false;
  }

  private exigirNoProtegido(id: string, que: string) {
    if (this.esProtegido(id)) {
      throw new ErrorMostrador(409, 'PROTEGIDO', `${que} es parte de la demo y no se puede eliminar ni desactivar; sí puedes editarlo.`);
    }
  }

  /** Un negocio eliminado ya no existe para nadie (sus cobros pasados siguen en el historial). */
  private filaNegocio(id: string): FilaNegocio | undefined {
    return this.db.prepare('SELECT * FROM negocios WHERE id = ? AND eliminado_en IS NULL').get(id) as FilaNegocio | undefined;
  }

  private filaNegocioOFalla(id: string): FilaNegocio {
    const n = this.filaNegocio(id);
    if (!n) throw new ErrorMostrador(404, 'NEGOCIO_NO_ENCONTRADO', 'Ese negocio ya no existe.');
    return n;
  }

  listar(p: Principal): Negocio[] {
    const filas = this.db.prepare('SELECT * FROM negocios WHERE eliminado_en IS NULL ORDER BY created_at').all() as FilaNegocio[];
    return filas.filter((f) => this.puedeUsar(p, f.id) && (p.rol === 'admin' || f.activo)).map((f) => this.aNegocio(f, p));
  }

  obtener(p: Principal, id: string): Negocio {
    const f = this.filaNegocio(id);
    if (!f || (p.rol === 'operador' && !f.activo)) throw new ErrorMostrador(404, 'NEGOCIO_NO_ENCONTRADO', 'No existe ese negocio o no tienes permiso para cobrar en él.');
    this.exigir(p, id);
    return this.aNegocio(f, p);
  }

  /**
   * Valida el destino. "cuenta" se consulta en pey: debe existir en la misma API key y tener CoDi activo.
   * "principal" usa la cuenta con la que ya cobra el comercio (la misma del restaurante).
   */
  private async resolverDestino(d: DestinoEntrada) {
    if (d.modo === 'ninguno') return { modo: d.modo, bankAccountId: null, alias: null, verificado: null };
    if (d.modo === 'principal') return { modo: d.modo, bankAccountId: null, alias: null, verificado: this.ahora() };
    const idCuenta = d.bankAccountId?.trim();
    if (!idCuenta) throw new ErrorMostrador(400, 'SOLICITUD_INVALIDA', 'destino.bankAccountId es obligatorio con destino "cuenta".');
    const cuenta = await this.proveedor.verificarCuenta(idCuenta);
    if (cuenta.estadoCodi !== 'ACTIVE') {
      throw new ErrorMostrador(
        422,
        'CUENTA_SIN_CODI_ACTIVO',
        `La cuenta existe pero su registro CoDi está en ${cuenta.estadoCodi}. Solo una cuenta con CoDi ACTIVE puede recibir pagos.`,
      );
    }
    const alias = [cuenta.alias, cuenta.clabeUltimos4 ? `···${cuenta.clabeUltimos4}` : ''].filter(Boolean).join(' ');
    return { modo: d.modo, bankAccountId: cuenta.bankAccountId, alias, verificado: this.ahora() };
  }

  async crear(e: NegocioEntrada): Promise<Negocio> {
    const destino = await this.resolverDestino(e.destino ?? { modo: 'ninguno' });
    const t = this.ahora();
    const nid = id('neg');
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO negocios (id, nombre, tipo, giro, destino_modo, destino_bank_account_id, destino_alias, destino_verificado_en,
                                 activo, created_at, updated_at)
           VALUES (?, ?, 'por_cantidad', ?, ?, ?, ?, ?, 1, ?, ?)`,
        )
        .run(nid, e.nombre.trim(), e.giro ?? 'general', destino.modo, destino.bankAccountId, destino.alias, destino.verificado, t, t);
      if (e.productos) this.guardarProductos(nid, e.productos);
    })();
    return this.obtener({ rol: 'admin', nombre: 'Administrador' }, nid);
  }

  async actualizar(nid: string, e: { nombre?: string; giro?: Giro; activo?: boolean; destino?: DestinoEntrada }): Promise<Negocio> {
    const f = this.filaNegocio(nid);
    if (!f) throw new ErrorMostrador(404, 'NEGOCIO_NO_ENCONTRADO', 'No existe ese negocio.');
    if (e.activo === false) this.exigirNoProtegido(nid, f.nombre);
    const destino = e.destino ? await this.resolverDestino(e.destino) : undefined;
    this.db
      .prepare(
        `UPDATE negocios SET nombre = ?, giro = ?, activo = ?, destino_modo = ?, destino_bank_account_id = ?, destino_alias = ?,
                             destino_verificado_en = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        e.nombre?.trim() || f.nombre,
        e.giro ?? f.giro,
        e.activo === undefined ? f.activo : e.activo ? 1 : 0,
        destino?.modo ?? f.destino_modo,
        destino ? destino.bankAccountId : f.destino_bank_account_id,
        destino ? destino.alias : f.destino_alias,
        destino ? destino.verificado : f.destino_verificado_en,
        this.ahora(),
        nid,
      );
    return this.obtener({ rol: 'admin', nombre: 'Administrador' }, nid);
  }

  /**
   * Reemplaza el catálogo. Los productos que ya no vienen se desactivan (no se borran):
   * las cotizaciones y cobros previos guardan su propia copia de nombre y precio.
   */
  reemplazarProductos(nid: string, productos: ProductoEntrada[]): Negocio {
    if (!this.filaNegocio(nid)) throw new ErrorMostrador(404, 'NEGOCIO_NO_ENCONTRADO', 'No existe ese negocio.');
    this.db.transaction(() => this.guardarProductos(nid, productos))();
    this.db.prepare('UPDATE negocios SET updated_at = ? WHERE id = ?').run(this.ahora(), nid);
    return this.obtener({ rol: 'admin', nombre: 'Administrador' }, nid);
  }

  private guardarProductos(nid: string, productos: ProductoEntrada[]) {
    if (productos.length > MAX_PRODUCTOS) throw new ErrorMostrador(400, 'SOLICITUD_INVALIDA', `Máximo ${MAX_PRODUCTOS} productos por negocio.`);
    const t = this.ahora();
    const existentes = new Map(
      (this.db.prepare('SELECT * FROM productos WHERE negocio_id = ?').all(nid) as FilaProducto[]).map((p) => [p.id, p]),
    );
    // El tope por cobro aplica también al catálogo: se valida todo antes de escribir.
    for (const p of productos) {
      if (p.activo !== false) this.cobros.exigirTope(aCentavos(p.precio), `El precio de ${p.nombre.trim() || 'un producto'}`);
    }
    const vistos = new Set<string>();
    productos.forEach((p, orden) => {
      const nombre = p.nombre.trim();
      if (!nombre) throw new ErrorMostrador(400, 'SOLICITUD_INVALIDA', 'Cada producto necesita nombre.');
      const precio = aCentavos(p.precio);
      const activo = p.activo === false ? 0 : 1;
      const categoria = p.categoria?.trim() || null;
      if (p.id && existentes.has(p.id)) {
        this.db
          .prepare('UPDATE productos SET nombre = ?, precio_cents = ?, activo = ?, orden = ?, categoria = ?, updated_at = ? WHERE id = ?')
          .run(nombre, precio, activo, orden, categoria, t, p.id);
        vistos.add(p.id);
      } else {
        const pid = id('prd');
        this.db
          .prepare(
            `INSERT INTO productos (id, negocio_id, nombre, precio_cents, activo, orden, categoria, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(pid, nid, nombre, precio, activo, orden, categoria, t, t);
        vistos.add(pid);
      }
    });
    for (const pid of existentes.keys()) {
      if (!vistos.has(pid)) this.db.prepare('UPDATE productos SET activo = 0, updated_at = ? WHERE id = ?').run(t, pid);
    }
  }

  // ---------- cotizar y confirmar ----------

  private aCotizacion(f: FilaCotizacion): Cotizacion {
    // Incluye eliminados: una cotización vieja se sigue pudiendo consultar.
    const n = this.db.prepare('SELECT * FROM negocios WHERE id = ?').get(f.negocio_id) as FilaNegocio;
    return {
      id: f.id,
      negocioId: f.negocio_id,
      negocio: n.nombre,
      tipo: f.tipo,
      referencia: f.referencia,
      detalle: f.detalle,
      lineas: JSON.parse(f.lineas) as LineaCotizacion[],
      total: aTexto(f.total_cents),
      moneda: 'MXN',
      concepto: f.concepto,
      cobro: this.modoCobro(n),
      creadaEn: iso(f.created_at)!,
      venceEn: iso(f.expires_at)!,
      cobroId: f.cobro_id,
    };
  }

  private filaCotizacion(p: Principal, cid: string): FilaCotizacion {
    const f = this.db.prepare('SELECT * FROM cotizaciones WHERE id = ?').get(cid) as FilaCotizacion | undefined;
    if (!f || !this.puedeUsar(p, f.negocio_id)) throw new ErrorMostrador(404, 'COTIZACION_NO_ENCONTRADA', `No existe la cotización ${cid}`);
    return f;
  }

  obtenerCotizacion(p: Principal, cid: string): Cotizacion {
    return this.aCotizacion(this.filaCotizacion(p, cid));
  }

  /** Calcula el importe con el catálogo actual. No llama a pey ni crea cobros. */
  cotizar(p: Principal, e: EntradaCotizar): Cotizacion {
    const n = this.filaNegocio(e.negocioId);
    if (!n || !n.activo || !this.puedeUsar(p, e.negocioId)) {
      throw new ErrorMostrador(404, 'NEGOCIO_NO_ENCONTRADO', 'No existe ese negocio o no tienes permiso para cobrar en él.');
    }
    if (e.articulos === undefined) return this.cotizarMonto(p, n, e);
    if (!e.articulos.length) throw new ErrorMostrador(400, 'SOLICITUD_INVALIDA', 'Indica al menos un artículo.');

    const catalogo = new Map(
      (this.db.prepare('SELECT * FROM productos WHERE negocio_id = ? AND activo = 1').all(n.id) as FilaProducto[]).map((x) => [x.id, x]),
    );
    const cantidades = new Map<string, number>();
    for (const a of e.articulos) {
      if (!Number.isInteger(a.cantidad) || a.cantidad < 1 || a.cantidad > MAX_CANTIDAD) {
        throw new ErrorMostrador(400, 'CANTIDAD_INVALIDA', `La cantidad debe ser un entero entre 1 y ${MAX_CANTIDAD}.`);
      }
      if (!catalogo.has(a.productoId)) {
        const disponibles = [...catalogo.values()].map((x) => `${x.nombre} (${x.id})`).join(', ') || 'ninguno';
        throw new ErrorMostrador(404, 'PRODUCTO_NO_ENCONTRADO', `El producto ${a.productoId} no está en el catálogo de ${n.nombre}. Disponibles: ${disponibles}.`);
      }
      cantidades.set(a.productoId, (cantidades.get(a.productoId) ?? 0) + a.cantidad);
    }

    let total = 0;
    const lineas: LineaCotizacion[] = [];
    for (const [pid, cantidad] of cantidades) {
      const prod = catalogo.get(pid)!;
      const subtotal = prod.precio_cents * cantidad;
      total += subtotal;
      lineas.push({ productoId: pid, nombre: prod.nombre, cantidad, precioUnitario: aTexto(prod.precio_cents), subtotal: aTexto(subtotal) });
    }
    if (total > MAX_CENTAVOS) throw new ErrorMostrador(400, 'MONTO_INVALIDO', `El total supera el máximo de $${aTexto(MAX_CENTAVOS)}.`);
    this.cobros.exigirTope(total, 'El total');

    const resumen =
      lineas.length === 1 && lineas[0] ? `${lineas[0].cantidad} ${lineas[0].nombre}` : `${lineas.reduce((s, l) => s + l.cantidad, 0)} artículos`;
    return this.guardarCotizacion(p, n, { tipo: 'catalogo', lineas, total, concepto: `${n.nombre}: ${resumen}` });
  }

  /**
   * Monto libre: el operador dicta el importe (el agente nunca lo inventa). La cuenta destino la
   * sigue decidiendo el negocio y el tope por cobro aplica igual que en el catálogo.
   */
  private cotizarMonto(p: Principal, n: FilaNegocio, e: { monto: unknown; referencia?: string; detalle?: string }): Cotizacion {
    let total: number;
    try {
      total = aCentavos(e.monto);
    } catch (err) {
      throw new ErrorMostrador(400, 'MONTO_INVALIDO', (err as Error).message);
    }
    this.cobros.exigirTope(total);
    const referencia = e.referencia?.trim() || null;
    const detalle = e.detalle?.trim() || null;
    const nombre = detalle ?? (referencia ? `Cobro ${referencia}` : 'Cobro');
    const lineas: LineaCotizacion[] = [{ productoId: null, nombre, cantidad: 1, precioUnitario: aTexto(total), subtotal: aTexto(total) }];
    return this.guardarCotizacion(p, n, { tipo: 'monto', lineas, total, concepto: `${n.nombre}: ${nombre}`, referencia, detalle });
  }

  private guardarCotizacion(
    p: Principal,
    n: FilaNegocio,
    c: { tipo: TipoCotizacion; lineas: LineaCotizacion[]; total: number; concepto: string; referencia?: string | null; detalle?: string | null },
  ): Cotizacion {
    const t = this.ahora();
    const cid = id('cot');
    this.db
      .prepare(
        `INSERT INTO cotizaciones (id, negocio_id, lineas, total_cents, concepto, creada_por, created_at, expires_at, tipo, referencia, detalle)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        cid,
        n.id,
        JSON.stringify(c.lineas),
        c.total,
        c.concepto.slice(0, 140),
        p.rol === 'admin' ? 'admin' : p.id,
        t,
        t + this.opciones.vigenciaCotizacionSegundos * 1000,
        c.tipo,
        c.referencia ?? null,
        c.detalle ?? null,
      );
    return this.obtenerCotizacion(p, cid);
  }

  /**
   * Genera el QR de una cotización que el operador ya confirmó. Idempotente: si la cotización
   * ya tiene cobro (pendiente, pagado, incierto…), lo devuelve sin llamar a pey otra vez.
   */
  /** canal liga: liga de pago de pey para compartir. Solo con la cuenta principal (pey no deja elegir cuenta en ligas). */
  async confirmar(p: Principal, cid: string, canal: Canal = 'qr'): Promise<{ cobro: Cobro; repetido: boolean }> {
    const f = this.filaCotizacion(p, cid);
    if (f.cobro_id) return { cobro: this.cobros.obtener(f.cobro_id), repetido: true };
    if (f.expires_at <= this.ahora()) {
      throw new ErrorMostrador(409, 'COTIZACION_VENCIDA', 'La cotización venció. Pide una nueva para usar los precios actuales.');
    }
    const n = this.filaNegocioOFalla(f.negocio_id);
    if (!n.activo) throw new ErrorMostrador(409, 'NEGOCIO_INACTIVO', `${n.nombre} está desactivado.`);
    if (n.destino_modo === 'ninguno') {
      throw new ErrorMostrador(
        409,
        'NEGOCIO_SOLO_COTIZACION',
        `${n.nombre} no tiene una cuenta de cobro autorizada: la cotización es solo informativa y no se puede generar un QR.`,
      );
    }
    if (canal === 'liga' && n.destino_modo !== 'principal') {
      throw new ErrorMostrador(
        409,
        'LIGA_SOLO_CUENTA_PRINCIPAL',
        `${n.nombre} cobra a otra cuenta, y las ligas de pago de pey siempre depositan en la cuenta principal. Cobra con QR.`,
      );
    }
    try {
      const cobro = await this.cobros.crear(
        { monto: aTexto(f.total_cents), concepto: f.concepto, referencia: f.referencia ?? f.id },
        { negocioId: n.id, cotizacionId: f.id, bankAccountId: n.destino_bank_account_id ?? undefined, canal },
      );
      return { cobro, repetido: false };
    } catch (err) {
      // Dos confirmaciones simultáneas: la segunda devuelve el cobro de la primera.
      if (err instanceof ErrorMostrador && err.codigo === 'COTIZACION_YA_CONFIRMADA') {
        const actual = this.filaCotizacion(p, cid);
        return { cobro: this.cobros.obtener(actual.cobro_id!), repetido: true };
      }
      throw err;
    }
  }

  // ---------- operadores ----------

  private aOperador(f: { id: string; nombre: string; activo: number; created_at: number }): Operador {
    const negocios = (this.db
        .prepare(
          'SELECT o.negocio_id FROM operador_negocios o JOIN negocios n ON n.id = o.negocio_id WHERE o.operador_id = ? AND n.eliminado_en IS NULL',
        ).all(f.id) as { negocio_id: string }[]).map(
      (x) => x.negocio_id,
    );
    return { id: f.id, nombre: f.nombre, activo: !!f.activo, negocios, protegido: this.esProtegido(f.id), creadoEn: iso(f.created_at)! };
  }

  listarOperadores(): Operador[] {
    return (this.db.prepare('SELECT * FROM operadores WHERE eliminado_en IS NULL ORDER BY created_at').all() as any[]).map((f) =>
      this.aOperador(f),
    );
  }

  private filaOperador(oid: string): any {
    const f = this.db.prepare('SELECT * FROM operadores WHERE id = ? AND eliminado_en IS NULL').get(oid);
    if (!f) throw new ErrorMostrador(404, 'OPERADOR_NO_ENCONTRADO', 'No existe ese operador.');
    return f;
  }

  private exigirNegocios(ids: string[]) {
    for (const nid of ids) {
      if (!this.filaNegocio(nid)) throw new ErrorMostrador(404, 'NEGOCIO_NO_ENCONTRADO', `No existe el negocio ${nid}.`);
    }
  }

  /** Devuelve el token una sola vez: solo se guarda su hash. */
  crearOperador(e: { nombre: string; negocios: string[] }): { operador: Operador; token: string } {
    this.exigirNegocios(e.negocios);
    const token = `op_${randomBytes(24).toString('hex')}`;
    const oid = id('opr');
    this.db.transaction(() => {
      this.db
        .prepare('INSERT INTO operadores (id, nombre, token_hash, activo, created_at) VALUES (?, ?, ?, 1, ?)')
        .run(oid, e.nombre.trim(), hashToken(token), this.ahora());
      const ins = this.db.prepare('INSERT OR IGNORE INTO operador_negocios (operador_id, negocio_id) VALUES (?, ?)');
      for (const nid of e.negocios) ins.run(oid, nid);
    })();
    const f = this.db.prepare('SELECT * FROM operadores WHERE id = ?').get(oid) as any;
    return { operador: this.aOperador(f), token };
  }

  /** Cambia nombre y negocios; el token no cambia. */
  editarOperador(oid: string, e: { nombre?: string; negocios?: string[] }): Operador {
    this.filaOperador(oid);
    if (e.negocios) this.exigirNegocios(e.negocios);
    this.db.transaction(() => {
      if (e.nombre !== undefined) this.db.prepare('UPDATE operadores SET nombre = ? WHERE id = ?').run(e.nombre.trim(), oid);
      if (e.negocios) {
        this.db.prepare('DELETE FROM operador_negocios WHERE operador_id = ?').run(oid);
        const ins = this.db.prepare('INSERT OR IGNORE INTO operador_negocios (operador_id, negocio_id) VALUES (?, ?)');
        for (const nid of e.negocios) ins.run(oid, nid);
      }
    })();
    return this.aOperador(this.filaOperador(oid));
  }

  /** Token nuevo para el mismo operador; se devuelve una sola vez y el anterior deja de funcionar. */
  regenerarToken(oid: string): { operador: Operador; token: string } {
    const f = this.filaOperador(oid);
    if (!f.activo) throw new ErrorMostrador(409, 'OPERADOR_INACTIVO', `${f.nombre} no tiene acceso; crea un operador nuevo.`);
    const token = `op_${randomBytes(24).toString('hex')}`;
    this.db.prepare('UPDATE operadores SET token_hash = ? WHERE id = ?').run(hashToken(token), oid);
    return { operador: this.aOperador(this.filaOperador(oid)), token };
  }

  /** Revoca el token y lo quita de la lista; el historial de sus cobros se conserva. */
  eliminarOperador(oid: string): { eliminado: true; id: string } {
    const f = this.filaOperador(oid);
    this.exigirNoProtegido(oid, f.nombre);
    this.db.prepare('UPDATE operadores SET activo = 0, eliminado_en = ? WHERE id = ?').run(this.ahora(), oid);
    return { eliminado: true, id: oid };
  }

  /** Deja de existir para la app, el MCP y los operadores; los cobros pasados y pendientes siguen su curso. */
  eliminar(nid: string): { eliminado: true; id: string } {
    const f = this.filaNegocioOFalla(nid);
    this.exigirNoProtegido(nid, f.nombre);
    this.db.prepare('UPDATE negocios SET activo = 0, eliminado_en = ?, updated_at = ? WHERE id = ?').run(this.ahora(), this.ahora(), nid);
    return { eliminado: true, id: nid };
  }

  /** Operador activo dueño de ese token, o null. */
  autenticarOperador(token: string): Principal | null {
    const f = this.db.prepare('SELECT * FROM operadores WHERE token_hash = ? AND activo = 1').get(hashToken(token)) as any;
    if (!f) return null;
    const o = this.aOperador(f);
    return { rol: 'operador', id: o.id, nombre: o.nombre, negocios: o.negocios };
  }
}
