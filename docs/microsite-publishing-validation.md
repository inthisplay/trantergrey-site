# AI microsite publishing: validation and local proof

Production promotion is now authorized and released. See [the current primary MCP/admin release](microsites.md). The findings below describe the earlier proof stages.

Update: the user subsequently authorized an isolated hosted endpoint. See
[test setup and deployed resource separation](microsite-test-setup.md). The
original local-proof findings below remain historical; company-chat transfer,
native Sites export and a production TranterGrey URL remain unverified.

The isolated test now includes private revisioned drafts, clickable element change requests, a fixed gallery using the five supplied originals and a disconnected Mux thumbnail-picker shell. `drafts.ts` owns shared validation/commands, `draft-schema.sql` is applied only to test D1, and the trusted widget uses a separate sandboxed content origin. Production UI/API/MCP registration remains intentionally deferred. The Mux provider reuses the existing scoped video handlers; no production binding is present in the test. See the setup document for usage, limits and verification.

Checked December 1, 2026. **Phase 1 is partially verified. Production remains gated on the company-chat transfer trial and security acceptance.** No production deployment, migration, resource creation, DNS change, grant expansion or business-record mutation was performed.

## Verified infrastructure

The repository uses a Next.js static export, Pages Functions for production HTTP endpoints, D1 for business data and MCP OAuth, and a separate MCP Worker. The installed Next.js static-export guide was read. Publishing independent static files does not require rebuilding the primary website.

Read-only Cloudflare API checks confirmed that `trantergrey-site-git` serves `trantergrey.com`, `www.trantergrey.com` and its Pages domain, using production branch `main`. Both deployed **production and preview bind the same TG_DATA, MCP_AUTH and PRODUCTION_ARCHIVE resources**. The deployed `trantergrey-deck-mcp-trial` Worker also binds those databases and archive bucket. The existing preview is unsuitable for isolated mutation tests.

R2 infrastructure already exists. This proof uses none of its live objects. A separate private publishing bucket would contain the future content Worker's access without adding another hosting platform.

## OpenAI workflow findings

| Question | Finding |
| --- | --- |
| Can a website be previewed in ChatGPT? | OpenAI documents sandboxed HTML/React code-block previews, subject to account, model and workspace availability. [Code previews](https://help.openai.com/en/articles/20001246-working-with-writing-blocks-and-code-blocks-in-chatgpt). |
| Can small site sources cross MCP? | The local proof successfully transfers HTML/CSS/JS and base64 asset data through real MCP Streamable HTTP calls. Invocation from a standard company ChatGPT conversation remains untested. |
| Are file inputs supported? | OpenAI documents `_meta["openai/fileParams"]`: top-level file objects declare required `download_url` and `file_id`, and optional `mime_type` and `file_name`. This is the preferred larger-bundle candidate. Copy bytes to TG while temporary URLs remain valid; never persist/log those URLs. [Plugin reference](https://developers.openai.com/plugins/reference#file-apis). |
| Can native Sites export directly to TG MCP? | Sites documents conversational creation, source-backed versions and its own hosting. Available local Sites tools/skills can open source repositories for Codex. No official contract was found establishing automatic Sites source/built-asset transfer to arbitrary MCP tools from a standard Business chat. **Unverified, not proven impossible.** [Create a site](https://learn.chatgpt.com/docs/sites/creating-a-site), [Manage a site](https://learn.chatgpt.com/docs/sites/managing-a-site). |
| Is another creative application needed? | Small structured calls need no widget. Apps SDK file helpers do not establish access to another app's Sites source. Keep creativity in the conversation; do not build a TG creative editor to bypass this uncertainty. |
| Does Business support the integration surface? | Custom MCP write actions are documented for Business web, subject to workspace policies. That does not prove native Sites export or agent-generated archive attachment behavior. [MCP connections](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt). |

The existing MCP handler caps POST bodies at **32,768 bytes**, including JSON escaping and the RPC envelope. The Pages JSON safety layer normally caps bodies at 1 MiB. These are TG implementation limits, not OpenAI limits. No universal current ChatGPT tool-payload maximum was established; attachment limits are not a substitute.

### Lowest-friction transfer trial

First author and preview a self-contained HTML experience in ChatGPT, then send the exact approved source through structured `publish_page` arguments. This preserves one conversation, existing AI subscriptions, no employee file transfer, and no GitHub/Cloudflare credentials.

For larger sites, trial an agent-created **static-output bundle** through file inputs. Prove that the actual company surface can attach the generated file without manual download/re-upload. If it cannot, disclose that limitation. Codex filesystem access is an alternative, but does not by itself satisfy the standard-conversation requirement. Do not mistake a local MCP client test for that acceptance test.

Before archive ingestion: enforce compressed/decompressed byte limits, counts, compression ratios, timeouts and tenant quotas; reject symlinks, duplicates, traversal, encoded/absolute/dot paths, unexpected MIME types and server files. Establish actual platform download hosts, enforce HTTPS/host allowlists and redirect restrictions, stream with a cap, and redact URLs. Do not fetch arbitrary model-supplied URLs or raise the global MCP limit for base64 archives.

## Implemented local proof

All executable additions are in `experiments/microsite-publishing/`. Production code does not import them.

- `commands.ts`: shared experimental commands, precise page scopes, strict path/file validation, immutable R2 versions, durable retry IDs, optimistic revisions, atomic D1 pointer/version/ledger/audit writes.
- `mcp.ts`: uses the existing MCP server factory and adds six local-only tools: publish/list/get/update/unpublish/restore. The production inventory remains 27. Current source is readable; pages and retained-version history are paginated.
- `schema.sql` and `storage.jsonc`: local schema/configuration, not production migrations. Remote bindings are disabled in config and proxy initialization; no real resource IDs are included.
- `harness.mjs`: loopback-only adapter, random in-memory bearer token, Host/Origin checks, 32 KiB streaming request cap, separate wrapper/content ports, and a small interactive multipage site. Identity is synthetic, not a verified employee.
- `test.mjs`: real MCP client and local Cloudflare D1/R2 emulators, including failure and concurrency tests.

The local adapter uses TG's existing shared rate limiting and privacy-safe integration events. Audit records contain actor, action, page ID and time; logs exclude source, tokens and raw exceptions. Local events remain local. Production Connection health and its owner-only endpoint are unchanged. This harness is not a production OAuth or monitoring substitute.

The proof accepts at most 16 files, 16 KiB per file, 20 KiB decoded total, with a small static extension/MIME map and UTF-8/base64 encodings. The 32 KiB wire cap applies separately, so escaped input can exceed it even within source limits. Image/font semantic validation is not implemented. No ZIP parser, remote downloader, dependency install, build execution or generated server code runs on TG.

From the repository root:

```sh
node --test experiments/microsite-publishing/test.mjs
node experiments/microsite-publishing/harness.mjs
```

The demo is created through MCP and served at `http://127.0.0.1:4317/p/publishing-proof/`; content uses port 4318. Data persists only in `.wrangler/microsite-poc-only`. Ctrl-C stops it; rerunning reopens stored content. The QA server was stopped after testing. **No live TranterGrey URL has been demonstrated.**

## Security and hosting decisions

**Never serve generated active content directly on TG's authenticated origin.** Current `tg_admin` cookies are host-only, HttpOnly, Secure and SameSite=Lax, but same-origin generated code could still issue authenticated requests. HttpOnly alone cannot prevent that.

Recommended production design:

1. Pages Functions serves only trusted wrapper/access-control markup at `/p/:slug/*`, excluded from navigation/sitemaps and marked no-index.
2. A content Worker serves a private publishing R2 bucket. Give it no admin sessions, OAuth store, Google/Mux credentials or business database. Provide narrowly scoped publication/access metadata through a trusted service boundary rather than binding the entire TG database.
3. Generated code runs in an iframe with `sandbox="allow-scripts"` plus response CSP sandbox, on a separate TG-controlled origin. Prefer a separate registrable domain and per-site hostnames for stronger cookie/site and tenant boundaries. No domain has been selected/purchased.
4. Every HTML/asset request checks current publication and access state. No public R2 domain, raw version-key endpoint, unguarded CDN cache or service-worker bypass. Start with `no-store`. Already delivered browser content cannot be recalled after unpublish.
5. Upload immutable objects, validate, then commit the live pointer in one SQL transaction. Preserve prior versions privately. Failed/conflicting uploads may leave inaccessible staged objects: production needs bounded orphan cleanup, quotas and a retention policy.

The local proof omits same-origin, top-navigation, popup, form, worker and download privileges. CSP blocks fetch/XHR, restricts asset/embed origins, and applies sandbox even to direct HTML requests. Public proof assets allow wildcard CORS for opaque-origin module loading; **do not reuse this policy for protected content without a separate access review**.

These restrictions affect external resources/APIs, forms, cookies/localStorage, some embeds, and root-relative asset URLs. Classic JavaScript was browser-tested; compiled React/TypeScript static output is architecturally compatible but unverified. Build in the creative environment, transfer browser output, and bundle dependencies locally. SSR, server actions and runtime compilation are excluded. Validate modules, client routing, animations, responsiveness, accessibility and embeds against the actual CSP before promising support.

The benign browser check and HTTP tests are not an adversarial security audit. Production acceptance must test parent DOM access, cookie/storage access, credentialed API calls, navigation escape, service workers, cross-page access, CSP bypass, MIME confusion and revoked access in real browsers.

### Password protection and publishing approval

Password protection is **not implemented**. Define hashing, rate limits, revocable sessions, and asset authorization that works with opaque iframe origins and third-party-cookie restrictions. A password form in the wrapper cannot protect publicly reachable assets. Test direct HTML/assets, old versions and caches after password changes, revocation and unpublish.

The proof requires `approved: true`, marks writes accurately and instructs the model to wait for approval. A model-supplied boolean is not proof of a human decision. Production should stage a manifest/digest, present the exact title/slug/version, and bind the approved commit to that manifest through supported ChatGPT action confirmation or a minimal publish-confirmation surface. This does not require a creative editor. Verify workspace permission behavior; write annotations alone do not guarantee a prompt.

## UI/API/MCP alignment and remaining work

No production endpoints, admin UI, scopes or tools were added before the transfer gate. This is an intentional Phase 1 boundary, not a shipped UI-only feature.

| Capability | Local state | Required production work |
| --- | --- | --- |
| Publish/update/read/list | Implemented | Promote shared commands; add scoped Pages HTTP adapters and existing MCP registration with additive read/publish consent |
| Unpublish/restore | Implemented | Same commands from admin/API/MCP; real access-revocation tests |
| Permanent delete | Not exposed | Separate destructive scope/confirmation; revoke first, resumable object deletion, audit/retry tombstones |
| Rename/slug/password | Title changes only with full update | Shared partial metadata edits, revision checks, slug uniqueness/redirect policy and password/asset design |
| Admin Pages | Not built | Match AdminHub; show title/URL/status/creator/created/updated and requested management actions only |
| ChatGPT creation/preview | Documented capability; local browser proof | Actual company-chat creation/transfer/approval trial; no TG editor/studio/template library |

Attribution must come from TG-controlled identities. Existing invitations are revocable and survive token refresh, but recipient labels **do not verify ChatGPT email or Business membership**. Workspace installation and TG permissions are separate controls. Decide whether invitation attribution suffices or require verified company sign-in; invitation administration remains owner-only and outside MCP. Existing grants must not silently gain publishing privileges.

## Connecting the company workspace

After an approved isolated hosted trial and implementation of publishing scopes:

1. A Business workspace owner/admin selects the TranterGrey workspace, then Plugins → plus → Add custom MCP server. Configure the existing TG HTTPS MCP endpoint with OAuth. Current documentation says a separate Developer Mode toggle is unnecessary; legacy Apps screens can differ.
2. Review warnings/discovered actions and install privately for testing. Authenticate a TG-issued employee identity rather than reuse the personal owner's connection. Do not share the owner's code or infrastructure credentials.
3. In a new company chat test generate → preview → revise → explicit approval → publish, then reopen in another chat, update, restore and unpublish. Test generated file inputs if required.
4. The workspace admin publishes the vetted integration. Refresh tool metadata after changes; snapshot/dynamic-tool settings affect discovery. New scopes require explicit consent/reconnection and possibly fresh one-use TG invitations.

See OpenAI's [workspace connection guidance](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt). Actual company controls have not been inspected. Backend resources remain company-owned and independent of personal ChatGPT account activity; Business installation/authentication is separate. The experiment includes a credential-free conversation-instruction draft, not an installed plugin skill or verified branding-resource catalog.

## Estimated ongoing cost

Planning assumption: 20 sites × 5 MB × 10 versions ≈ 1 GB; 10,000 monthly views × 10 asset requests ≈ 100,000 content requests plus wrappers and metadata queries. This is not measured traffic.

R2 Standard includes 10 GB-month, 1 million Class A and 10 million Class B operations monthly account-wide. Beyond allowances: $0.015/GB-month, $4.50/million writes and $0.36/million reads, with free egress. Retained versions/orphans consume storage. [R2 pricing](https://developers.cloudflare.com/r2/pricing/).

Workers Paid has a $5/account/month minimum and request/CPU allowances. If TG is already paid with spare allowance, low-traffic incremental cost may be **about $0/month**; otherwise budget **about $5/month plus domain registration, usage and possible D1 overages**. Account billing/remaining allowances were not verified. [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/). No new AI generation API or per-site Git deployment is required; Business feature/usage entitlements still apply.

## Checks

### Publishing proof

`node --test experiments/microsite-publishing/test.mjs`: **3 passed**. Covers MCP transport/discovery, scope denial, retries, invalid paths/types/duplicates/base64, interrupted object upload, atomic audit-failure rollback, stale/concurrent writes, source and binary round trips, pagination, unpublish/asset denial, restoration, rate limits/redacted events and persistence across sessions.

### Existing MCP regressions

`node scripts/test-deck-mcp.mjs`: **55 passed**. Existing production inventory remains 27.

### TypeScript

`npx tsc --noEmit`: passed after final TypeScript edits.

### Worker packaging

`npx wrangler deploy --dry-run --config workers/deck-mcp/wrangler.jsonc`: passed. This packages the existing Worker; it neither deploys experimental tools nor establishes production availability.

### Browser

The local `/p/` wrapper rendered the interactive page; clicking its button showed the expected response and the about link navigated inside the iframe. The wrapper retained its `/p/` address. No standard Business chat, protected-content flow or compiled React build was tested.

No website/Pages executable files changed, so `check:cloudflare-release` was not required. No live OAuth smoke mutation was run because no deployment occurred. Pre-existing unrelated video changes were preserved.

## Recommended production path

1. Review/run this proof, then approve a separately isolated hosted trial. Do not use the current shared-resource Pages preview as-is.
2. Demonstrate company ChatGPT → exact source/file transfer → preview/revision → approval → publication with company identities and a real approved URL. Treat native Sites export as a separate acceptance question. Do not build the larger platform before this passes.
3. Settle content domains, approved-manifest commits and password/asset sessions. Run adversarial browser tests and static React compatibility checks if needed.
4. Promote shared commands with quotas/cleanup and audited identities. Add only required migrations; implement scoped API/MCP and the minimal admin Pages list/actions together. Preserve renewal, revocation, rate limiting and Connection health.
5. Run repository release/security checks, approve exact targets, deploy Pages and MCP separately, and run live read-only OAuth/renewal/revocation checks plus isolated mutation fixtures. Refresh company plugin metadata and explicitly consent to new scopes.

The original goal remains pending until company-chat transfer and an approved live TranterGrey URL are demonstrated.
