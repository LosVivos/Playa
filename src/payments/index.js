import Stripe from 'stripe';

/**
 * Payment providers share one small interface:
 *   createLink({ request, productName, unitAmountCents, quantity, currency, expiresAt }) -> { id, url }
 *   expire(id)            cancel an unpaid link (best effort)
 *   isPaid(id) -> bool    used when a webhook may have been missed
 *   parseWebhook(rawBody, headers) -> [{ kind: 'paid' | 'expired', paymentId, requestId }]
 * To use another processor (PayPal, a local bank gateway...) add one more provider here.
 */
export function createPayments(env, { publicBaseUrl, stripeClient } = {}) {
  if (env.provider === 'manual') return createManualPayments({ publicBaseUrl });
  if (env.provider === 'stripe') {
    if (!stripeClient && !env.stripeSecretKey) throw new Error('STRIPE_SECRET_KEY is required when PAYMENT_PROVIDER=stripe');
    return createStripePayments({ stripe: stripeClient ?? new Stripe(env.stripeSecretKey), webhookSecret: env.stripeWebhookSecret, publicBaseUrl });
  }
  throw new Error(`Unknown PAYMENT_PROVIDER "${env.provider}" (use "stripe" or "manual")`);
}

export function createStripePayments({ stripe, webhookSecret, publicBaseUrl }) {
  return {
    name: 'stripe',
    async createLink({ request, productName, unitAmountCents, quantity, currency, expiresAt }) {
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        line_items: [
          { quantity, price_data: { currency, unit_amount: unitAmountCents, product_data: { name: productName } } },
        ],
        // Stripe requires expiry between 30 minutes and 24 hours from now.
        expires_at: Math.floor(expiresAt / 1000),
        client_reference_id: request.id,
        metadata: { request_id: request.id, ref: request.ref },
        payment_intent_data: { metadata: { request_id: request.id, ref: request.ref }, description: `${productName} (${request.ref})` },
        success_url: `${publicBaseUrl}/paid?ref=${encodeURIComponent(request.ref)}`,
        cancel_url: `${publicBaseUrl}/paid?ref=${encodeURIComponent(request.ref)}&cancelled=1`,
      });
      return { id: session.id, url: session.url };
    },
    async expire(id) {
      try {
        await stripe.checkout.sessions.expire(id);
      } catch {
        // already paid or already expired
      }
    },
    async isPaid(id) {
      const s = await stripe.checkout.sessions.retrieve(id);
      return s.payment_status === 'paid' || s.payment_status === 'no_payment_required';
    },
    parseWebhook(rawBody, headers) {
      if (!webhookSecret) throw new Error('STRIPE_WEBHOOK_SECRET is not set');
      const event = stripe.webhooks.constructEvent(rawBody, headers['stripe-signature'], webhookSecret);
      const s = event.data.object;
      const base = { eventId: event.id, paymentId: s.id, requestId: s.metadata?.request_id ?? s.client_reference_id };
      switch (event.type) {
        case 'checkout.session.completed':
          return s.payment_status === 'paid' ? [{ ...base, kind: 'paid' }] : [];
        case 'checkout.session.async_payment_succeeded':
          return [{ ...base, kind: 'paid' }];
        case 'checkout.session.expired':
          return [{ ...base, kind: 'expired' }];
        default:
          return [];
      }
    },
  };
}

/**
 * "manual": no processor. The guest gets a link to a page with your payment instructions
 * (bank transfer, pay at reception...), and you mark the request paid via the admin API.
 */
export function createManualPayments({ publicBaseUrl }) {
  return {
    name: 'manual',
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
