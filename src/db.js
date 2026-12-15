import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS conversations (
  phone TEXT PRIMARY KEY,
  name TEXT,
  lang TEXT,
  state TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  retries INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS requests (
  id TEXT PRIMARY KEY,
  ref TEXT NOT NULL UNIQUE,
  guest_phone TEXT NOT NULL,
  guest_name TEXT,
  lang TEXT NOT NULL,
  tour_id TEXT NOT NULL,
  date TEXT NOT NULL,
  time TEXT,
  pax INTEGER NOT NULL,
  notes TEXT,
  status TEXT NOT NULL,
  operator_id TEXT,
  amount_cents INTEGER,
  currency TEXT,
  payment_id TEXT,
  payment_url TEXT,
  deadline_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS requests_status ON requests(status);
CREATE INDEX IF NOT EXISTS requests_payment ON requests(payment_id);

CREATE TABLE IF NOT EXISTS offers (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES requests(id),
  operator_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  status TEXT NOT NULL,
  sent_at INTEGER,
  responded_at INTEGER,
  deadline_at INTEGER
);
CREATE INDEX IF NOT EXISTS offers_request ON offers(request_id);
CREATE INDEX IF NOT EXISTS offers_status ON offers(status);

CREATE TABLE IF NOT EXISTS processed (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS guests (
  phone TEXT PRIMARY KEY,
  paused_until INTEGER,
  pause_reason TEXT,
  last_alert_at INTEGER
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT,
  type TEXT NOT NULL,
  detail TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS events_request ON events(request_id);
`;

/** Thin data-access layer over SQLite. All times are epoch milliseconds. */
export function openDb(file = ':memory:') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);

  const q = (sql) => db.prepare(sql);
  const parseConv = (row) => row && { ...row, data: JSON.parse(row.data) };

  return {
    raw: db,
    close: () => db.close(),

    /** Run fn inside a transaction; rolls back on throw. */
    tx(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const out = fn();
        db.exec('COMMIT');
        return out;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    // --- idempotency ---
    /** Returns true the first time an id is seen, false on repeats. */
    markProcessed(id, at) {
      return q('INSERT OR IGNORE INTO processed (id, at) VALUES (?, ?)').run(id, at).changes === 1;
    },
    wasProcessed: (id) => Boolean(q('SELECT 1 FROM processed WHERE id = ?').get(id)),
    pruneProcessed(before) {
      q('DELETE FROM processed WHERE at < ?').run(before);
    },

    // --- conversations ---
    getConversation: (phone) => parseConv(q('SELECT * FROM conversations WHERE phone = ?').get(phone)),
    saveConversation({ phone, name = null, lang = null, state, data = {}, retries = 0 }, at) {
      q(`INSERT INTO conversations (phone, name, lang, state, data, retries, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(phone) DO UPDATE SET name = excluded.name, lang = excluded.lang, state = excluded.state,
           data = excluded.data, retries = excluded.retries, updated_at = excluded.updated_at`)
        .run(phone, name, lang, state, JSON.stringify(data), retries, at);
    },
    clearConversation: (phone) => q('DELETE FROM conversations WHERE phone = ?').run(phone),

    // --- guests handed over to a human ---
    getGuest: (phone) => q('SELECT * FROM guests WHERE phone = ?').get(phone),
    pauseGuest(phone, until, reason) {
      q(`INSERT INTO guests (phone, paused_until, pause_reason) VALUES (?, ?, ?)
         ON CONFLICT(phone) DO UPDATE SET paused_until = excluded.paused_until, pause_reason = excluded.pause_reason`)
        .run(phone, until, reason);
    },
    resumeGuest: (phone) => q('UPDATE guests SET paused_until = NULL, pause_reason = NULL WHERE phone = ?').run(phone).changes === 1,
    pausedGuests: (at) => q('SELECT * FROM guests WHERE paused_until > ? ORDER BY paused_until').all(at),
    /** Records an alert unless one was sent after `since`. Returns true if the caller should alert. */
    claimAlert(phone, at, since) {
      q('INSERT OR IGNORE INTO guests (phone) VALUES (?)').run(phone);
      return q('UPDATE guests SET last_alert_at = ? WHERE phone = ? AND (last_alert_at IS NULL OR last_alert_at <= ?)')
        .run(at, phone, since).changes === 1;
    },

    // --- requests ---
    insertRequest(r) {
      q(`INSERT INTO requests (id, ref, guest_phone, guest_name, lang, tour_id, date, time, pax, notes, status,
           amount_cents, currency, deadline_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(r.id, r.ref, r.guest_phone, r.guest_name ?? null, r.lang, r.tour_id, r.date, r.time ?? null, r.pax,
          r.notes ?? null, r.status, r.amount_cents, r.currency, r.deadline_at ?? null, r.created_at, r.created_at);
    },
    getRequest: (id) => q('SELECT * FROM requests WHERE id = ?').get(id),
    getRequestByRef: (ref) => q('SELECT * FROM requests WHERE ref = ?').get(ref),
    getRequestByPayment: (paymentId) => q('SELECT * FROM requests WHERE payment_id = ?').get(paymentId),
    listRequests({ status, limit = 100 } = {}) {
      return status
        ? q('SELECT * FROM requests WHERE status = ? ORDER BY created_at DESC LIMIT ?').all(status, limit)
        : q('SELECT * FROM requests ORDER BY created_at DESC LIMIT ?').all(limit);
    },
    /** Requests still in progress, or confirmed for today or later. */
    openOrUpcomingForGuest: (phone, today) =>
      q(`SELECT * FROM requests WHERE guest_phone = ? AND (status IN ('searching', 'awaiting_payment', 'escalated', 'needs_attention')
         OR (status = 'confirmed' AND date >= ?)) ORDER BY date, created_at`).all(phone, today),
    activeRequestsForGuest: (phone) =>
      q(`SELECT * FROM requests WHERE guest_phone = ? AND status IN ('searching', 'awaiting_payment')
         ORDER BY created_at DESC`).all(phone),
    /**
     * Compare-and-set status change. Returns true only if the request was in one of `from`.
     * This is what stops two operators both winning the same request.
     */
    transitionRequest(id, from, to, fields = {}, at) {
      const cols = Object.keys(fields);
      const set = ['status = ?', 'updated_at = ?', ...cols.map((c) => `${c} = ?`)].join(', ');
      const ph = from.map(() => '?').join(', ');
      return q(`UPDATE requests SET ${set} WHERE id = ? AND status IN (${ph})`)
        .run(to, at, ...cols.map((c) => fields[c]), id, ...from).changes === 1;
    },
    updateRequest(id, fields, at) {
      const cols = Object.keys(fields);
      q(`UPDATE requests SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
        .run(...cols.map((c) => fields[c]), at, id);
    },
    requestsPastDeadline: (status, at) =>
      q('SELECT * FROM requests WHERE status = ? AND deadline_at IS NOT NULL AND deadline_at <= ?').all(status, at),

    // --- offers ---
    insertOffer(o) {
      q(`INSERT INTO offers (id, request_id, operator_id, seq, status, sent_at, deadline_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(o.id, o.request_id, o.operator_id, o.seq, o.status, o.sent_at ?? null, o.deadline_at ?? null);
    },
    getOffer: (id) => q('SELECT * FROM offers WHERE id = ?').get(id),
    offersForRequest: (requestId) => q('SELECT * FROM offers WHERE request_id = ? ORDER BY seq').all(requestId),
    openOffersForOperator: (operatorId) =>
      q(`SELECT o.* FROM offers o JOIN requests r ON r.id = o.request_id
         WHERE o.operator_id = ? AND o.status = 'sent' AND r.status = 'searching' ORDER BY o.sent_at`).all(operatorId),
    transitionOffer(id, from, to, fields = {}) {
      const cols = Object.keys(fields);
      const set = ['status = ?', ...cols.map((c) => `${c} = ?`)].join(', ');
      const ph = from.map(() => '?').join(', ');
      return q(`UPDATE offers SET ${set} WHERE id = ? AND status IN (${ph})`)
        .run(to, ...cols.map((c) => fields[c]), id, ...from).changes === 1;
    },
    expireOffersForRequest(requestId, from, to) {
      const ph = from.map(() => '?').join(', ');
      q(`UPDATE offers SET status = ? WHERE request_id = ? AND status IN (${ph})`).run(to, requestId, ...from);
    },
    offersPastDeadline: (at) =>
      q(`SELECT o.* FROM offers o JOIN requests r ON r.id = o.request_id
         WHERE o.status = 'sent' AND r.status = 'searching' AND o.deadline_at <= ?`).all(at),

    // --- audit trail ---
    logEvent(requestId, type, detail, at) {
      q('INSERT INTO events (request_id, type, detail, at) VALUES (?, ?, ?, ?)')
        .run(requestId, type, detail == null ? null : JSON.stringify(detail), at);
    },
    eventsForRequest: (requestId) => q('SELECT * FROM events WHERE request_id = ? ORDER BY id').all(requestId),
  };
}
