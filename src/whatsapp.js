import crypto from 'node:crypto';

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
// Template parameters may not contain newlines, tabs or more than 4 consecutive spaces.
const templateSafe = (s) => String(s).replace(/[\n\t]+/g, ' · ').replace(/ {4,}/g, '   ');

export class WhatsAppError extends Error {
  constructor(message, { status, code, details } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Minimal WhatsApp Cloud API client. In dry-run mode nothing is sent: messages are
 * pushed to `outbox` and logged, which is what the tests and the simulator use.
 */
export function createWhatsApp({ token, phoneNumberId, apiVersion = 'v23.0', dryRun = false, log = console, fetchImpl = fetch, onSent = () => {} }) {
  const outbox = [];
  let counter = 0;

  async function send(to, message) {
    const payload = { messaging_product: 'whatsapp', recipient_type: 'individual', to, ...message };
    if (dryRun) {
      outbox.push(payload);
      log.info?.(`[wa:dry-run] → ${to} ${describe(payload)}`);
      const id = `dry-${++counter}`;
      onSent(id, to);
      return { id };
    }
    const res = await fetchImpl(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new WhatsAppError(`WhatsApp send to ${to} failed: ${body?.error?.message ?? res.status}`, {
        status: res.status,
        code: body?.error?.code,
        details: body?.error?.error_data?.details,
      });
    }
    const id = body?.messages?.[0]?.id;
    if (id) onSent(id, to);
    return { id };
  }

  return {
    outbox,
    send,

    sendText: (to, text) => send(to, { type: 'text', text: { body: clip(text, 4096), preview_url: true } }),

    /** Up to 3 reply buttons. Button titles are limited to 20 characters. */
    sendButtons: (to, text, buttons) =>
      send(to, {
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: clip(text, 1024) },
          action: {
            buttons: buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.id, title: clip(b.title, 20) } })),
          },
        },
      }),

    /** Single-section list, up to 10 rows. */
    sendList: (to, text, buttonLabel, rows) =>
      send(to, {
        type: 'interactive',
        interactive: {
          type: 'list',
          body: { text: clip(text, 1024) },
          action: {
            button: clip(buttonLabel, 20),
            sections: [
              {
                title: clip(buttonLabel, 24),
                rows: rows.slice(0, 10).map((r) => ({
                  id: r.id,
                  title: clip(r.title, 24),
                  ...(r.description ? { description: clip(r.description, 72) } : {}),
                })),
              },
            ],
          },
        },
      }),

    /**
     * Approved template message (required for business-initiated messages outside the
     * 24-hour customer-service window). `buttonPayloads[i]` fills quick-reply button i.
     */
    sendTemplate: (to, name, languageCode, bodyParams = [], buttonPayloads = []) =>
      send(to, {
        type: 'template',
        template: {
          name,
          language: { code: languageCode },
          components: [
            ...(bodyParams.length
              ? [{ type: 'body', parameters: bodyParams.map((p) => ({ type: 'text', text: templateSafe(p) })) }]
              : []),
            ...buttonPayloads.map((payload, index) => ({
              type: 'button',
              sub_type: 'quick_reply',
              index: String(index),
              parameters: [{ type: 'payload', payload }],
            })),
          ],
        },
      }),
  };
}

function describe(p) {
  switch (p.type) {
    case 'text':
      return JSON.stringify(p.text.body);
    case 'template':
      return `template:${p.template.name} ${JSON.stringify(p.template.components.map((c) => c.parameters.map((x) => x.text ?? x.payload)))}`;
    case 'interactive':
      return `${p.interactive.type}: ${JSON.stringify(p.interactive.body.text)} ${JSON.stringify(
        p.interactive.action.buttons?.map((b) => b.reply.id) ?? p.interactive.action.sections[0].rows.map((r) => r.id),
      )}`;
    default:
      return p.type;
  }
}

/** Verify the X-Hub-Signature-256 header Meta sends with every webhook. */
export function verifyWebhookSignature(rawBody, header, appSecret) {
  if (!header?.startsWith('sha256=')) return false;
  const expected = crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const given = header.slice(7);
  return given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

/**
 * Messages you sent by hand from the WhatsApp Business app on your phone. With
 * "coexistence", Meta reports them in the `smb_message_echoes` webhook field.
 * Returns [{ id, to }].
 */
export function parseEchoes(body) {
  const out = [];
  for (const entry of body?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== 'smb_message_echoes') continue;
      for (const m of change.value?.message_echoes ?? []) if (m.to) out.push({ id: m.id, to: m.to });
    }
  }
  return out;
}

/**
 * Flatten a webhook body into simple inbound messages:
 * { id, from, name, timestamp, type, text, replyId }
 * `replyId` is the id/payload of a tapped button or list row.
 */
export function parseWebhook(body) {
  const out = [];
  for (const entry of body?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== 'messages') continue;
      const v = change.value ?? {};
      const names = Object.fromEntries((v.contacts ?? []).map((c) => [c.wa_id, c.profile?.name]));
      for (const m of v.messages ?? []) {
        const msg = { id: m.id, from: m.from, name: names[m.from] ?? null, timestamp: Number(m.timestamp) * 1000, type: m.type, text: null, replyId: null };
        if (m.type === 'text') msg.text = m.text?.body ?? '';
        else if (m.type === 'button') {
          msg.replyId = m.button?.payload ?? null;
          msg.text = m.button?.text ?? '';
        } else if (m.type === 'interactive') {
          const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
          msg.replyId = r?.id ?? null;
          msg.text = r?.title ?? '';
        }
        out.push(msg);
      }
    }
  }
  return out;
}
