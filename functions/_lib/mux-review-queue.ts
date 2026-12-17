import { z } from 'zod';
import type { AdminEnvironment } from './admin';
import type { ApiActor } from './internal-api';
import { notificationRecipients, safeNotificationHref, sendNotificationSchema } from './notifications';

export class MuxReviewError extends Error {
  constructor(public code: string, message: string, public status = 400) { super(message); }
}
const assetId = z.string().regex(/^[A-Za-z0-9]{1,128}$/);
const uuid = z.string().uuid();
const timestamp = z.string().datetime({ offset: true }).refine(value => Number.isSafeInteger(Date.parse(value)), 'Use an ISO timestamp with a time zone.');
const claim = { assetId, claimToken: uuid, requestId: uuid };
export const muxReviewSchemas = {
  configure: z.object({ activationCutoff: timestamp, requestId: uuid }).strict(),
  get: z.object({ assetId: assetId.optional() }).strict(),
  enqueue: z.object({ assetId, eventId: z.string().min(1).max(200).regex(/^\S+$/), readyAt: timestamp, dueAt: timestamp }).strict(),
  list: z.object({ limit: z.number().int().min(1).max(100).default(30), cursor: z.string().max(2048).optional() }).strict(),
  claim: z.object({ assetId, requestId: uuid, leaseSeconds: z.number().int().min(30).max(900).default(300) }).strict(),
  freeze: z.object({ ...claim, notification: sendNotificationSchema.omit({ requestId: true }) }).strict(),
  retry: z.object({ ...claim, retryAt: timestamp, reason: z.enum(['interrupted', 'send_ambiguous', 'dependency_unavailable', 'review_failed']) }).strict(),
  complete: z.object({ ...claim, outcome: z.enum(['no_notification', 'notification_saved']) }).strict(),
};
export type MuxReviewOperation = keyof typeof muxReviewSchemas;
export const muxReviewScopes: Record<MuxReviewOperation, string> = {
  configure: 'mux-review:configure', get: 'mux-review:read', list: 'mux-review:read',
  enqueue: 'mux-review:write', claim: 'mux-review:write', freeze: 'mux-review:write', retry: 'mux-review:write', complete: 'mux-review:write',
};
// SQLite evaluates 'now' on the server. Eligibility is checked inside each
// conditional write, including when a transaction waits behind another writer.
const clock = "(CAST(strftime('%s','now') AS INTEGER)*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER))";
const activated = "ready_at >= (SELECT activation_cutoff FROM mux_review_policy WHERE id='ready-review')";
const iso = (value: number | null) => value === null ? null : new Date(value).toISOString();
const actorKey = (actor: ApiActor) => `${actor.type}:${actor.id}`;
type Row = {
  asset_id: string; event_id: string; ready_at: number; due_at: number; next_attempt_at: number;
  state: 'pending' | 'claimed' | 'completed'; notification_id: string; notification_actor: string | null; notification_json: string | null;
  claim_token: string | null; claim_actor: string | null; lease_until: number | null; attempts: number; retry_reason: string | null;
  completed_at: number | null; outcome: string | null; receipt_json: string | null; created_at: number; updated_at: number;
};
function view(row: Row) {
  return {
    assetId: row.asset_id, eventId: row.event_id, readyAt: iso(row.ready_at), dueAt: iso(row.due_at), nextAttemptAt: iso(row.next_attempt_at),
    state: row.state, attempts: row.attempts, leaseUntil: iso(row.lease_until), retryReason: row.retry_reason,
    notificationRequestId: row.notification_id, notificationSender: row.notification_actor,
    notificationArguments: row.notification_json ? JSON.parse(row.notification_json) : null,
    completedAt: iso(row.completed_at), outcome: row.outcome, completionReceipt: row.receipt_json ? JSON.parse(row.receipt_json) : null,
    createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
  };
}
async function read(env: AdminEnvironment, id: string) {
  return env.TG_DATA.prepare('SELECT * FROM mux_review_queue WHERE asset_id=?').bind(id).first<Row>();
}
function validate<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new MuxReviewError('invalid_input', 'Arguments do not match the review-queue schema.');
  return parsed.data;
}
async function configure(env: AdminEnvironment, actor: ApiActor, raw: unknown) {
  const input = validate(muxReviewSchemas.configure, raw), cutoff = Date.parse(input.activationCutoff), owner = actorKey(actor);
  await env.TG_DATA.batch([
    env.TG_DATA.prepare(`UPDATE mux_review_policy SET activation_cutoff=?,configured_by=?,configured_at=${clock},request_id=?
      WHERE id='ready-review' AND activation_cutoff IS NULL AND ?>=${clock}`).bind(cutoff, owner, input.requestId, cutoff),
    env.TG_DATA.prepare(`INSERT OR IGNORE INTO mux_review_audit(id,asset_id,operation,actor_id,request_id,created_at)
      SELECT ?,NULL,'configure',?,?,configured_at FROM mux_review_policy WHERE id='ready-review' AND request_id=? AND configured_by=?`)
      .bind(`configure:${input.requestId}`, owner, input.requestId, input.requestId, owner),
  ]);
  const row = await env.TG_DATA.prepare("SELECT activation_cutoff FROM mux_review_policy WHERE id='ready-review'").first<{ activation_cutoff: number | null }>();
  if (row?.activation_cutoff !== cutoff) throw new MuxReviewError('cutoff_conflict', 'Choose a future cutoff for initial activation. An activated cutoff is immutable.', 409);
  return { activationCutoff: iso(cutoff), enabled: true, immutable: true };
}
async function enqueue(env: AdminEnvironment, actor: ApiActor, raw: unknown) {
  const input = validate(muxReviewSchemas.enqueue, raw), ready = Date.parse(input.readyAt), due = Date.parse(input.dueAt);
  if (due !== ready + 86400000) throw new MuxReviewError('invalid_due_time', 'dueAt must equal readyAt plus exactly 24 hours.');
  const previous = await read(env, input.assetId);
  if (previous) return { created: false, item: view(previous) };
  const notification = crypto.randomUUID(), owner = actorKey(actor);
  await env.TG_DATA.batch([
    env.TG_DATA.prepare(`INSERT OR IGNORE INTO mux_review_queue(asset_id,event_id,ready_at,due_at,next_attempt_at,notification_id,created_at,updated_at)
      SELECT ?,?,?,?,?,?,${clock},${clock} FROM mux_review_policy WHERE id='ready-review' AND activation_cutoff IS NOT NULL AND ?>=activation_cutoff AND ?<=${clock}`)
      .bind(input.assetId, input.eventId, ready, due, due, notification, ready, ready),
    env.TG_DATA.prepare(`INSERT OR IGNORE INTO mux_review_audit(id,asset_id,operation,actor_id,request_id,created_at)
      SELECT ?,asset_id,'enqueue',?,?,created_at FROM mux_review_queue WHERE asset_id=? AND notification_id=?`)
      .bind(`enqueue:${notification}`, owner, input.eventId, input.assetId, notification),
  ]);
  const row = await read(env, input.assetId);
  if (!row) throw new MuxReviewError('event_not_activated', 'Queue is not activated, this ready event predates its cutoff, or readyAt is in the future.', 409);
  return { created: row.notification_id === notification, item: view(row) };
}
async function list(env: AdminEnvironment, actor: ApiActor, raw: unknown) {
  const input = validate(muxReviewSchemas.list, raw), owner = actorKey(actor);
  let after = -1, id = '', asOf = Date.now();
  if (input.cursor) {
    try {
      const cursor = JSON.parse(atob(input.cursor));
      if (cursor.v !== 1 || cursor.actor !== owner || !Number.isSafeInteger(cursor.after) || cursor.after < 0 || !Number.isSafeInteger(cursor.asOf) || cursor.asOf > asOf || cursor.asOf < 0 || !assetId.safeParse(cursor.id).success) throw new Error();
      ({ after, id, asOf } = cursor);
    } catch { throw new MuxReviewError('invalid_cursor', 'Use the nextCursor returned for this review-queue identity.'); }
  }
  const where = `${activated} AND state!='completed' AND due_at<=? AND next_attempt_at<=? AND due_at<=${clock} AND next_attempt_at<=${clock}
    AND (state='pending' OR lease_until<=?) AND (notification_actor IS NULL OR notification_actor=?)`;
  const [rows, total] = await Promise.all([
    env.TG_DATA.prepare(`SELECT * FROM mux_review_queue WHERE ${where} AND (next_attempt_at>? OR (next_attempt_at=? AND asset_id>?)) ORDER BY next_attempt_at,asset_id LIMIT ?`)
      .bind(asOf, asOf, asOf, owner, after, after, id, input.limit + 1).all<Row>(),
    env.TG_DATA.prepare(`SELECT count(*) AS count FROM mux_review_queue WHERE ${where}`).bind(asOf, asOf, asOf, owner).first<{ count: number }>(),
  ]);
  const items = rows.results.slice(0, input.limit), last = items.at(-1);
  return { items: items.map(view), asOf: iso(asOf), total: total?.count || 0,
    nextCursor: rows.results.length > input.limit && last ? btoa(JSON.stringify({ v: 1, actor: owner, after: last.next_attempt_at, id: last.asset_id, asOf })) : null };
}
async function claimDue(env: AdminEnvironment, actor: ApiActor, raw: unknown) {
  const input = validate(muxReviewSchemas.claim, raw), owner = actorKey(actor), token = crypto.randomUUID();
  const eligible = `${activated} AND state!='completed' AND due_at<=${clock} AND next_attempt_at<=${clock} AND (state='pending' OR lease_until<=${clock}) AND (notification_actor IS NULL OR notification_actor=?)`;
  await env.TG_DATA.batch([
    env.TG_DATA.prepare(`INSERT OR IGNORE INTO mux_review_claims(asset_id,request_id,actor_id,token,lease_seconds,lease_until,created_at)
      SELECT asset_id,?,?,?,?,${clock}+?*1000,${clock} FROM mux_review_queue WHERE asset_id=? AND ${eligible}`)
      .bind(input.requestId, owner, token, input.leaseSeconds, input.leaseSeconds, input.assetId, owner),
    env.TG_DATA.prepare(`UPDATE mux_review_queue SET state='claimed',claim_token=?,claim_actor=?,lease_until=(SELECT lease_until FROM mux_review_claims WHERE token=?),attempts=attempts+1,updated_at=${clock}
      WHERE asset_id=? AND ${eligible} AND EXISTS(SELECT 1 FROM mux_review_claims WHERE token=? AND lease_until>${clock})`)
      .bind(token, owner, token, input.assetId, owner, token),
    env.TG_DATA.prepare(`INSERT OR IGNORE INTO mux_review_audit(id,asset_id,operation,actor_id,request_id,created_at)
      SELECT ?,asset_id,'claim',?,?,updated_at FROM mux_review_queue WHERE asset_id=? AND claim_token=?`)
      .bind(`claim:${token}`, owner, input.requestId, input.assetId, token),
  ]);
  const receipt = await env.TG_DATA.prepare('SELECT * FROM mux_review_claims WHERE asset_id=? AND request_id=?').bind(input.assetId, input.requestId)
    .first<{ actor_id: string; token: string; lease_seconds: number; lease_until: number }>();
  const row = await read(env, input.assetId);
  if (!receipt || receipt.actor_id !== owner || receipt.lease_seconds !== input.leaseSeconds || !row || row.claim_token !== receipt.token || row.state !== 'claimed' || receipt.lease_until <= Date.now()) {
    throw new MuxReviewError('claim_unavailable', 'Not due, already claimed/completed, expired claim request, or frozen for another sender. After expiry use a fresh requestId.', 409);
  }
  return { claimToken: receipt.token, leaseUntil: iso(receipt.lease_until), item: view(row) };
}
async function notificationStatus(env: AdminEnvironment, row: Row) {
  const ledger = await env.TG_DATA.prepare('SELECT payload FROM notification_requests WHERE actor_id=? AND request_id=?')
    .bind(row.notification_actor, row.notification_id).first<{ payload: string }>();
  if (ledger && ledger.payload !== row.notification_json) throw new MuxReviewError('notification_conflict', 'The notification UUID has conflicting saved arguments. Stop and resolve this manually.', 409);
  const notifications = (await env.TG_DATA.prepare(`SELECT n.recipient,
    (SELECT count(*) FROM notification_push_jobs j WHERE j.notification_id=n.id AND status='pending') AS pushQueued,
    (SELECT count(*) FROM notification_push_jobs j WHERE j.notification_id=n.id AND status='accepted') AS pushAccepted,
    (SELECT count(*) FROM notification_push_jobs j WHERE j.notification_id=n.id AND status='failed') AS pushFailed,
    (SELECT count(*) FROM notification_push_jobs j WHERE j.notification_id=n.id AND status='skipped') AS pushSkipped
    FROM team_notifications n WHERE n.actor_id=? AND n.request_id=? ORDER BY n.recipient`).bind(row.notification_actor, row.notification_id).all<{ recipient: string; pushQueued: number; pushAccepted: number; pushFailed: number; pushSkipped: number }>()).results;
  const expected = row.notification_json ? JSON.parse(row.notification_json).recipients as string[] : [];
  return { requestId: row.notification_id, inboxSaved: Boolean(ledger) && JSON.stringify(notifications.map(n => n.recipient)) === JSON.stringify(expected), notifications,
    observedAt: new Date().toISOString(), deviceDelivery: 'unknown', note: 'Current inbox/job state. Push acceptance is not device delivery or reading.' };
}
async function mutate(env: AdminEnvironment, actor: ApiActor, operation: 'freeze' | 'retry' | 'complete', raw: unknown) {
  const input = validate(muxReviewSchemas[operation] as z.ZodType<Record<string, unknown> & { assetId: string; claimToken: string; requestId: string }>, raw);
  const owner = actorKey(actor), fingerprint = JSON.stringify(input);
  const previous = async () => {
    const saved = await env.TG_DATA.prepare('SELECT actor_id,operation,fingerprint,result_json FROM mux_review_requests WHERE asset_id=? AND request_id=?')
      .bind(input.assetId, input.requestId).first<{ actor_id: string; operation: string; fingerprint: string; result_json: string }>();
    if (!saved) return null;
    if (saved.actor_id !== owner || saved.operation !== operation || saved.fingerprint !== fingerprint) throw new MuxReviewError('retry_conflict', 'This requestId was used with different arguments.', 409);
    return JSON.parse(saved.result_json);
  };
  const replay = await previous(); if (replay) return replay;
  const row = await read(env, input.assetId);
  if (!row || row.state !== 'claimed' || row.claim_actor !== owner || row.claim_token !== input.claimToken || (row.lease_until || 0) <= Date.now()) throw new MuxReviewError('stale_claim', 'Claim expired or belongs to another run. Reclaim due work with a fresh requestId.', 409);
  let extra = '', extraValues: unknown[] = [], sets: string, values: unknown[], result: Record<string, unknown>;
  if (operation === 'freeze') {
    const notification = validate(sendNotificationSchema, { ...(input.notification as object), requestId: row.notification_id });
    notification.recipients = [...new Set(notification.recipients)].sort();
    if (!safeNotificationHref(notification.href)) throw new MuxReviewError('invalid_notification', 'Use an internal /app notification link.');
    const encoded = JSON.stringify(notification);
    if (row.notification_json && (row.notification_json !== encoded || row.notification_actor !== owner)) throw new MuxReviewError('plan_frozen', 'Recipient, payload, UUID and sender are immutable once frozen.', 409);
    if (!row.notification_json) {
      const valid = new Set((await notificationRecipients(env)).map(person => person.email));
      if (notification.recipients.some(recipient => !valid.has(recipient))) throw new MuxReviewError('invalid_recipient', 'Use exact recipients from list_notification_recipients.');
    }
    extra = ' AND (notification_json IS NULL OR (notification_json=? AND notification_actor=?))'; extraValues = [encoded, owner];
    sets = 'notification_json=COALESCE(notification_json,?),notification_actor=COALESCE(notification_actor,?)'; values = [encoded, owner];
    result = { assetId: row.asset_id, operation, requestId: input.requestId, notificationSender: owner, notificationArguments: notification };
  } else if (operation === 'retry') {
    const retryAt = Date.parse(input.retryAt as string);
    if (retryAt < Date.now() || retryAt < row.due_at) throw new MuxReviewError('invalid_retry_time', 'Dot must choose a retryAt no earlier than server time or the original due time.');
    sets = "state='pending',next_attempt_at=?,retry_reason=?,claim_token=NULL,claim_actor=NULL,lease_until=NULL"; values = [retryAt, input.reason];
    result = { assetId: row.asset_id, operation, requestId: input.requestId, nextAttemptAt: iso(retryAt), notificationRequestId: row.notification_id };
  } else {
    const receipt = input.outcome === 'notification_saved' && row.notification_json ? await notificationStatus(env, row) : null;
    if (input.outcome === 'notification_saved' && !receipt?.inboxSaved) throw new MuxReviewError('notification_not_saved', 'Inbox save is not confirmed for the frozen UUID and arguments. Retry the existing send with those identical arguments.', 409);
    if (input.outcome === 'no_notification' && row.notification_json) throw new MuxReviewError('plan_frozen', 'A frozen send plan cannot be discarded as no_notification; resolve the saved-send state first.', 409);
    extra = input.outcome === 'no_notification' ? ' AND notification_json IS NULL' : ' AND notification_json=? AND notification_actor=?';
    extraValues = input.outcome === 'no_notification' ? [] : [row.notification_json, owner];
    sets = `state='completed',completed_at=${clock},outcome=?,receipt_json=?,claim_token=NULL,claim_actor=NULL,lease_until=NULL`;
    values = [input.outcome, receipt ? JSON.stringify(receipt) : null];
    result = { assetId: row.asset_id, operation, requestId: input.requestId, completed: true, outcome: input.outcome, notificationReceipt: receipt };
  }
  const mutation = crypto.randomUUID();
  await env.TG_DATA.batch([
    env.TG_DATA.prepare(`INSERT OR IGNORE INTO mux_review_requests(asset_id,request_id,actor_id,operation,fingerprint,mutation_id,result_json,created_at)
      SELECT asset_id,?,?,?,?,?,?,${clock} FROM mux_review_queue WHERE asset_id=? AND ${activated} AND state='claimed' AND claim_token=? AND claim_actor=? AND lease_until>${clock}${extra}`)
      .bind(input.requestId, owner, operation, fingerprint, mutation, JSON.stringify(result), input.assetId, input.claimToken, owner, ...extraValues),
    env.TG_DATA.prepare(`UPDATE mux_review_queue SET ${sets},updated_at=${clock} WHERE asset_id=? AND EXISTS(SELECT 1 FROM mux_review_requests WHERE mutation_id=?)`)
      .bind(...values, input.assetId, mutation),
    env.TG_DATA.prepare(`INSERT INTO mux_review_audit(id,asset_id,operation,actor_id,request_id,created_at)
      SELECT mutation_id,asset_id,operation,actor_id,request_id,created_at FROM mux_review_requests WHERE mutation_id=?`).bind(mutation),
  ]);
  const saved = await previous();
  if (!saved) throw new MuxReviewError('stale_claim', 'Claim expired, another run took over, or the notification plan changed.', 409);
  return saved;
}
export async function muxReviewCommand(env: AdminEnvironment, actor: ApiActor, operation: MuxReviewOperation, input: unknown) {
  if (!actor.scopes.has(muxReviewScopes[operation])) throw new MuxReviewError('forbidden', `Missing ${muxReviewScopes[operation]} permission.`, 403);
  if (operation === 'configure') return configure(env, actor, input);
  if (operation === 'enqueue') return enqueue(env, actor, input);
  if (operation === 'list') return list(env, actor, input);
  if (operation === 'claim') return claimDue(env, actor, input);
  if (operation === 'get') {
    const parsed = validate(muxReviewSchemas.get, input);
    const policy = await env.TG_DATA.prepare("SELECT activation_cutoff FROM mux_review_policy WHERE id='ready-review'").first<{ activation_cutoff: number | null }>();
    const row = parsed.assetId ? await read(env, parsed.assetId) : null;
    return { activationCutoff: iso(policy?.activation_cutoff ?? null), item: row ? view(row) : null,
      notificationStatus: row?.notification_json ? await notificationStatus(env, row) : null };
  }
  return mutate(env, actor, operation, input);
}
