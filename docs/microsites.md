# Microsites in the primary TG MCP

Microsites are available through the existing primary MCP, a shared internal API
and **Admin → Pitch Pages** (`/admin/pitch`). The isolated test remains
separate; test pages and grants are not migrated automatically.

The admin display name is **Pitch Pages**. This is a presentation-only rename;
the old `/admin/microsites` admin URL redirects to `/admin/pitch`. Existing
API paths, public `/p/` links, MCP tool names and scopes are unchanged.
MCP onboarding and discovery descriptions recognize **Pitch Pages**, **pitch**
and **proposal** as names for this existing microsite workflow. General pitch or
proposal requests still need context that the user wants a TG web page. Refresh
plugin metadata and start a new chat after the Worker update; existing publishing
grants need no reconnection.

## Connection and conversation

Refresh the primary TG plugin's metadata, reconnect and explicitly approve
`microsites:manage`, then start a new chat. Existing `tg:personal` grants keep
their original capabilities and renewal behavior; they do not gain page access.
The owner can use their existing owner code. A teammate reconnecting after a
single-use invitation was redeemed needs a fresh invitation from Admin Access.
The MCP URL stays
`https://trantergrey-deck-mcp-trial.t-jackson.workers.dev/mcp`.

Ask to start a microsite. ChatGPT asks for its name, checks a short `/p/` slug,
asks for URL approval, collects the brief, and displays the five original design
references in a fixed gallery. If the brief mentions Mux/video, it opens the
existing video catalog with thumbnail search, client filtering, pagination,
preview and explicit selection. Selecting a video rechecks its exact ID and
requires ready public playback; private videos are never made public.

Draft previews have an edit mode: select an element, describe a change and choose
**Add to change list**. Repeat, review/edit/remove entries, then **Send changes**
once. Lists allow 1–10 changes and 8,000 total instruction characters (2,000 per
change). The server validates every element against the same saved revision and
records one atomic, retry-safe receipt. ChatGPT checks that revision, applies the
ordered list and saves once. Refresh loads the latest revision. Unsent requests
stay in the mounted preview, not across chat/page reloads; a newer revision blocks
stale submission until the list is cleared and elements selected again. A separate explicit approval is
required before publishing. `publish_page_draft` publishes the exact saved
revision, links it atomically to its page, and updates the same URL thereafter.
Updates require both current draft and page revisions. A retry with the same
requestId/input returns the original result without a duplicate page.

## Admin management

Verified website admins can list all team drafts and published/unpublished
pages, view inline previews of published pages, rename a page, change its checked URL, copy its URL, open private previews, publish saved drafts, create an edit draft from
an existing page, unpublish and publish a retained version. An unpublish stops
both the `/p/` wrapper and its assets. Version restoration publishes immediately
after confirmation. Creation and source editing remain in ChatGPT; the admin
screen is a review/management interface, not a second visual builder. No
password protection, permanent deletion or inspiration-library editor is included.

Drafts have **Delete draft**, which moves source to **Trash** and immediately
invalidates all its preview links. **Restore draft** retains the original source
and revision and issues a new preview; old links stay invalid. A linked published
page is unchanged. Trash/restore requires a verified website admin; it remains
admin-only because this is team-wide cleanup/recovery, outside the creative MCP
workflow. Scoped integrations cannot trash/restore drafts, even with pages:admin.

MCP integrations with microsite access can read/edit all active team drafts; website admins can
review all drafts with server-only `pages:admin`. Authorized publishers can
manage existing public pages. Invitation management stays owner-only and
outside MCP.

## API and tool inventory

`GET /api/internal/v1/microsites` lists all published and unpublished pages.
`?kind=drafts` lists accessible drafts. Both accept an integer `offset` and
return 20 items, `total` and `nextOffset` (null at the end). Draft totals count
only accessible active drafts; page totals count all microsites. Website admins
can use `?kind=trash` for the same paginated shape, counting only trashed drafts. `?id=<UUID>` returns
page source, revision and 20 retained versions (`versionsOffset` paginates).
`?draftId=<UUID>` returns accessible draft source/revision and a private preview
capability. `?slug=<slug>` checks the exact production namespace without
reserving it. All reads require `pages:read`.

POST uses `{action,...input}` and also requires `pages:publish`. Actions:
`save-draft`, `draft-from-page`, `publish-draft`, `publish`, `update`,
`unpublish`, `restore`, `details`. File inputs and revision/retry/approval contracts match
the corresponding MCP tools. `draft-from-page` takes exact `id` and UUID
`requestId`; it reads current page source and saves a separate linked draft.
Ordinary integrations can already do this with `get_page` + `save_page_draft`.
`save-draft` uses optional `draftId` + `expectedRevision` for edits, optional
`pageId` for an existing-page draft, and complete `title`, `slug`, `files`,
UUID `requestId`. Files are complete replacements; omitted files are removed.
`publish-draft` takes `draftId`, `expectedRevision`, optional
`pageExpectedRevision` (required for linked pages), `approved:true`, requestId.
`update`, `unpublish` and `restore` require exact `id` and `expectedRevision`;
restore additionally takes a retained `version`. Validation is shared by all
adapters. Expected conflicts return 409; authorization failures return 403.

The session-only `/api/admin/microsites` uses the same commands. It rejects
integration credentials and requires exact same-origin POSTs. Existing API
grants and the legacy full-scope token do not gain page scopes automatically.
Admin lifecycle actions `trash-draft` / `restore-draft` take `draftId`,
`expectedRevision`, UUID `requestId`, and `approved:true`. State, revision,
preview revocation, audit and retry receipt commit atomically. Identical retries
return the same receipt; conflicting IDs/revisions return 409.

The primary MCP has **47 tools** (43 conversation, 4 app-only): its previous 27 plus these 20:

| Tool | Behavior |
| --- | --- |
| `list_pitch_templates` / `get_pitch_template` | Inline four-format chooser / full shared starter prompt and design rules |
| `check_page_slug` | Read exact production `/p/` availability |
| `get_design_options` | Fixed gallery of the five supplied originals |
| `list_pages` / `get_page` | Read pages, source and version history |
| `publish_page` / `update_page` | Publish approved complete source |
| `update_page_details` | Change an approved title/path; preserve source and status |
| `unpublish_page` / `restore_page` | Disable or publish a retained version |
| `save_page_draft` / `get_page_draft` | Quiet private save / revision and bounded source reads |
| `open_page_draft` | Explicitly open the private editor once; subsequent saves refresh it in place |
| `list_page_drafts` | Paginated accessible drafts |
| `publish_page_draft` | Publish the exact saved draft atomically |
| `request_page_change` | Legacy app-only canonical element change request |
| `request_page_changes` | App-only ordered 1–10-element change receipt; no publication |
| `search_microsite_videos` | Live read-only Mux thumbnail picker |
| `get_microsite_video` | App-only verified public asset selection |

## Storage and isolation

Published URLs are `https://trantergrey.com/p/<slug>/`. Pages Functions serves
only a trusted wrapper; generated content runs on
`https://trantergrey-microsite-content.t-jackson.workers.dev` in an iframe with
`sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"` and a restrictive CSP.
The real **content** origin is retained so Safari can play nested Mux videos; it
does not grant access to the website origin. Both renderers fail closed if the
content origin is configured on either production website hostname (or equals
the wrapper origin). Content remains uncredentialed, with no admin/OAuth bindings,
no fetch connections, no forms/top navigation and disabled device access.
Published wrappers, generated content and private draft previews allow framing
from the exact two production website origins, `https://trantergrey.com` and
`https://www.trantergrey.com`. Both hostnames serve the admin; allowing only the
apex domain blocks previews and public pages reached through `www`. The admin
embeds the trusted `/p/` wrapper for published previews; the wrapper applies the
sandbox to generated content. Unrelated hosts remain excluded, and the existing
ChatGPT frame origins for private drafts are preserved.

The content Worker has only dedicated microsite D1/R2 bindings and a narrow
service binding that checks preview validity against the primary MCP. It has
no Deck/client database, OAuth database or Mux credentials. Preview validation
returns only a boolean for an unguessable capability hash. OAuth revocation,
invitation revocation and session invalidation make connected previews fail
immediately. HTTP-issued previews (including admin) are 15-minute bearer links without an OAuth
family. Keep all preview links private; anyone holding a valid link can view it.
Responses use no-store/no-referrer/noindex. Published pages are public/unlisted,
not password protected. They are not added to site navigation or sitemaps.

Dedicated live D1: `trantergrey-microsites`
(`307cab7b-f1ba-4fd2-b3a0-4f04a1e6bdff`). Private R2:
`trantergrey-microsites`. Schema: `workers/microsite-content/schema.sql`, applied
only to that new database. No historical TG migrations are bulk-applied.
Pages preview uses the same bindings as production, like the existing app;
it is not an isolated mutation-test environment. Tests use local fixtures.

Source limits are 64 files, 1 MiB/file, 8 MiB decoded total, and 12 MiB per
authenticated publishing MCP or scoped microsite API request. OAuth, anonymous
and non-publishing MCP requests retain the 32 KiB cap. Static HTML/CSS/JS only; bundle dependencies. No
server code, secrets, package execution, ZIP ingestion or arbitrary URL fetch.
Draft previews inline local files; external scripts/network fetches, forms,
cookies/storage and unrestricted external media are unsupported. Native Sites
export is not established. Shared rate limiting and privacy-safe Connection
health cover Pages/MCP failures; generated-content failures use the separate
microsite health store. Draft/version/approval ledgers record actor/action/time;
logs exclude source, tokens and record contents.

## Release checks

Run the MCP regression suite, TypeScript, both Worker dry-runs and
`npm run check:cloudflare-release`. Deployment is separate for Pages, the primary
MCP and the content Worker. After release run the read-only
`node scripts/check-deck-mcp-live.mjs --microsites`; business mutations belong
only in isolated fixtures. Native Business-chat follow-up/embedding still needs
the user's acceptance test after reconnecting.

## Verified release — December 1, 2026

- Source: `codex/microsites-primary`, implementation commit `1ec3080`.
- Pages: `bf95d217-c294-401e-8cff-20c44bf23763` (production `main`).
- Primary MCP Worker: `7f8ae36c-1990-4f01-b560-476bfb79980b`.
- Content Worker: `cad81597-7af0-4200-bc41-feb6d8fcbfaf`.
- 57 MCP/API/OAuth regression and microsite tests passed; TypeScript, Worker
  dry-runs and the Cloudflare website release check passed.
- Local browser QA used the real admin component and shared HTTP commands with
  isolated fixtures: listing/details, title save, private preview and publishing
  a saved draft passed. No production business records were mutated by tests.
- Live primary MCP checks found 43 tools; original JPEG gallery, production URL
  availability, live Mux search and exact public asset selection passed. Existing
  Deck/video/client reads, renewal/rotation and revocation passed.
- The production Pages deployment retained all 22 secret bindings and its
  existing database/archive bindings. New D1/R2 resources are separate; the R2
  public domain is disabled and it has no custom domains.
- Unrelated in-progress Mux UI/MP4 changes were excluded from the release.
  The isolated test endpoint and its existing pages were not redeployed/migrated.

Reconnect and approve the new publishing permission before the first Business
chat trial. Real ChatGPT follow-up execution and the first approved production
microsite remain the user's acceptance test.

## Missing-permission recovery

A connection authorized with only `tg:personal` cannot use microsite tools.
Microsite tool failures now include an `insufficient_scope` OAuth challenge
(`_meta["mcp/www_authenticate"]`, including an error description, required scopes
and the current server's resource-metadata URL). This lets ChatGPT request
explicit `microsites:manage` consent instead of only displaying Permission denied.
The challenge covers page tools, the inspiration gallery and the draft/video
widget adapters. It does not edit tokens, sessions or invitation permissions.
Teammates need a fresh invitation code when reconnecting because invitations are
single-use. Approval creates a new grant; existing Deck access remains usable.
No tool schemas, HTTP business contracts, database schema or website changes are
required. Only the primary MCP Worker needs deployment.

Permission-recovery update verified December 1: primary MCP version
`db536163-aed2-4605-966d-8a7e7f66b01f` (server 0.9.1). All 58 tests passed,
including an invited teammate denied under the base scope, rejection of the
used invitation, approval with a fresh invitation and the microsite scope, and
refresh preserving that new scope. TypeScript and Worker dry-run passed. Live
checks verified the base-scope OAuth challenge, approved microsite reads/Mux
selection and normal Deck operations, rotation and revocation. No existing
teammate grant was edited and no business records were changed.


## Picker, queued edits and draft Trash — December 1, 2026

The Mux picker uses thumbnail result cards, compact removable selected rows below
results, a full-width placement field and a solid **Use selected videos** action
at the bottom. It preserves selection/placement through search and pagination,
and rechecks exact assets before sending the brief.

Apply only `workers/microsite-content/migrations/0002_draft_trash.sql` to the
dedicated microsite D1 before deploying the primary MCP Worker and Pages. The
content Worker executable is unchanged; revoked ticket rows invalidate old links.
No historical TG_DATA migrations, media changes or scope expansion are required.

Workbench v3 adds the batch tool; v2 is retained for frozen client metadata.
Refresh the primary TG app's tool metadata, start a new chat and reopen its
preview for the new UI. Already-authorized publishing connections need no
reconnection. Failed follow-up messages retain the list and reuse its receipt.
The local host fixture verifies widget interaction and shared commands, not the
Business model's interpretation of arbitrary edit instructions.


Verified refinement release:

- Implementation: `1f371fa`; primary MCP 0.10.0 deployed as
  `320ec078-1def-4c91-a19f-e170aad6d661` (44 tools).
- Production Pages: `c452ff50-8341-40ef-a703-5737d3089914`; all 22 secrets,
  database and archive bindings retained. Only the dedicated Trash migration
  was applied; content Worker and isolated test endpoint were not redeployed.
- All 60 isolated MCP/API/OAuth tests, TypeScript, Worker dry-run and Pages
  release checks passed. Browser fixture QA verified the solid bottom video
  action, selection removal, two queued edits in one revision, retained queue
  after a simulated host failure with one reused receipt, and admin Trash/restore.
  Local thumbnail network loading was unavailable; existing live Mux search and
  public asset selection passed read-only checks.
- Production OAuth refresh rotation/revocation, 44-tool discovery, gallery,
  URL checks and Mux reads passed; admin HTML returned 200, anonymous admin API
  401, and a nonexistent public slug 404. No live business mutations were tested.


## Larger local-site imports — December 1, 2026

Existing draft/page file fields and scopes remain unchanged. Binary assets use
base64; local fonts and license text are supported. Complete replacements, CAS,
retry receipts, atomic audit, private previews and explicit publication approval
still apply to imported sites. No new endpoint or tool is needed: use
`save_page_draft` or the existing `save-draft` HTTP action. File arrays now allow
64 entries, 1 MiB per decoded file and 8 MiB total; wire JSON is limited to 12 MiB.
Only authenticated MCP publishers receive that larger transport allowance.

Draft source and save receipts larger than 64 KiB use immutable objects in the
private microsite R2 bucket; D1 keeps small references and authoritative revision,
retry, owner and audit records. Source objects commit before the atomic D1 pointer
transaction. Failed/conflicting saves may leave unreferenced private objects, but
never advance the draft or published page. Old inline D1 snapshots remain readable.
No database migration is required. Deploy the content Worker, primary MCP and
Pages before importing. Keep content Worker changes in sync so it can resolve
private large-draft snapshots.

Refresh plugin metadata/new chat for the larger file schema; existing grants need
no scope expansion or reconnection. Large image bundles can make tool responses
substantial; preserve binary content exactly when sending full replacement files.


Verified large-bundle release and authorized import:

- Source commits `f78adf8`, `318e02c`; primary MCP 0.11.0 version
  `91350f4e-2d53-4686-bd36-050045265324`, content Worker
  `102d83ec-5140-492f-a68f-8a61f1a6f8b0`, production Pages
  `e4c4433c.trantergrey-site-git.pages.dev`. No database migration.
- All 61 MCP/API/OAuth tests, TypeScript, both Worker dry-runs and the Pages
  release build passed. The large-bundle test crosses the MCP SDK's former
  4 MiB default, verifies private R2 snapshots, authorization, retries, source
  preservation, preview, storage failure isolation, publication and asset reads.
  Live read-only OAuth renewal/rotation/revocation and all 44 tools passed.
- The user-authorized BGCGA proposal was imported as private draft
  `24b99d3c-c35c-4eb5-b060-fbf8902097dd`, with provisional slug
  `bgcga-proposal`. This is not URL approval or publication. All 34 files were
  read back and verified. Original local project was left unchanged.
- Import preparation bundled DM Sans WOFF2 files and its OFL license. Dynamic
  concept imagery now resolves through an inert template's image references,
  allowing both the inline private preview and normal published relative assets
  to work. Browser QA verified concept dialog images and close interaction.
- A local packaged source/checksum receipt is retained under ignored
  `data/microsite-imports/bgcga-proposal-2026-12-01/`. Import was through the
  authenticated shared save-draft command; no raw production SQL or public write.


## Chat context protection — December 1, 2026

MCP `get_page_draft`, `save_page_draft` and `get_page` no longer return complete
source/binary payloads to the model. They return metadata and a `fileManifest`
(path, encoding, decoded byte count, text character count). The trusted preview
loads its own private capability; its images/fonts never need to enter chat.

This intentionally changes the model-facing source-read contract. Refresh plugin
metadata and start a new chat; an already exhausted chat cannot be repaired by a
server deployment. Existing scopes and stored drafts are unchanged.

For text reads use `sourcePath`, `sourceOffset` (default 0) and `sourceLimit`
(default 6,000, maximum 12,000 characters) on the existing get tool, and follow
`source.nextOffset`. Binary reads through these model-facing tools are rejected.
Stored source is untrusted reference data. Full source remains available to the
authenticated HTTP API/admin because those responses are not placed in model
context; this is a presentation-specific adapter difference.

`save_page_draft` / HTTP `save-draft` now also accept `edits:[{path,content,
encoding:"utf8"}]` for an existing draft, with current `expectedRevision` and
UUID `requestId`. Each named text file is replaced, omitted files/assets are
preserved. Duplicate paths, text replacement of binary assets and simultaneous
`files`+`edits` are rejected. `files` retains its complete-replacement meaning.
To start an edit draft from a published page, provide `pageId`, title and unchanged
slug without files; the server copies the complete source and assets privately.
Retry/CAS/audit and explicit publication approval apply to both paths.

The 44-tool inventory is unchanged. Preview widgets consume the same ID/revision
metadata as before; there is no need to send source into widget metadata either.


Context fix verification: all 61 tests, TypeScript, MCP dry-run and Pages release
checks passed. Primary MCP 0.12.0 deployed as
`2ef3c814-b97c-43f4-b606-7768df57b45e`; Pages context adapter deployment
`82ea8c4c.trantergrey-site-git.pages.dev`. The actual BGCGA draft's preview
response is 3,630 bytes with all 34 files represented by metadata, no encoded
asset data, and a verified 6,000-character paged text read. Existing live reads,
OAuth renewal/rotation and revocation passed. Draft content was not mutated by
the verification. The Microsites admin presentation also adopts TG dark panels,
red active controls, mono labels and sufficient header clearance; this UI-only
change needs no new API endpoints, tools, scopes or migrations.


Admin styling verified in the exported production build using local read-only
fixture responses: header clearance, dark draft list, selected state, preview
panel and primary/destructive action styling passed browser QA. Safari was in
active use, so its live tab was left alone. Production Pages canonical deployment
`2263b6c1-37d6-4d9b-a12a-13c0e228ee01` serves source commit `37d514e` and retains
all 22 secrets. An unauthenticated programmatic HTML check was rejected (403);
no protection was changed to bypass it. The content Worker was unchanged.


## Larger editor workspace and dictation — December 1, 2026

Workbench v4 opens a 680px preview (smaller layouts 640/560px), a sticky edit
panel beside it on wide screens, and a separate panel below on narrow screens.
**Taller preview** increases height to 960px (900/800px on smaller layouts).
**Hide edits** gives the preview full width; selecting an element reopens the
panel. The edit queue and entry survive layout/fullscreen changes and draft
refreshes at the same revision. **Expand editor** requests host fullscreen when
advertised; **Back to chat** returns inline. A host may keep the editor inline.

**Dictate change** uses browser SpeechRecognition/webkitSpeechRecognition from
an explicit user click, appends to existing text, shows interim/final words and
offers Stop dictation. Review text, then Add to change list and Send changes.
It never adds/sends/publishes automatically. Text has the existing 2,000-character
limit; active dictation locks conflicting queue/target edits. Recognition stops
on teardown, page hide or visibility loss; no auto-restart.

Only v4 requests `_meta.ui.permissions.microphone`; legacy v2/v3 do not. Hosts
may decline the permission. Feature/policy detection and recognition errors
provide a device-dictation/typing fallback. Browser speech services may process
audio remotely. TG has no audio upload/transcription endpoint, audio storage or
new provider credential. Generated microsite frames retain microphone=() and
receive no microphone capability. Real host/browser microphone acceptance still
needs the user's trial; browser QA uses a simulated recognition adapter.

All 44 tools/business contracts/scopes remain unchanged. This presentation change
requires only the primary MCP Worker deployment, not Pages or the content Worker.
Refresh primary TG app metadata, start a new chat and reopen the preview for v4.
Source references: [MCP sandbox permissions](https://apps.extensions.modelcontextprotocol.io/api/interfaces/app.McpUiResourcePermissions.html),
[host display modes](https://apps.extensions.modelcontextprotocol.io/api/classes/app.App.html#requestdisplaymode),
[SpeechRecognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition).


Workspace/dictation verification: implementation `5751cb5`; primary MCP 0.13.0
version `8767a21a-7227-42ed-afeb-b1a760b10c10`. All 61 tests, TypeScript, widget
JavaScript syntax and Worker dry-run passed. Browser fixtures verified wide and
narrow layouts, taller height, hide/reopen controls, host fullscreen/return with
queue retention, simulated spoken text appended to typing, stop/review, one
combined spoken/typed submission, permission-denial text retention and unsupported
browser fallback. No real microphone was accessed. Live read-only checks passed
v4 microphone metadata, v3 compatibility, generated-preview microphone denial,
compact BGCGA result size, 44-tool inventory and OAuth renewal/revocation.
No business records were changed by these verification calls.


## Preview interaction refinements — December 1, 2026

Workbench v5 uses an icon-only microphone with changing accessible name/title,
pressed/recording state and the existing dictation lifecycle. The v4 URI remains
a compatible alias with its existing microphone permission; v2/v3 retain their
original permission declarations. No OAuth scopes, tools or write contracts change.

Hold Space outside text-entry controls to pause edit interception and use the
site's buttons/dialogs. Release restores the explicitly selected edit mode.
The child preview and trusted editor synchronize this temporary state through
the existing source/nonce-checked message bridge. Blur/visibility loss releases
the shortcut. Cross-origin embedded players cannot forward their key-up events;
returning the pointer from the frame or a 10-second safety lease restores editing
if release was lost (ordinary key repeats renew the lease). Input/contenteditable
Spaces remain normal text.

The hovered original element retains its green outline, gains a 3.5% green tint
and leaves the surrounding draft viewport 9% dimmer. Only one element is marked;
a pointer-transparent shadow-DOM overlay tracks scroll/resize and moves inside
open dialogs so it does not cover controls or change source layout. It clears
while interacting or leaving the preview. The bridge is injected into private
previews only; stored source and published pages are unchanged.

Deploy both the primary MCP and the content Worker; Pages/API contracts are
unchanged and need no new endpoint or migration for this presentation-only work.
Refresh TG metadata/new chat for v5 and reopen the draft to obtain a freshly
instrumented preview.


Interaction release verified: source `7e2f4e0`, primary MCP 0.14.0
`a38d9d41-e6f0-4b70-95a7-af8838e3c3aa`, content Worker
`fec29ad6-8b9e-45d4-9bb3-bc9a78434e3b`. All 61 tests, TypeScript, both Worker
dry-runs and widget/bridge JavaScript syntax passed. Browser fixture QA verified
icon-only mic start/stop by mouse and Space, hold-Space native button/modal
interaction, release restoring selection, normal Spaces in site/editor inputs
and single-element spotlight including an open dialog. Speech stayed simulated.
Live read-only checks verified v5 UI, v4 microphone compatibility, compact draft
metadata, updated private Space/spotlight bridge, unchanged generated microphone
denial, 44-tool discovery and OAuth renewal/revocation. No draft source or live
page content was changed by verification.


## Shared team microsite drafts

At the owner’s explicit request, all active drafts, including existing imports, are shared across authorized TG microsite connections. `pages:read` permits listing, reading and obtaining a private preview; edits and publication still require `pages:publish` (MCP `microsites:manage` consent). Base-only MCP grants gain no access. The same shared commands serve the website, scoped HTTP API and MCP. Private means unpublished, not limited to the creator. Creator provenance remains unchanged and each edit is audited under its actual actor, with actor-scoped retry receipts and required current revisions preventing stale overwrites. Trash/restore and Trash listing remain verified website-admin operations. Preview capabilities remain short-lived and bound to the requesting session, independently revocable. Publication still requires separate explicit approval. No schema migration, OAuth scope change or reconnection is needed for already-authorized microsite users; refresh MCP tool metadata and start a new chat for updated instructions.

## Local Pitch Pages setup

`npm run dev` initializes only local `MICROSITE_DATA` from the idempotent
`workers/microsite-content/schema.sql` before starting the servers. Existing
local pages and drafts are preserved. Local storage is separate from production;
this does not import production pages or drafts. The admin list reports load
failures without presenting a false empty state or a zero-record count.

## Admin presentation templates

Admin → Pitch Pages includes four presentation-format references: Standard
microsite, Slide deck, Continuous timeline, and Continuous wiki. Small static
thumbnails link to working previews at `/pitch-templates/{format}/`. All names,
copy and abstract illustrations in those previews are fictional filler;
no client proposal source, asset IDs or video playback links are included.
They are unlisted/noindex static examples, not draft records or published `/p/`
pages. They require no database migration.

**Use template** opens a reviewable, selectable starter prompt with **Copy
prompt** and a keyboard-copy fallback. The prompt explicitly limits reuse to
design/layout/structure, gathers a new name and brief, requires new content and
branding, and uses the existing private-draft/explicit-publication-approval flow.
The continuous wiki is the final all-content-visible version with smooth anchor
navigation and scroll-based highlighting. The timeline retains inline expansion,
contained vertical scrolling, and offscreen collapse with position compensation.

This gallery is presentation-only guidance in the website admin. It does not add
a business command, change API/MCP tool contracts, or add a sixth original design
reference to `get_design_options`. Scoped API and MCP create/edit commands remain
unchanged; the copied prompt is self-contained and directs the selected format
through the existing draft workflow. No plugin refresh or reconnection is needed.
Shared prompt definitions live in `lib/pitch-templates.ts`; generic previews and
thumbnails live in `public/pitch-templates`. `scripts/build-pitch-template-previews.mjs`
regenerates placeholder markup/media using the checked-in timeline interaction
and stylesheet files. It never reads a live or local client proposal.

The slide-deck preview and starter prompt use a 320 ms directional horizontal
transition: forward enters from the right/exits left, backward reverses it.
Overview jumps follow the same direction. Controls stay stationary; outgoing
slides are inert/hidden from assistive technology during motion, interrupted
transitions settle safely, and reduced-motion viewers get instant navigation.
This changes the template reference/prompt only, not existing saved proposals.

The slide reference now demonstrates 14 editorial compositions (cover, agenda,
full-bleed feature, statement/panorama, reversed editorial split, concept grid,
collage, portrait gallery, mosaic, framed image, process triptych, roadmap,
outcomes statement and closing) in the existing blue/ink/white palette.
`scripts/pitch-slide-layouts.mjs` defines those generic compositions; the starter
prompt instructs authors to choose layouts to fit new content rather than repeat
a text-left/image-right split. The admin thumbnail previews this variety.

Timeline and wiki previews mix single images with three main-flow galleries
(a three-image strip, asymmetric trio and four-image grid), plus three oversized
title-only moments with no imagery. Timeline title moments place the heading above
the continuous line and the supporting copy below it. Wiki gallery thumbnails enlarge in an
accessible dialog; timeline galleries still expand their point inline. The
continuous navigation, contained overflow and offscreen-collapse behavior are
retained. Starter prompts ask for the same deliberate variation with new content.
`scripts/pitch-flow-layouts.mjs` defines these generic compositions.

Every copied starter prompt includes the shared numbered design rule list from
`pitchTemplateDesignRules` and its selected format's `pitchTemplateFormatRules`
in `lib/pitch-templates.ts`. These carry forward approved content/branding,
composition variety, bounded galleries and supporting media, comfortable padding,
soft or dotted separation, accessible motion, Safari/mobile review and static
asset versioning. Format rules also preserve timeline title placement, inline
expansion, contained vertical overflow and stable offscreen collapse; wiki's full
reading flow and scroll highlighting; and varied, directional slide layouts.
Update these lists alongside future approved template design decisions.


The four formats can also be requested in chat. `list_pitch_templates` opens a
separate inline tabbed MCP app; `get_pitch_template` retrieves one full prompt
and its rule lists. The chooser can send the selected prompt into the chat,
with a copyable fallback. GET `/api/internal/v1/microsites?kind=templates`
(and the session admin equivalent) lists the same four entries; adding
`templateId=timeline` returns that full template. Existing `pages:read` applies.
No page writes or publication occur through these reads or chooser actions.

## Image sourcing, provenance and publication review

All four starter prompts now require retrieving original images from their source
pages (search thumbnails are discovery only), inspecting originals, normalizing
camera orientation, and targeting 2 source pixels per CSS pixel in **both**
dimensions of the maximum crop. If no suitable image is available, request an
approved asset or use a smaller/text-led composition. No search provider or
arbitrary server-side URL fetcher is introduced. Original acquisition remains the
authoring client's responsibility; private previews still require bundled assets.

The shared commands return `imageReview` on draft/page reads and draft saves.
It contains actual header dimensions, byte counts and SHA-256 for each bundled
JPEG/PNG/WebP, source declarations, warnings, blockers and a `reviewId` bound to
all normalized file paths, encodings and contents. The compact MCP projection
includes this report without image bytes. Existing HTTP reads retain full files.
Unknown/truncated headers warn; header inspection is not a full image decode.
The private preview adds an isolated, fixed **Image quality** control that checks
image decoding and actual rendered size/crop against device pixel density after
load, resize and layout changes. It never affects published markup or page flow.

Store the following UTF-8 file alongside the proposal as `pitch-images.json`:

```json
{"version":1,"images":[{"path":"assets/hero.jpg","sha256":"<64 lowercase hex characters from the stored bytes>","origin":"web","originalUrl":"https://example.com/original.jpg","sourcePageUrl":"https://example.com/media/","credit":"Owner / photographer","usage":"pending","usageNote":"Private reference; publication permission pending.","displayWidth":1000,"displayHeight":625}]}
```

Origins are `web`, `supplied` or `generated`. Web imagery requires both source
URLs; supplied/generated assets can omit them. URLs must be permanent HTTPS
without credentials/query/fragment. Credit, usageNote, placement and the exact
image SHA-256 are required. Usage is `pending` until the team confirms permission,
then `approved`; online availability, template choice and draft approval do not
establish rights. This records an accountable team declaration, not an automated
legal/license verification. The manifest ships with static files; never include
private credentials or sensitive approval notes. No new database migration.

Drafts save with warnings/blockers so research and review can continue privately.
All publishing paths (direct publish/update, saved draft, retained-version restore)
reject missing/malformed/stale provenance, pending usage, missing image references,
inline rasters and external imagery (existing Mux thumbnails remain permitted).
Local SVG graphics are exempt from raster/provenance checks. Dynamic JavaScript,
SVG content and provider thumbnails still require visual review; arbitrary static
HTML/CSS/JS cannot be completely analyzed by the header/reference checks.
Undersized originals, thumbnail-looking URLs and unknown dimensions warn. After
reviewing the actual images/crops and any warnings, include `imageReview` equal to
the report's current `reviewId` **in addition to** existing explicit publication
approval, expected revisions and durable retry ID. A different file invalidates
review. Warnings can be accepted; pending usage/source blockers cannot. Historical
pages are not changed or unpublished; their next publication must satisfy review.

Admin shows local image thumbnails, dimensions, source credit/approval and warnings,
and requires a review checkbox before publication. Retained versions are read with
`get_page({id,version})` or HTTP `GET ?id=...&version=...` to review that exact
version's images/report before restore; unknown/cross-page versions are rejected.
The live page revision and separately selected `reviewVersion` remain distinct.
An old version with missing provenance must first be recreated/remediated as a
private draft rather than published by bypassing the gate.

`save_page_draft` / HTTP `save-draft` adds optional `assetEdits`, a partial array of
`{path,encoding:"base64",content}` for JPEG/PNG/WebP only. It requires an existing
current draft revision, may accompany text `edits`, preserves omitted files and
assets, and uses existing atomic guards, audit and actor-scoped retries. Duplicate
paths and mixing partial edits with complete `files` replacement are rejected.
Existing `edits` stays UTF-8 only; complete `files` semantics are unchanged.
Update metadata SHA-256 together with replacement bytes. The combined bundle
retains 64 files, 1 MiB/file, 8 MiB decoded and 12 MiB request limits.

Release Pages, the MCP Worker and the content Worker (private rendered checks).
No scope, tool count or renewal/revocation changes. No teammate connect codes or
OAuth reconnection needed. Refresh plugin metadata and use a new chat for the
additive schema, review guidance and starter prompts. Existing clients without
image-review support can keep drafting; publishing images returns a review error
until they send the current digest and resolve blockers. Application deployment
does not itself publish any draft. Deployment status is recorded in the handoff.

To remediate a retained version without reconstructing binary files, create a
new private draft with `pageId`, optional `pageVersion`, title/unchanged slug and
requestId, omitting files/edits. The server verifies that the version belongs to
that page and copies every file. `pageVersion` cannot be combined with edits,
complete files or an existing draft. Admin offers **Create edit draft of this
version** during retained-version review. This never changes publication.

## Full-page previews for signed-in teammates

Pitch Pages management adds **Open full preview**, which opens the stable website
URL `/admin/pitch-preview?draftId=<UUID>` in a separate tab. Every visit checks a
verified team website session and `pages:read`; unauthenticated visitors return
through login, scoped integration bearers cannot enter this website wrapper,
and missing/trashed drafts return 404. Sharing the wrapper URL requires each
recipient to sign in. No draft source is served or executed on the website origin.

The wrapper uses the existing short-lived private preview capability in an
`allow-scripts allow-same-origin` iframe on the separate content Worker. It fills the browser width
and remaining height below a compact private-preview bar. **Reload latest** rereads
the current draft and renews the capability. A loaded preview continues displaying
after its 15-minute capability expires; reload via the authenticated wrapper to
renew it. The underlying temporary content URL retains the existing bearer-link
semantics; this feature does not make that capability public or permanent.

Responses are private/no-store, noindex and no-referrer, with restrictive CSP,
cross-origin isolation from the website and disabled device permissions. Shared rate limits
and privacy-safe Connection health monitoring cover the wrapper. HEAD authenticates
and checks existence without minting a ticket. No business write, publication,
new permission, migration or MCP tool is introduced. This is an admin presentation
convenience over the existing API/MCP draft preview capability. Same-page anchors
remain native hash links; cross-file preview links retain their section hash.
Release Pages and the content Worker for the controls and anchor fix; existing
connections do not require refresh or reconnection for this presentation change.


### Safari nested video regression (December 9, 2026)

The previous opaque-origin sandbox (`allow-scripts` alone), inherited by nested
Mux players, showed posters but did not start playback on Safari. An isolated
fixture reproduced the failure; retaining the content origin made the same
player advance past six seconds. Chromium playback alone missed this regression.
The shared `lib/pitch-sandbox.ts` policy now covers public wrappers, public and
private response CSPs, admin previews and all workbench generations. Keep both
ancestor sandbox attributes and the response CSP aligned: either can impose the
opaque origin again. This changes rendering only; no API/MCP schemas, scopes,
visibility or publication records change. Release Pages, content Worker and MCP
Worker together. Existing published pages benefit without republishing.

Regression checks assert origin retention in public/private CSP and wrappers,
reject unsafe content-origin configurations, and retain framing/auth/revocation
checks. For releases affecting this policy, actually press Play in Safari on the
published page and confirm its timer advances; poster/HTTP checks are insufficient.
Also test Chromium, full draft preview, fullscreen and responsive containment.
Host-imposed ChatGPT App sandbox restrictions remain outside our control; the
website full preview is the supported fallback if a host restricts playback.

## Outbound proposal links

Published HTML and private draft previews use the same link preparation. External
HTTP(S), mailto and tel anchors open a separate context with `noopener noreferrer`;
local files and section fragments retain their navigation. Links inserted by page
scripts receive the same treatment on activation. Both iframe and response CSP
sandboxes permit popups and allow their destinations to escape the proposal's
sandbox: otherwise watch pages, Drive, PDF viewers and email handlers can fail.
Top navigation, forms and network connections in generated content remain blocked.
This presentation behavior applies when serving all retained/published source,
without rewriting stored versions or requiring individual republication.

Deploy Pages, the content Worker and the primary MCP Worker together because each
can emit a sandboxed frame. No endpoints, tools, scopes or grants change; no plugin
refresh or reconnect is required. Regression checks cover sandbox parity, published
and preview link preparation, dynamic anchors and preserved local navigation.

## Quiet draft editing and recoverable loading (December 14, 2026)

`get_page_draft` and `save_page_draft` retain their names, inputs, revision checks,
partial edits, retry receipts and result shape, including private preview metadata,
but no longer advertise a UI resource/output template. Background reads, source
chunks and saves therefore do not request new app tabs. `open_page_draft` is the
additive, read-only editor-opening tool with the same microsite consent. Call it
once after the first save, or on an explicit request to reopen a closed editor.
Never call it for background reads or after each save.

Workbench v6 checks the current draft every ten seconds while visible, using the
quiet read tool, and renders a changed revision inside the existing editor. It
preserves unsent change lists and detects stale selections. Closing the editor
stops checks. Preview readiness and initial host data have 15-second watchdogs;
missing data or a failed preview provides an in-place Retry control. Host calls
time out after 25 seconds, including the OpenAI bridge. Both standard MCP
notifications and OpenAI `toolOutput` / `toolResponseMetadata` globals, including
late `openai:set_globals` delivery, are supported. Duplicate initial results
do not clear queued edits. v4/v5 resource aliases serve the repaired editor;
v2/v3 remain legacy compatibility views.

Release the MCP Worker; no database migration, Pages/content Worker deployment
or OAuth scope change is required. Refresh plugin tool metadata and start a
new chat: an existing chat may retain the old preview-opening tool definitions.
Existing publishing grants do not need reconnection. Automatic reuse of tabs
opened explicitly by the host remains host-controlled; this fix removes UI
requests from background work rather than attempting to close user tabs.

Browser regression: install Playwright in an external temporary directory, then
run `TG_PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs node scripts/test-deck-mcp.mjs`.
This opt-in Chromium test uses the production MCP/content handlers with isolated
in-memory databases and object storage. It covers format/slug lookup, draft
creation, three queued edit/save/refresh rounds in one tab, fixture publication
and unpublication, both host data interfaces, missing/late data, stalled initialization and tool/follow-up calls, and preview
retry. Chat-host routing and model generation are simulated; actual teammate
chat acceptance remains a distinct check. The regular suite always asserts quiet
tool metadata, scopes, revision conflicts and source preservation.

December 14 release verification: primary MCP Worker version
`d0923f09-5d55-4c09-a406-36da2b0a1ae4` (server 0.17.0) includes this fix.
All 72 production regressions, including the opt-in real Chromium fixture
workflow, passed; TypeScript, Worker dry-run and diff checks passed. The browser
kept one tab through three change/save cycles and recovered in place from missing
or late data, a stalled handshake, stalled read/follow-up requests, tool errors
and a failed content preview. Publication/unpublication were tested only against
isolated in-memory fixtures. Actual teammate-host tab management and generated
page content still need acceptance in a fresh chat after metadata refresh.
Read-only production smoke also passed: 47-tool discovery, quiet draft metadata,
v6 recovery resource, microsite/template/gallery/Mux reads, OAuth refresh rotation
and revocation. The smoke connection was revoked; no production business records
were changed.

## Floating prompts in the v7 private draft editor

Select a page element to open a prompt at the clicked position. The prompt follows
the element during scrolling and resizing. Add the entry to queue more changes,
or submit the current entry directly. Select a queued element again to revise
its prompt. Selecting another element keeps the current instruction in the queue. The ordered queue is available below the preview. The toolbar above the preview includes edit mode, Hide/Show prompts, refresh and preview controls. Submit changes sits beneath the preview at the right edge. Hold Space over the preview for temporary interaction or switch edit
mode off for longer navigation. Closing the preview collapses it and requests
inline mode when expanded. Submitting sends one private change request through
the existing MCP flow. No permission or publication changes are involved.

The private draft editor reveals a Mux library search when an element change contains the word `mux` (case-insensitive). It calls `search_microsite_videos` and verifies the selected asset with `get_microsite_video` before adding its title, exact asset ID and public embed URL to the editable change request. Preview opens a single inline Mux player beneath the result. Choose verifies the asset again and adds it to the change. This editor shortcut uses the existing scoped video reads and change-list contract.

## Draft editor file drops

In edit mode, drop files on an element, choose their presentation, optionally describe the change, and submit the queue. One photo offers text wrapping, placement above or below, and a thumbnail popup. Multiple photos offer a thumbnail popup gallery, captioned medium images, a full-width carousel or a custom layout. A document offers a section update, download button, preview and print, or conversion to PDF. The editor accepts JPEG, PNG and WebP photos and one PDF, DOCX or TXT document per drop. The existing bundle limits apply (1 MiB per prepared file, 8 MiB total). Larger photos are resized in the browser. Files stay in the editor until submission. The assistant uses the original document for content or conversion, or imports the requested display assets with the revision-checked save. Public image review still applies.

The anchored prompt also accepts drops directly and includes **Choose files…**. The picker uses the same placement and queue as a page drop. The prompt identifies unsupported files or a drop with no readable files.
