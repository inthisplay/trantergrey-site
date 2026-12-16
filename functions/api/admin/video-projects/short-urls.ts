import { adminResponse, adminSession, type AdminEnvironment } from '../../../_lib/admin';
import { getMuxLibraryAsset, getMuxLibraryAssets } from '../../../_lib/mux';
import { assignShortVideoUrls, readVideoProjectStore } from '../../../_lib/mux-state';
import { recordIntegrationEvent } from '../../../_lib/integration-health';

type Context = { request: Request; env: AdminEnvironment };

export async function onRequestPost({ request, env }: Context) {
  const denied = await adminResponse(request, env); if (denied) return denied;
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const body = request.body ? await request.json() as { assetId?: unknown } : {};
    if ('assetId' in body && (typeof body.assetId !== 'string' || !/^[A-Za-z0-9]+$/.test(body.assetId))) return Response.json({ error: 'Choose a valid Mux asset ID.' }, { status: 400, headers });
    const id = body.assetId as string | undefined;
    const assets = id ? [await getMuxLibraryAsset(env, id)] : await getMuxLibraryAssets(env);
    if (id && assets.some(asset => asset.status !== 'ready' || !asset.playbackId || asset.playbackPolicy !== 'public')) return Response.json({ error: 'Only ready videos with public playback have share links.' }, { status: 400, headers });
    const session = await adminSession(request, env);
    const result = await assignShortVideoUrls(env, assets, { actor: session!.email!, includeRecent: Boolean(id) });
    if (!id) return Response.json(result, { headers });
    const store = await readVideoProjectStore(env);
    const project = store.projects.find(item => item.variants.some(variant => variant.assetId === id));
    if (!project) throw new Error();
    return Response.json({ ...result, slug: project.slug }, { headers });
  } catch {
    await recordIntegrationEvent(env, 'api', 'mux_short_urls', 'server_error', 503);
    return Response.json({ error: 'Could not prepare a short video link. Please retry.' }, { status: 503, headers });
  }
}
