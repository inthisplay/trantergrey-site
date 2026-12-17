import { clientPublicLogo, publicProjectClient } from './client-public-logo';
import type { AdminEnvironment } from './admin';
import { getMuxWatchAsset, getMuxLibraryAssets, muxSourceThumbnailUrl, muxThumbnailUrl } from './mux';
import { readMuxMetadata, readVideoProjectStore } from './mux-state';
import { ratioLabel, videoProjectTitle } from '../../lib/video-projects-shared';

export type PublicVariant = { status: string; processing?: import('../../lib/mux-upload-status').ProcessingProgress | null; assetId: string; label: string; aspectRatio: string | null; playbackId: string; thumbnailUrl: string | null; duration: number; downloadsEnabled: boolean; maxResolution: string | null };

function publicVariant(asset: Awaited<ReturnType<typeof getMuxWatchAsset>>, label: string, metadata: Awaited<ReturnType<typeof readMuxMetadata>>): PublicVariant | null {
  if (!asset.playbackId || asset.playbackPolicy !== 'public') return null;
  const saved = metadata[asset.id];
  return { status: asset.status, processing: asset.processing, assetId: asset.id, label, aspectRatio: asset.aspectRatio, playbackId: asset.playbackId, thumbnailUrl: saved?.thumbnailTime === null || saved?.thumbnailTime === undefined ? asset.thumbnailUrl : muxThumbnailUrl(asset.playbackId, saved.thumbnailTime), duration: asset.duration, downloadsEnabled: saved?.downloadsEnabled !== false, maxResolution: asset.maxResolution };
}

function uploadedAt(assets: Array<Awaited<ReturnType<typeof getMuxWatchAsset>> | null>) {
  const dates = assets.flatMap(asset => asset?.playbackPolicy === 'public' && asset.createdAt && Number.isFinite(Date.parse(asset.createdAt)) ? [Date.parse(asset.createdAt)] : []);
  return dates.length ? new Date(Math.min(...dates)).toISOString() : null;
}

export async function publicWatchData(env: AdminEnvironment, slug: string) {
  const [store, metadata] = await Promise.all([readVideoProjectStore(env), readMuxMetadata(env)]);
  const project = store.projects.find((item) => item.slug === slug || item.legacySlugs?.includes(slug));
  const shareSlug = project?.slug || store.projects.find(item => item.variants.some(variant => variant.assetId === slug))?.slug || slug;
  if (project) {
    const assets = await Promise.all(project.variants.map((variant) => getMuxWatchAsset(env, variant.assetId).catch(() => null)));
    const variants = assets.flatMap((asset, index) => asset ? [publicVariant(asset, project.variants[index].label, metadata)].filter((item): item is PublicVariant => Boolean(item)) : []);
    // A share URL must not reveal metadata for a project with no public asset.
    if (project.variants.length && !assets.some(asset => asset?.playbackPolicy === 'public')) return null;
    const client = await publicProjectClient(env, project).catch(() => project.client);
    const unbrandedPublicPage = variants.length > 0 || project.unbrandedPublicPage === true;
    const logoKey = await clientPublicLogo(env, {...project, client, unbrandedPublicPage}).catch(() => null);
    return { shareSlug, uploadedAt: uploadedAt(assets), pending: assets.some(asset => asset?.status === 'preparing'), clientLogoUrl: logoKey ? `/api/watch/${encodeURIComponent(project.slug)}/logo` : null, title: videoProjectTitle(project, metadata), client, description: project.description, unbrandedPublicPage, variants, collections: store.collections.filter((collection) => project.collectionIds.includes(collection.id)) };
  }
  if (!/^[A-Za-z0-9]+$/.test(slug)) return null;
  const asset = await getMuxWatchAsset(env, slug).catch(() => null); if (!asset) return null;
  const saved = metadata[asset.id]; const variant = publicVariant(asset, ratioLabel(asset.aspectRatio), metadata);
  if (asset.playbackPolicy !== 'public') return null;
  const client = await publicProjectClient(env, { client: saved?.client || null, variants: [{assetId:asset.id}] }).catch(() => saved?.client || null);
  const logoKey = variant ? await clientPublicLogo(env, { client, unbrandedPublicPage: true }).catch(() => null) : null;
  return { shareSlug, uploadedAt: uploadedAt([asset]), pending: asset.status === 'preparing', clientLogoUrl: logoKey ? `/api/watch/${encodeURIComponent(asset.id)}/logo` : null, title: saved?.title || asset.title, client: client || '', description: '', unbrandedPublicPage: Boolean(variant), variants: variant ? [variant] : [], collections: [] };
}

export async function publicCollectionData(env: AdminEnvironment, slug: string) {
  const store = await readVideoProjectStore(env);
  const collection = store.collections.find((item) => item.slug === slug);
  if (!collection) return null;

  const projects = store.projects.filter((item) => item.collectionIds.includes(collection.id));
  const assetIds = [...new Set(projects.flatMap((project) => project.variants.map(({ assetId }) => assetId)))];
  const [metadata, assets] = await Promise.all([
    readMuxMetadata(env),
    Promise.all(assetIds.map((id) => getMuxWatchAsset(env, id).catch(() => null))),
  ]);
  const publicAssets = new Map(assets.flatMap((asset) =>
    asset?.playbackId && asset.playbackPolicy === 'public' ? [[asset.id, asset] as const] : [],
  ));
  const cards = (await Promise.all(projects.map(async (project) => {
    const variants = project.variants.filter(({ assetId }) => publicAssets.has(assetId));
    if (!variants.length) return [];
    const covers = variants.flatMap(({ assetId }) => {
      const asset = publicAssets.get(assetId);
      return asset?.thumbnailUrl ? [asset] : [];
    });
    const cover = covers.find((asset) => ratioLabel(asset.aspectRatio) === '16:9') ?? covers[0];
    const client = await publicProjectClient(env, { ...project, variants }).catch(() => project.client);
    return [{ ...project, title: videoProjectTitle(project, metadata), client, variants, thumbnailUrl: cover?.thumbnailUrl ?? null, thumbnailAspectRatio: cover?.aspectRatio ?? null }];
  }))).flat();
  const clients = cards.map(project => project.client?.trim() || null);
  const uniqueClients = new Set(clients.map(client => client?.toLowerCase()));
  const client = clients.length && clients.every(Boolean) && uniqueClients.size === 1 ? clients[0] : null;
  const logoKey = client ? await clientPublicLogo(env, { client, unbrandedPublicPage: true }).catch(() => null) : null;
  const downloadAssetIds = assetIds.filter((id) => publicAssets.has(id) && metadata[id]?.downloadsEnabled !== false);
  return { collection, projects: cards, downloadAssetIds, client, clientLogoUrl: logoKey ? `/api/watch/collection/${encodeURIComponent(collection.slug)}/logo` : null };
}

export async function publicShowcaseData(env: AdminEnvironment, ids: string[]) {
  const [assets, metadata, store] = await Promise.all([getMuxLibraryAssets(env), readMuxMetadata(env), readVideoProjectStore(env)]); const byId = new Map(assets.map((asset) => [asset.id, asset]));
  return ids.flatMap((id) => {
    const project = store.projects.find((item) => item.slug === id || item.legacySlugs?.includes(id));
    const preferredVariant = project?.variants.find((variant) => /^horiz(?:ontal)?$/i.test(variant.label)) ?? project?.variants[0];
    const asset = byId.get(preferredVariant?.assetId ?? id);
    if (!asset?.playbackId || asset.playbackPolicy !== 'public') return [];
    const saved = metadata[asset.id];
    const thumbnailUrl = muxSourceThumbnailUrl(asset.playbackId!, saved?.thumbnailTime ?? 1);
    return [{ id, assetId: asset.id, title: (project && videoProjectTitle(project, metadata)) || saved?.title || asset.title, client: project?.client || saved?.client || '', muxPlaybackId: asset.playbackId, thumbnail: thumbnailUrl, duration: asset.duration }];
  });
}
