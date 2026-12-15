import { loadBusinessConfig, loadEnv } from './config.js';
import { openDb } from './db.js';
import { createWhatsApp } from './whatsapp.js';
import { createPayments } from './payments/index.js';
import { createSheetsLog } from './sheets.js';
import { createAlerts } from './alerts.js';
import { createTourService } from './tour-service.js';
import { createGuestFlow } from './guest-flow.js';
import { createApp, createRouter } from './app.js';

const log = console;
const env = loadEnv();
const config = loadBusinessConfig();

if (!env.dryRun) {
  const missing = ['token', 'phoneNumberId', 'verifyToken'].filter((k) => !env.whatsapp[k]);
  if (missing.length) throw new Error(`Missing WhatsApp settings: ${missing.join(', ')} (or set DRY_RUN=1)`);
  if (!env.whatsapp.appSecret) log.warn('WHATSAPP_APP_SECRET is not set: webhook signatures are NOT being checked.');
}

const db = openDb(env.databasePath);
// Remember the bot's own message ids, so echoes of them aren't mistaken for you replying by hand.
const wa = createWhatsApp({ ...env.whatsapp, dryRun: env.dryRun, log, onSent: (id) => db.markProcessed(`out:${id}`, Date.now()) });
const payments = createPayments(env.payments, { publicBaseUrl: env.publicBaseUrl });
const sheets = createSheetsLog(env.sheets, { log });
const alerts = createAlerts(env.alerts, { log });
if (!alerts.enabled) log.warn('Email alerts are OFF (set ALERT_EMAIL_TO and SMTP_*): alerts only go to the server log.');
const service = createTourService({ db, wa, payments, sheets, alerts, config, log });
const guestFlow = createGuestFlow({ db, wa, alerts, config, service, log });
const handleInbound = createRouter({ db, config, service, guestFlow, log });
const app = createApp({ env, db, config, service, payments, handleInbound, log });

const server = app.listen(env.port, () => {
  log.info(`Tour bot listening on :${env.port} (${config.operators.length} operators, ${config.tours.length} tours, ` +
    `dispatch=${config.settings.dispatch.mode}, payments=${payments.name}${alerts.enabled ? `, alerts → ${env.alerts.to}` : ''}` +
    `${env.dryRun ? ', DRY RUN' : ''}${sheets.enabled ? ', sheet log on' : ''})`);
});

let ticking = false;
const timer = setInterval(async () => {
  if (ticking) return;
  ticking = true;
  try {
    await service.tick();
  } catch (err) {
    log.error(`[tick] ${err.stack ?? err.message}`);
  } finally {
    ticking = false;
  }
}, 30_000);

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    clearInterval(timer);
    server.close(() => {
      db.close();
      process.exit(0);
    });
  });
}
