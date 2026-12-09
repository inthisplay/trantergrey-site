import type { ContactEmailBindings } from './worker-configuration';
import type { AdminEnvironment } from '../../functions/_lib/admin';
import { recordIntegrationEvent } from '../../functions/_lib/integration-health';

type Env = AdminEnvironment & { EMAIL: ContactEmailBindings['EMAIL'] };
type Inquiry = {
  id: string; received_at: string; name: string; email: string; business: string;
  focus: string; timeline: string; availability_dates: string; availability_time: string; message: string;
};
const singleLine = (value: string) => value.replace(/[\r\n\u0000-\u001f\u007f]/g, ' ');
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function notification(inquiry: Inquiry) {
  const text = [
    `New website inquiry from ${inquiry.name} · ${inquiry.business}`,
    `Received: ${inquiry.received_at}`,
    `Email: ${inquiry.email}`,
    `Focus: ${inquiry.focus}`,
    `Timeline: ${inquiry.timeline}`,
    `Available dates: ${JSON.parse(inquiry.availability_dates || '[]').join(', ') || 'Not supplied'}`,
    `Preferred time: ${inquiry.availability_time || 'Not supplied'}`,
    '', inquiry.message, '', 'View contact notes: https://trantergrey.com/admin/contacts',
    `Submission ID: ${inquiry.id}`,
  ].join('\n');
  return {
    from: { email: 'website@notifications.trantergrey.com', name: 'TranterGrey Website' },
    to: 'hello@trantergrey.com',
    replyTo: singleLine(inquiry.email),
    subject: `Website inquiry: ${singleLine(inquiry.name)} · ${singleLine(inquiry.business)}`,
    text,
    html: `<div style="font-family:Arial,sans-serif;white-space:pre-wrap">${escapeHtml(text)}</div>`,
  };
}

export async function deliver(env: Env, id: string) {
  const now = new Date(), token = crypto.randomUUID();
  // An atomic lease prevents the immediate dispatch and cron from sending together.
  const claim = await env.TG_DATA.prepare(`UPDATE contact_email_outbox SET lease_token=?, attempts=attempts+1, retry_at=?
    WHERE inquiry_id=? AND sent_at IS NULL AND retry_at<=? RETURNING attempts`)
    .bind(token, new Date(now.getTime() + 10 * 60_000).toISOString(), id, now.toISOString()).first<{ attempts: number }>();
  if (!claim) return;
  try {
    const inquiry = await env.TG_DATA.prepare('SELECT * FROM contact_inquiries WHERE id=?').bind(id).first<Inquiry>();
    if (!inquiry) throw new Error('Missing inquiry');
    const result = await env.EMAIL.send(notification(inquiry));
    await env.TG_DATA.prepare('UPDATE contact_email_outbox SET sent_at=?,provider_message_id=?,lease_token=NULL WHERE inquiry_id=? AND lease_token=?')
      .bind(new Date().toISOString(), result.messageId, id, token).run();
  } catch {
    // Log only the operation/status, never the inquiry, recipient or provider error.
    await recordIntegrationEvent(env, 'api', 'contact/email-delivery', 'server_error', 502);
    const delay = Math.min(24 * 60, 5 * 2 ** Math.min(claim.attempts - 1, 9));
    await env.TG_DATA.prepare('UPDATE contact_email_outbox SET retry_at=?,lease_token=NULL WHERE inquiry_id=? AND lease_token=? AND sent_at IS NULL')
      .bind(new Date(Date.now() + delay * 60_000).toISOString(), id, token).run();
  }
}

export default {
  // Only callable over the Pages service binding; no public Worker route.
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    if (request.method !== 'POST' || !/^\/[0-9a-f-]{36}$/.test(url.pathname)) return new Response(null, { status: 404 });
    try {
      await deliver(env, url.pathname.slice(1));
      return Response.json({ ok: true });
    } catch {
      await recordIntegrationEvent(env, 'api', 'contact/email-dispatch', 'server_error', 503);
      return Response.json({ error: 'Delivery queued for retry.' }, { status: 503 });
    }
  },
  async scheduled(_event: unknown, env: Env) {
    try {
      const pending = await env.TG_DATA.prepare('SELECT inquiry_id FROM contact_email_outbox WHERE sent_at IS NULL AND retry_at<=? ORDER BY retry_at LIMIT 25')
        .bind(new Date().toISOString()).all<{ inquiry_id: string }>();
      for (const row of pending.results) await deliver(env, row.inquiry_id);
    } catch {
      await recordIntegrationEvent(env, 'api', 'contact/email-retry', 'server_error', 503);
    }
  },
};
