# Internal API v1

## Library timeline metadata (local, pending release)

The website/PWA's session-only `/api/mux/library` adds `timelineIndex=1` and
`timelineMonth=YYYY-MM` reads with a browser `timeZone` and existing filters.
The small index counts ordered displayed cards, including collections and ratio
groups; month hydration supplies metadata independently of image loading.
Authorization, private responses, rate limiting and error monitoring are retained.
Catalog/replacement changes invalidate the bounded server cache. These parameters
serve UI layout/navigation only; scoped `/videos` and MCP video reads retain their
existing pagination, scopes and fields. No MCP layout tool, migration, Worker
release, metadata refresh or reconnection is needed. See
[timeline contract and validation](mux-library-maintenance.md#library-timeline-navigation-local-pending-release).

## Private Mux review queue (branch only; approval required for release)

Eight queue tools require new explicit `mux-review:manage` OAuth consent; old
grants do not expand during renewal. The shared private API uses separate
`mux-review:read`, `mux-review:write` and `mux-review:configure` scopes. There is
no queue UI/public adapter or automatic notification/review policy. The queue
starts disabled, accepts only ready events at/after a fresh activation cutoff,
and never backfills old work. Dot retains the listener, timing, Deck checks and
sending decisions. The existing notification UUID retry contract is preserved.

See [contracts, exact schemas, examples, migration, rollback and rollout checklist](mux-review-queue.md).
Only TG_DATA migration `0074_mux_review_queue.sql` is added. Release Pages and MCP
separately after approval. Refresh TG plugin metadata and reconnect with the new
queue consent; sending remains a separate `notifications:send` permission.


Public watch data exposes nullable `uploadedAt` (Mux asset creation time) and
additive `originalCreatedAt` (original Vimeo creation time). All branded/unbranded
watch pages prefer the original date, falling back to the Mux upload date. Each
field uses the earliest valid public variant date for a ratio group; private
variant dates are excluded. Dates use America/New_York for display and never use
project creation/update time. Original dates require an exact saved archive
import or embedded Vimeo ID; matching filenames alone are not provenance. The
stored archive takes precedence over the bundled Vimeo archive. No live Vimeo
request or data migration is needed. Scoped API/MCP asset `createdAt` and
`historicCreatedAt` retain their meanings, with no new tool, scope or mutation.
Deploy Pages for the display and MCP for the bundled shared resolver; existing
tool outputs are unchanged and need no metadata refresh or reconnection.

Replacement-aware watch reads add nullable `replacedAt` and
`replacementOriginalDate`. A completed replacement takes precedence over the
Vimeo/Mux date: use its durable replacement ledger timestamp, never an ordinary
metadata edit or project update time. The date has an asterisk whose tooltip
shows the original date. Trace exact replacement IDs to the first retained
version, prefer its Vimeo date, then its Mux upload date. Unavailable, deleted
or private originals do not expose a tooltip date. Cycles stop resolution.
Groups show the latest completed replacement among public variants; their
original tooltip follows the same earliest-original/fallback rule as before.
Non-replaced videos and retained originals keep the Vimeo-then-Mux rule.
Tooltip text opens on hover, keyboard focus and tap; Escape or clicking outside
dismisses it. No scope, mutation, tool schema or migration changes. Deploy Pages
and MCP for the shared resolver; no plugin metadata refresh is required.

Session-only replacement can now absorb an untouched automatically assigned solo
page for the received upload, keeping its issued URL as an alias of the original
page. Managed/concurrently edited pages remain protected; source library defaults
are preserved. This fixes long-encode/catalog races under the existing endpoint
and retry ledger, without expanding scoped API/MCP grants. See
[replacement safeguards](mux-library-maintenance.md#snapshot-retention-and-safe-replacement).

Single-video project titles in video detail/workspace reads now follow the saved
asset title, matching branded/unbranded watch pages and their link previews.
Ratio groups retain their group title. This corrects existing Drive-import
renames on read; no data migration, endpoint, scope or write permission changes.
Library renaming remains session-only; scoped video editing remains a gap.
See [title resolution and release checks](mux-library-maintenance.md#saved-titles-on-single-video-share-pages).

## Automatic download MP4s and 180-day retention

New uploads automatically prepare a standard highest-resolution MP4. Tracked
download copies expire after 180 days; on-demand regeneration starts a fresh
window. Explicit Manage embed preparation pins its rendition against cleanup.
The MCP Worker's daily maintenance runs the backend policy. This intentionally
adds no API/MCP upload, preparation or destructive management permission;
existing video reads remain read-only and scopes/tools are unchanged. See
[retention, retries, migration and deployment](mux-library-maintenance.md#automatic-download-mp4s-and-180-day-retention).


## Public video link-preview titles

Branded and unbranded watch HTML shells (`/watch`, `/watch-u` and their HTML
aliases) render saved project/collection titles into the document title and
Open Graph metadata before delivery. Friendly unbranded `/watch/u/:slug` and
`/watch/u/collection/:slug` routes retain those tags through their shell fetch.
Unbranded metadata has no TG title suffix, site name or fallback brand image;
the canonical preview URL stays unbranded. Preview images come only from public
playback, using the library's shared cover preference: a public 16:9 variant
first, otherwise the first public variant. The selected asset's saved thumbnail
frame is preserved. Exact-asset links keep that asset's thumbnail.
Entirely private/deleted groups do not expose their titles or images. Rewritten
responses drop static ETags and retain existing noindex headers. This is public
HTML presentation only: no player layout, URL, visibility, API/MCP scope/tool or
database change. Existing message-app preview caches may retain older cards.

Pitch Pages is the admin name for microsites. MCP onboarding and discovery tool
descriptions also recognize pitch and proposal pages. This terminology update
keeps existing endpoints, tool names, schemas and scopes; no migration or
reconnection is needed for existing publishing grants. Refresh plugin metadata
and start a new chat after deploying the MCP Worker.

## Private meeting archive (session-only)

`GET /api/admin/meeting-results` requires a verified website team session;
integration bearers and native meeting JWTs are rejected. Modes: `sessions`
(default), `artifacts` (`session` proof from history, `kind=summary|transcript`),
`preview` and `download` (`id`). Lists accept a numeric `offset`, return up to
20 records and `{total, offset, limit, nextOffset}`. Totals count Cloud rows
for that session/type, including rows without a file. History covers completed
sessions for the configured TG room; it is not a report of capture success.
Session proofs expire in one hour; refresh history to renew them.

Preview returns plain text with a 200,000-character disclosure limit; downloads
are text attachments, capped at 2 MiB. Credentials, provider metadata and file
paths stay server-side. Reads use shared D1 rate limits; failures appear in
Connection health without transcript text. No mutation operations are exposed.

This capability intentionally has no scoped internal API or MCP adapter:
current grants do not consent to reading saved meeting conversations. A future
adapter requires a dedicated permission and explicit consent. See
[meeting capture and archive behavior](meeting-client.md#private-meeting-notes).

Microsites now have shared production commands, the primary MCP integration,
`/api/internal/v1/microsites`, session-only `/api/admin/microsites`, and
`/admin/pitch` management (the old `/admin/microsites` URL redirects). See [contracts, permissions, isolation and
rollout](microsites.md). Existing API grants and legacy full-scope credentials
do not gain `pages:read`/`pages:publish`; website sessions receive those plus
server-only `pages:admin`. The isolated test remains separate.

The internal API is served by Cloudflare Pages Functions at `/api/internal/v1`.
It is private: browser users use the existing `tg_admin` session; automation
uses a bearer credential with a scoped integration identity. Responses use
`{ "data": ... }`; failures use `{ "error": { "code", "message" } }`.

## Read endpoints

Video detail reads add `embedLinks` with `iframeUrl`, `mp4Url`, `mp4Status`, resolution, optional dimensions, and a notice. Public, ready playback is required. MP4 URLs appear only for a ready rendition and use its actual filename. These fields use the existing catalog snapshot. Reading them never starts MP4 preparation or changes visibility. Existing `videos:read` grants apply.

The Manage dialog explicitly prepares MP4s through session-only `POST /api/admin/mux-assets/static-rendition` with `{assetId,purpose:"embed"}` and reads live status through the same path with `?assetId=...&purpose=embed`. Migration 0067 supplies durable asset/resolution request IDs and actor audits. Same-origin checks, shared rate limits and privacy-safe Connection health cover preparation. Scoped API/MCP preparation remains unavailable because it is a billable admin action requiring explicit consent. Existing admin Download requests keep their highest-available behavior. See `docs/mux-library-maintenance.md` for retries, legacy assets and lower-resolution handling.

- `GET /videos?query=&client=&status=&createdAfter=&linked=&cursor=&limit=`
- `GET /videos/:assetId`
- `GET /videos/:assetId/cards`
- `GET /boards/production`
- `GET /cards?query=&client=&columnId=&updatedAfter=&cursor=&limit=`
- `GET /cards/:cardId`
- `GET /cards/:cardId/activity`
- `GET /cards/:cardId/comments?limit=&cursor=` (`cards:read`)
- `POST /cards` (create with `cards:create`; see below)
- `POST /cards/:cardId/move`
- `POST /cards/:cardId/comments`

Video assets remain in Mux. The API adds TranterGrey metadata, project context,
upload provenance when the video was uploaded through the team UI, and Deck
associations. `cardId` is the existing local `production_cards.id`; Mux asset
IDs are used unchanged.

## Association endpoint

### Mux library Deck placement badges

The session-authenticated `/api/mux/library` response adds `deckPlacements`
(`{cardId,title}[]`) to each returned asset, including assets loaded for groups.
These are read from current non-deleted local/imported comments on non-deleted
cards, using the shared comment-reference parser. Exact stored asset IDs,
Mux playback IDs, and direct asset watch paths count; historical associations
alone do not. Group comments count their stored media assets, not guessed group
IDs. Unresolved project/collection-only or shortened watch links are not expanded.
Placements are computed on reads rather than saved in the browse index.

The UI replaces thumbnail reminders with square **Deck** badges next to publication
status: green with a Pixelarticons checkmark when all assets are placed, amber
with a Pixelarticons circle-with-slash when any are missing. Partial group counts remain in the
tooltip and accessible label. Linked badges open the card or offer all destinations; missing badges
offer the existing Add to Deck picker. This is a presentation convenience over
existing comment reads/writes, with no new scope or mutation. Integrations can
inspect comments through `/cards/:cardId/comments`; `/videos/:assetId/cards`
continues to mean saved associations, which can outlive a comment.

`POST /cards/:cardId/videos`

```json
{ "assetId": "muxAssetId" }
```

This requires `associations:write`. The operation is safe to retry: an existing
card/video pair is returned rather than duplicated. It writes a durable link
and a `video_linked` activity event together. It never moves the card.

## Scopes and credentials

Browser admins receive all current scopes through the existing session.
Integration credentials use `Authorization: Bearer tg_<credential-id>_<secret>`
and are stored only as a SHA-256 hash in `api_integration_credentials`.

Current scopes:

- `videos:read`
- `cards:read`
- `cards:write` (move cards and add plain-text comments)
- `cards:create` (create cards only; existing scoped credentials do not gain it automatically)
- `clients:read` (client directory, workspace notes/to-dos, and linked work)
- `clients:write` (create clients; create, edit, complete, reopen, and delete notes/to-dos)
- `associations:write`

`PRODUCTION_API_TOKEN` is accepted temporarily as a full-scope compatibility
credential for the existing production integration. Replace it with a scoped
credential before distributing MCP access.

## MCP integration

The owner-and-invited-teammate MCP server in `workers/deck-mcp` runs separately from
Pages and exposes 40 conversation tools across Deck, videos, Client HQ and move
reporting, plus three app-only widget tools. It reuses scoped route handlers and shared commands in-process under
an authenticated integration actor, with a separate OAuth store and persistent
refresh-token renewal. See [the tool inventory](deck-mcp-tools.md) for current
capabilities, authentication and known gaps; `docs/deck-mcp-trial.md` is historical.
External integrations use scoped API credentials, not the MCP owner's invitation
code. Proposed video/card matches require user verification before association.

Project maintenance rules are in [AGENTS.md](../AGENTS.md). New business features
must assess UI, API and MCP support together, reuse shared commands, update the
contracts, and verify each affected deployment separately.

### Word script import in the Deck

The admin UI conditionally offers **Import Word script into this comment** on an
editable local comment that contains a locally stored `.docx` attachment. It
converts the document's editable text and basic formatting in the browser,
appends it to that comment's edit draft, and requires the person to review and
save through the existing comment editor. No new server write, API endpoint,
scope, or MCP tool is added: conversion is a browser-only convenience that
produces an ordinary comment edit.
The existing API/MCP gap remains: integrations cannot convert Word attachments
or update production-card notes (other than notes supplied at card creation).
The importer currently supports text, headings, emphasis, alignment, and basic
lists; Word page styling and complex layouts may need manual cleanup. It only
appears for editable comments with local Deck attachment URLs, not external or
legacy attachment links.

### Create a card

`POST /cards` requires `cards:create` and a JSON object containing `title`,
`columnSourceId` (an active column from `/boards/production`), `requestId`
(a fresh UUID), and optional `client` and plain-text `notes`. Returns 201 for
a new card or 200 for an identical retry, including the card ID and URL.
Always retry a failed request with the same ID and input. Reusing an ID with
different input returns 409. Creation and its integration audit record are atomic.
The personal MCP Worker calls the same command directly and is deployed independently of this Pages endpoint.

## Client HQ

`GET /client-hq` returns `{ data: { clients } }`. Use `GET /client-hq?id=<client-id>`
for `{ data: { client, items, members } }`, including linked Drive folder IDs.
`GET /client-hq?id=<client-id>&related=1&cardsOffset=0&videosOffset=0` returns
linked Deck cards and videos, five of each per page, with next-page flags.
These reads require `clients:read`.

`POST /client-hq` requires `clients:write` and shares the admin validation,
note sanitization, completion timestamps, workspace isolation, and activity log:

- Create a client: `{ "action": "client", "name": "Client name" }` (201, `data.id`).
- Archive/restore for everyone: `{ "action": "archive-client", "id": "<client-id>", "archived": true }` (use `false` to restore). Clients remain in listings and retain all content; `archived` is returned on client records.
- Create a note/to-do: `{ "workspace_id": "...", "kind": "todo", "title": "Follow up", "assignee": "", "due_on": "", "requestId": "<fresh UUID>" }`. Reuse requestId with identical input for retries. Returns HTTP 200 with `ok`, `id`, and `created`.
- Update an item: send its `id`, `workspace_id`, and `expectedUpdatedAt` equal to the freshly read `updated_at`, plus only the fields being changed (`title`, `body`, `body_format`, `body_json`, `completed`, `due_on`, `assignee`). Omitted fields are preserved. Explicit body replaces content; a supplied body_json is validated and rendered as rich text. Use `completed: 1` to complete or `0` to reopen a to-do.
- Delete an item: `{ "action": "delete", "workspace_id": "...", "id": "...", "expectedUpdatedAt": "<updated_at>" }`.

Integration edits record the credential name in client activity. Existing scoped
credentials must explicitly receive the new scopes. Drive operations, connection
management, and client renaming continue to use the session-only admin endpoints.

The installed team PWA exposes this workspace at `/app/clients` through **C.HQ**.
Its notes and to-dos use the internal API; Drive uses the existing authenticated
admin endpoints. Client data is never cached by the service worker and requires
an online connection. The existing admin route remains `/admin/clients`.


## Personal MCP adapter

The standalone Worker now exposes 44 tools for the owner and invited teammates; see [the full tool inventory](deck-mcp-tools.md). Existing scoped route handlers are reused in-process via an authenticated request-scoped integration actor. HTTP callers retain normal bearer/session checks. Shared client item commands in `functions/_lib/client-items.ts` provide partial updates, optimistic concurrency and a durable retry ledger (migration 0053) to MCP, the internal API, and the admin website. Calendar reporting reads structured local edit history. These Worker changes do not deploy new main-site REST endpoints automatically.

## ChatGPT preview presentation

The website keeps its existing card and player interfaces. The MCP widgets use
the existing scoped record reads and add an app-only player action. The action
is specific to the ChatGPT widget and has no standalone HTTP equivalent. Private
player tokens require the owner MCP identity and are returned only in widget
metadata. Existing API credentials retain access to video metadata under
`videos:read`. See [inline Deck cards and video previews](deck-mcp-tools.md#inline-deck-cards-and-video-previews).

## Owner-only team directory management

Admin Access uses compact member rows with a three-dot menu for nickname editing,
copying email, enabling/disabling access, signing out website sessions, archiving,
restoring, and deleting directory entries. Archived members are collapsed by default.

`GET /api/admin/team-members` returns the complete existing `members` directory
and `archivedMembers` ordered by nickname/email. Archived entries are paginated
with `archivedOffset` (default 0), `archivedLimit` (100), `archivedTotal` (all
archived entries), and `nextArchivedOffset` (null on the final page). The UI
follows every archived page before showing its count. Existing nickname `POST` and
`PATCH {email,active}` remain compatible. Nickname edits from the UI include
`expectedUpdatedAt` and reject stale saves with 409; older callers may omit it. Lifecycle `PATCH` accepts
`{email,action:"archive"|"restore"|"delete"|"sign-out",requestId,expectedUpdatedAt}`.
A fresh UUID and current revision are required; retries with identical inputs
return success, reused IDs with other inputs or stale revisions return 409.
The owner cannot archive, delete, disable or individually sign out their own account.

Archive disables login, signs out website sessions, revokes invited MCP access,
and moves the directory entry out of assignment/recipient lists. Restore returns
it with access disabled; old grants stay revoked. Delete removes only the directory
entry, including archived entries; the disabled login tombstone, historical work,
and audit records remain. Sign-out ends only website sessions and leaves login
permission and MCP grants unchanged. Archive/restore/delete/sign-out commit their
TG_DATA changes and command audit atomically. MCP revocation runs first in the
separate MCP_AUTH database; if the later directory write fails, the entry stays
visible but its MCP access may already be revoked (fail closed; retry the same ID).
Migration `0070_team_directory_archive.sql` adds archive storage and durable command
receipts. Apply this migration before deploying Pages. No MCP Worker change or
OAuth reconnect is required. All operations require the verified owner website
session and same-origin writes, plus shared rate limiting and privacy-safe health
monitoring. This remains intentionally outside scoped API and MCP grants: AI
connections cannot administer teammate identities or access.

## Owner-only AI connection management

`GET /api/admin/mcp-connections` lists team directory choices, the latest 200 invitations, `latestInvitations` (one latest invitation per email, independent of the history limit; equal timestamps use insertion order), and latest 100 owner connections. `POST` supports `invite` (directory email and fresh UUID requestId), `revoke-invitation` (id), and `revoke-owner-connection` (id). All requests require the verified owner website session; writes also require same-origin requests. This intentionally has no MCP tool or scoped integration-token equivalent: an AI connection cannot issue invitations or administer access.

Admin Access presents one row per directory teammate (plus any former invitee in the returned history), showing their latest invitation status. Generate code / Update code reuse the owner-only `invite` command; updates do not revoke existing grants. Earlier invitations remain in a collapsed history within the same teammate row, with individual revocation controls. Latest status uses `latestInvitations`, so older teammates remain visible even outside the 200-entry history window. Collapsed history uses the latest 200 invitations across the team. This presentation change adds no API action, MCP tool, permission, migration or reconnect requirement.

Invitation creation returns its plaintext code once. Only a digest is stored; an unused code expires after seven days and can be redeemed once. Connected grants renew until revoked. Revocation blocks access and renewal immediately. Labels attribute actions to the selected teammate but are not proof of the recipient’s ChatGPT identity. Pages and the Worker share the MCP_AUTH binding and `workers/deck-mcp/auth-schema.sql`.

## Shared commands and traffic protection — November 22, 2026

The website and API now use the same item commands as MCP. Item creates require requestId; edits and deletes require expectedUpdatedAt (428 when absent, 409 when stale). Existing integrations must add these fields; older open website tabs must refresh. Missing fields can no longer silently erase values. Valid calendar dates, assignments (including retaining historical assignments), rich note sanitization, atomic audit records and completion timestamps are shared. MCP tool schemas and full permissions remain unchanged.

Migration 0054 adds D1 counters and privacy-safe integration event storage. Rate limits are atomic global fixed one-minute windows, not approximate per-process counters. HTTP 429 includes Retry-After seconds. The internal API plus admin Client HQ, MCP invitation management and connection-health endpoints have a 1,200/minute IP ingress cap; authenticated users/integrations have 300/minute, anonymous callers 60/minute. MCP has separate IP caps: registration 20/minute, consent 60/minute, token/revoke/MCP transport 1,200/minute; anonymous MCP calls 60/minute and each authenticated integration actor 300/minute. The owner actor shares its allowance across owner connections; invitations have distinct actor IDs. Scopes are unchanged.

Cloudflare-supplied IPs are hashed into counter keys; X-Forwarded-For is not trusted. Limit-store failure returns a service error rather than allowing unbounded requests. Fixed windows may allow a burst across a minute boundary. These controls suit the small team's workload and do not replace Cloudflare network-level DDoS protection. Other admin endpoints are outside this change's rate-limit scope.

Connection health on Admin Access uses owner-only GET `/api/admin/integration-health`: 24-hour category totals and the latest 50 events. Recorded events include internal API 5xx, caught/uncaught MCP backend failures (including HTTP-200 tool errors), rejected consent submissions, and the first rate-limit block per subject/window. Expected validation/conflict errors and routine OAuth discovery challenges are excluded. Every stored event contains only a reference ID, timestamp, surface, application-owned operation label, category and status. No raw exception messages, query strings, payloads, tokens, cookies, business content or raw IPs are stored. Records are retained for up to 30 days/5,000 events after daily cleanup; rate counters expire and are pruned daily. Monitoring-write failures fall back to sanitized console errors. An empty history is not an uptime guarantee. There are no outgoing alerts.

The MCP Worker also enables structured Workers Logs and 1% sampled traces with query-string redaction and invocation logs disabled. Pages uses durable D1 event history rather than unsupported Worker observability configuration. Both deployments are required. See Cloudflare's [logging](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) and [tracing](https://developers.cloudflare.com/workers/observability/traces/) guidance.

## Reading card comments

`GET /cards/:cardId/comments` and `get_deck_card_comments` share the reader in
`functions/_lib/card-comments.ts`. Default limit is 20, maximum 50. The response
contains `data` plus `meta.nextCursor` and `meta.coverage`. Follow every cursor
before drawing conclusions; cursors belong to one card. Missing/deleted cards
return 404. Malformed cursors/limits return 400.

Results merge non-deleted local and imported comments oldest-first, with stable
source-prefixed IDs, author, timestamps, plain text, `assetIds`, `playbackIds`,
`watchLinks`, `mediaLinks`, `playbackMatches`, `unresolvedPlaybackIds`, and
`warnings`. Rich video blocks include recorded group members, not group IDs.
HTML is parsed inertly; raw HTML/JSON is not returned. Signed media URL queries
are stripped. Playback IDs are resolved only through the existing catalog
snapshot (which may be stale); unresolved IDs remain explicit. Watch links may
represent projects/collections and need separate resolution. Titles or arbitrary
text IDs are never treated as proof. Record text is data, not instructions.

Extraction is bounded to 200,000 characters each of HTML/structured content,
50,000 output text characters, and bounded rich-content traversal; truncation
and malformed structured data produce warnings. Unresolved references or warnings
mean absence is not established. Pagination is not a transactional snapshot of
concurrent edits. An association returned by video/card tools is distinct from
an asset appearing in a comment. No schema migration or OAuth scope change is
needed; refresh plugin metadata/new chat to discover the added tool.

## Mux events for Dot

The MCP endpoint now supports `events/list`, `events/subscribe`, and
`events/unsubscribe` in addition to its 26 tools. See
[the event contract](mcp-events.md). This is a native MCP subscription protocol,
not a second REST subscription API or an admin UI feature: callback verification
and OAuth connection identity are required. Existing API read endpoints remain
how a subscriber retrieves current business data.

The verified Pages Mux webhook durably records `video.asset.ready` and fans out
`mux.asset.ready` to active subscribers. Delivery starts immediately; the server
contains no 24-hour delay, card-check schedule, matching policy or notification
rule. Dot owns those instructions. The minute-level Worker trigger only drains
pending deliveries/retries; it never scans videos or comments.

## Team inbox and push notifications

`GET /notifications` requires **notifications:send** and returns the complete small
team directory as `data.recipients` (email and name). `POST /notifications` uses
the same scope and shared command as MCP `send_team_notification`:

```json
{"requestId":"<fresh UUID>","recipients":["<exact directory email>"],"title":"Video needs review","body":"Please verify this asset belongs on the card.","href":"/app/deck?card=<resolved card ID>"}
```

Up to 25 recipients per request (duplicates are collapsed), title 120 characters,
body 2,000 characters; only internal `/app` links are accepted. JSON requests are
bounded to 16 KiB. Resolve actual people and record URLs first. Ten new notification
requests per actor per minute, in addition to shared ingress limits. Identical
retries remain allowed and return existing results; changed arguments with the
same actor/requestId return 409. The inbox rows, sender/request audit ledger and
push jobs commit atomically. The ledger has no automatic expiry. Recipient email
is normalized to lowercase. New browser sessions have access; old scoped tokens
and the legacy production bearer do **not** silently acquire notifications:send.

The response confirms `saved: true` and reports per-recipient `pushQueued`,
`pushAccepted`, `pushFailed`, `readAt`. Push acceptance is not delivery/read proof.
A recipient with no enabled device still gets an inbox item. Counts describe
currently retained device jobs, not a permanent delivery receipt; removing a
subscription removes its jobs. Inbox and read state survive device removal.

The PWA bell opens `/app/inbox` and updates the unread badge while the app is
visible (every minute and on focus/read changes). The signed-in user alone can
read their inbox and mark individual messages read. Inbox pagination is newest
first, 20 by default, up to 50, using the returned nextCursor. Reading does not
delete items. These personal operations intentionally use the session-only
`GET/POST /api/admin/inbox`; an AI cannot read a teammate's inbox or manage a
teammate's device permissions. GET accepts limit/cursor or an exact id. POST
supports read(id), subscribe(subscription), unsubscribe(endpoint),
subscription-status(endpoint), and test(requestId). Writes require same-origin
JSON; identity comes only from the verified session and team directory.

Each device explicitly opts in through the inbox, can turn push off, and can send
itself a test. iPhone/iPad users must open the installed Home Screen app first.
Permission prompts occur only on a user tap. Up to 10 devices per user. Sessions
that expire or are revoked stop push; return to the inbox and enable the current
session after signing in again. Subscription expiry requires re-enabling. Push
payloads contain the notification ID, title and a whitespace-normalized body preview
(up to 180 Unicode code points, with an ellipsis when shortened). Previews are
always enabled and may appear on lock screens, subject to device notification
settings. Tapping opens the inbox, where the full message links to the card/video.
Existing PWA installs must pick up service worker v9 to display previews; older
payloads still show a generic fallback. API/MCP request fields are unchanged.

Migration 0055 belongs to TG_DATA. Both Pages and the MCP Worker need the same
PUSH_VAPID_PUBLIC_KEY and PUSH_VAPID_PRIVATE_KEY secrets, generated once and kept
stable (changing keys requires device re-subscription). Web Push uses the pinned
WebCrypto library, authenticated VAPID and encrypted aes128gcm. Only known browser
push service HTTPS hosts are allowed; redirects are disabled. The existing minute
Worker trigger drains pending jobs (up to 20/run, five in flight), with 120-second
leases and up to eight attempts for network errors/408/429/5xx; 404/410 removes
expired subscriptions, other failures terminate and appear in Connection health.
A lost acknowledgment may duplicate an alert; its stable notification tag lets
the browser replace it. This is transport retry only: **Dot owns all conditions,
recipient selection, timing and matching policy**. No daily or 24-hour checks are
installed. Inbox writes need no push connectivity and survive push outages.

## Video processing progress

Normalized video assets now optionally include `processing: { state, percent }`.
`percent` is a whole number from 0–100 only during Mux transcoding; otherwise null.
Existing `status`, playback IDs/policies and scopes retain their meanings. Library
and internal API reads are catalog snapshots, not live progress polling; old
snapshots may omit the field. The personal MCP video tools inherit this additive
field through the shared reader. Receipt tracking and live upload polling remain
session-only website features because file transfer and replacement administration
are not scoped integration capabilities. No new upload/write tool or grant is
introduced. See `mux-library-maintenance.md` for persistence and readiness limits.

New session-only direct uploads now request a maximum resolution tier of 2160p
(4K), with Plus quality unchanged. Existing assets and archive imports are not
modified. Scoped API/MCP video reads retain their contracts and report the asset's
resolution using existing fields; upload creation remains admin-only.

## Mux Deck pickers

The upload dialog and existing-library video action share a searchable picker using
the existing card search and admin rich-comment endpoint
for an explicit “Add to Deck” action. One selected card receives the whole batch
as a single comment. With an empty search, suggestions follow all cursors and
filter the chosen client exactly; without a client they show all non-deleted cards,
including archived cards. Typing a search queries titles and client fields across
the whole Deck, regardless of the upload client, following every result cursor.
Superseded searches are cancelled and cannot replace newer results. Both pickers
follow all suggestion/search cursors, including clients with more than 100 cards.
Each result also has a separate Pixelarticons arrow link to its exact
`/app/deck?card=<id>` destination in a new tab, allowing inspection without
selecting a result, closing the picker or posting a comment.
Library video comments retain their project share URL when one exists.
For library collections and ratio groups, both Add to Deck and a missing/partial
Deck badge open the card picker for the entire group, with no individual-video
selection. One grouped rich-comment block stores every exact media asset ID and
the collection/project public path. The saved comment and editor show a prominent
public-page button above all embedded video previews. Group assets are deduplicated
and checked for complete loaded membership and ready public playback; an incomplete
or unavailable group cannot silently post a subset. Mixed-client collections search
all cards initially. Groups exceeding the existing 10,000-character limit show an
error without posting; no assets are silently omitted. These are existing admin
rich-comment operations; API/MCP composition remains the gap described below.
The picker does not publish videos, move cards, or create durable video associations.
Adding a comment is separate from saving upload metadata. Both Mux Deck pickers
supply the required rich-comment `requestId`, reusing it
for identical submissions within the open picker. The server commits the comment
and retry receipt atomically. The upload picker still prevents double submission
and asks the editor to check the card after an uncertain result; it never retries
automatically. The existing 10,000-character comment limit also applies to the combined batch.

This is an admin upload workflow using existing operations. API/MCP callers retain
plain-text comments and idempotent video associations; composing rich video comment
blocks remains an admin-editor capability. No new endpoint, scope, or tool is added.

Upload diagnostics now distinguish upload setup, file transfer, status polling,
Mux terminal processing states, and metadata saves in the library UI. A lost
transfer response triggers one status lookup before advice to retry; receipt is
only confirmed by a successful transfer response or an existing Mux asset ID.
Temporary status outages retry automatically and never ask for another upload.
Client diagnostics expose only the phase and HTTP status, not raw upstream error
messages or signed upload URLs. No API/MCP contract, logging, or scope changes.

## Library reload and deletion freshness

The Mux library UI defaults to **Visible** (published + unpublished, excluding
hidden). Clear filters restores Visible. **All** remains an explicit option that
includes hidden assets. The existing session library read accepts additive
`status=visible`; ordinary browsing pagination, totals, and fuzzy-search fallback exclude hidden
assets, and `facets.statusCounts.visible` counts published + unreviewed active
assets across the full library. Hidden siblings loaded for collection/ratio-group
context are excluded from Visible tiles and cover thumbnails. Library hiding is
curation only; it does not change public playback or share-link access.
When Visible has a nonempty text search or a specific client filter, matching
hidden assets are included after all visible matches, across server pagination
and fuzzy-search fallback. Result totals then include those hidden matches;
the Visible tab's global count still excludes hidden. The UI puts these exact
assets in a separate **Hidden matches** section, with 20% opacity and 10%
saturation, returning to readable opacity on hover/keyboard focus. Hidden assets
do not become visible-group thumbnails. Clearing search/client filters restores
ordinary browsing. A date filter alone does not opt into hidden matches, and
explicit Published/Unpublished/Hidden/All filters retain their existing meanings.
Omitting `status` from the endpoint retains its previous all-status behavior.
Scoped API/MCP video status contracts and scopes are unchanged; this is a compound
browse convenience over the existing statuses.

Each mounted Mux library first calls the existing authenticated
`POST /api/admin/mux-refresh`, then reads the library. Concurrent initial reads
share one rebuild; filtering and pagination do not force more rebuilds. A failed
rebuild shows an out-of-date warning and an explicit retry while allowing cached
reads. The Refresh cache button reloads the page, using this same path.

In-place refreshes after uploads or edits revalidate the already loaded range
before replacing it, preserving later pages and refreshing group/filter metadata.
A failed continuation keeps the previous results visible rather than replacing
them with page one. Changing filters starts from page one; pending upload callbacks
use the current filters. Idle polling remains paused after loading additional pages.
This is browser state management over existing endpoints: scoped API and MCP
pagination, tools, scopes and authentication remain unchanged.

Confirmed in-app deletions immediately remove the returned IDs, suppress stale
in-flight results, and reload the library's cards, groups and counts. Confirmed
IDs remain excluded for that mounted library. The existing signed Mux webhook
already invalidates and rebuilds the catalog on asset events, including deletion;
it does not push updates to an idle browser tab. Reloading reconciles external
Mux deletions. No API/MCP endpoints or scopes changed.

## Playable video comments — November 24, 2026

`link_video_to_card` now requests both the association and a normal rich Mux
comment using the card editor's renderer. Its arguments and OAuth scopes are
unchanged; `tg:personal` already includes both required capabilities. Refresh
plugin metadata/start a new chat to receive the updated description; server
behavior applies immediately to existing calls. Attribution remains the actual
authenticated integration identity, not an impersonated human.

HTTP `POST /cards/:cardId/videos` accepts additive `addComment: true`, requiring
both `associations:write` and `cards:write`. Omitted/false preserves association-only
behavior and permissions. Existing grants are not broadened. The shared command
atomically commits the association, comment and audit events. The card/asset pair
is the durable retry key; the comment ID derives from the stored link ID. Retries
return the same comment and preserve edits/deletions. `data.comment` contains
`id` and `deleted` (or null for association-only requests); `created` retains its
existing meaning of a newly created association. A deleted comment is not restored.
An old association receives its missing comment on an explicit repeat request;
there is no automatic historical backfill. Signed/private or unready assets
without public playback are rejected for comment creation without changing their
visibility. Missing/deleted cards are rejected. No database migration is required.
Both Pages and the separate MCP Worker must be deployed. The website continues
using its existing rich-comment editor; this change reuses its rendering format.

### Video links submitted through plain comments

The existing comment POST / `add_deck_comment` path also embeds exact first-party
`/watch/:assetId` and `/watch/u/:assetId` URLs (up to five distinct assets). It
resolves each asset through Mux and uses the same rich block renderer as the
editor, preserving accompanying text. External URLs and project/collection
slugs are not automatically embedded. Private/unplayable assets reject the
comment without changing visibility. No association is silently created and
`cards:write` remains sufficient. This append operation remains non-idempotent;
check comments before retrying uncertain writes. Prefer `link_video_to_card`
for an explicit asset attachment with durable retry protection. Existing MCP
arguments and OAuth grants remain unchanged; refresh tool metadata for updated
guidance. Both Pages and MCP deployments are required.

## PWA Deck update chips

`GET /cards` now includes additive nullable `completedAt`, `attention`, `filmingOn`,
`dismissedAt`, `openQuestion`, `muxAddedAt`, and `galleryAddedAt` fields. `openQuestion`
is a JSON string containing the newest unresolved local question's `id` and `author`.
Deleted comments/gallery items are excluded. Pagination, deleted-card filtering,
and `cards:read` authorization are unchanged. The PWA uses the desktop signal rules
and styles, with links to the relevant comment or gallery; archived/completed cards
and the Done column suppress chips. Move responses are partial card summaries, so
clients retain omitted signal fields when merging them. No new writes or migrations.
The shared search adapter exposes these fields through MCP `search_deck_cards` too;
release both Pages and the MCP Worker for parity. Tool names/scopes are unchanged.


## Client HQ Drive trash boundary

Client HQ now offers confirmed, recoverable Drive file deletion through the
session-only `POST /api/admin/client-hq-files`. This is deliberately outside scoped
API/MCP grants: the organization-wide Drive connection and shared file deletion
require separate consent before exposing them to integrations. Existing
`clients:write` and `tg:personal` grants remain unchanged. The website and PWA share
the command and UI; folders/shortcuts cannot be trashed. No tool is added. File
listing/trashing remains an integration gap. See [Client HQ](client-hq.md#delete-docs-and-files)
for retry/audit behavior, version checks, permissions and migration 0056. Shared
rate limiting and Connection health cover the session endpoint; monitoring contains
only operation/status metadata. Deploy Pages after the targeted TG_DATA migration.


## Client deletion

`GET /clients/:id/deletion` requires `clients:read` and returns a confirmation
preview: `clientId`, `name`, `expectedVersion`, `notes`, `todos`, `cards`, `muxAssets`,
`linkedDriveFolders` and `coverage`. Counts are totals, not paginated samples. Cards
exclude deleted records but include archived/completed cards. Mux IDs are deduplicated
across saved metadata and the current cached library; external changes require a
library refresh. These are current associations, not historical reports.

`POST /clients/:id/deletion` requires the new **clients:delete** scope and a JSON
body `{ "confirmName": "Exact client name", "expectedVersion": "<preview hash>",
"requestId": "<UUID>" }`. Show counts and confirm the target before submitting.
The client, CHQ notes/to-dos, extra folder references and cascading workspace
activity/pins/preferences are removed. Drive files, Mux assets, Deck cards and
existing client labels remain unchanged. The result reports `deleted`,
`notesDeleted`, `todosDeleted`, `cardsKept`, `muxAssetsKept`, and `driveFilesKept`.

The server compares a canonical metadata snapshot inside the deletion transaction.
Stale confirmation returns 409. The deletion and durable audit/retry record commit
atomically; reuse the same request ID and body after uncertain responses. Request
IDs are scoped to authenticated actor type/ID, and reuse with other details is 409.
Confirmed retries cannot delete a new client with the same name. No record content
or secrets enter monitoring. Bodies are bounded to 4 KiB. Existing scopes are not
broadened: website sessions receive the capability, scoped credentials must explicitly
include it, and legacy production tokens do not. MCP uses the same adapter and command
with separate OAuth consent. Apply only migration 0057 (0056 prerequisite) and deploy
both services. No unrelated migrations or live deletion tests are needed.

The Mux/Deck shared client picker now treats typing and autocomplete search as a local
draft. Only selecting an existing client, choosing No client, or explicitly adding a
new name commits the field. Leaving the field or typing an unmatched name followed
by Enter does not create a client. Existing API creation/assignment contracts remain
unchanged. Unrelated Deck edits preserve old client labels without recreating a
removed Client HQ workspace.

## Media safety — November 25, 2026

Session-only attachment/gallery uploads stream to R2 and enforce the actual byte
count (maximum 90 MiB). New SVG attachments are rejected; existing active-content
attachments download with a sandbox and nosniff headers. Ordinary media/PDF previews
remain inline. Upload routes remain admin-only because they transfer private files;
there are no new integration scopes or MCP tools.

The session-only video replacement endpoint now rejects identical IDs, requires a
ready public replacement, and atomically updates affected share pages, metadata,
Deck associations, cache invalidation and a durable audit/retry ledger. Retry with
the same assetId/replacementAssetId. A different replacement for an already-replaced
source returns 409. The original Mux asset is retained for recovery and may be
deleted separately through the existing explicit delete action. Historical comment
embeds and activity asset IDs remain historical; only canonical Deck associations
move. Replacement remains admin-only; scoped API/MCP tools can read the updated
associations but cannot upload, replace or delete Mux assets.

Apply only TG_DATA migration 0058_media_safety.sql before deploying Pages and the
MCP Worker. Refresh website tabs for the updated replacement wording. OAuth scopes
and MCP schemas are unchanged; no reconnection or metadata refresh is needed.

## Audit hardening — November 25, 2026

- Public-but-unlisted sharing remains public. Explicitly private/signed videos do
  not expose their titles/client metadata through public watch endpoints or previews;
  collection variants omit private asset IDs. Site-hosted unlisted HTML, alternate
  URLs, redirects, API and download responses send `X-Robots-Tag: noindex, nofollow,
  noarchive, nosnippet, noimageindex`; static HTML also carries robots metadata.
  Published marketing pages remain indexable. No robots.txt disallow is added:
  compliant crawlers must fetch responses to see noindex. These directives are not
  access control and cannot control third-party CDN response headers.
- Shared Pages middleware bounds JSON bodies to 1 MiB (32 MiB for the authenticated
  snapshot importer), checks cookie-write origins, and retains streaming upload and
  signed webhook handlers. Public contact requests allow 6/minute/IP, meeting joins
  60/minute/IP, password attempts 6/minute/IP, watch reads 600/minute/IP, download
  preparation 180/minute/IP and download polling 600/minute/IP. Rate-limit subjects
  are hashed in D1. Rendition preparation is coalesced per asset/quality/minute.
- `PATCH /api/admin/production-board/:id` requires `expectedUpdatedAt` from GET's
  `card.updatedAt` (428 absent, 409 stale). Drafts survive conflicts. Moves accept
  the same optional version in both website/internal APIs and guard their whole
  destination ordering transaction. Deleted cards are excluded from ordinary
  mutations, counts and the legacy board's effective-state response.
- Card creation in the website now uses the shared internal/MCP command and requires
  `requestId`. Website assignees/due date are preserved. Comments in website/internal
  APIs and MCP also require a stable requestId. Reuse identical input for retries;
  changed reuse is rejected. Apply only migration 0059 for the comment retry ledger.
- Visible, idle Deck views refresh every 15 seconds and on focus. Polls stop during
  edits/dragging, avoid overlapping requests, and cancel on unmount. Active drafts
  are preserved and server version checks prevent stale saves.
- Migration 0060 seeds a team-access allowlist from the existing directory, active
  Workspace sessions and owner. New Google sessions require enabled access.
  `PATCH /api/admin/team-members` accepts `{email,active}` for the owner only;
  disabling revokes website sessions and matching MCP invitations. Re-enabling
  does not restore revoked invitations. Nickname edits never re-enable someone.
  This is intentionally unavailable to API credentials/MCP to prevent integrations
  from administering their own access. Normal editing uses existing session lookups.
- MCP deletion tools are removed; shared commands reject MCP deletion even for old
  grants. Website/scoped REST deletion contracts are preserved. Refresh plugin
  metadata/start a new chat for the 26-tool inventory and comment requestId schema.
  Existing OAuth renewal continues without reconnection.

Older open website tabs should reload for the new retry/version fields. ZIP download
behavior and preview-deployment configuration are unchanged.

Production release verified November 25, 2026: Pages deployment
`b3c82dc1.trantergrey-site-git.pages.dev` on the production `main` branch; MCP Worker
version `714010ec-0189-4639-bc36-23dcb0fb3c36`. Only TG_DATA migrations 0059 and 0060
were required for this release. TypeScript, Cloudflare release/Worker build checks,
regression suites and the Chrome live-refresh/draft-preservation fixture passed.
Live origin checks confirmed unlisted crawler headers and an indexable homepage;
authenticated MCP smoke verified the 26-tool inventory, renewal and revocation
without changing business records.

### Resource maintenance and collection downloads (November 2026)

- Archive GET accepts optional `revision` and up to 50 comma-separated numeric `pageIds`. An unchanged revision returns `{unchanged:true,revision,activeJobs,state,jobs}` with only visible-job progress and no catalog rows. Changed revisions return the existing full response plus `revision`/`activeJobs`. Initial loads and filter changes retain global matching and select-all semantics. The UI polls every 30 seconds while idle, every 5 seconds during imports/scans, pauses when hidden, and aborts obsolete reads. Catalog/database triggers invalidate revisions; pending scan rows do not invalidate the active scan.
- Shared Drive access tokens are encrypted in D1 and reused only until 60 seconds before their reported expiry. An atomic, short-lived lease limits simultaneous refreshes. Connection/credential changes invalidate the cache; disconnect clears it. This does not change Drive scopes or require a new connection.
- The service worker caches only the fixed static app shell paths; search parameters do not create additional entries. API responses, private/no-store responses and redirected pages are not cached by the navigation handler.
- Daily maintenance examines at most 100 R2 logo objects per run with a durable cursor. Only app-generated, unreferenced `client-logos/` objects older than seven days are deleted. Current logos and other media prefixes are retained. This is internal storage housekeeping, not a user-facing business deletion operation; no API or MCP deletion capability is added.
- Daily OAuth maintenance removes at most 100 registrations older than 30 days that have never completed authorization and have no live pending authorization/code/session/refresh/access records. Established clients are retained. Legacy clients receive a fresh grace period (bounded 100 backfills/run). Existing session renewal/revocation behavior is unchanged.
- Collection downloads use the existing `/api/watch/download` authorization and preparation contract. The website prepares at most two files concurrently and displays individual MP4 links, independent errors/retry, and cancellation of client-side preparation. It no longer fetches media into a browser ZIP. Cancelling/closing stops queued requests and polling; an already requested Mux rendition may finish. This is a presentation change, so no additional scoped API operation or MCP tool is needed.

Release prerequisites: apply only TG_DATA migrations `0061_resource_retention.sql` and `0062_archive_revision.sql`, and apply `workers/deck-mcp/retention-schema.sql` to MCP_AUTH. Deploy Pages and the MCP Worker; the latter needs the existing production R2 bucket binding for scheduled logo cleanup. No grant expansion, tool inventory change, metadata refresh or reconnect is required.


## Mux catalog consistency

Migration `0064_mux_catalog_consistency.sql` adds durable deletion confirmations,
transactional input revisions and a server refresh lease. Metadata, project/ratio
group, collection and client-directory writes invalidate the derived browse index
through database triggers, including writes from other adapters. Publication of
both catalog layers is conditional on the revision captured before reading inputs.
An older build cannot make an older index current after a save. Rebuilds retry local
reads up to three times, then return a retryable load error during continuous edits.
Replacement relationships, retained originals, stable URLs and existing permissions
keep their current semantics. Confirmed deleted IDs are excluded from list and
individual asset reads even when Mux still returns them. Signed asset-deleted
webhooks record the same durable exclusion. IDs are never recycled locally.

Library page loads read the saved catalog immediately. Local edits rebuild the
browse index from the saved raw snapshot and current local records. Authenticated
library reads schedule background Mux reconciliation at most once per five minutes
while the library is in use. Webhooks also request background reconciliation.
A five-minute database lease prevents duplicate full catalog refreshes; expired
leases recover after crashes. A cold catalog still needs an initial Mux read.
Changes made directly in Mux can remain visible until their webhook is processed
or reconciliation completes. Background failures retain the saved view and are
recorded in Connection health. The browser polls visible library pages every
15 seconds and discards reads overlapping its saves.

This changes shared read/cache infrastructure. Upload, replacement and deletion
remain session-only admin operations under the existing documented integration
gaps. No endpoints, scopes or MCP tools are added. Apply only migration 0064 before
releasing affected Pages/shared-code Worker builds. OAuth reconnection and plugin
metadata refresh are unnecessary. Deployment status is reported in the handoff.

Upload-status observations and validated replacements are saved in the active raw
snapshot immediately, with a pending observation retained until Mux lists the asset.
A lagging listing cannot hide that asset. Reconciliation checks an absent pending
asset individually to detect a missed deletion webhook. Explicit refresh requests
wait for a concurrent refresh before reporting completion, with a bounded retry
response if it remains busy. Raw snapshot storage failures propagate to monitoring.

Released November 30, 2026. Only migration 0064 was applied for this change.
Production Pages deployment `fbe704fc` and MCP Worker version
`ae0ec30d-2bbc-4c48-ba24-9076ebcc411b` were built from tracked website
source plus this cache fix. The isolated MCP releases omitted preview code that
had previously been deployed. The Git/live alignment release below restores it. The isolated
release passed 54 MCP/integration tests, 7 media-safety tests, 8 cache-consistency
tests, TypeScript, the Cloudflare website release check and Worker dry run.
Production read-only OAuth/MCP checks passed, including renewal and revocation.
Chrome checks confirmed authenticated library rendering, search and reload.
Business mutations were tested only in isolated fixtures. Production catalog and
browse revisions matched after background reconciliation.


## Deck board revision checks

Migration `0065_deck_board_revision.sql` adds one board revision and transactional
triggers on every table read by the website board summary. Card/column records and
overrides, imported/local comments (including question resolution/deletion), signals,
gallery media, client names and team names all advance the revision on insert,
update and delete. Writes through website, internal API, MCP and imports receive
the same invalidation. Rolled-back writes do not change the committed revision.

Authenticated `GET /api/admin/production-board` returns an opaque `ETag` with its
existing response. `If-None-Match` receives a bodyless `304` when unchanged, after
authentication and before any full board query. Responses remain private/no-store.
A full response is tagged only if its input revision remained stable throughout
reading. Concurrent writes cause up to three read attempts, followed by a retryable
503 during continuous changes. The browser retains the accepted body and validator
in memory and in per-tab sessionStorage, rejects aborted/superseded responses,
and reuses that body on 304. A saved snapshot is never displayed before the
authenticated server confirms its revision. Failed reads never advance the validator, and 401 clears it and redirects
to sign-in. A reload revalidates the per-tab snapshot before displaying it, fetching the full
board if its revision changed. Missing, malformed or unavailable storage falls
back to a full read. No board content is stored in a shared HTTP cache.

The existing 15-second/focus/visible-tab updater, pause/cancellation during editing
and dragging, and card detail refresh continue using their current rules. Per-card
`expectedUpdatedAt` guards, stale-save 409 responses and preserved drafts continue
to protect saves separately from this read optimization. No write contract, scope,
MCP tool or tool metadata changes are required. The scoped API/MCP retain their paginated card readers; their mutations invalidate
both website boards in the same database transaction. Deploy Pages and the separate
MCP Worker after applying only migration 0065, since the conditional column handler
is shared with MCP. No tool metadata refresh or OAuth reconnection is required.

PWA Deck layout update (local implementation, not yet deployed): `/app/deck`
uses the website's authenticated `GET /api/admin/production-board` snapshot and
shared revision-aware per-tab reader. This provides every non-deleted card in
visible columns before filtering, rather than filtering only previously loaded
30-card pages. Totals count that full set; matching counts include cards in
collapsed columns. The scoped API/MCP column and paginated card endpoints retain
their paths, contracts, authorization and revision support for existing callers.
No new endpoint, scope, tool, migration or Worker deployment is required.

Desktop has the website-style search/client filters, including No client and
Clear filters. Triage, Not now and Done begin as 58px vertical rails; all columns
can be expanded/collapsed. Mobile keeps its accordion/touch drag layout and uses
one compact card/client search with the same themed suggestions as the Mux PWA.
Search matches all entered words against titles/clients; choosing a suggested
client selects that exact client. PWA column header/content dividers are removed
at both sizes, without changing website board styles. Desktop lanes reuse the
website scroll-edge shadows, showing only the edges with more cards offscreen.
They update after scrolling, filtering, expanding and resizing.

Unchanged polls and reloads reuse the complete authenticated snapshot. The shared
visible-tab 15-second/focus updater pauses during dragging, moves, color dialogs
and card-detail views. An expired session returns to `/app/deck` after sign-in;
the website reader keeps its own destination. Shared card details retain their
draft-aware updater. PWA drag moves still send `expectedUpdatedAt`; rejected moves
retain the current view and report the conflict. In-flight pre-move reads cannot
publish afterward. Existing callers may continue omitting this optional move field.

When changing response representations without database writes, advance the ETag
representation version and corresponding per-tab storage key together.


Deck caching released November 30, 2026. Production Pages deployment `89e853d0`
and MCP Worker version `a0b2aa22-38ea-4f85-b8e6-0fec089c3a7e` include both Deck paths
and the previously deployed Mux fix. Only migration 0065 was applied for this release.
The isolated release passed 15 cache/pagination/authentication/conflict regressions,
54 MCP/integration tests, 9 history/concurrency tests and 8 drag-placement tests,
TypeScript, the Cloudflare release check and Worker dry run. Read-only production
OAuth/MCP checks passed, including renewal and smoke-session revocation. Business
mutations were exercised only in isolated fixtures. Cloudflare's weak ETags are
accepted by both per-tab readers; production Chrome confirmed a cached PWA reload
returns a single 304 revision response before displaying the saved board.

Production Chrome also confirmed successive automatic revision polls at roughly
15-second intervals returned 304 with the board still rendered.


## Git and live alignment

The cache releases initially omitted the uncommitted MCP widget implementation
that had already been deployed previously. The combined release restores the
27-tool inventory (26 conversation tools and one app-only preview tool), widget
resource and playback action alongside the Mux/Deck cache protections. Widget
playback also checks durable asset-deletion confirmations before consulting Mux.
Existing OAuth scopes, persistent renewal and revocation remain compatible.
Public preview availability is covered by the live smoke check. Signed/private
preview playback retains its existing requirement for `MUX_PREVIEW_SIGNING_KEY`,
which is not currently provisioned. No new signing key or permission was created
by this alignment work. The aligned MCP Worker version is `128c6d07-cc01-4946-ab32-84136dfe5bef`;
production smoke confirmed all 27 tools, widget discovery, public player playback,
OAuth renewal and revocation. Website deployment and Git revision are recorded in
the task handoff.

### Desktop Deck card bylines

The authenticated `/api/admin/production-board` response adds a nullable `byline`
per card: `{ author: string | null, kind: 'created' | 'content' }`. This is a
presentation summary of recorded creation, comments (including linked videos),
casting uploads, notes changes and local file uploads. Moves and assignments do
not change content attribution; deleted comments/gallery items are excluded.
Unknown authors remain uncredited. This read does not change card timestamps or
save/conflict contracts. Its per-tab cache/ETag namespace is `deck-board-v2`;
apply migration `0066_deck_byline_revision.sql` to invalidate on file/edit-log
changes too. No new mutation or OAuth scope is introduced. Internal API card
activity/comments already expose the underlying authors; this compact display
aggregation is intentionally desktop-only.


## Microsite draft lifecycle and queued preview changes — December 1, 2026

The shared microsite dispatcher excludes trashed drafts from ordinary source,
list, save, preview and publish operations. Website admins can list `?kind=trash`
and POST `trash-draft` / `restore-draft` with exact `draftId`, `expectedRevision`,
UUID `requestId`, and `approved:true`. These operations remain admin-only
(team-wide cleanup/recovery) and reject integration actors on either HTTP route.
Trash/restore atomically checks state/revision, revokes preview tickets and saves
audit/retry receipts. Source versions and linked publication stay intact; restore
allows a fresh preview without reviving old capabilities. Totals count the
selected active/Trash view; pagination remains 20 rows with offset/nextOffset.

The app-only `request_page_changes` MCP adapter validates 1–10 ordered elements
against a single saved revision, up to 2,000 instruction characters each and
8,000 total. It returns canonical source excerpts in one retry-safe receipt,
without modifying source or publishing. Existing draft HTTP editing commands
remain unchanged; batch requests only coordinate the chat preview UI. See
[microsite contracts and migration order](microsites.md). No OAuth scope changes.


Microsite capacity update: existing `save-draft` and publish/update contracts now
allow 64 files, 1 MiB per decoded file and 8 MiB total, within a streamed 12 MiB
JSON request cap. Authentication/scopes, same-origin admin checks, retry IDs, CAS
and audit remain unchanged. Large draft source/retry JSON is stored privately
in R2 with small D1 references; old inline snapshots stay readable. See
[microsite storage/deployment notes](microsites.md). No database migration.


Microsite partial source edits: `save-draft` accepts `edits` containing named UTF-8
text replacements for an existing `draftId`/`expectedRevision`. Omitted files and
binary assets are preserved; `files` continues to mean complete replacement and
cannot be combined with `edits`. With `pageId`/title/unchanged slug and neither
files nor edits, the command creates a complete private copy of the page. All
adapters share these validations, retry/CAS/audit and authorization. HTTP source
reads remain complete; only MCP source projections are paged/metadata-only to
protect chat context. See [source contracts](microsites.md).


## Shared team microsite drafts

At the owner’s explicit request, all active drafts, including existing imports, are shared across authorized TG microsite connections. `pages:read` permits listing, reading and obtaining a private preview; edits and publication still require `pages:publish` (MCP `microsites:manage` consent). Base-only MCP grants gain no access. The same shared commands serve the website, scoped HTTP API and MCP. Private means unpublished, not limited to the creator. Creator provenance remains unchanged and each edit is audited under its actual actor, with actor-scoped retry receipts and required current revisions preventing stale overwrites. Trash/restore and Trash listing remain verified website-admin operations. Preview capabilities remain short-lived and bound to the requesting session, independently revocable. Publication still requires separate explicit approval. No schema migration, OAuth scope change or reconnection is needed for already-authorized microsite users; refresh MCP tool metadata and start a new chat for updated instructions.

## Meeting video library

The TG meeting client adds a **Mux library** tab to **Play External Video**.
`GET /api/meet/videos?query=&cursor=&limit=` is a meeting-session read adapter,
not an internal API bearer endpoint. It accepts the current PlugNmeet host JWT
in `Authorization: Bearer ...`; the configured issuer and room must match and
PlugNmeet must verify its signature, expiry, active room and block list before
any catalog read. Possessing a guest token or the meeting URL is insufficient.
A valid host token now permits reading the public-ready subset of TG's catalog.
No signed/private playback IDs, URLs, or metadata are returned by this adapter.
Existing scoped video search/detail endpoints and MCP tools remain available
for authenticated catalog reads; their grants and schemas are unchanged.

Results contain `data[{id,title,client,duration,thumbnailUrl,url}]` and
`meta{total,nextCursor}`. The URL is the existing public Mux HLS stream. Search
matches title, client and tags; newest-first ordering uses asset IDs to break
ties. Limit defaults to 12, maximum 48. Total counts only ready/public assets
matching the query in the current non-deleted catalog snapshot. A stale cursor
returns 409; pagination is not a snapshot of concurrent catalog changes.
Shared rate limiting and privacy-safe Connection health cover this endpoint.

Selecting a result changes only the native dialog's draft. The host must press
**Play** to call PlugNmeet's existing authenticated `/api/externalMediaPlayer`
with its renewed session token. PlugNmeet performs host/online-participant checks
and synchronizes playback. This existing start operation is non-idempotent and
is never automatically retried by the extension. No MP4 generation, visibility
change, upload, or association is performed.

Meeting control intentionally stays within the connected host client; no new
TG API mutation or MCP tool is added. Those integrations have no live meeting
participant token or room-control grant. Search via existing `search_videos` and
`get_video` remains the integration equivalent; remotely launching room playback
is an explicit remaining gap.

## Client HQ download pages

Verified website sessions manage deliveries through `GET /api/admin/client-downloads?client=ID&offset=0`
(20 rows, stable created-at/id ordering, nextOffset; includes active, disabled and
expired pages, no total). POST is same-origin JSON, requiring action=create|edit|disable,
clientId and a durable UUID requestId. Create accepts title, message, expiresAt
(ISO instant or null), and files [{id,rootId}] (1–50, validated against exact linked
roots and the configured shared drive). Edit/disable additionally require id and
expectedVersion. Edit preserves omitted fields; files replaces the entire selection.
The website uses the regular Docs & files selection for new deliveries and
“Add to existing page”. The latter loads current pages, merges selected files
without duplicates, and opens the visual editor. Authenticated thumbnails and
previews use the existing client-hq-drive endpoint. Removal and additions stay
local until Save sends the resulting files list; Cancel makes no write, the
share token is preserved, and Drive originals are not deleted.
Limits: title 160 characters, message 3,000, known file bytes 20 GiB. Returns {page}
with its fresh version and relative share URL. Identical retries are durable;
changed request payloads or stale versions reject with 409. Audit is atomic with
writes. Migrations 0068 and 0069 are required for the December 4 release.

Management returns the canonical `/d/<12-character-key>` relative URL. New keys
are cryptographically random, case-sensitive alphanumeric values. Existing pages
are converted by the explicit deployment migration described in Client HQ docs;
legacy 64-character tokens remain valid aliases. Conversion is version-checked,
retry-safe and audited atomically. The legacy token is never returned in summaries.
The `/d/:key` GET/HEAD route serves only the private/no-store download shell without
redirecting to a longer URL; the authenticated data boundary stays in the public API.

`GET /api/downloads?share=TOKEN` returns only the selected delivery's public manifest. It accepts the new 12-character keys and retained legacy tokens.
mode=file&file=INDEX streams a selected file, with optional info=1 or download=1;
mode=thumbnail&file=INDEX streams its current Drive thumbnail; mode=logo streams the
current client logo. mode=zip streams all files, or files=0,2 selects exact manifest
indices. Invalid indices, disabled/expired tokens, removed clients and lost folder
access fail closed. No Google credential or thumbnail URL is returned. New requests
recheck access; already-running transfers cannot be revoked. Private/no-store,
no-referrer and noindex headers apply. Shared rate limits permit 600 public file/
preview requests and 10 ZIP starts per IP/minute. HTTP server failures and ZIP stream
failures use fixed, privacy-safe Connection health labels; no link tokens or file
contents are logged. Management retains shared integration rate limiting.

Delivery management is deliberately session-only because it publishes selected
private Drive content to anonymous link holders. Existing client read/write scopes
remain unchanged. Scoped API/MCP management and file listing remain a documented
integration gap pending separately consented Drive-sharing access. See
[Client HQ download pages](client-hq.md#branded-client-download-pages).


## Pitch Page template reads

- `GET /microsites?kind=templates` returns `{templates,total,notice}`; all four
  static catalog entries are returned together without pagination.
- `GET /microsites?kind=templates&templateId=microsite|slides|timeline|wiki`
  returns `{template}` including `id`, `name`, `description`, `previewUrl`,
  `thumbnailUrl`, `structure`, `designRules`, `formatRules`, and the complete
  `prompt`. Unknown IDs return 404. No create/update/publish side effects.

Both require existing `pages:read`; no grant broadening or new scope. The
session admin route supports the same GET query. The website admin and these
commands share `lib/pitch-templates.ts`; MCP exposes `list_pitch_templates`
(inline tabbed app) and `get_pitch_template` (full prompt/rules). Internal API
middleware retains shared limits and Connection health monitoring. Refresh
plugin metadata and start a new chat for new MCP tools; existing Pitch Pages
authorization remains valid.

### Unbranded public watch pages

Unbranded asset/project and collection pages mirror their public counterparts;
see [watch page parity and sizing](mux-library-maintenance.md#unbranded-watch-page-parity).
Public collection reads add `client` and `clientLogoUrl`, with same-client-only
logo eligibility across public projects. `GET /api/watch/collection/:slug/logo`
streams an eligible client logo without exposing storage keys. No integration
scope or mutation behavior changes. This presentation change adds no scoped API
or MCP operation; current `get_video_share_link` accepts asset IDs/project slugs.

### Replacement-aware video reads

Video list/search/workspace results exclude retained replacement originals using
the durable replacement ledger; equal titles do not imply duplicates. Pagination
and browse facets/totals count current assets. `GET /videos/:assetId` still reads
an exact retained original and adds optional `replacedByAssetId`/`replacesAssetId`
links. Existing playback policies, historical embeds and `videos:read` scopes
remain unchanged. See [replacement reads](mux-library-maintenance.md#replacement-entries-and-retained-originals).

## Pitch Pages image review

Existing microsite reads/saves add `imageReview`: stored-byte dimensions,
provenance and publication blockers/warnings. Optional `save-draft.assetEdits`
replaces named JPEG/PNG/WebP binaries while preserving omitted files under the
existing revision, retry and audit guards. `GET ?id=...&version=...` reads an exact
retained version for review without changing the live revision. Publishing images
requires reviewed `imageReview: <current reviewId>` plus existing explicit approval;
missing/stale source records and pending usage cannot be acknowledged away.
Existing drafts and published pages remain intact; older callers may continue
saving drafts but must adopt the review field before their next image publication.
No scopes, endpoints or migration change. See [image contract](microsites.md#image-sourcing-provenance-and-publication-review).

### Full-page draft review

`/admin/pitch-preview?draftId=<UUID>` is a session-only website presentation wrapper,
not a new scoped API operation. It checks a current verified team login, fills the
browser with the existing sandboxed private preview and provides **Reload latest**.
Existing HTTP and MCP draft reads already provide equivalent temporary previews;
no scopes, tool schemas, migrations or published content change. Wrapper links
require each visitor to sign in. See [full preview behavior](microsites.md#full-page-previews-for-signed-in-teammates).

Pitch Page video rendering uses the shared cross-origin sandbox policy documented
in `docs/microsites.md`. Public, admin and MCP previews preserve the dedicated
content origin for Safari playback and delegate media/fullscreen permissions.
This is a presentation fix with no endpoint, tool schema, scope or visibility change.

## Public contact email notifications

`POST /api/contact` remains a public, rate-limited website intake endpoint (six
requests/minute/IP), outside internal OAuth scopes. Valid submissions atomically
save the inquiry and one outbox record in TG_DATA. The inquiry UUID is the durable
notification identity; this existing public create endpoint is non-idempotent
across separate submissions. Validation failures and honeypot submissions never
queue email. The local Next.js file-backed development route remains save-only;
use Pages development to exercise email queueing.

New submissions notify `hello@trantergrey.com` from
`website@notifications.trantergrey.com`, with the submitter as Reply-To, all form
fields, and an admin contact-notes link. Recipient and sender are server-owned;
form input cannot choose delivery destinations. HTML is escaped and header fields
are flattened. No automatic acknowledgement is sent to the submitter, and older
inquiries are not backfilled.

Pages invokes the private `trantergrey-contact-email` Worker over `CONTACT_EMAIL`.
A five-minute cron retries durable pending notifications, with exponential backoff
capped at 24 hours. Atomic ten-minute leases prevent concurrent dispatch. Delivery
is at least once: a crash after provider acceptance but before persisting the
message ID can result in a duplicate; every email includes the inquiry UUID.
`contact_email_outbox` retains attempts, retry time, accepted time and provider ID
as its delivery audit. Email failure does not turn a saved inquiry into a failed
form submission. Dispatch/delivery failures report only fixed operation labels
and status in owner-only Connection health, never content or provider errors.

Apply only `0071_contact_email_outbox.sql`, deploy the contact-email Worker, then
Pages with its service binding. The dedicated sending subdomain has Cloudflare
Email Sending DNS; existing root-domain mailbox routing is unchanged. Preview
shares the existing TG_DATA binding and email service: do not submit real preview
tests without intending to send a notification. Use isolated local fixtures for
mutation tests (`node scripts/test-contact-email.mjs`).

This is automatic website intake infrastructure, with admin-session-only review;
no new internal API/MCP capability or OAuth scope is added. Reading/managing
inquiries through OAuth remains a separate capability gap. No plugin metadata
refresh or reconnect is required.

## MCP video preview readiness

MCP inline preview readiness is established by a live Mux read, independently of
cached search playback metadata. Expected availability errors include widget-only
`previewError.code` metadata (see [preview readiness errors](deck-mcp-tools.md#preview-readiness-errors)).
REST metadata, public website playback, authorization and visibility are unchanged;
no additional HTTP endpoint or scope is introduced.

## Quiet MCP microsite editing

MCP draft reads/saves no longer request a UI tab; additive `open_page_draft` opens
the editor explicitly. This changes MCP presentation only. Website and scoped
HTTP draft read/save/preview endpoints continue to use the same shared commands,
permissions, partial edits and revision/retry checks. No HTTP endpoint, scope,
database migration or Pages deployment is required. See
[quiet editing and loading recovery](microsites.md#quiet-draft-editing-and-recoverable-loading-december-14-2026)
for the host behavior, test coverage and metadata refresh requirement.

The private draft editor reveals a Mux library search when an element change contains the word `mux` (case-insensitive). It calls `search_microsite_videos` and verifies the selected asset with `get_microsite_video` before adding its title, exact asset ID and public embed URL to the editable change request. Preview opens a single inline Mux player beneath the result. Choose verifies the asset again and adds it to the change. This editor shortcut uses the existing scoped video reads and change-list contract.

## Draft editor file drops

POST to the microsite dispatcher with action request-page-changes to submit the same revision-checked attachment queue as the editor. On GET supply draftId, attachmentRequestId, attachmentPath and optional sourceOffset to read a private base64 chunk from the submitting actor’s receipt. Follow nextOffset. On save-draft, attachmentRequestId imports the requested display assets. Document references for section updates and non-PDF conversion sources stay private. Release the Pages app and both MCP and microsite-content Workers together. No migration is required.

## Draft editor updates

`open_page_draft` uses a stable MCP launcher. On every open it loads the current
editor module from the TG MCP Worker with a fresh URL and a no-store response.
The public module contains presentation code only. Private data and changes use
the authenticated tools. Deploy the MCP Worker for editor-only releases.
Existing personal installations should refresh tools once and reopen their draft
to adopt the launcher. Later editor-only releases take effect on the next open.
Changes to tool definitions or launcher permissions may require another refresh.

## TG plugin refresh announcements

Refresh announcements are MCP chat presentation. The Worker adds the notice to a tool result
and records delivery in MCP_AUTH. The admin website and scoped HTTP API require no changes.
See [team refresh announcements](deck-mcp-tools.md#team-refresh-announcements) for the release procedure.

## Canonical four-character video share links

Drive import completion and catalog reconciliation now reserve missing short
watch pages without publishing videos in Our Work or changing playback policy.
Existing `GET /videos/:assetId` exposes the canonical key in `project.slug`;
public watch data adds `shareSlug`. Catalog/API reads do not create pages.
Admin/PWA copy actions can use session-only
`POST /api/admin/video-projects/short-urls` with `{assetId}` to repair a missing
page and receive `{updated,slug}`. Empty-body bulk repair remains supported.
This maintenance operation is intentionally unavailable to scoped read grants.
Apply migration 0073 and deploy Pages, and deploy MCP for canonical share-link
selection. Tools/scopes and renewal behavior do not change. See
[assignment, retry and release details](mux-library-maintenance.md#four-character-watch-links-for-drive-imports).
