# Mux library refresh and webhooks

## Library timeline navigation (local, pending release)

The website and PWA Mux libraries share month sections in Timeline mode. Each
month starts a card-grid row; its left-side date sticks within that section so
the next month pushes it out. Card widths and responsive column counts retain
their existing limits. Client grouping keeps its existing continuous grid.
The date uses the existing library date/provenance rules; this changes no stored
dates, watch-page dates, titles, visibility, playback or video-player geometry.

A muted, borderless chevron is centered beneath the date without moving the date
label, with a 44px tap target. A session-only timeline index reserves all matching
months before their card details or thumbnails arrive. Each ordered slot identifies
a loose video, collection, or ratio group, so counts describe displayed cards rather
than raw variants. Collection placeholders account for the stack’s extra spacing. Skeletons can
appear within the current month as well as at the destination. Native lazy images
remain gray until loaded; the browser only requests thumbnails as needed.

The chevron begins one continuous animated scroll toward the reserved next month,
skipping empty months. That month's metadata loads independently of intervening
pages; the animation follows its current position without restarting after each
response. Navigation starts outside React's card-grid render path; month downloads
continue during the animation, while card hydration waits for arrival (or manual
cancellation). A smooth velocity curve eases into the destination; a one-pixel
minimum step prevents rounding from stalling the final few pixels. Card titles
retain natural wrapping and existing geometry. Exact heights
are remembered per card/viewport for the session; nearby skeleton-to-card height
changes animate briefly. Ordinary scrolling preserves the viewed card's position
when content above it fills. This avoids forcing every card to a worst-case height.
Reduced-motion preferences disable animation. Wheel/pointer interaction or Escape
cancels navigation. Month failures keep their slots and offer an explicit Retry;
filter/group changes cancel navigation. Undated/hidden-match groups are not month
navigation targets. The final dated month disables its chevron. Client grouping
retains paginated loading with placeholder batches.

`GET /api/mux/library?timelineIndex=1&timeZone=America%2FNew_York` returns
`{timelineIndex:[{key,title,eyebrow,count,slots:[{key,kind}]}]}`. Counts/slots cover
all matches under the existing query/client/status/thumbnail/date filters. No
thumbnail URLs, titles or playback data are included in this index. `kind` is
`asset`, `collection`, or `project`; slot keys include that kind and the real ID.
`timelineMonth=YYYY-MM` returns that month's matching/linked assets, `pageAssetIds`,
project/collection metadata and the current index. `undated` and
`hidden-search-matches` are accepted for hydration. Invalid months/time zones return
400; the default zone is UTC. Historical date-only values stay literal, while ISO
instants group in the supplied browser time zone. Month reads are grouped UI
hydration, not general-purpose unbounded video collection reads; ordinary reads
keep their existing 48/default, 96/maximum pagination.

Both modes retain website-session authorization, shared rate limiting, private
no-store responses and privacy-safe Connection health errors. An isolate-local
cache shares concurrent index/month calculations (30-second lifetime, four filter
snapshots maximum, separated by database binding). Catalog revisions and the
replacement ledger are checked before/after each read; edits, imports, deletion
and replacements cannot reuse a stale snapshot. In-flight browser reads are fenced
off when filters change or a library write starts. No migration is required.

This is presentation/navigation metadata for the website and PWA. Existing scoped
video API/MCP reads remain paginated and unchanged; no MCP layout tool is needed.
Eventual release affects Pages only, with no Worker deployment or plugin refresh.
Verify sticky handoffs, long months, missing-month jumps, end/error states,
filtering and keyboard focus in website/PWA at desktop, phone and short landscape
sizes. Regression coverage includes `scripts/test-mux-catalog-consistency.mjs`.
The regression fixture enforces D1's 100-bound-parameter query limit. Linked asset
lookups bind IDs as one JSON array, so full-library indexes and large months do
not fail once the requested IDs exceed an ordinary page. Verify the real local
`/api/mux/library?timelineIndex=1` response as well as synthetic layout fixtures;
a failed index otherwise leaves the UI using its paginated fallback.

## Saved titles on single-video share pages

Single-video projects resolve their display title from the asset's saved library
title, falling back to the project title when there is no override. Drive import
completion initially copies the source filename into a project; that snapshot
must not hide a later Manage rename. The shared `videoProjectTitle` resolver is
used by branded/unbranded watch data, collection entries, showcases, HTML link
previews, admin library project reads, and scoped API/MCP project reads.
Multi-variant projects retain their independent group title even when only one
variant is public. Resolution uses the original variant membership before
filtering by public playback.

Already-saved renames take effect on the next uncached read without rewriting
projects, changing URLs, publication, playback policy or player layout. Existing
watch-response caches and message-app link-preview caches may briefly retain the
older title. No database migration is needed. Deploy Pages and the MCP Worker;
tool schemas/scopes are unchanged, so no plugin refresh or reconnection is needed.
Renaming remains a session-only library-management action; read-only API/MCP
grants do not gain video-edit permissions. Regression coverage lives in
`scripts/test-mux-short-urls.mjs` and `scripts/test-mux-catalog-consistency.mjs`.

## Automatic download MP4s and 180-day retention

New website uploads request one standard `highest` MP4 alongside streaming.
Verified Mux asset-ready webhooks prepare/track the same download for new assets
uploaded through other paths. Migration `0072_mux_download_retention.sql` enables
the policy from its application time; earlier assets and existing unowned MP4s
are not backfilled or adopted. The daily maintenance pass also reconciles missed
webhooks using paginated live inventory, stopping at the policy boundary.

Only download renditions recorded by the shared `mux-download-retention` command
are eligible for expiration. Each generation has a durable request ID, exact Mux
rendition ID, preparation timestamp, 180-day expiration, audit records and an
atomic lease. Retries reconcile the provider's rendition passthrough before
creating another file. New Highest preparations use the free standard `highest`
option; existing maximum-resolution MP4s remain reusable. Explicit resolution
requests retain their existing meanings and may incur Mux preparation charges.
Admin and public watch download adapters share this command, existing playback
and downloads-enabled checks, ingress limits and provider-create rate limits.
Regenerating an expired MP4 starts a new 180-day window; merely downloading an
existing copy does not extend it. Processing time still applies to regeneration.

The MCP Worker's existing daily `17 5 * * *` maintenance trigger (05:17 UTC)
removes at most 100 expired renditions per pass. It deletes only the recorded
static rendition ID, never the asset or playback IDs. Atomic claims prevent
concurrent cleanup or embed pinning; provider failures retain intent for the
next daily retry and 404 is already absent. Expiration therefore happens on the
first successful daily pass at/after the deadline. The minute event-delivery
trigger does not run this cleanup. Preparation/cleanup errors use privacy-safe
Connection health records. Old generations remain in the audit ledger.

Opening Manage's Embed video dialog uses the existing explicit, same-origin
admin preparation command to pin its selected rendition, even when already
ready. Pinned resolutions are excluded from expiration. Existing untracked
embed renditions are also untouched. Copying a temporary download URL elsewhere
does not pin it; permanent MP4 embeds should use the Embed video dialog.

This is an owner-authorized backend retention policy, not a new user-facing
API/MCP write capability. Upload, MP4 preparation, embed pinning and destructive
retention administration remain intentionally outside existing integration
grants; no scopes, tools or schemas are added. Scoped API/MCP video reads still
reflect current rendition availability and never prepare or pin files. No
reconnection or plugin metadata refresh is needed. Deploy Pages and the MCP
Worker, applying only migration 0072 to TG_DATA first. Validate with
`node scripts/test-mux-download-retention.mjs` plus the existing download, embed,
upload, MCP, type and Cloudflare release checks. No live record mutations are
needed for validation.


## WordPress embed links

Each video's Manage page offers **Embed links**, opening a dialog with a direct MP4 URL for background/video-file fields and a Mux player URL for iframe fields. Opening the dialog prepares a missing MP4 through the existing authenticated static-rendition endpoint. Preparation prefers 1080p, respects lower source resolutions, follows skipped resolutions downward, and reuses ready/preparing renditions and existing legacy/standard MP4 families. The direct URL uses Mux's actual returned filename and has no download query string. The dialog shows readiness, reported dimensions, errors and lower-resolution notices. Copying is enabled only for available links. Closing stops browser polling while Mux continues encoding. Public playback is required and is checked on the server.

Apply only migration `0067_mux_embed_rendition_requests.sql` before deploying Pages. The ledger atomically records one preparation intent and actor audit per asset/resolution. A server-generated UUID is also sent as rendition passthrough. Concurrent clicks and lost responses reconcile the same intent against Mux, preventing automatic duplicate POSTs. A missing rendition after fifteen minutes requires review. The modal polls every five seconds for up to ten minutes and stops on request errors, offering a read-first status check. Existing admin Download callers retain their highest-available behavior and share the per-asset/resolution creation throttle.

`GET /api/admin/mux-assets/static-rendition?assetId=...&purpose=embed` reads live status. `POST` with `{assetId,purpose:"embed"}` explicitly authorizes preparation and requires a verified admin session and same-origin request. Shared ingress/actor limits and Connection health cover this endpoint. `GET /api/internal/v1/videos/:assetId` and MCP `get_video` add read-only `embedLinks` from the existing catalog snapshot. Their existing `videos:read` scope remains unchanged. MP4 creation stays session-only because it incurs encoding/storage use and requires an explicit Manage action. API/MCP preparation remains a documented integration gap. Deploy Pages and the MCP Worker separately for the shared read output. No new tool or metadata refresh is required.

Validation includes `node --test scripts/test-mux-embed-links.mjs scripts/test-watch-download.mjs`, the MCP suite, TypeScript, the Cloudflare website release check, Worker dry run, and fixture browser checks. Business writes are tested in isolated fixtures.

Released December 1, 2026. Production Pages deployment `ed0d432e` and MCP Worker version `f5bfcb6f-a178-446e-a8cf-f02312f2e817` include embed links. Migration 0067 was applied and recorded locally and in production. Ten focused embed/download tests and all 55 MCP tests passed, alongside TypeScript, the release build, and the Worker dry run. Browser fixtures verified ready/preparing/private/lower-resolution states, both link choices, copying, light/dark themes, Escape dismissal and focus return. Production read-only checks confirmed authenticated embed status and API detail fields, anonymous denial, all 27 MCP tools, public preview, renewal/rotation and revocation. The temporary verification session was revoked. Production rendition requests were not created during validation.

`POST /api/webhooks/mux` verifies Mux's `mux-signature` HMAC for Mux asset/upload events. A valid event marks the catalog stale, then rebuilds its snapshot and browse index in the background. The response returns immediately, and duplicate delivery is safe.

## Production setup

1. Create a Mux webhook for `https://trantergrey.com/api/webhooks/mux`.
2. Save the signing secret returned by Mux as `MUX_WEBHOOK_SIGNING_SECRET` in the Pages project's production and preview environment variables. Mux only returns that secret once.

No timer runs while the catalog is idle. Asset changes and the site's own Mux/project/collection mutations invalidate or rebuild the relevant catalog cache.

## MCP event delivery

The production Library webhook also records new ready assets and delivers
`mux.asset.ready` to opted-in Dot subscriptions. See [event operations](mcp-events.md).
Only transport retries use the Worker minute trigger; there is no scheduled
catalog/card check or 24-hour notification rule. Apply the separate MCP_AUTH
events schema and deploy both Pages and the MCP Worker for this capability.

## Upload progress and playback readiness

Direct uploads distinguish browser transfer (bytes uploaded) from confirmed Mux
receipt and playback readiness. `GET /api/admin/mux-uploads?uploadId=...` retains
`assetId`, `ready`, `status`, and adds optional `processing: { state, percent }`.
Only Mux's `transcoding` percentage is displayed; ingestion has no meaningful
percentage and uses an indeterminate indicator. A received file can have details,
collections and ratio groups saved while encoding continues. No encoding quality,
playback policy, download policy or automatic association is changed.

Processing checks no longer fail after five minutes (or 90 seconds for management
page replacements). Network/5xx failures retry; explicit processing failure and
expired authentication remain distinct. Upstream status failures return sanitized
502 responses. `?assetId=...` is an authenticated read used by the management page
to wait for readiness. It never changes visibility. Public watch responses include
variant status/progress and are not cached while preparing. Players wait for ready;
watch pages and collection previews refresh pending variants automatically.

The library remembers received upload IDs, filenames and receipt timestamps for
up to seven days in localStorage, keyed by the verified team email. It resumes
status checks in the same browser and account, even after upload details are saved.
Dismiss only removes the status entry, not the asset. Browser storage failure is
shown explicitly. Unsaved form details and file bytes are **not** persisted:
users must save details before leaving. Transfers and unsaved details trigger a
leave-page warning. Replacements still require the tab to stay open through the
existing swap; automatic destructive swaps are never resumed on reopening.

Validation: `node scripts/test-mux-upload-progress.mjs`, the MCP integration suite,
TypeScript and the Cloudflare release check. No database migration is required.

Released November 23, 2026: production Pages `800f8041` and MCP Worker
`b0cb42fb-82e0-49a4-98ae-972e070d1e68`. Ten focused upload tests and all 49
API/MCP tests passed, along with TypeScript, static release checks and Worker dry
run. An isolated browser fixture verified receipt confirmation, percentage and
indeterminate states, reload recovery, temporary outages and automatic readiness.
Live library bundle hashes matched the isolated build; anonymous progress reads
were denied. Read-only production MCP/OAuth renewal and revocation checks passed.
No live business mutations or full-length production upload were used for testing.

## New direct uploads: up to 4K

New destinations created by `/api/admin/mux-uploads` explicitly request
`max_resolution_tier: "2160p"`, retaining Plus quality and the existing public
playback policy. This includes new files uploaded through the replacement flow;
no existing asset is upgraded or replaced automatically. Lower-resolution sources
retain their available resolution. Archive imports use a separate path and retain
their existing settings. No migration is needed. This enables organic timing tests;
it does not guarantee faster processing for every source format.

## Snapshot retention and safe replacement

Migration 0058 registers catalog generations, including existing snapshots. After
a successful refresh, bounded cleanup removes expired inactive snapshot, browse
and FTS rows (at least 2,000 and at most 10,000 per table per refresh). The daily
MCP maintenance job also removes up to 10,000 per table, including abandoned builds.
Active generations are excluded at deletion time, and generations younger than
24 hours remain available to in-flight readers. Existing generations receive their
24-hour grace period when migration 0058 runs; a large historical backlog drains
over successive cleanup runs rather than one unbounded production deletion.

The stale timestamp now correctly invalidates an otherwise indefinitely cached
snapshot. Refresh failures do not delete the previously active generation.

Replacement commits share-page changes, metadata, Deck associations and its retry
ledger in one D1 transaction. It no longer automatically deletes the old Mux asset.
Long encodes can outlast catalog maintenance's upload grace period and receive an
automatic solo page before the swap. Replacement now absorbs only untouched solo
pages proven by `mux_short_url_assignments` (`system:mux-catalog`, matching
creation/update/assignment timestamps, no collections, description, client,
public-style override or aliases). Their issued slugs become aliases of the
original page and stay reserved in the assignment ledger. Managed or concurrently
edited pages are preserved and return a conflict. All page deletes, alias updates,
metadata, association and retry/audit writes commit or roll back together.
Replacement preserves the source's effective library title/client/tags/status,
including legacy Vimeo defaults when there is no explicit saved override.
The library quick-action flow keeps the received replacement ID after a failed
swap and presents **Retry replacement**, reusing the same upload instead of
requiring another file transfer. This retry state lasts while the page is open;
it is not an automatic background replacement or a new persistent write grant.
Run `node scripts/test-media-safety.mjs` for the long-encode conflict, URL alias,
legacy metadata, concurrent-edit and rollback regressions. No migration is needed
beyond existing migration 0073; deploy Pages only for this replacement command.
The original remains playable under its existing playback policy and continues to
incur Mux storage charges until explicitly deleted. Old hardcoded comment embeds
are intentionally retained; share-page URLs point to the revision.

Local development uses Wrangler's persisted local D1/R2 state. External Mux/Google
requests still use the credentials configured locally, so fixture-based tests must
mock those providers. Preview bindings have not been changed.

Released November 25, 2026: production Pages `e7d9b436-32fb-4448-9270-7bbb27b8e200`
and MCP Worker `915ebe7b-9418-4451-a7cd-77cb9e226651`. Migration 0058 is applied
and recorded in local and production TG_DATA. Seven media-safety tests (including
actual Workers/R2 streaming), 53 MCP tests, gallery/security/media/client regression
suites, TypeScript, Pages release checks and Worker dry run passed. Live production
OAuth renewal/rotation/revocation and 28-tool discovery/read checks passed without
business-record mutations. No preview configuration changed.

## 4K MP4 downloads

Replacement uploads use the same 2160p ingest setting as new direct uploads. The watch page offers 2160p and 1440p for eligible assets, and **Highest available** and the admin MP4 button request the top supported fixed resolution when an asset uses fixed renditions. For assets with a standard or legacy MP4, these actions reuse that rendition family. Downloads are prepared on demand. The scoped API and MCP video tools continue to provide watch links without requesting MP4 generation.

## Unbranded watch page parity

`/watch/u/:slug` uses the same WatchShell, ratio selectors, synchronized all-ratio
view, titles/descriptions and download controls as `/watch/:slug`, without the
TG header, footer, home navigation, wordmark or favicon. Collection counterparts
use `/watch/u/collection/:slug`; collection cards, ratio previews and collection
links stay on unbranded routes. Existing single-asset URLs still mean that exact
asset; ratio-group links use the project slug. Both forms retain public playback
checks and download preferences and never enable playback or change visibility.

Collection reads add `client` and `clientLogoUrl`. A logo is shown only when every
public project resolves to the same assigned client; mixed, unassigned, empty or
private-only collections have no logo. The public logo endpoint is
`GET /api/watch/collection/:slug/logo`, which rechecks eligibility and streams
only the client's existing logo, never its storage key. Logo failures do not
prevent playback. No schema migration, scope change or new MCP tool is needed:
this is public-page presentation, and existing API/MCP video share links remain
compatible. MCP collection-link generation remains outside the current
asset/project-only `get_video_share_link` contract.

Video sizing is a repository invariant in AGENTS.md. The shared ResizeObserver
fits both content-box dimensions using the source aspect ratio. Branded and unbranded pages
share their width/height caps, including with client logos; see the authoritative
[video layout and sizing contract](video-sizing.md). Branding CSS changes neither
stages nor the fit calculation; ratio-group-only CSS stays scoped to `.ratio-group-layout`.

Local verification: seven public-data/logo/routing fixture tests and 65 MCP tests
passed, alongside TypeScript and `check:cloudflare-release`. Browser layout
fixtures exercised 1440×900, 390×844 and 844×390, solo/all-ratio/individual-ratio
views, collection previews and logo/no-logo cases. Measured stages retained their
source ratios, fit within their media canvases and produced no horizontal page
overflow. Fixtures used placeholder playback IDs: this validates layout and
navigation, not live media delivery.

## Replacement entries and retained originals

Normal library browsing/search, facets, counts, comment pickers, public work
listings and scoped API/MCP video searches exclude asset IDs present as originals
in the durable `mux_asset_replacements` ledger. This uses exact recorded
relationships, never title matching. Filtering also applies to already-published
indexes, so replacements completed before this fix disappear from ordinary lists
without a data repair or deletion. Pagination and totals count current assets.
Successive replacements leave only the final version in normal results.

Raw Mux snapshots and media retain all originals. Exact-ID admin and scoped
API/MCP detail reads still resolve them and add `replacedByAssetId` and
`replacesAssetId` when recorded. Manage links the current video to its retained
previous version and marks originals with a link to their replacement. Existing
public URLs/embeds, download policies and playback visibility are unchanged.

This is shared read behavior; release both Pages and the MCP Worker. No new
migration is required (the ledger is from migration 0058), no tool count/schema
or scope changes, and no reconnection or metadata refresh is required.


## Public watch opening latency

Ready video metadata for watch pages, collection previews, client-logo eligibility
and social/link previews uses `getMuxWatchAsset`: an indexed exact-asset lookup
in the active synchronized Mux catalog. This avoids a management-API call before
the public HTML response and another during the browser's “Opening video…”
phase, including on a visitor's first opening. It is not a per-visitor or browser
cache. No playback, visibility or rendition mutation is performed by a read.

Only ready records in a non-invalidated active snapshot qualify. Missing,
processing or malformed records and invalidated snapshots use the existing live
Mux read. Tombstones block deleted assets on both paths; private/signed playback
is filtered by the existing public resolvers. Saved title, client, thumbnail,
download preferences and project/variant replacement mappings are still read
from current D1 rows on every request, not cached as public responses.

Playback-policy mutations invalidate the snapshot before the provider request
and again in `finally`. The existing snapshot-state revision trigger fences
catalog refreshes that raced the mutation, including failed or ambiguous provider
responses. Signed Mux asset/upload webhooks already invalidate and refresh the
catalog; changes made directly in Mux rely on that webhook synchronization or an
explicit catalog refresh. Do not replace this with an indefinitely cached public
HTTP response or a stale fallback after invalidation.

The shared public resolver also serves existing API/MCP share-link validation.
Paths, response fields, OAuth scopes and tool schemas stay unchanged. Release
Pages and the MCP Worker; no database migration or plugin refresh is required.
Admin live-status checks and download preparation continue to query Mux directly.
Layout and player sizing are untouched. Run `node scripts/test-watch-loading.mjs`,
the public/unbranded, catalog and MCP fixtures, TypeScript, the Worker dry run and
`check:cloudflare-release`. Compare page and detail-request latency on several
previously unvisited links before/after release; do not infer playback startup or
Core Web Vitals from HTTP timings alone.

## Four-character watch links for Drive imports

Every ready public Drive archive import reserves a four-character video project
slug before its import job becomes ready. This creates a share page only: it
never publishes the video in Our Work, changes playback policy, or adds it to a
collection. Existing-asset import recovery follows the same completion command.
Catalog refresh/reconciliation repairs older public assets missing a page after
the existing five-minute upload-form grace period. Scoped catalog reads remain
read-only. Private, processing, deleted and retained replacement assets are excluded.

`assignShortVideoUrls` is shared by import completion, catalog refresh and the
session-only `POST /api/admin/video-projects/short-urls` repair endpoint. An optional
`{assetId}` repairs that exact ready public asset immediately and returns
`{updated,slug}`; an empty body retains the existing bulk `{updated}` contract.
Current database ownership is checked inside each insert; page and assignment
audit commit atomically. The asset ID is the durable retry identity for a missing
solo page. Existing pages are preserved, concurrent edits are not overwritten,
and shortened named URLs retain their previous slugs as aliases. Issued aliases
remain reserved in `mux_short_url_assignments`, including after page deletion.

The admin/PWA Copy URL and Unbranded URL actions repair a missing page before
copying instead of silently using the Mux asset ID. On Safari the clipboard write
starts during the tap while its text promise waits for repair. The Manage page
also prepares missing links. Both URL styles use the same case-sensitive slug:
`/watch/Ab12` and `/watch/u/Ab12`. Public watch resolution still checks playback
visibility; recipients need no admin login. Old asset-ID links remain valid.

Apply only migration `0073_mux_short_url_assignments.sql` before deploying Pages.
Deploy the MCP Worker too for canonical short URLs when `get_video_share_link`
is called with an asset ID or legacy slug; its schema, scopes and read-only
annotation are unchanged. Existing API video detail reads expose the same
canonical URL key through `project.slug`; public watch data adds `shareSlug`.
No plugin metadata refresh or reconnection is needed. Explicit repair remains
session-only maintenance; scoped API/MCP callers can read links but cannot run a
bulk repair or create/rename video projects. This preserves read-only grants.

Run `node scripts/test-mux-short-urls.mjs`, the archive and catalog regression
suites, MCP regressions, TypeScript, and the Cloudflare release check. Verify
public and unbranded links without cookies after release, plus PWA copy actions.
