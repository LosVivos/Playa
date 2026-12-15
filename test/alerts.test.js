import { test } from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
import { createAlerts } from '../src/alerts.js';
import { harness, GUEST, OP, quietLog } from './helpers.js';

test('alerts are real emails: subject, body, recipient, sender', async () => {
  const sent = [];
  const transport = nodemailer.createTransport({ jsonTransport: true });
  const alerts = createAlerts({ to: 'owner@example.com', from: 'Tour bot <bot@example.com>', smtp: {} }, {
    log: quietLog,
    transport: { sendMail: async (mail) => sent.push(JSON.parse((await transport.sendMail(mail)).message)) },
  });
  assert.equal(alerts.enabled, true);
  await alerts.send('guestNeedsYou', { guest: 'Ana', phone: '50688881234', context: ' (was booking Surf lesson)', text: 'Can my kid join?', hours: 12 });
  const [mail] = sent;
  assert.equal(mail.subject, '🙋 Ana needs you');
  assert.deepEqual(mail.to.map((x) => x.address), ['owner@example.com']);
  assert.equal(mail.from.address, 'bot@example.com');
  assert.match(mail.text, /^Ana \(\+50688881234\) needs you \(was booking Surf lesson\)\. They wrote: "Can my kid join\?"/);
});

test('without email settings, alerts only go to the log (and never fail the booking)', async () => {
  const logged = [];
  const off = createAlerts({ to: '', smtp: { host: '' } }, { log: { ...quietLog, info: (m) => logged.push(m) } });
  assert.equal(off.enabled, false);
  await off.send('bookingConfirmed', { tour: 'Surf lesson', date: 'Wed 16 Dec', ref: 'PLV-1', timePart: '', pax: 2, guest: 'Ana', operator: 'Op B', price: '₡60,000' });
  assert.match(logged[0], /✅ Booked: Surf lesson Wed 16 Dec \(PLV-1\)/);

  const errors = [];
  const broken = createAlerts({ to: 'o@example.com', smtp: {} }, {
    log: { ...quietLog, error: (m) => errors.push(m) },
    transport: { sendMail: async () => { throw new Error('SMTP down'); } },
  });
  await broken.send('largeGroup', { guest: 'Ana', phone: '1', tour: 'X', date: 'Y', pax: 12 });
  assert.match(errors[0], /email failed: SMTP down/);
});

test('every alert type has a readable subject', async () => {
  const h = harness();
  await h.bookUpToConfirm();
  await h.send(GUEST, { replyId: 'confirm:yes' });
  const tpl = h.all(OP.B).find((m) => m.type === 'template');
  await h.send(OP.B, { replyId: h.payloadsOf(tpl)[0] });
  const r = h.db.listRequests()[0];
  await h.service.handlePaid({ requestId: r.id, paymentId: 'cs_1' });
  const [booked] = h.drainAlerts();
  assert.equal(booked.subject, `✅ Booked: Surf lesson Wed 16 Dec (${r.ref})`);
  assert.equal(booked.to, 'owner@example.com');
  assert.match(booked.body, /^Booked: Surf lesson Wed 16 Dec at 09:00, 2 pax, Ana\. Operator B\. Paid ₡60,000/);
});

test('no alert ever goes out over WhatsApp', async () => {
  const h = harness();
  await h.send(GUEST, { text: 'tours' });
  await h.send(GUEST, { text: 'Can I talk to someone about a private tour?' });
  await h.bookUpToConfirm({ tour: 'boat-snorkel', pax: '14' });
  assert.ok(h.drainAlerts().length >= 1);
  const known = new Set([GUEST, ...Object.values(OP)]);
  assert.deepEqual(h.wa.outbox.filter((m) => !known.has(m.to)), [], 'every WhatsApp message went to the guest or an operator');
});
