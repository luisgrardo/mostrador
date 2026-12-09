import type { Db } from './db.js';
import { ErrorMostrador } from './errors.js';
import { aTexto } from './money.js';
import type { Principal } from './negocios.js';

/** El día del comercio se cuenta en la hora de la Ciudad de México, no en UTC. */
export const ZONA = 'America/Mexico_City';

const formatoDia = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' });
const formatoPartes = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONA,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

/** [año, mes, día] de "AAAA-MM-DD" (ya validada). */
function partes(fecha: string): [number, number, number] {
  const [a = 0, m = 1, d = 1] = fecha.split('-').map(Number);
  return [a, m, d];
}

/** "2026-12-09" del instante t en la Ciudad de México. */
export function diaEnMexico(t: number): string {
  return formatoDia.format(t);
}

/** Diferencia (ms) entre la hora local de la zona y UTC en el instante t. */
function desfase(t: number): number {
  const p: Record<string, number> = {};
  for (const x of formatoPartes.formatToParts(t)) p[x.type] = Number(x.value);
  const n = (k: string) => p[k] ?? 0;
  const local = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
  return local - Math.floor(t / 1000) * 1000;
}

/** Medianoche local de "AAAA-MM-DD" en la Ciudad de México, en epoch ms. */
function medianoche(fecha: string): number {
  const [a, m, d] = partes(fecha);
  const utc = Date.UTC(a, m - 1, d);
  // Dos pasadas por si el desfase cambia ese día.
  const t1 = utc - desfase(utc);
  return utc - desfase(t1);
}

export function rangoDelDia(fecha: string): { desde: number; hasta: number } {
  const [a, m, d] = partes(fecha);
  const siguiente = new Date(Date.UTC(a, m - 1, d + 1)).toISOString().slice(0, 10);
  return { desde: medianoche(fecha), hasta: medianoche(siguiente) };
}

export function fechaValida(fecha: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return false;
  const [a, m, d] = partes(fecha);
  const x = new Date(Date.UTC(a, m - 1, d));
  return x.getUTCFullYear() === a && x.getUTCMonth() === m - 1 && x.getUTCDate() === d;
}

interface Fila {
  amount_cents: number;
  status: string;
  paid_at: number | null;
  created_at: number;
  negocio_id: string | null;
  negocio: string | null;
  quien: string;
}

interface Acumulado {
  pagadoCents: number;
  pagados: number;
  pendienteCents: number;
  pendientes: number;
}

const vacio = (): Acumulado => ({ pagadoCents: 0, pagados: 0, pendienteCents: 0, pendientes: 0 });

const salida = (a: Acumulado) => ({
  pagado: { total: aTexto(a.pagadoCents), cobros: a.pagados },
  pendiente: { total: aTexto(a.pendienteCents), cobros: a.pendientes },
});

/**
 * Resumen del día calculado en el servidor (centavos enteros).
 * - pagado: cobros pagados ese día (por hora de pago).
 * - pendiente: cobros creados ese día que siguen pendientes o sin confirmar.
 * - quién cobró: quien creó la cotización (cotizaciones.creada_por). Los cobros directos
 *   (POST /charges) solo los crea el dueño.
 * Un operador ve únicamente los cobros que él generó.
 */
export class ServicioResumen {
  constructor(
    private readonly db: Db,
    private readonly ahora: () => number = Date.now,
  ) {}

  delDia(p: Principal, opciones: { fecha?: string; negocioId?: string } = {}) {
    const fecha = opciones.fecha ?? diaEnMexico(this.ahora());
    if (!fechaValida(fecha)) throw new ErrorMostrador(400, 'FECHA_INVALIDA', 'La fecha debe tener formato AAAA-MM-DD.');
    const { desde, hasta } = rangoDelDia(fecha);

    const cond = ['((c.paid_at >= @desde AND c.paid_at < @hasta) OR (c.created_at >= @desde AND c.created_at < @hasta))'];
    if (p.rol === 'operador') cond.push("COALESCE(q.creada_por, 'admin') = @quien");
    if (opciones.negocioId) cond.push('c.negocio_id = @negocioId');
    const filas = this.db
      .prepare(
        `SELECT c.amount_cents, c.status, c.paid_at, c.created_at, c.negocio_id, n.nombre AS negocio,
                COALESCE(q.creada_por, 'admin') AS quien
           FROM charges c
           LEFT JOIN cotizaciones q ON q.cobro_id = c.id
           LEFT JOIN negocios n ON n.id = c.negocio_id
          WHERE ${cond.join(' AND ')}`,
      )
      .all({
        desde,
        hasta,
        quien: p.rol === 'operador' ? p.id : null,
        negocioId: opciones.negocioId ?? null,
      }) as Fila[];

    const total = vacio();
    const porPersona = new Map<string, Acumulado>();
    const porNegocio = new Map<string, Acumulado & { nombre: string }>();
    const sumar = (a: Acumulado, f: Fila, pagado: boolean) => {
      if (pagado) {
        a.pagadoCents += f.amount_cents;
        a.pagados += 1;
      } else {
        a.pendienteCents += f.amount_cents;
        a.pendientes += 1;
      }
    };
    for (const f of filas) {
      const pagado = f.status === 'pagado' && f.paid_at !== null && f.paid_at >= desde && f.paid_at < hasta;
      const pendiente =
        (f.status === 'pendiente' || f.status === 'incierto') && f.created_at >= desde && f.created_at < hasta;
      if (!pagado && !pendiente) continue;
      sumar(total, f, pagado);
      if (!porPersona.has(f.quien)) porPersona.set(f.quien, vacio());
      sumar(porPersona.get(f.quien)!, f, pagado);
      const nid = f.negocio_id ?? 'directo';
      if (!porNegocio.has(nid)) porNegocio.set(nid, { ...vacio(), nombre: f.negocio ?? 'Cobro directo' });
      sumar(porNegocio.get(nid)!, f, pagado);
    }

    const nombres = new Map(
      (this.db.prepare('SELECT id, nombre FROM operadores').all() as { id: string; nombre: string }[]).map((o) => [o.id, o.nombre]),
    );
    const orden = <T extends { pagado: { total: string } }>(xs: T[]) =>
      xs.sort((a, b) => Number(b.pagado.total) - Number(a.pagado.total));

    return {
      fecha,
      zona: ZONA,
      desde: new Date(desde).toISOString(),
      hasta: new Date(hasta).toISOString(),
      ...salida(total),
      porPersona: orden(
        [...porPersona].map(([id, a]) => ({
          id,
          nombre: id === 'admin' ? 'Dueño' : (nombres.get(id) ?? 'Operador eliminado'),
          ...salida(a),
        })),
      ),
      porNegocio: orden([...porNegocio].map(([id, a]) => ({ id, nombre: a.nombre, ...salida(a) }))),
    };
  }
}
