import { adminResponse, adminSession, type AdminEnvironment } from '../../../_lib/admin';
import { prepareMuxEmbedLinks, readMuxEmbedLinks } from '../../../_lib/mux-embed-links';
import { createMuxStaticRendition, getMuxLibraryAsset } from '../../../_lib/mux';

import { selectDownloadRendition } from '../../../../lib/watch-download';
import { enforceRateLimit } from '../../../_lib/integration-health';

type Context = { request: Request; env: AdminEnvironment };
export async function onRequestGet({ request, env }: Context) {
  const denied = await adminResponse(request, env); if (denied) return denied;
  const url = new URL(request.url);
  if (url.searchParams.get('purpose') === 'embed') {
    const assetId = url.searchParams.get('assetId') || '';
    if (!/^[A-Za-z0-9]+$/.test(assetId)) return Response.json({error:'Choose a valid Mux asset ID.'},{status:400});
    try { return Response.json({embedLinks:await readMuxEmbedLinks(env,assetId)},{headers:{'Cache-Control':'private, no-store'}}); }
    catch { return Response.json({error:'Unable to check embed links. Please try again.'},{status:502}); }
  }
  try { return Response.json({ staticRenditions: (await getMuxLibraryAsset(env, new URL(request.url).searchParams.get('assetId') || '')).staticRenditions }); }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : 'Could not check the MP4 download.' }, { status: 400 }); }
}
export async function onRequestPost({ request, env }: Context) {
  const denied = await adminResponse(request, env); if (denied) return denied;
  try {
    const body = await request.json() as { assetId?: unknown; purpose?: unknown };
    if (typeof body.assetId !== 'string') throw new Error('A valid Mux asset ID is required.');
    if (body.purpose === 'embed') {
      if (request.headers.get('origin') !== new URL(request.url).origin) return Response.json({error:'This request must come from the same site.'},{status:403});
      if (!/^[A-Za-z0-9]+$/.test(body.assetId)) return Response.json({error:'Choose a valid Mux asset ID.'},{status:400});
      const actor = (await adminSession(request,env))!;
      try { return Response.json({embedLinks:await prepareMuxEmbedLinks(env,body.assetId,actor.email || actor.name)},{headers:{'Cache-Control':'private, no-store'}}); }
      catch { return Response.json({error:'The MP4 request could not be confirmed. Check again to reconcile its status.'},{status:502}); }
    }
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
