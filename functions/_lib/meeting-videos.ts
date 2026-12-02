import type { PlugNmeetEnv } from './plugnmeet';
import type { MuxLibraryAsset } from '../../lib/mux-shared';

export class MeetingVideoError extends Error {
  constructor(message: string, public status = 401) { super(message); }
}

// The initial JWT decode only rejects requests. It never authorizes a caller.
// PlugNmeet verifies the signature, expiry, room and block list before reads.
export async function requireMeetingHost(request: Request, env: PlugNmeetEnv) {
  const token = request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_.-]+)$/)?.[1];
  if (!token || token.length > 8192) throw new MeetingVideoError('Join the meeting as a host to search the library.');
  let claims: { is_admin?: boolean; iss?: string; room_id?: string; sub?: string; user_id?: string };
  try {
    const segment = token.split('.')[1];
    const encoded = segment.replace(/-/g, '+').replace(/_/g, '/');
    claims = JSON.parse(atob(encoded));
  } catch { throw new MeetingVideoError('Your meeting session could not be verified.'); }
  const roomId = env.PLUGNMEET_ROOM_ID?.trim() || 'ee7c6381-413c-4884-aec0-abf6b0e3ac86';
  if (!env.PLUGNMEET_API_KEY || !env.PLUGNMEET_SERVER_URL) throw new MeetingVideoError('Meeting library access is not configured.', 503);
  // Cloud prepends its tenant ID to room IDs. Issuer binding prevents another
  // account's matching room suffix from granting access to this library.
  const tokenRoom = typeof claims.room_id === 'string' ? claims.room_id.replace(/^\d+_/, '') : '';
  if (claims.is_admin !== true || claims.iss !== env.PLUGNMEET_API_KEY.trim()
    || !(claims.room_id === roomId || tokenRoom === roomId)) {
    throw new MeetingVideoError('Only a host of this meeting can search the library.', 403);
  }
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) throw new MeetingVideoError('Use the meeting page to search the library.', 403);
  let response: Response;
  try {
    response = await fetch(`${env.PLUGNMEET_SERVER_URL.trim().replace(/\/+$/, '')}/api/getClientFiles`, {
      method: 'POST', headers: { Authorization: token, 'Content-Type': 'application/json' },
      body: '{}', redirect: 'error', signal: AbortSignal.timeout(10000),
    });
  } catch { throw new MeetingVideoError('Meeting access could not be checked. Try again.', 503); }
  if (!response.ok) throw new MeetingVideoError('Your meeting session could not be verified. Rejoin as a host.');
  let result: { status?: boolean };
  try { result = await response.json(); } catch { throw new MeetingVideoError('Meeting access could not be checked. Try again.', 503); }
  if (result.status !== true) throw new MeetingVideoError('Your meeting session could not be verified. Rejoin as a host.');
  return `${claims.iss}:${claims.sub || claims.user_id || ''}`;
}

type Asset = Pick<MuxLibraryAsset, 'id' | 'title' | 'status' | 'playbackPolicy' | 'playbackId' | 'thumbnailUrl' | 'duration' | 'createdAt'> & { client?: string | null; localTags?: string[] };

export function meetingVideos(assets: Asset[], request: Request) {
  const params = new URL(request.url).searchParams;
  const query = (params.get('query') || '').trim().toLocaleLowerCase();
  if (query.length > 160) throw new MeetingVideoError('Use a shorter search.', 400);
  const limit = Number(params.get('limit') || 12);
  if (!Number.isInteger(limit) || limit < 1 || limit > 48) throw new MeetingVideoError('Choose a page size between 1 and 48.', 400);
  const cursor = params.get('cursor');
  const videos = assets.filter(asset => asset.status === 'ready' && asset.playbackPolicy === 'public'
    && typeof asset.playbackId === 'string' && /^[A-Za-z0-9]+$/.test(asset.playbackId)
    && (!query || [asset.title, asset.client, ...(asset.localTags || [])].filter(Boolean).join(' ').toLocaleLowerCase().includes(query)))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || a.id.localeCompare(b.id));
  const position = cursor ? videos.findIndex(asset => asset.id === cursor) : -1;
  if (cursor && position < 0) throw new MeetingVideoError('The library changed. Search again to refresh the results.', 409);
  const start = position + 1;
  const items = videos.slice(start, start + limit);
  return {
    data: items.map(asset => ({ id: asset.id, title: asset.title, client: asset.client || null, duration: asset.duration,
      thumbnailUrl: asset.thumbnailUrl, url: `https://stream.mux.com/${asset.playbackId}.m3u8` })),
    meta: { total: videos.length, nextCursor: start + items.length < videos.length ? items.at(-1)?.id || null : null },
  };
}
