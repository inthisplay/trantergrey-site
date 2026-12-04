# Client HQ local review

Client directory cards have a pixel three-dot menu. Pins and colors are personal, stored by the authenticated account's normalized email and stable client ID through `/api/admin/client-preferences` (private/no-store). The request cannot select another user. Archive/restore is shared through the existing Client HQ API and records activity; it never hides or deletes a client. The directory sorts active pinned clients first, then other active clients, then archived clients, alphabetically within each group. Archived cards use dark gray/light text; personal colors return on restore.

Migrations `0038_client_user_preferences.sql` and `0039_client_custom_colors.sql` are required for these features. They add personal preferences, custom hex colors, and the shared `client_directory.archived` flag. Apply locally for review; apply in production only with the eventual release.

Open http://localhost:3100/admin/clients with `npm run dev` running. Use Google sign-in or the existing local owner-password login. Migration 0026 extends `client_directory` (the existing master list) with stable IDs and a Drive folder reference. Migration 0027 adds existing catalog/ratio-set client names to that same list. Notes/to-dos reference the stable ID. No active/potential status is introduced. New clients from legacy selectors receive IDs automatically. Renaming preserves workspace content and updates existing production associations.

## Google Drive configuration

The Drive backend uses one organization-controlled account's refresh credential. This is separate from the website user's login session. Configure these only in the ignored `.env.local` file for local use and, after deployment approval, as Cloudflare secrets:

- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: the OAuth application.
- `GOOGLE_REDIRECT_URI`: the existing Google login callback for this environment. Locally: `http://localhost:3100/api/auth/google/callback`. The Drive flow reuses this registered callback without changing normal login scopes.
- `GOOGLE_DRIVE_ENCRYPTION_KEY`: 32 random bytes encoded as 64 hex characters. Keep this stable and private; replacing it requires reconnecting Drive. A local-only key has been generated in the ignored environment file. Provision a separate production secret before deployment. No manual refresh-token copying is needed.
- `GOOGLE_DRIVE_ID`: optional; defaults to the supplied TranterGrey Media Shared Drive ID `0AOX_kevBmpI_Uk9PVA`.

Enable the Drive API in that Google Cloud project and configure an internal OAuth consent screen. The authorizing account needs access to the shared drive and permission to create folders/files. The broad Drive scope is needed for browsing existing materials and uploading into existing shared-drive folders; all application operations are constrained to the configured shared drive and linked client folder. Credentials stay server-side, never in API responses or browser storage. Use **Connect Google Drive** in Client HQ or a workspace’s Docs & files panel. OAuth requests use PKCE and single-use state records bound to the initiating admin session with a ten-minute lifetime. The callback verifies the Drive scope, verified Workspace domain, and shared-drive access before storing an AES-GCM encrypted refresh credential in D1. Tokens never reach the browser. Cancellation or unsuccessful reconnection leaves an existing connection intact. Revoked refresh credentials prompt reconnection. Do not paste tokens into chat or commit them.

Every signed-in website admin can browse files accessible through this organization account. Opening a file in Google Drive still uses the viewer's own Google permissions. Disconnect removes the local application credential and pending authorizations, preserving files and folder links. It does not revoke the Google application grant, because revocation of this shared OAuth client can affect other granted scopes. To revoke that grant, use the account’s Google security settings.

Select the exact existing primary client folder via Docs & files, review the breadcrumb path, and confirm the selection. Folder names are never used to match clients. Alternatively create a new folder explicitly. Primary folder setup creates or reuses its `Client HQ` child and stores both exact folder IDs. Multiple same-named Client HQ children require a person to resolve the ambiguity. Add additional folders manually with **Add another folder**; these are browsable but uploads always target the primary folder’s Client HQ child. Removing an additional link only changes D1, never Drive files. Browse subfolders and paginated results; thumbnails are proxied through authenticated endpoints. Uploads (up to 20 MB) use the stored `Client HQ` subfolder. Folder creation is guarded by short-lived database locks, and root/ancestor checks run before reads and writes. Larger uploads can be added directly in Drive. Existing files are never renamed automatically. Individual files can be explicitly moved to Drive trash through the preview’s Delete file action; see below. Shortcuts open in Drive rather than being followed by the server. The folder picker and upload features require a real configured credential to exercise against Google.

OAuth reference: https://developers.google.com/identity/protocols/oauth2/web-server. Shared-drive reference: https://developers.google.com/workspace/drive/api/guides/enable-shareddrives.

## Checks

`node --test scripts/test-client-hq.mjs` checks identity preservation, item isolation, shared renaming, authentication, OAuth replay/session/expiry/account/scope checks, credential encryption, revocation handling, exact folder links, additional folder isolation, and upload destinations with mocked Google calls. `npm run check:cloudflare-release` validates the static export. Local migration: `npm run db:migrate:local`. Nothing here authorizes deployment or a production migration.
## To-do archive

Completion is recorded server-side in `completed_at`. To-dos completed more than 30 days ago appear in the workspace's View archive section instead of the main list. Archive membership is derived from that timestamp; no scheduled worker or deletion is needed. Open workspaces refresh the time comparison every minute. Editing a completed task preserves its completion date. Reopen clears completion and returns it to the main list; completing it again starts a new 30-day window.

Migration 0030 starts the window at migration time for previously completed tasks because their original completion dates were not recorded.

### Private Drive previews

Client HQ previews use the authenticated `client-hq-drive` endpoint with `client`, `root`, and `preview` (file ID). Every request checks the linked folder ancestry; credentials remain server-side and responses are private/no-store. PDF.js renders PDFs locally, including PDF exports of Google Docs, Sheets, Slides, and Drawings (Google limits exports to 10 MB). Raster images, supported browser audio/video, and small plain-text files preview directly. Other stored formats download as attachments; Google-only formats without a PDF export retain Open in Drive. HTML and SVG are never rendered as active same-origin documents. Download restrictions from Drive are respected.

`npm run dev` and `npm run build:site` prepare versioned PDF.js fonts, CMaps, and WASM assets from the installed package. The worker is bundled by Next; no third-party viewer or CDN receives private file content.

Card colors use the same full picker as Deck panels: presets, native color selection, hex input, preview, and reset. The selected background is displayed with automatically contrasting text. Existing personal preset colors are preserved by migration 0039.

Desktop users (fine pointer, hover, viewport at least 900px) can drag directory cards using the existing dnd-kit library. Mouse activation requires 8px of movement; touch sensors are not registered. Keyboard users can focus a card wrapper and use Space/arrows/Space or Escape. The dragged card leaves a dashed insertion placeholder; cards never combine. Orders are personal, persisted through `client-preferences` with `{action:"reorder",ids:[...]}`. Pinned/active/archived grouping takes precedence, and dragging is limited to the same group. Filtered-out cards retain their slots. Failed saves restore the previous order with an error. Migration `0040_client_card_order.sql` is also required (local only until release).

## Client logos

Client settings includes an immediately saved logo upload, replacement, and removal control. PNG, JPG, and WebP images up to 5 MB are supported. The shared logo appears in Client HQ, in the workspace heading and directory card, and above the player on enabled unbranded video pages for that client; clients without logos retain their initials. All logo displays, including the settings preview, use a 1:1 white square with padding and contain the full image without cropping or stretching. Logo changes record management activity. Reads and writes use the authenticated `/api/admin/client-logo` endpoint and existing private `PRODUCTION_ARCHIVE` storage. Removing or replacing a logo unlinks the previous object; stored originals are retained, matching the archive's retention behavior.

Migration `0049_client_logos.sql` adds the nullable logo reference to the existing client directory. Apply it before releasing this feature. The Client HQ test suite covers authentication, origin checks, format/size rejection, client isolation, persistence, replacement, and removal.

Unbranded video links serve the current logo through `/api/watch/[slug]/logo`, scoped to the project’s assigned client and only when unbranded sharing is enabled. The private admin endpoint remains authenticated. Missing logos leave the video layout unchanged; branded watch pages and collections do not display client logos.

For imported video pages without a project-level client, logo lookup falls back to saved asset metadata and the current library client assignment. All variants must resolve to the same client; mixed or unassigned groups do not guess a logo.


## Delete docs and files

Open a file preview and choose **Delete file**. The confirmation names the actual
Drive file and explains that it is removed for everyone and recoverable from Drive
trash for 30 days. This applies to stored files and native Google documents in
primary or additional linked client folders, including Client HQ uploads. Folders
and shortcuts are protected. The connected organization account must have
`canTrash`; preview metadata controls the button and the server checks again.

`POST /api/admin/client-hq-files` is session-only, same-origin JSON with
`clientId`, `rootId`, `fileId`, `expectedVersion`, and a durable `requestId`.
The shared command rechecks exact linked-root ancestry under the configured shared
drive and rejects changed file versions. No permanent delete or empty-trash action
is offered. Restore through Google Drive. The UI removes the file after confirmation
from the server; errors leave it visible, and retry uses the same request ID.

Migration **0056_client_drive_trash_requests.sql** belongs to TG_DATA. The request
ledger and initial activity entry commit atomically before contacting Drive; the
completion state and activity update commit atomically afterward. Google Drive and
D1 cannot share a transaction. A pending request survives lost responses and can
reconcile an already-trashed file. Completed retries never reapply the Drive write,
even if the file was later restored. A changed version on a pending request requires
a fresh preview/confirmation. Pending history means requested, not confirmed.
The ledger is retained without automatic expiry; request IDs are scoped to the
verified session email. No live files are used for deletion tests.

Drive file administration intentionally remains website/PWA-only, like the existing
Drive upload/folder controls. Existing scoped API and personal MCP grants do not
authorize destruction of files through the organization's Drive credential. No
scope is broadened. The remaining integration gap is file listing/trashing; adding
it requires a separately consented Drive capability and appropriate read tools.
The endpoint uses shared rate limiting and privacy-safe Connection health monitoring.
Only Pages needs deployment; no MCP tool or Worker change is required.


## Delete a client

The client card menu and Client settings offer **Delete client…** on the website
and PWA. The confirmation loads fresh totals for notes/to-dos to delete and linked
Mux assets/Deck cards to keep. Empty accidental clients can be removed directly
through this confirmation. The modal clearly preserves Google Drive files, cards,
videos and their existing client labels. Its Mux count uses saved library data;
refresh the Mux library first if changes were made externally. Archived/completed
Deck cards count; deleted cards do not.

Deletion removes the shared directory entry, CHQ notes/to-dos, local activity,
extra folder references and client preferences/pins. It does not delete stored
logo objects, Drive folders/files or media. A fresh client with the same name gets
a new identity; because media labels are name-based, it may show that existing
linked work. The deletion audit/retry ledger is retained outside the workspace.
Migration 0057 also removes the client foreign key from Drive trash retry records
so those retained records cannot block client deletion. Completed trash retries
cannot be used to trash a restored file again.

The shared API/MCP command checks explicit `clients:delete` permission, confirms
name and metadata version, and commits deletion with its retry audit atomically.
See [the API contract](internal-api.md#client-deletion) for exact fields and coverage.
Old integration grants are unchanged; deletion through MCP needs metadata refresh
and a new connection consent. No live client is deleted as a release test.

The shared Mux/Deck client picker keeps typed text local until the user selects an
existing option or explicitly clicks Add. Blurring a partial name cancels that search
rather than saving it as a new client. Choosing No client explicitly clears assignment.

## Branded client download pages

In Docs & files, choose **Select files**, select up to 50 downloadable files across
primary/additional linked folders, and choose **Prepare download page**. Selection
survives folder navigation. The dialog accepts a title, optional plain-text message
and optional expiration in the operator's local time. Creating the link explicitly
authorizes anonymous holders to preview/download only those selected files. It does
not create Drive permissions, move files, or publish the underlying client folder.

The `/d/<key>` download page retains standard TG navigation and introduces
“Download files prepared for [client]”, including the current client logo. Thumbnails
load lazily through authenticated server-side Drive requests; clicking opens a modal
for images, PDFs (including PDF exports of supported Google documents), browser-
supported audio/video and small text files. Other formats have a type fallback.
Filenames stay light grey until hover/focus; Download and Select appear above each
thumbnail on hover/focus, and remain visible on touchscreens. Selection reveals
Download selected; Download all remains available. Google UI/login is not involved.

Download pages are saved under the workspace’s **Download pages** disclosure, with
Open, Copy link, Edit and Disable link controls. Editing preserves omitted fields
and requires the current version. Regular Docs & files selection still feeds
**Prepare download page** when creating a new delivery. To add files to an existing
delivery, use the same selection and choose **Add to existing page**, pick an
available page, review the merged selection and **Save changes**. Existing files
are retained and duplicates are skipped; disabled pages cannot be selected.
The chooser loads fresh pages with pagination and keeps the 50-file limit.

Existing-page editing shows thumbnail cards with click-to-preview and **Remove**
controls. Thumbnails and previews use the authenticated, ancestry-checked Drive
endpoint; no public link is created just to inspect a file. Image, PDF, video,
audio and text previews reuse the download preview viewer, without Drive deletion
controls. A failed thumbnail falls back to a file-type card; preview errors retain
the filename and removal control. Cancel leaves the page unchanged; saving keeps
its share link and other details. Keep 1–50 files. Removing a file does not delete
it from Drive. There is no separate file browser inside the delivery editor.
Disabled links stay disabled; create a new page for a new grant. Revocation/expiry
blocks new requests, but cannot retract downloaded bytes or stop a transfer already
in progress. Deleting the client cascades to pages; retry/audit evidence is retained.

Original Drive contents are live, not frozen copies. The page stores a metadata
snapshot; renames/sizes/thumb availability displayed in the grid reflect the last
selection save, while actual previews/downloads use the current file. Missing,
trashed, restricted or moved-outside-root files fail closed. Each file request and
ZIP preflight rechecks exact linked-root and configured-shared-drive ancestry.

Individual files stream from Drive with validated byte ranges. ZIP downloads
stream sequentially using zip.js STORE mode (no recompression), ZIP64 and backpressure;
files are not accumulated in memory or copied to object storage. Duplicate names
are disambiguated and path separators sanitized. Upstream failures terminate the
archive rather than silently skipping files. Disconnect cancels upstream reads.
Initial limits: 50 files, 20 GiB of known file sizes per delivery/ZIP; supported
Google native files export as PDFs (Google's 10 MB export limit still applies).
Unknown export sizes are not included in the known-byte limit. Large production
transfers and broad browser/ZIP-client compatibility still require validation.

Migration `0068_client_download_pages.sql` belongs to TG_DATA. New tables store pages plus a durable request/audit ledger. Creates, edits and
disables require UUID requestId; identical retries cannot duplicate writes or audit
entries, conflicting payloads reject, and edit/disable requires expectedVersion.
Pages and audit writes commit atomically. No new Google OAuth scope or credential is needed.

Management intentionally remains verified website/PWA-session-only: publishing a
file delivery grants anonymous access through the organization's Drive credential,
which existing scoped API/MCP grants do not authorize. No existing grant is broadened.
The integration gap is delivery/file listing, creation, editing and disabling; a future
API/MCP capability needs separately consented file-sharing scopes and matching tools.
Public links are bearer capabilities; treat them as private. Only selected file
content and the client name/logo are exposed. The public API supports GET only.

Run `node scripts/test-client-downloads.mjs` for isolated authorization, ancestry,
expiration, retry/concurrency/audit, version conflict, range, ZIP content, upstream
failure and cancellation tests. Real client records are not mutated by tests.

`node scripts/test-client-downloads-runtime.mjs` additionally verifies ZIP output
in an isolated workerd runtime without live credentials, records or Node APIs.

## Short client download links

Canonical links use `/d/` plus a 12-character, case-sensitive random alphanumeric
key. Keys come from Web Crypto with rejection sampling, not client names, titles
or truncated hex hashes. The unique database constraint prevents duplicates;
allocation retries an existing collision. The page URL stays short while serving
the existing download shell; file requests retain the scoped bearer API and rate
limits. Existing `/downloads?share=<64-character-token>` links continue to work.

Apply only migrations 0068 and 0069 that are missing from the chosen TG_DATA database.
0069 adds a unique legacy-token column; it does not expose old tokens in management
results. Then run `node scripts/shorten-client-download-links.mjs --local` (or explicit
`--remote` during an authorized production release). The migration uses the shared
server command, current revisions, durable per-page retry IDs and atomic audit/
ledger/page writes. It assigns existing pages new short keys, retains their old
bearer tokens and preserves files, title, message, expiry and disabled state. Both
links are disabled or expire together. The command is a trusted deployment migration,
not a new HTTP/API/MCP operation or an expanded integration grant. Reopen an existing
editor after conversion because its version changes. The script logs counts only.

The December 4 release includes migrations 0068/0069, the existing-page visual
editor and short-link conversion. Deploy the Pages application after applying
only the missing migrations and running conversion for the target database. The
MCP Worker has no new tool or scope for download links.
