import { construirApp } from '../src/app.js';
import { generarSecretoMock } from '../src/config.js';
import { abrirDb } from '../src/db.js';
import { MockProvider } from '../src/pey/mock.js';
import type { LectorMenu } from '../src/menu-ia.js';
import type { PaymentProvider } from '../src/pey/types.js';

export const TOKEN = 'token-de-pruebas-0123456789abcdef';
export const auth = { authorization: `Bearer ${TOKEN}` };

export interface Entrega {
  cuerpo: string;
  headers: Record<string, string>;
}

/** App en memoria con reloj controlable. El mock entrega sus webhooks vía app.inject. */
export function crearEntorno(
  opts: { proveedor?: PaymentProvider; perderWebhooks?: boolean; config?: { MAX_COBRO?: string; COBROS_ACTIVOS?: '0' | '1'; PROTEGIDOS?: string };
    lectorMenu?: LectorMenu | null;
  } = {},
) {
  const reloj = { t: Date.UTC(2026, 11, 4, 18, 0, 0) };
  const secreto = generarSecretoMock();
  const entregas: Entrega[] = [];
  const db = abrirDb(':memory:');
  let enviarWebhook: (e: Entrega) => Promise<{ statusCode: number; json: () => any }> = async () => {
    throw new Error('app no lista');
  };

  const { app, cobros, proveedor } = construirApp({
    config: { MOSTRADOR_TOKEN: TOKEN, PEY_WEBHOOK_SECRET: secreto, CHARGE_EXPIRATION_SECONDS: 600, ...opts.config },
    db,
    ahora: () => reloj.t,
    lectorMenu: opts.lectorMenu,
    crearProveedor: () =>
      opts.proveedor ??
      new MockProvider(
        secreto,
        async (cuerpo, headers) => {
          entregas.push({ cuerpo, headers });
          if (opts.perderWebhooks) return;
          const r = await enviarWebhook({ cuerpo, headers });
          if (r.statusCode !== 200) throw new Error(`webhook ${r.statusCode}`);
        },
        0,
      ),
  });

  if (proveedor instanceof MockProvider) proveedor.ahora = () => reloj.t;
  enviarWebhook = (e) => app.inject({ method: 'POST', url: '/webhooks/pey', headers: e.headers, payload: e.cuerpo });

  async function crearCobro(cuerpo: Record<string, unknown> = { monto: '150.50', concepto: 'Mesa 4' }) {
    const r = await app.inject({ method: 'POST', url: '/charges', headers: auth, payload: cuerpo });
    return { status: r.statusCode, body: r.json() };
  }

  async function obtener(id: string) {
    return (await app.inject({ method: 'GET', url: `/charges/${id}`, headers: auth })).json();
  }

  return {
    app,
    db,
    cobros,
    proveedor,
    mock: proveedor as MockProvider,
    secreto,
    reloj,
    entregas,
    enviarWebhook,
    crearCobro,
    obtener,
  };
}
