import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_SETTINGS = {
  businessName: 'Playa Los Vivos',
  timezone: 'UTC',
  currency: 'crc',
  usdRate: null,
  defaultLanguage: 'en',
  ownerName: 'our team',
  dispatch: { mode: 'broadcast', operatorTimeoutMinutes: 20, requestTimeoutMinutes: 45 },
  paymentWindowMinutes: 60,
  maxDaysAhead: 120,
  sameDayLeadMinutes: 120,
  manualPaymentInstructions: 'Please contact us on WhatsApp to arrange payment.',
  conversationTimeoutMinutes: 120,
  handoffPauseHours: 12,
  handoffReply: 'check',
  bookedGuestAlertMinutes: 30,
  largeGroupThreshold: 10,
  shareGuestPhoneWithOperator: true,
  notifyOwnerOnBooking: true,
  triggerKeywords: { en: ['tour', 'tours'], es: ['excursión', 'excursion'] },
  templates: { availabilityRequest: 'tour_availability_request' },
  templateLanguages: { en: 'en', es: 'es' },
};

export const normalizePhone = (p) => String(p ?? '').replace(/\D/g, '');

function readJson(dir, name) {
  const real = path.join(dir, `${name}.json`);
  const example = path.join(dir, `${name}.example.json`);
  const file = fs.existsSync(real) ? real : process.env.ALLOW_EXAMPLE_CONFIG === '1' ? example : null;
  if (!file || !fs.existsSync(file)) {
    throw new Error(`Missing ${real}. Copy ${name}.example.json to ${name}.json and fill it in.`);
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Validate and normalize the business config (settings, tours, operators). */
export function buildBusinessConfig({ settings = {}, tours = [], operators = [] }) {
  const s = {
    ...DEFAULT_SETTINGS,
    ...settings,
    dispatch: { ...DEFAULT_SETTINGS.dispatch, ...(settings.dispatch ?? {}) },
    templates: { ...DEFAULT_SETTINGS.templates, ...(settings.templates ?? {}) },
    templateLanguages: { ...DEFAULT_SETTINGS.templateLanguages, ...(settings.templateLanguages ?? {}) },
  };
  s.currency = s.currency.toLowerCase();
  if (!['check', 'silent'].includes(s.handoffReply)) {
    throw new Error(`handoffReply must be "check" or "silent", got "${s.handoffReply}"`);
  }
  if (!['broadcast', 'sequential'].includes(s.dispatch.mode)) {
    throw new Error(`dispatch.mode must be "broadcast" or "sequential", got "${s.dispatch.mode}"`);
  }
  try {
    new Intl.DateTimeFormat('en', { timeZone: s.timezone });
  } catch {
    throw new Error(`Unknown timezone "${s.timezone}"`);
  }

  const tourIds = new Set();
  for (const t of tours) {
    if (!t.id || !t.name || typeof t.pricePerPerson !== 'number') {
      throw new Error(`Tour ${JSON.stringify(t.id)} needs id, name and pricePerPerson`);
    }
    if (tourIds.has(t.id)) throw new Error(`Duplicate tour id ${t.id}`);
    tourIds.add(t.id);
    t.times ??= [];
    t.minPax ??= 1;
    t.maxPax ??= 20;
  }
  if (tours.length > 10) throw new Error('WhatsApp lists hold at most 10 tours');

  const ops = operators.map((o) => ({ active: true, priority: 100, lang: s.defaultLanguage, ...o, phone: normalizePhone(o.phone) }));
  const opIds = new Set();
  for (const o of ops) {
    if (!o.id || !o.phone || !Array.isArray(o.tours)) throw new Error(`Operator ${JSON.stringify(o.id)} needs id, phone and tours`);
    if (opIds.has(o.id)) throw new Error(`Duplicate operator id ${o.id}`);
    opIds.add(o.id);
    for (const tid of o.tours) if (!tourIds.has(tid)) throw new Error(`Operator ${o.id} lists unknown tour ${tid}`);
  }
  ops.sort((a, b) => a.priority - b.priority);

  return {
    settings: s,
    tours,
    operators: ops,
    tour: (id) => tours.find((t) => t.id === id),
    operator: (id) => ops.find((o) => o.id === id),
    operatorByPhone: (phone) => ops.find((o) => o.phone === normalizePhone(phone)),
  };
}

export function loadBusinessConfig(dir = process.env.CONFIG_DIR ?? './config') {
  return buildBusinessConfig({
    settings: readJson(dir, 'settings'),
    tours: readJson(dir, 'tours'),
    operators: readJson(dir, 'operators'),
  });
}

export function loadEnv(env = process.env) {
  return {
    port: Number(env.PORT ?? 3000),
    publicBaseUrl: (env.PUBLIC_BASE_URL ?? `http://localhost:${env.PORT ?? 3000}`).replace(/\/$/, ''),
    databasePath: env.DATABASE_PATH ?? './data/tours.db',
    adminApiKey: env.ADMIN_API_KEY ?? '',
    dryRun: env.DRY_RUN === '1',
    whatsapp: {
      token: env.WHATSAPP_TOKEN ?? '',
      phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID ?? '',
      verifyToken: env.WHATSAPP_VERIFY_TOKEN ?? '',
      appSecret: env.WHATSAPP_APP_SECRET ?? '',
      apiVersion: env.WHATSAPP_API_VERSION ?? 'v23.0',
    },
    payments: {
      provider: env.PAYMENT_PROVIDER ?? 'onvo',
      onvoSecretKey: env.ONVO_SECRET_KEY ?? '',
      onvoWebhookSecret: env.ONVO_WEBHOOK_SECRET ?? '',
      onvoPaymentMethods: (env.ONVO_PAYMENT_METHODS ?? 'card,mobile_number').split(',').map((x) => x.trim()).filter(Boolean),
    },
    alerts: {
      to: env.ALERT_EMAIL_TO ?? '',
      from: env.ALERT_EMAIL_FROM ?? '',
      smtp: {
        host: env.SMTP_HOST ?? '',
        port: Number(env.SMTP_PORT ?? 465),
        user: env.SMTP_USER ?? '',
        pass: env.SMTP_PASS ?? '',
      },
    },
    sheets: {
      sheetId: env.GOOGLE_SHEET_ID ?? '',
      range: env.GOOGLE_SHEET_RANGE ?? 'Bookings!A1',
      serviceAccountJson: env.GOOGLE_SERVICE_ACCOUNT_JSON ?? '',
    },
  };
}
