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
  const version = db.pragma('user_version', { simple: true }) as number;
  if (version < 2) migrarV2(db);
  if (version < 3) migrarV3(db);
  if (version < 4) migrarV4(db);
  if (version < 5) migrarV5(db);
  if (version < 6) migrarV6(db);
  if (version < 7) migrarV7(db);
}

/** v7: eliminar negocios y operadores sin borrar su historial (los cobros pasados se conservan). */
function migrarV7(db: Db): void {
  db.transaction(() => {
    db.exec('ALTER TABLE negocios ADD COLUMN eliminado_en INTEGER');
    db.exec('ALTER TABLE operadores ADD COLUMN eliminado_en INTEGER');
    db.pragma('user_version = 7');
  })();
}

/** v6: categoría opcional del producto (los productos existentes quedan sin categoría). */
function migrarV6(db: Db): void {
  db.transaction(() => {
    db.exec('ALTER TABLE productos ADD COLUMN categoria TEXT');
    db.pragma('user_version = 6');
  })();
}

/** v5: canal del cobro (QR en mostrador o liga de pago para compartir) y la URL de la liga. */
function migrarV5(db: Db): void {
  db.transaction(() => {
    db.exec("ALTER TABLE charges ADD COLUMN canal TEXT NOT NULL DEFAULT 'qr' CHECK (canal IN ('qr', 'liga'))");
    db.exec('ALTER TABLE charges ADD COLUMN liga_url TEXT');
    db.pragma('user_version = 5');
  })();
}

/** v4: giro del negocio (solo cambia el vocabulario de la app). */
function migrarV4(db: Db): void {
  db.transaction(() => {
    db.exec(
      "ALTER TABLE negocios ADD COLUMN giro TEXT NOT NULL DEFAULT 'general' " +
        "CHECK (giro IN ('general', 'reposteria', 'restaurante', 'taquilla', 'tienda'))",
    );
    db.pragma('user_version = 4');
  })();
}

/**
 * v3: cotizaciones de monto libre. "tipo" distingue catálogo de monto dictado por el operador;
 * referencia y detalle viajan al cobro. Solo agrega columnas, no reconstruye tablas.
 */
function migrarV3(db: Db): void {
  db.transaction(() => {
    db.exec(`
      ALTER TABLE cotizaciones ADD COLUMN tipo TEXT NOT NULL DEFAULT 'catalogo' CHECK (tipo IN ('catalogo', 'monto'));
      ALTER TABLE cotizaciones ADD COLUMN referencia TEXT;
      ALTER TABLE cotizaciones ADD COLUMN detalle TEXT;
    `);
    db.pragma('user_version = 3');
  })();
}

const COLUMNAS_COBRO_V1 =
  'id, amount_cents, currency, concept, reference, status, alert, provider, provider_ref, qr_string, error_code, ' +
  'error_message, provider_request_id, created_at, updated_at, expires_at, paid_at, cancelled_at';

/**
 * v2: estado "incierto" (pey no respondió y no sabemos si creó el QR), cobros ligados a negocio y
 * cotización, y tablas de negocios configurables. SQLite no permite cambiar un CHECK, así que se
 * reconstruye la tabla de cobros conservando sus datos.
 */
function migrarV2(db: Db): void {
  db.pragma('foreign_keys = OFF');
  db.transaction(() => {
    db.exec(`
      -- Negocio configurable (p. ej. una taquilla). Crear uno NO abre ni activa una cuenta de cobro:
      -- solo cobra de verdad si tiene un destino explícito de la misma API key.
      CREATE TABLE negocios (
        id               TEXT PRIMARY KEY,
        nombre           TEXT NOT NULL,
        tipo             TEXT NOT NULL CHECK (tipo IN ('por_cantidad')),
        destino_modo     TEXT NOT NULL CHECK (destino_modo IN ('ninguno','principal','cuenta')),
        destino_bank_account_id TEXT,      -- solo con destino_modo = 'cuenta'
        destino_alias    TEXT,              -- alias y últimos 4 de la CLABE, para mostrar
        destino_verificado_en INTEGER,
        activo           INTEGER NOT NULL DEFAULT 1,
        created_at       INTEGER NOT NULL,
        updated_at       INTEGER NOT NULL
      );

      CREATE TABLE charges_v2 (
        id               TEXT PRIMARY KEY,
        amount_cents     INTEGER NOT NULL CHECK (amount_cents > 0),
        currency         TEXT NOT NULL DEFAULT 'MXN',
        concept          TEXT NOT NULL,
        reference        TEXT,
        status           TEXT NOT NULL CHECK (status IN ('pendiente','pagado','cancelado','expirado','error','incierto')),
        alert            TEXT,
        provider         TEXT NOT NULL,
        provider_ref     TEXT,
        qr_string        TEXT,
        error_code       TEXT,
        error_message    TEXT,
        provider_request_id TEXT,
        created_at       INTEGER NOT NULL,
        updated_at       INTEGER NOT NULL,
        expires_at       INTEGER NOT NULL,
        paid_at          INTEGER,
        cancelled_at     INTEGER,
        negocio_id       TEXT REFERENCES negocios(id),
        cotizacion_id    TEXT UNIQUE
      );
      INSERT INTO charges_v2 (${COLUMNAS_COBRO_V1}) SELECT ${COLUMNAS_COBRO_V1} FROM charges;
      DROP TABLE charges;
      ALTER TABLE charges_v2 RENAME TO charges;
      CREATE UNIQUE INDEX charges_provider_ref ON charges(provider, provider_ref);
      CREATE INDEX charges_status ON charges(status, created_at);
      CREATE INDEX charges_negocio ON charges(negocio_id, created_at);

      CREATE TABLE productos (
        id               TEXT PRIMARY KEY,
        negocio_id       TEXT NOT NULL REFERENCES negocios(id),
        nombre           TEXT NOT NULL,
        precio_cents     INTEGER NOT NULL CHECK (precio_cents > 0),
        activo           INTEGER NOT NULL DEFAULT 1,
        orden            INTEGER NOT NULL DEFAULT 0,
        created_at       INTEGER NOT NULL,
        updated_at       INTEGER NOT NULL
      );
      CREATE INDEX productos_negocio ON productos(negocio_id, orden);

      -- Quién puede cobrar: cada operador tiene su token (solo se guarda el hash) y sus negocios.
      CREATE TABLE operadores (
        id               TEXT PRIMARY KEY,
        nombre           TEXT NOT NULL,
        token_hash       TEXT NOT NULL UNIQUE,
        activo           INTEGER NOT NULL DEFAULT 1,
        created_at       INTEGER NOT NULL
      );
      CREATE TABLE operador_negocios (
        operador_id      TEXT NOT NULL REFERENCES operadores(id),
        negocio_id       TEXT NOT NULL REFERENCES negocios(id),
        PRIMARY KEY (operador_id, negocio_id)
      );

      -- Cotización: importe calculado por el backend con los precios de ese momento. Confirmarla
      -- crea a lo más un cobro (cobro_id UNIQUE): repetir la confirmación no genera otro QR.
      CREATE TABLE cotizaciones (
        id               TEXT PRIMARY KEY,
        negocio_id       TEXT NOT NULL REFERENCES negocios(id),
        lineas           TEXT NOT NULL,     -- JSON con nombre, cantidad y precio copiados
        total_cents      INTEGER NOT NULL CHECK (total_cents > 0),
        concepto         TEXT NOT NULL,
        creada_por       TEXT NOT NULL,     -- 'admin' o id de operador
        created_at       INTEGER NOT NULL,
        expires_at       INTEGER NOT NULL,
        cobro_id         TEXT UNIQUE REFERENCES charges(id)
      );
    `);
    const malas = db.pragma('foreign_key_check') as unknown[];
    if (malas.length) throw new Error('migración v2: llaves foráneas inconsistentes');
    db.pragma('user_version = 2');
  })();
  db.pragma('foreign_keys = ON');
}
