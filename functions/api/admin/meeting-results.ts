import { adminSession, type AdminEnvironment } from '../../_lib/admin';
import { enforceRateLimit, peer } from '../../_lib/integration-health';
import { listMeetingArtifacts, listMeetingSessions, readMeetingArtifact, resultId, resultKind, resultOffset, MeetingResultsError } from '../../_lib/meeting-results';
import type { PlugNmeetEnv } from '../../_lib/plugnmeet';
import { meetingDisplayText } from '../../../lib/meeting-result-content';

type Context = { request: Request; env: AdminEnvironment & PlugNmeetEnv };
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
export async function onRequestGet({ request, env }: Context): Promise<Response> {
  try {
    const limit = await enforceRateLimit(env, 'api', 'meeting-results/ingress', peer(request), 120);
    if (limit) return limit;
    // Saved conversations require verified website team access. Meeting host
    // passwords, native meeting JWTs and existing integration grants cannot read.
    const session = await adminSession(request, env);
    if (!session) return Response.json({ error: 'Sign in with your team account to view meeting notes.' }, { status: 401, headers });
    const denied = await enforceRateLimit(env, 'api', 'meeting-results/read', session.email!, 90);
    if (denied) return denied;
    const params = new URL(request.url).searchParams;
    const mode = params.get('mode') || 'sessions';
    if (mode === 'sessions') return Response.json(await listMeetingSessions(env, resultOffset(params.get('offset'))), { headers });
    if (mode === 'artifacts') return Response.json(await listMeetingArtifacts(env, params.get('session') || '', resultKind(params.get('kind')), resultOffset(params.get('offset'))), { headers });
    if (mode !== 'preview' && mode !== 'download') throw new MeetingResultsError('Invalid meeting notes request.', 400);
    const result = await readMeetingArtifact(env, resultId(params.get('id')));
    if (mode === 'download') return new Response(result.content, { headers: { ...headers, 'Content-Type': result.kind === 'transcript' ? 'text/vtt; charset=utf-8' : 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="${result.filename}"` } });
    const { content, ...info } = result;
    return Response.json({ ...info, content: meetingDisplayText(content.slice(0, 200_000), result.kind), truncated: content.length > 200_000 }, { headers });
  } catch (error) {
    const status = error instanceof MeetingResultsError ? error.status : 503;
    console.error(JSON.stringify({ diagnostic: 'meeting_results', stage: 'response', code: error instanceof MeetingResultsError ? error.message : 'unexpected_failure' }));
    // The Pages middleware records 5xx in Connection health without error text.
    return Response.json({ error: error instanceof MeetingResultsError && status < 500 ? error.message : 'Meeting notes are temporarily unavailable. Please try again.' }, { status, headers });
  }
}
