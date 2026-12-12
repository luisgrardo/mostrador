import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';

const esquema = z
  .object({
    PROVIDER: z.enum(['pey', 'mock']).default('mock'),
    PEY_API_KEY: z.string().optional().default(''),
    PEY_WEBHOOK_SECRET: z.string().optional().default(''),
    PEY_BASE_URL: z.string().url().default('https://api.pey.mx'),
    PEY_BANK_ACCOUNT_ID: z.string().optional().default(''),
    MOSTRADOR_TOKEN: z.string().min(16, 'MOSTRADOR_TOKEN debe tener al menos 16 caracteres'),
    PORT: z.coerce.number().int().positive().default(8080),
    HOST: z.string().default('0.0.0.0'),
    PUBLIC_URL: z.string().url().default('http://localhost:8080'),
    DATABASE_PATH: z.string().default('./data/mostrador.db'),
    CHARGE_EXPIRATION_SECONDS: z.coerce.number().int().min(360).default(600),
    RECONCILE_INTERVAL_SECONDS: z.coerce.number().int().min(0).default(20),
    MOCK_PAY_AFTER_SECONDS: z.coerce.number().min(0).default(8),
    LOG_LEVEL: z.string().default('info'),
    // Orígenes permitidos para la vista previa web, separados por coma. Vacío = sin CORS.
    CORS_ORIGINS: z.string().optional().default(''),
    // Tope por cobro, como monto ("1.00"). Vacío = el máximo general de 1000000.00.
    MAX_COBRO: z.string().optional().default(''),
    // "0" bloquea cobros nuevos (webhooks, conciliación y consultas siguen funcionando).
    COBROS_ACTIVOS: z.enum(['0', '1']).default('1'),
    // Lectura de fotos de menú con Claude. Sin llave: solo con PROVIDER=mock se usa el lector de prueba.
    ANTHROPIC_API_KEY: z.string().optional().default(''),
    MENU_IA_MODELO: z.string().optional().default('claude-opus-5-5'),
    // Ids de negocios y operadores de la demo que no se pueden eliminar ni desactivar, separados por coma.
    PROTEGIDOS: z.string().optional().default(''),
  })
  .superRefine((c, ctx) => {
    if (c.MAX_COBRO && !/^(0|[1-9]\d{0,6})(\.\d{1,2})?$/.test(c.MAX_COBRO.trim())) {
      ctx.addIssue({ code: 'custom', path: ['MAX_COBRO'], message: 'MAX_COBRO debe ser un monto como "1.00"' });
    }
    if (c.PROVIDER === 'pey') {
      if (!c.PEY_API_KEY) ctx.addIssue({ code: 'custom', message: 'PEY_API_KEY es obligatoria con PROVIDER=pey' });
      if (!c.PEY_WEBHOOK_SECRET.startsWith('whsec_'))
        ctx.addIssue({ code: 'custom', message: 'PEY_WEBHOOK_SECRET (whsec_...) es obligatorio con PROVIDER=pey' });
    }
  });

export type Config = z.infer<typeof esquema>;

/** Secreto temporal con formato Standard Webhooks, solo para modo mock. */
export function generarSecretoMock(): string {
  return `whsec_${randomBytes(24).toString('base64')}`;
}

export function cargarConfig(env: NodeJS.ProcessEnv = process.env): Config {
  if (env === process.env && existsSync('.env')) process.loadEnvFile('.env');
  const r = esquema.safeParse(env);
  if (!r.success) {
    // Solo mostramos los mensajes, nunca los valores.
    const errores = r.error.issues.map((i) => `- ${i.path.join('.') || 'config'}: ${i.message}`).join('\n');
    throw new Error(`Configuración inválida:\n${errores}`);
  }
  const c = r.data;
  if (c.PROVIDER === 'mock' && !c.PEY_WEBHOOK_SECRET) c.PEY_WEBHOOK_SECRET = generarSecretoMock();
  return c;
}
