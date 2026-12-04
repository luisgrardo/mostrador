import { z } from 'zod';

const MONTO_RE = /^(0|[1-9]\d{0,8})(\.\d{1,2})?$/;
const MAX_CENTAVOS = 1_000_000_00;

/**
 * Monto en pesos MXN. Acepta "150", "150.5", "150.50" o el número 150.5 y lo normaliza a "150.50".
 * Rechaza montos <= 0, con más de 2 decimales, negativos o mayores a 1,000,000.
 */
export const esquemaMonto = z
  .union([z.string(), z.number()], {
    errorMap: () => ({ message: 'monto debe ser un número o texto, por ejemplo "150.00"' }),
  })
  .transform((v, ctx) => {
    const texto = typeof v === 'number' ? String(v) : v.trim();
    const m = MONTO_RE.exec(texto);
    if (!m) {
      ctx.addIssue({
        code: 'custom',
        message: `Monto inválido "${texto}": debe ser positivo y tener máximo 2 decimales, por ejemplo "150.00"`,
      });
      return z.NEVER;
    }
    const centavos = Number(m[1]) * 100 + Number((m[2] ?? '').slice(1).padEnd(2, '0') || '0');
    if (centavos <= 0) {
      ctx.addIssue({ code: 'custom', message: 'El monto debe ser mayor a 0' });
      return z.NEVER;
    }
    if (centavos > MAX_CENTAVOS) {
      ctx.addIssue({ code: 'custom', message: 'El monto máximo por cobro es 1000000.00' });
      return z.NEVER;
    }
    return `${Math.floor(centavos / 100)}.${String(centavos % 100).padStart(2, '0')}`;
  });
