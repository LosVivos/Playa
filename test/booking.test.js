import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, GUEST, OWNER, OP } from './helpers.js';

const templatesTo = (h, phone) => h.drain(phone).filter((m) => m.type === 'template');

test('happy path (broadcast): first yes wins, payment confirms everyone', async () => {
  const h = harness();
  await h.bookUpToConfirm();
  const steps = h.drain(GUEST);
  assert.equal(steps[0].interactive.type, 'list', 'tour menu');
  assert.equal(steps.at(-1).interactive.type, 'button');
  assert.match(h.textOf(steps.at(-1)), /Surf lesson[\s\S]*Wed 16 Dec at 09:00[\s\S]*2 people[\s\S]*₡60,000 \(≈ \$120\) total/);

  await h.send(GUEST, { replyId: 'confirm:yes' });
  assert.match(h.textOf(h.drain(GUEST)[0]), /checking with our guides/);

  // surf-lesson operators: A, B, D (not C)
  const asked = Object.fromEntries(Object.entries(OP).map(([k, p]) => [k, templatesTo(h, p)]));
  assert.equal(asked.A.length, 1);
  assert.equal(asked.B.length, 1);
  assert.equal(asked.C.length, 0);
  assert.equal(asked.D.length, 1);
  assert.equal(asked.B[0].template.name, 'tour_availability_request');
  assert.equal(asked.B[0].template.language.code, 'es');

  const [yesB] = h.payloadsOf(asked.B[0]);
  const [yesA] = h.payloadsOf(asked.A[0]);
  await h.send(OP.B, { replyId: yesB });

  const pay = h.drain(GUEST);
  assert.equal(pay.length, 1);
  assert.match(h.textOf(pay[0]), /available for 2[\s\S]*pay ₡60,000 \(≈ \$120\) here[\s\S]*https:\/\/pay\.example\/cs_1[\s\S]*60 minutes/);
  assert.match(h.textOf(h.drain(OP.B)[0]), /cliente está pagando/);
  assert.equal(h.payments.links[0].quantity, 2);
  assert.equal(h.payments.links[0].unitAmountCents, 3_000_000);
  assert.equal(h.payments.links[0].currency, 'crc');
  assert.equal(h.payments.links[0].guestPhone, GUEST);

  // A answers yes too late
  await h.send(OP.A, { replyId: yesA });
  assert.match(h.textOf(h.drain(OP.A)[0]), /ya se reservó con otro guía/);

  const r = h.db.listRequests()[0];
  assert.equal(r.status, 'awaiting_payment');
  assert.equal(r.operator_id, 'op-b');

  await h.service.handlePaid({ requestId: r.id, paymentId: 'cs_1' });
  const opMsg = h.textOf(h.drain(OP.B)[0]);
  assert.match(opMsg, new RegExp(`CONFIRMADO ✅ Ref ${r.ref}`));
  assert.match(opMsg, /WhatsApp del cliente: \+50588881234/);
  assert.match(opMsg, /Tu tarifa: ₡45,000$/);
  assert.match(h.textOf(h.drain(GUEST)[0]), /You're booked! ✅[\s\S]*Guide: Operator B/);
  assert.match(h.textOf(h.drain(OWNER)[0]), /^Booked: Surf lesson/);

  assert.equal(h.db.getRequest(r.id).status, 'confirmed');
  assert.equal(h.rows.length, 1);
  assert.deepEqual(h.rows[0].slice(3, 8), ['confirmed', 'Surf lesson', '2026-12-16', '09:00', 2]);
  assert.deepEqual(h.rows[0].slice(11, 15), ['60000.00', '45000.00', '15000.00', 'CRC']);

  // a second "paid" webhook is harmless
  await h.service.handlePaid({ requestId: r.id, paymentId: 'cs_1' });
  assert.equal(h.drain().length, 0);
});

test('sequential: asks one operator at a time, moves on after a no or a timeout', async () => {
  const h = harness({ settings: { dispatch: { mode: 'sequential', operatorTimeoutMinutes: 20, requestTimeoutMinutes: 90 } } });
  await h.bookUpToConfirm();
  await h.send(GUEST, { replyId: 'confirm:yes' });
  h.drain(GUEST);

  const a = templatesTo(h, OP.A);
  assert.equal(a.length, 1);
  assert.equal(templatesTo(h, OP.B).length, 0);

  await h.send(OP.A, { replyId: h.payloadsOf(a[0])[1] }); // A: not available
  assert.match(h.textOf(h.drain(OP.A)[0]), /Entendido/);
  const b = templatesTo(h, OP.B);
  assert.equal(b.length, 1, 'B asked after A declined');

  h.advance(21);
  await h.service.tick(); // B didn't answer
  assert.equal(templatesTo(h, OP.D).length, 1, 'D asked after B timed out');

  await h.send(OP.D, { text: 'Sí, disponible' }); // typed instead of tapping
  assert.match(h.textOf(h.drain(GUEST)[0]), /https:\/\/pay\.example/);
  assert.equal(h.db.listRequests()[0].operator_id, 'op-d');

  // B wakes up and says yes: politely told it's taken
  await h.send(OP.B, { replyId: h.payloadsOf(b[0])[0] });
  assert.match(h.textOf(h.drain(OP.B)[0]), /ya se reservó/);
});

test('no availability: everyone declines → guest and owner are told', async () => {
  const h = harness();
  await h.bookUpToConfirm();
  await h.send(GUEST, { replyId: 'confirm:yes' });
  h.drain(GUEST);
  for (const p of [OP.A, OP.B, OP.D]) {
    const [tpl] = templatesTo(h, p);
    await h.send(p, { replyId: h.payloadsOf(tpl)[1] });
  }
  assert.match(h.textOf(h.drain(GUEST)[0]), /fully booked for Surf lesson on Wed 16 Dec/);
  assert.match(h.textOf(h.drain(OWNER)[0]), /^No guide available for Surf lesson/);
  assert.equal(h.db.listRequests()[0].status, 'no_availability');
  assert.equal(h.rows[0][3], 'no_availability');
});

test('no answer at all: request times out', async () => {
  const h = harness();
  await h.bookUpToConfirm();
  await h.send(GUEST, { replyId: 'confirm:yes' });
  h.drain();
  h.advance(44);
  await h.service.tick();
  assert.equal(h.db.listRequests()[0].status, 'searching');
  h.advance(2);
  await h.service.tick();
  assert.equal(h.db.listRequests()[0].status, 'no_availability');
  assert.match(h.textOf(h.drain(GUEST)[0]), /fully booked/);
  // a late yes after the timeout
  const late = h.all(OP.A).find((m) => m.type === 'template');
  await h.send(OP.A, { replyId: h.payloadsOf(late)[0] });
  assert.match(h.textOf(h.drain(OP.A)[0]), /ya está cerrada/);
});

test('unpaid link expires: guest told, operator released', async () => {
  const h = harness();
  await h.bookUpToConfirm();
  await h.send(GUEST, { replyId: 'confirm:yes' });
  await h.send(OP.A, { replyId: h.payloadsOf(templatesTo(h, OP.A)[0])[0] });
  h.drain();
  h.advance(61);
  await h.service.tick();
  const r = h.db.listRequests()[0];
  assert.equal(r.status, 'payment_expired');
  assert.deepEqual(h.payments.expired, ['cs_1']);
  assert.match(h.textOf(h.drain(GUEST)[0]), /expired, so the spot was released/);
  assert.match(h.textOf(h.drain(OP.A)[0]), /lugar queda libre/);

  // guest pays at the last second anyway → you get an alert
  await h.service.handlePaid({ requestId: r.id, paymentId: 'cs_1' });
  assert.equal(h.db.getRequest(r.id).status, 'needs_attention');
  assert.match(h.textOf(h.drain(OWNER)[0]), /ACTION NEEDED: Ana .* paid ₡60,000/);
});

test('missed payment webhook is caught by the deadline check', async () => {
  const h = harness();
  await h.bookUpToConfirm();
  await h.send(GUEST, { replyId: 'confirm:yes' });
  await h.send(OP.D, { replyId: h.payloadsOf(templatesTo(h, OP.D)[0])[0] });
  h.payments.paid.add('cs_1');
  h.advance(61);
  await h.service.tick();
  assert.equal(h.db.listRequests()[0].status, 'confirmed');
});

test('payment link failure hands the booking to the owner', async () => {
  const h = harness();
  await h.bookUpToConfirm();
  await h.send(GUEST, { replyId: 'confirm:yes' });
  h.drain();
  h.payments.failNext = true;
  await h.send(OP.A, { replyId: h.payloadsOf(h.all(OP.A).find((m) => m.type === 'template'))[0] });
  const r = h.db.listRequests()[0];
  assert.equal(r.status, 'escalated');
  assert.match(h.textOf(h.drain(OWNER)[0]), /could not create a payment link/);
  assert.match(h.textOf(h.drain(GUEST)[0]), /Let me check on that/);
  // owner collects payment some other way and marks it paid → normal confirmation
  await h.service.handlePaid({ requestId: r.id, paymentId: 'manual' });
  assert.equal(h.db.getRequest(r.id).status, 'confirmed');
  assert.match(h.textOf(h.drain(OP.A).at(-1)), /CONFIRMADO/);
});

test('large groups go to the owner instead of the operators', async () => {
  const h = harness();
  await h.bookUpToConfirm({ tour: 'boat-snorkel', time: 'time:09:00', pax: '12' });
  assert.match(h.textOf(h.drain(GUEST).at(-1)), /A group of 12, love it!/);
  assert.match(h.textOf(h.drain(OWNER)[0]), /^Large group: Ana/);
  assert.equal(h.db.listRequests().length, 0);
  assert.equal(h.drain(OP.A).length, 0);
});

test('cancel via admin: guest and holding operator are told', async () => {
  const h = harness();
  await h.bookUpToConfirm();
  await h.send(GUEST, { replyId: 'confirm:yes' });
  await h.send(OP.B, { replyId: h.payloadsOf(templatesTo(h, OP.B)[0])[0] });
  h.drain();
  const r = await h.service.cancel(h.db.listRequests()[0].id);
  assert.equal(r.status, 'cancelled');
  assert.match(h.textOf(h.drain(GUEST)[0]), /was cancelled/);
  assert.match(h.textOf(h.drain(OP.B)[0]), /fue cancelada/);
});

test('operators double-booked across two requests must use the buttons', async () => {
  const h = harness();
  await h.service.startRequest({ guestPhone: '1111', tourId: 'surf-lesson', date: '2026-12-16', time: '07:00', pax: 1 });
  await h.service.startRequest({ guestPhone: '2222', tourId: 'surf-lesson', date: '2026-12-17', time: '07:00', pax: 1 });
  h.drain();
  await h.send(OP.A, { text: 'si' });
  assert.match(h.textOf(h.drain(OP.A)[0]), /más de una solicitud/);
  assert.ok(h.db.listRequests().every((r) => r.status === 'searching'));
});

test('ordinary chat is left alone', async () => {
  const h = harness();
  assert.equal(await h.send(GUEST, { text: 'Hi, are you open for lunch today?' }), 'ignored');
  assert.equal(await h.send(OP.C, { text: 'Hola, ¿cómo va todo?' }), 'ignored');
  assert.equal(await h.send(OP.C, { text: 'si' }), 'ignored', 'no open request for C');
  assert.equal(h.drain().length, 0);
});

test('duplicate webhook deliveries are processed once', async () => {
  const h = harness();
  const msg = { id: 'wamid.same', from: GUEST, name: 'Ana', text: 'tours please', replyId: null };
  assert.equal(await h.handleInbound(msg), 'guest');
  assert.equal(await h.handleInbound({ ...msg }), 'duplicate');
  assert.equal(h.drain(GUEST).length, 1);
});
