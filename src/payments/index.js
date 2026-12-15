import crypto from 'node:crypto';

/**
 * Payment providers share one small interface:
 *   createLink({ request, productName, unitAmountCents, quantity, currency, guestName, guestPhone }) -> { id, url }
 *   expire(id)            cancel an unpaid link (best effort)
 *   isPaid(id) -> bool    polled while a guest has an open link, in case a webhook is missed
 *   parseWebhook(rawBody, headers) -> [{ kind: 'paid', eventId, paymentId, requestId }]
 */
export function createPayments(env, { publicBaseUrl, fetchImpl } = {}) {
  if (env.provider === 'manual') return createManualPayments({ publicBaseUrl });
  if (env.provider === 'onvo') {
    if (!env.onvoSecretKey) throw new Error('ONVO_SECRET_KEY is required when PAYMENT_PROVIDER=onvo');
    return createOnvoPayments({
      secretKey: env.onvoSecretKey,
      webhookSecret: env.onvoWebhookSecret,
      paymentMethods: env.onvoPaymentMethods,
      publicBaseUrl,
      fetchImpl,
    });
  }
  throw new Error(`Unknown PAYMENT_PROVIDER "${env.provider}" (use "onvo" or "manual")`);
}

// ---------------------------------------------------------------------------
// ONVO Pay (Costa Rica): one link where the guest pays by card or SINPE Móvil.
// Docs: https://docs.onvopay.com  (checkout one-time links, signed webhooks)
// ---------------------------------------------------------------------------

const ONVO_API = 'https://api.onvopay.com';
const SIGNATURE_TOLERANCE_S = 300;

export class OnvoError extends Error {}

/** Verify an `X-Onvo-Signature: t=<unix>,v1=<hex>[,v1=<hex>]` header (HMAC-SHA256 of `${t}.${rawBody}`). */
export function verifyOnvoSignature(rawBody, header, secret, nowMs = Date.now()) {
  if (!header || !secret) return false;
  const parts = header.split(',').map((p) => p.trim().split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || !sigs.length || !/^\d+$/.test(t)) return false;
  if (Math.abs(nowMs / 1000 - Number(t)) > SIGNATURE_TOLERANCE_S) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.`).update(rawBody).digest('hex');
  return sigs.some((s) => s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
}

export function createOnvoPayments({ secretKey, webhookSecret, paymentMethods = ['card', 'mobile_number'], publicBaseUrl, fetchImpl = fetch, clock = Date.now }) {
  async function call(method, path, body) {
    const res = await fetchImpl(`${ONVO_API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = Array.isArray(data?.message) ? data.message.join('; ') : data?.message ?? res.status;
      throw new OnvoError(`ONVO ${method} ${path} failed: ${msg}`);
    }
    return data;
  }

  return {
    name: 'onvo',
    pollable: true,

    async createLink({ request, productName, unitAmountCents, quantity, currency, guestName, guestPhone }) {
      if (paymentMethods.includes('mobile_number') && currency.toUpperCase() !== 'CRC') {
        throw new OnvoError('SINPE Móvil through ONVO only works in colones: set "currency": "crc" in settings.json');
      }
      const back = `${publicBaseUrl}/paid?ref=${encodeURIComponent(request.ref)}`;
      const session = await call('POST', '/v1/checkout/sessions/one-time-link', {
        ...(guestName ? { customerName: guestName } : {}),
        ...(guestPhone ? { customerPhone: `+${guestPhone}` } : {}),
        redirectUrl: back,
        cancelUrl: `${back}&cancelled=1`,
        paymentMethodTypes: paymentMethods,
        lineItems: [{ quantity, unitAmount: unitAmountCents, currency: currency.toUpperCase(), description: productName }],
        metadata: { request_id: request.id, ref: request.ref },
      });
      if (!session.id || !session.url) throw new OnvoError('ONVO did not return a checkout id and url');
      return { id: session.id, url: session.url };
    },

    async expire(id) {
      try {
        await call('POST', `/v1/checkout/sessions/${encodeURIComponent(id)}/expire`);
      } catch {
        // already paid or already expired
      }
    },

    async isPaid(id) {
      const s = await call('GET', `/v1/checkout/sessions/${encodeURIComponent(id)}`);
      return s.paymentStatus === 'paid';
    },

    parseWebhook(rawBody, headers) {
      if (!webhookSecret) throw new OnvoError('ONVO_WEBHOOK_SECRET is not set');
      if (!verifyOnvoSignature(rawBody, headers['x-onvo-signature'], webhookSecret, clock())) {
        throw new OnvoError('invalid ONVO signature');
      }
      const event = JSON.parse(rawBody.toString('utf8'));
      const obj = event?.data?.object ?? {};
      const eventId = event.id ?? headers['x-onvo-event-id'];
      if (event.type === 'checkout_session.succeeded' && obj.paymentStatus === 'paid') {
        return [{ kind: 'paid', eventId, paymentId: obj.id, requestId: obj.metadata?.request_id }];
      }
      // Fallback, in case ONVO copies the checkout metadata onto the payment intent.
      if (event.type === 'payment_intent.succeeded' && obj.metadata?.request_id) {
        return [{ kind: 'paid', eventId, paymentId: null, requestId: obj.metadata.request_id }];
      }
      return [];
    },
  };
}

// ---------------------------------------------------------------------------
// "manual": no processor. The guest gets a page with your payment instructions
// (cash at reception, bank transfer...) and you mark the request paid via the admin API.
// ---------------------------------------------------------------------------

export function createManualPayments({ publicBaseUrl }) {
  return {
    name: 'manual',
    pollable: false,
    async createLink({ request }) {
      return { id: `manual_${request.id}`, url: `${publicBaseUrl}/pay/${encodeURIComponent(request.ref)}` };
    },
    async expire() {},
    async isPaid() {
      return false;
    },
    parseWebhook() {
      return [];
    },
  };
}
