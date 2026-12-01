# TranterGrey Microsite Test

This is a separately deployed test integration. It does not access or publish to TranterGrey.com, the live Deck, videos or Client HQ. Test pages use public, unlisted Workers URLs. Use test content; password protection and permanent deletion are not implemented.

## Connect in your Business workspace

1. Open ChatGPT in Chrome and select the TranterGrey Business workspace. Use a workspace owner/admin account to create the custom integration.
2. Open **Plugins → + → Add custom MCP server**. If your workspace has the older interface, use **Settings → Apps → Create**.
3. Enter:
   - Name: **TranterGrey Microsite Test**
   - MCP URL: `https://tg-microsite-test.t-jackson.workers.dev/mcp`
   - Authentication: **OAuth**
   - Leave optional OAuth client ID/secret blank; this server supports dynamic client registration.
4. Review the test permissions and create/install the plugin. When the test authorization page opens, paste the contents of the local **`data/microsite-test-access.txt`** file. This is a separate test-only code; do not use an existing production TG invitation or the production owner's code. Never enter a ChatGPT or Google password here.
5. Start a **new chat**, select **@TranterGrey Microsite Test**, and ask: **“List the existing test pages.”**

Expected inventory: `publish_page`, `list_pages`, `get_page`, `update_page`, `unpublish_page`, `restore_page`, `check_page_slug`, `get_design_options`, `save_page_draft`, `get_page_draft`, `request_page_change`, `search_microsite_videos`, `get_microsite_video`. `request_page_change` and `get_microsite_video` are app-only helpers. If you see Deck/video/client tools, you connected to the existing production integration instead. If tools were scanned before a server update, refresh the integration's tool metadata and start a new chat.

Current OpenAI guidance: [connecting custom MCP servers](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt). The company workspace must permit custom MCP connections. This setup does not require a separate Developer Mode toggle in the current Plugins interface.

## Start a microsite

Refresh/rescan the existing **TranterGrey Microsite Test** plugin’s tools and start a new chat after the onboarding update. The endpoint, OAuth scopes and existing grants are unchanged; a new invitation/code is not needed for this update. Ask: **“I want to start a microsite.”**

The MCP instructions guide ChatGPT through this order, using answers already supplied instead of repeating questions:

1. Ask **“What would you like to name the page?”**
2. Generate a short descriptive path, usually 2–5 meaningful words, and call `check_page_slug` **before suggesting it**. The check includes every existing test page, including unpublished ones.
3. Show the checked `/p/slug/` path and actual test-host URL. Ask the user to approve it or change it. Check any alternative before suggesting it. Stay on this step until approved.
4. Ask for a short brief: purpose, audience, sections/content, imagery/videos, interactions and must-haves. Wait for the brief.
5. Show the five fixed design references with `get_design_options`. Let the user choose, blend options, provide another direction or accept ChatGPT’s recommendation.
6. Build with `save_page_draft`, preview and revise using the inline edit mode. Recheck the path and obtain **separate explicit approval to publish the finished content** before calling `publish_page`. If the path has become occupied, propose another checked path and get approval again.

The starting library contains exactly the five user-provided JPEGs:

| ID | Choice | Design/flow cues |
| --- | --- | --- |
| `editorial-presentation` | Editorial presentation | Oversized section numbers, white space, asymmetric text/photo grids; intro → approach → work → results |
| `immersive-campaign` | Immersive campaign | Photographic/video hero, bold type and interactive moment; hero → challenge → gallery → CTA |
| `bold-product-story` | Bold product story | Product imagery, visible grids and a bright accent; statement → product → story → features |
| `clean-service-profile` | Clean service profile | Large headline/portrait, fine rules, restrained green accents; intro → credibility → services → CTA |
| `monochrome-showcase` | Monochrome showcase | Split black/white hero and alternating spotlights; hero → featured cards → details → contact |

The original images are versioned with the test Worker as private asset bindings. The authenticated read tool returns original MCP JPEG image blocks and a fixed gallery component with labels and flow notes; direct unauthenticated image paths return 404. The component displays those exact image blocks, with full-reference expansion. ChatGPT must not search for replacements or build a substitute selector. The previous model-assembled selector showed unrelated images and a broken thumbnail despite the tool supplying the correct originals. The pictures supply design inspiration; new sites use their own branding, text and assets. No gallery search, external inspiration integration, template engine or admin builder is involved.

`check_page_slug` is read-only and returns exact availability, `/p/` path, actual test URL and check time. It does not reserve a path, expose occupied-page contents, or check production TranterGrey.com. Publication still atomically enforces unique slugs. A collision during publication must return to checked-path selection and approval; never silently substitute a URL.

The sequence is delivered through MCP server instructions and tool descriptions. It guides ChatGPT’s conversation; it is not a cryptographic attestation of human approval. Draft source and revisions are now persisted separately from published pages. The server separately enforces scopes, input validation, retries, conflicts and atomic slug uniqueness. No new required publishing fields or changes to existing records were introduced.

## Test limits

- 16 files maximum; 16 KiB per file; 20 KiB decoded source total.
- 32 KiB for the entire MCP request, including JSON escaping and envelope. A self-contained file under 10 KB is a good first test.
- Static HTML/CSS/JavaScript, selected image/font types, JSON; no server code or runtime build.
- Use relative asset URLs and bundle dependencies. Fetch/XHR, service workers, forms, cookies/storage and unrestricted third-party resources are blocked or unsupported by the sandbox.
- No password protection, permanent deletion, TG admin management screen, large-archive ingestion or verified employee-email attribution. All connections using the test code act as the test publisher.
- Native Sites export is not established. This trial tests conversational generation/preview plus direct tool transfer. A Codex-generated bundle or hosted example is not proof of the standard Business-chat workflow.

## Deployed isolation

| Resource | Test target |
| --- | --- |
| MCP/OAuth/trusted page wrapper | `tg-microsite-test.t-jackson.workers.dev` |
| Sandboxed generated content | `tg-microsite-test-content.t-jackson.workers.dev` |
| Page metadata and redacted health | `tg-microsite-test-data` (`2621f788-59b1-46e2-8c27-5196071253c3`) |
| Separate OAuth store | `tg-microsite-test-auth` (`cd0ebb83-b5d9-4b38-ac3c-5d79d16147e4`) |
| Private files | `tg-microsite-test-files` (R2 public domain disabled; no custom bucket domains) |

The content Worker has no OAuth/production bindings. The MCP Worker exposes 13 test tools: the previous eight plus five draft/editor/video-picker tools (two are app-only). No TranterGrey.com routes or production configuration were deployed. The test login uses the existing TG OAuth implementation with its own issuer, resource audience, store and secret; the reused scope label `tg:personal` belongs to this distinct test server. Production grants cannot authorize it.

Source/configs live under `experiments/microsite-publishing/`. Secrets are excluded by the existing `data/` ignore rule and stored in local files with mode 0600; deployed secrets use Worker secret bindings. Do not commit or share the test code. Connections renew until explicitly revoked. Disconnect/revoke your test connection when finished; shutting down the test service and removing its resources is a separate cleanup action.

## Edit a draft

Refresh the test plugin’s tool metadata and start a new chat. Ask **“Open my microsite as an editable draft.”** For an existing published test page, ChatGPT reads its source and saves a separate draft first.

1. Turn on **Edit mode** in the inline draft preview.
2. Click an element, such as a headline or image.
3. Describe the change in the text box and press **Send change**.
4. ChatGPT reads the latest draft, changes the source and saves a new revision. The returned preview shows that revision; **Refresh draft** reloads the latest saved version in an older card.

The widget records a canonical source element and the requested change, then sends a follow-up message to the host. It does not itself generate source changes. A host that cannot send follow-ups exposes a copyable prompt. Native ChatGPT host behavior still needs the user’s Business-workspace acceptance test.

Draft saves use durable retry IDs, owner checks, atomic audit writes and revision conflict checks. They never publish or overwrite a live page. Preview URLs are private 15-minute bearer capabilities, excluded from model-visible structured data, served with no-store/no-referrer and revoked when their OAuth connection is revoked. Anyone holding such a URL can view it until expiry or revocation. Generated content runs in a separate sandbox without host MCP access. Local CSS/JS and supported assets are bundled into the preview; external scripts and network requests are blocked. Element identifiers apply to a particular source revision; stale requests are rejected. This is an HTML source editor through conversation, not an arbitrary framework visual builder.

## Mux picker

If the brief mentions **Mux** or **video**, ChatGPT calls `search_microsite_videos`. The inline picker supports query/client filters, thumbnails, pagination, preview and explicit selection, then sends selected asset IDs, verified embed URLs and placement notes into the brief. Ready public assets are required; private/unready assets cannot be selected, and search never changes visibility or prepares MP4s.

The isolated test deliberately has no production video credentials or catalog binding. It displays a clear disconnected message. The reusable `createMuxLibraryProvider` adapter in `mux-picker.ts` calls the existing scoped video handlers with the authenticated actor; bundling must explicitly supply this provider and retain `videos:read` checks. Fixture tests cover thumbnails, pagination, private/unready/mismatched assets and missing scopes. Live catalog search and playback remain untested until the authorized bundle. No production endpoint or admin editor has been added.

## Editor update checks

Six isolated publishing, editor and OAuth tests and 55 existing MCP regression tests passed. TypeScript and Worker dry-runs passed. Tests cover source round trips, retry/audit atomicity, revision conflicts, ownership, canonical element validation, missing/expired/revoked previews, draft isolation, fixed original references and the disconnected Mux picker. Browser JavaScript is syntax-checked as part of the editor tests. Local browser QA also verified all five original images and a click/change/updated-preview round trip through a synthetic host. Business-chat clicks and follow-up generation remain the user acceptance test.

## Verification commands

December 1 deployment verification:

- Current MCP Worker version: `126ffa7c-164c-48d0-8aa3-0170ff97172f` (draft editor, fixed gallery and Mux picker update).
- Content Worker version: `b15c465e-dd1b-4f25-be97-4fd337cd3434`.
- Six local publishing/editor/OAuth tests passed, including scheduled auth cleanup; 55 existing MCP regressions passed; TypeScript and all required Worker dry-runs passed.
- Live editor checks passed: save/select/change/read/refresh returned updated private source, published page count stayed unchanged, the fixed gallery resource and 13-tool inventory were present, the Mux picker reported disconnected, and revoking the smoke connection made its preview inaccessible. Live OAuth discovery, PKCE consent, token rotation, tool discovery, owner-only health and revocation passed. Test publish/read/update/unpublish/restore passed; the disposable lifecycle fixture was left unpublished.
- [Working test demo](https://tg-microsite-test.t-jackson.workers.dev/p/publishing-proof/) and its guarded assets returned successfully. Local browser QA confirmed all five original images loaded, headline selection reached the trusted change form, a synthetic host response updated the draft, and Refresh draft could be invoked. This verifies the widget/transport, not real ChatGPT generation. Business-chat installation remains for the user to test.
- Production Pages deployment remained `ed0d432e-b228-4ef5-81c6-6ebd6e15994d`; the existing MCP version remained `f5bfcb6f-a178-446e-a8cf-f02312f2e817`. Both were compared with the pre-deployment baseline.

```sh
node --test experiments/microsite-publishing/test.mjs experiments/microsite-publishing/test-hosted.mjs experiments/microsite-publishing/test-editor.mjs
node scripts/test-deck-mcp.mjs
npx tsc --noEmit
npx wrangler deploy --dry-run --config experiments/microsite-publishing/wrangler.test.jsonc
npx wrangler deploy --dry-run --config experiments/microsite-publishing/wrangler.content-test.jsonc
node scripts/check-deck-mcp-live.mjs --microsite-test --drafts
```

The explicit `--microsite-test` flag is essential: the existing live checker defaults to the production MCP. Test-mode mutations create only isolated test fixtures and leave the disposable lifecycle fixture unpublished; the public `publishing-proof` demo remains available. Smoke OAuth access is revoked at completion. `/test-health` exposes redacted recent test failures only to authenticated test-owner grants; production Connection health remains unchanged.

No Pages build is needed because no website/Pages executable code changed. A live endpoint and passing server tests do not establish that the user's Business chat has installed or successfully invoked it; that is the next acceptance test.
