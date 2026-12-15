import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, GUEST } from './helpers.js';

test('Spanish speakers get Spanish', async () => {
  const h = harness();
  await h.send(GUEST, { text: 'Hola! quiero reservar una excursión para mañana' });
  const [menu] = h.drain(GUEST);
  assert.match(menu.interactive.body.text, /Estos son los tours/);
  assert.equal(menu.interactive.action.sections[0].rows[0].title, 'Clase de surf');
});

test('typed answers work as well as buttons', async () => {
  const h = harness();
  await h.send(GUEST, { text: 'Do you do fishing trips?' });
  await h.send(GUEST, { text: '2' }); // second tour in the list
  await h.send(GUEST, { text: '20 dec' });
  // fishing has a single 06:00 departure, so no time question
  const askPax = h.drain(GUEST).at(-1);
  assert.match(h.textOf(askPax), /How many people/);
  await h.send(GUEST, { text: 'we are 3' });
  assert.match(h.textOf(h.drain(GUEST).at(-1)), /Sport fishing trip[\s\S]*Sun 20 Dec at 06:00[\s\S]*3 people[\s\S]*₡180,000 \(≈ \$360\)/);
});

test('dates: past, too far, wrong weekday and same-day cutoff', async () => {
  const h = harness(); // Tue 15 Dec 2026, 09:00 local
  await h.send(GUEST, { text: 'tours?' });
  await h.send(GUEST, { replyId: 'tour:horseback' });
  await h.send(GUEST, { replyId: 'date:other' });
  await h.send(GUEST, { text: '20/12' }); // Sunday; horseback runs Mon-Sat
  assert.match(h.textOf(h.drain(GUEST).at(-2)), /doesn't run on Sundays/);
  await h.send(GUEST, { text: '1/1/2026' });
  assert.match(h.textOf(h.drain(GUEST).at(-2)), /already passed/);
  await h.send(GUEST, { text: 'today' }); // 08:00 is gone, 16:00 is the only one left → straight to pax
  assert.match(h.textOf(h.drain(GUEST).at(-1)), /How many people/);
  const conv = h.db.getConversation(GUEST);
  assert.deepEqual([conv.data.date, conv.data.time], ['2026-12-15', '16:00']);
});

test('minimum group size', async () => {
  const h = harness();
  await h.bookUpToConfirm({ tour: 'fishing', time: null, pax: '1' });
  assert.match(h.textOf(h.drain(GUEST).at(-1)), /at least 2 people/);
  await h.send(GUEST, { text: '2' });
  assert.equal(h.db.getConversation(GUEST).state, 'confirm');
});

test('going off-script hands over to a human after a couple of tries', async () => {
  const h = harness();
  await h.send(GUEST, { text: 'tours' });
  await h.send(GUEST, { text: 'actually, can I bring my dog to the restaurant?' });
  await h.send(GUEST, { text: 'hello??' });
  await h.send(GUEST, { text: 'hello???' });
  assert.match(h.textOf(h.drain(GUEST).at(-1)), /someone from our team will reply/);
  assert.equal(h.db.getConversation(GUEST), undefined);
});

test('cancel and conversation timeout', async () => {
  const h = harness();
  await h.send(GUEST, { text: 'tours' });
  await h.send(GUEST, { text: 'cancel' });
  assert.match(h.textOf(h.drain(GUEST).at(-1)), /No problem! Just write "tours"/);

  await h.send(GUEST, { text: 'tours' });
  h.advance(121);
  assert.equal(await h.send(GUEST, { text: 'thanks!' }), 'ignored');
});

test('asking again while a request is open shows its status / payment link', async () => {
  const h = harness();
  await h.bookUpToConfirm();
  await h.send(GUEST, { replyId: 'confirm:yes' });
  h.drain();
  await h.send(GUEST, { text: 'any news on the tour?' });
  assert.match(h.textOf(h.drain(GUEST)[0]), /still working on your Surf lesson request/);
});
