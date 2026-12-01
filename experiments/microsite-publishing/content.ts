import { publicResponse } from './render';
import type { Storage } from './commands';
import { enforceRateLimit, recordIntegrationEvent } from '../../functions/_lib/integration-health';
import { draftPreviewResponse } from './draft-preview';

export default {
  async fetch(request: Request, env: Storage & { CONTENT_ORIGIN: string }): Promise<Response> {
    if (new URL(request.url).origin !== env.CONTENT_ORIGIN) return new Response(null, { status: 403 });
    try {
      // A global test quota bounds DB/R2 traffic; never use content-provided actors.
      const limited = await enforceRateLimit({ TG_DATA: env.POC_DB }, 'api', 'test_content', 'all-test-visitors', 1200, false);
      if (limited) return limited;
      if (new URL(request.url).pathname === '/draft-preview') return await draftPreviewResponse(request, env);
      return await publicResponse(request, env, env.POC_ORIGIN, env.CONTENT_ORIGIN);
    } catch {
      await recordIntegrationEvent({ TG_DATA: env.POC_DB }, 'api', 'test_content', 'server_error', 500);
      return new Response('Test page temporarily unavailable.', { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
  }
};
