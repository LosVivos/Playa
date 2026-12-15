import crypto from 'node:crypto';
import express from 'express';
import { parseWebhook, parseEchoes, verifyWebhookSignature } from './whatsapp.js';
import { formatMoney, tourName } from './messages.js';
import { normalizePhone } from './config.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const page = (title, body) => `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>body{font:17px/1.5 system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1.25rem;color:#1d2b36}
h1{font-size:1.5rem}.box{background:#f3f7f8;border-radius:12px;padding:1rem 1.25rem}</style></head><body>${body}</body></html>`;

/** Routes inbound WhatsApp messages to the operator handler or the guest flow. */
export function createRouter({ db, config, service, guestFlow, clock = Date.now, log = console }) {
  async function handleInbound(msg) {
    if (!msg.id || !db.markProcessed(msg.id, clock())) return 'duplicate';
    const op = config.operatorByPhone(msg.from);
    if (op) return (await service.handleOperatorMessage(op, msg)) ? 'operator' : 'ignored';
    if (msg.from === config.settings.ownerPhone) return 'ignored';
    return (await guestFlow.handle(msg)) ? 'guest' : 'ignored';
  }

  /** A message you typed in the WhatsApp Business app: the bot steps aside for that guest. */
  handleInbound.echo = function handleEcho({ id, to }) {
    if (id && db.wasProcessed(`out:${id}`)) return 'own'; // sent by the bot itself
    if (id && !db.markProcessed(`echo:${id}`, clock())) return 'duplicate';
    if (config.operatorByPhone(to) || to === config.settings.ownerPhone) return 'ignored';
    guestFlow.ownerTookOver(to);
    return 'paused';
  };
  return handleInbound;
}

export function createApp({ env, db, config, service, payments, handleInbound, log = console }) {
  const app = express();
  app.disable('x-powered-by');

  app.get('/health', (_req, res) => res.json({ ok: true }));

  // --- WhatsApp webhook ---
  app.get('/webhooks/whatsapp', (req, res) => {
    const ok = req.query['hub.mode'] === 'subscribe' && env.whatsapp.verifyToken && req.query['hub.verify_token'] === env.whatsapp.verifyToken;
    return ok ? res.status(200).send(String(req.query['hub.challenge'] ?? '')) : res.sendStatus(403);
  });

  app.post('/webhooks/whatsapp', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
    if (env.whatsapp.appSecret && !verifyWebhookSignature(req.body, req.get('x-hub-signature-256'), env.whatsapp.appSecret)) {
      return res.sendStatus(401);
    }
    let body;
    try {
      body = JSON.parse(req.body.toString('utf8'));
    } catch {
      return res.sendStatus(400);
    }
    for (const msg of parseWebhook(body)) {
      try {
        await handleInbound(msg);
      } catch (err) {
        log.error?.(`[webhook] message ${msg.id} from ${msg.from}: ${err.stack ?? err.message}`);
      }
    }
    for (const echo of parseEchoes(body)) {
      try {
        handleInbound.echo?.(echo);
      } catch (err) {
        log.error?.(`[webhook] echo ${echo.id}: ${err.message}`);
      }
    }
    // Always 200 after a valid signature, so Meta doesn't redeliver the batch in a loop.
    res.sendStatus(200);
  });

  // --- Payment webhook (ONVO) ---
  app.post('/webhooks/payments', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
    let events;
    try {
      events = payments.parseWebhook(req.body, req.headers);
    } catch (err) {
      log.warn?.(`[payments] rejected webhook: ${err.message}`);
      return res.sendStatus(400);
    }
    try {
      for (const e of events) {
        if (e.eventId && !db.markProcessed(`pay:${e.eventId}`, Date.now())) continue;
        if (e.kind === 'paid') await service.handlePaid(e);
        else if (e.kind === 'expired') await service.handlePaymentExpired(e);
      }
    } catch (err) {
      log.error?.(`[payments] webhook handling failed: ${err.stack ?? err.message}`);
      return res.sendStatus(500); // let the processor retry
    }
    res.sendStatus(200);
  });

  // --- Guest-facing pages ---
  app.get('/paid', (req, res) => {
    const cancelled = req.query.cancelled === '1';
    res.send(page(config.settings.businessName, cancelled
      ? `<h1>Payment not completed</h1><p>No charge was made. You can go back to WhatsApp and use the same link while it's still valid.</p>`
      : `<h1>Thank you! 🌊</h1><p>Your payment went through. You'll get your confirmation on WhatsApp in a moment.</p><p>Ref: <b>${esc(req.query.ref)}</b></p>`));
  });

  app.get('/pay/:ref', (req, res) => {
    const r = db.getRequestByRef(req.params.ref);
    if (!r || payments.name !== 'manual') return res.status(404).send(page('Not found', '<h1>Not found</h1>'));
    const tour = config.tour(r.tour_id);
    res.send(page(config.settings.businessName, `<h1>${esc(tourName(tour, r.lang))}</h1>
      <div class="box"><p>${esc(r.date)}${r.time ? ` · ${esc(r.time)}` : ''} · ${r.pax} people<br>
      <b>Total: ${esc(formatMoney(r.amount_cents, r.currency, r.lang))}</b><br>Ref: <b>${esc(r.ref)}</b></p></div>
      <p>${esc(config.settings.manualPaymentInstructions)}</p>`));
  });

  // --- Admin API ---
  const api = express.Router();
  api.use(express.json());
  api.use((req, res, next) => {
    if (!env.adminApiKey) return res.status(503).json({ error: 'Set ADMIN_API_KEY to enable the admin API' });
    const given = req.get('authorization')?.replace(/^Bearer\s+/i, '') ?? req.get('x-api-key') ?? '';
    const a = Buffer.from(given);
    const b = Buffer.from(env.adminApiKey);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'unauthorized' });
    next();
  });

  const find = (key) => db.getRequestByRef(key) ?? db.getRequest(key);
  const withDetail = (r) => ({ ...r, offers: db.offersForRequest(r.id), events: db.eventsForRequest(r.id).map((e) => ({ ...e, detail: e.detail && JSON.parse(e.detail) })) });

  api.get('/requests', (req, res) => {
    res.json(db.listRequests({ status: req.query.status, limit: Math.min(Number(req.query.limit) || 100, 500) }).map((r) => ({ ...r, offers: db.offersForRequest(r.id) })));
  });
  api.get('/requests/:key', (req, res) => {
    const r = find(req.params.key);
    return r ? res.json(withDetail(r)) : res.status(404).json({ error: 'not found' });
  });
  api.post('/requests', async (req, res) => {
    const b = req.body ?? {};
    const tour = config.tour(b.tourId);
    const pax = Number(b.pax);
    const errors = [];
    if (!normalizePhone(b.guestPhone)) errors.push('guestPhone is required');
    if (!tour) errors.push(`tourId must be one of: ${config.tours.map((x) => x.id).join(', ')}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date ?? '')) errors.push('date must be YYYY-MM-DD');
    if (!Number.isInteger(pax) || pax < 1) errors.push('pax must be a positive integer');
    if (b.time != null && tour?.times.length && !tour.times.includes(b.time)) errors.push(`time must be one of: ${tour.times.join(', ')}`);
    if (errors.length) return res.status(400).json({ errors });
    const r = await service.startRequest({
      guestPhone: normalizePhone(b.guestPhone), guestName: b.guestName ?? null, lang: b.lang ?? config.settings.defaultLanguage,
      tourId: b.tourId, date: b.date, time: b.time ?? (tour.times.length === 1 ? tour.times[0] : null), pax, notes: b.notes ?? null,
    });
    res.status(201).json(withDetail(r));
  });
  api.post('/requests/:key/mark-paid', async (req, res) => {
    const r = find(req.params.key);
    if (!r) return res.status(404).json({ error: 'not found' });
    const out = await service.handlePaid({ requestId: r.id, paymentId: r.payment_id ?? `manual_${r.id}` });
    res.json(withDetail(out));
  });
  api.post('/requests/:key/cancel', async (req, res) => {
    const r = find(req.params.key);
    if (!r) return res.status(404).json({ error: 'not found' });
    res.json(withDetail(await service.cancel(r.id)));
  });
  // Hand a chat back to the bot before the pause runs out, or see who's paused.
  api.get('/guests/paused', (_req, res) => res.json(db.pausedGuests(Date.now())));
  api.post('/guests/:phone/resume', (req, res) => {
    const ok = db.resumeGuest(normalizePhone(req.params.phone));
    return ok ? res.json({ resumed: true }) : res.status(404).json({ error: 'not paused' });
  });
  app.use('/api', api);

  app.use((err, _req, res, _next) => {
    log.error?.(`[http] ${err.stack ?? err.message}`);
    res.status(500).json({ error: 'internal error' });
  });

  return app;
}
