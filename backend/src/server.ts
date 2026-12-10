import { construirApp } from './app.js';
import { cargarConfig } from './config.js';
import { abrirDb } from './db.js';
import { PeyClient, PeyProvider } from './pey/client.js';
import { LectorClaude, LectorPrueba } from './menu-ia.js';
import { MockProvider, entregaHttp } from './pey/mock.js';

const config = cargarConfig();
const db = abrirDb(config.DATABASE_PATH);

const { app, cobros } = construirApp({
  config,
  db,
  lectorMenu: config.ANTHROPIC_API_KEY
    ? new LectorClaude(config.ANTHROPIC_API_KEY, config.MENU_IA_MODELO)
    : config.PROVIDER === 'mock'
      ? new LectorPrueba()
      : null,
  logger: {
    level: config.LOG_LEVEL,
    // Defensa extra: estos headers jamás deben aparecer en logs.
    redact: ['req.headers.authorization', 'req.headers["webhook-signature"]'],
  },
  crearProveedor: (log) =>
    config.PROVIDER === 'pey'
      ? new PeyProvider(
          new PeyClient({ apiKey: config.PEY_API_KEY, baseUrl: config.PEY_BASE_URL, logger: log }),
          config.PEY_BANK_ACCOUNT_ID || undefined,
        )
      : new MockProvider(
          config.PEY_WEBHOOK_SECRET,
          entregaHttp(`http://127.0.0.1:${config.PORT}/webhooks/pey`),
          config.MOCK_PAY_AFTER_SECONDS,
        ),
});

if (config.PROVIDER === 'mock') {
  app.log.warn('PROVIDER=mock: los cobros son SIMULADOS. No uses este modo para cobrar de verdad.');
}

const timers: NodeJS.Timeout[] = [];
timers.push(setInterval(() => cobros.expirarVencidos(), 5_000));
if (config.RECONCILE_INTERVAL_SECONDS > 0) {
  let corriendo = false;
  timers.push(
    setInterval(async () => {
      if (corriendo) return;
      corriendo = true;
      try {
        const n = await cobros.conciliar();
        if (n) app.log.info({ aplicados: n }, 'conciliación aplicó pagos que no llegaron por webhook');
      } catch (e) {
        app.log.warn({ err: (e as Error).message }, 'conciliación falló');
      } finally {
        corriendo = false;
      }
    }, config.RECONCILE_INTERVAL_SECONDS * 1000),
  );
}

async function apagar(senal: string) {
  app.log.info({ senal }, 'apagando');
  timers.forEach(clearInterval);
  await app.close();
  db.close();
  process.exit(0);
}
process.on('SIGINT', () => void apagar('SIGINT'));
process.on('SIGTERM', () => void apagar('SIGTERM'));

await app.listen({ port: config.PORT, host: config.HOST });
app.log.info({ proveedor: config.PROVIDER, menuIA: config.ANTHROPIC_API_KEY ? 'claude' : config.PROVIDER === 'mock' ? 'prueba' : 'no', webhook: `${config.PUBLIC_URL}/webhooks/pey` }, 'Mostrador listo');
