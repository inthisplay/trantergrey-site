# TG meeting client

## Private meeting notes

`/meet/results/` lists completed TG Meeting sessions and separately paginates
their summaries (artifact type 2) and stored speech transcripts (type 4).
Verified website team users can preview and download text files through
`GET /api/admin/meeting-results`. Cloud credentials and one-time download URLs
stay server-side. Results are not copied into D1 or made public. Files are
limited to 2 MiB; previews truncate after 200,000 characters with a disclosure.
Provider HTML is parsed into plain text without executing markup. Transcript
previews retain WebVTT timestamps with readable speaker labels. Downloads
preserve the original Cloud text/VTT file.

The account check on December 3 found saved summaries and a speech transcript
in Cloud's Room Artifacts, plus a small remaining Insights credit balance.
This confirms generated files exist; it does not establish the accuracy of
every transcript or summary. No provider keys, plan or billing settings changed.

For summaries, the host starts AI Tools → Meeting summarization with a prompt,
then stops it or ends the meeting. Results follow asynchronous processing.
For transcription, the host enables the service and each speaker starts their
own transcription session with storage allowed and microphone enabled. Captions
without storage do not create an archived transcript. Refresh after processing.

An artifact-list `NOT_FOUND` response is normalized to an empty list. No file
yet does not prove a provider job is running: capture may not have started.
Authentication, network, provider and individual-file failures remain errors.

The selected result type checks for a downloadable file automatically, waiting
15 seconds between successful empty responses. It preserves the selected
meeting and opens the first ready file when it appears, then stops polling.
The waiting UI says a summary *may* still be processing: the public API does
not expose the provider's pending job state, and absence is not proof of capture.
Checks pause while the tab is hidden, resume on visibility, and can be paused
manually. Network/server errors remain visible and retry with 30–60 second
backoff; rate limits wait 60 seconds. Login/permission/invalid-session errors
stop checks. Expiring session proofs are renewed from history automatically;
if the selected session has moved beyond the current or next page, Refresh
results renews selection. Switching meeting/type cancels old requests and timers.
This is a presentation-only change using the same session-only API; no new
endpoint, MCP tool, permissions, database migration or provider capture is added.

This is intentionally a website-admin-only archive. Guest/host meeting links
and current API/MCP grants do not include consent to read saved conversations.
The scoped internal API and MCP have no meeting-results capability yet; adding
one requires a dedicated permission and explicit new consent rather than
broadening existing video/client grants. No schema migration or MCP refresh
is required for this UI. See the integration capability documentation.

## Customized meeting client

The website hosts the PlugNmeet browser client; PlugNmeet Cloud continues to
host meeting rooms, media and recordings. This does not self-host the service.

`node scripts/build-meeting-client.mjs` builds the pinned upstream revision
`748001e0038689aee980374ad1abd7dd2c4ddcfa` (2.5.6-41), applying only the small
external-media-modal extension in `scripts/meeting-client/TgMuxLibrary.tsx`.
The build also keeps the native dialog open if its Play request fails.
The upstream MIT license is included with the generated assets.

The ordinary `build:site` workflow builds this client before exporting Next.js.
It requires Git and access to the npm registry on a cold build. Its dependency
lockfile and upstream revision are pinned; installs do not run lifecycle scripts.
The build cache lives in the OS temporary directory, outside the source tree.
Generated files live in ignored `public/vendor/plugnmeet/`, including a manifest
that `MeetPortal` loads alongside the configured Cloud server URL. An unchanged
extension reuses its generated assets. Assets are at most a few MB per file.

On **More options → Play External Video**, the first tab is **Mux library**.
Hosts search by title, client or tag, select a result, then press **Play**.
The unchanged native player handles synchronized play, pause and seek. Direct
links and file uploads remain available in their original tabs. The library
read endpoint uses the current native Redux session token, including token
renewals; it does not reuse the eventually-expired join token from the URL.
Host access intentionally grants search over public-ready catalog videos;
private/signed videos do not appear. See `internal-api.md#meeting-video-library`.

`public/meet-theme.css` applies the TG visual theme, removes the theme toggle,
uses square corners (including pseudo-element speaker rings), removes active
blue frames and loader dots, and corrects conflicting website-footer classes.
It is loaded before the meeting client and passed through custom design config.

If the customized client fails to load, the existing external Cloud iframe
remains the fallback. It receives the TG theme but has no Mux library extension.
A published client update requires refreshing/rejoining the meeting. It needs
no database migration, MCP metadata refresh, or OAuth reconnection.

For an upstream upgrade, deliberately change the pinned revision, inspect the
modal patch and native API/protocol changes, and rerun both application and
native type checks. The patch fails closed when its expected source changes.
Verify search, pagination, selection, cancellation and shared playback with
isolated fixtures, not the team's live meeting. Keep Cloud and browser-client
compatibility under review; upstream Cloud assets no longer update this pinned
browser client automatically.
