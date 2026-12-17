import type { AdminEnvironment } from './admin';
import { getMuxWatchAsset, muxThumbnailUrl } from './mux';
import { readMuxMetadata, readVideoProjectStore } from './mux-state';
import { preferredVideoCover, videoProjectTitle } from '../../lib/video-projects-shared';

const logo = '/assets/tg-logo-white-red.png';

export async function watchPreview(env: AdminEnvironment, url: URL) {
  const unbranded = /^\/watch-u(?:\.html)?\/?$/.test(url.pathname);
  const collectionSlug = url.searchParams.get('collection');
  const videoSlug = url.searchParams.get('slug');
  if (!collectionSlug && !videoSlug) return null;

  const store = await readVideoProjectStore(env);
  const collection = collectionSlug ? store.collections.find((item) => item.slug === collectionSlug) : undefined;
  if (collectionSlug && !collection) return null;
  const projects = collection
    ? store.projects.filter((item) => item.collectionIds.includes(collection.id))
    : store.projects.filter((item) => item.slug === videoSlug || (videoSlug && item.legacySlugs?.includes(videoSlug)));
  const project = projects[0];
  const assetIds = [...new Set(projects.flatMap(item => item.variants.map(variant => variant.assetId)))];
  if (!collection && !project && videoSlug && /^[A-Za-z0-9]+$/.test(videoSlug)) assetIds.push(videoSlug);
  const [assets, metadata] = await Promise.all([
    Promise.all(assetIds.map(id => getMuxWatchAsset(env, id).catch(() => null))),
    readMuxMetadata(env).catch(() => null),
  ]);
  const publicAssets = assets.filter((item): item is NonNullable<typeof item> => Boolean(item?.playbackPolicy === 'public' && item.playbackId));
  const asset = preferredVideoCover(publicAssets);
  if (!asset) return null;
  const assetId = asset.id;
  const saved = metadata?.[assetId];
  const title = collection?.name || (project && videoProjectTitle(project, metadata || {})) || (asset?.playbackPolicy === 'public' ? saved?.title || asset.title : null);
  if (!title) return null;
  const image = asset?.playbackPolicy === 'public' && asset.playbackId
    ? saved?.thumbnailTime != null ? muxThumbnailUrl(asset.playbackId, saved.thumbnailTime) : asset.thumbnailUrl
    : null;
  const basePath = unbranded ? '/watch/u' : '/watch';
  const pathname = collection ? `${basePath}/collection/${encodeURIComponent(collection.slug)}` : `${basePath}/${encodeURIComponent(project?.slug || assetId || '')}`;

  return {
    title,
    documentTitle: unbranded ? title : `${title} — TranterGrey`,
    siteName: unbranded ? null : 'TranterGrey',
    image: image ? new URL(image, url.origin).href : unbranded ? null : new URL(logo, url.origin).href,
    description: collection ? collection.description || (unbranded ? 'View this video collection.' : 'A video collection from TranterGrey.') : project?.description || (unbranded ? 'Watch this video.' : 'Watch a film by TranterGrey.'),
    url: new URL(pathname, url.origin).href,
  };
}
