import type { AdminEnvironment } from '../../_lib/admin';
import type { PlugNmeetEnv } from '../../_lib/plugnmeet';
import { enforceRateLimit, peer, recordIntegrationEvent } from '../../_lib/integration-health';
import { readEnrichedMuxLibrary } from '../../_lib/mux-library';
import { MeetingVideoError, meetingVideos, requireMeetingHost } from '../../_lib/meeting-videos';

export async function onRequestGet({ request, env }: { request: Request; env: AdminEnvironment & PlugNmeetEnv }) {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const ingress = await enforceRateLimit(env, 'api', 'meeting_library_ingress', peer(request), 60);
    if (ingress) return ingress;
    const actor = await requireMeetingHost(request, env);
    const limit = await enforceRateLimit(env, 'api', 'meeting_library_host', actor, 60);
    if (limit) return limit;
    const library = await readEnrichedMuxLibrary(env);
    return Response.json(meetingVideos(library.assets, request), { headers });
  } catch (error) {
    if (error instanceof MeetingVideoError && error.status < 500) return Response.json({ error: error.message }, { status: error.status, headers });
    const reference = await recordIntegrationEvent(env, 'api', 'meeting_library', 'server_error', 503);
    return Response.json({ error: `The meeting library is temporarily unavailable. Reference: ${reference}` }, { status: 503, headers });
  }
}
