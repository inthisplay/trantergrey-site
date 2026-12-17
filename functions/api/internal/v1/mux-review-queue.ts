import { apiActor, apiData, apiError, requireApiScope } from '../../../_lib/internal-api';
import type { AdminEnvironment } from '../../../_lib/admin';
import { muxReviewCommand, muxReviewSchemas, muxReviewScopes, MuxReviewError, type MuxReviewOperation } from '../../../_lib/mux-review-queue';
import { NotificationError, notificationJson } from '../../../_lib/notifications';

export async function onRequest({ request, env }: { request: Request; env: AdminEnvironment }) {
  let operation: MuxReviewOperation, input: unknown;
  try {
    if (request.method === 'GET') {
      const params = new URL(request.url).searchParams;
      operation = params.get('mode') === 'due' ? 'list' : 'get';
      input = operation === 'list' ? { ...(params.has('limit') ? { limit: Number(params.get('limit')) } : {}), ...(params.has('cursor') ? { cursor: params.get('cursor') } : {}) }
        : { ...(params.has('assetId') ? { assetId: params.get('assetId') } : {}) };
    } else if (request.method === 'POST') {
      // Authenticate before reading any body. The exact operation scope is checked
      // below; a configure-only credential does not need general write access.
      if (!await apiActor(request, env)) return apiError('unauthorized', 'Authenticate to use the internal API.', 401);
      const body = await notificationJson(request);
      if (!body || typeof body !== 'object' || !Object.hasOwn(muxReviewSchemas, body.action) || ['get', 'list'].includes(body.action)) return apiError('invalid_action', 'Choose a queue write action.', 400);
      const { action, ...arguments_ } = body; operation = action; input = arguments_;
    } else return apiError('method_not_allowed', 'Use GET or POST.', 405);
    const actor = await requireApiScope(request, env, muxReviewScopes[operation]);
    if (actor instanceof Response) return actor;
    return apiData(await muxReviewCommand(env, actor, operation, input));
  } catch (error) {
    if (error instanceof MuxReviewError) return apiError(error.code, error.message, error.status);
    if (error instanceof NotificationError) return apiError('invalid_json', error.message, error.status);
    throw error; // The existing private API middleware redacts and monitors this.
  }
}
