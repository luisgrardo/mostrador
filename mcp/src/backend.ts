/** Cliente HTTP mínimo del backend de Mostrador. El MCP no guarda secretos de pey: solo el token de Mostrador. */

export interface Pago {
  transactionId: string;
  monto: string;
  pagadoEn: string;
  claveRastreo: string | null;
  origen: string;
}

export interface Cobro {
  id: string;
  monto: string;
  moneda: 'MXN';
  concepto: string;
  referencia: string | null;
  estado: 'pendiente' | 'pagado' | 'cancelado' | 'expirado' | 'error' | 'incierto';
  alerta: string | null;
  proveedor: string;
  /** qr: QR en el mostrador · liga: liga de pago de pey para compartir. */
  canal?: 'qr' | 'liga';
  qr: string | null;
  liga?: string | null;
  idPey: string | null;
  error: { codigo: string; mensaje: string } | null;
  creadoEn: string;
  actualizadoEn: string;
  expiraEn: string;
  pagadoEn: string | null;
  canceladoEn: string | null;
  negocioId?: string | null;
  cotizacionId?: string | null;
  pagos: Pago[];
}

/** real: QR CoDi de verdad · simulado: backend en modo desarrollo · solo_cotizacion: sin cuenta de cobro autorizada. */
export type ModoCobro = 'real' | 'simulado' | 'solo_cotizacion';

export interface Negocio {
  id: string;
  nombre: string;
  tipo: string;
  cobro: ModoCobro;
  destino: { modo: string; descripcion: string };
  activo: boolean;
  productos: { id: string; nombre: string; precio: string; activo: boolean; categoria?: string | null }[];
}

export interface Cotizacion {
  id: string;
  negocioId: string;
  negocio: string;
  /** catalogo: artículos del catálogo; monto: monto libre dictado por el operador. */
  tipo?: 'catalogo' | 'monto';
  referencia?: string | null;
  detalle?: string | null;
  lineas: { productoId: string | null; nombre: string; cantidad: number; precioUnitario: string; subtotal: string }[];
  total: string;
  moneda: 'MXN';
  concepto: string;
  cobro: ModoCobro;
  venceEn: string;
  cobroId: string | null;
}

export class ErrorBackend extends Error {
  constructor(
    public readonly status: number,
    public readonly codigo: string,
    mensaje: string,
  ) {
    super(mensaje);
  }
}

export interface TotalResumen {
  pagado: { total: string; cobros: number };
  pendiente: { total: string; cobros: number };
}

/** Resumen del día calculado por el backend (hora de la Ciudad de México). */
export interface ResumenDia extends TotalResumen {
  fecha: string;
  zona: string;
  porPersona: ({ id: string; nombre: string } & TotalResumen)[];
  porNegocio: ({ id: string; nombre: string } & TotalResumen)[];
}

export interface ClienteBackend {
  listarNegocios(): Promise<Negocio[]>;
  cotizar(
    d:
      | { negocioId: string; articulos: { productoId: string; cantidad: number }[] }
      | { negocioId: string; monto: string; referencia?: string; detalle?: string },
  ): Promise<Cotizacion>;
  /** Idempotente: si la cotización ya tiene cobro, el backend lo devuelve con repetido = true. */
  confirmar(cotizacionId: string, canal?: 'qr' | 'liga'): Promise<{ cobro: Cobro; repetido: boolean }>;
  consultarCobro(id: string): Promise<Cobro>;
  listarCobros(f: { estado?: string; limite?: number }): Promise<Cobro[]>;
  cancelarCobro(id: string): Promise<Cobro>;
  resumenDia(f: { fecha?: string }): Promise<ResumenDia>;
}

export function crearClienteBackend(baseUrl: string, token: string, fetchImpl: typeof fetch = fetch): ClienteBackend {
  async function llamar<T>(metodo: 'GET' | 'POST', ruta: string, cuerpo?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetchImpl(new URL(ruta, baseUrl), {
        method: metodo,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(cuerpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new ErrorBackend(0, 'BACKEND_INALCANZABLE', `No se pudo contactar al backend de Mostrador en ${baseUrl}`);
    }
    const json: any = await res.json().catch(() => undefined);
    if (!res.ok) {
      throw new ErrorBackend(
        res.status,
        json?.error?.codigo ?? 'ERROR_BACKEND',
        json?.error?.mensaje ?? `El backend respondió HTTP ${res.status}`,
      );
    }
    return json as T;
  }

  const id = (s: string) => encodeURIComponent(s);
  return {
    listarNegocios: async () => (await llamar<{ negocios: Negocio[] }>('GET', '/negocios')).negocios,
    cotizar: (d) => llamar<Cotizacion>('POST', '/cotizaciones', d),
    confirmar: (c, canal) =>
      llamar<{ cobro: Cobro; repetido: boolean }>('POST', `/cotizaciones/${id(c)}/confirmar`, canal ? { canal } : undefined),
    consultarCobro: (c) => llamar<Cobro>('GET', `/charges/${id(c)}`),
    listarCobros: async (f) => {
      const qs = new URLSearchParams();
      if (f.estado) qs.set('estado', f.estado);
      if (f.limite) qs.set('limite', String(f.limite));
      const q = qs.toString();
      return (await llamar<{ cobros: Cobro[] }>('GET', `/charges${q ? `?${q}` : ''}`)).cobros;
    },
    cancelarCobro: (c) => llamar<Cobro>('POST', `/charges/${id(c)}/cancel`),
    resumenDia: (f) => llamar<ResumenDia>('GET', `/resumen${f.fecha ? `?fecha=${id(f.fecha)}` : ''}`),
  };
}
