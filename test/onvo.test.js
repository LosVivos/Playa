import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createOnvoPayments, verifyOnvoSignature, createPayments } from '../src/payments/index.js';
import { harness, GUEST, OP } from './helpers.js';

const SECRET = 'whsec_test';
const NOW = Date.parse('2026-12-15T15:00:00Z');
const sign = (raw, t = Math.floor(NOW / 1000), secret = SECRET) =>
  `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;

function fakeFetch(responses) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body && JSON.parse(init.body) });
    const [status, body] = responses.shift() ?? [200, {}];
    return new Response(JSON.stringify(body), { status });
  };
  fn.calls = calls;
  return fn;
}

const request = { id: 'req-1', ref: 'PLV-AB12' };

test('creates a one-time checkout link for card + SINPE Móvil in colones', async () => {
  const fetchImpl = fakeFetch([[201, { id: 'cs_123', url: 'https://checkout.onvopay.com/pay/cs_123', paymentStatus: 'unpaid' }]]);
  const onvo = createOnvoPayments({ secretKey: 'onvo_test_secret_key_x', webhookSecret: SECRET, publicBaseUrl: 'https://tours.example.com', fetchImpl });
  const link = await onvo.createLink({ request, productName: 'Surf lesson, 2026-12-16 09:00', unitAmountCents: 3_000_000, quantity: 2, currency: 'crc', guestName: 'Ana', guestPhone: '50688881234' });
  assert.deepEqual(link, { id: 'cs_123', url: 'https://checkout.onvopay.com/pay/cs_123' });

  const [call] = fetchImpl.calls;
  assert.equal(call.url, 'https://api.onvopay.com/v1/checkout/sessions/one-time-link');
  assert.equal(call.method, 'POST');
  assert.equal(call.headers.Authorization, 'Bearer onvo_test_secret_key_x');
  assert.deepEqual(call.body, {
    customerName: 'Ana',
    customerPhone: '+50688881234',
    redirectUrl: 'https://tours.example.com/paid?ref=PLV-AB12',
    cancelUrl: 'https://tours.example.com/paid?ref=PLV-AB12&cancelled=1',
    paymentMethodTypes: ['card', 'mobile_number'],
    lineItems: [{ quantity: 2, unitAmount: 3_000_000, currency: 'CRC', description: 'Surf lesson, 2026-12-16 09:00' }],
    metadata: { request_id: 'req-1', ref: 'PLV-AB12' },
  });
});

test('refuses SINPE in dollars and surfaces ONVO errors', async () => {
  const onvo = createOnvoPayments({ secretKey: 'k', publicBaseUrl: 'x', fetchImpl: fakeFetch([[400, { statusCode: 400, message: ['lineItems must not be empty'] }]]) });
  await assert.rejects(onvo.createLink({ request, productName: 'x', unitAmountCents: 100, quantity: 1, currency: 'usd' }), /only works in colones/);
  await assert.rejects(onvo.createLink({ request, productName: 'x', unitAmountCents: 100, quantity: 1, currency: 'crc' }), /lineItems must not be empty/);
});

test('isPaid and expire call the checkout session endpoints', async () => {
  const fetchImpl = fakeFetch([[200, { id: 'cs_1', paymentStatus: 'unpaid' }], [200, { id: 'cs_1', paymentStatus: 'paid' }], [201, {}]]);
  const onvo = createOnvoPayments({ secretKey: 'k', publicBaseUrl: 'x', fetchImpl });
  assert.equal(await onvo.isPaid('cs_1'), false);
  assert.equal(await onvo.isPaid('cs_1'), true);
  await onvo.expire('cs_1');
  assert.deepEqual(fetchImpl.calls.map((c) => `${c.method} ${c.url}`), [
    'GET https://api.onvopay.com/v1/checkout/sessions/cs_1',
    'GET https://api.onvopay.com/v1/checkout/sessions/cs_1',
    'POST https://api.onvopay.com/v1/checkout/sessions/cs_1/expire',
  ]);
});

test('webhook signature: valid, wrong secret, stale, rotated', () => {
  const raw = Buffer.from('{"id":"evt_1"}');
  assert.equal(verifyOnvoSignature(raw, sign(raw), SECRET, NOW), true);
  assert.equal(verifyOnvoSignature(raw, sign(raw, undefined, 'whsec_other'), SECRET, NOW), false);
  assert.equal(verifyOnvoSignature(raw, sign(raw, Math.floor(NOW / 1000) - 301), SECRET, NOW), false);
  assert.equal(verifyOnvoSignature(raw, undefined, SECRET, NOW), false);
  const t = Math.floor(NOW / 1000);
  const rotated = `t=${t},v1=${'0'.repeat(64)},${sign(raw).split(',')[1]}`;
  assert.equal(verifyOnvoSignature(raw, rotated, SECRET, NOW), true);
});

test('webhook parsing: paid checkout session → paid event', () => {
  const onvo = createOnvoPayments({ secretKey: 'k', webhookSecret: SECRET, publicBaseUrl: 'x', clock: () => NOW });
  const event = (type, object) => Buffer.from(JSON.stringify({ id: 'evt_9', object: 'event', type, data: { object } }));
  const paid = event('checkout_session.succeeded', { id: 'cs_9', paymentStatus: 'paid', metadata: { request_id: 'req-9', ref: 'PLV-X' } });
  assert.deepEqual(onvo.parseWebhook(paid, { 'x-onvo-signature': sign(paid) }), [{ kind: 'paid', eventId: 'evt_9', paymentId: 'cs_9', requestId: 'req-9' }]);
  const unpaid = event('checkout_session.succeeded', { id: 'cs_9', paymentStatus: 'unpaid', metadata: {} });
  assert.deepEqual(onvo.parseWebhook(unpaid, { 'x-onvo-signature': sign(unpaid) }), []);
  const other = event('refund.succeeded', { id: 're_1' });
  assert.deepEqual(onvo.parseWebhook(other, { 'x-onvo-signature': sign(other) }), []);
  assert.throws(() => onvo.parseWebhook(paid, { 'x-onvo-signature': 't=1,v1=00' }), /invalid ONVO signature/);
});

test('createPayments picks ONVO by default and needs a key', () => {
  assert.throws(() => createPayments({ provider: 'onvo' }), /ONVO_SECRET_KEY/);
  assert.equal(createPayments({ provider: 'onvo', onvoSecretKey: 'k', onvoPaymentMethods: ['card'] }).name, 'onvo');
  assert.equal(createPayments({ provider: 'manual' }).name, 'manual');
  assert.throws(() => createPayments({ provider: 'stripe' }), /Unknown PAYMENT_PROVIDER/);
});

test('missed webhook: open links are polled and confirmed within minutes', async () => {
  const h = harness();
  h.payments.pollable = true;
  await h.bookUpToConfirm();
  await h.send(GUEST, { replyId: 'confirm:yes' });
  const tpl = h.all(OP.B).find((m) => m.type === 'template');
  await h.send(OP.B, { replyId: h.payloadsOf(tpl)[0] });
  await h.service.tick(); // not paid yet
  assert.equal(h.db.listRequests()[0].status, 'awaiting_payment');
  h.payments.paid.add('cs_1');
  h.advance(1);
  await h.service.tick(); // polled < 2 min ago: skipped
  assert.equal(h.db.listRequests()[0].status, 'awaiting_payment');
  h.advance(2);
  await h.service.tick();
  assert.equal(h.db.listRequests()[0].status, 'confirmed');
});
