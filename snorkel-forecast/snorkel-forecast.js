/*!
 * Snorkel visibility forecast: Playa Los Vivos, Bahía Ballena
 * A self-contained web component. Embed with:
 *   <script type="module" src="/snorkel/snorkel-forecast.js"></script>
 *   <snorkel-forecast></snorkel-forecast>
 * Data: Open-Meteo weather + marine APIs. Settings: config.json beside this file.
 */

const DEFAULTS = {
  algaeAlert: { level: 'none', note: { en: '', es: '' }, updated: '' },
  location: { name: 'Bahía Ballena', lat: 9.7449, lon: -84.9871, timezone: 'America/Costa_Rica' },
  shoreFacingDeg: 160,        // direction the beach faces (toward open water)
  swellShelter: 0.5,          // share of open-ocean swell that reaches the bay
  windowHoursBeforeHigh: 2,
  turtles: { show: true, morningBefore: 10, minScore: 55 }, // morning windows = best turtle spotting
  daylightBufferMin: 20,      // keep windows this far inside sunrise / sunset
  weights: { swell: 25, wind: 25, clarity: 25, cloud: 15, tide: 10 },
  seasonPenalty: [0, 0, 0, 2, 6, 8, 6, 6, 12, 15, 12, 4], // Jan..Dec, points off water clarity
  api: {
    weather: 'https://api.open-meteo.com/v1/forecast',
    marine: 'https://marine-api.open-meteo.com/v1/marine'
  }
};

const FACTORS = ['tide', 'wind', 'cloud', 'swell', 'clarity'];

const T = {
  en: {
    title: 'Snorkel visibility forecast',
    place: 'Bahía Ballena · Playa Los Vivos',
    week: 'Next 7 days',
    today: 'Today', tomorrow: 'Tomorrow',
    best: 'Best window',
    alt: 'Second window',
    passed: 'This window has passed',
    loading: 'Loading the forecast…',
    error: 'The forecast could not be loaded right now.',
    retry: 'Try again',
    snapshot: d => `Preview using a saved forecast from ${d}. On the website it updates live.`,
    grades: { A: 'Excellent', B: 'Good', C: 'Fair', D: 'Poor', F: 'Not recommended' },
    f: { tide: 'Tide', wind: 'Wind', cloud: 'Cloud cover', swell: 'Swell', clarity: 'Water clarity' },
    highAt: t => `High tide ${t}`,
    noTideWindow: 'Rising tide falls outside daylight; using the hours after high tide',
    noHigh: 'No daylight high tide; mid-morning shown',
    rangeTxt: r => `${r} m tidal range`,
    windTxt: (s, d, k) => `${s} km/h from ${d} (${k})`,
    calm: 'calm', offshore: 'offshore', onshore: 'onshore', cross: 'cross-shore',
    swellTxt: (h, p, e) => `${h} m at ${p} s offshore · about ${e} m in the bay`,
    cloudTxt: c => `${c}% cloud`,
    rainTxt: (r, n) => `${r} mm rain in past 3 days` + (n > 0.2 ? ` · ${n} mm during window` : ''),
    season: 'rainy-season runoff',
    algae: { watch: 'Algae bloom watch', bloom: 'Algae bloom / red tide reported' },
    watch: 'Watch for',
    good: {
      tide: 'rising tide', wind_calm: 'calm winds', wind_off: 'light offshore breeze', wind: 'light winds',
      cloud: 'sunny skies', swell: 'small swell', clarity: 'clear water'
    },
    bad: {
      tide: 'tide timing', wind_on: 'onshore wind chop', wind: 'strong wind', cloud: 'heavy cloud',
      swell: 'larger swell', clarity: 'runoff after rain', algae: 'algae in the water'
    },
    credit: 'Forecast data from Open-Meteo. Grades are estimates. Conditions change, so check with the front desk before heading out.',
    updated: t => `Updated ${t}`,
    sunrise: 'Sunrise', sunset: 'Sunset',
    turtle: r => `Turtle time${r ? ': ' + r : ''}. Good morning conditions, before the tour boats arrive, are the best chance to see sea turtles.`,
    turtleShort: 'Morning turtle window'
  },
  es: {
    title: 'Pronóstico de visibilidad para snorkel',
    place: 'Bahía Ballena · Playa Los Vivos',
    week: 'Próximos 7 días',
    today: 'Hoy', tomorrow: 'Mañana',
    best: 'Mejor horario',
    alt: 'Segundo horario',
    passed: 'Este horario ya pasó',
    loading: 'Cargando el pronóstico…',
    error: 'No se pudo cargar el pronóstico en este momento.',
    retry: 'Reintentar',
    snapshot: d => `Vista previa con un pronóstico guardado del ${d}. En el sitio web se actualiza en vivo.`,
    grades: { A: 'Excelente', B: 'Bueno', C: 'Regular', D: 'Malo', F: 'No recomendado' },
    f: { tide: 'Marea', wind: 'Viento', cloud: 'Nubosidad', swell: 'Oleaje', clarity: 'Claridad del agua' },
    highAt: t => `Marea alta ${t}`,
    noTideWindow: 'La marea subiendo cae fuera de la luz del día; se usan las horas después de la marea alta',
    noHigh: 'Sin marea alta de día; se muestra media mañana',
    rangeTxt: r => `${r} m de rango de marea`,
    windTxt: (s, d, k) => `${s} km/h del ${d} (${k})`,
    calm: 'en calma', offshore: 'terral', onshore: 'del mar', cross: 'cruzado',
    swellTxt: (h, p, e) => `${h} m a ${p} s mar afuera · cerca de ${e} m en la bahía`,
    cloudTxt: c => `${c}% de nubes`,
    rainTxt: (r, n) => `${r} mm de lluvia en 3 días` + (n > 0.2 ? ` · ${n} mm durante el horario` : ''),
    season: 'escorrentía de época lluviosa',
    algae: { watch: 'Alerta de floración de algas', bloom: 'Floración de algas / marea roja reportada' },
    watch: 'Atención',
    good: {
      tide: 'marea subiendo', wind_calm: 'viento en calma', wind_off: 'brisa terral ligera', wind: 'viento suave',
      cloud: 'cielo soleado', swell: 'oleaje pequeño', clarity: 'agua clara'
    },
    bad: {
      tide: 'horario de marea', wind_on: 'viento del mar con oleaje', wind: 'viento fuerte', cloud: 'mucha nubosidad',
      swell: 'oleaje mayor', clarity: 'escorrentía por lluvia', algae: 'algas en el agua'
    },
    credit: 'Datos del pronóstico: Open-Meteo. Las calificaciones son estimaciones. Las condiciones cambian; consulte en recepción antes de salir.',
    updated: t => `Actualizado ${t}`,
    sunrise: 'Amanecer', sunset: 'Atardecer',
    turtle: r => `Hora de tortugas${r ? ': ' + r : ''}. Las buenas condiciones de la mañana, antes de que lleguen los botes de tour, son la mejor oportunidad para ver tortugas marinas.`,
    turtleShort: 'Ventana matutina de tortugas'
  }
};

const DAYS = {
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  es: ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
};
const MONTHS = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  es: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
};
const COMPASS = {
  en: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'],
  es: ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO']
};

/* ---------- time helpers: all times are "local minutes" in the beach's time zone ---------- */

const lm = s => { // "2026-12-14T08:00" or "2026-12-14" -> minutes
  const [d, t = '00:00'] = s.split('T');
  const [y, m, dd] = d.split('-').map(Number);
  const [h, mi] = t.split(':').map(Number);
  return Date.UTC(y, m - 1, dd, h, mi) / 60000;
};
const dateOf = m => new Date(m * 60000);
const dayKey = m => dateOf(m).toISOString().slice(0, 10);

function nowLocal(tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return lm(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`);
}

function fmtTime(m, lang) {
  const d = dateOf(m);
  let h = d.getUTCHours();
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const pm = h >= 12;
  h = h % 12 || 12;
  return lang === 'es' ? `${h}:${mi} ${pm ? 'p. m.' : 'a. m.'}` : `${h}:${mi} ${pm ? 'pm' : 'am'}`;
}
const fmtRange = (a, b, lang) => `${fmtTime(a, lang).replace(/ (am|pm|a\. m\.|p\. m\.)$/, (x, s) =>
  (dateOf(a).getUTCHours() >= 12) === (dateOf(b).getUTCHours() >= 12) ? '' : x)} – ${fmtTime(b, lang)}`;

function fmtDay(m, lang, today) {
  const d = dateOf(m);
  const diff = Math.round((m - today) / 1440);
  const t = T[lang];
  const date = lang === 'es'
    ? `${d.getUTCDate()} ${MONTHS.es[d.getUTCMonth()]}`
    : `${MONTHS.en[d.getUTCMonth()]} ${d.getUTCDate()}`;
  const name = diff === 0 ? t.today : diff === 1 ? t.tomorrow : DAYS[lang][d.getUTCDay()];
  return { name, short: DAYS[lang][d.getUTCDay()], date };
}

/* ---------- series helpers ---------- */

const clamp = (x, a = 0, b = 100) => Math.max(a, Math.min(b, x));
const rad = d => d * Math.PI / 180;

function series(block, key) {
  const t = block.time.map(lm);
  const v = block[key] || [];
  return { t, v };
}

function at(s, m) { // linear interpolation
  const { t, v } = s;
  if (!t.length || m < t[0] || m > t[t.length - 1]) return null;
  let i = Math.min(t.length - 2, Math.max(0, Math.floor((m - t[0]) / 60)));
  while (i > 0 && t[i] > m) i--;
  while (i < t.length - 2 && t[i + 1] < m) i++;
  const a = v[i], b = v[i + 1];
  if (a == null || b == null) return a ?? b ?? null;
  const f = (m - t[i]) / (t[i + 1] - t[i]);
  return a + (b - a) * f;
}

function avg(s, a, b) {
  const xs = [];
  for (let m = a; m <= b; m += 20) { const x = at(s, m); if (x != null) xs.push(x); }
  return xs.length ? xs.reduce((p, c) => p + c, 0) / xs.length : null;
}

function avgDir(s, a, b) { // circular mean
  let x = 0, y = 0;
  for (let m = a; m <= b; m += 20) {
    const d = at(s, m); if (d == null) continue;
    x += Math.cos(rad(d)); y += Math.sin(rad(d));
  }
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

function sumHourly(s, a, b, weight = () => 1) {
  let tot = 0;
  s.t.forEach((t, i) => { if (t > a && t <= b && s.v[i] != null) tot += s.v[i] * weight(t); });
  return tot;
}

function tideTurns(s) {
  const highs = [], lows = [];
  const { t, v } = s;
  for (let i = 1; i < v.length - 1; i++) {
    const a = v[i - 1], b = v[i], c = v[i + 1];
    if (a == null || b == null || c == null) continue;
    const isHigh = b >= a && b > c, isLow = b <= a && b < c;
    if (!isHigh && !isLow) continue;
    const den = a - 2 * b + c;
    const off = den ? clamp(0.5 * (a - c) / den, -0.5, 0.5) : 0;
    const turn = { t: Math.round(t[i] + off * 60), h: b - 0.25 * (a - c) * off };
    (isHigh ? highs : lows).push(turn);
  }
  return { highs, lows };
}

const compass = (deg, lang) => COMPASS[lang][Math.round(((deg % 360) + 360) % 360 / 45) % 8];

/* ---------- scoring ---------- */

function gradeOf(score) {
  return score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : score >= 40 ? 'D' : 'F';
}

function scoreWindow(win, ctx) {
  const { cfg, W, M, range } = ctx;
  const { a, b } = win;
  const facing = cfg.shoreFacingDeg;

  // Wind: calm is best; offshore (blowing from land toward sea) flattens the surface.
  const ws = avg(W.wind, a, b) ?? 0;
  const gust = avg(W.gust, a, b) ?? ws;
  const wd = avgDir(W.windDir, a, b);
  const onshore = Math.cos(rad(wd - facing)); // 1 = straight in from the sea
  const kind = ws < 5 ? 'calm' : onshore > 0.5 ? 'onshore' : onshore < -0.5 ? 'offshore' : 'cross';
  const eff = Math.max(ws, gust * 0.6) * (1 + 0.6 * Math.max(0, onshore) - 0.4 * Math.max(0, -onshore));
  const wind = clamp(100 - (eff - 6) * 100 / 30);

  // Swell: open-ocean swell, reduced by how sheltered the bay is from its direction.
  const sh = avg(M.swell, a, b) ?? avg(M.wave, a, b) ?? 0;
  const sp = avg(M.period, a, b) ?? 0;
  const sd = avgDir(M.swellDir, a, b);
  const exposure = cfg.swellShelter * (0.3 + 0.7 * Math.max(0, Math.cos(rad(sd - facing))));
  const inBay = sh * exposure;
  let swell = clamp(100 - (inBay - 0.2) * 100 / 0.9);
  if (sp >= 14) swell = clamp(swell - 10); // long-period surges stir the sand

  // Cloud: sunlight lights up the water column.
  const cc = avg(W.cloud, a, b) ?? 0;
  const cloud = clamp(100 - 0.75 * cc);

  // Water clarity: recent rain (river runoff), rain during the window, season, algae alerts.
  const rain3 = sumHourly(W.rain, a - 72 * 60, a, t => (a - t) <= 1440 ? 1 : (a - t) <= 2880 ? 0.6 : 0.3);
  const rainRaw = sumHourly(W.rain, a - 72 * 60, a);
  const rainNow = sumHourly(W.rain, a, b + 60);
  const month = dateOf(a).getUTCMonth();
  const seasonPen = cfg.seasonPenalty[month] || 0;
  let clarity = clamp(100 - Math.max(0, rain3 - 2) * 80 / 35 - Math.min(25, rainNow * 8) - seasonPen);
  const algae = cfg.algaeAlert?.level || 'none';
  if (algae === 'watch') clarity = Math.min(clarity, 50);
  if (algae === 'bloom') clarity = Math.min(clarity, 15);

  // Tide: incoming water before high tide is clearest; very big tidal ranges stir sediment.
  const rangeFactor = clamp(1 - (range - 1.6) * 0.4 / 1.2, 0.6, 1);
  const tide = clamp(win.fit * 100 * rangeFactor);

  const scores = { tide, wind, cloud, swell, clarity };
  const w = cfg.weights;
  const tw = FACTORS.reduce((p, k) => p + (w[k] || 0), 0) || 1;
  let total = FACTORS.reduce((p, k) => p + scores[k] * (w[k] || 0), 0) / tw;
  if (algae === 'bloom') total = Math.min(total, 45);

  return {
    ...win, scores, total, grade: gradeOf(total),
    facts: {
      wind: { ws, wd, kind }, swell: { sh, sp, inBay }, cloud: { cc },
      clarity: { rainRaw, rainNow, seasonPen, algae }, tide: { range }
    }
  };
}

function buildDays(cfg, raw, startDay, nDays = 7) {
  const W = {
    wind: series(raw.weather.hourly, 'wind_speed_10m'),
    windDir: series(raw.weather.hourly, 'wind_direction_10m'),
    gust: series(raw.weather.hourly, 'wind_gusts_10m'),
    cloud: series(raw.weather.hourly, 'cloud_cover'),
    rain: series(raw.weather.hourly, 'precipitation')
  };
  const M = {
    sea: series(raw.marine.hourly, 'sea_level_height_msl'),
    swell: series(raw.marine.hourly, 'swell_wave_height'),
    period: series(raw.marine.hourly, 'swell_wave_period'),
    swellDir: series(raw.marine.hourly, 'swell_wave_direction'),
    wave: series(raw.marine.hourly, 'wave_height')
  };
  if (!M.sea.v.some(v => v != null)) throw new Error('no tide data');
  const { highs, lows } = tideTurns(M.sea);
  const daily = raw.weather.daily;
  const sun = Object.fromEntries(daily.time.map((d, i) => [d, { rise: lm(daily.sunrise[i]), set: lm(daily.sunset[i]) }]));
  const before = cfg.windowHoursBeforeHigh * 60;
  const buf = cfg.daylightBufferMin;
  const days = [];

  for (let i = 0; i < nDays; i++) {
    const d0 = startDay + i * 1440;
    const key = dayKey(d0);
    const s = sun[key];
    if (!s) break;
    const dayHighs = highs.filter(h => h.t >= d0 && h.t < d0 + 1440);
    const turns = [...highs, ...lows].filter(h => h.t >= d0 - 180 && h.t < d0 + 1440 + 180);
    const hs = turns.filter(x => highs.includes(x)).map(x => x.h);
    const ls = turns.filter(x => lows.includes(x)).map(x => x.h);
    const range = hs.length && ls.length ? Math.max(...hs) - Math.min(...ls) : 1.8;
    const lightA = s.rise + buf, lightB = s.set - buf;

    let wins = [];
    for (const h of dayHighs) {
      const a = Math.max(h.t - before, lightA), b = Math.min(h.t, lightB);
      if (b - a >= 60) wins.push({ a, b, high: h, fit: (b - a) / before, note: '' });
    }
    if (!wins.length) for (const h of dayHighs) {
      const a = Math.max(h.t, lightA), b = Math.min(h.t + 90, lightB);
      if (b - a >= 60) wins.push({ a, b, high: h, fit: 0.55, note: 'noTideWindow' });
    }
    if (!wins.length) wins.push({ a: d0 + 8 * 60, b: d0 + 10 * 60, high: null, fit: 0.4, note: 'noHigh' });

    const ctx = { cfg, W, M, range };
    wins = wins.map(w => scoreWindow(w, ctx)).sort((x, y) => y.total - x.total);
    days.push({ d0, sun: s, best: wins[0], alt: wins[1] && wins[1].total >= 55 ? wins[1] : null, highs: dayHighs, lows: lows.filter(l => l.t >= d0 && l.t < d0 + 1440) });
  }
  return { days, sea: M.sea };
}

/* ---------- data loading ---------- */

async function getJSON(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

function mergeCfg(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' ? mergeCfg(base[k], v) : v;
  }
  return out;
}

async function fetchLive(cfg) {
  const { lat, lon, timezone } = cfg.location;
  const q = new URLSearchParams({ latitude: lat, longitude: lon, timezone });
  const wq = new URLSearchParams(q);
  wq.set('hourly', 'wind_speed_10m,wind_direction_10m,wind_gusts_10m,cloud_cover,precipitation');
  wq.set('daily', 'sunrise,sunset');
  wq.set('past_days', '3'); wq.set('forecast_days', '8'); wq.set('wind_speed_unit', 'kmh');
  const mq = new URLSearchParams(q);
  mq.set('hourly', 'sea_level_height_msl,swell_wave_height,swell_wave_period,swell_wave_direction,wave_height');
  mq.set('past_days', '1'); mq.set('forecast_days', '8'); mq.set('cell_selection', 'sea');
  const [weather, marine] = await Promise.all([
    getJSON(`${cfg.api.weather}?${wq}`), getJSON(`${cfg.api.marine}?${mq}`)
  ]);
  return { weather, marine, fetchedAt: nowLocal(timezone) };
}

/* ---------- component ---------- */

const TURTLE = `<svg class="ti" viewBox="0 0 24 24" aria-hidden="true"><g fill="currentColor"><ellipse cx="12" cy="13" rx="5.2" ry="6.2"/><circle cx="12" cy="4.6" r="2.1"/><path d="M7.4 9.2 3 7.4c-.6-.2-1 .5-.6.9l3.6 3.4zM16.6 9.2 21 7.4c.6-.2 1 .5.6.9L18 11.7zM8 17.2l-3 2.6c-.4.4 0 1 .5.9l3.6-1.4zM16 17.2l3 2.6c.4.4 0 1-.5.9l-3.6-1.4zM12 19.2l-.9 2.4h1.8z"/></g><path d="M12 8.6v8.8M8.2 11.4h7.6M8.6 15h6.8" stroke="var(--sf-canopy)" stroke-width=".9" fill="none" opacity=".55"/></svg>`;

function turtleWindow(day, cfg) {
  const tc = cfg.turtles || {};
  if (tc.show === false) return null;
  const cutoff = (tc.morningBefore ?? 10) * 60;
  return [day.best, day.alt].find(w => w && (w.a - day.d0) < cutoff && w.total >= (tc.minScore ?? 55)) || null;
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const r1 = x => (Math.round(x * 10) / 10).toFixed(1);
const tier = s => s >= 75 ? 'good' : s >= 50 ? 'ok' : 'bad';

const CSS = `
:host{
  --sf-sand:var(--sand,oklch(94.6% .018 80));--sf-sand2:var(--sand-2,oklch(90.5% .03 78));--sf-sand3:var(--sand-3,oklch(84% .045 76));
  --sf-canopy:var(--canopy,oklch(27% .025 150));--sf-canopy2:var(--canopy-2,oklch(33% .03 148));
  --sf-ink:var(--ink,oklch(22% .02 150));--sf-soft:var(--ink-soft,oklch(40% .02 140));
  --sf-gold:var(--gold,oklch(71% .085 75));--sf-gold-deep:var(--gold-deep,oklch(58% .09 68));
  --sf-bay:var(--bay,oklch(48% .08 195));--sf-bay-light:var(--bay-light,oklch(78% .07 190));
  --sf-on-dark:var(--on-dark,oklch(95% .015 85));--sf-on-dark-soft:var(--on-dark-soft,oklch(84% .02 85));
  --sf-radius:var(--radius,14px);
  --sf-display:var(--font-display,"Marcellus","Times New Roman",serif);
  --sf-body:var(--font-body,"Jost Variable","Jost",system-ui,sans-serif);
  --gA:oklch(52% .09 195);--gB:oklch(55% .1 150);--gC:oklch(71% .085 75);--gD:oklch(63% .12 50);--gF:oklch(52% .14 27);
  display:block;color:var(--sf-ink);font:400 16px/1.5 var(--sf-body);
}
*{box-sizing:border-box;min-width:0}
.sf{background:var(--sf-sand);border-radius:var(--sf-radius);overflow:hidden;box-shadow:0 1px 0 var(--sf-sand3),0 18px 40px -24px oklch(22% .02 150 / .45)}
button{font:inherit;color:inherit;cursor:pointer}
button:focus-visible{outline:3px solid var(--sf-gold);outline-offset:2px}
.top{background:var(--sf-canopy);color:var(--sf-on-dark);padding:clamp(18px,3vw,32px);display:grid;gap:18px}
.row{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.place{margin:0;color:var(--sf-on-dark-soft);font-size:15px}
h2{margin:0;font:400 clamp(28px,4.2vw,44px)/1.05 var(--sf-display);letter-spacing:.005em}
.lang{display:inline-flex;border:1px solid oklch(95% .015 85 / .35);border-radius:999px;padding:3px}
.lang button{background:none;border:0;border-radius:999px;min-width:44px;min-height:36px;padding:0 12px;color:var(--sf-on-dark-soft);font-size:14px}
.lang button[aria-pressed=true]{background:var(--sf-on-dark);color:var(--sf-canopy)}
.hero{display:grid;grid-template-columns:auto minmax(0,1fr);gap:clamp(16px,3vw,28px);align-items:center}
.ring{width:clamp(92px,16vw,132px);aspect-ratio:1;border-radius:50%;display:grid;place-items:center;border:3px solid var(--sf-gold);
  font:400 clamp(52px,9vw,76px)/1 var(--sf-display);color:var(--sf-gold);background:var(--sf-canopy2)}
.hero p{margin:0}
.when{color:var(--sf-on-dark-soft);font-size:15px}
.win{font:400 clamp(26px,4vw,38px)/1.1 var(--sf-display);margin:4px 0 6px!important}
.verdict{font-size:16px;max-width:60ch}
.verdict b{color:var(--sf-gold);font-weight:500}
.sub{color:var(--sf-on-dark-soft);font-size:14px;margin-top:6px!important}
.turtle{display:flex;gap:10px;align-items:flex-start;margin-top:12px!important;padding:10px 12px;border-radius:12px;background:oklch(95% .015 85 / .08);border:1px solid oklch(71% .085 75 / .45);font-size:15px;max-width:62ch}
.turtle .ti{flex:none;width:26px;height:26px;color:var(--sf-gold)}
.dw .ti{width:16px;height:16px;color:var(--gA);vertical-align:-3px;margin-left:3px}
.alert{margin:0;padding:12px clamp(18px,3vw,32px);background:var(--gD);color:#fff;font-weight:500}
.alert.bloom{background:var(--gF)}
.days{list-style:none;margin:0;padding:clamp(14px,2.4vw,24px) clamp(14px,2.4vw,24px) 0;display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:8px}
.days button{width:100%;min-height:44px;background:var(--sf-sand2);border:1px solid transparent;border-radius:12px;padding:10px 6px;display:grid;justify-items:center;gap:4px;text-align:center}
.days button[aria-pressed=true]{background:#fff;border-color:var(--sf-gold);box-shadow:0 6px 18px -12px oklch(22% .02 150 / .6)}
.dn{font-weight:500;font-size:15px}
.dd{font-size:13px;color:var(--sf-soft)}
.badge{width:40px;height:40px;border-radius:50%;display:grid;place-items:center;font:400 22px/1 var(--sf-display);color:#fff}
.g-A{background:var(--gA)}.g-B{background:var(--gB)}.g-C{background:var(--gC);color:var(--sf-ink)}.g-D{background:var(--gD)}.g-F{background:var(--gF)}
.dw{font-size:13px;color:var(--sf-soft);line-height:1.25}
.detail{padding:clamp(16px,2.6vw,28px);display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:clamp(16px,3vw,32px);align-items:start}
h3{margin:0 0 8px;font:400 22px/1.2 var(--sf-display)}
.chart{background:#fff;border-radius:12px;padding:10px 10px 4px}
.chart svg{display:block;width:100%;height:150px}
.legend{display:flex;gap:14px;flex-wrap:wrap;font-size:13px;color:var(--sf-soft);margin:6px 2px 4px}
.legend i{display:inline-block;width:12px;height:12px;border-radius:3px;vertical-align:-1px;margin-right:5px}
.facts{list-style:none;margin:0;padding:0;display:grid;gap:12px}
.facts li{display:grid;gap:4px}
.fh{display:flex;justify-content:space-between;gap:8px;font-weight:500}
.fv{font-size:14px;color:var(--sf-soft)}
.bar{height:8px;border-radius:99px;background:var(--sf-sand3);overflow:hidden}
.bar span{display:block;height:100%;border-radius:inherit}
.t-good{background:var(--gB)}.t-ok{background:var(--gC)}.t-bad{background:var(--gF)}
.foot{padding:0 clamp(16px,2.6vw,28px) clamp(16px,2.6vw,24px);font-size:13px;color:var(--sf-soft);display:grid;gap:4px}
.foot p{margin:0}
.note{background:var(--sf-sand2);border-radius:10px;padding:10px 12px;color:var(--sf-ink)}
.state{padding:40px clamp(18px,3vw,32px);display:grid;gap:12px;justify-items:start}
.state button{background:var(--sf-canopy);color:var(--sf-on-dark);border:0;border-radius:999px;min-height:44px;padding:0 20px}
@media (max-width:760px){
  .detail{grid-template-columns:minmax(0,1fr)}
  .days{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;padding-bottom:4px}
  .days li{flex:0 0 92px;scroll-snap-align:start}
}
@media (prefers-reduced-motion:no-preference){.days button{transition:background .2s,border-color .2s}.bar span{transition:width .4s}}
`;

class SnorkelForecast extends HTMLElement {
  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });
    this.sel = 0;
  }

  connectedCallback() {
    if (this.getAttribute('fonts') !== 'none' && !document.querySelector('link[data-sf-fonts]')) {
      const l = document.createElement('link');
      l.rel = 'stylesheet'; l.dataset.sfFonts = '';
      l.href = 'https://fonts.googleapis.com/css2?family=Jost:wght@400;500&family=Marcellus&display=swap';
      document.head.appendChild(l);
    }
    let saved = null;
    try { saved = localStorage.getItem('sfLang'); } catch (e) { /* storage blocked */ }
    const attr = this.getAttribute('lang');
    this.lang = saved || attr || ((navigator.language || 'en').startsWith('es') ? 'es' : 'en');
    if (!T[this.lang]) this.lang = 'en';
    this.root.addEventListener('click', e => this.onClick(e));
    this.root.addEventListener('keydown', e => this.onKey(e));
    this.ro = new ResizeObserver(() => this.drawChart());
    this.load();
  }

  disconnectedCallback() { this.ro?.disconnect(); }

  async load() {
    this.paint(`<div class="state"><p>${esc(T[this.lang].loading)}</p></div>`);
    try {
      const cfgUrl = this.getAttribute('config') || new URL('config.json', import.meta.url).href;
      let over = {};
      try { over = await getJSON(cfgUrl, { cache: 'no-cache' }); } catch (e) { console.warn('snorkel-forecast: using default settings', e); }
      this.cfg = mergeCfg(DEFAULTS, over);
      let raw, snap = false;
      try {
        raw = await fetchLive(this.cfg);
      } catch (e) {
        const s = this.getAttribute('snapshot');
        if (!s) throw e;
        raw = await getJSON(s);
        snap = true;
      }
      const tz = this.cfg.location.timezone;
      const now = snap ? raw.fetchedAt : nowLocal(tz);
      this.now = now;
      this.today = Math.floor(now / 1440) * 1440;
      this.snap = snap;
      this.fetchedAt = raw.fetchedAt;
      const { days, sea } = buildDays(this.cfg, raw, this.today);
      if (!days.length) throw new Error('no forecast days');
      this.days = days; this.sea = sea;
      this.render();
    } catch (e) {
      console.error('snorkel-forecast:', e);
      const t = T[this.lang];
      this.paint(`<div class="state"><p>${esc(t.error)}</p><button data-act="retry">${esc(t.retry)}</button></div>`);
    }
  }

  paint(html) {
    this.root.innerHTML = `<style>${CSS}</style><div class="sf" lang="${this.lang}">${html}</div>`;
  }

  onClick(e) {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.act === 'retry') return this.load();
    if (b.dataset.lang) {
      this.lang = b.dataset.lang;
      try { localStorage.setItem('sfLang', this.lang); } catch (err) { /* ignore */ }
      return this.days ? this.render() : this.load();
    }
    if (b.dataset.day != null) {
      this.sel = +b.dataset.day;
      this.render();
      this.root.querySelector(`[data-day="${this.sel}"]`)?.focus();
    }
  }

  onKey(e) {
    if (!e.target.closest?.('.days') || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    this.sel = clamp(this.sel + (e.key === 'ArrowRight' ? 1 : -1), 0, this.days.length - 1);
    this.render();
    const btn = this.root.querySelector(`[data-day="${this.sel}"]`);
    btn?.focus(); btn?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  summary(w) {
    const t = T[this.lang], s = w.scores, f = w.facts;
    const goods = [], bads = [];
    const ranked = FACTORS.slice().sort((a, b) => s[b] - s[a]);
    for (const k of ranked) {
      if (s[k] >= 75 && goods.length < 3) {
        if (k === 'wind') goods.push(t.good[f.wind.kind === 'calm' ? 'wind_calm' : f.wind.kind === 'offshore' ? 'wind_off' : 'wind']);
        else goods.push(t.good[k]);
      }
    }
    for (const k of ranked.slice().reverse()) {
      if (s[k] < 55) {
        if (k === 'wind') bads.push(t.bad[f.wind.kind === 'onshore' ? 'wind_on' : 'wind']);
        else if (k === 'clarity' && f.clarity.algae !== 'none') bads.push(t.bad.algae);
        else bads.push(t.bad[k]);
      }
    }
    let out = goods.length ? goods.join(', ') : '';
    out = out.charAt(0).toUpperCase() + out.slice(1);
    if (bads.length) out += `${out ? '. ' : ''}${t.watch}: ${bads.join(', ')}`;
    return out ? out + '.' : '';
  }

  factText(k, w) {
    const t = T[this.lang], f = w.facts, L = this.lang;
    if (k === 'tide') {
      const parts = [];
      if (w.high) parts.push(t.highAt(fmtTime(w.high.t, L)));
      parts.push(t.rangeTxt(r1(f.tide.range)));
      if (w.note) parts.push(t[w.note]);
      return parts.join(' · ');
    }
    if (k === 'wind') return t.windTxt(Math.round(f.wind.ws), compass(f.wind.wd, L), t[f.wind.kind]);
    if (k === 'swell') return t.swellTxt(r1(f.swell.sh), Math.round(f.swell.sp), r1(f.swell.inBay));
    if (k === 'cloud') return t.cloudTxt(Math.round(f.cloud.cc));
    const c = f.clarity;
    let s = t.rainTxt(Math.round(c.rainRaw), r1(c.rainNow));
    if (c.seasonPen >= 6) s += ` · ${t.season}`;
    if (c.algae !== 'none') s += ` · ${t.algae[c.algae]}`;
    return s;
  }

  render() {
    const t = T[this.lang], L = this.lang;
    const day = this.days[this.sel], w = day.best;
    const dl = fmtDay(day.d0, L, this.today);
    const alert = this.cfg.algaeAlert || {};
    const alertHtml = alert.level && alert.level !== 'none'
      ? `<p class="alert ${alert.level === 'bloom' ? 'bloom' : ''}" role="status">${esc(t.algae[alert.level] || '')}${alert.note?.[L] ? ' · ' + esc(alert.note[L]) : ''}</p>` : '';
    const passed = this.now > w.b;

    const dayBtns = this.days.map((d, i) => {
      const x = fmtDay(d.d0, L, this.today);
      const tw = turtleWindow(d, this.cfg);
      return `<li><button data-day="${i}" aria-pressed="${i === this.sel}" aria-label="${esc(`${x.name} ${x.date}: ${d.best.grade}, ${t.grades[d.best.grade]}${tw ? '. ' + t.turtleShort : ''}`)}">
        <span class="dn">${esc(i < 2 ? x.name : x.short)}</span><span class="dd">${esc(x.date)}</span>
        <span class="badge g-${d.best.grade}">${d.best.grade}</span>
        <span class="dw">${esc(fmtTime(d.best.a, L))}${tw ? TURTLE : ''}</span></button></li>`;
    }).join('');

    const facts = FACTORS.map(k => {
      const s = Math.round(w.scores[k]);
      return `<li><div class="fh"><span>${esc(t.f[k])}</span><span>${s}</span></div>
        <div class="bar" role="img" aria-label="${esc(`${t.f[k]} ${s}/100`)}"><span class="t-${tier(s)}" style="width:${s}%"></span></div>
        <span class="fv">${esc(this.factText(k, w))}</span></li>`;
    }).join('');

    const tw = turtleWindow(day, this.cfg);
    const turtleHtml = tw ? `<p class="turtle">${TURTLE}<span>${esc(t.turtle(tw === w ? '' : fmtRange(tw.a, tw.b, L)))}</span></p>` : '';
    const altHtml = day.alt ? `<p class="sub">${esc(t.alt)}: ${esc(fmtRange(day.alt.a, day.alt.b, L))} · ${day.alt.grade} (${esc(t.grades[day.alt.grade])})</p>` : '';
    const fetchedTxt = `${fmtDay(Math.floor(this.fetchedAt / 1440) * 1440, L, -1e9).date} ${fmtTime(this.fetchedAt, L)}`;

    this.paint(`
      <header class="top">
        <div class="row"><p class="place">${esc(t.place)}</p>
          <div class="lang" role="group" aria-label="Language / Idioma">
            <button data-lang="en" aria-pressed="${L === 'en'}">EN</button><button data-lang="es" aria-pressed="${L === 'es'}">ES</button>
          </div></div>
        <h2>${esc(t.title)}</h2>
        <div class="hero">
          <div class="ring" role="img" aria-label="${esc(`${w.grade}: ${t.grades[w.grade]}`)}">${w.grade}</div>
          <div>
            <p class="when">${esc(dl.name)} · ${esc(dl.date)} · ${esc(t.best)}</p>
            <p class="win">${esc(fmtRange(w.a, w.b, L))}</p>
            <p class="verdict"><b>${esc(t.grades[w.grade])}.</b> ${esc(this.summary(w))}</p>
            ${passed ? `<p class="sub">${esc(t.passed)}</p>` : ''}
            ${altHtml}
            ${turtleHtml}
          </div>
        </div>
      </header>
      ${alertHtml}
      <ol class="days" aria-label="${esc(t.week)}">${dayBtns}</ol>
      <section class="detail">
        <div>
          <h3>${esc(t.f.tide)} · ${esc(dl.name)}</h3>
          <div class="chart"><svg aria-hidden="true"></svg>
            <div class="legend"><span><i style="background:var(--sf-gold)"></i>${esc(t.best)}</span><span><i style="background:var(--sf-sand3)"></i>${esc(t.sunrise)} / ${esc(t.sunset)}</span></div>
          </div>
        </div>
        <ul class="facts">${facts}</ul>
      </section>
      <footer class="foot">
        ${this.snap ? `<p class="note">${esc(t.snapshot(fetchedTxt))}</p>` : ''}
        <p>${esc(t.credit)}</p>
        <p>${esc(t.updated(fetchedTxt))}</p>
      </footer>`);
    const svg = this.root.querySelector('svg');
    this.ro.disconnect();
    this.ro.observe(svg);
    this.drawChart();
  }

  drawChart() {
    const svg = this.root.querySelector('.chart svg');
    if (!svg || !this.days) return;
    const W = svg.clientWidth || 600, H = 150, padB = 22, padT = 22;
    const day = this.days[this.sel], w = day.best, L = this.lang;
    const a = day.d0 + 4 * 60, b = day.d0 + 20 * 60;
    const pts = [];
    for (let m = a; m <= b; m += 15) { const v = at(this.sea, m); if (v != null) pts.push([m, v]); }
    if (!pts.length) { svg.innerHTML = ''; return; }
    const vs = pts.map(p => p[1]);
    const lo = Math.min(...vs) - 0.15, hi = Math.max(...vs) + 0.15;
    const x = m => (m - a) / (b - a) * W;
    const y = v => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join('');
    const area = `${line}L${x(pts[pts.length - 1][0]).toFixed(1)},${H - padB}L${x(pts[0][0]).toFixed(1)},${H - padB}Z`;
    const night = `<rect x="0" y="0" width="${Math.max(0, x(day.sun.rise))}" height="${H - padB}" fill="var(--sf-sand3)" opacity=".55"/>
      <rect x="${x(day.sun.set)}" y="0" width="${Math.max(0, W - x(day.sun.set))}" height="${H - padB}" fill="var(--sf-sand3)" opacity=".55"/>`;
    const win = `<rect x="${x(w.a)}" y="0" width="${x(w.b) - x(w.a)}" height="${H - padB}" fill="var(--sf-gold)" opacity=".5"/>`;
    const ticks = [6, 9, 12, 15, 18].map(h => {
      const m = day.d0 + h * 60, lbl = fmtTime(m, L).replace(':00', '');
      return `<text x="${x(m)}" y="${H - 6}" text-anchor="middle" font-size="12" fill="var(--sf-soft)">${esc(lbl)}</text>`;
    }).join('');
    const highs = day.highs.filter(h => h.t >= a && h.t <= b).map(h => {
      const hx = clamp(x(h.t), 30, W - 30);
      return `<circle cx="${x(h.t)}" cy="${y(h.h)}" r="4" fill="var(--sf-bay)"/>
        <text x="${hx}" y="${Math.max(13, y(h.h) - 9)}" text-anchor="middle" font-size="12" fill="var(--sf-ink)">${esc(fmtTime(h.t, L))}</text>`;
    }).join('');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = `${night}
      <path d="${area}" fill="var(--sf-bay-light)" opacity=".55"/>${win}
      <path d="${line}" fill="none" stroke="var(--sf-bay)" stroke-width="2.5"/>
      <line x1="0" x2="${W}" y1="${H - padB}" y2="${H - padB}" stroke="var(--sf-sand3)"/>
      ${ticks}${highs}`;
  }
}

if (!customElements.get('snorkel-forecast')) customElements.define('snorkel-forecast', SnorkelForecast);

export { buildDays, DEFAULTS, mergeCfg, tideTurns };
