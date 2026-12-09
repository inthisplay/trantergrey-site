import { adminResponse, type AdminEnvironment } from '../../_lib/admin';
import { getMuxLibraryAssets } from '../../_lib/mux';
import { invalidateMuxBrowseIndex } from '../../_lib/mux-library';
import { createVideoProject, deleteVideoProject, readVideoProjectStore, regroupVideoRatios, updateVideoProject } from '../../_lib/mux-state';
import { registerClient } from '../../_lib/client-directory';

type Context = { request: Request; env: AdminEnvironment };
export async function onRequestGet({ request, env }: Context) { const denied = await adminResponse(request, env); return denied || Response.json(await readVideoProjectStore(env)); }
export async function onRequestPost({ request, env }: Context) {
  const denied = await adminResponse(request, env); if (denied) return denied;
  try {
    const body = await request.json() as { client?: unknown; mergeExisting?: unknown };
    const project = await createVideoProject(env, body, await getMuxLibraryAssets(env));
    if (body.mergeExisting !== true) {
      if (typeof body.client === 'string' && body.client.trim()) await registerClient(env, body.client);
      await invalidateMuxBrowseIndex(env);
    }
    // Merge writes include client registration; the project triggers invalidate the browse index.
    return Response.json({ project }, { status: 201 });
  }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : 'Could not create this video project.' }, { status: 400 }); }
}
export async function onRequestPatch({ request, env }: Context) {
  const denied = await adminResponse(request, env); if (denied) return denied;
  try {
    const body = await request.json() as { projectId?: unknown; title?: unknown; unbrandedPublicPage?: unknown; collectionId?: unknown; assetIds?: unknown };
    const project = 'assetIds' in body
      ? await regroupVideoRatios(env, body, body.collectionId === undefined ? await getMuxLibraryAssets(env) : undefined)
      : await updateVideoProject(env, body.projectId, { ...('title' in body ? { title: body.title } : {}), ...('unbrandedPublicPage' in body ? { unbrandedPublicPage: body.unbrandedPublicPage } : {}) });
    await invalidateMuxBrowseIndex(env);
    return Response.json({ project });
  }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : 'Could not update this video project.' }, { status: 400 }); }
}
export async function onRequestDelete({ request, env }: Context) {
  const denied = await adminResponse(request, env); if (denied) return denied;
  try { const body = await request.json() as { projectId?: unknown }; const project = await deleteVideoProject(env, body.projectId); await invalidateMuxBrowseIndex(env); return Response.json({ project }); }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : 'Could not remove this video page.' }, { status: 400 }); }
}
