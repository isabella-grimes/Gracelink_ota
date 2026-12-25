import nodemailer from 'nodemailer';
import type { Env } from '../src/platform';

// The Worker has its own binding. Keep SMTP and Node dependencies out of that bundle.
export function smtpBinding(vars: Record<string, string | undefined>): Env['EMAIL'] {
  if (!vars.SMTP_HOST) return undefined;
  const port = Number(vars.SMTP_PORT || 587);
  if (!vars.EMAIL_FROM || !Number.isInteger(port) || port < 1 || port > 65535 ||
      !!vars.SMTP_USER !== !!vars.SMTP_PASSWORD) {
    // the site and the bookings work without email, so a mistake here must not stop the server
    console.error('Booking emails are OFF: check EMAIL_FROM, SMTP_PORT, SMTP_USER and SMTP_PASSWORD in .env');
    return undefined;
  }
  const transport = nodemailer.createTransport({
    host: vars.SMTP_HOST, port, secure: port === 465, requireTLS: true,
    auth: vars.SMTP_USER ? { user: vars.SMTP_USER, pass: vars.SMTP_PASSWORD } : undefined,
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
    disableFileAccess: true, disableUrlAccess: true,
  });
  return {
    async send(message: unknown) {
      const { from, to, subject, text, html } = message as {
        from: { name: string; email: string }; to: string; subject: string; text: string; html?: string;
      };
      return transport.sendMail({ from: { name: from.name, address: from.email }, to: { name: '', address: to }, subject, text, html });
    },
  };
}
