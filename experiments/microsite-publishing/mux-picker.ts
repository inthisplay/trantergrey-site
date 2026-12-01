import type { AdminEnvironment } from '../../functions/_lib/admin';
import { withApiActor, type ApiActor } from '../../functions/_lib/internal-api';
import { onRequestGet as searchVideos } from '../../functions/api/internal/v1/videos';
import { onRequestGet as readVideo } from '../../functions/api/internal/v1/videos/[id]';
import { ProofError } from './commands';

export type MuxQuery = { query?: string; client?: string; cursor?: string; limit: number };
type CatalogVideo = { id: string; title: string; client?: string; duration?: number; playbackId?: string; playbackPolicy?: string; status?: string; embedLinks?: { iframeUrl?: string | null } };
export type MuxProvider = { search(input: MuxQuery): Promise<{ data: CatalogVideo[]; meta?: { nextCursor?: string | null } }>; get(id: string): Promise<CatalogVideo> };

// Explicit, server-only integration hook for the future combined MCP. The test
// Worker never creates this adapter and has no production catalog bindings.
export function createMuxLibraryProvider(env: AdminEnvironment, actor: ApiActor, origin: string): MuxProvider {
  async function read(path: string, run: (request: Request) => Promise<Response>, query?: Record<string, unknown>) {
    if (!actor.scopes.has('videos:read')) throw new ProofError('Video access is required.');
    const url = new URL(path, origin);
    for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined) url.searchParams.set(key, String(value));
    const request = new Request(url);
    const response = await withApiActor(request, actor, () => run(request));
    if (!response.ok) throw new ProofError('The video library is unavailable or this asset cannot be read.');
    return response.json();
  }
  return {
    search: input => read('/api/internal/v1/videos', request => searchVideos({ request, env }), input),
    get: async id => {
      const result = await read(`/api/internal/v1/videos/${encodeURIComponent(id)}`, request => readVideo({ request, env, params: { id } })) as { data: CatalogVideo };
      return result.data;
    },
  };
}
function videoPermission(actor: ApiActor) { if (!actor.scopes.has('videos:read')) throw new ProofError('Video access is required.'); }
function playbackId(value: unknown): value is string { return typeof value === 'string' && /^[A-Za-z0-9]+$/.test(value); }
export async function findMuxVideos(provider: MuxProvider | undefined, actor: ApiActor, input: MuxQuery) {
  if (!provider) return { mode: 'videos', enabled: false, videos: [], nextCursor: null, query: input, message: 'The isolated test MCP is not connected to the live Mux library. This picker becomes available when bundled with the existing TG MCP.' };
  videoPermission(actor);
  const result = await provider.search(input);
  return { mode: 'videos', enabled: true, query: input, videos: result.data.map(video => {
    const publicPlayback = video.playbackPolicy === 'public' && playbackId(video.playbackId);
    return { assetId: video.id, title: video.title, client: video.client ?? null, duration: video.duration ?? null,
      thumbnailUrl: publicPlayback ? `https://image.mux.com/${video.playbackId}/thumbnail.jpg?width=480&height=270&fit_mode=preserve` : null,
      selectable: Boolean(publicPlayback), notice: publicPlayback ? 'Ready/public playback is verified when selected. Latest upload does not mean approved.' : 'Public playback is required for a public microsite. Visibility will not be changed.' };
  }), nextCursor: result.meta?.nextCursor ?? null };
}
export async function chooseMuxVideo(provider: MuxProvider | undefined, actor: ApiActor, assetId: string) {
  if (!provider) throw new ProofError('Mux selection is unavailable in the isolated test MCP.');
  videoPermission(actor);
  if (!/^[A-Za-z0-9]+$/.test(assetId)) throw new ProofError('Choose an exact Mux asset ID.');
  const video = await provider.get(assetId);
  if (video.id !== assetId || video.status !== 'ready' || video.playbackPolicy !== 'public' || !playbackId(video.playbackId)) throw new ProofError('This video is private, unavailable or still processing. Its visibility has not been changed.');
  const expected = `https://player.mux.com/${video.playbackId}`;
  if (video.embedLinks?.iframeUrl !== expected) throw new ProofError('No verified public embed is available for this video.');
  return { assetId, title: video.title, client: video.client ?? null, duration: video.duration ?? null, playbackId: video.playbackId,
    embedUrl: expected, thumbnailUrl: `https://image.mux.com/${video.playbackId}/thumbnail.jpg?width=480&height=270&fit_mode=preserve`, public: true };
}
