import { plugNmeetRequest, plugNmeetRoom, publicPlugNmeetConfig, PlugNmeetServiceError, type PlugNmeetEnv } from './plugnmeet';

export class MeetingResultsError extends Error {
  constructor(message: string, public status: number) { super(message); }
}
type RecordValue = Record<string, unknown>;
const object = (value: unknown): RecordValue => value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {};
const text = (value: unknown) => typeof value === 'string' ? value : '';
const types = { summary: 2, transcript: 4 } as const;
export type MeetingResultKind = keyof typeof types;
export function resultKind(value: string | null): MeetingResultKind {
  if (value === 'summary' || value === 'transcript') return value;
  throw new MeetingResultsError('Choose summaries or transcripts.', 400);
}
export function resultId(value: string | null) {
  if (!value || !/^[a-zA-Z0-9_-]{1,200}$/.test(value)) throw new MeetingResultsError('Invalid meeting result identifier.', 400);
  return value;
}
export function resultOffset(value: string | null) {
  if (value === null) return 0;
  if (!/^\d{1,7}$/.test(value)) throw new MeetingResultsError('Invalid page offset.', 400);
  return Number(value);
}
export function resultDate(value: unknown): string | null {
  if (value === null || value === undefined || value === '' || value === 0 || value === '0') return null;
  const numeric = typeof value === 'number' || /^\d+(\.\d+)?$/.test(String(value));
  const date = new Date(numeric ? Number(value) * (Number(value) < 1e12 ? 1000 : 1) : String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
function sameRoom(value: unknown, expected: string) {
  return typeof value === 'string' && (value === expected || value.replace(/^\d+_/, '') === expected);
}
async function sessionSignature(env: PlugNmeetEnv, value: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.PLUGNMEET_API_SECRET || ''), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`tg-meeting-results:${plugNmeetRoom(env).roomId}:${value}`)))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
async function sessionAccess(env: PlugNmeetEnv, sid: string) {
  const value = `${sid}.${Math.floor(Date.now() / 1000) + 3600}`;
  return `${value}.${await sessionSignature(env, value)}`;
}
async function verifiedSession(env: PlugNmeetEnv, access: string) {
  const [sid, expires, signature, extra] = access.split('.');
  if (extra || !sid || !/^\d{10}$/.test(expires || '') || !/^[a-f0-9]{64}$/.test(signature || '') || Number(expires) < Date.now() / 1000) throw new MeetingResultsError('Refresh meeting history to open this session.', 400);
  const expected = await sessionSignature(env, `${sid}.${expires}`);
  let difference = 0;
  for (let index = 0; index < expected.length; index++) difference |= expected.charCodeAt(index) ^ signature.charCodeAt(index);
  if (difference) throw new MeetingResultsError('Invalid meeting session.', 400);
  return resultId(sid);
}
function kindOf(value: unknown): MeetingResultKind | null {
  if (value === 2 || value === 'MEETING_SUMMARY' || value === '2') return 'summary';
  if (value === 4 || value === 'SPEECH_TRANSCRIPTION' || value === '4') return 'transcript';
  return null;
}
function metadata(value: unknown) {
  if (typeof value === 'string') { try { return object(JSON.parse(value)); } catch { return {}; } }
  return object(value);
}
function artifact(value: unknown, roomId: string) {
  const row = object(value), kind = kindOf(row.type);
  if (!sameRoom(row.room_id, roomId) || !kind) throw new MeetingResultsError('Unexpected meeting result from the service.', 502);
  const file = object(metadata(row.metadata).file_info);
  return { id: resultId(text(row.artifact_id)), kind, createdAt: resultDate(row.created), ready: Boolean(text(file.file_path)), bytes: Number(file.file_size) || 0 };
}
const limit = 20;
async function serviceRequest(env: PlugNmeetEnv, path: string, payload: Record<string, unknown>) {
  try { return await plugNmeetRequest(env, path, payload, { timeoutMs: 20_000 }); }
  catch (error) {
    // Upstream returns NOT_FOUND for an artifact query with zero matching rows.
    // Preserve real authentication/provider failures and single-file errors.
    if (path === '/artifact/fetch' && error instanceof PlugNmeetServiceError && error.statusCode === 'NOT_FOUND' && (error.httpStatus === 200 || error.httpStatus === 404)) {
      return { status: true, result: { total_artifacts: 0, artifacts_list: [] } };
    }
    // Fixed diagnostic codes only; never log upstream messages or private data.
    const message = error instanceof Error ? error.message : '';
    const code = message === 'Meeting service is not configured yet.' ? 'configuration'
      : message === 'The meeting service returned an unreadable response.' ? 'unreadable'
      : error instanceof TypeError ? 'network' : 'rejected';
    console.error(JSON.stringify({ diagnostic: 'meeting_results', stage: path === '/room/fetchPastRooms' ? 'history' : path === '/artifact/fetch' ? 'list' : path === '/artifact/info' ? 'info' : 'token', code }));
    throw new MeetingResultsError('The meeting service could not supply this result.', 502);
  }
}
function pageMeta(totalValue: unknown, offset: number, count: number) {
  const total = Number(totalValue);
  if (!Number.isSafeInteger(total) || total < 0) throw new MeetingResultsError('Invalid meeting result count.', 502);
  return { total, offset, limit, nextOffset: count > 0 && offset + count < total ? offset + count : null };
}
export async function listMeetingSessions(env: PlugNmeetEnv, offset: number) {
  const { roomId } = plugNmeetRoom(env);
  const response = await serviceRequest(env, '/room/fetchPastRooms', { room_ids: [roomId], from: offset, limit, order_by: 'DESC' });
  const result = object(response.result), rows = result.rooms_list ?? [];
  if (!Array.isArray(rows)) throw new MeetingResultsError('Invalid meeting history.', 502);
  const data = await Promise.all(rows.map(async value => {
    const row = object(value);
    if (!sameRoom(row.room_id, roomId)) throw new MeetingResultsError('Unexpected room in meeting history.', 502);
    const id = resultId(text(row.room_sid));
    return { id, access: await sessionAccess(env, id), title: text(row.room_title) || 'TG Meeting', startedAt: resultDate(row.created), endedAt: resultDate(row.ended), participants: Number(row.joined_participants) || 0 };
  }));
  return { data, meta: pageMeta(result.total_rooms ?? 0, offset, data.length) };
}
export async function listMeetingArtifacts(env: PlugNmeetEnv, access: string, kind: MeetingResultKind, offset: number) {
  // Upstream room_sid takes precedence over room_ids. Only accept session IDs
  // issued from this room's history, including for empty/past-the-end pages.
  const sid = await verifiedSession(env, access);
  const { roomId } = plugNmeetRoom(env);
  const response = await serviceRequest(env, '/artifact/fetch', { room_ids: [roomId], room_sid: sid, type: types[kind], from: offset, limit, order_by: 'DESC' });
  const result = object(response.result), rows = result.artifacts_list ?? [];
  if (!Array.isArray(rows)) throw new MeetingResultsError('Invalid meeting results.', 502);
  const data = rows.map(value => artifact(value, roomId));
  if (data.some(row => row.kind !== kind)) throw new MeetingResultsError('Unexpected result type.', 502);
  return { data, meta: pageMeta(result.total_artifacts ?? 0, offset, data.length) };
}
export const maxResultBytes = 2 * 1024 * 1024;
async function artifactDownload(env: PlugNmeetEnv, token: string) {
  const configured = new URL(publicPlugNmeetConfig(env).serverUrl);
  let url = new URL(`/download/artifact/${token}`, `${configured.href}/`);
  for (let hop = 0; hop < 5; hop++) {
    const response = await fetch(url.href, { redirect: 'manual', signal: AbortSignal.timeout(20_000) });
    if (response.status < 300 || response.status >= 400) return response;
    const location = response.headers.get('location');
    if (!location) throw new MeetingResultsError('The meeting download returned an invalid redirect.', 502);
    const next = new URL(location, url);
    // Cloud routes edge downloads to its regional servers. Permit only the
    // configured origin or official Cloud hosts serving this same artifact.
    const cloud = configured.hostname.endsWith('.plugnmeet.cloud');
    const regional = cloud && next.hostname.endsWith('.plugnmeet.cloud') && next.pathname === url.pathname;
    const storage = cloud && next.hostname === 'storage.plugnmeet.cloud';
    if (next.protocol !== 'https:' || next.username || next.password || (next.port && next.port !== '443') || (next.origin !== configured.origin && !regional && !storage)) {
      console.error(JSON.stringify({ diagnostic: 'meeting_results', stage: 'download_redirect', code: 'untrusted_destination' }));
      throw new MeetingResultsError('The meeting download needs an unsupported redirect.', 502);
    }
    await response.body?.cancel();
    url = next;
  }
  throw new MeetingResultsError('The meeting download redirected too many times.', 502);
}
export async function readMeetingArtifact(env: PlugNmeetEnv, id: string) {
  const response = await serviceRequest(env, '/artifact/info', { artifact_id: id });
  const raw = object(response.artifact_info);
  if (!sameRoom(raw.room_id, plugNmeetRoom(env).roomId) || !kindOf(raw.type)) throw new MeetingResultsError('Meeting result not found.', 404);
  const info = artifact(raw, plugNmeetRoom(env).roomId);
  if (info.id !== id) throw new MeetingResultsError('Meeting result not found.', 404);
  if (!info.ready) throw new MeetingResultsError('This result does not have a downloadable file yet.', 409);
  if (info.bytes > maxResultBytes) throw new MeetingResultsError('This result exceeds the 2 MB viewing and download limit.', 413);
  const tokenResponse = await serviceRequest(env, '/artifact/getDownloadToken', { artifact_id: id });
  const token = text(tokenResponse.token);
  if (!token || !/^[a-zA-Z0-9._-]+$/.test(token)) {
    console.error(JSON.stringify({ diagnostic: 'meeting_results', stage: 'token_validation', code: token ? 'unexpected_format' : 'missing_token', fields: Object.keys(tokenResponse).filter(field => /^[a-z_]{1,40}$/.test(field)) }));
    throw new MeetingResultsError('Unable to open this meeting result.', 502);
  }
  // The credential-bearing one-time URL stays on the server. Never follow an
  // arbitrary provider redirect or expose its token/path in a client response.
  const download = await artifactDownload(env, token);
  if (!download.ok || !download.body || /text\/html/i.test(download.headers.get('content-type') || '')) throw new MeetingResultsError('The meeting result could not be downloaded.', 502);
  const reader = download.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxResultBytes) { await reader.cancel(); throw new MeetingResultsError('This result exceeds the 2 MB viewing and download limit.', 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let position = 0;
  for (const chunk of chunks) { bytes.set(chunk, position); position += chunk.byteLength; }
  return { ...info, content: new TextDecoder().decode(bytes), filename: `${info.kind}-${id}.${info.kind === 'transcript' ? 'vtt' : 'txt'}` };
}
