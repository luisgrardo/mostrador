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
  estado: 'pendiente' | 'pagado' | 'cancelado' | 'expirado' | 'error';
  alerta: string | null;
  proveedor: string;
  qr: string | null;
  idPey: string | null;
  error: { codigo: string; mensaje: string } | null;
  creadoEn: string;
  actualizadoEn: string;
  expiraEn: string;
  pagadoEn: string | null;
  canceladoEn: string | null;
  pagos: Pago[];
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

export interface ClienteBackend {
  crearCobro(d: { monto: string; concepto: string; referencia?: string }): Promise<Cobro>;
  consultarCobro(id: string): Promise<Cobro>;
  listarCobros(f: { estado?: string; limite?: number }): Promise<Cobro[]>;
  cancelarCobro(id: string): Promise<Cobro>;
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
    crearCobro: (d) => llamar<Cobro>('POST', '/charges', d),
    consultarCobro: (c) => llamar<Cobro>('GET', `/charges/${id(c)}`),
    listarCobros: async (f) => {
      const qs = new URLSearchParams();
      if (f.estado) qs.set('estado', f.estado);
      if (f.limite) qs.set('limite', String(f.limite));
      const q = qs.toString();
      return (await llamar<{ cobros: Cobro[] }>('GET', `/charges${q ? `?${q}` : ''}`)).cobros;
    },
    cancelarCobro: (c) => llamar<Cobro>('POST', `/charges/${id(c)}/cancel`),
  };
}
