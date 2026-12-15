// Prints a complete tour booking as a WhatsApp-style transcript, without touching
// WhatsApp or a payment processor. Uses config/*.json if present, else the examples.
//   npm run simulate            English guest, broadcast mode
//   npm run simulate -- es      Spanish guest
import fs from 'node:fs';
import { buildBusinessConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { createWhatsApp } from '../src/whatsapp.js';
import { createTourService } from '../src/tour-service.js';
import { createGuestFlow } from '../src/guest-flow.js';
import { createRouter } from '../src/app.js';
import { createManualPayments } from '../src/payments/index.js';
import { createAlerts } from '../src/alerts.js';

const lang = process.argv[2] === 'es' ? 'es' : 'en';
const read = (n) => JSON.parse(fs.readFileSync(fs.existsSync(`config/${n}.json`) ? `config/${n}.json` : `config/${n}.example.json`, 'utf8'));
const config = buildBusinessConfig({ settings: read('settings'), tours: read('tours'), operators: read('operators') });
const quiet = { info() {}, warn() {}, error() {} };

let now = Date.now();
const clock = () => now;
const db = openDb(':memory:');
const wa = createWhatsApp({ dryRun: true, log: quiet });
const payments = createManualPayments({ publicBaseUrl: 'https://tours.example.com' });
payments.createLink = async ({ request }) => ({ id: `cs_${request.ref}`, url: `https://checkout.onvopay.com/pay/cs_${request.ref}` });
const sheets = { enabled: true, append: async (row) => sheetRows.push(row) };
const sheetRows = [];
// Alert emails are shown in the transcript, in order, instead of being sent.
const alerts = createAlerts({ to: 'you@example.com', smtp: {} }, {
  log: quiet,
  transport: { sendMail: async (mail) => { wa.outbox.push({ type: 'email', to: mail.to, subject: mail.subject, body: mail.text }); } },
});
const service = createTourService({ db, wa, payments, sheets, alerts, config, clock, log: quiet });
const guestFlow = createGuestFlow({ db, wa, alerts, config, service, clock, log: quiet });
const handle = createRouter({ db, config, service, guestFlow, clock, log: quiet });

const GUEST = '50588881234';
const who = (phone) => phone === GUEST ? 'Guest' : config.operatorByPhone(phone)?.name ?? phone;
const c = { dim: '\x1b[2m', bold: '\x1b[1m', cyan: '\x1b[36m', green: '\x1b[32m', yellow: '\x1b[33m', reset: '\x1b[0m' };
let printed = 0;
let id = 0;

function flush() {
  for (const m of wa.outbox.slice(printed)) {
    let body;
    if (m.type === 'email') {
      console.log(`${c.yellow}📧 Email to you${c.reset}\n   Subject: ${m.subject}\n${m.body.replace(/^/gm, '   ')}\n`);
      continue;
    }
    if (m.type === 'text') body = m.text.body;
    else if (m.type === 'template') {
      const p = m.template.components[0].parameters.map((x) => x.text);
      body = m.template.language.code.startsWith('es')
          ? `¡Hola ${p[0]}! Solicitud de reserva ${p[1]}: ${p[2]} el ${p[3]} a las ${p[4]} para ${p[5]} personas. ¿Tienes disponibilidad?\n[ ✅ Sí, disponible ]  [ ❌ No disponible ]`
          : `Hi ${p[0]}! Booking request ${p[1]}: ${p[2]} on ${p[3]} at ${p[4]} for ${p[5]} people. Are you available?\n[ ✅ Yes, available ]  [ ❌ Not available ]`;
      body = `${c.dim}(template: ${m.template.name})${c.reset}\n${body}`;
    } else {
      const i = m.interactive;
      const opts = i.type === 'list' ? i.action.sections[0].rows.map((r) => `  • ${r.title}${r.description ? ` ${c.dim}${r.description}${c.reset}` : ''}`).join('\n') : i.action.buttons.map((b) => `[ ${b.reply.title} ]`).join('  ');
      body = `${i.body.text}\n${opts}`;
    }
    console.log(`${c.cyan}Bot → ${who(m.to)}${c.reset}\n${body.replace(/^/gm, '   ')}\n`);
  }
  printed = wa.outbox.length;
}

async function say(from, input) {
  const label = typeof input === 'string' ? input : `(taps) ${input.label}`;
  console.log(`${c.green}${who(from)}:${c.reset} ${label}\n`);
  await handle({ id: `sim.${++id}`, from, name: 'Ana', timestamp: now, text: typeof input === 'string' ? input : input.label, replyId: typeof input === 'string' ? null : input.id });
  flush();
}
const note = (s) => console.log(`${c.yellow}--- ${s} ---${c.reset}\n`);
const lastTemplate = (phone) => [...wa.outbox].reverse().find((m) => m.to === phone && m.type === 'template');

const tour = config.tours[0];
const tourLabel = typeof tour.name === 'string' ? tour.name : tour.name[lang];
const ops = config.operators.filter((o) => o.active && o.tours.includes(tour.id));

note(`Simulating a ${tourLabel} booking (${config.settings.dispatch.mode} mode, ${ops.length} operators offer it)`);
await say(GUEST, lang === 'es' ? 'Hola! quiero reservar una excursión' : 'Hi! Do you have any tours tomorrow?');
await say(GUEST, { id: `tour:${tour.id}`, label: tourLabel });
await say(GUEST, { id: 'date:tomorrow', label: lang === 'es' ? 'Mañana' : 'Tomorrow' });
if (tour.times.length > 1) await say(GUEST, { id: `time:${tour.times[1]}`, label: tour.times[1] });
await say(GUEST, '2');
await say(GUEST, { id: 'confirm:yes', label: lang === 'es' ? 'Revisar' : 'Check availability' });

if (ops.length >= 2) {
  note('First operator is busy');
  const [, no] = lastTemplate(ops[0].phone).template.components.slice(1).map((x) => x.parameters[0].payload);
  await say(ops[0].phone, { id: no, label: ops[0].lang === 'es' ? '❌ No disponible' : '❌ Not available' });
  if (config.settings.dispatch.mode === 'sequential') flush();
}
const winner = ops[Math.min(1, ops.length - 1)];
note(`${winner.name} is free`);
const [yes] = lastTemplate(winner.phone).template.components.slice(1).map((x) => x.parameters[0].payload);
await say(winner.phone, { id: yes, label: winner.lang === 'es' ? '✅ Sí, disponible' : '✅ Yes, available' });

note('Guest pays the link (payment webhook arrives)');
now += 4 * 60_000;
const r = db.listRequests()[0];
await service.handlePaid({ requestId: r.id, paymentId: r.payment_id });
flush();

note('Row added to the Google Sheet booking log');
console.log(sheetRows.map((row) => row.join(' | ')).join('\n'), '\n');
note(`Done. You did nothing. Request ${r.ref}: ${db.getRequest(r.id).status}`);
