# Private Mux review queue — implementation and rollout handoff

Branch: `codex/mux-review-queue`, based on GitHub `main` at `ae9d020`.
The feature was isolated from the PWA checkout; both are now included in the combined release branch. No merge, production
migration, deployment, live notification, backfill, subscription change or Dot
automation change is part of this implementation. The queue starts empty/disabled.

## Ownership and forward-only boundary

Dot retains the existing `mux.asset.ready` subscription and owns its review rules,
Deck inspection, notification recipients/content and schedule. TG only stores
queue state. There is no queue cron, autonomous matching, card/asset/client/comment
mutation, public endpoint or queue UI. The existing OAuth consent text discloses
the new optional permission. The scheduled event/push workers are unchanged.

**Future events only; no catch-up notifications.** After release approval Dot must
choose a fresh cutoff at activation, not the beginning of development. The original
ready timestamp must be at/after that cutoff; a newly delivered old event is still
rejected. No historical library scan or import is allowed. Listings, claims and
lease-bound writes also enforce the cutoff, even for a mistakenly imported old row.
The first cutoff must be at/after server time and is immutable after configuration.
An identical configure retry is safe even after its cutoff has passed.

This does not suppress pre-existing Dot tasks or already queued push jobs. Before
cutover, Dot must stop/gate its old per-video reminder path against this same
cutoff so those tasks cannot send old alerts. Those live changes require approval
and are deliberately not performed here. Do not flush/replay any old outbox as
part of rollout. If old work cannot be gated, do not enable the new workflow yet.

## Storage and release targets

Both Pages (`trantergrey-site-git`) and the personal MCP Worker
(`trantergrey-deck-mcp-trial`, despite its historical name) use existing
`TG_DATA` / `trantergrey-site-data` (`a7a66fec-71a4-464a-9c14-104d2e820c17`).
OAuth renewal/revocation stays in the separate `MCP_AUTH` database. No OAuth
database migration is required. Pages preview configuration currently references
production resources; a preview URL is not an isolated fixture. Do not push this
branch into an automatic deployment workflow without first checking its triggers.

The only new migration is [0074_mux_review_queue.sql](../migrations/0074_mux_review_queue.sql):

- `mux_review_policy`: one disabled policy with an explicit activation cutoff.
- `mux_review_queue`: `asset_id` is a case-sensitive primary key. The first event,
  original ready/due times and randomly generated notification UUID are retained.
  A check constraint enforces `due_at=ready_at+86400000` milliseconds.
- `mux_review_claims`: durable claim request receipts, expiring leases and tokens.
- `mux_review_requests`: immutable mutation receipts for interrupted responses.
- `mux_review_audit`: atomic actor/action/request audit without tokens or bodies.

All changes are additive. No existing business table or notification writer is
altered. Completed IDs, frozen notification arguments and retry receipts have no
automatic expiration or cleanup, preserving deduplication and ambiguous retries.
The migration has no backfill or triggers on existing tables.

## Authorization and contracts

Eight new conversation tools bring primary discovery to **55 tools** (51
conversation tools plus four widget tools). All require explicit OAuth
`tg:personal mux-review:manage` consent. Existing tokens, refresh tokens, pending
grants, generic website sessions and the legacy full-scope API token do not gain
queue rights. Queue consent does not grant `notifications:send`.

For scoped REST integrations, the separate scopes are `mux-review:read`,
`mux-review:write`, and `mux-review:configure`. Shared server commands check their
scope even when invoked without HTTP. The MCP permission maps only to these
three queue scopes. Private REST adapters and MCP use the same commands.

| Tool | Required arguments; optional/defaults | API scope |
| --- | --- | --- |
| `configure_mux_review_queue` | `activationCutoff`, UUID `requestId` | configure |
| `get_mux_review_queue` | optional exact `assetId`; omit for policy | read |
| `enqueue_mux_review` | exact `assetId`, `eventId`, `readyAt`, `dueAt` | write |
| `list_due_mux_reviews` | `limit` 1–100 (30), optional `cursor` | read |
| `claim_mux_review` | `assetId`, UUID `requestId`; `leaseSeconds` 30–900 (300) | write |
| `freeze_mux_review_notification` | `assetId`, `claimToken`, UUID operation `requestId`, `notification` | write |
| `retry_mux_review` | `assetId`, `claimToken`, UUID operation `requestId`, `retryAt`, bounded `reason` | write |
| `complete_mux_review` | `assetId`, `claimToken`, UUID operation `requestId`, `outcome` | write |

The full scope names have the `mux-review:` prefix. Exact JSON schemas,
descriptions, annotations and permissions are exported in
[mux-review-queue-tools.json](mux-review-queue-tools.json). Regenerate with
`node scripts/export-mux-review-schemas.mjs`; the real MCP SDK discovery test
compares every queue input schema against that handoff file. Inputs reject
unknown fields. Asset IDs are exact alphanumeric values, never title matches.
Dates are ISO timestamps with explicit zones, normalized to integer milliseconds.

Private HTTP parity: `GET /api/internal/v1/mux-review-queue` reads policy, with
optional `assetId` for an exact record. `GET ...?mode=due&limit=30&cursor=...`
pages due work. `POST` adds `action: configure|enqueue|claim|freeze|retry|complete`
to the corresponding tool arguments. Responses use the existing `{data: ...}`
and `{error:{code,message}}` contracts, private/no-store caching, authenticated
rate limits, same-origin session checks and privacy-safe Connection health.
Queue-specific failures use static operation labels; no unrelated monitoring
behavior is changed. There is intentionally no website UI or unauthenticated
adapter for this internal automation state.

## Due work, claims and retries

Dot supplies `dueAt=readyAt+24 hours`. Enqueueing the same exact asset returns its
original record, even when another event ID/time is supplied or it is completed;
it never moves the original due time or reopens completion. New pre-cutoff events
are rejected. Claim eligibility checks the original due time and retry time
inside the SQL write using the server database clock. No early claim is possible.

Due pages use `(nextAttemptAt,assetId)` keyset pagination and a fixed `asOf` carried
in the cursor. Follow `nextCursor` until null; later-due/expired work is picked up
by the next polling pass. `total` counts currently eligible records at each read,
including ones on earlier pages; concurrent claims can change it. A page is not a
reservation or a transaction snapshot. Cursors are bound to the sender identity.
Items frozen for another sender are excluded from that sender's due listing.

Atomic claims have one winner. Repeat the same claim `requestId` and lease length
after a lost response to recover the existing token while its lease is active.
Expiry requires a **new** claim request ID and returns a new claim token; it does
not extend or renew an old claim implicitly. Stale tokens cannot freeze, retry or
complete. Choose a lease long enough for the review (maximum 15 minutes); there
is no heartbeat/extension tool. An expired run must stop sending and reclaim.

Freeze, retry and complete each require their own UUID request ID. An identical
already-committed retry returns its original receipt without writing, even after
the lease has ended. Reusing that request ID with changed arguments conflicts.
A fresh stale-worker mutation is rejected. Retry reasons are `interrupted`,
`send_ambiguous`, `dependency_unavailable`, or `review_failed`; raw exception text
and business content are not accepted as diagnostic reasons. Dot selects
`retryAt`, no earlier than server time and the original due time.

## Safe notification handoff

The queue cannot send a notification. Dot must decide whether to send, resolve
exact recipients using its existing notification permission, then freeze
`notification:{recipients,title,body,href}` under a live claim. Freeze validates
the existing notification schema, directory recipients and internal `/app` link.
The server returns full `send_team_notification` arguments with the asset's one
stable notification UUID. Sender, recipient set and payload are immutable.

The existing send command is safe to retry with **the same sender identity,
UUID and identical arguments**: its request ledger, inbox inserts and push-job
inserts commit atomically; conflicting arguments are rejected. Fixture tests
simulate losing the response after that transaction commits and verify that a
second send creates neither a second inbox entry nor a second push job. The
notification writer itself is unchanged. Do not substitute a new UUID after a
timeout. OAuth refresh/reconnect for the same identity preserves this boundary.

The notification ledger is keyed by actor as well as UUID. Therefore a frozen
item can only be resumed by its original actor; another teammate identity cannot
claim it and accidentally send a duplicate under a different ledger namespace.
Changing/revoking that identity, deleting a recipient after freeze, or changing
already frozen content requires manual resolution before further sending. There
is intentionally no force-takeover/reset tool. Concurrent automation runs must
respect leases; a stale run can still call an independently granted notification
tool, but using the frozen UUID/arguments remains idempotent. TG does not police
Dot's separate sending rule or decide recipients.

`complete_mux_review(outcome="no_notification")` is allowed only before a plan is
frozen. `outcome="notification_saved"` requires the actual existing inbox ledger
to contain the frozen sender/UUID/arguments and all intended recipient rows;
Dot cannot assert delivery by supplying its own success flag. Receipt fields
separate `inboxSaved` from per-recipient `pushQueued`, `pushAccepted`, `pushFailed`
and `pushSkipped` current job counts. `deviceDelivery` remains `unknown`.
Accepted push is not proof of a device displaying/reading it; provider retries
are not an exactly-once device delivery guarantee. Completion stores a receipt
snapshot; `get_mux_review_queue` also reads current inbox/job status.

## Sample responses (synthetic; never executed against live data)

Configuration:

```json
{"activationCutoff":"2026-12-18T15:00:00.000Z","enabled":true,"immutable":true}
```

An empty due pass:

```json
{"items":[],"asOf":"2026-12-19T14:59:00.000Z","total":0,"nextCursor":null}
```

An enqueued item (the same shape is used by get, due pages and claim):

```json
{
  "created": true,
  "item": {
    "assetId": "ExampleMuxAssetA", "eventId": "example-ready-event",
    "readyAt": "2026-12-18T15:01:00.000Z", "dueAt": "2026-12-19T15:01:00.000Z",
    "nextAttemptAt": "2026-12-19T15:01:00.000Z", "state": "pending", "attempts": 0,
    "leaseUntil": null, "retryReason": null,
    "notificationRequestId": "11111111-1111-4111-8111-111111111111",
    "notificationSender": null, "notificationArguments": null,
    "completedAt": null, "outcome": null, "completionReceipt": null,
    "createdAt": "2026-12-18T15:01:01.000Z", "updatedAt": "2026-12-18T15:01:01.000Z"
  }
}
```

Claim additionally returns `claimToken` and `leaseUntil`, with its item in
`claimed` state and incremented `attempts`. Reads/pages never disclose a token.
An immutable frozen plan response is directly reusable as a separate send call:

```json
{
  "assetId": "ExampleMuxAssetA", "operation": "freeze",
  "requestId": "22222222-2222-4222-8222-222222222222",
  "notificationSender": "integration:chatgpt-personal-mcp",
  "notificationArguments": {
    "requestId": "11111111-1111-4111-8111-111111111111",
    "recipients": ["fixture@trantergrey.com"],
    "title": "Example review", "body": "Example only", "href": "/app/mux"
  }
}
```

Retry preserves the notification UUID:

```json
{"assetId":"ExampleMuxAssetA","operation":"retry","requestId":"33333333-3333-4333-8333-333333333333","nextAttemptAt":"2026-12-19T15:11:00.000Z","notificationRequestId":"11111111-1111-4111-8111-111111111111"}
```

Completion without a notification:

```json
{"assetId":"ExampleMuxAssetA","operation":"complete","requestId":"44444444-4444-4444-8444-444444444444","completed":true,"outcome":"no_notification","notificationReceipt":null}
```

Notification completion uses the same envelope, `outcome:"notification_saved"`,
and a server-derived receipt such as:

```json
{"requestId":"11111111-1111-4111-8111-111111111111","inboxSaved":true,"notifications":[{"recipient":"fixture@trantergrey.com","pushQueued":1,"pushAccepted":0,"pushFailed":0,"pushSkipped":0}],"observedAt":"2026-12-19T15:02:00.000Z","deviceDelivery":"unknown","note":"Current inbox/job state. Push acceptance is not device delivery or reading."}
```

MCP errors set `isError:true` and `structuredContent.error`, e.g.
`{code:"stale_claim",message:"Claim expired or belongs to another run. Reclaim due work with a fresh requestId."}`.
Insufficient consent additionally returns the standard `mcp/www_authenticate`
challenge. Unexpected errors are redacted and recorded in Connection health.

## Validation

- `node scripts/test-mux-review-queue.mjs`: 13 passing tests, including a real
  workerd/D1 fixture. Duplicate/concurrent events and claims, millisecond due
  boundaries, lease expiry/stale writes, atomic audit rollback, lost responses,
  immutable plans, ambiguous send retries, 237-item pagination, scope/revocation,
  pre-cutoff rejection and no catch-up work. Outbound network is blocked; any
  notification records exist only in disposable in-memory fixture databases.
- `node scripts/test-deck-mcp.mjs`: 73 pass, one existing optional browser test
  skipped. Includes real SDK discovery/queue consent, unchanged legacy renewal,
  independent sending permission, tool metadata and existing OAuth/events/tools.
- `npx tsc --noEmit`: passes.
- `npx wrangler deploy --dry-run --config workers/deck-mcp/wrangler.jsonc`:
  local Worker package validated, nothing uploaded.
- `npm run check:cloudflare-release`: passes (local Pages build and release checks). The isolated checkout reuses the repository's existing pinned
  meeting-client assets; no unrelated dependency upgrade is needed.

## Approval-gated rollout checklist

1. Review this branch, migration and scope expansion. Obtain explicit approval
   before merging, applying production SQL, publishing a branch that triggers
   auto-deploy, or deploying either service. Rebase against current main first
   if other live changes land; preserve the separate PWA work.
2. Back up TG_DATA. Apply **only** `0074_mux_review_queue.sql` to the confirmed
   TG_DATA binding, not the historical migration directory. Confirm the policy
   is disabled and queue/audit/claim/request tables are empty. No backfill.
3. Release Pages for the private API and the standalone personal MCP Worker for
   tools; neither deploys the other. OAuth DB, cron expressions, webhook listener
   and event subscriptions need no migration or automatic reconfiguration.
4. Run `node scripts/check-deck-mcp-live.mjs` as the existing read-only post-release
   OAuth/renewal/revocation smoke check. Do not test sends on real teammates.
5. Refresh TG plugin tool metadata at ChatGPT Plugins → Manage → TG → Refresh
   tools; reconnect with explicit `mux-review:manage` consent and start a new
   chat/session if cached tools persist. Keep `notifications:send` separate and
   granted only for the already-approved Dot notification rule. Verify all eight
   tools/schema hashes and `get_mux_review_queue({})` in Dot before enabling it.
6. With approval, stop/gate the old per-video reminders. Choose a fresh near-future
   activation cutoff, call configure once, and verify it by get. Late events with
   an older original ready time must be ignored, not rescheduled from receipt time.
7. Switch the existing listener to enqueue future assets with original event ID,
   ready time and ready+24h due time. Keep the existing subscription; do not scan
   old assets or replay old events. A duplicate event is an enqueue no-op.
8. Set up **one** unattended due-work check in Dot (Dot chooses its cadence).
   Page all due work, atomically claim each item, perform Dot's Deck checks,
   freeze/send only if Dot's configured rule calls for it, then complete or set
   an explicit retry. Do not create a scheduled task per video.
9. Verify first future events remain unclaimable before their due times and that
   duplicate enqueues retain UUID/due time. Check Connection health and current
   inbox/push receipts without claiming device delivery. Do not generate a real
   alert merely to smoke-test rollout.

## Rollback plan

Stop Dot's new enqueue/poll/send path first. Roll back the Worker and Pages code
to their recorded pre-release versions after approval. **Retain all five queue
tables and their rows**, including completed IDs and frozen UUIDs/arguments;
additive tables do not affect older code. A code rollback does not roll back D1
data, inbox entries or external notifications. Do not delete notification ledgers,
drop queue tables, reset the cutoff or re-enable historical per-video reminders
as an automatic rollback. Revoke the new queue grant if necessary while preserving
other identities' grants. Resuming later uses retained state and the original
cutoff; it never backfills pre-cutoff assets. Dropping tables or resetting a
frozen send identity requires a separate reviewed recovery plan and backup.
