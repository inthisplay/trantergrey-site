import { clientPublicLogo, publicProjectClient } from './client-public-logo';
import type { AdminEnvironment } from './admin';
import { getMuxWatchAsset, getMuxLibraryAssets, muxSourceThumbnailUrl, muxThumbnailUrl } from './mux';
import { readMuxMetadata, readVideoProjectStore } from './mux-state';
import { ratioLabel, videoProjectTitle } from '../../lib/video-projects-shared';
import publishedLibrarySeed from '../../lib/published-vimeo-library.json';

const vimeoDates = new Map((publishedLibrarySeed.videos as Array<{ id: string; createdAt?: string | null }>).map(video => [video.id, video.createdAt]));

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

async function originalCreatedAt(env: AdminEnvironment, assets: Array<Awaited<ReturnType<typeof getMuxWatchAsset>> | null>) {
  const publicAssets = assets.filter((asset): asset is NonNullable<typeof asset> => asset?.playbackPolicy === 'public');
  if (!publicAssets.length) return null;
  // Exact import/embedded Vimeo IDs only: a matching filename is not provenance.
  const rows = await env.TG_DATA.prepare(`SELECT j.asset_id,v.vimeo_id,v.created_at FROM archive_imports j
    JOIN archive_videos v ON v.vimeo_id=j.vimeo_id WHERE j.asset_id IN (SELECT value FROM json_each(?))
    UNION ALL SELECT NULL AS asset_id,v.vimeo_id,v.created_at FROM archive_videos v
    WHERE v.vimeo_id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(publicAssets.map(asset => asset.id)), JSON.stringify(publicAssets.flatMap(asset => asset.vimeoId ? [asset.vimeoId] : [])))
    .all<{ asset_id: string | null; vimeo_id: string; created_at: string }>();
  const byAsset = new Map(rows.results.filter(row => row.asset_id).map(row => [row.asset_id, row.created_at]));
  const byVimeo = new Map(rows.results.map(row => [row.vimeo_id, row.created_at]));
  const dates = publicAssets.flatMap(asset => {
    const value = [byAsset.get(asset.id), asset.vimeoId ? byVimeo.get(asset.vimeoId) : null, asset.vimeoId ? vimeoDates.get(asset.vimeoId) : null, asset.historicCreatedAt]
      .find(date => date && Number.isFinite(Date.parse(date)));
    return value ? [Date.parse(value)] : [];
  });
  return dates.length ? new Date(Math.min(...dates)).toISOString() : null;
}

async function watchDates(env: AdminEnvironment, assets: Array<Awaited<ReturnType<typeof getMuxWatchAsset>> | null>) {
  const dates = { uploadedAt: uploadedAt(assets), originalCreatedAt: await originalCreatedAt(env, assets), replacedAt: null as string | null, replacementOriginalDate: null as string | null };
  const publicAssets = assets.filter((asset): asset is NonNullable<typeof asset> => asset?.playbackPolicy === 'public');
  if (!publicAssets.length) return dates;
  const rows = await env.TG_DATA.prepare('SELECT asset_id,replacement_asset_id,created_at FROM mux_asset_replacements')
    .all<{ asset_id: string; replacement_asset_id: string; created_at: string }>();
  const previous = new Map(rows.results.map(row => [row.replacement_asset_id, row]));
  const replacements = publicAssets.flatMap(asset => {
    const value = previous.get(asset.id)?.created_at;
    return value && Number.isFinite(Date.parse(value)) ? [Date.parse(value)] : [];
  });
  if (!replacements.length) return dates;
  dates.replacedAt = new Date(Math.max(...replacements)).toISOString();
  const originals = await Promise.all(publicAssets.map(async asset => {
    let id = asset.id;
    const seen = new Set<string>();
    while (previous.has(id)) {
      if (seen.has(id)) return null;
      seen.add(id);
      id = previous.get(id)!.asset_id;
    }
    if (id === asset.id) return asset;
    // The retained original must still pass the shared visibility/deletion check.
    const original = await getMuxWatchAsset(env, id).catch(() => null);
    return original?.playbackPolicy === 'public' ? original : null;
  }));
  dates.replacementOriginalDate = await originalCreatedAt(env, originals) || uploadedAt(originals);
  return dates;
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
    return { shareSlug, ...await watchDates(env, assets), pending: assets.some(asset => asset?.status === 'preparing'), clientLogoUrl: logoKey ? `/api/watch/${encodeURIComponent(project.slug)}/logo` : null, title: videoProjectTitle(project, metadata), client, description: project.description, unbrandedPublicPage, variants, collections: store.collections.filter((collection) => project.collectionIds.includes(collection.id)) };
  }
  if (!/^[A-Za-z0-9]+$/.test(slug)) return null;
  const asset = await getMuxWatchAsset(env, slug).catch(() => null); if (!asset) return null;
  const saved = metadata[asset.id]; const variant = publicVariant(asset, ratioLabel(asset.aspectRatio), metadata);
  if (asset.playbackPolicy !== 'public') return null;
  const client = await publicProjectClient(env, { client: saved?.client || null, variants: [{assetId:asset.id}] }).catch(() => saved?.client || null);
  const logoKey = variant ? await clientPublicLogo(env, { client, unbrandedPublicPage: true }).catch(() => null) : null;
  return { shareSlug, ...await watchDates(env, [asset]), pending: asset.status === 'preparing', clientLogoUrl: logoKey ? `/api/watch/${encodeURIComponent(asset.id)}/logo` : null, title: saved?.title || asset.title, client: client || '', description: '', unbrandedPublicPage: Boolean(variant), variants: variant ? [variant] : [], collections: [] };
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
