import type { AdminEnvironment } from '../../_lib/admin';
import { createMuxStaticRendition, getMuxLibraryAsset } from '../../_lib/mux';
import { readMuxMetadata } from '../../_lib/mux-state';
import { enforceRateLimit } from '../../_lib/integration-health';

import { availableDownloadQualities, downloadQualities, type DownloadQuality as Quality } from '../../../lib/watch-download';

type Context = { request: Request; env: AdminEnvironment };
type Asset = Awaited<ReturnType<typeof getMuxLibraryAsset>>;

function nextQuality(requested: Quality, max: string | null) {
  return availableDownloadQualities(max).find((quality) => downloadQualities.indexOf(quality) > downloadQualities.indexOf(requested)) ?? null;
}

function parse(value: unknown): Quality {
  if (typeof value === 'string' && downloadQualities.includes(value as Quality)) return value as Quality;
  throw new Error('That download quality is not available.');
}

function filename(title: string, quality: Quality) { return `${title.replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '') || 'trantergrey-video'}-${quality}.mp4`; }

function renditionFor(asset: Asset, requested: Quality) {
  const standard = asset.staticRenditions.find((item) => item.resolution === 'highest' || item.name === 'highest.mp4');
  const legacy = ['high.mp4', 'capped-1080p.mp4', 'medium.mp4', 'low.mp4']
    .flatMap((name) => asset.staticRenditions.filter((item) => item.name === name));
  const highest = standard ?? legacy.find((item) => item.status === 'ready' && item.url) ?? legacy[0];

  if (requested === 'highest' && highest) {
    return { target: 'highest' as const, rendition: highest, highestOnly: true, legacy: !standard };
  }

  const target = requested === 'highest' ? availableDownloadQualities(asset.maxResolution)[1] ?? 'highest' : requested;
  const rendition = asset.staticRenditions.find((item) => !legacy.includes(item) && (item.resolution === target || item.name === `${target}.mp4`));
  return { target, rendition, highestOnly: Boolean(highest), legacy: false };
}

async function publicAsset(env: AdminEnvironment, id: string) {
  if (!/^[A-Za-z0-9]+$/.test(id)) throw new Error('A valid video ID is required.');
  const metadata = await readMuxMetadata(env); if (metadata[id]?.downloadsEnabled === false) throw new Error('Downloads are disabled for this video.');
  const asset = await getMuxLibraryAsset(env, id); if (asset.playbackPolicy !== 'public') throw new Error('This video is not publicly available.'); return asset;
}

export async function onRequestGet({ request, env }: Context) {
  try {
    const url = new URL(request.url); const asset = await publicAsset(env, url.searchParams.get('assetId') || ''); const quality = parse(url.searchParams.get('quality'));
    const { target, rendition, highestOnly } = renditionFor(asset, quality);
    if (rendition?.status === 'ready' && rendition.url) return Response.json({ status: 'ready', quality, downloadUrl: `${rendition.url}?download=${encodeURIComponent(filename(asset.title, quality))}` });
    if (rendition && ['errored', 'skipped'].includes(rendition.status)) return Response.json({ status: rendition.status, quality, nextAvailableQuality: highestOnly ? null : nextQuality(target, asset.maxResolution) });
    return Response.json({ status: rendition?.status || 'missing', quality });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : 'Could not check the download.' }, { status: 400 }); }
}

export async function onRequestPost({ request, env }: Context) {
  try {
    const body = await request.json() as { assetId?: unknown; quality?: unknown }; if (typeof body.assetId !== 'string') throw new Error('A valid video ID is required.');
    const quality = parse(body.quality); const asset = await publicAsset(env, body.assetId);
    const { target, rendition: existing, highestOnly, legacy } = renditionFor(asset, quality);
    if (highestOnly && quality !== 'highest' && !existing) {
      return Response.json({ error: `${quality} is unavailable for this video. Choose Highest available.`, nextAvailableQuality: 'highest' }, { status: 409 });
    }
    if (!existing && !availableDownloadQualities(asset.maxResolution).includes(quality)) {
      const next = nextQuality(quality, asset.maxResolution);
      return Response.json({ error: `${quality} is not available for this video.${next ? ` Try ${next} instead.` : ''}`, nextAvailableQuality: next }, { status: 409 });
    }
    if (!existing || !['ready', 'preparing', 'processing'].includes(existing.status)) {
      if (legacy) return Response.json({ error: 'The existing MP4 download is unavailable for this video.' }, { status: 409 });
      // Atomic across instances: simultaneous viewers must not all create the same rendition.
      const pending = await enforceRateLimit(env, 'api', 'rendition_create', `${body.assetId}:${target}`, 1, false);
      if (!pending) await createMuxStaticRendition(env, body.assetId, target);
    }
    return Response.json({ ok: true, quality });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : 'Could not prepare the download.' }, { status: 400 }); }
}
