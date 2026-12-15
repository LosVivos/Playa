import { t, ownerText, formatDate, formatPrice, tourName, tourDescription, weekdayName } from './messages.js';
import { todayIn, parseDate, addDays, daysBetween, weekdayKey } from './dates.js';
import { STATUS } from './tour-service.js';

const MIN = 60_000;
const MAX_RETRIES = 2;
const CANCEL = /^(cancel|cancelar|stop|salir|nevermind|never mind|olvidalo|olvídalo)$/i;
// "I want to talk to a person" → straight to you.
const HUMAN = /\b(human|real person|agent|owner|manager|talk to (?:someone|somebody|a person)|speak (?:to|with) (?:someone|somebody|a person)|call me|hablar con|humano|agente|alguien|persona real|encargad[oa]|llamame|llamenme|me llaman)\b/i;
const ES_HINTS = /\b(hola|quiero|quisiera|para|mañana|manana|gracias|buenas|buenos|cuanto|cuánto|tienen|hay|puedo|reservar|personas|somos)\b/i;
const EN_HINTS = /\b(hi|hello|hey|want|would|like|please|book|available|people|we are|how much|do you|tomorrow)\b/i;

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/**
 * Guided WhatsApp conversation that turns "do you do tours?" into a complete booking
 * request. It only starts when a message mentions a trigger keyword, and steps aside
 * (handing the chat to you) when the guest goes off-script, so it can share the number
 * with you replying by hand.
 */
export function createGuestFlow({ db, wa, config, service, clock = Date.now, log = console }) {
  const s = config.settings;

  function detectTrigger(text) {
    const n = ` ${norm(text).replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
    const hit = (lang) => (s.triggerKeywords[lang] ?? []).some((k) => n.includes(` ${norm(k)} `));
    const langs = Object.keys(s.triggerKeywords).filter(hit);
    if (!langs.length) return null;
    if (ES_HINTS.test(text)) return 'es';
    if (EN_HINTS.test(text)) return 'en';
    if (langs.length === 1) return langs[0];
    return s.defaultLanguage;
  }

  const save = (conv) => db.saveConversation(conv, clock());
  const clip = (text, n = 280) => { const x = String(text ?? '').replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n - 1)}…` : x; };
  const isQuestion = (text) => /[?¿]/.test(text ?? '') || String(text ?? '').trim().split(/\s+/).length >= 6;

  /** What the guest sees when the chat is passed to you ("check" = "Let me check on that…"). */
  async function handoffReply(phone, lang, key = 'handoff', vars = {}) {
    if (s.handoffReply === 'silent') return;
    await wa.sendText(phone, t(lang ?? s.defaultLanguage, key, vars)).catch((err) => log.error?.(`[wa] handoff msg failed: ${err.message}`));
  }

  async function alertOwner(text) {
    log.info?.(`[owner] ${text}`);
    if (!s.ownerPhone) return;
    await wa.sendTemplate(s.ownerPhone, s.templates.ownerAlert, s.templateLanguages.en ?? 'en', [text])
      .catch((err) => log.error?.(`[owner] alert failed: ${err.message}`));
  }

  /**
   * Hand the chat to you: tell the guest, alert you with what they asked, and keep the bot
   * out of this chat for `handoffPauseHours` so it doesn't talk over you.
   */
  async function handoff({ phone, name, lang }, { reason, text, context = '' }) {
    db.clearConversation(phone);
    db.pauseGuest(phone, clock() + s.handoffPauseHours * 60 * MIN, reason);
    await handoffReply(phone, lang);
    await alertOwner(ownerText('guestNeedsYou', { guest: name || 'A guest', phone, context, text: clip(text) || '-', hours: s.handoffPauseHours }));
  }

  function bookingContext(conv) {
    const tour = conv.data?.tourId && config.tour(conv.data.tourId);
    return tour ? ` (was booking ${tourName(tour, 'en')}${conv.data.date ? ` for ${formatDate(conv.data.date, 'en')}` : ''})` : ' (was in the tour menu)';
  }

  function nowHHMM() {
    return new Intl.DateTimeFormat('en-GB', { timeZone: s.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(clock()));
  }

  function timesFor(tour, date) {
    const today = todayIn(s.timezone, clock());
    if (date !== today) return tour.times;
    const [h, m] = nowHHMM().split(':').map(Number);
    const cutoff = h * 60 + m + s.sameDayLeadMinutes;
    return tour.times.filter((x) => {
      const [th, tm] = x.split(':').map(Number);
      return th * 60 + tm >= cutoff;
    });
  }

  // ---------- prompts ----------

  async function prompt(conv) {
    const { phone, lang, data } = conv;
    const tour = data.tourId && config.tour(data.tourId);
    switch (conv.state) {
      case 'tour':
        return wa.sendList(phone, t(lang, 'tourMenu'), t(lang, 'tourMenuButton'),
          config.tours.map((x) => ({
            id: `tour:${x.id}`,
            title: tourName(x, lang),
            description: [formatPrice(Math.round(x.pricePerPerson * 100), s) + (lang === 'es' ? ' p/p' : ' pp'), tourDescription(x, lang)].filter(Boolean).join(' · '),
          })));
      case 'date':
        return wa.sendButtons(phone, t(lang, 'askDate', { tour: tourName(tour, lang) }), [
          { id: 'date:today', title: t(lang, 'today') },
          { id: 'date:tomorrow', title: t(lang, 'tomorrow') },
          { id: 'date:other', title: t(lang, 'otherDate') },
        ]);
      case 'date_text':
        return wa.sendText(phone, t(lang, 'askDateText'));
      case 'time': {
        const times = timesFor(tour, data.date);
        const rows = times.map((x) => ({ id: `time:${x}`, title: x }));
        return times.length <= 3
          ? wa.sendButtons(phone, t(lang, 'askTime'), rows)
          : wa.sendList(phone, t(lang, 'askTime'), t(lang, 'timeMenuButton'), rows);
      }
      case 'pax':
        return wa.sendText(phone, t(lang, 'askPax'));
      case 'confirm': {
        const pax = data.pax;
        return wa.sendButtons(phone, t(lang, 'confirm', {
          tour: tourName(tour, lang),
          date: formatDate(data.date, lang),
          timePart: data.time ? t(lang, 'atTime', { time: data.time }) : '',
          pax,
          peopleWord: t(lang, pax === 1 ? 'person' : 'people'),
          price: formatPrice(Math.round(tour.pricePerPerson * 100) * pax, s),
        }), [
          { id: 'confirm:yes', title: t(lang, 'checkAvailability') },
          { id: 'confirm:no', title: t(lang, 'cancel') },
        ]);
      }
      default:
        throw new Error(`no prompt for state ${conv.state}`);
    }
  }

  async function goto(conv, state, dataPatch = {}) {
    const next = { ...conv, state, data: { ...conv.data, ...dataPatch }, retries: 0 };
    save(next);
    await prompt(next);
  }

  /**
   * Unrecognised answer. A question or a longer message means they want something the menu
   * can't do: hand over straight away. Otherwise explain and re-ask, and hand over after a
   * few failed tries.
   */
  async function retry(conv, errorKey, vars = {}) {
    const retries = conv.retries + 1;
    if (conv.lastText && isQuestion(conv.lastText)) {
      return handoff(conv, { reason: 'question', text: conv.lastText, context: bookingContext(conv) });
    }
    if (retries > MAX_RETRIES) {
      return handoff(conv, { reason: 'stuck', text: conv.lastText, context: bookingContext(conv) });
    }
    save({ ...conv, retries });
    if (errorKey) await wa.sendText(conv.phone, t(conv.lang, errorKey, vars));
    await prompt(conv);
  }

  // ---------- steps ----------

  async function onTour(conv, msg) {
    let id = msg.replyId?.startsWith('tour:') ? msg.replyId.slice(5) : null;
    if (!id && msg.text) {
      const n = norm(msg.text);
      const byIndex = /^\d+$/.test(n) ? config.tours[Number(n) - 1] : null;
      const byName = config.tours.find((x) => [x.id, ...Object.values(typeof x.name === 'string' ? { en: x.name } : x.name)].some((name) => norm(name) === n || n.includes(norm(name))));
      id = (byIndex ?? byName)?.id ?? null;
    }
    if (!id || !config.tour(id)) return retry(conv);
    return goto(conv, 'date', { tourId: id });
  }

  async function onDate(conv, msg) {
    const today = todayIn(s.timezone, clock());
    if (msg.replyId === 'date:other') return goto(conv, 'date_text');
    const date = msg.replyId === 'date:today' ? today : msg.replyId === 'date:tomorrow' ? addDays(today, 1) : parseDate(msg.text ?? '', today);
    if (!date) return retry(conv, conv.state === 'date_text' ? 'badDate' : null);

    const tour = config.tour(conv.data.tourId);
    const lang = conv.lang;
    const again = { ...conv, state: 'date_text' };
    if (date < today) return retry(again, 'pastDate');
    if (daysBetween(today, date) > s.maxDaysAhead) return retry(again, 'tooFar', { days: s.maxDaysAhead });
    if (tour.days && !tour.days.includes(weekdayKey(date))) {
      return retry(again, 'dayUnavailable', { tour: tourName(tour, lang), weekday: weekdayName(date, lang) });
    }
    const times = timesFor(tour, date);
    if (tour.times.length && !times.length) return retry(again, 'noSlotsToday', { tour: tourName(tour, lang) });

    if (times.length === 0) return goto(conv, 'pax', { date, time: null });
    if (times.length === 1) return goto(conv, 'pax', { date, time: times[0] });
    return goto(conv, 'time', { date });
  }

  async function onTime(conv, msg) {
    const times = timesFor(config.tour(conv.data.tourId), conv.data.date);
    let time = msg.replyId?.startsWith('time:') ? msg.replyId.slice(5) : null;
    if (!time && msg.text) {
      const m = norm(msg.text).match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
      if (m) {
        let h = Number(m[1]);
        if (m[3] === 'pm' && h < 12) h += 12;
        if (m[3] === 'am' && h === 12) h = 0;
        const cand = `${String(h).padStart(2, '0')}:${m[2] ?? '00'}`;
        time = times.includes(cand) ? cand : null;
      }
    }
    if (!time || !times.includes(time)) return retry(conv);
    return goto(conv, 'pax', { time });
  }

  async function onPax(conv, msg) {
    const m = String(msg.text ?? '').match(/\d+/);
    if (!m) return retry(conv, 'badPax');
    const pax = Number(m[0]);
    const tour = config.tour(conv.data.tourId);
    const lang = conv.lang;
    if (pax < 1) return retry(conv, 'badPax');
    if (pax < tour.minPax) {
      save({ ...conv, retries: conv.retries + 1 });
      return wa.sendText(conv.phone, t(lang, 'minPax', { tour: tourName(tour, lang), min: tour.minPax }));
    }
    if (pax > tour.maxPax || pax >= s.largeGroupThreshold) {
      db.clearConversation(conv.phone);
      db.pauseGuest(conv.phone, clock() + s.handoffPauseHours * 60 * MIN, 'large_group');
      await handoffReply(conv.phone, lang, 'largeGroup', { pax });
      if (s.ownerPhone) {
        await wa.sendTemplate(s.ownerPhone, s.templates.ownerAlert, s.templateLanguages.en ?? 'en', [
          ownerText('largeGroup', { guest: conv.name || 'Guest', phone: conv.phone, tour: tourName(tour, 'en'), date: formatDate(conv.data.date, 'en'), pax }),
        ]).catch((err) => log.error?.(`[owner] alert failed: ${err.message}`));
      }
      return;
    }
    return goto(conv, 'confirm', { pax });
  }

  async function onConfirm(conv, msg) {
    const answer = msg.replyId === 'confirm:yes' || /^(si|yes|ok|dale|revisar|check)/.test(norm(msg.text)) ? 'yes'
      : msg.replyId === 'confirm:no' || /^(no|cancel)/.test(norm(msg.text)) ? 'no' : null;
    if (!answer) return retry(conv);
    db.clearConversation(conv.phone);
    if (answer === 'no') return wa.sendText(conv.phone, t(conv.lang, 'cancelled'));

    const { tourId, date, time, pax } = conv.data;
    const r = await service.startRequest({ guestPhone: conv.phone, guestName: conv.name, lang: conv.lang, tourId, date, time, pax });
    if (r.status === STATUS.ESCALATED) {
      // You already got the "no operator offers this tour" alert: just keep the bot out of the way.
      db.pauseGuest(conv.phone, clock() + s.handoffPauseHours * 60 * MIN, 'escalated');
      return handoffReply(conv.phone, conv.lang);
    }
    // startRequest may already have closed it (every operator unreachable): its own message covers that.
    if (r.status === STATUS.SEARCHING) {
      await wa.sendText(conv.phone, t(conv.lang, 'checking', { minutes: s.dispatch.requestTimeoutMinutes }));
    }
  }

  const STEPS = { tour: onTour, date: onDate, date_text: onDate, time: onTime, pax: onPax, confirm: onConfirm };

  return {
    detectTrigger,
    handoff,

    /** You replied by hand from the WhatsApp Business app: step aside for this guest. */
    ownerTookOver(phone) {
      db.clearConversation(phone);
      db.pauseGuest(phone, clock() + s.handoffPauseHours * 60 * MIN, 'owner_replied');
    },

    /** Returns true if the bot handled the message, false to leave it for a human. */
    async handle(msg) {
      const phone = msg.from;
      const guest = db.getGuest(phone);
      if (guest?.paused_until > clock()) return false; // you're handling this chat

      let conv = db.getConversation(phone);
      if (conv && clock() - conv.updated_at > s.conversationTimeoutMinutes * MIN) {
        db.clearConversation(phone);
        conv = null;
      }

      if (!conv) {
        const text = msg.text ?? '';
        const lang = detectTrigger(text);
        if (HUMAN.test(text)) {
          await handoff({ phone, name: msg.name, lang: lang ?? (ES_HINTS.test(text) ? 'es' : EN_HINTS.test(text) ? 'en' : s.defaultLanguage) }, { reason: 'asked_for_human', text });
          return true;
        }
        if (!lang) {
          // Not a tour request. If they have a booking in progress or coming up, it's probably
          // about that (change of time, pickup, refund...), so make sure you see it.
          const [booking] = db.openOrUpcomingForGuest(phone, todayIn(s.timezone, clock()));
          if (booking && text.trim() && db.claimAlert(phone, clock(), clock() - s.bookedGuestAlertMinutes * MIN)) {
            const v = service.describe(booking, 'en');
            await alertOwner(ownerText('bookedGuestWrote', { ...v, guest: msg.name || v.guest, status: booking.status.replace(/_/g, ' '), text: clip(text) }));
          }
          return false;
        }
        const active = db.activeRequestsForGuest(phone)[0];
        if (active) {
          const v = service.describe(active, active.lang);
          if (active.status === STATUS.AWAITING_PAYMENT && active.payment_url) {
            const minutes = Math.max(1, Math.round((active.deadline_at - clock()) / MIN));
            await wa.sendText(phone, t(active.lang, 'paymentLink', { ...v, url: active.payment_url, minutes }));
          } else {
            await wa.sendText(phone, t(active.lang, 'alreadyActive', v));
          }
          return true;
        }
        const fresh = { phone, name: msg.name, lang, state: 'tour', data: {}, retries: 0 };
        save(fresh);
        await prompt(fresh);
        return true;
      }

      if (msg.name && !conv.name) conv.name = msg.name;
      conv.lastText = msg.replyId ? null : msg.text;
      if (!msg.replyId && CANCEL.test(norm(msg.text))) {
        db.clearConversation(phone);
        await wa.sendText(phone, t(conv.lang, 'cancelled'));
        return true;
      }
      if (!msg.replyId && HUMAN.test(msg.text ?? '')) {
        await handoff(conv, { reason: 'asked_for_human', text: msg.text, context: bookingContext(conv) });
        return true;
      }
      await STEPS[conv.state](conv, msg);
      return true;
    },
  };
}
