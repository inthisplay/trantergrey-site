import { recordIntegrationEvent } from '../../_lib/integration-health';
import { adminResponse, type AdminEnvironment } from '../../_lib/admin';
import { refreshMuxLibraryCatalog } from '../../_lib/mux-library';

type Context = { request: Request; env: AdminEnvironment };

/** Manually rebuild the Mux snapshot and compact browse index for an authenticated admin. */
export async function onRequestPost({ request, env }: Context) {
  const denied = await adminResponse(request, env);
  if (denied) return denied;

  try {
    // Explicit refreshes (including upload saves) must wait for a complete run.
    let result = await refreshMuxLibraryCatalog(env);
    for (let attempt = 0; result.refreshing && attempt < 25; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      result = await refreshMuxLibraryCatalog(env);
    }
    if (result.refreshing) return Response.json({ error: 'The catalog is still refreshing. Please retry.' }, { status: 503 });
    return Response.json({ ok: true, assetCount: result.assetCount });
  } catch {
    await recordIntegrationEvent(env, 'api', 'mux_catalog_refresh', 'server_error', 502);
    return Response.json({ error: 'Could not refresh the Mux cache.' }, { status: 502 });
  }
}
