import crypto from 'node:crypto';
import { t, ownerText, formatMoney, formatPrice, formatDate, tourName } from './messages.js';
import { SHEET_HEADER } from './sheets.js';

const MIN = 60_000;
const REF_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
// Typed answers (when an operator replies with text instead of tapping a button).
const END = '(?![\\p{L}\\p{N}])';
const YES = new RegExp(`^(s[ií]|yes|y|ok|okay|dale|claro|disponible|available|✅|👍)${END}`, 'iu');
const NO = new RegExp(`^(no disponible|not available|no|n|ocupado|lleno|full|busy|❌)${END}`, 'iu');

/** Request statuses */
export const STATUS = {
  SEARCHING: 'searching', // operators are being asked
  AWAITING_PAYMENT: 'awaiting_payment', // an operator said yes, guest has a payment link
  CONFIRMED: 'confirmed', // paid; operator and guest confirmed
  NO_AVAILABILITY: 'no_availability', // nobody said yes in time
  PAYMENT_EXPIRED: 'payment_expired', // guest didn't pay in time, operator released
  CANCELLED: 'cancelled', // cancelled by you via the admin API
  ESCALATED: 'escalated', // handed to you (no operator offers the tour, payment link failed...)
  NEEDS_ATTENTION: 'needs_attention', // paid after the hold expired: sort out manually
};

/**
 * The tour booking engine: asks operators, takes the first "yes", sends the guest a
 * payment link, and confirms with everyone once paid. All timing runs off `clock()`
 * and `tick()` so it survives restarts (state lives in the database).
 */
export function createTourService({ db, wa, payments, sheets, config, clock = Date.now, log = console }) {
  const s = config.settings;
  const paymentWindowMs = Math.min(Math.max(s.paymentWindowMinutes, 15), 24 * 60) * MIN;
  const POLL_EVERY_MS = 2 * MIN;
  const lastPolled = new Map();

  // ---------- helpers ----------

  function newRef() {
    for (;;) {
      const bytes = crypto.randomBytes(4);
      const ref = 'PLV-' + [...bytes].map((b) => REF_ALPHABET[b % REF_ALPHABET.length]).join('');
      if (!db.getRequestByRef(ref)) return ref;
    }
  }

  function vars(r, lang = r.lang) {
    const tour = config.tour(r.tour_id);
    const op = r.operator_id ? config.operator(r.operator_id) : null;
    return {
      ref: r.ref,
      tour: tour ? tourName(tour, lang) : r.tour_id,
      date: formatDate(r.date, lang),
      time: r.time ?? '',
      timePart: r.time ? t(lang, 'atTime', { time: r.time }) : '',
      pax: r.pax,
      peopleWord: t(lang, r.pax === 1 ? 'person' : 'people'),
      price: formatPrice(r.amount_cents, s),
      guest: r.guest_name || 'Guest',
      phone: r.guest_phone,
      operator: op?.name ?? '',
      owner: s.ownerName,
    };
  }

  function payoutCents(r) {
    const tour = config.tour(r.tour_id);
    const op = r.operator_id ? config.operator(r.operator_id) : null;
    const perPerson = op?.operatorPrices?.[r.tour_id] ?? tour?.operatorPricePerPerson;
    return perPerson == null ? null : Math.round(perPerson * 100) * r.pax;
  }

  const event = (requestId, type, detail) => db.logEvent(requestId, type, detail, clock());

  async function alertOwner(key, v) {
    const text = ownerText(key, v);
    log.info?.(`[owner] ${text}`);
    if (!s.ownerPhone) return;
    try {
      await wa.sendTemplate(s.ownerPhone, s.templates.ownerAlert, s.templateLanguages.en ?? 'en', [text]);
    } catch (err) {
      log.error?.(`[owner] alert failed: ${err.message}`);
    }
  }

  /** Send to a guest/operator; on failure, tell the owner instead of failing the flow. */
  async function deliver(r, who, fn) {
    try {
      await fn();
      return true;
    } catch (err) {
      log.error?.(`[wa] to ${who} failed for ${r.ref}: ${err.message}`);
      event(r.id, 'delivery_failed', { who, error: err.message });
      await alertOwner('deliveryFailed', { who, ref: r.ref, error: err.message });
      return false;
    }
  }

  function logToSheet(r) {
    if (!sheets?.enabled) return;
    const payout = payoutCents(r);
    const money = (c) => (c == null ? '' : (c / 100).toFixed(2));
    const iso = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 16);
    const row = [
      r.ref, iso(r.created_at), iso(clock()), r.status, vars(r, 'en').tour, r.date, r.time ?? '', r.pax,
      r.guest_name ?? '', `+${r.guest_phone}`, r.operator_id ? config.operator(r.operator_id)?.name ?? r.operator_id : '',
      money(r.status === STATUS.CONFIRMED ? r.amount_cents : null),
      money(r.status === STATUS.CONFIRMED ? payout : null),
      money(r.status === STATUS.CONFIRMED && payout != null ? r.amount_cents - payout : null),
      r.currency.toUpperCase(), r.payment_id ?? '',
    ];
    if (row.length !== SHEET_HEADER.length) throw new Error('sheet row/header mismatch');
    sheets.append(row);
  }

  // ---------- operators ----------

  async function sendOffer(r, offer) {
    const op = config.operator(offer.operator_id);
    const lang = op.lang ?? s.defaultLanguage;
    const v = vars(r, lang);
    const ok = await deliver(r, `operator ${op.name}`, () =>
      wa.sendTemplate(
        op.phone,
        s.templates.availabilityRequest,
        s.templateLanguages[lang] ?? lang,
        [op.name, r.ref, v.tour, v.date, r.time ?? '-', String(r.pax)],
        [`offer:${offer.id}:yes`, `offer:${offer.id}:no`],
      ),
    );
    event(r.id, ok ? 'offer_sent' : 'offer_failed', { operator: op.id });
    if (!ok) {
      db.transitionOffer(offer.id, ['sent'], 'failed');
      await advance(r.id);
    }
  }

  /** After a decline/timeout/failure: ask the next operator, or close with no availability. */
  async function advance(requestId) {
    const r = db.getRequest(requestId);
    if (r?.status !== STATUS.SEARCHING) return;
    const offers = db.offersForRequest(requestId);
    if (offers.some((o) => o.status === 'sent')) return;
    const next = offers.find((o) => o.status === 'queued');
    if (next) {
      const now = clock();
      const deadline = Math.min(now + s.dispatch.operatorTimeoutMinutes * MIN, r.deadline_at ?? Infinity);
      if (db.transitionOffer(next.id, ['queued'], 'sent', { sent_at: now, deadline_at: deadline })) {
        await sendOffer(r, db.getOffer(next.id));
      }
      return;
    }
    await closeNoAvailability(r);
  }

  async function closeNoAvailability(r) {
    if (!db.transitionRequest(r.id, [STATUS.SEARCHING], STATUS.NO_AVAILABILITY, { deadline_at: null }, clock())) return;
    db.expireOffersForRequest(r.id, ['sent', 'queued'], 'expired');
    const fresh = db.getRequest(r.id);
    event(r.id, 'no_availability');
    await deliver(fresh, 'guest', () => wa.sendText(fresh.guest_phone, t(fresh.lang, 'noAvailability', vars(fresh))));
    await alertOwner('noAvailability', vars(fresh, 'en'));
    logToSheet(fresh);
  }

  async function acceptOffer(r, offer, op) {
    const now = clock();
    const expiresAt = now + paymentWindowMs;
    const won = db.tx(() => {
      if (!db.transitionRequest(r.id, [STATUS.SEARCHING], STATUS.AWAITING_PAYMENT, { operator_id: op.id, deadline_at: expiresAt }, now)) return false;
      db.transitionOffer(offer.id, ['sent', 'expired'], 'accepted', { responded_at: now });
      db.expireOffersForRequest(r.id, ['sent', 'queued'], 'superseded');
      return true;
    });
    if (!won) {
      await deliver(r, `operator ${op.name}`, () => wa.sendText(op.phone, t(op.lang, 'opAlreadyTaken', { ref: r.ref })));
      return;
    }
    event(r.id, 'accepted', { operator: op.id });
    const fresh = db.getRequest(r.id);
    const tour = config.tour(r.tour_id);

    let link;
    try {
      link = await payments.createLink({
        request: fresh,
        productName: `${tourName(tour, 'en')}, ${fresh.date}${fresh.time ? ` ${fresh.time}` : ''}`,
        unitAmountCents: Math.round(tour.pricePerPerson * 100),
        quantity: fresh.pax,
        currency: fresh.currency,
        guestName: fresh.guest_name,
        guestPhone: fresh.guest_phone,
        expiresAt,
      });
    } catch (err) {
      log.error?.(`[payments] link for ${r.ref} failed: ${err.message}`);
      db.transitionRequest(r.id, [STATUS.AWAITING_PAYMENT], STATUS.ESCALATED, { deadline_at: null }, clock());
      event(r.id, 'payment_link_failed', { error: err.message });
      await alertOwner('paymentLinkFailed', { ref: r.ref, error: err.message });
      if (s.handoffReply !== 'silent') await deliver(fresh, 'guest', () => wa.sendText(fresh.guest_phone, t(fresh.lang, 'handoff')));
      await deliver(fresh, `operator ${op.name}`, () =>
        wa.sendText(op.phone, t(op.lang, 'opHold', { ref: r.ref, minutes: Math.round(paymentWindowMs / MIN) })),
      );
      return;
    }

    db.updateRequest(r.id, { payment_id: link.id, payment_url: link.url }, clock());
    event(r.id, 'payment_link_sent', { paymentId: link.id });
    const v = { ...vars(fresh), url: link.url, minutes: Math.round(paymentWindowMs / MIN) };
    await deliver(fresh, 'guest', () => wa.sendText(fresh.guest_phone, t(fresh.lang, 'paymentLink', v)));
    await deliver(fresh, `operator ${op.name}`, () => wa.sendText(op.phone, t(op.lang, 'opHold', { ref: r.ref, minutes: v.minutes })));
  }

  // ---------- public API ----------

  return {
    STATUS,

    /** Create a request and start asking operators. Returns the stored request. */
    async startRequest({ guestPhone, guestName = null, lang = s.defaultLanguage, tourId, date, time = null, pax, notes = null }) {
      const tour = config.tour(tourId);
      if (!tour) throw new Error(`Unknown tour ${tourId}`);
      const now = clock();
      const ops = config.operators.filter((o) => o.active && o.tours.includes(tourId));
      const deadline = now + s.dispatch.requestTimeoutMinutes * MIN;
      const r = {
        id: crypto.randomUUID(),
        ref: newRef(),
        guest_phone: guestPhone,
        guest_name: guestName,
        lang,
        tour_id: tourId,
        date,
        time,
        pax,
        notes,
        status: ops.length ? STATUS.SEARCHING : STATUS.ESCALATED,
        amount_cents: Math.round(tour.pricePerPerson * 100) * pax,
        currency: s.currency,
        deadline_at: ops.length ? deadline : null,
        created_at: now,
      };
      const broadcast = s.dispatch.mode === 'broadcast';
      db.tx(() => {
        db.insertRequest(r);
        ops.forEach((op, i) => {
          const sendNow = broadcast || i === 0;
          db.insertOffer({
            id: crypto.randomUUID(),
            request_id: r.id,
            operator_id: op.id,
            seq: i,
            status: sendNow ? 'sent' : 'queued',
            sent_at: sendNow ? now : null,
            deadline_at: sendNow ? (broadcast ? deadline : Math.min(now + s.dispatch.operatorTimeoutMinutes * MIN, deadline)) : null,
          });
        });
      });
      event(r.id, 'created', { tour: tourId, date, time, pax, operators: ops.map((o) => o.id) });

      if (!ops.length) {
        await alertOwner('noOperators', vars(db.getRequest(r.id), 'en'));
        logToSheet(db.getRequest(r.id));
        return db.getRequest(r.id);
      }
      for (const offer of db.offersForRequest(r.id).filter((o) => o.status === 'sent')) {
        await sendOffer(db.getRequest(r.id), offer);
      }
      return db.getRequest(r.id);
    },

    /**
     * Handle a message from an operator. Returns false if it wasn't about a booking
     * (so it's left for you to read in the WhatsApp app).
     */
    async handleOperatorMessage(op, msg) {
      let offerId;
      let answer;
      if (msg.replyId?.startsWith('offer:')) {
        [, offerId, answer] = msg.replyId.split(':');
      } else {
        const text = (msg.text ?? '').trim();
        answer = YES.test(text) ? 'yes' : NO.test(text) ? 'no' : null;
        if (!answer) return false;
        const open = db.openOffersForOperator(op.id);
        if (open.length === 0) return false;
        if (open.length > 1) {
          await wa.sendText(op.phone, t(op.lang, 'opAmbiguous')).catch(() => {});
          return true;
        }
        offerId = open[0].id;
      }

      const offer = db.getOffer(offerId);
      if (!offer || offer.operator_id !== op.id) return true;
      const r = db.getRequest(offer.request_id);
      const now = clock();
      event(r.id, 'operator_reply', { operator: op.id, answer });

      if (answer === 'no') {
        db.transitionOffer(offer.id, ['sent', 'expired'], 'declined', { responded_at: now });
        await deliver(r, `operator ${op.name}`, () => wa.sendText(op.phone, t(op.lang, 'opDeclinedAck')));
        await advance(r.id);
        return true;
      }

      if (r.status !== STATUS.SEARCHING) {
        if (r.operator_id === op.id) return true; // double tap on their own accepted offer
        db.transitionOffer(offer.id, ['sent', 'expired', 'superseded'], 'late', { responded_at: now });
        const key = r.operator_id ? 'opAlreadyTaken' : 'opClosed';
        await deliver(r, `operator ${op.name}`, () => wa.sendText(op.phone, t(op.lang, key, { ref: r.ref })));
        return true;
      }
      await acceptOffer(r, offer, op);
      return true;
    },

    /** Payment succeeded (ONVO webhook, poll, or marked paid by you). */
    async handlePaid({ requestId, paymentId }) {
      const r = (requestId && db.getRequest(requestId)) || (paymentId && db.getRequestByPayment(paymentId));
      if (!r || r.status === STATUS.CONFIRMED) return r ?? null;
      const now = clock();
      const from = r.operator_id ? [STATUS.AWAITING_PAYMENT, STATUS.ESCALATED] : [STATUS.AWAITING_PAYMENT];
      if (!db.transitionRequest(r.id, from, STATUS.CONFIRMED, { payment_id: paymentId ?? r.payment_id, deadline_at: null }, now)) {
        db.transitionRequest(r.id, [STATUS.PAYMENT_EXPIRED, STATUS.NO_AVAILABILITY, STATUS.CANCELLED, STATUS.SEARCHING], STATUS.NEEDS_ATTENTION, { payment_id: paymentId ?? r.payment_id }, now);
        event(r.id, 'paid_unexpectedly', { status: r.status });
        await alertOwner('paidAfterExpiry', vars(r, 'en'));
        return db.getRequest(r.id);
      }
      const c = db.getRequest(r.id);
      for (const o of db.offersForRequest(c.id)) if (o.operator_id === c.operator_id) db.transitionOffer(o.id, ['accepted'], 'confirmed');
      event(c.id, 'confirmed', { paymentId: c.payment_id });

      const op = config.operator(c.operator_id);
      const payout = payoutCents(c);
      const ov = {
        ...vars(c, op.lang),
        payout: payout == null ? '-' : formatMoney(payout, c.currency, op.lang),
        phoneLine: s.shareGuestPhoneWithOperator ? t(op.lang, 'opGuestPhone', { phone: c.guest_phone }) : '',
      };
      await deliver(c, `operator ${op.name}`, () => wa.sendText(op.phone, t(op.lang, 'opConfirmed', ov)));
      await deliver(c, 'guest', () => wa.sendText(c.guest_phone, t(c.lang, 'confirmed', vars(c))));
      if (s.notifyOwnerOnBooking) await alertOwner('bookingConfirmed', vars(c, 'en'));
      logToSheet(c);
      return c;
    },

    /** The processor told us a payment link expired. */
    async handlePaymentExpired({ requestId, paymentId }) {
      const r = (requestId && db.getRequest(requestId)) || (paymentId && db.getRequestByPayment(paymentId));
      if (r?.status === STATUS.AWAITING_PAYMENT && (!paymentId || r.payment_id === paymentId)) await this.expirePayment(r);
    },

    async expirePayment(r) {
      if (!db.transitionRequest(r.id, [STATUS.AWAITING_PAYMENT], STATUS.PAYMENT_EXPIRED, { deadline_at: null }, clock())) return;
      if (r.payment_id) await payments.expire(r.payment_id);
      for (const o of db.offersForRequest(r.id)) db.transitionOffer(o.id, ['accepted'], 'released');
      const fresh = db.getRequest(r.id);
      event(r.id, 'payment_expired');
      const op = config.operator(fresh.operator_id);
      await deliver(fresh, 'guest', () => wa.sendText(fresh.guest_phone, t(fresh.lang, 'paymentExpired', vars(fresh))));
      if (op) await deliver(fresh, `operator ${op.name}`, () => wa.sendText(op.phone, t(op.lang, 'opReleased', { ref: fresh.ref })));
      logToSheet(fresh);
    },

    /** Cancel from the admin API. */
    async cancel(requestId) {
      const r = db.getRequest(requestId);
      if (!r) return null;
      const open = [STATUS.SEARCHING, STATUS.AWAITING_PAYMENT, STATUS.ESCALATED, STATUS.NEEDS_ATTENTION];
      if (!db.transitionRequest(r.id, open, STATUS.CANCELLED, { deadline_at: null }, clock())) return db.getRequest(r.id);
      db.expireOffersForRequest(r.id, ['sent', 'queued'], 'expired');
      if (r.status === STATUS.AWAITING_PAYMENT && r.payment_id) await payments.expire(r.payment_id);
      const c = db.getRequest(r.id);
      event(r.id, 'cancelled', { previous: r.status });
      await deliver(c, 'guest', () => wa.sendText(c.guest_phone, t(c.lang, 'cancelledByUs', vars(c))));
      const op = c.operator_id && config.operator(c.operator_id);
      if (op) await deliver(c, `operator ${op.name}`, () => wa.sendText(op.phone, t(op.lang, 'opCancelled', vars(c, op.lang))));
      logToSheet(c);
      return c;
    },

    /** Timeouts. Call every ~30 seconds. */
    async tick() {
      const now = clock();
      for (const offer of db.offersPastDeadline(now)) {
        if (db.transitionOffer(offer.id, ['sent'], 'expired')) {
          event(offer.request_id, 'offer_timeout', { operator: offer.operator_id });
          await advance(offer.request_id);
        }
      }
      for (const r of db.requestsPastDeadline(STATUS.SEARCHING, now)) await closeNoAvailability(r);
      // Safety net for missed webhooks: check open payment links every couple of minutes.
      if (payments.pollable) {
        for (const r of db.listRequests({ status: STATUS.AWAITING_PAYMENT, limit: 500 })) {
          if (!r.payment_id || (lastPolled.get(r.id) ?? 0) > now - POLL_EVERY_MS) continue;
          lastPolled.set(r.id, now);
          if (await payments.isPaid(r.payment_id).catch(() => false)) await this.handlePaid({ requestId: r.id, paymentId: r.payment_id });
        }
      }
      for (const r of db.requestsPastDeadline(STATUS.AWAITING_PAYMENT, now)) {
        // A webhook may have been missed: check with the processor before releasing.
        const paid = r.payment_id ? await payments.isPaid(r.payment_id).catch(() => false) : false;
        if (paid) await this.handlePaid({ requestId: r.id, paymentId: r.payment_id });
        else await this.expirePayment(r);
      }
      db.pruneProcessed(now - 7 * 24 * 60 * MIN);
    },

    describe(r, lang) {
      return vars(r, lang);
    },
  };
}
