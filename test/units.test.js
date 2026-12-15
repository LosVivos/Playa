import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { parseDate, todayIn } from '../src/dates.js';
import { parseWebhook, verifyWebhookSignature, createWhatsApp } from '../src/whatsapp.js';
import { buildBusinessConfig } from '../src/config.js';
import { quietLog } from './helpers.js';

test('parseDate', () => {
  const today = '2026-12-15';
  const cases = {
    today: '2026-12-15', hoy: '2026-12-15', tomorrow: '2026-12-16', 'mañana': '2026-12-16', 'pasado mañana': '2026-12-17',
    '18/12': '2026-12-18', '12/18': '2026-12-18', '3/1': '2027-01-03', '18-12-2026': '2026-12-18', '5/1/27': '2027-01-05',
    '2027-02-01': '2027-02-01', 'Dec 18': '2026-12-18', 'December 18th': '2026-12-18', '18 dic': '2026-12-18',
    '18 de diciembre': '2026-12-18', 'jueves 18 de diciembre': '2026-12-18', '2 enero': '2027-01-02', '31/02': null,
    'next week': null, '': null,
  };
  for (const [input, want] of Object.entries(cases)) assert.equal(parseDate(input, today), want, input);
});

test('todayIn respects the timezone', () => {
  const t = Date.parse('2026-12-16T03:00:00Z');
  assert.equal(todayIn('America/Managua', t), '2026-12-15');
  assert.equal(todayIn('UTC', t), '2026-12-16');
});

test('parseWebhook understands text, template buttons and list replies', () => {
  const body = {
    entry: [{ changes: [{ field: 'messages', value: {
      contacts: [{ wa_id: '111', profile: { name: 'Ana' } }],
      messages: [
        { id: 'a', from: '111', timestamp: '1', type: 'text', text: { body: 'hi' } },
        { id: 'b', from: '222', timestamp: '1', type: 'button', button: { payload: 'offer:x:yes', text: 'Yes' } },
        { id: 'c', from: '111', timestamp: '1', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'tour:fishing', title: 'Fishing' } } },
      ],
      statuses: [{ id: 'ignored' }],
    } }] }],
  };
  const out = parseWebhook(body);
  assert.deepEqual(out.map((m) => [m.id, m.name, m.text, m.replyId]), [
    ['a', 'Ana', 'hi', null], ['b', null, 'Yes', 'offer:x:yes'], ['c', 'Ana', 'Fishing', 'tour:fishing'],
  ]);
});

test('webhook signature check', () => {
  const raw = Buffer.from('{"x":1}');
  const sig = 'sha256=' + crypto.createHmac('sha256', 'secret').update(raw).digest('hex');
  assert.equal(verifyWebhookSignature(raw, sig, 'secret'), true);
  assert.equal(verifyWebhookSignature(raw, sig, 'other'), false);
  assert.equal(verifyWebhookSignature(raw, undefined, 'secret'), false);
});

test('template parameters are made WhatsApp-safe and buttons get payloads', async () => {
  const wa = createWhatsApp({ dryRun: true, log: quietLog });
  await wa.sendTemplate('1', 'tpl', 'es', ['a\nb', 'c'], ['offer:1:yes', 'offer:1:no']);
  const tpl = wa.outbox[0].template;
  assert.equal(tpl.components[0].parameters[0].text, 'a · b');
  assert.deepEqual(tpl.components.slice(1).map((c) => [c.index, c.parameters[0].payload]), [['0', 'offer:1:yes'], ['1', 'offer:1:no']]);
});

test('real send posts to the Graph API and surfaces errors', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push([url, JSON.parse(init.body)]);
    return calls.length === 1
      ? new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), { status: 200 })
      : new Response(JSON.stringify({ error: { message: 'Re-engagement message', code: 131047 } }), { status: 400 });
  };
  const wa = createWhatsApp({ token: 't', phoneNumberId: 'PNID', fetchImpl, log: quietLog });
  assert.deepEqual(await wa.sendText('123', 'hi'), { id: 'wamid.1' });
  assert.equal(calls[0][0], 'https://graph.facebook.com/v23.0/PNID/messages');
  await assert.rejects(wa.sendText('123', 'hi'), (e) => e.code === 131047);
});

test('config validation', () => {
  assert.throws(() => buildBusinessConfig({ tours: [{ id: 'a', name: 'A', pricePerPerson: 1 }], operators: [{ id: 'o', phone: '1', tours: ['b'] }] }), /unknown tour b/);
  assert.throws(() => buildBusinessConfig({ settings: { timezone: 'Mars/Base' } }), /Unknown timezone/);
  assert.throws(() => buildBusinessConfig({ settings: { dispatch: { mode: 'random' } } }), /dispatch.mode/);
  const c = buildBusinessConfig({
    tours: [{ id: 'a', name: 'A', pricePerPerson: 1 }],
    operators: [{ id: 'o2', phone: '+1 (555) 2', tours: ['a'], priority: 2 }, { id: 'o1', phone: '1', tours: ['a'], priority: 1 }],
  });
  assert.deepEqual(c.operators.map((o) => o.id), ['o1', 'o2']);
  assert.equal(c.operatorByPhone('15552')?.id, 'o2');
});
