import nodemailer from 'nodemailer';
import { ownerText, ownerSubject } from './messages.js';

/**
 * Alerts to you, by email. Nothing goes to your personal WhatsApp.
 *   send(key, vars): key is one of the owner messages in messages.js
 * Without SMTP settings, alerts are only written to the server log.
 */
export function createAlerts(env, { log = console, transport } = {}) {
  const { to, from, smtp } = env;
  const mailer = transport ?? (smtp.host
    ? nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.port === 465,
        auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
      })
    : null);
  const enabled = Boolean(mailer && to);

  return {
    enabled,
    async send(key, vars = {}) {
      const subject = ownerSubject(key, vars);
      const text = `${ownerText(key, vars)}\n\n(Sent automatically by your tour bot.)`;
      log.info?.(`[alert] ${subject} | ${ownerText(key, vars)}`);
      if (!enabled) return;
      try {
        await mailer.sendMail({ from: from || smtp.user, to, subject, text });
      } catch (err) {
        log.error?.(`[alert] email failed: ${err.message}`);
      }
    },
  };
}
