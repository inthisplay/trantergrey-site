import { adminResponse, type AdminEnvironment } from '../../../_lib/admin';
import { createMuxStaticRendition, getMuxLibraryAsset } from '../../../_lib/mux';

import { selectDownloadRendition } from '../../../../lib/watch-download';
import { enforceRateLimit } from '../../../_lib/integration-health';

type Context = { request: Request; env: AdminEnvironment };
export async function onRequestGet({ request, env }: Context) {
  const denied = await adminResponse(request, env); if (denied) return denied;
  try { return Response.json({ staticRenditions: (await getMuxLibraryAsset(env, new URL(request.url).searchParams.get('assetId') || '')).staticRenditions }); }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : 'Could not check the MP4 download.' }, { status: 400 }); }
}
export async function onRequestPost({ request, env }: Context) {
  const denied = await adminResponse(request, env); if (denied) return denied;
  try {
    const body = await request.json() as { assetId?: unknown };
    if (typeof body.assetId !== 'string') throw new Error('A valid Mux asset ID is required.');
    const asset = await getMuxLibraryAsset(env, body.assetId);
    const { target, rendition, legacy } = selectDownloadRendition(asset, 'highest');
    if (rendition && ['ready', 'preparing', 'processing'].includes(rendition.status)) return Response.json({ ok: true });
    if (legacy) return Response.json({ error: 'The existing MP4 download is unavailable for this video.' }, { status: 409 });
    const pending = await enforceRateLimit(env, 'api', 'rendition_create', `${asset.id}:${target}`, 1, false);
    if (!pending) await createMuxStaticRendition(env, asset.id, target);
    return Response.json({ ok: true });
  }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : 'Could not prepare the MP4 download.' }, { status: 400 }); }
}
