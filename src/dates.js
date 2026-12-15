// Date helpers. Booking dates are plain ISO dates (YYYY-MM-DD) in the resort's timezone.

const MONTHS = {
  jan: 1, january: 1, ene: 1, enero: 1,
  feb: 2, february: 2, febrero: 2,
  mar: 3, march: 3, marzo: 3,
  apr: 4, april: 4, abr: 4, abril: 4,
  may: 5, mayo: 5,
  jun: 6, june: 6, junio: 6,
  jul: 7, july: 7, julio: 7,
  aug: 8, august: 8, ago: 8, agosto: 8,
  sep: 9, sept: 9, september: 9, septiembre: 9, set: 9, setiembre: 9,
  oct: 10, october: 10, octubre: 10,
  nov: 11, november: 11, noviembre: 11,
  dec: 12, december: 12, dic: 12, diciembre: 12,
};

const pad = (n) => String(n).padStart(2, '0');
const stripAccents = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Today's date in `timeZone` as YYYY-MM-DD. */
export function todayIn(timeZone, nowMs = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(nowMs));
}

export function addDays(iso, days) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);

export const weekdayKey = (iso) => ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(`${iso}T12:00:00Z`).getUTCDay()];

function valid(y, m, d) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  return new Date(`${iso}T12:00:00Z`).toISOString().slice(0, 10) === iso ? iso : null;
}

/** Pick the year: this year unless that date has already passed, then next year. */
function withYear(m, d, today) {
  const y = Number(today.slice(0, 4));
  const thisYear = valid(y, m, d);
  if (thisYear && thisYear >= today) return thisYear;
  return valid(y + 1, m, d) ?? thisYear;
}

/**
 * Parse what a guest typed into an ISO date, or null.
 * Understands: today/hoy, tomorrow/mañana, pasado mañana, 2026-12-18, 18/12, 18/12/2026,
 * 18-12, "Dec 18", "18 dic", "18 de diciembre", "December 18th".
 * Day/month order is day-first unless that is impossible (12/18 → 18 Dec).
 */
export function parseDate(input, today) {
  const s = stripAccents(String(input).toLowerCase()).replace(/[,.!?¿¡]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (/^(today|hoy)$/.test(s)) return today;
  if (/^(pasado manana|day after tomorrow)$/.test(s)) return addDays(today, 2);
  if (/^(tomorrow|manana)$/.test(s)) return addDays(today, 1);

  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return valid(+m[1], +m[2], +m[3]);

  m = s.match(/^(\d{1,2})[/\-](\d{1,2})(?:[/\-](\d{2}|\d{4}))?$/);
  if (m) {
    let [a, b] = [+m[1], +m[2]];
    let [day, month] = [a, b];
    if (month > 12 && day <= 12) [day, month] = [b, a];
    if (m[3]) return valid(m[3].length === 2 ? 2000 + +m[3] : +m[3], month, day);
    return withYear(month, day, today);
  }

  // "18 dic", "18 de diciembre", "18 december 2026"
  m = s.match(/^(?:\w+ )?(\d{1,2})(?:st|nd|rd|th)? (?:de )?([a-z]+)(?: (?:de )?(\d{4}))?$/);
  if (m && MONTHS[m[2]]) return m[3] ? valid(+m[3], MONTHS[m[2]], +m[1]) : withYear(MONTHS[m[2]], +m[1], today);

  // "dec 18", "december 18th 2026"
  m = s.match(/^(?:\w+ )?([a-z]+) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/);
  if (m && MONTHS[m[1]]) return m[3] ? valid(+m[3], MONTHS[m[1]], +m[2]) : withYear(MONTHS[m[1]], +m[2], today);

  return null;
}
