import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ApiActor } from '../../functions/_lib/internal-api';
import type { TrialEnvironment } from './auth';
import { muxReviewCommand, muxReviewSchemas, muxReviewScopes, MuxReviewError, type MuxReviewOperation } from '../../functions/_lib/mux-review-queue';
import { recordIntegrationEvent } from '../../functions/_lib/integration-health';

export const muxReviewTools: { name: string; operation: MuxReviewOperation; description: string }[] = [
  { name: 'configure_mux_review_queue', operation: 'configure', description: 'Activate the private Mux review queue with Dot’s explicitly chosen future ready-event cutoff. Cutoff is immutable; identical retries are safe. No backfill, event-subscription, automation or notification changes. Requires separate mux-review:manage consent.' },
  { name: 'get_mux_review_queue', operation: 'get', description: 'Read activation cutoff and optionally one exact Mux asset review record, including its frozen notification arguments and current inbox/push-job status. No claim token is disclosed. Inbox saved and push accepted do not prove device delivery.' },
  { name: 'enqueue_mux_review', operation: 'enqueue', description: 'Enqueue one exact Mux asset from an existing mux.asset.ready event. Dot supplies eventId, original readyAt and dueAt=readyAt+24h. Post-cutoff events only; duplicates return the retained original record, including completed records, without changing due time or reopening. No asset/Deck mutations or notifications.' },
  { name: 'list_due_mux_reviews', operation: 'list', description: 'Page through currently claimable reviews for this sender identity. Follow nextCursor until null; do not assume the first 100 are all work. Server time and the original due time are enforced. Listing does not claim. Dot alone decides when to poll and whether/whom to notify.' },
  { name: 'claim_mux_review', operation: 'claim', description: 'Atomically claim an exact due item using an expiring 30–900 second lease. Reuse requestId and leaseSeconds after an ambiguous claim response. After expiry use a fresh requestId; old claim tokens cannot write. A frozen plan can only be resumed by its original sender identity.' },
  { name: 'freeze_mux_review_notification', operation: 'freeze', description: 'Under a current claim, permanently freeze Dot’s exact recipient list, title, body, internal /app href and sender before sending. Returns complete send_team_notification arguments with the asset’s stable UUID. This tool never sends. Dot must separately use notifications:send with these identical arguments, including on ambiguous retries. Use requestId for this freeze operation, not the notification UUID.' },
  { name: 'retry_mux_review', operation: 'retry', description: 'Under a current claim, release the item for Dot’s explicit retryAt with a bounded reason. Preserves original due time, frozen send arguments and notification UUID. Reuse this operation’s requestId for ambiguous responses. Do not replace an ambiguous send with a new notification UUID.' },
  { name: 'complete_mux_review', operation: 'complete', description: 'Under a current claim, finish with no_notification before any plan is frozen, or notification_saved only after TG confirms the exact frozen UUID/arguments in its inbox ledger. Completion retains the asset ID forever for deduplication. Push queued/accepted is not proof of device delivery. No automatic sends or review decisions.' },
];
export function registerMuxReviewTools(server: McpServer, env: TrialEnvironment, actor: ApiActor) {
  for (const tool of muxReviewTools) {
    server.registerTool(tool.name, {
      description: tool.description,
      inputSchema: muxReviewSchemas[tool.operation],
      annotations: { readOnlyHint: tool.operation === 'get' || tool.operation === 'list', destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { securitySchemes: [{ type: 'oauth2', scopes: ['tg:personal', 'mux-review:manage'] }] },
    }, async (input: unknown) => {
      if (!actor.scopes.has(muxReviewScopes[tool.operation])) {
        await recordIntegrationEvent(env, 'mcp', tool.name, 'auth_rejected', 403);
        return { isError: true, content: [{ type: 'text' as const, text: 'Reconnect TranterGrey with mux-review:manage permission to use the private review queue. Existing permissions are unchanged.' }],
          _meta: { 'mcp/www_authenticate': [`Bearer error="insufficient_scope", error_description="Review queue consent required", scope="tg:personal mux-review:manage", resource_metadata="${env.MCP_ORIGIN}/.well-known/oauth-protected-resource"`] } };
      }
      try {
        const result = await muxReviewCommand(env, actor, tool.operation, input);
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], structuredContent: result };
      } catch (error) {
        if (!(error instanceof MuxReviewError)) await recordIntegrationEvent(env, 'mcp', tool.name, 'server_error', 500);
        const failure = error instanceof MuxReviewError ? { code: error.code, message: error.message } : { code: 'service_unavailable', message: 'Review queue unavailable. Retry with the same requestId and identical arguments; never repeat a send with a new UUID.' };
        return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(failure) }], structuredContent: { error: failure } };
      }
    });
  }
}
