import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, GUEST, OP } from './helpers.js';
import { parseEchoes } from '../src/whatsapp.js';

const lastText = (h, phone) => h.textOf(h.drain(phone).at(-1));

test('a question in the middle of booking goes straight to the owner', async () => {
  const h = harness();
  await h.send(GUEST, { text: 'tours' });
  await h.send(GUEST, { replyId: 'tour:surf-lesson' });
  h.drain();
  await h.send(GUEST, { text: 'Can my 6 year old do the surf lesson?' });

  assert.match(lastText(h, GUEST), /Let me check on that/);
  const alert = h.drainAlerts().at(-1).body;
  assert.match(alert, /^Ana \(\+50588881234\) needs you \(was booking Surf lesson\)\. They wrote: "Can my 6 year old do the surf lesson\?"/);
  assert.match(alert, /bot stays out of that chat for 12h/);
  assert.equal(h.db.getConversation(GUEST), undefined);

  // the bot stays quiet while the owner handles it, even if "tours" comes up again
  assert.equal(await h.send(GUEST, { text: 'ok and what about the boat tours' }), 'ignored');
  assert.equal(h.drain().length, 0);

  // ...and is back after the pause
  h.advance(12 * 60 + 1);
  assert.equal(await h.send(GUEST, { text: 'tours please' }), 'guest');
});

test('short unclear answers get a second chance before handing over', async () => {
  const h = harness();
  await h.send(GUEST, { text: 'tours' });
  await h.send(GUEST, { replyId: 'tour:surf-lesson' });
  await h.send(GUEST, { replyId: 'date:other' });
  await h.send(GUEST, { text: 'hmm' });
  assert.equal(h.drainAlerts().length, 0, 'no alert yet');
  await h.send(GUEST, { text: 'Dec 18?' }); // still understood
  assert.equal(h.db.getConversation(GUEST).state, 'time');
});

test('asking for a person hands over at any point', async () => {
  const h = harness();
  await h.send(GUEST, { text: 'Hola, puedo hablar con alguien?' });
  assert.match(lastText(h, GUEST), /Déjame revisar eso/);
  assert.match(h.drainAlerts().at(-1).body, /needs you\. They wrote: "Hola, puedo hablar con alguien\?"/);

  const h2 = harness();
  await h2.bookUpToConfirm();
  h2.drain();
  await h2.send(GUEST, { text: 'I would rather talk to someone first' });
  assert.match(h2.drainAlerts().at(-1).body, /needs you \(was booking Surf lesson for Wed 16 Dec\)/);
});

test('large groups also pause the bot for that chat', async () => {
  const h = harness();
  await h.bookUpToConfirm({ tour: 'boat-snorkel', pax: '14' });
  assert.match(h.drainAlerts().at(-1).body, /^Large group/);
  assert.equal(await h.send(GUEST, { text: 'tours?' }), 'ignored');
});

test('when the owner replies by hand from the Business app, the bot steps aside', async () => {
  const h = harness();
  await h.send(GUEST, { text: 'tours' });
  assert.equal(h.db.getConversation(GUEST).state, 'tour');

  // the bot's own messages are echoed too: those must not pause anything
  const ownId = h.wa.outbox.at(-1);
  assert.ok(ownId);
  assert.equal(h.handleInbound.echo({ id: 'dry-1', to: GUEST }), 'own');

  assert.equal(h.handleInbound.echo({ id: 'wamid.byhand', to: GUEST }), 'paused');
  assert.equal(h.handleInbound.echo({ id: 'wamid.byhand', to: GUEST }), 'duplicate');
  assert.equal(h.db.getConversation(GUEST), undefined);
  assert.equal(await h.send(GUEST, { replyId: 'tour:fishing' }), 'ignored');

  // chatting with an operator by hand doesn't pause anything
  assert.equal(h.handleInbound.echo({ id: 'wamid.op', to: OP.A }), 'ignored');
});

test('parseEchoes reads smb_message_echoes', () => {
  const body = { entry: [{ changes: [
    { field: 'smb_message_echoes', value: { message_echoes: [{ id: 'wamid.e1', from: '50622220000', to: '50688881234', type: 'text', text: { body: 'Hi Ana!' } }] } },
    { field: 'messages', value: { messages: [] } },
  ] }] };
  assert.deepEqual(parseEchoes(body), [{ id: 'wamid.e1', to: '50688881234' }]);
});

test('guests with a booking who write about something else: owner alerted, at most every 30 min', async () => {
  const h = harness();
  await h.bookUpToConfirm();
  await h.send(GUEST, { replyId: 'confirm:yes' });
  const tpl = h.all(OP.B).find((m) => m.type === 'template');
  await h.send(OP.B, { replyId: h.payloadsOf(tpl)[0] });
  const r = h.db.listRequests()[0];
  await h.service.handlePaid({ requestId: r.id, paymentId: 'cs_1' });
  h.drain();

  assert.equal(await h.send(GUEST, { text: 'Could we move it to 15:00 instead' }), 'ignored');
  assert.match(h.drainAlerts().at(-1).body, new RegExp(`^Ana \\(\\+50588881234\\), booking ${r.ref} \\(Surf lesson Wed 16 Dec, confirmed\\), wrote: "Could we move it to 15:00 instead"`));
  assert.equal(h.drain(GUEST).length, 0, 'bot does not answer it');

  await h.send(GUEST, { text: 'also, where do we meet' });
  assert.equal(h.drainAlerts().length, 0, 'throttled');
  h.advance(31);
  await h.send(GUEST, { text: 'hello?' });
  assert.equal(h.drainAlerts().length, 1);

  // after the tour date, ordinary messages are not about the booking any more
  h.advance(3 * 24 * 60);
  await h.send(GUEST, { text: 'thanks for everything!' });
  assert.equal(h.drainAlerts().length, 0);
});

test('guests without a booking chatting normally: left alone, no alert', async () => {
  const h = harness();
  assert.equal(await h.send(GUEST, { text: 'Are you open for dinner tonight?' }), 'ignored');
  assert.equal(h.drain().length, 0);
});

test('silent mode: guest gets no reply, owner still gets the alert', async () => {
  const h = harness({ settings: { handoffReply: 'silent' } });
  await h.send(GUEST, { text: 'tours' });
  h.drain();
  await h.send(GUEST, { text: 'Do you have life jackets for kids?' });
  assert.equal(h.drain(GUEST).length, 0);
  assert.match(h.drainAlerts().at(-1).body, /needs you \(was in the tour menu\)\. They wrote: "Do you have life jackets for kids\?"/);

  await h.bookUpToConfirm({ tour: 'boat-snorkel', pax: '14' }); // paused: ignored entirely
  assert.equal(h.drain(GUEST).length, 0);
});

test('no message says "our team": the guest always talks to one person', async () => {
  const { t } = await import('../src/messages.js');
  for (const lang of ['en', 'es']) {
    for (const key of ['handoff', 'largeGroup', 'noAvailability', 'cancelledByUs']) {
      assert.doesNotMatch(t(lang, key, { pax: 12, tour: 'X', date: 'Y', ref: 'R' }), /team|equipo|\{owner\}/i, `${lang}.${key}`);
    }
  }
});
