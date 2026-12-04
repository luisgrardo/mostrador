import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Db = Database.Database;

export function abrirDb(ruta: string): Db {
  if (ruta !== ':memory:') mkdirSync(dirname(ruta), { recursive: true });
  const db = new Database(ruta);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrar(db);
  return db;
}

function migrar(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS charges (
      id               TEXT PRIMARY KEY,
      amount_cents     INTEGER NOT NULL CHECK (amount_cents > 0),
      currency         TEXT NOT NULL DEFAULT 'MXN',
      concept          TEXT NOT NULL,
      reference        TEXT,
      status           TEXT NOT NULL CHECK (status IN ('pendiente','pagado','cancelado','expirado','error')),
      alert            TEXT,
      provider         TEXT NOT NULL,
      provider_ref     TEXT,           -- IDC del QR CoDi en pey
      qr_string        TEXT,
      error_code       TEXT,
      error_message    TEXT,
      provider_request_id TEXT,
      created_at       INTEGER NOT NULL,  -- epoch ms
      updated_at       INTEGER NOT NULL,
      expires_at       INTEGER NOT NULL,
      paid_at          INTEGER,
      cancelled_at     INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS charges_provider_ref ON charges(provider, provider_ref);
    CREATE INDEX IF NOT EXISTS charges_status ON charges(status, created_at);

    CREATE TABLE IF NOT EXISTS payments (
      transaction_id   TEXT PRIMARY KEY,  -- ULID de la transacción en pey
      charge_id        TEXT NOT NULL REFERENCES charges(id),
      amount_cents     INTEGER NOT NULL,
      paid_at          INTEGER NOT NULL,
      tracking_key     TEXT,              -- clave de rastreo SPEI
      source           TEXT NOT NULL CHECK (source IN ('webhook','conciliacion')),
      created_at       INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS payments_charge ON payments(charge_id);

    CREATE TABLE IF NOT EXISTS webhook_events (
      id               TEXT PRIMARY KEY,  -- header webhook-id (clave de idempotencia)
      type             TEXT NOT NULL,
      received_at      INTEGER NOT NULL,
      payload          TEXT NOT NULL,
      result           TEXT NOT NULL
    );
  `);
}
