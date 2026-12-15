import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { harness, GUEST, quietLog } from './helpers.js';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config.js';

let h;
let server;
let base;
const env = loadEnv({ ADMIN_API_KEY: 'admin-key', WHATSAPP_VERIFY_TOKEN: 'verify-me', WHATSAPP_APP_SECRET: 'app-secret' });

before(async () => {
  h = harness();
  const app = createApp({ env, db: h.db, config: h.config, service: h.service, payments: { ...h.payments, name: 'manual' }, handleInbound: h.handleInbound, log: quietLog });
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const sign = (raw) => 'sha256=' + crypto.createHmac('sha256', 'app-secret').update(raw).digest('hex');
const waBody = (text, id = 'wamid.http1') => JSON.stringify({
  entry: [{ changes: [{ field: 'messages', value: { contacts: [{ wa_id: GUEST, profile: { name: 'Ana' } }], messages: [{ id, from: GUEST, timestamp: '1', type: 'text', text: { body: text } }] } }] }],
});

test('webhook verification handshake', async () => {
  const ok = await fetch(`${base}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=42`);
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), '42');
  const bad = await fetch(`${base}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=42`);
  assert.equal(bad.status, 403);
});

test('webhook rejects bad signatures and processes good ones', async () => {
  const raw = waBody('tours please');
  const bad = await fetch(`${base}/webhooks/whatsapp`, { method: 'POST', body: raw, headers: { 'x-hub-signature-256': 'sha256=00', 'content-type': 'application/json' } });
  assert.equal(bad.status, 401);
  const good = await fetch(`${base}/webhooks/whatsapp`, { method: 'POST', body: raw, headers: { 'x-hub-signature-256': sign(raw), 'content-type': 'application/json' } });
  assert.equal(good.status, 200);
  assert.equal(h.drain(GUEST)[0].interactive.type, 'list');
});

test('admin API: auth, create, mark paid, manual pay page', async () => {
  assert.equal((await fetch(`${base}/api/requests`)).status, 401);
  const auth = { authorization: 'Bearer admin-key', 'content-type': 'application/json' };

  const invalid = await fetch(`${base}/api/requests`, { method: 'POST', headers: auth, body: JSON.stringify({ tourId: 'nope' }) });
  assert.equal(invalid.status, 400);

  const created = await fetch(`${base}/api/requests`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ guestPhone: '+505 7777 0000', guestName: 'Luis', tourId: 'fishing', date: '2026-12-20', pax: 2 }),
  });
  assert.equal(created.status, 201);
  const r = await created.json();
  assert.equal(r.status, 'searching');
  assert.equal(r.time, '06:00');
  assert.equal(r.offers.length, 2); // fishing: C and D

  const list = await (await fetch(`${base}/api/requests?status=searching`, { headers: auth })).json();
  assert.ok(list.some((x) => x.ref === r.ref));

  // An operator accepts, the guest pays cash at reception, you mark it paid
  const offer = r.offers[0];
  await h.service.handleOperatorMessage(h.config.operator(offer.operator_id), { replyId: `offer:${offer.id}:yes` });
  const paid = await (await fetch(`${base}/api/requests/${r.ref}/mark-paid`, { method: 'POST', headers: auth })).json();
  assert.equal(paid.status, 'confirmed');
  assert.ok(paid.events.some((e) => e.type === 'confirmed'));

  const pay = await fetch(`${base}/pay/${r.ref}`);
  assert.equal(pay.status, 200);
  assert.match(await pay.text(), /₡120,000/);
});
