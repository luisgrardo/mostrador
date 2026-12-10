import Database from 'better-sqlite3';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { abrirDb } from '../src/db.js';
import { ErrorMostrador } from '../src/errors.js';
import type { PaymentProvider } from '../src/pey/types.js';
import { auth, crearEntorno } from './helpers.js';

/** Proveedor que no responde a tiempo: no sabemos si pey creó el QR. */
const sinRespuesta: PaymentProvider = {
  nombre: 'pey',
  crearQr: async () => {
    throw new ErrorMostrador(502, 'PEY_INALCANZABLE', 'pey no respondió a tiempo', undefined, true);
  },
  pagosDeQr: async () => [],
  crearLiga: async () => {
    throw new ErrorMostrador(502, 'PEY_INALCANZABLE', 'pey no respondió a tiempo', undefined, true);
  },
  pagosDeLiga: async () => [],
  verificarCuenta: async (id) => ({ bankAccountId: id, alias: '', clabeUltimos4: '', estadoCodi: 'ACTIVE' }),
};

describe('cobro incierto (timeout al crear el QR)', () => {
  it('queda "incierto" con 202, sin QR y sin invitar a reintentar', async () => {
    const e = crearEntorno({ proveedor: sinRespuesta });
    const r = await e.crearCobro();
    expect(r.status).toBe(202);
    expect(r.body.estado).toBe('incierto');
    expect(r.body.qr).toBeNull();
    expect(r.body.error.codigo).toBe('PEY_INALCANZABLE');
    expect(r.body.error.mensaje).toMatch(/No generes otro a ciegas/);
  });

  it('un error definitivo de pey sigue siendo "error"', async () => {
    const e = crearEntorno({
      proveedor: {
        ...sinRespuesta,
        crearQr: async () => {
          throw new ErrorMostrador(422, 'CODI_NO_HABILITADO', 'sin CoDi');
        },
      },
    });
    const r = await e.crearCobro();
    expect(r.status).toBe(422);
    expect(r.body.cobro.estado).toBe('error');
  });

  it('si llega un pago a un cobro incierto, se aplica por la metadata', async () => {
    const e = crearEntorno({ proveedor: sinRespuesta });
    const { body } = await e.crearCobro({ monto: '80.00', concepto: 'Taquilla' });
    const r = e.cobros.registrarPago({
      cobroId: body.id,
      providerRef: 'IDC-desconocido',
      transactionId: 'tx-1',
      amountCents: 8000,
      paidAt: e.reloj.t,
      origen: 'webhook',
    });
    expect(r.resultado).toBe('aplicado');
    expect(r.cobro?.estado).toBe('pagado');
    expect(r.cobro?.alerta).toBeNull();
  });

  it('se puede cancelar; un pago tardío queda con alerta', async () => {
    const e = crearEntorno({ proveedor: sinRespuesta });
    const { body } = await e.crearCobro();
    const c = await e.app.inject({ method: 'POST', url: `/charges/${body.id}/cancel`, headers: auth });
    expect(c.json().estado).toBe('cancelado');
    const r = e.cobros.registrarPago({
      cobroId: body.id,
      transactionId: 'tx-2',
      amountCents: 15050,
      paidAt: e.reloj.t,
      origen: 'webhook',
    });
    expect(r.cobro?.alerta).toBe('pago_tras_cancelacion');
  });

  it('vence como cualquier cobro pendiente', async () => {
    const e = crearEntorno({ proveedor: sinRespuesta });
    const { body } = await e.crearCobro();
    e.reloj.t += 601_000;
    e.cobros.expirarVencidos();
    expect((await e.obtener(body.id)).estado).toBe('expirado');
  });
});

describe('migración v2', () => {
  it('conserva los cobros de una base v1 y agrega el estado incierto', () => {
    const ruta = join(mkdtempSync(join(tmpdir(), 'mostrador-')), 'v1.db');
    const v1 = new Database(ruta);
    v1.exec(`
      CREATE TABLE charges (id TEXT PRIMARY KEY, amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
        currency TEXT NOT NULL DEFAULT 'MXN', concept TEXT NOT NULL, reference TEXT,
        status TEXT NOT NULL CHECK (status IN ('pendiente','pagado','cancelado','expirado','error')),
        alert TEXT, provider TEXT NOT NULL, provider_ref TEXT, qr_string TEXT, error_code TEXT, error_message TEXT,
        provider_request_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
        paid_at INTEGER, cancelled_at INTEGER);
      CREATE TABLE payments (transaction_id TEXT PRIMARY KEY, charge_id TEXT NOT NULL REFERENCES charges(id),
        amount_cents INTEGER NOT NULL, paid_at INTEGER NOT NULL, tracking_key TEXT,
        source TEXT NOT NULL CHECK (source IN ('webhook','conciliacion')), created_at INTEGER NOT NULL);
      INSERT INTO charges (id, amount_cents, concept, status, provider, created_at, updated_at, expires_at)
        VALUES ('cob_viejo', 16000, 'Mesa 6', 'pagado', 'pey', 1, 1, 2);
      INSERT INTO payments VALUES ('tx-viejo', 'cob_viejo', 16000, 1, NULL, 'webhook', 1);
    `);
    v1.close();

    const db = abrirDb(ruta);
    expect(db.pragma('user_version', { simple: true })).toBe(6);
    const fila = db.prepare('SELECT * FROM charges WHERE id = ?').get('cob_viejo') as any;
    expect(fila.amount_cents).toBe(16000);
    expect(fila.negocio_id).toBeNull();
    expect(() => db.prepare("UPDATE charges SET status = 'incierto' WHERE id = 'cob_viejo'").run()).not.toThrow();
    expect((db.prepare('SELECT count(*) n FROM payments').get() as any).n).toBe(1);
    db.close();
    // Abrirla otra vez no vuelve a migrar.
    abrirDb(ruta).close();
  });
});
