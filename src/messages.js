/**
 * Everything the bot says. Edit freely to match your own voice: keep the {placeholders}.
 * Guest and operator messages exist in English (en) and Spanish (es).
 * Owner alerts are sent through a WhatsApp template, so they must stay on one line.
 */
const COPY = {
  en: {
    // --- guest ---
    tourMenu: 'Here are the tours we can set up for you 🌊 Pick one and I\'ll check availability with our guides.',
    tourMenuButton: 'See tours',
    askDate: 'Great choice, {tour}! Which day would you like to go?',
    today: 'Today',
    tomorrow: 'Tomorrow',
    otherDate: 'Other date',
    askDateText: 'Sure, type the date, for example 18/12 or Dec 18.',
    badDate: 'Sorry, I couldn\'t read that date. Try something like 18/12 or Dec 18.',
    pastDate: 'That date has already passed. Which day would you like?',
    tooFar: 'We can book up to {days} days ahead. Could you pick an earlier date?',
    dayUnavailable: '{tour} doesn\'t run on {weekday}s. Another day?',
    noSlotsToday: 'There are no more {tour} departures today. Another day?',
    askTime: 'What time works for you?',
    timeMenuButton: 'Pick a time',
    askPax: 'How many people will be joining?',
    badPax: 'Just send the number of people, for example 2.',
    minPax: '{tour} needs at least {min} people. How many will you be?',
    largeGroup: 'A group of {pax}, love it! Let me put something together for you and I\'ll get back to you here shortly 🙂',
    confirm: 'Let me double-check:\n\n• {tour}\n• {date}{timePart}\n• {pax} {peopleWord}\n• {price} total\n\nShall I check availability?',
    atTime: ' at {time}',
    people: 'people',
    person: 'person',
    checkAvailability: 'Check availability',
    cancel: 'Cancel',
    checking: 'On it! I\'m checking with our guides now and will message you here within about {minutes} minutes.',
    cancelled: 'No problem! Just write "tours" anytime.',
    handoff: 'Let me check on that and get back to you shortly 🙂',
    alreadyActive: 'I\'m still working on your {tour} request for {date}. I\'ll message you here shortly!',
    paymentLink: 'Good news: {tour} on {date}{timePart} is available for {pax}! 🎉\n\nTo lock it in, pay {price} here:\n{url}\n\nThe link holds your spot for {minutes} minutes.',
    confirmed: 'You\'re booked! ✅\n\n{tour}\n{date}{timePart}\n{pax} {peopleWord}\nGuide: {operator}\nRef: {ref}\n\nYour guide has all the details. Enjoy!',
    noAvailability: 'So sorry, our guides are fully booked for {tour} on {date}. Want to try another day? Just write "tours". Let me also see if I can find you another option.',
    paymentExpired: 'The payment link for {tour} on {date} expired, so the spot was released. Write "tours" anytime to try again.',
    cancelledByUs: 'Your {tour} request for {date} (ref {ref}) was cancelled. I\'ll be in touch here shortly.',

    // --- operator (sent inside the 24h window that opens when they reply) ---
    opHold: 'Thanks! The guest is paying now. I\'ll confirm in this chat as soon as the payment comes in (within {minutes} min). Ref {ref}.',
    opConfirmed: 'CONFIRMED ✅ Ref {ref}\n\n{tour}\n{date}{timePart}\n{pax} {peopleWord}\nGuest: {guest}{phoneLine}\n\nPaid in full. Your rate: {payout}',
    opGuestPhone: '\nGuest WhatsApp: +{phone}',
    opReleased: 'Ref {ref}: the guest didn\'t complete payment, so the spot is released. Thanks anyway!',
    opCancelled: 'Ref {ref} ({tour}, {date}) has been cancelled. Sorry for the trouble!',
    opAlreadyTaken: 'Thanks! Ref {ref} was already booked with another guide, so nothing to do this time.',
    opDeclinedAck: 'Got it, thanks!',
    opClosed: 'Thanks! Ref {ref} is already closed.',
    opAmbiguous: 'You have more than one open request. Please tap the buttons on each message so I know which one you mean.',
  },

  es: {
    tourMenu: 'Estos son los tours que podemos reservarte 🌊 Elige uno y reviso disponibilidad con nuestros guías.',
    tourMenuButton: 'Ver tours',
    askDate: '¡Buena elección, {tour}! ¿Qué día te gustaría ir?',
    today: 'Hoy',
    tomorrow: 'Mañana',
    otherDate: 'Otra fecha',
    askDateText: 'Claro, escribe la fecha, por ejemplo 18/12 o 18 dic.',
    badDate: 'Perdón, no entendí la fecha. Prueba algo como 18/12 o 18 dic.',
    pastDate: 'Esa fecha ya pasó. ¿Qué día te gustaría?',
    tooFar: 'Reservamos hasta con {days} días de anticipación. ¿Puedes elegir una fecha más cercana?',
    dayUnavailable: '{tour} no sale los {weekday}. ¿Otro día?',
    noSlotsToday: 'Ya no quedan salidas de {tour} hoy. ¿Otro día?',
    askTime: '¿A qué hora te queda mejor?',
    timeMenuButton: 'Elegir hora',
    askPax: '¿Cuántas personas van?',
    badPax: 'Solo envía el número de personas, por ejemplo 2.',
    minPax: '{tour} necesita al menos {min} personas. ¿Cuántos serían?',
    largeGroup: '¡Un grupo de {pax}, qué bien! Déjame organizar algo para ustedes y ya te escribo por aquí 🙂',
    confirm: 'Te confirmo:\n\n• {tour}\n• {date}{timePart}\n• {pax} {peopleWord}\n• {price} en total\n\n¿Reviso disponibilidad?',
    atTime: ' a las {time}',
    people: 'personas',
    person: 'persona',
    checkAvailability: 'Revisar',
    cancel: 'Cancelar',
    checking: '¡Listo! Estoy consultando con nuestros guías y te escribo por aquí en unos {minutes} minutos.',
    cancelled: '¡Sin problema! Escribe "tours" cuando quieras.',
    handoff: 'Déjame revisar eso y ya te escribo 🙂',
    alreadyActive: 'Sigo trabajando en tu solicitud de {tour} para el {date}. ¡Te escribo en breve!',
    paymentLink: '¡Buenas noticias! {tour} el {date}{timePart} está disponible para {pax} 🎉\n\nPara asegurarlo, paga {price} aquí:\n{url}\n\nEl enlace reserva tu lugar por {minutes} minutos.',
    confirmed: '¡Reservado! ✅\n\n{tour}\n{date}{timePart}\n{pax} {peopleWord}\nGuía: {operator}\nRef: {ref}\n\nTu guía ya tiene todos los detalles. ¡Disfruta!',
    noAvailability: 'Lo siento mucho, nuestros guías están llenos para {tour} el {date}. ¿Probamos otro día? Escribe "tours". Déjame ver también si encuentro otra opción.',
    paymentExpired: 'El enlace de pago para {tour} el {date} venció y se liberó el lugar. Escribe "tours" cuando quieras para intentar de nuevo.',
    cancelledByUs: 'Tu solicitud de {tour} para el {date} (ref {ref}) fue cancelada. Ya te escribo por aquí.',

    opHold: '¡Gracias! El cliente está pagando ahora. Te confirmo por este chat apenas entre el pago (máximo {minutes} min). Ref {ref}.',
    opConfirmed: 'CONFIRMADO ✅ Ref {ref}\n\n{tour}\n{date}{timePart}\n{pax} {peopleWord}\nCliente: {guest}{phoneLine}\n\nPagado completo. Tu tarifa: {payout}',
    opGuestPhone: '\nWhatsApp del cliente: +{phone}',
    opReleased: 'Ref {ref}: el cliente no completó el pago, así que el lugar queda libre. ¡Gracias de todos modos!',
    opCancelled: 'La ref {ref} ({tour}, {date}) fue cancelada. ¡Disculpa la molestia!',
    opAlreadyTaken: '¡Gracias! La ref {ref} ya se reservó con otro guía, así que esta vez no hay nada que hacer.',
    opDeclinedAck: '¡Entendido, gracias!',
    opClosed: '¡Gracias! La ref {ref} ya está cerrada.',
    opAmbiguous: 'Tienes más de una solicitud abierta. Por favor usa los botones de cada mensaje para saber a cuál te refieres.',
  },
};

// Alerts emailed to you (English). OWNER is the email body, OWNER_SUBJECTS the subject line.
const OWNER = {
  noAvailability: 'No guide available for {tour} on {date}{timePart}, {pax} pax. Guest {guest} (+{phone}). Ref {ref}.',
  largeGroup: 'Large group: {guest} (+{phone}) wants {tour} on {date} for {pax} people. Please reply to them.',
  bookingConfirmed: 'Booked: {tour} {date}{timePart}, {pax} pax, {guest}. {operator}. Paid {price}. Ref {ref}.',
  paidAfterExpiry: 'ACTION NEEDED: {guest} (+{phone}) paid {price} for ref {ref} after the hold expired. Please sort it out with the guest and refund if needed.',
  deliveryFailed: 'ACTION NEEDED: could not message {who} about ref {ref}: {error}',
  guestNeedsYou: '{guest} (+{phone}) needs you{context}. They wrote: "{text}". Reply in the WhatsApp Business app; the bot stays out of that chat for {hours}h.',
  bookedGuestWrote: '{guest} (+{phone}), booking {ref} ({tour} {date}, {status}), wrote: "{text}". Reply in the WhatsApp Business app.',
  noOperators: 'No active operator offers {tour}. Request ref {ref} from {guest} (+{phone}) needs you.',
  paymentLinkFailed: 'ACTION NEEDED: could not create a payment link for ref {ref}: {error}',
};

const OWNER_SUBJECTS = {
  guestNeedsYou: '🙋 {guest} needs you',
  bookedGuestWrote: '💬 {guest} wrote about booking {ref}',
  largeGroup: '👥 Large group: {pax} people for {tour}',
  noAvailability: '⚠️ No guide available: {tour} {date}',
  noOperators: '⚠️ No operator offers {tour} ({ref})',
  bookingConfirmed: '✅ Booked: {tour} {date} ({ref})',
  paidAfterExpiry: '❗ Action needed: late payment for {ref}',
  deliveryFailed: '❗ Action needed: message not delivered ({ref})',
  paymentLinkFailed: '❗ Action needed: payment link failed ({ref})',
};

export const LANGS = Object.keys(COPY);

export function t(lang, key, vars = {}) {
  const template = COPY[lang]?.[key] ?? COPY.en[key];
  if (template == null) throw new Error(`Unknown message key ${key}`);
  return fill(template, vars);
}

export function ownerText(key, vars = {}) {
  if (!OWNER[key]) throw new Error(`Unknown alert ${key}`);
  return fill(OWNER[key], vars).replace(/\s*\n\s*/g, ' ');
}

export function ownerSubject(key, vars = {}) {
  return fill(OWNER_SUBJECTS[key] ?? key, vars).replace(/\s+/g, ' ');
}

function fill(template, vars) {
  return template.replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? m : String(vars[k])));
}

// "₡62,000" / "$120": one format that reads naturally in English and Spanish.
export function formatMoney(cents, currency, _lang = 'en') {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency.toUpperCase(),
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

/** Guest-facing price: "₡62,000 (≈ $124)" when charging colones and `usdRate` is set. */
export function formatPrice(cents, settings) {
  const main = formatMoney(cents, settings.currency);
  if (settings.currency !== 'crc' || !settings.usdRate) return main;
  const usd = Math.round(cents / 100 / settings.usdRate);
  return `${main} (≈ $${usd.toLocaleString('en-US')})`;
}

/** "Thu 18 Dec" / "jue 18 dic" from an ISO date (YYYY-MM-DD). */
export function formatDate(iso, lang = 'en') {
  const d = new Date(`${iso}T12:00:00Z`);
  return new Intl.DateTimeFormat(lang === 'es' ? 'es' : 'en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(d).replace(/\./g, '').replace(',', '');
}

export function weekdayName(iso, lang = 'en') {
  return new Intl.DateTimeFormat(lang === 'es' ? 'es' : 'en-US', { weekday: 'long', timeZone: 'UTC' }).format(
    new Date(`${iso}T12:00:00Z`),
  );
}

export const tourName = (tour, lang) =>
  typeof tour.name === 'string' ? tour.name : tour.name[lang] ?? tour.name.en ?? Object.values(tour.name)[0];

export const tourDescription = (tour, lang) =>
  !tour.description ? '' : typeof tour.description === 'string' ? tour.description : tour.description[lang] ?? tour.description.en ?? '';
