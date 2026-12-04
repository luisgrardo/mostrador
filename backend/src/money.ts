// Dinero en Mostrador: hacia afuera siempre string decimal con 2 decimales ("150.00"),
// por dentro centavos enteros. Nunca se hace aritmética con floats.

const MONTO_RE = /^(0|[1-9]\d{0,8})(\.\d{1,2})?$/;

/** Monto máximo por cobro (pey acepta hasta 1,000,000 MXN en push; usamos el mismo tope). */
export const MAX_CENTAVOS = 1_000_000_00;

export class MontoInvalidoError extends Error {}

/**
 * Convierte un monto recibido ("150", "150.5", "150.50" o el número 150.5) a centavos.
 * Rechaza montos <= 0, con más de 2 decimales, negativos, notación científica o por encima del máximo.
 */
export function aCentavos(valor: unknown): number {
  let texto: string;
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor)) throw new MontoInvalidoError('El monto debe ser un número finito');
    texto = String(valor);
  } else if (typeof valor === 'string') {
    texto = valor.trim();
  } else {
    throw new MontoInvalidoError('El monto es obligatorio');
  }
  const m = MONTO_RE.exec(texto);
  if (!m) {
    throw new MontoInvalidoError(
      'Monto inválido: usa un número positivo con máximo 2 decimales, por ejemplo "150.00"',
    );
  }
  const enteros = Number(m[1]);
  const dec = (m[2] ?? '').slice(1).padEnd(2, '0');
  const centavos = enteros * 100 + Number(dec || '0');
  if (centavos <= 0) throw new MontoInvalidoError('El monto debe ser mayor a 0');
  if (centavos > MAX_CENTAVOS) throw new MontoInvalidoError('El monto máximo por cobro es 1000000.00');
  return centavos;
}

/** 15050 -> "150.50" */
export function aTexto(centavos: number): string {
  if (!Number.isSafeInteger(centavos)) throw new Error('Centavos inválidos');
  const signo = centavos < 0 ? '-' : '';
  const abs = Math.abs(centavos);
  return `${signo}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** Monto para el API de pey, que recibe `number` en pesos. 15050 -> 150.5 (exacto vía string). */
export function aNumeroPey(centavos: number): number {
  return Number(aTexto(centavos));
}

/**
 * Monto que llega de pey (number en pesos) a centavos, redondeando al centavo
 * a partir de su representación decimal, sin multiplicar floats.
 */
export function desdeNumeroPey(valor: number): number {
  if (!Number.isFinite(valor)) throw new MontoInvalidoError('Monto de pey inválido');
  const [ent, dec = ''] = Math.abs(valor).toFixed(2).split('.');
  const c = Number(ent) * 100 + Number(dec);
  return valor < 0 ? -c : c;
}
