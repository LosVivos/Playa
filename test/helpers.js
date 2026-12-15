import fs from 'node:fs';
import { buildBusinessConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { createWhatsApp } from '../src/whatsapp.js';
import { createTourService } from '../src/tour-service.js';
import { createGuestFlow } from '../src/guest-flow.js';
import { createRouter } from '../src/app.js';
import { createAlerts } from '../src/alerts.js';

const readExample = (name) => JSON.parse(fs.readFileSync(new URL(`../config/${name}.example.json`, import.meta.url), 'utf8'));
export const quietLog = { info() {}, warn() {}, error() {} };

export const GUEST = '50588881234';
export const OP = { A: '15555550101', B: '15555550102', C: '15555550103', D: '15555550104' };

export function fakePayments() {
  const links = [];
  const paid = new Set();
  return {
    name: 'fake',
    links,
    paid,
    expired: [],
    failNext: false,
    async createLink(args) {
      if (this.failNext) {
        this.failNext = false;
        throw new Error('processor down');
      }
      const id = `cs_${links.length + 1}`;
      links.push({ id, ...args });
      return { id, url: `https://pay.example/${id}` };
    },
    async expire(id) {
      this.expired.push(id);
    },
    async isPaid(id) {
      return paid.has(id);
    },
    parseWebhook() {
      return [];
    },
  };
}

/** A complete in-memory bot with a controllable clock (Tue 15 Dec 2026, 09:00 in Managua). */
export function harness({ settings = {}, start = Date.parse('2026-12-15T15:00:00Z') } = {}) {
  let now = start;
  const clock = () => now;
  const config = buildBusinessConfig({
    settings: { ...readExample('settings'), ...settings },
    tours: readExample('tours'),
    operators: readExample('operators'),
  });
  const db = openDb(':memory:');
  const wa = createWhatsApp({ dryRun: true, log: quietLog, onSent: (id) => db.markProcessed(`out:${id}`, now) });
  const payments = fakePayments();
  const rows = [];
  const sheets = { enabled: true, append: async (row) => rows.push(row) };
  // Alerts go through the real alerts module, to an in-memory mail transport.
  const sentMail = [];
  const alerts = createAlerts({ to: 'owner@example.com', from: 'bot@example.com', smtp: {} }, {
    log: quietLog,
    transport: { sendMail: async (mail) => { sentMail.push(mail); } },
  });
  const service = createTourService({ db, wa, payments, sheets, alerts, config, clock, log: quietLog });
  const guestFlow = createGuestFlow({ db, wa, alerts, config, service, clock, log: quietLog });
  const handleInbound = createRouter({ db, config, service, guestFlow, clock, log: quietLog });

  let n = 0;
  const send = (from, { text = null, replyId = null, name = 'Ana' } = {}) =>
    handleInbound({ id: `wamid.${++n}`, from, name, timestamp: now, type: replyId ? 'interactive' : 'text', text, replyId });

  return {
    config, db, wa, payments, rows, service, guestFlow, handleInbound, sentMail,
    /** Alert emails since the last call, as { subject, body, to }. */
    drainAlerts() {
      const out = sentMail.filter((m) => !m._seen);
      out.forEach((m) => { m._seen = true; });
      return out.map((m) => ({ subject: m.subject, body: m.text.replace(/\n\n\(Sent automatically by your tour bot\.\)$/, ''), to: m.to }));
    },
    clock,
    advance: (minutes) => { now += minutes * 60_000; },
    send,
    /** Messages sent to `to` since the last call to drain(). */
    drain(to) {
      const out = wa.outbox.filter((m) => !m._seen && (!to || m.to === to));
      out.forEach((m) => { m._seen = true; });
      return out;
    },
    all: (to) => wa.outbox.filter((m) => m.to === to),
    textOf: (m) => m.text?.body ?? m.interactive?.body?.text ?? m.template?.components?.[0]?.parameters?.map((p) => p.text).join(' | '),
    payloadsOf: (m) => m.template.components.filter((c) => c.type === 'button').map((c) => c.parameters[0].payload),
    /** Walk a guest through the menus up to the confirmation buttons. */
    async bookUpToConfirm({ tour = 'surf-lesson', date = 'date:tomorrow', time = 'time:09:00', pax = '2' } = {}) {
      await send(GUEST, { text: 'Hi! Do you have any tours?' });
      await send(GUEST, { replyId: `tour:${tour}` });
      await send(GUEST, date.startsWith('date:') ? { replyId: date } : { text: date });
      if (time) await send(GUEST, { replyId: time });
      await send(GUEST, { text: pax });
    },
  };
}
