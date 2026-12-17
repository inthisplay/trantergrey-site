# TranterGrey personal MCP — 51 conversation tools and 4 widget tools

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


Watch-page dates now prefer the original Vimeo date from exact recorded
provenance, falling back to Mux upload time. Shared public watch resolution adds
`originalCreatedAt`; scoped video `createdAt`/`historicCreatedAt` and MCP tool
outputs retain their contracts. Deploy Pages and this Worker for the shared
resolver; no new tool, scope, plugin refresh or reconnection is needed. See
[date provenance](internal-api.md).

Completed replacements now override the watch-page date with the durable swap
timestamp. Additive watch fields `replacedAt` and `replacementOriginalDate`
support an accessible asterisk tooltip with the first retained public version's
original date. Existing MCP tool outputs, schemas and scopes remain unchanged;
deploy Pages and this Worker for the shared resolver. No refresh/reconnection or
migration is needed. See [replacement date rules](internal-api.md).

`get_video` project titles and `get_video_workspace` single-video project titles
now follow the asset's saved library title, matching public/unbranded share pages
after a Drive import is renamed. Ratio-group titles stay independent. Deploy
Pages and this Worker; no migration, tool metadata refresh or reconnection is
needed. Schemas/scopes and read-only grants are unchanged. Library renaming
remains session-only; API/MCP video editing remains a capability gap. See
[saved-title resolution](mux-library-maintenance.md#saved-titles-on-single-video-share-pages).

## Automatic download MP4s and 180-day retention

New uploads automatically prepare a standard highest-resolution MP4. Tracked
download copies expire after 180 days; on-demand regeneration starts a fresh
window. Explicit Manage embed preparation pins its rendition against cleanup.
The MCP Worker's daily maintenance runs the backend policy. This intentionally
adds no API/MCP upload, preparation or destructive management permission;
existing video reads remain read-only and scopes/tools are unchanged. See
[retention, retries, migration and deployment](mux-library-maintenance.md#automatic-download-mp4s-and-180-day-retention).


Existing public/unbranded watch links now render saved video/group/collection
names in their initial HTML link-preview metadata. Unbranded previews remain
unbranded. This is a Pages-only presentation change; `get_video_share_link`
contracts, tools, scopes and playback permissions are unchanged, with no Worker
deployment or metadata refresh needed. See
[link-preview behavior](internal-api.md#public-video-link-preview-titles).

The website Mux library defaults to a Visible filter combining published and
unpublished videos and excluding hidden ones during ordinary browsing. Text
searches or a specific client filter also show matching hidden assets in a faded
section after visible matches. Date-only filtering does not include hidden assets.
This is library curation, not a
playback permission change. Existing MCP status filters and defaults are unchanged;
no Worker deployment, metadata refresh or reconnection is needed. See
[library filter behavior](internal-api.md#library-reload-and-deletion-freshness).

The Mux library now shows clickable green/amber Deck placement badges using
current comments, including exact assets stored in grouped comments. This is
website presentation over existing comment capabilities; no tool/schema/scope
change or MCP deployment is needed. `get_deck_card_comments` provides the same
reference extraction for integrations. `list_video_cards` remains a saved
association read and is not proof that a current comment exists. Integrations
still need to inspect candidate cards' comments to reconstruct placement badges;
there is no new bulk reverse-comment search tool. See
[placement coverage](internal-api.md#mux-library-deck-placement-badges).

Library Add to Deck now posts an entire collection/ratio group as one rich
comment, with its public-page button above the individual video previews. The
stored media IDs remain visible through `get_deck_card_comments`, so all member
placements can be verified. This uses the existing admin rich-comment endpoint;
MCP rich group composition remains unavailable, and no scopes/tools or Worker
deployment change. See [group comment behavior](internal-api.md#mux-deck-pickers).

Pitch Pages at `/admin/pitch` is the admin name for microsites. MCP onboarding and discovery tool
descriptions also recognize pitch and proposal pages. This terminology update
keeps existing endpoints, tool names, schemas and scopes; no migration or
reconnection is needed for existing publishing grants. Refresh plugin metadata
and start a new chat after deploying the MCP Worker.

Meeting notes at `/meet/results/` are intentionally website-admin-only. Existing
MCP grants do not authorize access to stored conversations, so there are no
meeting history/transcript/summary tools. A future adapter needs a dedicated
scope and explicit consent; tool inventory and current scopes are unchanged.
See [meeting archive contract](internal-api.md#private-meeting-archive-session-only).

The primary MCP now includes 20 microsite tools, bringing its inventory to 47.
See [the complete microsite inventory, setup and contracts](microsites.md).
Explicit `microsites:manage` consent enables page read/publish scopes; existing
grants retain their previous capabilities and persistent renewal. Reconnect,
approve the new permission, refresh plugin metadata and start a new chat.
The v3 preview adds app-only `request_page_changes` for an ordered, validated
1–10-element list and one ChatGPT follow-up/save. Legacy `request_page_change`
and the v2 resource remain compatible. Existing publishing grants need only a
metadata refresh and new chat for this update. Draft Trash/restore remains a
verified website-admin operation; MCP does not expose team-wide draft cleanup.
The existing isolated test endpoint and its 13 tools remain separate.

`get_video` adds read-only `embedLinks` for ready public WordPress MP4 and iframe URLs, including rendition status, resolution, optional dimensions and notices. It uses the same selection helper as Manage and the scoped video detail API. Results reflect the existing catalog snapshot and only expose an MP4 URL when its rendition is ready. Existing `videos:read` authorization and the 27-tool inventory stay intact. Reading a video never prepares an MP4 or changes playback policy. Billable MP4 preparation remains a session-only, same-origin Manage action using a durable request/audit ledger from migration 0067. Preparation through MCP remains an integration gap. Release Pages and this Worker separately for the shared output. Tool schemas and descriptions are unchanged, so a metadata refresh or reconnection is unnecessary.

This is the implemented tool inventory, not a platform tool-count limit. It exposes the existing scoped API plus focused commands for client items and calendar reporting. Admin-only destructive video operations, uploads, and identity administration are not exposed.

## Deck — 10 tools

| Tool | What it does |
| --- | --- |
| `list_deck_columns` | Lists active column names and IDs. |
| `create_deck_card` | Creates a card with client, column and plain-text notes; durable requestId prevents retry duplicates. |
| `search_deck_cards` | Searches by title/client, column or modified-after timestamp; paginated; excludes deleted cards. |
| `get_deck_card` | Reads notes, assignees, due date, current column and video links. |
| `get_deck_card_activity` | Reads edits, link events, imported events and comment metadata. |
| `get_deck_card_comments` | Reads paginated local/imported comment text and exact video references; flags unresolved playback IDs and incomplete extraction. |
| `move_deck_card` | Moves a card to a column, optionally before another card. |
| `add_deck_comment` | Adds a comment with a required UUID requestId; identical retries return the original comment. |
| `link_video_to_card` | Links an existing asset after a requested/verified match; duplicate links are prevented. |
| `report_deck_moves` | Counts recorded transitions into a column within a calendar date range, with move count and unique-card count. |

Reporting defaults to this calendar month in America/New_York. Explicit ranges are start-inclusive/end-exclusive local dates; IANA time zones are supported. Current column is not used to infer historical movement. Reorders and initial creation are excluded; cards later deleted remain in historical counts. Coverage is limited to local edit records with structured before/after column IDs. Imported history may not record comparable transitions. Earliest local edit and malformed-record count accompany the answer. Titles shown are current titles. Detail pagination does not affect totals.

Example: “How many Deck cards moved to Done this month?” Resolve Done with `list_deck_columns`, then call `report_deck_moves`; report uniqueCardCount, with moveCount if different and the coverage caveat.

## Videos — 5 tools

| Tool | What it does |
| --- | --- |
| `search_videos` | Filters title/tags/client, status, upload date and whether linked; paginated, newest upload first. |
| `get_video` | Reads full asset metadata, project, uploader provenance and associations. |
| `list_video_cards` | Lists linked non-deleted cards. |
| `get_video_workspace` | Reads collections, projects, variants and ungrouped assets. |
| `get_video_share_link` | Produces branded/unbranded watch URLs only for already-public playback. |

“Latest” means Mux creation/upload time, not historical production date or approval. The tool never enables public playback. Client abbreviations such as VGA must be resolved from actual results rather than invented aliases. Mux credentials stay only in Worker secrets. Search uses the shared catalog cache; public-link checks fetch the asset from Mux.

## Client HQ — 11 tools

| Tool | What it does |
| --- | --- |
| `list_clients` | Lists clients, IDs, archived status and open to-do counts. |
| `get_client_workspace` | Reads to-dos, notes, update timestamps, valid assignees and folder references. |
| `get_client_related` | Lists associated cards/videos with offset pagination. |
| `create_client` | Creates a Client HQ workspace. |
| `set_client_archived` | Archives or restores a client. |
| `create_client_item` | Creates a to-do or plain-text note with optional assignee/due date; durable requestId. |
| `update_client_item` | Changes only specified fields, retaining others; explicit body replacement becomes plain text. |
| `set_client_todo_completed` | Completes/reopens a to-do without losing its other fields. |
| `preview_client_deletion` | Read the exact workspace deletion counts, linked Mux/card counts, name and expectedVersion before confirmation. |

Item updates/deletes require the exact `expectedUpdatedAt` from a fresh workspace read. A concurrent modification rejects the operation. Item creation and its retry ledger/audit commit atomically. A retry after deletion cannot recreate the item. Empty dueOn/assignee explicitly clears those fields. Dates are validated as real calendar dates; assignments use existing team nicknames.

## Authorization and deployment

The base OAuth scope is `tg:personal`; the two notification tools additionally require `notifications:send`. Old `deck:create` tokens, codes and pending consent transactions cannot gain expanded access. Reconnect after refreshing tool metadata; recreate the custom connection if it retains old scopes. Server instructions and the consent page describe the expanded capabilities. Read/write/destructive/idempotent hints are present on every tool.

The owner can issue teammate invitations from Admin Access. There is no trial deadline; one-hour access tokens renew through persistent, rotating refresh tokens. Reconnect once when upgrading from the old access-token-only connection. There are no per-client restrictions or verified Google/ChatGPT identities; each invitation grants the original 24 tools with its own attribution and revocation.

Read handlers and established card commands are reused in-process under a scoped integration actor. `withApiActor` binds identity to one exact Request in a WeakMap, clears it in finally, and is never populated from incoming HTTP data. No admin cookie or broad API token is synthesized. External REST callers still pass the normal authentication checks. API errors at 5xx are redacted at the MCP boundary.

Apply `migrations/0053_mcp_item_requests.sql` to TG_DATA before this Worker version. The existing card ledger migration 0052 and separate MCP_AUTH OAuth schema remain prerequisites. Add MUX_TOKEN_ID and MUX_TOKEN_SECRET as Worker secrets. Deploy the standalone Worker for tool changes. Invitation management also requires deploying Pages with its MCP_AUTH binding; changing bundled internal handlers does not deploy the main website.

## Inline Deck cards and video previews

On MCP Apps hosts, `get_deck_card` opens a read-only card with its current
column, assignees, due date, plain-text notes, linked video previews, and an
Open in Deck action. `get_video` opens the video preview. Existing structured
results still work on clients without UI. Search tools continue to return
paginated data. Requests to play, watch, or preview a video use `get_video`
after resolving the asset. Requests for an external URL use
`get_video_share_link`.

The app-only `load_video_preview` tool checks the exact asset's live Mux status
and playback policy when the viewer clicks Load preview. Public videos play for
existing authorized connections. Signed videos require the authenticated owner
connection and a Mux signing key. The Worker issues asset- and audience-specific
tokens that expire after the video's duration plus five minutes. Signed player
URLs travel in widget-only MCP result metadata and are usable by a holder until
expiry. Revoking a connection prevents issuing fresh tokens. DRM assets and
assets without a supported ready playback ID cannot play in this widget.
No visibility or sharing settings are modified.

Private playback requires a signing key from the same Mux environment as the
video API credentials. Set the Worker secret `MUX_PREVIEW_SIGNING_KEY` to a JSON
object with `id` and `privateKey` (the base64-encoded PEM returned by Mux).
Provision it using protected stdin or Cloudflare's secrets UI. Public previews
and cards work before this key is provisioned. See
[Mux secure playback](https://www.mux.com/docs/guides/secure-video-playback).

Deploy the MCP Worker, then refresh the plugin metadata and start a new ChatGPT
chat to get the widgets. Existing OAuth connections can renew as usual. No
database migration or Pages deployment is required.

Worker version `d48f3001-14c4-435a-8966-32b335d8eb9f` passed authenticated widget
discovery, public Mux player reachability, OAuth renewal and revocation. The
owner-only signed flow passed isolated signature and authorization tests.
Production private playback awaits the signing key.

## Not included yet

- Editing card titles/assignees/due dates, archiving/deleting cards, attachments and card checklist steps.
- Uploading/editing/deleting videos or enabling public playback.
- External calendar event creation, calendar synchronization, or general business analytics beyond recorded card moves.
- Server-owned matching rules, delayed verification requests and background card checks. Dot can subscribe to new-asset events and send user-directed notifications using the tools below.
- Per-user Google sign-in and team permissions.

## Verification

`node scripts/test-deck-mcp.mjs`, `npx tsc --noEmit`, `npm run check:cloudflare-release`, and Worker dry-run build. Tests exercise the real MCP SDK against isolated SQLite; no production writes are needed to validate mutation behavior. Production smoke checks should authenticate and use read-only tools.

## Deployment record — November 21, 2026

Worker version `ad2d6e57-0223-4137-95dc-03125286fcb3` deployed to the existing trial endpoint. Migration 0053 applied to the site D1 database; Mux credentials configured as Worker secrets. Thirteen automated tests passed, TypeScript passed, Cloudflare website release checks passed, and authenticated production smoke passed for all 13 read tools. Business mutations were tested only against isolated fixtures; the live smoke did not create cards/comments/items or modify video associations. The main Pages website was not deployed.


## Persistent authentication — v0.3

The November 28 deadline is removed from code and Worker configuration. The existing owner code remains the initial sign-in mechanism. `authorization_code` and `refresh_token` grants are advertised; successful code exchange issues both tokens. OAuth clients and connection grants persist until revoked. Access tokens remain valid for one hour; refresh tokens do not have a calendar or inactivity expiry.

Refresh tokens are stored only as SHA-256 digests, bound to one OAuth client, resource, scope and connection family, and rotated atomically. A used refresh token cannot mint another token; reuse revokes the connection family. Storage failure rolls back the rotation so the original refresh token remains usable. Access checks verify both expiry and the active connection family, so revocation takes effect immediately. Old access tokens without refresh support retain only their original short lifetime; they cannot be upgraded without a fresh consent flow.

The `/revoke` endpoint accepts a form POST with `token` and `client_id`. Either a current access token or a refresh token revokes the whole connection. Unknown tokens receive a success response without revealing state. The daily cleanup deletes expired records and orphaned refresh/access records belonging to revoked families.

Owner emergency revocation (does not delete cards or other business records):

```sh
npx wrangler d1 execute MCP_AUTH --remote --config workers/deck-mcp/wrangler.jsonc --command "DELETE FROM oauth_records WHERE kind IN ('session','token','code','pending')"
```

To stop new connections too, remove/rotate the owner invitation secret `TEST_ACCESS_CODE`. Rotating it alone does not revoke existing grants. Keep the legacy secret name and endpoint URL for compatibility; they no longer imply an expiring trial.

Validation: 17 automated tests, including refresh after 400 simulated days, rotation, scope/client/resource binding, replay revocation, connection isolation and atomic rollback. `scripts/check-deck-mcp-live.mjs` additionally exchanges and rotates a production refresh token, exercises read tools, then revokes its own smoke connection and verifies access is denied.

Deployed v0.3 Worker version `f08ba71e-00e0-473b-8d75-d00390d5fb9c` on November 21, 2026. Production verification passed for refresh issuance/rotation, all read tools, and immediate revocation. TypeScript and the Worker build passed. No database migration was needed for persistent OAuth.

## Teammate invitations — v0.4

Admin Access includes owner-only AI connection management: choose a directory member, generate and copy a code, copy a separate setup prompt, inspect connection status/last use, and revoke access. No email or messaging service is involved. The code is shown once, stored only as a digest, valid for seven days before redemption, and single-use. Once redeemed, its connection persists with rotating refresh tokens until revoked. Anyone holding the unused code can connect as its named recipient, so the label is attribution rather than verified identity.

Admin Access groups invitations into one row per teammate, with the latest status and a Generate code / Update code action. Earlier invitations are collapsed within that row and can still be revoked individually. Update code uses the existing owner-only invitation command and preserves existing connected access. Latest status uses the additive `latestInvitations` management response (one per email, independent of history truncation); collapsed history uses the latest 200 invitations across the team. This is an admin presentation change; no MCP tool, OAuth scope or renewal behavior changes.

The original owner code and connections remain valid. Teammate actions use a separate invitation actor; creation retry IDs are isolated by that actor. Revocation blocks outstanding authorization codes, access tokens, and refresh tokens for that invitation without affecting other connections. Apply the additive `mcp_invitations` table from `workers/deck-mcp/auth-schema.sql` before deploying both services. The owner API deliberately is not exposed through MCP.

Validation: 20 isolated tests cover owner-only management, single-use redemption, expiry, named audit attribution, renewal and revocation isolation. TypeScript, website release checks, browser copy controls, and Worker dry-run pass.

Deployed v0.4 Worker `f41a3175-b874-4690-b017-66c13fa57a79` and production Pages `c06a0d19` on November 21, 2026. The additive invitation schema is applied. Production OAuth renewal, all 13 read tools, and smoke-session revocation passed; no live business records were changed. Anonymous management API access returns 401 and Admin Access redirects to login.

The copied setup prompt includes a stepwise walkthrough, exact OAuth settings, code lifecycle and permissions, all 23 tool names and limits, symptom-specific troubleshooting, and a redacted escalation checklist. ChatGPT UI/eligibility guidance links to official sources and requires verification when uncertain; it does not promise plan availability or automatic installation. The prompt contains no invitation secret.

## Shared commands and monitoring — v0.5

All 23 tools and full teammate permissions remain intact. Client item mutations now live in `functions/_lib/client-items.ts`, shared with admin and internal HTTP handlers. HTTP clients must provide a create requestId or edit/delete expectedUpdatedAt; the website supplies them. Existing MCP inputs, retry records and connections remain compatible. Rich-text website notes survive partial MCP edits. Explicit MCP body replacement remains plain text.

Migration 0054 in TG_DATA enables shared rate limits and sanitized error history. Admin Access → Connection health shows recent API/MCP failures and rate-limit events. Limits, retention, privacy boundaries and HTTP migration details are documented in `docs/internal-api.md`. Deploy both Pages and the Worker; no reauthorization or permission changes are required. Monitoring does not send notifications or continuously probe uptime.

Deployed November 22, 2026: Worker `3ec42532-f14f-441e-ae8f-cef7bc88cc03`, production Pages `4ab02b2d`, and TG_DATA migration 0054. All 26 MCP/integration tests and 26 Client HQ tests passed, along with TypeScript, website release checks, Worker dry-run and health-panel browser checks. Production OAuth renewal, all 13 read tools, and smoke-connection revocation passed. Anonymous API/health access is denied; no production business mutations were used for testing.

## Comment reader release — November 22, 2026

Added `get_deck_card_comments` and `GET /api/internal/v1/cards/:cardId/comments`;
24 tools total. Both use the same paginated reader for local/imported comments,
structured asset references and inert HTML extraction. See the comment contract
in `internal-api.md` for coverage limits and unresolved references. No new OAuth
scope or database migration; refresh tool metadata and start a new chat if the
tool is absent from an existing connection.

Worker version `bd1146e4-5532-4f0d-b092-eed4f01c4d8b` passed authenticated live
read-only checks, including comment reads, refresh rotation and revocation.
All 28 integration tests, TypeScript, Worker dry run and website release checks
passed. The signed event subscription/delivery layer and 24-hour verification
queue are a documented follow-up, not part of this comment-reader release.


## New asset event connection — v0.7

The 24 tools are unchanged. One MCP event, `mux.asset.ready`, is advertised
alongside tools. Rescan the plugin/server to discover it, then ask Dot to
subscribe and specify its behavior. Installing or rescanning does not itself
subscribe. Existing `tg:personal` connections work; no scope expansion.
See [MCP event contract and operations](mcp-events.md) for lifetime, callback
verification, revocation, retry limits and deployment prerequisites.


## Team notifications — 2 tools

| Tool | What it does |
| --- | --- |
| `list_notification_recipients` | Lists the complete small team directory with exact emails and names. |
| `send_team_notification` | Saves recipient inbox messages and queues push for opted-in devices; durable UUID requestId deduplicates retries. |

These tools require the **additional OAuth scope notifications:send** alongside
`tg:personal`. Existing grants keep their 24 original capabilities. Refresh plugin
metadata and reconnect with both scopes to enable sending; the consent page must
explicitly mention team notifications. Existing refresh tokens cannot gain it.
A teammate who must reconnect needs a fresh one-use invitation from Admin Access.
The owner may use their existing owner access code. Do not revoke an old connection
until the replacement is working. The two new tool definitions advertise their
required scopes and return an insufficient-scope challenge when needed.

Dot must resolve recipients, obtain a user request or explicit standing rule,
then supply requestId, recipients, title, body and an internal /app href. Retry
with identical details and the same requestId; a changed retry returns conflict.
Report saved/queued/accepted accurately, never “delivered” without evidence.
Dot owns conditions and timing; no server matching or notification schedule is
created. Device permission and inbox management remain personal PWA controls,
not AI tools. See [the API contract](internal-api.md#team-inbox-and-push-notifications)
for limits, migration, deployment and device setup.

Video reads may include optional `processing: { state, percent }` from the catalog
snapshot. This does not turn `search_videos` or `get_video` into live progress
pollers. Only transcoding has a numeric percentage; other phases return null.
Upload receipt tracking remains session-only UI functionality alongside the
existing admin-only uploads/replacements. Tool inventory, scopes and authentication
are unchanged; no plugin refresh or reconnect is required for this additive output.

Future website direct uploads allow up to 4K (2160p), retaining Plus quality.
No MCP tool, scope or read contract changes; existing assets are untouched.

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

The website's upload and library video actions share a searchable Deck picker
that follows every card-result cursor, including beyond 100 cards. In-place Mux
library refreshes preserve the loaded page range. These browser conveniences use
existing reads and the admin rich-comment endpoint; no new MCP tool, scope or
schema is needed. The admin rich-comment composition gap remains documented in
[the Mux picker contract](internal-api.md#mux-deck-pickers).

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

## Deck update chip data

`search_deck_cards` inherits the additive signal fields documented in
[the internal API](internal-api.md#pwa-deck-update-chips): attention, filming dates,
dismissal time, unresolved question summary, recent Mux/gallery timestamps and
completion time. Deleted updates are excluded. These are current card summaries,
not event-history reports. No tool/schema/scope changes or reconnection are needed.
Deploy Pages and the MCP Worker to expose the same fields on both surfaces.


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


## Deletion is unavailable through MCP

`delete_client` and `delete_client_item` have been removed. `preview_client_deletion`
remains read-only and reports counts for a deletion the user can perform on the
website. Shared deletion commands reject MCP actors, and historical `clients:delete`
grants no longer confer deletion permission. Historical grants still renew without
reconnection; discovery no longer advertises this scope. Completing a to-do and
archiving a client remain available because they are reversible, non-deletion actions.

Refresh plugin metadata and start a new chat to see the revised 26-tool inventory
and the required `requestId` on `add_deck_comment`. Even stale chats cannot invoke
removed deletion tools. No new OAuth consent is required.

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

## Concurrent edits and retries — November 25, 2026

`move_deck_card` accepts optional `expectedUpdatedAt` from `get_deck_card`. All moves
validate the active destination and snapshot inside one transaction with their audit;
concurrent changes reject instead of leaving half a reordered column. Deleted cards
are excluded from moves, comments and board counts. `add_deck_comment` now requires
a UUID `requestId`; reuse it and identical content after uncertainty. Changed reuse
fails. Comment, optional signals, audit triggers and retry ledger commit atomically.
Event subscriptions check scope membership rather than a fixed serialized scope
string; legacy optional grants do not break subscriptions.

Owner access management remains intentionally website-only. Disabling a teammate
signs out their website sessions and revokes all invitations/connections labeled
with their email. Invitation labels still do not verify the recipient's ChatGPT email.

Production release verified November 25, 2026: Pages deployment
`b3c82dc1.trantergrey-site-git.pages.dev` on the production `main` branch; MCP Worker
version `714010ec-0189-4639-bc36-23dcb0fb3c36`. Only TG_DATA migrations 0059 and 0060
were required for this release. TypeScript, Cloudflare release/Worker build checks,
regression suites and the Chrome live-refresh/draft-preservation fixture passed.
Live origin checks confirmed unlisted crawler headers and an indexable homepage;
authenticated MCP smoke verified the 26-tool inventory, renewal and revocation
without changing business records.

### Background resource maintenance

The daily Worker job also prunes unused OAuth registrations (30-day grace; completed authorizations and live grants protected; 100 registrations/run) and old unreferenced app-generated logos (7-day grace; 100 objects/run with a persistent cursor). Legacy OAuth registrations receive a fresh grace period. The Worker binds the existing `PRODUCTION_ARCHIVE` R2 bucket solely for this maintenance. These are bounded internal housekeeping operations, not MCP tools or user-requested record deletions. MCP business deletion remains disabled. Tool names/count, scopes, persistent renewal and revocation are unchanged; no plugin refresh or reconnect is needed.

Drive token reuse and archive progress polling are internal optimizations. The collection website now offers separate MP4 links using the existing download endpoint instead of browser ZIP assembly; this presentation-only change adds no API/MCP capability gap. Schema prerequisites and exact retention behavior are in `docs/internal-api.md` under Resource maintenance and collection downloads.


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

Desktop card bylines are a presentation summary, not a new business operation.
The Deck UI summarizes creators and content contributors; existing
`get_deck_card_activity` and `get_deck_card_comments` provide the underlying author
history. No new MCP tool or scope is needed, and the compact byline field is not
added to MCP results. The website read cache uses `deck-board-v2` and migration
0066; no MCP deployment is required for that presentation change.


Microsite source capacity is now 64 files, 1 MiB/file and 8 MiB decoded total.
Existing publishing grants can send up to 12 MiB of JSON; other MCP/OAuth bodies
retain 32 KiB. All 44 tools and scopes remain unchanged. Refresh tool metadata
and open a new chat for the expanded schemas. Imported local images/fonts remain
private until a separately approved publication. See [microsites](microsites.md).


Context protection: MCP get/save draft and get page return a compact fileManifest
instead of full binary/source files. Read text with sourcePath/sourceOffset and
follow source.nextOffset (6,000 characters by default, maximum 12,000). Save text
replacements with edits to preserve all omitted files and stored assets. A new
private draft can copy an existing pageId without sending files through chat.
The count stays 44; refresh metadata and start a new chat for the changed source
contract. An exhausted conversation cannot be reset by deployment.


Workbench v4 adds a taller preview, a collapsible sticky edit panel, host-supported
fullscreen and optional browser dictation for change requests. v2/v3 resources
remain compatible. Only v4 requests optional host microphone permission; generated
microsites keep microphone denied. No tools/scopes or business API changes.
Refresh metadata/new chat to use v4; real microphone access depends on the host
and browser. No audio is uploaded to TG. See [editor details](microsites.md).


Workbench v5 replaces Dictate change text with an accessible microphone icon,
adds temporary hold-Space site interaction and a soft hover spotlight with the
green outline. v4 stays a compatible alias with its existing mic permission;
older resources keep their prior permissions. No count/scope/API changes. The
private-preview renderer also changes, so release the content Worker alongside
the MCP Worker. Refresh metadata/new chat and reopen the preview.


## Shared team microsite drafts

At the owner’s explicit request, all active drafts, including existing imports, are shared across authorized TG microsite connections. `pages:read` permits listing, reading and obtaining a private preview; edits and publication still require `pages:publish` (MCP `microsites:manage` consent). Base-only MCP grants gain no access. The same shared commands serve the website, scoped HTTP API and MCP. Private means unpublished, not limited to the creator. Creator provenance remains unchanged and each edit is audited under its actual actor, with actor-scoped retry receipts and required current revisions preventing stale overwrites. Trash/restore and Trash listing remain verified website-admin operations. Preview capabilities remain short-lived and bound to the requesting session, independently revocable. Publication still requires separate explicit approval. No schema migration, OAuth scope change or reconnection is needed for already-authorized microsite users; refresh MCP tool metadata and start a new chat for updated instructions.

## Meeting Mux picker

The website meeting client's **Play External Video → Mux library** tab uses
host-authenticated `GET /api/meet/videos` for the ready/public catalog subset.
The existing `search_videos` and `get_video` tools provide integration catalog
access. Tool inventory, OAuth scopes and grants do not change. Starting shared
meeting playback remains a connected-host-only PlugNmeet action, with no MCP
mutation: it requires that client's current participant token and explicit
**Play** click. No visibility changes or MP4 preparation occur. See
[the meeting library contract](internal-api.md#meeting-video-library).

## Client HQ download pages — session-only boundary

Docs & files can select existing files across linked roots and publish a branded
bearer-link delivery with live thumbnails, modal previews, streamed individual and
ZIP downloads, expiration and link disabling. Management uses shared server commands
in `functions/_lib/client-downloads.ts` via the verified same-origin website session.
The website adds its regular Docs & files selection through “Add to existing
page”, then reviews thumbnail/preview cards with removal controls while preserving
the share link. It uses the existing session-only
edit command, version checks and durable retry IDs. Existing clients:read/write
grants do not consent to anonymously sharing private Drive content, so no MCP tool
or existing scope is broadened. Delivery/file listing,
creation, editing and disabling remain integration gaps requiring a separately
consented file-sharing capability. Tool inventory and Worker are unchanged. Migration
0068/0069 and short `/d/<12-character-key>` links are part of the December 4 Pages
release; no plugin refresh or reconnection is needed
for this website-only implementation. See [Client HQ](client-hq.md#branded-client-download-pages)
and [API contracts](internal-api.md#client-hq-download-pages).


## Pitch Page template chooser and prompt retrieval

`list_pitch_templates` is a read-only conversation tool that opens the four-format
chooser inline using `ui://trantergrey/pitch-templates-v1.html`. Accessible tabs
show each real template thumbnail, description and optional interactive preview.
**Use this template** retrieves `get_pitch_template({templateId})` and sends the
complete starter prompt, including shared and format-specific rules, as a user
follow-up. Failed host messaging exposes the full selectable prompt for copying.
Opening a tab/preview does not select a format or send a message.

`get_pitch_template` accepts exactly `microsite`, `slides`, `timeline`, or `wiki`.
It returns the full prompt in text and structured template metadata, structure,
`designRules`, `formatRules`, preview/thumbnail URLs and `prompt`. This is the same
`lib/pitch-templates.ts` source used by the admin. These reads never create,
modify or publish a page. A chosen format takes precedence over the legacy five
visual-reference directions; `get_design_options` retains its original meaning.

Both tools use existing `microsites:manage` consent / `pages:read` authorization,
shared rate limits and privacy-safe Connection health reporting. No expanded
scopes or migration. Existing Pitch Pages connections need plugin metadata
refresh and a new chat to discover these two tools; reconnect only if missing
Pitch Pages permission. The primary inventory is now 46 (42 conversation, four
app-only); the isolated publishing experiment remains unchanged.

Examples: “Show me the TG proposal templates” and “Use the timeline template for
a new proposal.” Clients unable to render the app can use returned preview links
and call `get_pitch_template` directly.

## Owner-only teammate lifecycle controls

The website team directory provides a three-dot member menu, including archive,
restore, deletion from the directory and website-session sign-out. These identity
and access controls remain owner-session-only; no MCP tool or existing OAuth grant
can administer teammates. Archive/delete revoke invited MCP grants; restoring
a teammate never restores old grants or enables login automatically. Pages needs
TG_DATA migration `0070_team_directory_archive.sql`; the Worker and tool inventory
are unchanged. See [team directory contract](internal-api.md#owner-only-team-directory-management).

### Public-page presentation parity

Unbranded `/watch/u/:slug` pages now use the shared public player and ratio-group
layout; collection counterparts use `/watch/u/collection/:slug`. Client logos
appear only when the public content has a single resolved client. This changes
public-page presentation only. Existing `get_video_share_link` remains limited to
asset IDs and project slugs, with unchanged scopes, schema and playback checks;
MCP collection-link generation remains a documented gap. No tool metadata
refresh or reconnection is required. See the
[page and sizing contract](mux-library-maintenance.md#unbranded-watch-page-parity).

### Replacement-aware video reads

`search_videos` and `get_video_workspace` omit retained replacement originals;
`get_video` still accepts their exact IDs and adds optional `replacedByAssetId`
and `replacesAssetId` links. Relationships come only from successful replacements,
not matching titles. Existing share URLs, playback visibility, tools and scopes
are unchanged. Deploy Pages and this Worker for aligned reads; no new migration,
plugin metadata refresh or reconnection is needed. See
[replacement reads](mux-library-maintenance.md#replacement-entries-and-retained-originals).

## Pitch Pages image safeguards

The existing 46-tool inventory and OAuth grants are unchanged. Draft/page reads
and saves expose a compact `imageReview` without binary content. Optional
`save_page_draft.assetEdits` replaces local raster assets under current revision
and retry guards, preserving omitted files; text edits retain their contract.
All publish/update/draft-publish/restore paths require source/usage records in
`pitch-images.json` and the current reviewed `imageReview` digest when images are
present. Read an exact retained version with `get_page({id,version})` before
restoration. Quality warnings require review; pending rights/source blockers stop
publication while allowing private draft work. Template prompts instruct authors
to retrieve and inspect originals, never search thumbnails, and use smaller/text
placements when suitable imagery is unavailable. No arbitrary URL-import tool is
added. See [full image contract and limitations](microsites.md#image-sourcing-provenance-and-publication-review).
Deploy Pages, MCP and content Workers. Team connect codes, reconnection and scopes
do not change; refresh plugin metadata and start a new chat for the new schemas.

### Website full-page draft previews

The website's **Open full preview** opens a login-protected, full-browser wrapper
over the existing private preview. API/MCP reads retain their current short-lived
preview capability and tool inventory. No new grant, tool or metadata refresh is
needed. Private-preview section links now preserve their hashes. See
[full-page draft previews](microsites.md#full-page-previews-for-signed-in-teammates).

Pitch Page video rendering uses the shared cross-origin sandbox policy documented
in `docs/microsites.md`. Public, admin and MCP previews preserve the dedicated
content origin for Safari playback and delegate media/fullscreen permissions.
This is a presentation fix with no endpoint, tool schema, scope or visibility change.

### Contact notification boundary

Public website contact submissions now queue email to `hello@trantergrey.com`.
This automatic intake side effect uses a private email Worker and does not add an
MCP tool or broaden a grant. Inquiry review remains admin-session-only; OAuth/MCP
inquiry listing and management remain a capability gap. Existing tool inventory,
metadata and connections are unchanged. See [notification delivery and deployment](internal-api.md#public-contact-email-notifications).

### Preview readiness errors

`load_video_preview` rechecks live Mux readiness; a public playback ID in cached
search results does not establish that a recent upload has finished processing.
Expected availability failures now include widget-only `_meta.previewError.code`:
`asset_processing`, `asset_unavailable`, or `playback_unavailable`. The text explains
when processing must finish. Permission and unexpected backend failures remain
errors without those availability codes. No visibility, token permissions, tool
schema or layout changes; only deploy the MCP Worker. Existing chats do not need
a metadata refresh or reconnect for this result-handling fix.

The read-only live smoke check prefers older public assets and tries another
candidate only for these explicit availability codes. It still fails on access or
backend errors, or when no candidate's live playback can be verified.

## Quiet draft editing and recoverable loading

`get_page_draft` and `save_page_draft` run quietly. Additive `open_page_draft`
opens the editor once; Workbench v6 checks for saved revisions and refreshes in
place. Initial host data and preview readiness now have watchdogs and Retry
controls. The inventory is 47 tools (43 conversation, 4 app-only).

Deploy the MCP Worker, refresh plugin metadata and start a new chat. Existing
publishing grants need no reconnection. HTTP and website contracts are unchanged.
See [the complete behavior and browser regression](microsites.md#quiet-draft-editing-and-recoverable-loading-december-14-2026).

The v7 Pitch Page editor anchors floating change prompts and numbered queue markers to selected elements. The current editor puts preview controls in the header and Submit changes at the bottom right. See [private draft editor controls](microsites.md#floating-prompts-in-the-v7-private-draft-editor).

The private draft editor reveals a Mux library search when an element change contains the word `mux` (case-insensitive). It calls `search_microsite_videos` and verifies the selected asset with `get_microsite_video` before adding its title, exact asset ID and public embed URL to the editable change request. Preview opens a single inline Mux player beneath the result. Choose verifies the asset again and adds it to the change. This editor shortcut uses the existing scoped video reads and change-list contract.

## Draft editor file drops

The draft workbench supports anchored file drops. request_page_changes accepts optional drop objects with a choice and files containing name and base64 content. The returned receipt contains compact file references. get_page_draft accepts attachmentRequestId, attachmentPath and sourceOffset to read original file chunks. save_page_draft accepts attachmentRequestId to import eligible receipt files together with edits. Converted PDFs can be supplied through assetEdits. These inputs use the existing scopes. Refresh plugin metadata and reopen the editor to load the file-drop workbench.

## Draft editor updates

`open_page_draft` uses a stable MCP launcher. On every open it loads the current
editor module from the TG MCP Worker with a fresh URL and a no-store response.
The public module contains presentation code only. Private data and changes use
the authenticated tools. Deploy the MCP Worker for editor-only releases.
Existing personal installations should refresh tools once and reopen their draft
to adopt the launcher. Later editor-only releases take effect on the next open.
Changes to tool definitions or launcher permissions may require another refresh.

## Team refresh announcements

For a release requiring a manual plugin refresh, set a new immutable release ID and notice in
`workers/deck-mcp/refresh-notice.ts`. Keep both values for routine releases. Deploy the MCP
Worker. The next authenticated conversation tool result carries the notice as an additional
text block with the ChatGPT Plugins link and **Manage → TG → Refresh tools**. The original tool
result stays first. ChatGPT controls the final reply. The receipt records that TG returned
the notice, not that a teammate read it or refreshed. Discovery, widget-only tools, calls
tagged with a widget session, and noninteractive checks using `_meta["tg/suppressReleaseNotice"]`
leave the notice pending.

Apply `workers/deck-mcp/refresh-notices-schema.sql` once to MCP_AUTH. A unique receipt per
authenticated actor and release prevents duplicate announcements across chats, token renewals
and simultaneous calls. The owner and each teammate invitation have independent identities.
A storage failure preserves the tool result and is reported in Connection health.

## Canonical four-character video links

`get_video_share_link` now prefers the existing project's canonical short slug
when given an asset ID or legacy slug. Branded and unbranded links use the same
key. It remains read-only and checks public playback; creating or repairing
pages is done by import completion, catalog maintenance, or an explicit
session-authenticated repair in the UI. Tool names, schema, scopes, inventory
and annotations are unchanged. Apply TG_DATA migration 0073 and deploy Pages
and MCP separately; no plugin metadata refresh or reconnection is required.
See [short-link lifecycle and regression coverage](mux-library-maintenance.md#four-character-watch-links-for-drive-imports).
